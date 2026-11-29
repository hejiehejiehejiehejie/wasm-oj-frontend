<script setup>
/**
 * TestsGuide —— 评测岛新手引导（2026-11-29 第三版：邀请式 + 三步）。
 *
 * 全部由用户主动进入：平时只有右下角一条不压暗的邀请条（`testsGuide.invite`），
 * 点了「15 秒试一下」才进全屏演练。每一步仍是真机任务：固定场景 → 用户自己做手势
 * → 状态一变就亮绿灯。
 *
 * 宽屏三步：① 从侧栏分出岛 → ② 拖页头换边 → ③ 双击页头空白折叠成浮岛；
 * 窄屏两步（岛固定停底部，不教换边）：① 从图标栏拖出 → ② 折叠。
 * 第 3 步必须落在 `.tests-pane__grip` 那一格空白上：页签轨和加号会把页头吃满，
 * 中间的双击点往往是页签或「添加测试样例」，点了不折叠反而切样例 / 多建一条。
 *
 * 步骤身份是 **key**（detach / move / toggle），不是下标：两套轨道长度不同，
 * 完成判定、落点、文案全按 key 分支，下标只用来取「当前第几个」。
 *
 * 【完成判定是事件驱动的】直接 watch `testsLeaf()` / `testsRail.floating` /
 * `testsPaneSide()` —— 松手即判定（第二版靠 120ms 轮询，还要在进入步骤后的 450ms
 * 静置期里反复重采基线：手快的人在静置期里做完动作，新状态会被采成基线，
 * 这一步就永远判不完成、也不复位，只能跳过）。轮询现在只管量坐标。
 *
 * 【目标消失不再自动抢回布局】第二版 1.2s 后自动 `repair()` 强行重摆场景，
 * 正在试探的用户会觉得界面在跟自己较劲。现在改成卡片转暖色提示 + 「恢复本步场景」
 * 按钮，主动权还给用户。最后一步完成也不直接关会话，换成收尾卡让他自己选
 * 「展开评测区」还是「保持浮岛」。
 *
 * 聚光灯只压暗、不拦指针 —— 用户必须能操作高亮目标；卡片自己可点，放在目标对侧。
 * 拖起来的那一刻（body.is-tests-pane-dragging，由 testsPaneDrag 在越过阈值时挂上）
 * 遮罩与卡片让位，落点回到正常亮度。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '../i18n/index.js'
import {
  closeTestsGuide,
  dismissTestsGuideInvite,
  finishTestsGuide,
  guideSteps,
  prepareTestsGuideScene,
  startTestsGuide,
  testsGuide,
} from '../services/testsGuide.js'
import { expandTestsPane, testsLeaf, testsPaneSide, testsRail } from '../services/editorPanes.js'
import { isNarrowLayout, narrowCollapseSide } from '../services/shellSettings.js'

/** 两套轨道（宽屏三步 / 窄屏两步），旋屏当场换；`step` 是下标，key 才是身份 */
const steps = computed(() => guideSteps())
const LAST_STEP = computed(() => steps.value.length - 1)
const stepKey = computed(() => steps.value[testsGuide.step] ?? steps.value[0] ?? 'detach')
/** 只有第一步需要窄屏说法（图标栏在屏幕边上、要往「{where}」找） */
const NARROW_COPY = new Set(['detach'])
const stepBase = computed(() => {
  const base = `tests.guide.steps.${stepKey.value}`
  // 旋屏的瞬间 step 可能还停在旧轨道的下标上（'move'）：宁可用宽屏文案，也不露 key
  return isNarrowLayout() && NARROW_COPY.has(stepKey.value) ? `${base}.narrow` : base
})
const titleKey = computed(() => `${stepBase.value}.title`)
const doingKey = computed(() => `${stepBase.value}.doing`)
/** 窄屏图标栏在哪条边（设置里可选上 / 下）—— 第一步文案要说对是哪条边 */
const barWhere = computed(() =>
  t(narrowCollapseSide.value === 'top' ? 'tests.guide.barTop' : 'tests.guide.barBottom'),
)

const rect = ref(null)
const scrims = ref([])
const cardEl = ref(null)
const cardStyle = ref({ left: '50%', top: '50%', transform: 'translate(-50%, -50%)' })
const done = ref(false)
/** 目标不见了（用户把岛关了 / 换成了另一形态）：显示提示 + 「恢复本步场景」 */
const lost = ref(false)

/** 第 2 步的起点侧：**只采一次**（见文件头「事件驱动」那段） */
let baselineSide = ''
let pollTimer = 0
let advanceTimer = 0

/** move / toggle 的页头：浮岛 / 底部裸轨 / 左右页头三种形态 */
function headerEl() {
  if (testsRail.floating) return document.querySelector('.tests-float')
  if (testsPaneSide() === 'bottom') return document.querySelector('.workbench__rail-head')
  return document.querySelector('.tests-pane__head')
}

/**
 * 第一步的落点：岛已在侧栏里（开场由 prepareTestsGuideScene 保证）。
 * 折叠侧栏只是把内层元素 visibility 归零、布局还在，量 rect 前必须排掉。
 */
function detachTarget() {
  const seg = document.querySelector('.sidebar-switcher__seg[data-panel="tests"]')
  if (seg && !seg.closest('.is-collapsed')) return seg
  return (
    document.querySelector('.activity-bar__item[data-panel="tests"]') ||
    document.querySelector('.activity-bar') ||
    null
  )
}

function resolveTarget() {
  const key = stepKey.value
  if (key === 'detach') return detachTarget()
  // 折叠这一步要落在页头那块常驻空白上（页签轨 + 加号会把页头吃满）。
  // 窄屏停靠底部时页头换成工作台的样例轨头（没有 grip），回退到轨头本身。
  if (key === 'toggle') return document.querySelector('.tests-pane__grip') || headerEl()
  return headerEl()
}

function measure() {
  if (!testsGuide.open) return
  const node = resolveTarget()
  const box = node?.getBoundingClientRect()
  if (!box || !box.width || !box.height) {
    if (rect.value) {
      rect.value = null
      scrims.value = []
    }
    return
  }
  const vw = window.innerWidth
  const vh = window.innerHeight
  const next = { top: box.top, left: box.left, width: box.width, height: box.height }
  const prev = rect.value
  const moved =
    !prev ||
    Math.abs(prev.top - next.top) > 0.5 ||
    Math.abs(prev.left - next.left) > 0.5 ||
    Math.abs(prev.width - next.width) > 0.5 ||
    Math.abs(prev.height - next.height) > 0.5
  if (!moved) return
  rect.value = next
  scrims.value = [
    { top: 0, left: 0, width: vw, height: Math.max(0, next.top) },
    {
      top: next.top + next.height,
      left: 0,
      width: vw,
      height: Math.max(0, vh - next.top - next.height),
    },
    { top: next.top, left: 0, width: Math.max(0, next.left), height: next.height },
    {
      top: next.top,
      left: next.left + next.width,
      width: Math.max(0, vw - next.left - next.width),
      height: next.height,
    },
  ]
  nextTick(placeCard)
}

/** 卡片优先落在目标下方；贴边窄目标（活动栏图标 / 浮岛 / 竖分隔条）改落侧边 */
function placeCard() {
  const el = cardEl.value
  if (!testsGuide.open || !el) return
  const r = rect.value
  if (!r) {
    cardStyle.value = { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }
    return
  }
  const vw = window.innerWidth
  const vh = window.innerHeight
  const margin = 14
  const gap = 14
  const w = el.offsetWidth
  const h = el.offsetHeight
  const nearLeft = r.left < 96
  const nearRight = vw - (r.left + r.width) < 96
  const narrow = r.width < 96
  let left
  let top
  if (narrow && nearLeft) {
    left = r.left + r.width + gap
    top = r.top + r.height / 2 - h / 2
  } else if (narrow && nearRight) {
    left = r.left - w - gap
    top = r.top + r.height / 2 - h / 2
  } else {
    const below = vh - (r.top + r.height) >= h + gap + margin || r.top < h + gap + margin
    left = r.left + r.width / 2 - w / 2
    top = below ? r.top + r.height + gap : r.top - h - gap
  }
  left = Math.max(margin, Math.min(left, vw - w - margin))
  top = Math.max(margin, Math.min(top, vh - h - margin))
  cardStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    transform: 'none',
  }
}

/** 切到某一步：先把场景摆到「动作之前」，**立刻**采基线（姿态是同步改的，等一帧反而会漏动作） */
function goToStep(step) {
  clearTimeout(advanceTimer)
  const target = Math.min(LAST_STEP.value, Math.max(0, step))
  prepareTestsGuideScene(steps.value[target])
  testsGuide.step = target
  done.value = false
  lost.value = false
  baselineSide = testsPaneSide() ?? ''
  nextTick(() => {
    measure()
    placeCard()
  })
}

function stepComplete() {
  switch (stepKey.value) {
    case 'detach':
      return Boolean(testsLeaf()) || testsRail.floating
    case 'move':
      // 必须真的换到另一侧：折叠（岛被摘走）时 side 会短暂变 null，那不算换边
      return Boolean(baselineSide) && Boolean(testsPaneSide()) && testsPaneSide() !== baselineSide
    case 'toggle':
      return testsRail.floating === true
    default:
      return false
  }
}

/** 当前步骤的目标是否还成立；不成立就转暖色提示，不自动复位 */
function stateValid() {
  if (stepKey.value === 'detach') return true
  if (stepKey.value === 'toggle') return Boolean(testsLeaf()) || testsRail.floating
  return Boolean(testsLeaf()) && !testsRail.floating
}

function advance() {
  if (done.value) return
  done.value = true
  clearTimeout(advanceTimer)
  // 停留 420ms 让绿灯被看见（第二版 650ms，每步都显得慢半拍）
  advanceTimer = window.setTimeout(() => {
    if (!testsGuide.open) return
    if (testsGuide.step >= LAST_STEP.value) {
      // 走完全程不再直接关：换成收尾卡，展开与否交给用户自己点
      finishTestsGuide()
      return
    }
    goToStep(testsGuide.step + 1)
  }, 420)
}

function check() {
  if (!testsGuide.open || testsGuide.finished || done.value) return
  if (stepComplete()) {
    advance()
    return
  }
  lost.value = !stateValid()
}

/** 用户在试探中把岛关了 / 折了：不抢布局，摆一句提示 + 一个按钮 */
function restoreScene() {
  goToStep(testsGuide.step)
}

function skipStep() {
  if (testsGuide.step >= LAST_STEP.value) {
    closeTestsGuide()
    return
  }
  goToStep(testsGuide.step + 1)
}

function keepFloating() {
  closeTestsGuide({ keepScene: true })
}

function expandAndClose() {
  expandTestsPane()
  closeTestsGuide({ keepScene: true })
}

function onKeydown(event) {
  if (event.key !== 'Escape') return
  // 收尾卡阶段全程已经走完，此刻按 Esc 的意思是「就照我现在这样」——按快照还原
  // 反而会把他刚练出来的浮岛抹掉，所以这一档必须 keepScene。
  closeTestsGuide(testsGuide.finished ? { keepScene: true } : undefined)
}

function startPolling() {
  clearInterval(pollTimer)
  // 只量坐标：完成判定走 watch（见文件头）
  pollTimer = window.setInterval(measure, 120)
}

function stopPolling() {
  clearInterval(pollTimer)
  pollTimer = 0
}

function startSession() {
  done.value = false
  lost.value = false
  // 折叠确认气泡靠这个类浮到遮罩之上（见 EditorPaneGrid 里 `body.is-tests-guide` 那条）
  document.body.classList.add('is-tests-guide')
  baselineSide = testsPaneSide() ?? ''
  measure()
  nextTick(placeCard)
  startPolling()
  window.addEventListener('keydown', onKeydown)
}

function endSession() {
  stopPolling()
  clearTimeout(advanceTimer)
  done.value = false
  lost.value = false
  rect.value = null
  scrims.value = []
  document.body.classList.remove('is-tests-guide')
  window.removeEventListener('keydown', onKeydown)
}

// `runId` 也看：引导已经开着时再点一次「重看」（帮助面板），open 不会变化，
// 只靠 open 的 watch 会连场景都不重摆。
watch(
  () => [testsGuide.open, testsGuide.runId],
  ([open]) => {
    clearTimeout(advanceTimer)
    if (open) startSession()
    else endSession()
  },
)

// 收尾卡的尺寸和步骤卡不同：换卡后重量一次位置
watch(
  () => testsGuide.finished,
  () => nextTick(placeCard),
)

/**
 * 邀请条挂着的时候，用户**自己**把岛拖出来了（没点「试一下」）：他要的东西已经到手，
 * 这条邀请立刻收走并记看过。服务层的 `inviteTestsGuide` 只挡「递之前就开着」这一种，
 * 递出来之后自己动手的必须在这里收 —— 否则邀请会一直挂在右下角问「要不要试一下」。
 */
watch(
  () => Boolean(testsLeaf()) || testsRail.floating,
  (open) => {
    if (open && testsGuide.invite) dismissTestsGuideInvite()
  },
)

/**
 * 事件驱动的完成判定：这三个响应式状态任意一个变了就立刻判一次 ——
 * 用户松手的下一帧就亮绿灯，不再等轮询。
 */
watch(
  () => [Boolean(testsLeaf()), testsRail.floating, testsPaneSide()],
  () => check(),
)

/**
 * 旋屏 / 拉窗口会换轨道（宽三步 ↔ 窄两步）。**按 key 重新定位，不能只看下标**：
 * 宽屏第 2 步是 `move`、窄屏第 2 步是 `toggle`，下标 1 在两条轨道里都合法，
 * 只判越界的话不会重摆场景，步骤身份却已经悄悄从「拖页头换边」变成「双击折叠」了；
 * 反过来窄 → 宽更糟（用户刚折完，一下变成要重做换边）。
 * 找得到同一个 key 就停在那一步（窄 1 的 toggle → 宽 2），找不到（宽屏的 move 到窄屏）
 * 就退到新轨道的最后一步。`steps` 是常量数组换引用，同一轨道内不会误触发。
 */
watch(steps, (next, prev) => {
  if (!testsGuide.open || testsGuide.finished) return
  if (next === prev) return
  const key = prev?.[testsGuide.step]
  const index = key ? next.indexOf(key) : -1
  goToStep(index >= 0 ? index : next.length - 1)
})

onMounted(() => {
  if (!testsGuide.open) return
  startSession()
})

onBeforeUnmount(() => {
  stopPolling()
  clearTimeout(advanceTimer)
  document.body.classList.remove('is-tests-guide')
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <!-- 邀请条：不压暗、不动布局，用户自己点进来才进演练 -->
    <div v-if="testsGuide.invite" class="tests-guide__invite" role="dialog" aria-live="polite">
      <p class="tests-guide__title">{{ t('tests.guide.inviteTitle') }}</p>
      <p class="tests-guide__text">{{ t('tests.guide.inviteText') }}</p>
      <div class="tests-guide__actions">
        <button type="button" class="tests-guide__ghost" @click="dismissTestsGuideInvite">
          {{ t('tests.guide.inviteLater') }}
        </button>
        <span class="tests-guide__spacer"></span>
        <button type="button" class="tests-guide__primary" @click="startTestsGuide">
          {{ t('tests.guide.inviteGo') }}
        </button>
      </div>
    </div>

    <div
      v-if="testsGuide.open"
      class="tests-guide"
      role="dialog"
      aria-modal="false"
      :aria-label="t('tests.guide.aria')"
    >
      <div v-if="!rect" class="tests-guide__scrim tests-guide__scrim--full" aria-hidden="true"></div>
      <div
        v-for="(scrim, index) in scrims"
        :key="index"
        class="tests-guide__scrim"
        :style="{
          top: `${scrim.top}px`,
          left: `${scrim.left}px`,
          width: `${scrim.width}px`,
          height: `${scrim.height}px`,
        }"
        aria-hidden="true"
      ></div>
      <div
        v-if="rect"
        class="tests-guide__ring"
        :style="{
          top: `${rect.top}px`,
          left: `${rect.left}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        }"
        aria-hidden="true"
      ></div>

      <!-- 收尾卡：走完最后一步，展开 / 保持浮岛由用户自己选 -->
      <div
        v-if="testsGuide.finished"
        ref="cardEl"
        class="tests-guide__card tests-guide__card--finish"
        :style="cardStyle"
      >
        <p class="tests-guide__title">{{ t('tests.guide.finishTitle') }}</p>
        <p class="tests-guide__text">{{ t('tests.guide.finishText') }}</p>
        <div class="tests-guide__actions">
          <button type="button" class="tests-guide__ghost" @click="keepFloating">
            {{ t('tests.guide.finishKeep') }}
          </button>
          <span class="tests-guide__spacer"></span>
          <button type="button" class="tests-guide__primary" @click="expandAndClose">
            {{ t('tests.guide.finishExpand') }}
          </button>
        </div>
      </div>

      <div
        v-else
        ref="cardEl"
        class="tests-guide__card"
        :class="{ 'is-done': done, 'is-lost': lost }"
        :style="cardStyle"
      >
        <div class="tests-guide__meta">
          <span class="tests-guide__count">{{ testsGuide.step + 1 }} / {{ steps.length }}</span>
          <span class="tests-guide__dots" aria-hidden="true">
            <i
              v-for="n in steps.length"
              :key="n"
              class="tests-guide__dot"
              :class="{ 'is-on': n - 1 === testsGuide.step, 'is-past': n - 1 < testsGuide.step }"
            ></i>
          </span>
        </div>
        <p class="tests-guide__title">{{ t(titleKey, { where: barWhere }) }}</p>
        <p class="tests-guide__status" :class="{ 'is-done': done, 'is-notice': lost }">
          <span class="tests-guide__signal" aria-hidden="true"></span>
          {{ done ? t('tests.guide.done') : lost ? t('tests.guide.lost') : t(doingKey, { where: barWhere }) }}
        </p>
        <div class="tests-guide__actions">
          <button v-if="lost" type="button" class="tests-guide__ghost" @click="restoreScene">
            {{ t('tests.guide.restore') }}
          </button>
          <button v-else type="button" class="tests-guide__ghost" @click="skipStep">
            {{ t('tests.guide.skipStep') }}
          </button>
          <span class="tests-guide__spacer"></span>
          <button type="button" class="tests-guide__ghost" @click="closeTestsGuide()">
            {{ t('tests.guide.exit') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* ---------------------------------------------------------------- 邀请条
   与引导卡同一套菜单语言，但不压暗、不拦整屏：右下角一条，用户自己决定要不要进来。 */
.tests-guide__invite {
  position: fixed;
  right: 14px;
  bottom: 14px;
  z-index: 8900;
  box-sizing: border-box;
  width: min(304px, calc(100vw - 28px));
  padding: calc(6px * var(--menu-scale) * 2)
    calc((var(--menu-item-pad-x) + var(--menu-pad-x)) * var(--menu-scale));
  border: none;
  border-radius: calc(6px * var(--menu-scale));
  background: var(--menu-bg);
  backdrop-filter: var(--menu-backdrop);
  box-shadow: var(--menu-shadow);
  color: var(--menu-text);
  font-family: var(--ui-font);
  animation: tests-guide-invite-in 0.18s ease-out;
}

@keyframes tests-guide-invite-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* 窄屏的「底部」不是空的：侧栏收成了底部那条切换栏（`.sidebar__switcher`，39px）。
   卡片压上去虽然在上层，但 `--menu-bg` 是半透明的，栏里的图标会从字底下透出来 ——
   把卡片抬到那条栏上面（39 + 14 + 8）。`html.is-narrow` 由 isNarrowLayout() 挂。
   ⚠️ 整条选择器都要在 `:global()` 里面：写成 `:global(html.is-narrow) .tests-guide__invite`
   会被 scoped 编译丢掉后代，整条规则不进产物（本仓库踩过第二次，见
   EditorPaneGrid 那条 `body.is-tests-guide` 的注释）。 */
:global(html.is-narrow .tests-guide__invite) {
  bottom: calc(env(safe-area-inset-bottom, 0px) + 61px);
}

.tests-guide {
  position: fixed;
  inset: 0;
  z-index: 9000;
  pointer-events: none;
}

/* 压暗只负责视觉，点击继续穿透给真实界面：用户要能在高亮目标上做手势 */
.tests-guide__scrim {
  position: fixed;
  background: var(--dialog-scrim);
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.tests-guide__scrim--full {
  inset: 0;
}

/* 拖起来的那一刻让位：`is-tests-pane-dragging` 由 testsPaneDrag 在越过阈值时挂到 body 上
   （按下不挂，普通点击页签不会闪；侧栏 / 活动栏起手与页头起手走的是同一个 onMove，
   两处入口都挂得到）。遮罩淡出，落点与边缘吸附高亮回到正常亮度；
   卡片淡到几乎看不见并**放开指针** —— 只降 opacity 不禁 pointer-events 的话，
   岛从透明卡片上方经过时，卡片会接住悬停与落点反馈；
   高亮环一起去掉：起点那块已经没有东西可看，留个环会像框住一团空气。 */
:global(body.is-tests-pane-dragging .tests-guide__scrim) {
  opacity: 0;
}

:global(body.is-tests-pane-dragging .tests-guide__card) {
  opacity: 0.12;
  pointer-events: none;
}

:global(body.is-tests-pane-dragging .tests-guide__ring) {
  opacity: 0;
}

/* 目标外圈：1.5px 主色环 + 14% 光晕，轻微呼吸 */
.tests-guide__ring {
  position: fixed;
  border-radius: 8px;
  box-shadow:
    0 0 0 1.5px var(--accent),
    0 0 0 6px color-mix(in srgb, var(--accent) 14%, transparent);
  pointer-events: none;
  transition:
    top 0.16s ease,
    left 0.16s ease,
    width 0.16s ease,
    height 0.16s ease,
    opacity 0.12s ease;
  animation: tests-guide-breathe 2.2s ease-in-out infinite;
}

@keyframes tests-guide-breathe {
  0%,
  100% {
    filter: brightness(1);
  }
  50% {
    filter: brightness(1.35);
  }
}

/* 引导卡片：按项目里的右键菜单来做（2026-11-22 用户要求「参考右键菜单」）。
   与 ContextMenu 的容器逐条对齐：
     · 面 = --menu-bg，配 --menu-backdrop 微毛玻璃（原来就是这一对）；
     · **不画描边** —— 菜单的轮廓交给 --menu-shadow 首层那道虚化发丝影，卡片原来那条
       1px --border-hairline 会把它框回一个「盒子」，和菜单不是一种东西；
     · 圆角 6px × --menu-scale（菜单容器那一档，不再是另开的 10px）；
     · 内边距 = 菜单容器（6px / --menu-pad-x × scale）+ 菜单条目那一档
       （6px / --menu-item-pad-x × scale）：菜单里文字距边框是 4 + 12 = 16px，
       卡片没有可点的条目行，就把两级内边距并进容器，正文落在同一条读数上
       （≈ 11px / 14.7px，与改前的 13px / 14px 几乎一致）。 */
.tests-guide__card {
  position: fixed;
  box-sizing: border-box;
  width: 292px;
  padding: calc(6px * var(--menu-scale) * 2)
    calc((var(--menu-item-pad-x) + var(--menu-pad-x)) * var(--menu-scale));
  border: none;
  border-radius: calc(6px * var(--menu-scale));
  background: var(--menu-bg);
  backdrop-filter: var(--menu-backdrop);
  box-shadow: var(--menu-shadow);
  color: var(--menu-text);
  font-family: var(--ui-font);
  pointer-events: auto;
  transition:
    box-shadow 0.16s ease,
    opacity 0.12s ease;
}

.tests-guide__card--finish {
  width: 320px;
}

/* 完成态：菜单体系里没有「描边」，但这一步做完了必须看得出来 —— 用一层 1px 的
   语义色环叠在菜单影之前（视觉上等于原来那条 --ok 描边，位置从盒内挪到盒外，
   不参与布局，卡片尺寸不动）。 */
.tests-guide__card.is-done {
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--ok) 45%, transparent),
    var(--menu-shadow);
}

/* 目标不见了：暖色环，提示但不抢布局 */
.tests-guide__card.is-lost {
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--warn, var(--accent)) 45%, transparent),
    var(--menu-shadow);
}

.tests-guide__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
}

.tests-guide__count {
  font-family: var(--mono-font);
  font-size: calc(11px * var(--menu-scale));
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  /* 菜单里「退到背景里那一档」就是 --menu-muted（分组标题 / 快捷键用它） */
  color: var(--menu-muted);
}

.tests-guide__dots {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.tests-guide__dot {
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--menu-muted) 45%, transparent);
  transition:
    background-color 0.14s ease,
    width 0.14s ease;
}

.tests-guide__dot.is-past {
  background: color-mix(in srgb, var(--accent) 40%, transparent);
}

.tests-guide__dot.is-on {
  width: 12px;
  background: var(--accent);
}

.tests-guide__title {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.45;
  /* 菜单条目的文字色（--menu-text），跟着 --menu-bg 的明暗一起换 */
  color: var(--menu-text);
}

.tests-guide__text {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-dim);
}

/* 当前该做的动作：紧跟标题、用正文色，比下面的解释更先被读到 */
.tests-guide__status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 6px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--menu-text);
}

.tests-guide__signal {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: var(--accent);
  animation: tests-guide-blink 1.4s ease-in-out infinite;
}

.tests-guide__status.is-done {
  color: var(--ok);
}

.tests-guide__status.is-done .tests-guide__signal {
  background: var(--ok);
  animation: none;
}

.tests-guide__status.is-notice {
  color: var(--warn, var(--text-dim));
}

.tests-guide__status.is-notice .tests-guide__signal {
  background: var(--warn, var(--text-dim));
  animation: none;
}

@keyframes tests-guide-blink {
  0%,
  100% {
    opacity: 0.35;
  }
  50% {
    opacity: 1;
  }
}

/* 动作行与正文之间画一条菜单分隔线（--menu-separator，1px）：卡片里「跳过 / 退出」
   是唯一的可点区，用菜单那套「分隔 + 条目」的结构把它和说明文字分开。 */
.tests-guide__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--menu-separator);
}

.tests-guide__spacer {
  flex: 1 1 auto;
}

/* 幽灵按钮 = 菜单里的次要条目：常态 --menu-muted，悬停换成菜单那枚深蓝胶囊
   （--menu-hover-bg / --menu-hover-text），圆角用菜单条目的 4px × --menu-scale。
   不再自带描边 —— 菜单条目没有描边，也不该有。 */
.tests-guide__ghost {
  height: 24px;
  padding: 0 calc(6px * var(--menu-scale));
  border: none;
  border-radius: calc(4px * var(--menu-scale));
  background: transparent;
  color: var(--menu-muted);
  font-family: var(--ui-font);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.1s ease,
    color 0.1s ease;
}

:where(html.is-hoverable) .tests-guide__ghost:hover {
  color: var(--menu-hover-text);
  background: var(--menu-hover-bg);
}

/* 主按钮（邀请条的「试一下」/ 收尾卡的「展开评测区」）：菜单里被高亮的那一条 */
.tests-guide__primary {
  height: 24px;
  padding: 0 calc(8px * var(--menu-scale));
  border: none;
  border-radius: calc(4px * var(--menu-scale));
  background: transparent;
  color: var(--accent);
  font-family: var(--ui-font);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.1s ease,
    color 0.1s ease;
}

:where(html.is-hoverable) .tests-guide__primary:hover {
  color: var(--menu-hover-text);
  background: var(--menu-hover-bg);
}

@media (prefers-reduced-motion: reduce) {
  .tests-guide__ring,
  .tests-guide__signal,
  .tests-guide__invite {
    animation: none;
  }
}
</style>
