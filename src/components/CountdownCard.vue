<template>
  <Teleport to="body">
    <div
      v-if="countdown.open"
      ref="cardEl"
      class="cd-card"
      :class="{
        'is-locked': countdown.locked,
        'is-dragging': dragMode === 'move',
        'is-compact': compact,
        'is-run-bar': !compact,
        'is-setup': phase === 'setup' && !compact,
      }"
      :style="cardStyle"
      role="group"
      :aria-label="t('countdown.title')"
      @pointerdown="onPointerDown"
    >
      <!-- ===== 窄屏胶囊态（2026-12-10 Step 3）=====
           全站最小的一枚浮卡：只有「图标 + 剩余时间」。刻意**不放任何按钮** ——
           120×34 里再塞一颗 × 就要把时间挤掉；关闭钮在展开后的抬头里，两击关一张卡
           比误触强。点它一下展开完整面板（手势收尾的吞点见 script 的 stopDrag）。 -->
      <button
        v-if="compact"
        type="button"
        class="cd-capsule"
        :class="`is-${phase}`"
        :title="t('countdown.expand')"
        :aria-label="t('countdown.expand')"
        @click.stop="onCapsuleClick"
      >
        <AppIcon name="clock" :size="14" />
        <span class="cd-capsule__time">{{ capsuleTime }}</span>
      </button>

      <template v-else>
        <!-- ===== 运行中 / 已暂停：44px 单行极客横条 =====
             2026-12-12 结构二：一行读完「状态点 + 数字 → 暂停/停止 → 细竖线 → 锁/收起/关闭」，
             底部贴边 2px 进度条。不再有独立标题行，也不再有底部双列大按钮。
             设置态与结束态仍走下面那套顶栏 + 区块结构，一个字没动。 -->
        <div v-if="runBar" class="cd-bar" :class="{ 'is-urgent': urgent, 'is-paused': phase === 'paused' }">
          <!-- 进度环：20px 细环，弧长 = 剩余比例；暂停变灰、临近结束变警示色 -->
          <svg
            class="cd-ring"
            viewBox="0 0 20 20"
            width="20"
            height="20"
            role="progressbar"
            :aria-valuenow="Math.round(progress)"
            :aria-label="t(`countdown.status.${phase}`)"
          >
            <circle class="cd-ring__track" cx="10" cy="10" r="8" />
            <circle
              class="cd-ring__arc"
              cx="10"
              cy="10"
              r="8"
              :stroke-dasharray="RING_C"
              :stroke-dashoffset="ringOffset"
            />
          </svg>
          <div class="cd-clock cd-bar__clock">
            <template v-if="countdown.withHours">
              <span>{{ parts.h }}</span><span class="cd-colon">:</span>
            </template>
            <span>{{ parts.m }}</span><span class="cd-colon">:</span><span>{{ parts.s }}</span>
          </div>

          <!-- 主动作：暂停 / 继续（无底，悬停才出灰底）。其余动作收进「⋯」菜单。 -->
          <template v-if="!countdown.locked">
            <button
              type="button"
              class="cd-bar__btn"
              data-no-drag
              data-testid="cd-play"
              :title="t(phase === 'paused' ? 'countdown.resume' : 'countdown.pause')"
              :aria-label="t(phase === 'paused' ? 'countdown.resume' : 'countdown.pause')"
              @pointerdown.stop
              @click.stop="toggleCountdownPause"
            >
              <AppIcon :name="phase === 'paused' ? 'play' : 'pause'" :size="14" :stroke-width="1.6" />
            </button>
            <button
              ref="moreBtn"
              type="button"
              class="cd-bar__btn"
              :class="{ 'is-open': Boolean(moreAt) }"
              data-no-drag
              data-testid="cd-more"
              aria-haspopup="menu"
              :aria-expanded="Boolean(moreAt)"
              :title="t('countdown.more')"
              :aria-label="t('countdown.more')"
              @pointerdown.stop
              @click.stop="toggleMore"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </button>
          </template>
        </div>

        <!-- ===== 设置时长：与运行条同一形态的单行（2026-12-11 重构）=====
             「时钟图标 + 时:分:秒 输入 + 开始钮 + ⋯」。没有顶栏、没有预设、没有大按钮；
             空白处仍可拖动（只有输入框与按钮带 data-no-drag）。 -->
        <div v-else-if="phase === 'setup'" class="cd-bar cd-setup">
          <AppIcon class="cd-setup__icon" name="clock" :size="16" :stroke-width="1.6" />
          <div class="cd-dms">
            <template v-for="(field, i) in DMS_FIELDS" :key="field.key">
              <span v-if="i > 0" class="cd-sep">:</span>
              <label>
                <input
                  v-model.number="countdown.form[field.key]"
                  type="number"
                  min="0"
                  :max="field.max"
                  inputmode="numeric"
                  data-no-drag
                  :aria-label="t(field.unitKey)"
                  @pointerdown.stop
                  @focus="$event.target.select()"
                  @blur="clampCountdownForm"
                  @keydown.enter.prevent="startCountdown"
                />
                <i>{{ t(field.unitKey) }}</i>
              </label>
            </template>
          </div>
          <button
            type="button"
            class="cd-bar__btn cd-start"
            :disabled="formSeconds <= 0"
            data-no-drag
            data-testid="cd-start"
            :title="t('countdown.start')"
            :aria-label="t('countdown.start')"
            @pointerdown.stop
            @click.stop="startCountdown"
          >
            <AppIcon name="play" :size="14" :stroke-width="1.6" />
          </button>
          <button
            v-if="narrowLayout"
            ref="moreBtn"
            type="button"
            class="cd-bar__btn"
            :class="{ 'is-open': Boolean(moreAt) }"
            data-no-drag
            data-testid="cd-more"
            aria-haspopup="menu"
            :aria-expanded="Boolean(moreAt)"
            :title="t('countdown.more')"
            :aria-label="t('countdown.more')"
            @pointerdown.stop
            @click.stop="toggleMore"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </button>
          <!-- 桌面没有别的动作可收，直接放关闭钮；窄屏还有「收起」，才用「⋯」 -->
          <button
            v-else
            type="button"
            class="cd-bar__btn"
            data-no-drag
            data-testid="cd-close"
            :title="t('countdown.close')"
            :aria-label="t('countdown.close')"
            @pointerdown.stop
            @click.stop="closeCountdown"
          >
            <AppIcon name="close" :size="14" :stroke-width="1.6" />
          </button>
        </div>

        <!-- ===== 结束：满环警示色 + 00:00 + 「时间到」 + 重置 + ⋯ ===== -->
        <div v-else class="cd-bar is-done is-urgent">
          <svg class="cd-ring" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
            <circle class="cd-ring__track" cx="10" cy="10" r="8" />
            <circle class="cd-ring__arc" cx="10" cy="10" r="8" :stroke-dasharray="RING_C" />
          </svg>
          <div class="cd-clock cd-bar__clock">
            <template v-if="countdown.withHours">
              <span>{{ parts.h }}</span><span class="cd-colon">:</span>
            </template>
            <span>{{ parts.m }}</span><span class="cd-colon">:</span><span>{{ parts.s }}</span>
          </div>
          <span class="cd-done">{{ t('countdown.done') }}</span>
          <template v-if="!countdown.locked">
            <button
              type="button"
              class="cd-bar__btn"
              data-no-drag
              data-testid="cd-reset"
              :title="t('countdown.reset')"
              :aria-label="t('countdown.reset')"
              @pointerdown.stop
              @click.stop="cancelCountdown"
            >
              <AppIcon name="reset" :size="14" :stroke-width="1.6" />
            </button>
            <button
              ref="moreBtn"
              type="button"
              class="cd-bar__btn"
              :class="{ 'is-open': Boolean(moreAt) }"
              data-no-drag
              data-testid="cd-more"
              aria-haspopup="menu"
              :aria-expanded="Boolean(moreAt)"
              :title="t('countdown.more')"
              :aria-label="t('countdown.more')"
              @pointerdown.stop
              @click.stop="toggleMore"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </button>
          </template>
        </div>

        <!-- ===== 锁定态：只剩环与一颗常显解锁按钮 ===== -->
        <button
          v-if="countdown.locked"
          type="button"
          class="cd-unlock"
          :class="{ 'is-peek': fabPeek, 'is-hover': hoverNear }"
          :style="unlockStyle"
          data-no-drag
          :title="t('countdown.unlock')"
          :aria-label="t('countdown.unlock')"
          @pointerdown.stop
          @click.stop="onToggleLock"
        >
          <AppIcon name="unlock" :size="12" />
          <span>{{ t('countdown.unlockShort') }}</span>
        </button>

      </template>
    </div>
    <ContextMenu
      v-if="moreAt && countdown.open"
      :x="moreAt.x"
      :y="moreAt.y"
      :anchor-rect="moreAt.rect"
      :items="moreItems"
      @select="onMoreSelect"
      @close="moreAt = null"
    />
  </Teleport>
</template>

<script setup>
/**
 * CountdownCard —— 全站悬浮倒计时卡（演示版 ellipse-demo 的移植）。
 *
 * 【与演示版的差别】
 * - 圆环改成纯 SVG 自绘（stroke-dasharray / dashoffset），不再依赖 vue-ellipse-progress；
 * - 颜色一律走 base.css 的变量，深 / 浅两套主题自动成立；
 * - 状态与计时在 services/countdown.js（单例 + 持久化），组件只负责画与手势；
 * - 文案走 i18n，中英两栏；
 * - 几何量存设计 px，渲染处过 px() —— 与全站 UI 缩放同一套口径，拖拽时把物理位移
 *   除以当前倍数再落盘，换档位后卡片按同一比例长大。
 *
 * 【为什么数字不塞进 SVG】SVG 文本不吃 rem / 字体回退链，字号还得手算 baseline；
 * 用绝对定位的 DOM 盖在环心，居中与字距都交给 CSS。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ContextMenu from './ContextMenu.vue'
import { t } from '../i18n/index.js'
import { px, uiScale } from '../composables/useUiScale.js'
import { swallowGestureTail } from '../composables/useMobileKeyboard.js'
import { layoutMode } from '../services/shellSettings.js'
import {
  COUNTDOWN_COMPACT_H,
  COUNTDOWN_COMPACT_W,
  COUNTDOWN_MIN_H,
  cancelCountdown,
  clampCountdownBox,
  clampCountdownForm,
  closeCountdown,
  countdown,
  countdownCompact,
  countdownFormSeconds as formSeconds,
  countdownParts as parts,
  countdownProgress as progress,
  setCountdownCompact,
  startCountdown,
  toggleCountdownLock,
  toggleCountdownPause,
} from '../services/countdown.js'

const phase = computed(() => countdown.phase)

/**
 * 窄屏判据（与 shellSettings 同一个 ref 的派生）。**只在这里读**：
 * 胶囊态、「收起为胶囊」那颗按钮都挂在这上面，桌面下这两样一律不成立。
 */
const narrowLayout = computed(() => layoutMode.value !== 'desktop-wide')

/**
 * 此刻是不是胶囊态。
 *
 * 三道闸：服务里的运行态（打开时按窄屏判过一次）、**当下的窄屏判据**、以及未锁定 ——
 * 锁定态是「只剩一个环、点击穿透」，与「一颗可点的胶囊」互斥；挂锁期间按锁定画。
 * 桌面端因为第二道闸永远是 false，形态 / 拖拽 / 缩放一个像素都没变。
 */
const compact = computed(
  () => countdownCompact.value && narrowLayout.value && !countdown.locked,
)

/**
 * 运行中 / 已暂停的展开态（2026-12-12「结构二」）。
 *
 * 这两个阶段不再用「顶栏 + 大数字 + 底部双列」，而是压缩成一条 44px 的极客横条；
 * 设置态 / 结束态继续走旧结构。形态只影响画法，计时与持久化全在 services/countdown.js，
 * 一条没改。
 */
const runBar = computed(() => phase.value === 'running' || phase.value === 'paused')

/** 胶囊上的时间：设置阶段显示「待开始的时长」，跑起来就是剩余量（与环心同一份读数） */
const capsuleTime = computed(() => {
  const pad = (n) => String(Math.floor(n)).padStart(2, '0')
  if (phase.value === 'setup') {
    const total = formSeconds.value
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
  }
  const p = parts.value
  return countdown.withHours ? `${p.h}:${p.m}:${p.s}` : `${p.m}:${p.s}`
})

/** 设置态三个输入的字段表（key 对应 countdown.form 的 h / m / s） */
const DMS_FIELDS = [
  { key: 'h', max: 99, unitKey: 'countdown.hours' },
  { key: 'm', max: 59, unitKey: 'countdown.minutes' },
  { key: 's', max: 59, unitKey: 'countdown.seconds' },
]

/** 进度环周长（r = 8）：dasharray 取整圈，dashoffset 按剩余比例扣掉已用部分 */
const RING_C = 2 * Math.PI * 8
const ringOffset = computed(() => RING_C * (1 - Math.min(100, Math.max(0, progress.value)) / 100))

/** 临近结束：运行中且剩余不足 10% —— 环与数字改警示色（暂停时不报警） */
const urgent = computed(() => phase.value === 'running' && progress.value <= 10)

// ---------------------------------------------------------------- 「⋯」菜单
const cardEl = ref(null)
const moreBtn = ref(null)
const moreAt = ref(null)

function toggleMore() {
  if (moreAt.value) {
    moreAt.value = null
    return
  }
  const rect = moreBtn.value?.getBoundingClientRect()
  if (!rect) return
  moreAt.value = { x: rect.left, y: rect.bottom + 4, rect }
}

const moreItems = computed(() => {
  const items = []
  if (phase.value === 'setup') {
    // 开始钮就在条上，菜单里只剩窗口动作（窄屏的「收起」与「关闭」）
  } else if (phase.value === 'done') {
    items.push({ id: 'reset', label: t('countdown.reset') })
  } else {
    items.push({ id: 'pause', label: t(phase.value === 'paused' ? 'countdown.resume' : 'countdown.pause') })
    items.push({ id: 'stop', label: t('countdown.cancel') })
  }
  if (phase.value !== 'setup') items.push({ id: 'lock', label: t('countdown.lock') })
  if (narrowLayout.value) items.push({ id: 'collapse', label: t('countdown.collapse') })
  items.push({ id: 'div', divider: true }, { id: 'close', label: t('countdown.close') })
  return items
})

function onMoreSelect(id) {
  moreAt.value = null
  if (id === 'reset') cancelCountdown()
  else if (id === 'pause') toggleCountdownPause()
  else if (id === 'stop') cancelCountdown()
  else if (id === 'lock') onToggleLock()
  else if (id === 'collapse') collapseToCapsule()
  else if (id === 'close') closeCountdown()
}

// ---------------------------------------------------------------- 几何
const unlockStyle = computed(() => ({ top: `${px(10)}px` }))

const cardStyle = computed(() => {
  const x = countdown.x ?? 24
  const y = countdown.y ?? 24
  // 胶囊态按 COUNTDOWN_COMPACT_* 写死；其余形态（设置 / 运行 / 结束）都是 44px 单行条：
  // 设置态定宽 300（窄屏收进视口），运行 / 结束由内容撑开。
  let width = 'auto'
  if (compact.value) width = `${px(COUNTDOWN_COMPACT_W)}px`
  else if (phase.value === 'setup')
    width = narrowLayout.value
      ? 'min(300px, calc(100vw - var(--workspace-pad) * 2))'
      : `${px(countdown.w)}px`
  return {
    left: `${px(x)}px`,
    top: `${px(y)}px`,
    width,
    height: compact.value ? `${px(COUNTDOWN_COMPACT_H)}px` : `${px(COUNTDOWN_MIN_H)}px`,
  }
})

// ---------------------------------------------------------------- 胶囊 ⇄ 完整卡
/* 两个方向的换形都以**右下角**为锚：完整卡的右下角收成胶囊的右下角（反之亦然），
   来回都在同一角，不会「一收就跑到屏幕另一头」。窄屏上完整卡展开后本来就贴着
   图标栏上沿，右下角正是胶囊最该待的地方。
   位置是设计 px，两边的差也都是设计 px，不用过缩放。 */
// 收起前量一次实际尺寸（运行 / 结束态宽度由内容撑开），展开时按它回位
let lastBox = null

function collapseToCapsule() {
  const scale = uiScale.value || 1
  const el = cardEl.value
  const w = el ? el.offsetWidth / scale : countdown.w
  const h = el ? el.offsetHeight / scale : countdown.h
  lastBox = { w, h }
  countdown.x = (countdown.x ?? 0) + (w - COUNTDOWN_COMPACT_W)
  countdown.y = (countdown.y ?? 0) + (h - COUNTDOWN_COMPACT_H)
  setCountdownCompact(true)
  clampCountdownBox()
}

function expandCard() {
  const box = lastBox ?? { w: countdown.w, h: countdown.h }
  countdown.x = (countdown.x ?? 0) - (box.w - COUNTDOWN_COMPACT_W)
  countdown.y = (countdown.y ?? 0) - (box.h - COUNTDOWN_COMPACT_H)
  setCountdownCompact(false)
  clampCountdownBox({ inside: true })
}

/**
 * 胶囊上的那一下点击。
 *
 * 指针那一路不靠 click：`onPointerDown` 里 preventDefault 过（拖动必需），触屏的
 * 兼容 click 不一定来；所以展开在 `stopDrag` 的轻点判定里就做完了，这里只服务
 * 键盘（Enter / Space 会派一个没有 pointerdown 的 click）。
 *
 * 还要挡住「拖完那一发 click」：胶囊是跟着手走的，按下与抬手都落在它身上，
 * 浏览器照样会补一个 click —— 不拦就会「拖一下就变成展开」。
 */
let tapHandled = false
let dragMoved = false

function onCapsuleClick() {
  const dragged = dragMoved
  dragMoved = false
  if (tapHandled) {
    tapHandled = false
    return
  }
  if (dragged) return
  expandCard()
}

// 设置态 → 运行态：卡片从 300×200 收成 44px 横条，宽高都变了。位置若因形态切换
// 落到视口外（例如设置卡贴着屏幕底），按当前安全区重新夹一遍 —— 窄屏口径仍是
// 顶部 44 / 底部让开悬浮胶囊，桌面维持老的可拖出边界。
watch(phase, (next, prev) => {
  if (next === 'running' && prev === 'setup') clampCountdownBox({ inside: narrowLayout.value })
})

// 卡没开着就什么也不做 —— 形态在 openCountdown 里按当时的视口定过了。
watch(narrowLayout, (narrow) => {
  if (!countdown.open) return
  if (!narrow) {
    setCountdownCompact(false)
    clampCountdownBox()
    return
  }
  if (countdown.locked) return
  setCountdownCompact(true)
  clampCountdownBox()
})

// ---------------------------------------------------------------- 拖拽 / 缩放 / 触屏手势
/* 单指（或鼠标）拖动移动、双击环心暂停 / 继续。
   所有指针按 pointerId 记账：任一根抬起即收手。
   触屏的 tap 在 pointerup 里自己判 —— 触屏上 click / dblclick 的时序不可靠，
   而且拖动与点击共用同一次 pointerdown。 */
const dragMode = ref(null)
let origin = null
const pointers = new Map()
let ringTapAt = 0
let ringTapX = 0
let ringTapY = 0

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max))

function onPointerDown(event) {
  if (countdown.locked || event.button !== 0) return
  if (event.target.closest('[data-no-drag]')) return

  tapHandled = false
  dragMoved = false
  pointers.set(event.pointerId, {
    x: event.clientX,
    y: event.clientY,
    // 按下那一刻的坐标。上面的 x/y 会随 pointermove 更新（捏合要用当前点），
    // 判「有没有真的挪动」只能认这一对 —— 拿被更新的 x/y 去比，距离恒等于 0。
    downX: event.clientX,
    downY: event.clientY,
    inRing: Boolean(event.target.closest('.cd-bar')),
    pointerType: event.pointerType,
    time: performance.now(),
  })

  // 卡片尺寸固定，没有缩放：第二根手指落下去也只是「两只手一起拖」
  if (!origin) {
    dragMode.value = 'move'
    origin = { px: event.clientX, py: event.clientY, x: countdown.x, y: countdown.y }
  }

  document.body.style.cursor = 'grabbing'
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
  event.preventDefault()
}

function onPointerMove(event) {
  const tracked = pointers.get(event.pointerId)
  if (tracked) {
    tracked.x = event.clientX
    tracked.y = event.clientY
  }

  const scale = uiScale.value || 1

  if (!origin) return
  // 指针位移是物理 px，存档是设计 px —— 这里除以倍数，卡片才跟手
  const dx = (event.clientX - origin.px) / scale
  const dy = (event.clientY - origin.py) / scale
  // 拖没拖动：胶囊要拿它挡掉「拖完补发的那一发 click」（见 onCapsuleClick）
  if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragMoved = true

  if (dragMode.value === 'move') {
    if (compact.value) {
      // 胶囊：先跟着手走，边界交给 clampCountdownBox() 现算 —— 与落盘时同一套
      // （整颗留在视口里、底部让开图标栏），不必在这里再抄一份公式
      countdown.x = origin.x + dx
      countdown.y = origin.y + dy
      clampCountdownBox()
      return
    }
    if (narrowLayout.value) {
      // 窄屏展开态：顶部让开页签栏（44），底部让开悬浮胶囊（66）——
      // 与展开时 clampCountdownBox({ inside: true }) 的口径一致，拖动也不会把卡塞进栏底。
      countdown.x = clamp(
        origin.x + dx,
        -countdown.w + 80 / scale,
        (window.innerWidth - 80) / scale,
      )
      countdown.y = clamp(
        origin.y + dy,
        44 / scale,
        (window.innerHeight - px(countdown.h) - 66) / scale,
      )
      return
    }
    countdown.x = clamp(origin.x + dx, -countdown.w + 80 / scale, (window.innerWidth - 80) / scale)
    countdown.y = clamp(origin.y + dy, 0, (window.innerHeight - 44) / scale)
  }
}

/** 双击环心：暂停 / 继续。两击间隔 320ms、落点相距 24px 以内才算 */
function registerRingTap(x, y) {
  const now = performance.now()
  if (now - ringTapAt <= 320 && Math.hypot(x - ringTapX, y - ringTapY) <= 24) {
    ringTapAt = 0
    toggleCountdownPause()
    return
  }
  ringTapAt = now
  ringTapX = x
  ringTapY = y
}

function stopDrag(event) {
  const start = event ? pointers.get(event.pointerId) : null
  if (event) pointers.delete(event.pointerId)

  // 轻点：没位移、时间够短、指针已全部抬起。
  // 「没位移」用按下时的坐标算（`downX`）—— 记账里那份 x/y 会被 pointermove 更新，
  // 拿它比恒等于 0。环心那条老判据（`start.x`）保持原样不动：桌面双击暂停是它一直在守的。
  const isTap =
    event?.type === 'pointerup' &&
    pointers.size === 0 &&
    dragMode.value === 'move' &&
    !!start &&
    performance.now() - start.time < 300

  if (origin) clampCountdownBox()
  dragMode.value = null
  origin = null
  pointers.clear()
  document.body.style.cursor = ''
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)

  if (!isTap) return

  if (compact.value) {
    // 拖完抬手不算点：胶囊跟着手走，按下与抬手都落在它身上
    if (Math.hypot(event.clientX - start.downX, event.clientY - start.downY) >= 8) return
    // 展开这一发手势的收尾（合成 click / 兼容鼠标事件）不许落到刚画出来的面板上：
    // 胶囊在右下角，而抬头那排按钮也在右边，不吞就会「点一下展开、同一发又把它关了」。
    tapHandled = true
    expandCard()
    swallowGestureTail({ alreadyLifted: true })
    return
  }

  if (
    start.pointerType !== 'mouse' &&
    start.inRing &&
    (phase.value === 'running' || phase.value === 'paused')
  ) {
    registerRingTap(event.clientX, event.clientY)
  }
}

// ---------------------------------------------------------------- 锁定态提示
/* 锁定后整卡 pointer-events: none，拿不到 :hover，所以用 window 的 pointermove
   判断指针是否落进卡片矩形 —— 与演示版同一种做法 */
const hoverNear = ref(false)
const HOVER_PAD = 10

function onWindowPointerMove(event) {
  if (!countdown.locked) {
    if (hoverNear.value) hoverNear.value = false
    return
  }
  const left = px(countdown.x ?? 0)
  const top = px(countdown.y ?? 0)
  const right = left + px(countdown.w)
  const bottom = top + px(countdown.h)
  hoverNear.value =
    event.clientX >= left - HOVER_PAD &&
    event.clientX <= right + HOVER_PAD &&
    event.clientY >= top - HOVER_PAD &&
    event.clientY <= bottom + HOVER_PAD
}

const fabPeek = ref(false)
let peekTimer = 0

// 锁定那一刻短暂自亮一次，好让人知道解锁胶囊在哪
const stopPeek = () => window.clearTimeout(peekTimer)
const startPeek = () => {
  fabPeek.value = true
  stopPeek()
  peekTimer = window.setTimeout(() => (fabPeek.value = false), 1500)
}

function onToggleLock() {
  stopDrag()
  toggleCountdownLock()
  if (countdown.locked) {
    startPeek()
  } else {
    stopPeek()
    fabPeek.value = false
    hoverNear.value = false
  }
}

/**
 * 点输入框以外的任何地方都让输入框失焦。
 * 卡片自己的 pointerdown 为了拖动调用了 preventDefault（会连带吃掉浏览器的「失焦」），
 * 页面其它位置的组件也可能这么做，所以不等浏览器，在捕获阶段直接 blur。
 */
function onDocPointerDown(event) {
  const active = document.activeElement
  if (!active || !active.matches?.('.cd-dms input')) return
  if (event.target instanceof Element && event.target.closest('.cd-dms input')) return
  active.blur()
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointerDown, true)
  // 冷启动就恢复上次打开状态的卡：视口可能变了（换屏 / 转屏 / 改缩放），先收回可视区
  if (countdown.open) clampCountdownBox()
  window.addEventListener('pointermove', onWindowPointerMove, { passive: true })
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown, true)
  stopPeek()
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
  document.body.style.cursor = ''
})
</script>

<style scoped>
/* 几何：位置与尺寸由脚本按设计 px 写在内联样式上（已乘缩放倍数）；
   下面所有 px 走 postcss-pxtorem，与卡片一起等比放大。
   颜色只引用 base.css 变量，两套主题自动成立。

   2026-12-12 方案 B：三态统一纯平哑光外壳 —— 与文件抽屉 / 窄屏合一浮层同一套
   「实底 + 零描边 + 大圆角 + 单层柔影」，不再有磨砂、内描边高光与投影光晕。 */
.cd-card {
  position: fixed;
  z-index: 110;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding: 14px;
  /* 三态同一外壳（2026-12-11 重构）：与补全菜单 / hover 气泡同口径 ——
     --bg-raised 底 + 6px 圆角 + 轻阴影（零描边：外圈亮线不符合站内风格） */
  border: none;
  outline: none;
  border-radius: 6px;
  background: var(--bg-raised);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.32);
  /* 圆角边之外一律不画：解锁胶囊、缩放手柄再怎么变，都不会漏到边框外面 */
  overflow: hidden;
  color: var(--text);
  font-family: var(--ui-font);
  user-select: none;
  cursor: grab;
  touch-action: none;
}

:root[data-scheme='light'] .cd-card {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}

.cd-card.is-dragging {
  cursor: grabbing;
}

/* 锁定：外框整个消失，只剩读数与进度条，点击穿透到下面的页面。
   头部槽位保留（透明、不可见），否则内容会突然上移、和锁定前对不上。 */
.cd-card.is-locked {
  background: transparent;
  box-shadow: none;
  cursor: default;
  pointer-events: none;
}

.cd-card.is-locked::before {
  content: '';
  flex: none;
  height: 26px;
}

/* ---------------------------------------------------------------- 运行 / 暂停：单行读数条
   2026-12-11 重构：时间是主角 —— 「进度环 + 22px 数字」在左，右边只留一个无底的暂停 / 继续
   和一个「⋯」菜单（停止 / 锁定 / 收起 / 关闭）。外壳与站内浮层同一口径：
   --bg-raised 底 + 6px 圆角 + 轻阴影（零描边：外圈亮线不符合站内风格）。宽度 auto 并夹在 max-width 里。 */
.cd-card.is-run-bar {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 0;
  width: auto;
  max-width: calc(100vw - var(--workspace-pad) * 2);
  padding: 0 6px 0 14px;
  border: none;
  outline: none;
  border-radius: 6px;
  background: var(--bg-raised);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.32);
}

:root[data-scheme='light'] .cd-card.is-run-bar {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}

/* 锁定：让出底、描边与阴影，只剩环与读数 */
.cd-card.is-run-bar.is-locked {
  background: transparent;
  box-shadow: none;
}

.cd-bar {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  height: 100%;
  min-width: 0;
  /* 状态色一处定：环与数字都吃它 */
  --cd-tone: var(--accent-text, var(--accent));
}

.cd-bar.is-paused {
  --cd-tone: var(--text-faint);
}

.cd-bar.is-urgent {
  --cd-tone: var(--fail);
}

.cd-ring {
  flex: none;
  margin-right: 10px;
  transform: rotate(-90deg);
}

.cd-ring__track,
.cd-ring__arc {
  fill: none;
  stroke-width: 2;
}

.cd-ring__track {
  stroke: var(--border-soft);
}

.cd-ring__arc {
  stroke: var(--cd-tone);
  stroke-linecap: round;
  transition: stroke-dashoffset 0.25s linear, stroke 0.16s ease;
}

.cd-bar .cd-bar__clock {
  font-size: 22px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0.02em;
  color: var(--text);
  transition: color 0.16s ease;
}

.cd-bar.is-paused .cd-bar__clock {
  color: var(--text-dim);
}

.cd-bar.is-urgent .cd-bar__clock {
  color: var(--fail);
}

.cd-bar .cd-bar__clock .cd-colon {
  color: var(--text-dim);
  opacity: 0.7;
}

/* 无底单色图标钮：悬停才出灰底，「⋯」展开时保持灰底 */
.cd-bar__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  height: 28px;
  margin-left: 4px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.cd-bar__btn:first-of-type {
  margin-left: 12px;
}

.cd-setup .cd-bar__btn:first-of-type {
  margin-left: 10px;
}

:where(html.is-hoverable) .cd-bar__btn:hover,
.cd-bar__btn.is-open,
.cd-bar__btn:active {
  background: var(--bg-hover);
  color: var(--text);
}

.cd-bar__btn:focus-visible {
  outline: 1px solid var(--focus);
  outline-offset: -1px;
}

/* ---------------------------------------------------------------- 窄屏胶囊态
   2026-12-10 Step 3：窄屏打开时默认是这一形态 —— 120×36 的胶囊，只有图标与剩余
   时间。尺寸由 services/countdown.js 的 COUNTDOWN_COMPACT_* 走内联样式（过 px()，
   跟着 UI 缩放），这里只管观感与裁切。

   2026-12-12 方案 B：胶囊彻底去立体 —— 外圈亮边、顶部内凹高光、图标外发光全部
   移除，配方直接对齐底部悬浮胶囊：实底 + 零描边 + 999 圆角 + 单层柔影。
   2026-12-11 晚：面仍是 --bg-sidebar-solid —— 与回退后的文件抽屉保持同一阶（verify 的 J3
   正是拿抽屉面当基准的）。底部那条图标签胶囊不是浮窗、同样是 --bg-sidebar-solid 半透。 */
:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .cd-card.is-compact {
  padding: 0;
  border: none;
  outline: none;
  border-radius: 999px;
  background: var(--bg-sidebar-solid);
  backdrop-filter: none;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
}

:root[data-scheme='light'] .cd-card.is-compact {
  box-shadow:
    0 4px 16px rgba(0, 0, 0, 0.08),
    0 0 0 1px rgba(0, 0, 0, 0.06);
}

:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .cd-card.is-compact.is-dragging {
  cursor: grabbing;
}

.cd-capsule {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  height: 100%;
  padding: 0 12px;
  border: none;
  outline: none;
  background: transparent;
  /* 图标走 currentColor（AppIcon 的 stroke），时间单独压回正文色：
     整颗只有 120px，给数字上状态色就花了 */
  color: var(--text-dim);
  font-family: var(--mono-font);
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
  /* 跟随卡片那支 grab / grabbing：胶囊既能拖也能点，光标说「能拖」比「能点」更准 */
  cursor: inherit;
  touch-action: none;
}

.cd-capsule__time {
  color: var(--text);
  line-height: 1;
  white-space: nowrap;
}

/* 状态只由图标颜色说：运行中扁平绿、暂停琥珀、结束红。不做呼吸 / 发光。 */
.cd-capsule.is-running {
  color: var(--ok);
}

.cd-capsule.is-paused {
  color: var(--warn);
}

.cd-capsule.is-done {
  color: var(--fail);
}

.cd-capsule.is-done .cd-capsule__time {
  color: var(--fail);
}

/* 可悬停设备给一档浅底：胶囊没有边框，不亮一下不知道它是能点的 */
:where(html.is-hoverable) .cd-capsule:hover {
  background: var(--bg-hover);
}

.cd-capsule:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
  /* 焦点环画在胶囊里侧：卡片的 overflow: hidden 会把外圈切掉 */
}

/* ---------------------------------------------------------------- 读数（运行 / 结束共用） */
.cd-clock {
  display: flex;
  align-items: baseline;
  color: var(--text);
  font-family: var(--mono-font);
  font-size: 22px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.cd-colon {
  padding: 0 0.04em;
  color: var(--text-dim);
  opacity: 0.7;
}

/* ---------------------------------------------------------------- 设置时长（单行）
   「时钟图标 · 时:分:秒 · ▶ · ⋯」，与运行条同高同外壳。数字输入无底无框：
   平时像读数，聚焦时才出一圈 1px 焦点环。单位小字跟在数字右侧。 */
.cd-setup {
  gap: 0;
}

.cd-setup__icon {
  flex: none;
  margin-right: 10px;
  color: var(--text-dim);
}

.cd-dms {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  gap: 0;
}

.cd-dms label {
  display: inline-flex;
  align-items: baseline;
  gap: 2px;
}

.cd-dms input {
  width: 2ch;
  min-width: 34px;
  height: 32px;
  padding: 0;
  text-align: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: var(--mono-font);
  font-size: 22px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  outline: none;
  transition: background-color 0.16s ease, box-shadow 0.16s ease;
  -moz-appearance: textfield;
}

.cd-dms input::-webkit-outer-spin-button,
.cd-dms input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

:where(html.is-hoverable) .cd-dms input:hover {
  background: var(--bg-hover);
}

.cd-dms input:focus {
  background: var(--bg-hover);
  box-shadow: inset 0 0 0 1px var(--focus);
}

.cd-dms i {
  font-style: normal;
  font-size: 11px;
  line-height: 1;
  color: var(--text-dim);
}

.cd-sep {
  padding: 0 6px;
  color: var(--text-dim);
  font-family: var(--mono-font);
  font-size: 18px;
  opacity: 0.7;
}

/* 窄屏：300px 里要塞下 图标 + 三组「数字 + 单位」+ 两个按钮，原尺寸会把单位挤到按钮底下。
   收掉时钟图标（运行条里它已由进度环代替，设置态不必留），输入收窄、分隔收紧。 */
:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .cd-setup__icon {
  display: none;
}

:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .cd-dms input {
  width: 30px;
  min-width: 0;
  font-size: 20px;
}

:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .cd-sep {
  padding: 0 4px;
}

/* 开始钮：与运行条的暂停钮同一套无底图标钮（样式全走 .cd-bar__btn），这里只管禁用态 */
.cd-start:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* ---------------------------------------------------------------- 结束态 */
.cd-bar.is-done .cd-ring__arc {
  stroke-dashoffset: 0;
}

.cd-done {
  margin-left: 10px;
  color: var(--fail);
  font-size: 12px;
  white-space: nowrap;
}

/* ---------------------------------------------------------------- 锁定态的解锁按钮
   圆角 10px：26px 高装得下 10+10，不落到「相邻两角之和超边长被夹成半圆」那条；
   与设置区的输入框 / 预设 / 主按钮取同一档（2026-10-24 全站禁用胶囊形）。 */
.cd-unlock {
  position: absolute;
  left: 50%;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 11px 0 8px;
  border: 1px solid var(--ok);
  border-radius: 10px;
  background: var(--bg-raised);
  box-shadow: var(--toast-shadow);
  color: var(--ok);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  pointer-events: auto;
  opacity: 0;
  transform: translateX(-50%) scale(0.92);
  transition: opacity 0.18s ease, transform 0.18s ease, background-color 0.18s ease,
    color 0.18s ease;
}

.cd-unlock.is-hover,
:where(html.is-hoverable) .cd-unlock:hover,
.cd-unlock:focus-visible,
.cd-unlock.is-peek {
  opacity: 1;
  transform: translateX(-50%) scale(1);
}

/* 不可悬停设备（触屏）上没有任何 hover 态能把按钮显出来：常时给一档半透明，
   否则锁定后用户永远看不见「解锁」入口。 */
:where(html:not(.is-hoverable)) .cd-unlock {
  opacity: 0.78;
  transform: translateX(-50%) scale(1);
}

:where(html.is-hoverable) .cd-unlock:hover {
  background: var(--ok);
  color: var(--bg-raised);
}

.cd-unlock:focus-visible {
  outline: 2px solid var(--ok);
  outline-offset: 2px;
}
</style>
