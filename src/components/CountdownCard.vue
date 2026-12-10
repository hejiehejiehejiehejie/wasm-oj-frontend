<template>
  <Teleport to="body">
    <div
      v-if="countdown.open"
      class="cd-card"
      :class="{
        'is-locked': countdown.locked,
        'is-dragging': dragMode === 'move',
        'is-compact': compact,
        'is-run-bar': runBar && !compact,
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
        <div v-if="runBar" class="cd-bar">
          <span
            class="cd-dot cd-bar__dot"
            :class="`is-${phase}`"
            :title="t(`countdown.status.${phase}`)"
          />
          <div class="cd-clock cd-bar__clock">
            <template v-if="countdown.withHours">
              <span>{{ parts.h }}</span><span class="cd-colon">:</span>
            </template>
            <span>{{ parts.m }}</span><span class="cd-colon">:</span><span>{{ parts.s }}</span>
          </div>

          <!-- 会话动作：暂停/继续、停止（锁定后整组收起，只剩读数） -->
          <div v-if="!countdown.locked" class="cd-bar__ops">
            <button
              type="button"
              class="cd-bar__btn is-play"
              data-no-drag
              data-testid="cd-play"
              :title="t(phase === 'paused' ? 'countdown.resume' : 'countdown.pause')"
              :aria-label="t(phase === 'paused' ? 'countdown.resume' : 'countdown.pause')"
              @pointerdown.stop
              @click.stop="toggleCountdownPause"
            >
              <AppIcon :name="phase === 'paused' ? 'play' : 'pause'" :size="13" />
            </button>
            <button
              type="button"
              class="cd-bar__btn is-stop"
              data-no-drag
              data-testid="cd-stop"
              :title="t('countdown.cancel')"
              :aria-label="t('countdown.cancel')"
              @pointerdown.stop
              @click.stop="cancelCountdown"
            >
              <AppIcon name="stop" :size="11.5" />
            </button>
          </div>

          <span v-if="!countdown.locked" class="cd-bar__sep" aria-hidden="true" />

          <!-- 窗口动作：锁 / 收起 / 关闭，三枚统一 13.5px 视觉框 + 1.6 描边 -->
          <div class="cd-bar__win">
            <button
              type="button"
              class="cd-win"
              :class="{ 'is-on': countdown.locked }"
              data-no-drag
              data-testid="cd-lock"
              :title="t(countdown.locked ? 'countdown.unlock' : 'countdown.lock')"
              :aria-label="t(countdown.locked ? 'countdown.unlock' : 'countdown.lock')"
              :aria-pressed="countdown.locked"
              @pointerdown.stop
              @click.stop="onToggleLock"
            >
              <AppIcon name="lock" :size="13.5" :stroke-width="1.6" />
            </button>
            <button
              v-if="narrowLayout"
              type="button"
              class="cd-win"
              data-no-drag
              data-testid="cd-collapse"
              :title="t('countdown.collapse')"
              :aria-label="t('countdown.collapse')"
              @pointerdown.stop
              @click.stop="collapseToCapsule"
            >
              <AppIcon name="chevron" :size="13.5" :stroke-width="1.6" />
            </button>
            <button
              type="button"
              class="cd-win"
              data-no-drag
              data-testid="cd-close"
              :title="t('countdown.close')"
              :aria-label="t('countdown.close')"
              @pointerdown.stop
              @click.stop="closeCountdown"
            >
              <AppIcon name="close" :size="13.5" :stroke-width="1.6" />
            </button>
          </div>

          <!-- 贴底进度条：2px，被卡片圆角与 overflow 自然裁切 -->
          <div class="cd-bar__progress" role="progressbar" :aria-valuenow="Math.round(progress)">
            <span
              class="cd-bar__fill"
              :class="`is-${phase}`"
              :style="{ width: `${progress}%` }"
            ></span>
          </div>
        </div>

        <template v-else>
          <!-- ===== 顶栏（设置态 / 结束态共用）=====
               24px 高、左右两端对齐、零分割线：左侧 6px 纯平状态点 + 「倒计时」，
               右侧窗口动作（锁定 / 收起 / 关闭）。 -->
          <header v-if="!countdown.locked" class="cd-head">
            <span class="cd-dot" :class="`is-${phase}`" :title="t(`countdown.status.${phase}`)" />
            <span class="cd-title">{{ t('countdown.title') }}</span>
            <div class="cd-actions">
              <button
                v-if="phase !== 'setup'"
                type="button"
                class="cd-icon"
                data-no-drag
                :title="t('countdown.lock')"
                :aria-label="t('countdown.lock')"
                @pointerdown.stop
                @click.stop="onToggleLock"
              >
                <AppIcon name="lock" :size="14" />
              </button>
              <!-- 窄屏：收成胶囊（2026-12-10 Step 3）。桌面不渲染这颗 —— 桌面没有胶囊态 -->
              <button
                v-if="narrowLayout"
                type="button"
                class="cd-icon"
                data-no-drag
                :title="t('countdown.collapse')"
                :aria-label="t('countdown.collapse')"
                @pointerdown.stop
                @click.stop="collapseToCapsule"
              >
                <AppIcon name="chevron" :size="14" />
              </button>
              <button
                type="button"
                class="cd-icon"
                data-no-drag
                :title="t('countdown.close')"
                :aria-label="t('countdown.close')"
                @pointerdown.stop
                @click.stop="closeCountdown"
              >
                <AppIcon name="close" :size="14" />
              </button>
            </div>
          </header>

          <!-- ===== 设置时长 ===== -->
          <div v-if="!countdown.locked && phase === 'setup'" class="cd-setup" data-no-drag>
            <div class="cd-dms">
              <label>
                <input
                  v-model.number="countdown.form.h"
                  type="number"
                  min="0"
                  max="99"
                  inputmode="numeric"
                  @focus="$event.target.select()"
                  @blur="clampCountdownForm"
                />
                <i>{{ t('countdown.hours') }}</i>
              </label>
              <span class="cd-sep">:</span>
              <label>
                <input
                  v-model.number="countdown.form.m"
                  type="number"
                  min="0"
                  max="59"
                  inputmode="numeric"
                  @focus="$event.target.select()"
                  @blur="clampCountdownForm"
                />
                <i>{{ t('countdown.minutes') }}</i>
              </label>
              <span class="cd-sep">:</span>
              <label>
                <input
                  v-model.number="countdown.form.s"
                  type="number"
                  min="0"
                  max="59"
                  inputmode="numeric"
                  @focus="$event.target.select()"
                  @blur="clampCountdownForm"
                />
                <i>{{ t('countdown.seconds') }}</i>
              </label>
            </div>

            <div class="cd-presets">
              <button
                v-for="preset in presets"
                :key="preset.seconds"
                type="button"
                data-no-drag
                :class="{ 'is-on': formSeconds === preset.seconds }"
                @click.stop="applyPreset(preset.seconds)"
              >
                {{ preset.label }}
              </button>
            </div>

            <button
              type="button"
              class="cd-primary"
              :disabled="formSeconds <= 0"
              data-no-drag
              @click.stop="startCountdown"
            >
              {{ t('countdown.start') }}
            </button>
          </div>

          <!-- ===== 结束态：居中大数字 + 细进度条 ===== -->
          <div v-if="phase === 'done'" class="cd-body">
            <div class="cd-readout">
              <div class="cd-clock">
                <template v-if="countdown.withHours">
                  <span>{{ parts.h }}</span><span class="cd-colon">:</span>
                </template>
                <span>{{ parts.m }}</span><span class="cd-colon">:</span><span>{{ parts.s }}</span>
              </div>
              <div class="cd-done">{{ t('countdown.done') }}</div>
            </div>
            <div class="cd-progress" role="progressbar" :aria-valuenow="Math.round(progress)">
              <span
                class="cd-progress__bar"
                :class="`is-${phase}`"
                :style="{ width: `${progress}%` }"
              ></span>
            </div>
          </div>

          <!-- 结束态底部双列：重置 / 关闭窗口随顶栏 -->
          <div v-if="phase === 'done' && !countdown.locked" class="cd-ops">
            <button type="button" class="cd-op" data-no-drag @pointerdown.stop @click.stop="cancelCountdown">
              <AppIcon name="reset" :size="14" />
              <span>{{ t('countdown.reset') }}</span>
            </button>
          </div>
        </template>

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

        <!-- 缩放手柄：胶囊态没有（尺寸由常量定死），运行横条也没有（高度锁 44） -->
        <div
          v-if="!countdown.locked && !compact && !runBar"
          class="cd-resize"
          data-no-drag
          @pointerdown.stop.prevent="onResizeDown"
        ></div>
      </template>
    </div>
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
import { t } from '../i18n/index.js'
import { px, uiScale } from '../composables/useUiScale.js'
import { swallowGestureTail } from '../composables/useMobileKeyboard.js'
import { isNarrowLayout } from '../services/shellSettings.js'
import {
  COUNTDOWN_COMPACT_H,
  COUNTDOWN_COMPACT_W,
  COUNTDOWN_MIN_H,
  COUNTDOWN_MIN_W,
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
const narrowLayout = computed(() => isNarrowLayout())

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

const presets = computed(() => [
  { seconds: 300, label: t('countdown.preset.minutes', { n: 5 }) },
  { seconds: 600, label: t('countdown.preset.minutes', { n: 10 }) },
  { seconds: 1800, label: t('countdown.preset.minutes', { n: 30 }) },
  { seconds: 3600, label: t('countdown.preset.hour') },
])

function applyPreset(seconds) {
  countdown.form.h = Math.floor(seconds / 3600)
  countdown.form.m = Math.floor((seconds % 3600) / 60)
  countdown.form.s = seconds % 60
}

// ---------------------------------------------------------------- 几何
const unlockStyle = computed(() => ({ top: `${px(10)}px` }))

const cardStyle = computed(() => {
  const x = countdown.x ?? 24
  const y = countdown.y ?? 24
  // 胶囊态按 COUNTDOWN_COMPACT_* 写死，且**不碰** countdown.w/h（那是桌面尺寸，
  // 展开回完整卡时还要原样用）
  const w = compact.value ? COUNTDOWN_COMPACT_W : countdown.w
  // 高度固定为最小值（2026-12-12）：设置 / 结束态不再随拖拽 / 捏合变高
  const h = compact.value ? COUNTDOWN_COMPACT_H : COUNTDOWN_MIN_H
  // 运行 / 暂停横条：宽度由内容与 max-width 决定（auto），高度固定 44
  const bar = !compact.value && runBar.value
  // 窄屏展开态（设置 / 结束）：宽度硬约束在 min(300px, 视口 − 两侧 --workspace-pad)，
  // 极窄机型不横向溢出；桌面仍用拖拽 / 缩放落盘的 w。胶囊态保持常量化宽度。
  const width = bar
    ? 'auto'
    : compact.value
      ? `${px(w)}px`
      : narrowLayout.value
        ? 'min(300px, calc(100vw - var(--workspace-pad) * 2))'
        : `${px(w)}px`
  return {
    left: `${px(x)}px`,
    top: `${px(y)}px`,
    width,
    height: bar ? `${px(44)}px` : `${px(h)}px`,
  }
})

// ---------------------------------------------------------------- 胶囊 ⇄ 完整卡
/* 两个方向的换形都以**右下角**为锚：完整卡的右下角收成胶囊的右下角（反之亦然），
   来回都在同一角，不会「一收就跑到屏幕另一头」。窄屏上完整卡展开后本来就贴着
   图标栏上沿，右下角正是胶囊最该待的地方。
   位置是设计 px，两边的差也都是设计 px，不用过缩放。 */
function collapseToCapsule() {
  countdown.x = (countdown.x ?? 0) + (countdown.w - COUNTDOWN_COMPACT_W)
  countdown.y = (countdown.y ?? 0) + (countdown.h - COUNTDOWN_COMPACT_H)
  setCountdownCompact(true)
  clampCountdownBox()
}

function expandCard() {
  countdown.x = (countdown.x ?? 0) - (countdown.w - COUNTDOWN_COMPACT_W)
  countdown.y = (countdown.y ?? 0) - (countdown.h - COUNTDOWN_COMPACT_H)
  setCountdownCompact(false)
  // 完整卡 200 高（锁定的最小高度）：窄屏只有一屏，按桌面那条「留 44px」的口径会有一半吊在屏外、主按钮摸不着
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
/* 单指（或鼠标）拖动移动、双指捏合缩放、双击环心暂停 / 继续。
   所有指针按 pointerId 记账：第二根手指落下就切到 pinch，任一根抬起即收手。
   触屏的 tap 在 pointerup 里自己判 —— 触屏上 click / dblclick 的时序不可靠，
   而且拖动与点击共用同一次 pointerdown。 */
const dragMode = ref(null)
let origin = null
let pinchOrigin = null
const pointers = new Map()
let ringTapAt = 0
let ringTapX = 0
let ringTapY = 0

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max))

/** 第二根手指落下：记下双指距离与中点，后续按比例缩放 */
function beginPinch() {
  const [a, b] = [...pointers.values()]
  const dist = Math.hypot(a.x - b.x, a.y - b.y)
  if (dist < 16) return

  const left = px(countdown.x ?? 0)
  const top = px(countdown.y ?? 0)
  const cx = (a.x + b.x) / 2
  const cy = (a.y + b.y) / 2

  pinchOrigin = {
    dist,
    w: countdown.w,
    // 双指中点在卡片里的相对位置（0–1）：缩放时这个点按住不动
    fx: clamp((cx - left) / px(countdown.w), 0, 1),
    fy: clamp((cy - top) / px(COUNTDOWN_MIN_H), 0, 1),
    cx,
    cy,
  }
  dragMode.value = 'pinch'
  origin = null
}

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
    inRing: Boolean(event.target.closest('.cd-body, .cd-bar')),
    pointerType: event.pointerType,
    time: performance.now(),
  })

  // 胶囊态没有捏合缩放（尺寸是常量）：第二根手指落下去也只是「两只手一起拖」
  if (pointers.size >= 2 && !compact.value) {
    beginPinch()
  } else if (!origin) {
    dragMode.value = 'move'
    origin = { px: event.clientX, py: event.clientY, x: countdown.x, y: countdown.y }
  }

  document.body.style.cursor = dragMode.value === 'pinch' ? 'ew-resize' : 'grabbing'
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
  event.preventDefault()
}

function onResizeDown(event) {
  if (countdown.locked) return
  dragMode.value = 'resize'
  origin = {
    px: event.clientX,
    py: event.clientY,
    w: countdown.w,
  }
  document.body.style.cursor = 'ew-resize'
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
}

function onPointerMove(event) {
  const tracked = pointers.get(event.pointerId)
  if (tracked) {
    tracked.x = event.clientX
    tracked.y = event.clientY
  }

  const scale = uiScale.value || 1

  if (dragMode.value === 'pinch') {
    if (!pinchOrigin || pointers.size < 2) return
    const [a, b] = [...pointers.values()]
    const ratio = Math.hypot(a.x - b.x, a.y - b.y) / pinchOrigin.dist
    // 捏合只改宽度：高度锁定在 COUNTDOWN_MIN_H（2026-12-12 用户要求）
    const w = clamp(pinchOrigin.w * ratio, COUNTDOWN_MIN_W, (window.innerWidth - 16) / scale)

    countdown.w = w
    // 以双指中点为锚：中点不动，卡片朝左右长大 / 收小
    countdown.x = clamp(
      (pinchOrigin.cx - pinchOrigin.fx * px(w)) / scale,
      -w + 80 / scale,
      (window.innerWidth - 80) / scale,
    )
    countdown.y = clamp(
      (pinchOrigin.cy - pinchOrigin.fy * px(COUNTDOWN_MIN_H)) / scale,
      0,
      (window.innerHeight - 44) / scale,
    )
    return
  }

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
  } else if (dragMode.value === 'resize') {
    // 只改宽：高度已锁定为最小值，纵向拖动不再产生任何变化
    countdown.w = clamp(
      origin.w + dx,
      COUNTDOWN_MIN_W,
      (window.innerWidth - px(countdown.x) - 8) / scale,
    )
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

  if (origin || pinchOrigin) clampCountdownBox()
  dragMode.value = null
  origin = null
  pinchOrigin = null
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

onMounted(() => {
  // 冷启动就恢复上次打开状态的卡：视口可能变了（换屏 / 转屏 / 改缩放），先收回可视区
  if (countdown.open) clampCountdownBox()
  window.addEventListener('pointermove', onWindowPointerMove, { passive: true })
})
onBeforeUnmount(() => {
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
  border: none;
  outline: none;
  border-radius: 14px;
  background: var(--bg-sidebar-solid);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.3);
  /* 圆角边之外一律不画：解锁胶囊、缩放手柄再怎么变，都不会漏到边框外面 */
  overflow: hidden;
  color: var(--text);
  font-family: var(--ui-font);
  user-select: none;
  cursor: grab;
  touch-action: none;
}

/* 浅色系：白底上黑影会发脏，改用轻柔中性影 + 一圈 1px 极淡描边防止融边 */
:root[data-scheme='light'] .cd-card {
  box-shadow:
    0 6px 20px rgba(0, 0, 0, 0.08),
    0 0 0 1px rgba(0, 0, 0, 0.06);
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

/* ---------------------------------------------------------------- 运行 / 暂停：44px 单行横条
   2026-12-12「结构二」：一行四段（状态点+数字 / 暂停·停止 / 细竖线 / 锁·收起·关闭），
   底部贴 2px 进度条。外壳仍是纯平哑光：实底、零描边、12px 圆角、单层柔影。
   宽度 auto（由内容撑开）并夹在 max-width 里，窄屏不会横溢。 */
.cd-card.is-run-bar {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 0;
  width: auto;
  max-width: calc(100vw - var(--workspace-pad) * 2);
  padding: 0 8px 0 14px;
  border: none;
  outline: none;
  border-radius: 12px;
  background: var(--bg-sidebar-solid);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.3);
}

:root[data-scheme='light'] .cd-card.is-run-bar {
  box-shadow:
    0 4px 16px rgba(0, 0, 0, 0.08),
    0 0 0 1px rgba(0, 0, 0, 0.06);
}

/* 锁定：与其它形态一致地让出实底与投影，只剩读数和进度条 */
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
}

/* 第一段：6px 状态点 + 15px 等宽数字（选择器带 .cd-bar 前缀，压过后面的 .cd-clock 大字号） */
.cd-bar .cd-bar__dot {
  width: 6px;
  height: 6px;
  margin-right: 8px;
}

.cd-bar .cd-bar__clock {
  font-size: 15px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0.03em;
  color: var(--text-primary, var(--text));
}

.cd-bar .cd-bar__clock .cd-colon {
  opacity: 0.5;
}

/* 第二段：紧凑播放 / 停止双钮，紧跟数字 12px */
.cd-bar__ops {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 12px;
  flex: 0 0 auto;
}

.cd-bar__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 7px;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}

/* 暂停 / 继续是主动作：稍亮的一档灰底 + 正文色图标 */
.cd-bar__btn.is-play {
  background: rgba(128, 128, 128, 0.16);
  color: var(--text-primary, var(--text));
}

.cd-bar__btn.is-play:active {
  background: rgba(128, 128, 128, 0.24);
}

/* 停止是次要动作：更浅一档底 + 次级图标 */
.cd-bar__btn.is-stop {
  background: rgba(128, 128, 128, 0.08);
  color: var(--text-muted, var(--text-dim));
}

:where(html.is-hoverable) .cd-bar__btn.is-stop:hover {
  background: rgba(128, 128, 128, 0.18);
  color: var(--text);
}

.cd-bar__btn.is-stop:active {
  background: rgba(128, 128, 128, 0.18);
  color: var(--text);
}

/* 第三段：极细竖线（14px 高，半透明） */
.cd-bar__sep {
  flex: 0 0 auto;
  width: 1px;
  height: 14px;
  margin: 0 6px;
  background: var(--border-soft, var(--border));
  opacity: 0.55;
}

/* 第四段：窗口控制三图标，26×26 透明热区 */
.cd-bar__win {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.cd-win {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted, var(--text-dim));
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}

:where(html.is-hoverable) .cd-win:hover {
  background: rgba(128, 128, 128, 0.14);
  color: var(--text);
}

.cd-win:active {
  background: rgba(128, 128, 128, 0.14);
  color: var(--text);
}

/* 锁定激活：图标提亮成强调色（卡片此时点击穿透，仅作状态标识） */
.cd-win.is-on {
  color: var(--accent-text, var(--accent));
}

/* 贴底 2px 进度条：铺满整条横条，圆角裁切交给卡片 */
.cd-bar__progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: rgba(128, 128, 128, 0.14);
  pointer-events: none;
}

.cd-bar__fill {
  display: block;
  height: 100%;
  background: var(--accent);
  transition: width 0.25s linear, background-color 0.16s ease;
}

.cd-bar__fill.is-paused {
  background: var(--text-faint);
}

.cd-bar__fill.is-done {
  background: var(--fail);
}

/* ---------------------------------------------------------------- 窄屏胶囊态
   2026-12-10 Step 3：窄屏打开时默认是这一形态 —— 120×36 的胶囊，只有图标与剩余
   时间。尺寸由 services/countdown.js 的 COUNTDOWN_COMPACT_* 走内联样式（过 px()，
   跟着 UI 缩放），这里只管观感与裁切。

   2026-12-12 方案 B：胶囊彻底去立体 —— 外圈亮边、顶部内凹高光、图标外发光全部
   移除，配方直接对齐底部悬浮胶囊：实底 + 零描边 + 999 圆角 + 单层柔影。 */
:where(html.is-narrow) .cd-card.is-compact {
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

:where(html.is-narrow) .cd-card.is-compact.is-dragging {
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

/* ---------------------------------------------------------------- 顶栏
   设置态 / 运行展开态共用同一套：24px 高、左右两端对齐、零底部分割线。 */
.cd-head {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: none;
  height: 24px;
}

/* 6px 纯平状态点：未开始次级灰、运行扁平绿、暂停琥珀。不发散、不描边。 */
.cd-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--text-faint);
}

.cd-dot.is-running {
  background: var(--ok);
}

.cd-dot.is-paused {
  background: var(--warn);
}

.cd-dot.is-done {
  background: var(--fail);
}

.cd-title {
  font-size: 12.5px;
  color: var(--text-dim);
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.cd-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
  margin-left: auto;
}

/* 窗口动作：14×14 等粗描边图标、28×28 无底色热区，按下才给一档浅灰。 */
.cd-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  transition: color 0.16s ease, background-color 0.16s ease;
}

:where(html.is-hoverable) .cd-icon:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.cd-icon:active {
  background: rgba(128, 128, 128, 0.18);
}

.cd-icon:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

/* ---------------------------------------------------------------- 设置时长 */
.cd-setup {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  min-height: 0;
}

/* 三行同宽：时长输入、预设、开始按钮左右对齐，卡片中线不再有「中间窄、底下宽」的错位 */
.cd-dms {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 8px;
  width: 100%;
}

.cd-dms label {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  /* 单位贴着数字：1px 是「同一组」的距离，再大就又变成两行了 */
  gap: 1px;
}

/* 浅色给一层无描边的浅实底；深色那支是 transparent —— 数字直接浮在卡面上，
   色块一去掉，这块就没有「组件库表单」的厚重感了。数字放大、字重降到 500：
   等宽字体笔画本来就匀，600 以上会显笨 */
.cd-dms input {
  width: 100%;
  height: 40px;
  padding: 0;
  text-align: center;
  border: 0;
  border-radius: 8px;
  background: var(--cd-field-bg);
  color: var(--text);
  font-family: var(--mono-font);
  font-size: 20px;
  font-weight: 500;
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
  outline: none;
  transition: background-color 0.16s ease, box-shadow 0.16s ease;
  -moz-appearance: textfield;
}

/* 深色没有底色块撑着，数字再大一档，读起来才像仪表盘 */
html[data-scheme='dark'] .cd-dms input {
  font-size: 22px;
}

.cd-dms input::-webkit-outer-spin-button,
.cd-dms input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

/* 获焦也不回实线：底色提亮一点 + 一圈 1px 内描边（焦点必须看得见） */
.cd-dms input:focus {
  background: var(--cd-field-focus-bg);
  box-shadow: inset 0 0 0 1px var(--focus), 0 0 0 3px var(--focus-ring);
}

.cd-dms i {
  font-style: normal;
  font-size: 10px;
  letter-spacing: 0.06em;
  line-height: 1;
  color: var(--cd-label);
}

/* 冒号与输入框同高、垂直居中：不再靠 padding-top 猜基线 */
.cd-sep {
  display: flex;
  align-items: center;
  height: 40px;
  color: var(--cd-label);
  font-family: var(--mono-font);
  font-size: 16px;
}

/* 4 列等宽扁平按钮网格：与合一浮层第一排同一套语言（36/32 高、8 圆角、
   rgba(128,128,128,.12) 统一浅底），不再是全圆胶囊。 */
.cd-presets {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  width: 100%;
}

.cd-presets button {
  height: 32px;
  padding: 0 4px;
  border: none;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.12);
  color: var(--text-dim);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.16s ease, background-color 0.16s ease;
}

:where(html.is-hoverable) .cd-presets button:hover {
  color: var(--text);
  background: rgba(128, 128, 128, 0.16);
}

.cd-presets button:active {
  background: rgba(128, 128, 128, 0.2);
}

/* 与当前时长一致的那一枚：只加深同一档灰，不换强调色、不加描边 */
.cd-presets button.is-on {
  color: var(--text);
  background: rgba(128, 128, 128, 0.2);
  font-weight: 600;
}

/* 主按钮：纯平单色主色面，无渐变、无外发光、无立体阴影 */
.cd-primary {
  height: 36px;
  width: 100%;
  border: none;
  border-radius: 8px;
  background: var(--accent);
  color: var(--text-on-accent);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.01em;
  cursor: pointer;
  transition: background-color 0.16s ease;
}

:where(html.is-hoverable) .cd-primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.cd-primary:active:not(:disabled) {
  background: var(--accent-deep);
}

.cd-primary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* ---------------------------------------------------------------- 运行态：大数字 + 细进度条
   方案 B：居中 32px 大数字在上，4px 纯平进度条在下；不再有 SVG 圆环、渐变与光点。 */
.cd-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  min-height: 0;
  padding: 14px 0 16px;
  transition: opacity 0.18s ease;
}

/* 锁定后内容退到六成：卡片让出视线，但读数还能瞥见；
   解锁胶囊是兄弟节点，不跟着变淡 */
.cd-card.is-locked .cd-body {
  opacity: 0.6;
}

.cd-readout {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  pointer-events: none;
}

.cd-clock {
  display: flex;
  align-items: baseline;
  color: var(--text-primary, var(--text));
  font-family: var(--mono-font);
  font-size: 32px;
  font-weight: 600;
  line-height: 1.1;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 冒号降透明度做层次：整串读起来是「数字 + 分隔」，不拥挤 */
.cd-colon {
  padding: 0 0.04em;
  font-size: inherit;
  color: inherit;
  opacity: 0.55;
}

/* 扁平细进度条：占满内容区全宽、4px 高、无发光 */
.cd-progress {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.16);
  overflow: hidden;
}

.cd-progress__bar {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 0.25s linear, background-color 0.16s ease;
}

.cd-progress__bar.is-paused {
  background: var(--text-faint);
}

.cd-progress__bar.is-done {
  background: var(--fail);
}

.cd-done {
  color: var(--fail);
  font-size: 10px;
  letter-spacing: 0.08em;
}

/* ---------------------------------------------------------------- 结束态底部（单个重置钮）
   运行 / 暂停已收进 44px 横条，这里只服务结束态，故单列铺满。 */
.cd-ops {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  flex: none;
}

.cd-op {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 36px;
  min-width: 0;
  padding: 0 8px;
  border: none;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.12);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.16s ease;
}

:where(html.is-hoverable) .cd-op:hover {
  background: rgba(128, 128, 128, 0.16);
}

.cd-op:active {
  background: rgba(128, 128, 128, 0.18);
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

/* ---------------------------------------------------------------- 缩放手柄 */
.cd-resize {
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 16px;
  height: 16px;
  cursor: ew-resize;
  opacity: 0;
  transition: opacity 0.18s ease;
  background: linear-gradient(
      135deg,
      transparent 44%,
      var(--text-faint) 44%,
      var(--text-faint) 52%,
      transparent 52%
    ),
    linear-gradient(
      135deg,
      transparent 62%,
      var(--text-faint) 62%,
      var(--text-faint) 70%,
      transparent 70%
    );
}

:where(html.is-hoverable) .cd-card:hover .cd-resize {
  opacity: 0.7;
}

/* 触屏设备没有 hover：手柄常显一档，单指也摸得着（双指捏合另有一套） */
@media (pointer: coarse) {
  .cd-resize {
    width: 20px;
    height: 20px;
    opacity: 0.5;
  }
}
</style>
