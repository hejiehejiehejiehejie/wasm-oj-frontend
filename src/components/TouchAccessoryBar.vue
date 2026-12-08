<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { swallowGestureTail } from '../composables/useMobileKeyboard.js'
import { t } from '../i18n/index.js'
import AppIcon from './AppIcon.vue'

/**
 * 触屏编码扩展栏（Accessory Bar）：
 * - 竖屏 / 平板：贴底横排（停靠键盘时随 .app 的 --vvh 紧贴键盘上沿；悬浮键盘时贴屏幕底边）。
 * - 手机横屏：复用同一组件切换为贴右竖排（flex-direction: column），0 像素垂直高度开销。
 *
 * 轨道手势（方案一）：
 * 在 38px / 42px 窄条上，浏览器原生 pan-x / pan-y 启动死区偏大、方向角严苛，斜划既滚不动又易误触发 click。
 * 这里改由 pointer 状态机统一接管触屏滚动、阻尼惯性与点击裁决：
 * 1) 沿主轴移动 ≥ 4px（竖排 6px，或总位移达同一门限）即刻进入 1:1 跟手滚动并 setPointerCapture，手指偏出窄条仍不断滚；
 * 2) 抬手按末速度跑 rAF 阻尼惯性；惯性滑行中按下仅刹停轨道，绝不误触按键；
 * 3) 触屏下唯一点击出口在 pointerup，且必须同时满足正向证据：非刹停、未触发连发、
 *    横排位移 < 4px / 竖排位移 <= 4px、竖排时长 <= 400ms、轨道未滚动、抬手严格命中原键
 *    （键缝 / 分隔点 / 空白一律丢弃）；竖排另有「慢按 + 超 3px 漂移」过滤，4~6px 为静默死区；
 *    惯性刚停 150ms 内的触摸只作刹停，不判点击；
 * 4) 竖排关闭方向键长按连发（横屏拇指起手常先按住再滑，连发会抢在滚动判定之前）；
 * 5) 鼠标仍走原生 click 与滚轮。
 */
const props = defineProps({
  /** 当前活跃文件语言：决定符号区内容（cpp / python / markdown） */
  language: { type: String, default: 'cpp' },
  /** true = 手机横屏贴侧边栏竖排；false = 横排 */
  vertical: { type: Boolean, default: false },
  /** true = 横排位于最底部（下方无折叠侧边栏）：顶角保持圆角，底角直角直通屏幕/键盘底边 */
  flushBottom: { type: Boolean, default: false },
  /** 固定 3 个智能推荐槽位（位于 Tab 之前，槽位宽度恒定避免后面按键抖动） */
  smartKeys: { type: Array, default: () => [] },
})

const emit = defineEmits(['action', 'dismiss'])

const DRAG_START_PX = 4
// 竖排（横屏）轨只有 42px 宽，拇指侧向接触面比横排更宽，起滚 / 点击的分离门限相应放宽
const DRAG_START_VERTICAL_PX = 6
const TAP_MAX_MOVE_PX = 5
// 竖排下「按住略久 + 轻微位移」多是想起滑而非点按：超过该时长且超过该位移就不算点击
const TAP_SLOW_MS = 150
const TAP_SLOW_DRIFT_PX = 3
// 竖排点击位移上限与起滚门限(6px)拆开：4~6px 为静默死区，不触发点击也不起滚
const TAP_MAX_DRIFT_VERTICAL_PX = 4
// 竖排关闭长按连发，超过该按压时长抬手按犹豫放弃处理
const TAP_MAX_DURATION_VERTICAL_MS = 400
const REPEAT_DELAY_MS = 450
const REPEAT_INTERVAL_MS = 65
const MOMENTUM_WINDOW_MS = 90
const MOMENTUM_STALE_MS = 60
const MOMENTUM_MIN_VELOCITY = 0.08 // px/ms
const MOMENTUM_STOP_VELOCITY = 0.03 // px/ms
const MOMENTUM_FRICTION = 0.92 // 每 16ms 帧阻尼系数
const MOMENTUM_BRAKE_GRACE_MS = 150
const COMPAT_CLICK_GUARD_MS = 800
// 四向光标触控摇杆：近距 1:1 精调 + 推开按住三次缓入变速推进（边角 16~24px 行程低速稳控，拉远再平滑提速）
const PAD_DEADZONE_PX = 5
const PAD_STEP_X_PX = 14
const PAD_STEP_Y_PX = 20
const PAD_CROSS_DAMP = 0.35
const PAD_ICON_SHIFT_MAX_PX = 3
const PAD_HOLD_THRESHOLD_PX = 16
const PAD_FAST_THRESHOLD_PX = 38
const PAD_HOLD_MAX_DEFLECT_PX = 64
const PAD_HOLD_DELAY_MS = 200
const PAD_HOLD_RAMP_MS = 350
const PAD_HOLD_JITTER_PX = 3
const PAD_HOLD_MIN_RATE_X = 3
const PAD_HOLD_MAX_RATE_X = 20
const PAD_HOLD_MIN_RATE_Y = 2.2
const PAD_HOLD_MAX_RATE_Y = 12
const PAD_HUD_RADIUS_PX = 34
const PAD_HUD_EDGE_PAD_PX = 14

const trackEl = ref(null)
const pressedKeyId = ref('')
const dismissPressed = ref(false)
const padActive = ref(false)
const padOffsetX = ref(0)
const padOffsetY = ref(0)
const padHudPos = ref(null)
const padDirX = ref(0)
const padDirY = ref(0)
const padHoldEngaged = ref(false)
const padFastMode = ref(false)
const canScrollStart = ref(false)
const canScrollEnd = ref(false)
let trackResizeObs = null

const padIconStyle = computed(() =>
  padOffsetX.value || padOffsetY.value
    ? { transform: `translate3d(${padOffsetX.value}px, ${padOffsetY.value}px, 0)` }
    : undefined,
)

const padHudStyle = computed(() =>
  padHudPos.value
    ? {
        left: `${padHudPos.value.cx}px`,
        top: `${padHudPos.value.cy}px`,
        '--pad-r-up': `${padHudPos.value.rUp}px`,
        '--pad-r-down': `${padHudPos.value.rDown}px`,
        '--pad-r-left': `${padHudPos.value.rLeft}px`,
        '--pad-r-right': `${padHudPos.value.rRight}px`,
      }
    : undefined,
)

function syncScrollEdges() {
  const el = trackEl.value
  if (!el) {
    canScrollStart.value = false
    canScrollEnd.value = false
    return
  }
  const pos = props.vertical ? el.scrollTop : el.scrollLeft
  const max = props.vertical
    ? Math.max(0, el.scrollHeight - el.clientHeight)
    : Math.max(0, el.scrollWidth - el.clientWidth)
  canScrollStart.value = pos > 2
  canScrollEnd.value = max - pos > 2
}

// 控制区仅保留 Tab / 撤销 / 重做；四向光标移动合并到轨道外侧固定的单颗触控摇杆键（.touch-bar__pad）
const CONTROL_KEYS = [
  { id: 'tab', label: 'Tab', payload: { type: 'tab' }, repeatable: false, wide: true },
  {
    id: 'undo',
    icon: 'undo',
    ariaKey: 'app.touchBar.undo',
    payload: { type: 'command', id: 'undo' },
    repeatable: false,
  },
  {
    id: 'redo',
    icon: 'redo',
    ariaKey: 'app.touchBar.redo',
    payload: { type: 'command', id: 'redo' },
    repeatable: false,
  },
]

// 按语言对高频符号做语义分组：组间以柔胶囊自然切分，滚入符号区后一眼定位，无需满屏盲找
const SYMBOL_GROUPS_BY_LANGUAGE = {
  cpp: [
    // 括号成对
    ['{', '}', '(', ')', '[', ']'],
    // 语句与流 / 作用域 / 成员访问
    [';', '<<', '>>', '::', '->', ':'],
    // 算术运算
    ['+', '-', '*', '/', '%'],
    // 比较、位与逻辑运算
    ['=', '<', '>', '&', '|', '^', '!'],
    // 字符串、预处理与转义
    ['"', "'", '#', '_', '\\'],
  ],
  python: [
    // 冒号与括号
    [':', '(', ')', '[', ']', '{', '}'],
    // 赋值与比较
    ['=', '==', '!=', '<', '>'],
    // 算术与异或运算
    ['+', '-', '*', '/', '%', '^'],
    // 字面量与常用标点
    ['"', "'", '_', '#', ',', '.'],
  ],
  markdown: [
    // 标题、代码与公式
    ['#', '`', '$', '$$'],
    // 链接与括号
    ['[', ']', '(', ')'],
    // 列表、强调、引用与表格
    ['-', '*', '_', '>', '|'],
  ],
}

const symbolGroups = computed(() => {
  const lang = props.language
  if (lang === 'python') return SYMBOL_GROUPS_BY_LANGUAGE.python
  if (lang === 'markdown') return SYMBOL_GROUPS_BY_LANGUAGE.markdown
  return SYMBOL_GROUPS_BY_LANGUAGE.cpp
})

function resolveKey(keyId) {
  if (!keyId) return null
  if (keyId.startsWith('smart-')) {
    const idx = Number(keyId.slice(6))
    const item = props.smartKeys[idx]
    return item?.payload ? { keyId, payload: item.payload, repeatable: false } : null
  }
  if (keyId.startsWith('ctrl-')) {
    const id = keyId.slice(5)
    const item = CONTROL_KEYS.find((k) => k.id === id)
    return item ? { keyId, payload: item.payload, repeatable: item.repeatable } : null
  }
  if (keyId.startsWith('sym-')) {
    const [gIdx, sIdx] = keyId.slice(4).split('-').map(Number)
    const sym = symbolGroups.value[gIdx]?.[sIdx]
    return sym !== undefined ? { keyId, payload: { type: 'text', text: sym }, repeatable: false } : null
  }
  return null
}

function readScroll() {
  const el = trackEl.value
  if (!el) return 0
  return props.vertical ? el.scrollTop : el.scrollLeft
}

function writeScroll(value) {
  const el = trackEl.value
  if (!el) return 0
  if (props.vertical) {
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    const clamped = Math.max(0, Math.min(max, value))
    el.scrollTop = clamped
    syncScrollEdges()
    return clamped
  }
  const max = Math.max(0, el.scrollWidth - el.clientWidth)
  const clamped = Math.max(0, Math.min(max, value))
  el.scrollLeft = clamped
  syncScrollEdges()
  return clamped
}

// ------------------------------------------------------------ 惯性滑行
let momentumFrame = 0
let momentumVelocity = 0
let momentumLastTs = 0
let lastMomentumStopAt = 0

function stopMomentum() {
  const wasMoving = momentumFrame !== 0
  if (momentumFrame) {
    window.cancelAnimationFrame(momentumFrame)
    momentumFrame = 0
  }
  momentumVelocity = 0
  return wasMoving
}

function stepMomentum(now) {
  momentumFrame = 0
  const dt = Math.min(32, Math.max(1, now - momentumLastTs))
  momentumLastTs = now
  const before = readScroll()
  const after = writeScroll(before + momentumVelocity * dt)
  momentumVelocity *= Math.pow(MOMENTUM_FRICTION, dt / 16)
  if (Math.abs(after - before) < 0.25 || Math.abs(momentumVelocity) < MOMENTUM_STOP_VELOCITY) {
    momentumVelocity = 0
    // 刚撞边或减速停住时记录时刻：横屏短轨连续拨动中，紧随其后的触碰往往是刹停而非点击
    lastMomentumStopAt = performance.now()
    return
  }
  momentumFrame = window.requestAnimationFrame(stepMomentum)
}

function startMomentum(velocity) {
  stopMomentum()
  if (Math.abs(velocity) < MOMENTUM_MIN_VELOCITY) return
  momentumVelocity = velocity
  momentumLastTs = performance.now()
  momentumFrame = window.requestAnimationFrame(stepMomentum)
}

// ------------------------------------------------------------ 统一手势状态机
let gesture = null
let dismissGesture = null
let padGesture = null
let padHoldFrame = 0
let padHoldLastTs = 0
let repeatDelayTimer = 0
let repeatIntervalTimer = 0
let lastTouchActivityAt = 0

function markTouchActivity() {
  lastTouchActivityAt = performance.now()
}

function isTouchSynthesizedClick(event) {
  if (event.pointerType && event.pointerType !== 'mouse') return true
  return Boolean(gesture || dismissGesture) || performance.now() - lastTouchActivityAt < COMPAT_CLICK_GUARD_MS
}

function stopRepeatTimers() {
  if (repeatDelayTimer) {
    window.clearTimeout(repeatDelayTimer)
    repeatDelayTimer = 0
  }
  if (repeatIntervalTimer) {
    window.clearInterval(repeatIntervalTimer)
    repeatIntervalTimer = 0
  }
}

function detachWindowListeners() {
  window.removeEventListener('pointermove', onTrackPointerMove, true)
  window.removeEventListener('pointerup', onTrackPointerUp, true)
  window.removeEventListener('pointercancel', onTrackPointerCancel, true)
  window.removeEventListener('blur', onTrackPointerCancel)
}

function releaseCapture(pointerId) {
  const el = trackEl.value
  if (!el || pointerId == null) return
  try {
    if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId)
  } catch {
    /* 指针已释放 */
  }
}

function finishGesture() {
  if (!gesture) return null
  const current = gesture
  gesture = null
  pressedKeyId.value = ''
  stopRepeatTimers()
  detachWindowListeners()
  releaseCapture(current.pointerId)
  return current
}

function pushSample(samples, now, pos) {
  samples.push({ t: now, pos })
  const cutoff = now - MOMENTUM_WINDOW_MS
  while (samples.length > 2 && samples[0].t < cutoff) {
    samples.shift()
  }
}

function onTrackPointerDown(event) {
  if (event.button !== 0) return
  // 鼠标保留原生 click + 滚轮体验，不劫持成拖拽滚动
  if (event.pointerType === 'mouse') return
  markTouchActivity()

  // 横屏双手握持时，左手轻搭在编辑区/屏边会让右手大拇指的 isPrimary 为 false：
  // 轨道上当前无进行中手势时直接接管，避免漏进原生 click 引发误触，也不阻断单指滑轨。
  if (gesture) return

  const now = performance.now()
  const stoppedMomentum = stopMomentum() || now - lastMomentumStopAt < MOMENTUM_BRAKE_GRACE_MS
  const keyEl = event.target instanceof Element ? event.target.closest('[data-key-id]') : null
  const keyItem = resolveKey(keyEl?.dataset?.keyId)
  const axisPos = props.vertical ? event.clientY : event.clientX

  gesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startAxisPos: axisPos,
    maxDist: 0,
    dragging: false,
    dragAnchor: axisPos,
    dragStartScroll: readScroll(),
    startScroll: readScroll(),
    stoppedMomentum,
    startedAt: now,
    keyItem,
    firedRepeat: false,
    samples: [{ t: now, pos: axisPos }],
  }

  if (!stoppedMomentum && keyItem) {
    pressedKeyId.value = keyItem.keyId
    // 竖排（横屏）不开启连发：拇指沿右缘起手常先按住再滑，450ms 连发会抢在起滚之前动光标
    if (!props.vertical && keyItem.repeatable) {
      repeatDelayTimer = window.setTimeout(() => {
        repeatDelayTimer = 0
        if (!gesture || gesture.dragging || gesture.stoppedMomentum || gesture.maxDist >= DRAG_START_PX) {
          return
        }
        gesture.firedRepeat = true
        emit('action', keyItem.payload)
        repeatIntervalTimer = window.setInterval(() => {
          if (!gesture || gesture.dragging) {
            stopRepeatTimers()
            return
          }
          emit('action', keyItem.payload)
        }, REPEAT_INTERVAL_MS)
      }, REPEAT_DELAY_MS)
    }
  }

  window.addEventListener('pointermove', onTrackPointerMove, true)
  window.addEventListener('pointerup', onTrackPointerUp, true)
  window.addEventListener('pointercancel', onTrackPointerCancel, true)
  window.addEventListener('blur', onTrackPointerCancel)
}

function onTrackPointerMove(event) {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  markTouchActivity()
  const dx = event.clientX - gesture.startX
  const dy = event.clientY - gesture.startY
  const dist = Math.hypot(dx, dy)
  if (dist > gesture.maxDist) gesture.maxDist = dist

  const dragStartPx = props.vertical ? DRAG_START_VERTICAL_PX : DRAG_START_PX
  const mainDelta = props.vertical ? dy : dx
  const axisPos = props.vertical ? event.clientY : event.clientX
  const now = performance.now()
  pushSample(gesture.samples, now, axisPos)

  if (!gesture.dragging && (Math.abs(mainDelta) >= dragStartPx || dist >= dragStartPx)) {
    gesture.dragging = true
    pressedKeyId.value = ''
    stopRepeatTimers()
    // 抓牢指针：手指滑出 38px/42px 窄条之外依然 1:1 跟手滚动
    try {
      trackEl.value?.setPointerCapture(event.pointerId)
    } catch {
      /* 忽略 */
    }
    // 仅扣掉启动阈值本身，保留首次跨阈的剩余位移，避免短促单帧快划被吞成 0 滚动
    gesture.dragAnchor =
      Math.abs(mainDelta) >= dragStartPx
        ? gesture.startAxisPos + Math.sign(mainDelta) * dragStartPx
        : axisPos
    gesture.dragStartScroll = readScroll()
  }

  if (!gesture.dragging) {
    // 竖排进入 4~6px 静默死区：清晰表明这次按压已不可能成为点击
    if (props.vertical && gesture.maxDist > TAP_MAX_DRIFT_VERTICAL_PX) {
      pressedKeyId.value = ''
    }
    return
  }
  event.preventDefault()
  writeScroll(gesture.dragStartScroll - (axisPos - gesture.dragAnchor))
}

function computeFlickVelocity(samples) {
  if (samples.length < 2) return 0
  const last = samples[samples.length - 1]
  if (performance.now() - last.t > MOMENTUM_STALE_MS) return 0
  const first = samples[0]
  const dt = last.t - first.t
  if (dt < 4) return 0
  // 手指向负方向拖（pos 减小）对应 scroll 增大，取反
  return -(last.pos - first.pos) / dt
}

function onTrackPointerUp(event) {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  markTouchActivity()
  const current = finishGesture()
  if (!current) return

  const endDx = event.clientX - current.startX
  const endDy = event.clientY - current.startY
  const endDist = Math.hypot(endDx, endDy)
  const endMainDelta = props.vertical ? endDy : endDx
  const endAxisPos = props.vertical ? event.clientY : event.clientX
  // 末帧位移可能只出现在 pointerup（无对应 pointermove）：必须并入 maxDist 再判定
  if (endDist > current.maxDist) current.maxDist = endDist
  pushSample(current.samples, performance.now(), endAxisPos)

  const dragStartPx = props.vertical ? DRAG_START_VERTICAL_PX : DRAG_START_PX

  // 部分安卓触控屏快划会把末帧位移并进 pointerup 而跳过 pointermove：同样按滚动+惯性处理，绝不误判点击
  if (current.dragging || Math.abs(endMainDelta) >= dragStartPx || endDist >= dragStartPx) {
    if (!current.dragging && Math.abs(endMainDelta) >= dragStartPx) {
      const anchor = current.startAxisPos + Math.sign(endMainDelta) * dragStartPx
      writeScroll(current.dragStartScroll - (endAxisPos - anchor))
    }
    startMomentum(computeFlickVelocity(current.samples))
    return
  }
  const elapsed = performance.now() - current.startedAt
  const withinDrift = props.vertical
    ? current.maxDist <= TAP_MAX_DRIFT_VERTICAL_PX
    : current.maxDist < DRAG_START_PX
  const isSlowVerticalDrift =
    props.vertical && elapsed >= TAP_SLOW_MS && current.maxDist >= TAP_SLOW_DRIFT_PX
  const withinDuration = !props.vertical || elapsed <= TAP_MAX_DURATION_VERTICAL_MS
  const scrollUnchanged = Math.abs(readScroll() - current.startScroll) < 1

  // 严格同键：抬手落在键缝 / 分隔点 / 轨道空白时 elementFromPoint 命中不到键，不放行
  const hasHitTest = typeof document.elementFromPoint === 'function'
  const upEl = hasHitTest ? document.elementFromPoint(event.clientX, event.clientY) : null
  const upKeyId = upEl instanceof Element ? upEl.closest('[data-key-id]')?.dataset?.keyId : null
  const hitSameKey = !hasHitTest || upKeyId === current.keyItem?.keyId

  const isValidTap =
    !current.stoppedMomentum &&
    !current.firedRepeat &&
    Boolean(current.keyItem) &&
    withinDrift &&
    !isSlowVerticalDrift &&
    withinDuration &&
    scrollUnchanged &&
    hitSameKey

  if (isValidTap) {
    emit('action', current.keyItem.payload)
  }
}

function onTrackPointerCancel(event) {
  if (!gesture) return
  if (event && event.pointerId != null && event.pointerId !== gesture.pointerId) return
  markTouchActivity()
  finishGesture()
}

// 系统边缘手势 / 来电等场景可能只发 touchcancel 而没有 pointercancel：
// 这里兜底收尾，避免按下高亮与手势状态常挂
function onTrackTouchCancel() {
  markTouchActivity()
  finishGesture()
}

// 仅服务鼠标点击；触屏/笔产生的兼容 click 一律由上面的状态机裁决并在此无条件吞掉
function onTrackClick(event) {
  if (isTouchSynthesizedClick(event)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  const keyEl = event.target instanceof Element ? event.target.closest('[data-key-id]') : null
  const keyItem = resolveKey(keyEl?.dataset?.keyId)
  if (keyItem) emit('action', keyItem.payload)
}

// 收起键盘按钮：竖排下按下后的小幅位移转交给轨道滚动，只有原地轻点才收键盘
function onDismissPointerDown(event) {
  if (event.button !== 0 || event.pointerType === 'mouse') return
  markTouchActivity()
  if (dismissGesture) return
  const now = performance.now()
  const stoppedMomentum = stopMomentum() || now - lastMomentumStopAt < MOMENTUM_BRAKE_GRACE_MS
  const axisPos = props.vertical ? event.clientY : event.clientX
  // 惯性刹停的那一下不是点按意图：不点亮按下态
  dismissPressed.value = !stoppedMomentum
  dismissGesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startAxisPos: axisPos,
    maxDist: 0,
    dragging: false,
    dragAnchor: axisPos,
    dragStartScroll: readScroll(),
    startScroll: readScroll(),
    stoppedMomentum,
    startedAt: now,
    samples: [{ t: now, pos: axisPos }],
    el: event.currentTarget instanceof Element ? event.currentTarget : null,
  }
  try {
    dismissGesture.el?.setPointerCapture?.(event.pointerId)
  } catch {
    /* 忽略 */
  }
}

function finishDismissGesture() {
  if (!dismissGesture) return null
  const current = dismissGesture
  dismissGesture = null
  dismissPressed.value = false
  try {
    if (current.el?.hasPointerCapture?.(current.pointerId)) {
      current.el.releasePointerCapture(current.pointerId)
    }
  } catch {
    /* 忽略 */
  }
  return current
}

function onDismissPointerMove(event) {
  if (!dismissGesture || event.pointerId !== dismissGesture.pointerId) return
  markTouchActivity()
  const dx = event.clientX - dismissGesture.startX
  const dy = event.clientY - dismissGesture.startY
  const dist = Math.hypot(dx, dy)
  if (dist > dismissGesture.maxDist) dismissGesture.maxDist = dist
  // 仅竖排把 dismiss 上的拖动转交给轨道，横排保持原来的轻点语义
  if (!props.vertical) {
    if (dismissGesture.maxDist >= TAP_MAX_MOVE_PX) dismissPressed.value = false
    return
  }
  pushSample(dismissGesture.samples, performance.now(), event.clientY)
  if (
    !dismissGesture.dragging &&
    (Math.abs(dy) >= DRAG_START_VERTICAL_PX || dist >= DRAG_START_VERTICAL_PX)
  ) {
    dismissGesture.dragging = true
    dismissPressed.value = false
    dismissGesture.dragAnchor =
      Math.abs(dy) >= DRAG_START_VERTICAL_PX
        ? dismissGesture.startAxisPos + Math.sign(dy) * DRAG_START_VERTICAL_PX
        : event.clientY
    dismissGesture.dragStartScroll = readScroll()
  }
  if (!dismissGesture.dragging) {
    // 竖排进入 4~6px 静默死区，熄灭按下态
    if (dismissGesture.maxDist > TAP_MAX_DRIFT_VERTICAL_PX) dismissPressed.value = false
    return
  }
  event.preventDefault()
  writeScroll(dismissGesture.dragStartScroll - (event.clientY - dismissGesture.dragAnchor))
}

// 触屏收起键盘是在 pointerup 阶段立即卸载整个快捷栏：
// 卸载后编辑区会立刻左移/下扩补位（横屏左侧竖排卸载时，Monaco 的行号沟槽正好移到手指原坐标下方），
// 若不吞掉同一次触摸的收尾（touchend 与合成 mousedown/mouseup/click），兼容鼠标事件会穿透打中
// 行号沟槽——结果选中一整行代码并重新把编辑器聚焦、把键盘弹回去。
function triggerTouchDismiss(event) {
  event.preventDefault()
  swallowGestureTail({ alreadyLifted: true })
  emit('dismiss')
}

function onDismissPointerUp(event) {
  if (!dismissGesture || event.pointerId !== dismissGesture.pointerId) return
  markTouchActivity()
  const start = finishDismissGesture()
  if (!start) return
  const dist = Math.hypot(event.clientX - start.startX, event.clientY - start.startY)
  if (dist > start.maxDist) start.maxDist = dist

  // 严格同 dismiss 元素：抬手滑出按钮（含竖轨底部安全区）不当作点击
  const hasHitTest = typeof document.elementFromPoint === 'function'
  const upEl = hasHitTest ? document.elementFromPoint(event.clientX, event.clientY) : null
  const hitSameDismiss =
    !hasHitTest ||
    Boolean(upEl instanceof Element && upEl.closest('.touch-bar__dismiss') === start.el)

  if (!props.vertical) {
    if (!start.stoppedMomentum && hitSameDismiss && start.maxDist < TAP_MAX_MOVE_PX) {
      triggerTouchDismiss(event)
    }
    return
  }

  const endDy = event.clientY - start.startY
  pushSample(start.samples, performance.now(), event.clientY)
  if (start.dragging || Math.abs(endDy) >= DRAG_START_VERTICAL_PX || dist >= DRAG_START_VERTICAL_PX) {
    if (!start.dragging) {
      const anchor = start.startAxisPos + Math.sign(endDy) * DRAG_START_VERTICAL_PX
      writeScroll(start.dragStartScroll - (event.clientY - anchor))
    }
    startMomentum(computeFlickVelocity(start.samples))
    return
  }

  const elapsed = performance.now() - start.startedAt
  const isValidVerticalDismiss =
    !start.stoppedMomentum &&
    hitSameDismiss &&
    start.maxDist <= TAP_MAX_DRIFT_VERTICAL_PX &&
    !(elapsed >= TAP_SLOW_MS && start.maxDist >= TAP_SLOW_DRIFT_PX) &&
    elapsed <= TAP_MAX_DURATION_VERTICAL_MS &&
    Math.abs(readScroll() - start.startScroll) < 1

  if (isValidVerticalDismiss) triggerTouchDismiss(event)
}

function onDismissPointerCancel() {
  if (!dismissGesture) return
  markTouchActivity()
  finishDismissGesture()
}

function onDismissTouchCancel() {
  markTouchActivity()
  finishDismissGesture()
}

function onDismissClick(event) {
  if (isTouchSynthesizedClick(event)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  emit('dismiss')
}

// 四向光标触控摇杆：近距 1:1 跟手精调 + 推开按住三次缓入变速推进（位于轨道外侧，与轨道滚动零冲突）
function calcPadHoldRate(absDeflect, minRate, maxRate) {
  if (absDeflect < PAD_HOLD_THRESHOLD_PX) return 0
  const t = Math.min(
    1,
    (absDeflect - PAD_HOLD_THRESHOLD_PX) / (PAD_HOLD_MAX_DEFLECT_PX - PAD_HOLD_THRESHOLD_PX),
  )
  // 三次曲线（t³）：前大半段行程保持低速易控，只有大幅推远才拉高速度
  return minRate + (maxRate - minRate) * (t * t * t)
}

function stopPadHoldLoop() {
  if (padHoldFrame) {
    window.cancelAnimationFrame(padHoldFrame)
    padHoldFrame = 0
  }
}

function stepPadHold(now) {
  padHoldFrame = 0
  if (!padGesture) return
  const dt = Math.min(48, Math.max(1, now - padHoldLastTs))
  padHoldLastTs = now

  const tx = padGesture.totalDx
  const ty = padGesture.totalDy
  const dist = Math.hypot(tx, ty)

  if (dist < PAD_HOLD_THRESHOLD_PX) {
    // 回到中心静区：清零速度累加，随时切回 1:1 微调
    padGesture.holdAccX = 0
    padGesture.holdAccY = 0
  } else {
    const holdElapsed = now - padGesture.lastMoveAt - PAD_HOLD_DELAY_MS
    if (holdElapsed >= 0) {
      // 起步前 350ms 从 55% 平滑缓入到 100%，避免一进持续推进就突然加速
      const ramp = 0.55 + 0.45 * Math.min(1, holdElapsed / PAD_HOLD_RAMP_MS)
      const absX = Math.abs(tx)
      const absY = Math.abs(ty)
      let rateX = 0
      let rateY = 0
      // 主轴锁定：贴边横推/竖推时不因轻微斜角误串行或误串列
      if (absX > absY * 1.6) {
        rateX = Math.sign(tx) * calcPadHoldRate(absX, PAD_HOLD_MIN_RATE_X, PAD_HOLD_MAX_RATE_X) * ramp
      } else if (absY > absX * 1.6) {
        rateY = Math.sign(ty) * calcPadHoldRate(absY, PAD_HOLD_MIN_RATE_Y, PAD_HOLD_MAX_RATE_Y) * ramp
      } else {
        rateX = Math.sign(tx) * calcPadHoldRate(absX, PAD_HOLD_MIN_RATE_X, PAD_HOLD_MAX_RATE_X) * ramp
        rateY = Math.sign(ty) * calcPadHoldRate(absY, PAD_HOLD_MIN_RATE_Y, PAD_HOLD_MAX_RATE_Y) * ramp
      }

      padGesture.holdAccX += rateX * (dt / 1000)
      padGesture.holdAccY += rateY * (dt / 1000)

      const dxSteps = Math.trunc(padGesture.holdAccX)
      const dySteps = Math.trunc(padGesture.holdAccY)
      if (dxSteps !== 0 || dySteps !== 0) {
        padGesture.holdAccX -= dxSteps
        padGesture.holdAccY -= dySteps
        emit('action', {
          type: 'moveCursor',
          dx: dxSteps,
          dy: dySteps,
        })
        padGesture.moved = true
      }
    }
  }

  padHoldFrame = window.requestAnimationFrame(stepPadHold)
}

function startPadHoldLoop() {
  if (padHoldFrame) return
  padHoldLastTs = performance.now()
  padHoldFrame = window.requestAnimationFrame(stepPadHold)
}

function computePadHudPos(el) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const rect = el?.getBoundingClientRect?.()
  if (!rect) return null
  const cx = Math.round(rect.left + rect.width / 2)
  const cy = Math.round(rect.top + rect.height / 2)
  // 以摇杆按钮正中心为圆心向四向展开；贴近屏幕/键盘边缘的那一侧单独收紧半径，确保 4 枚箭头完整可见
  const clampR = (avail) => Math.round(Math.max(18, Math.min(PAD_HUD_RADIUS_PX, avail - PAD_HUD_EDGE_PAD_PX)))
  return {
    cx,
    cy,
    rUp: clampR(cy),
    rDown: clampR(vh - cy),
    rLeft: clampR(cx),
    rRight: clampR(vw - cx),
  }
}

function updatePadHudVisual(totalDx, totalDy) {
  const dist = Math.hypot(totalDx, totalDy)
  if (dist < PAD_DEADZONE_PX) {
    padDirX.value = 0
    padDirY.value = 0
    padHoldEngaged.value = false
    padFastMode.value = false
    return
  }
  padHoldEngaged.value = dist >= PAD_HOLD_THRESHOLD_PX
  padFastMode.value = dist >= PAD_FAST_THRESHOLD_PX
  const absX = Math.abs(totalDx)
  const absY = Math.abs(totalDy)
  if (absX > absY * 1.6) {
    padDirX.value = Math.sign(totalDx)
    padDirY.value = 0
  } else if (absY > absX * 1.6) {
    padDirX.value = 0
    padDirY.value = Math.sign(totalDy)
  } else {
    padDirX.value = absX >= PAD_DEADZONE_PX ? Math.sign(totalDx) : 0
    padDirY.value = absY >= PAD_DEADZONE_PX ? Math.sign(totalDy) : 0
  }
}

function onPadPointerDown(event) {
  if (event.button !== 0) return
  if (event.pointerType !== 'mouse') markTouchActivity()
  if (padGesture) return
  stopMomentum()
  padActive.value = true
  padOffsetX.value = 0
  padOffsetY.value = 0
  padDirX.value = 0
  padDirY.value = 0
  padHoldEngaged.value = false
  padFastMode.value = false
  const el = event.currentTarget instanceof Element ? event.currentTarget : null
  padHudPos.value = computePadHudPos(el)
  const now = performance.now()
  padGesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    totalDx: 0,
    totalDy: 0,
    lastMoveAt: now,
    engaged: false,
    moved: false,
    accX: 0,
    accY: 0,
    holdAccX: 0,
    holdAccY: 0,
    el,
  }
  try {
    el?.setPointerCapture?.(event.pointerId)
  } catch {
    /* 忽略 */
  }
}

function finishPadGesture() {
  stopPadHoldLoop()
  if (!padGesture) return
  const current = padGesture
  padGesture = null
  padActive.value = false
  padOffsetX.value = 0
  padOffsetY.value = 0
  padHudPos.value = null
  padDirX.value = 0
  padDirY.value = 0
  padHoldEngaged.value = false
  padFastMode.value = false
  try {
    if (current.el?.hasPointerCapture?.(current.pointerId)) {
      current.el.releasePointerCapture(current.pointerId)
    }
  } catch {
    /* 忽略 */
  }
}

function onPadPointerMove(event) {
  if (!padGesture || event.pointerId !== padGesture.pointerId) return
  if (event.pointerType !== 'mouse') markTouchActivity()
  const totalDx = event.clientX - padGesture.startX
  const totalDy = event.clientY - padGesture.startY
  padGesture.totalDx = totalDx
  padGesture.totalDy = totalDy
  updatePadHudVisual(totalDx, totalDy)
  if (!padGesture.engaged) {
    if (Math.hypot(totalDx, totalDy) < PAD_DEADZONE_PX) return
    padGesture.engaged = true
    padGesture.lastX = padGesture.startX
    padGesture.lastY = padGesture.startY
    padGesture.lastMoveAt = performance.now()
    startPadHoldLoop()
  }
  event.preventDefault()

  const rawDx = event.clientX - padGesture.lastX
  const rawDy = event.clientY - padGesture.lastY
  let dx = rawDx
  let dy = rawDy
  padGesture.lastX = event.clientX
  padGesture.lastY = event.clientY

  // 主轴偏航阻尼：横滑微调列时压住轻微上下手抖，竖滑换行时压住轻微左右漂移
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)
  if (absX > absY * 1.8) dy *= PAD_CROSS_DAMP
  else if (absY > absX * 1.8) dx *= PAD_CROSS_DAMP

  padGesture.accX += dx
  padGesture.accY += dy

  // 摇杆图标极微偏转反馈（±3px 内，指示当前推向）
  const clampShift = (v) =>
    Math.round(Math.max(-PAD_ICON_SHIFT_MAX_PX, Math.min(PAD_ICON_SHIFT_MAX_PX, v)) * 10) / 10
  padOffsetX.value = clampShift(totalDx * 0.12)
  padOffsetY.value = clampShift(totalDy * 0.12)

  let dxSteps = 0
  let dySteps = 0
  while (padGesture.accX >= PAD_STEP_X_PX) {
    padGesture.accX -= PAD_STEP_X_PX
    dxSteps += 1
  }
  while (padGesture.accX <= -PAD_STEP_X_PX) {
    padGesture.accX += PAD_STEP_X_PX
    dxSteps -= 1
  }
  while (padGesture.accY >= PAD_STEP_Y_PX) {
    padGesture.accY -= PAD_STEP_Y_PX
    dySteps += 1
  }
  while (padGesture.accY <= -PAD_STEP_Y_PX) {
    padGesture.accY += PAD_STEP_Y_PX
    dySteps -= 1
  }
  if (dxSteps !== 0 || dySteps !== 0) {
    // 单轴步进时清零正交轴残余，防止上拖再折返下拖时手部轻微弧线累积出幽灵横向步进、冲掉记忆目标列
    if (dySteps !== 0 && dxSteps === 0) padGesture.accX = 0
    else if (dxSteps !== 0 && dySteps === 0) padGesture.accY = 0
    padGesture.lastMoveAt = performance.now()
    padGesture.holdAccX = 0
    padGesture.holdAccY = 0
    emit('action', {
      type: 'moveCursor',
      dx: dxSteps,
      dy: dySteps,
    })
    padGesture.moved = true
  } else if (Math.hypot(rawDx, rawDy) >= PAD_HOLD_JITTER_PX) {
    // 仅在明显主动移动时推迟速度模式；指尖 1~2px 自然抖动不打断按住持续推进
    padGesture.lastMoveAt = performance.now()
  }
}

function onPadPointerUp(event) {
  if (!padGesture || event.pointerId !== padGesture.pointerId) return
  if (event.pointerType !== 'mouse') markTouchActivity()
  finishPadGesture()
}

function onPadPointerCancel() {
  if (!padGesture) return
  markTouchActivity()
  finishPadGesture()
}

function onPadTouchCancel() {
  markTouchActivity()
  finishPadGesture()
}

// 页面切到后台时系统可能直接吞掉后续指针事件：兜底清掉按下态与进行中的手势
function onDocumentVisibilityChange() {
  if (document.visibilityState !== 'hidden') return
  finishGesture()
  finishDismissGesture()
  finishPadGesture()
}
document.addEventListener('visibilitychange', onDocumentVisibilityChange)

onMounted(() => {
  syncScrollEdges()
  if (typeof ResizeObserver === 'function' && trackEl.value) {
    trackResizeObs = new ResizeObserver(syncScrollEdges)
    trackResizeObs.observe(trackEl.value)
  }
})

watch(
  () => [props.vertical, props.language, props.smartKeys.length],
  () => {
    nextTick(syncScrollEdges)
  },
)

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onDocumentVisibilityChange)
  trackResizeObs?.disconnect()
  trackResizeObs = null
  stopMomentum()
  finishGesture()
  finishDismissGesture()
  finishPadGesture()
})
</script>

<template>
  <div
    class="touch-accessory-bar"
    :class="{
      'is-vertical': vertical,
      'is-flush-bottom': !vertical && flushBottom,
      'is-pad-active': padActive,
    }"
    role="toolbar"
    :aria-label="t('app.touchBar.label')"
  >
    <div
      ref="trackEl"
      class="touch-bar__track"
      :class="{ 'is-fade-start': canScrollStart, 'is-fade-end': canScrollEnd }"
      @scroll.passive="syncScrollEdges"
      @touchstart.passive="markTouchActivity"
      @touchend.passive="markTouchActivity"
      @touchcancel.passive="onTrackTouchCancel"
      @pointerdown="onTrackPointerDown"
      @click="onTrackClick"
    >
      <template v-if="smartKeys.length">
        <button
          v-for="(item, idx) in smartKeys"
          :key="`smart-${idx}`"
          :data-key-id="`smart-${idx}`"
          type="button"
          class="touch-bar__key touch-bar__key--smart"
          :class="{ 'is-pressed': pressedKeyId === `smart-${idx}` }"
          :aria-label="item.label"
          @mousedown.prevent
        >
          <span>{{ item.label }}</span>
        </button>

        <span class="touch-bar__sep" aria-hidden="true"></span>
      </template>

      <button
        v-for="item in CONTROL_KEYS"
        :key="item.id"
        :data-key-id="`ctrl-${item.id}`"
        type="button"
        class="touch-bar__key touch-bar__key--ctrl"
        :class="{ 'is-wide': item.wide, 'is-pressed': pressedKeyId === `ctrl-${item.id}` }"
        :aria-label="item.ariaKey ? t(item.ariaKey) : item.label"
        @mousedown.prevent
      >
        <AppIcon v-if="item.icon" :name="item.icon" :size="14" />
        <span v-else>{{ item.label }}</span>
      </button>

      <template v-for="(group, gIdx) in symbolGroups" :key="`sym-group-${gIdx}`">
        <span class="touch-bar__sep" aria-hidden="true"></span>
        <button
          v-for="(sym, sIdx) in group"
          :key="`sym-${gIdx}-${sym}`"
          :data-key-id="`sym-${gIdx}-${sIdx}`"
          type="button"
          class="touch-bar__key touch-bar__key--sym"
          :class="{ 'is-pressed': pressedKeyId === `sym-${gIdx}-${sIdx}` }"
          :aria-label="sym"
          @mousedown.prevent
        >
          <span>{{ sym }}</span>
        </button>
      </template>
    </div>

    <div class="touch-bar__fixed">
      <button
        type="button"
        class="touch-bar__key touch-bar__pad"
        :class="{ 'is-pressed': padActive, 'is-fast': padFastMode }"
        :aria-label="t('app.touchBar.cursorPad')"
        @touchstart.passive="markTouchActivity"
        @touchend.passive="markTouchActivity"
        @touchcancel.passive="onPadTouchCancel"
        @pointerdown="onPadPointerDown"
        @pointermove="onPadPointerMove"
        @pointerup="onPadPointerUp"
        @pointercancel="onPadPointerCancel"
        @mousedown.prevent
        @click.prevent
      >
        <span class="touch-bar__pad-icon" :style="padIconStyle">
          <AppIcon name="cursor-pad" :size="15" />
        </span>
      </button>

      <button
        type="button"
        class="touch-bar__key touch-bar__dismiss"
        :class="{ 'is-pressed': dismissPressed }"
        :aria-label="t('app.touchBar.dismiss')"
        @touchstart.passive="markTouchActivity"
        @touchend.passive="markTouchActivity"
        @touchcancel.passive="onDismissTouchCancel"
        @pointerdown="onDismissPointerDown"
        @pointermove="onDismissPointerMove"
        @pointerup="onDismissPointerUp"
        @pointercancel="onDismissPointerCancel"
        @mousedown.prevent
        @click="onDismissClick"
      >
        <AppIcon name="keyboard-hide" :size="16" />
      </button>
    </div>

    <!-- 以摇杆按钮为中心的四向透明箭头提示：慢速为柔和单箭头微脉动，拉远快速档展开双箭头光环与高频推进 -->
    <Teleport to="body">
      <div
        v-if="padActive && padHudPos"
        class="touch-pad-hud"
        :class="{
          'has-active': padDirX !== 0 || padDirY !== 0,
          'is-gliding': padHoldEngaged,
          'is-fast': padFastMode,
        }"
        :style="padHudStyle"
        aria-hidden="true"
      >
        <span
          class="touch-pad-hud__zone touch-pad-hud__zone--up"
          :class="{ 'is-active': padDirY < 0 }"
        >
          <AppIcon name="chevron-up" :size="18" />
          <span class="touch-pad-hud__trail">
            <AppIcon name="chevron-up" :size="15" />
          </span>
        </span>
        <span
          class="touch-pad-hud__zone touch-pad-hud__zone--left"
          :class="{ 'is-active': padDirX < 0 }"
        >
          <AppIcon name="chevron-left" :size="18" />
          <span class="touch-pad-hud__trail">
            <AppIcon name="chevron-left" :size="15" />
          </span>
        </span>
        <span
          class="touch-pad-hud__zone touch-pad-hud__zone--right"
          :class="{ 'is-active': padDirX > 0 }"
        >
          <AppIcon name="chevron-right" :size="18" />
          <span class="touch-pad-hud__trail">
            <AppIcon name="chevron-right" :size="15" />
          </span>
        </span>
        <span
          class="touch-pad-hud__zone touch-pad-hud__zone--down"
          :class="{ 'is-active': padDirY > 0 }"
        >
          <AppIcon name="chevron" :size="18" />
          <span class="touch-pad-hud__trail">
            <AppIcon name="chevron" :size="15" />
          </span>
        </span>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.touch-accessory-bar {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  margin: 0;
  padding: 4px 6px;
  /* 与全站 Zero-Border 去线框语言一致：不画 1px 亮色边界线，靠 Z=0 画布与 Z=1 岛面色阶 + 10px 圆角
     + 浅色系微重力槽（--island-ambient）自然分界；高对比主题由 ::after 的 --island-rim 兜底描边 */
  background: var(--bg-panel);
  border: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-ambient, none);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  /* 触屏 WebView 的原生点按高亮可能因 preventDefault / 指针捕获而粘住，按下态只由 .is-pressed 画 */
  -webkit-tap-highlight-color: transparent;
  box-sizing: border-box;
  overflow: hidden;
  z-index: 20;
}

.touch-accessory-bar::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-rim, none);
}

/* 直通底部态（停靠键盘弹起 / 宽屏平板 / 窄屏无底栏）：与上方岛保持 6px 缝与顶部 10px 圆角，
   下方不再做圆角孤岛，直角延展直通最底边，并用内边距自然吸收键盘缓冲与底部安全区。 */
.touch-accessory-bar.is-flush-bottom {
  border-radius: var(--island-radius) var(--island-radius) 0 0;
  padding-bottom: calc(4px + max(var(--touch-bar-bottom-cushion, 0px), var(--touch-bar-safe-bottom, 0px)));
}

.touch-accessory-bar.is-flush-bottom::after {
  border-radius: var(--island-radius) var(--island-radius) 0 0;
}

.touch-bar__track {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 3px;
  padding-right: 6px;
  overflow-x: auto;
  overflow-y: hidden;
  /* 触屏滚动由 pointer 状态机 1:1 接管（4px 起滚 + 惯性），绕开浏览器窄条原生滚动的起滚死区 */
  touch-action: none;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  transition: opacity 0.12s var(--ease-fade);
}

/* 拖移摇杆期间温和退淡其余按键，让以摇杆为中心的四向透明箭头清晰无遮挡 */
.touch-accessory-bar.is-pad-active .touch-bar__track,
.touch-accessory-bar.is-pad-active .touch-bar__dismiss {
  opacity: 0.14;
}

/* 双向动态羽化渐隐：滚离起点后首尾两端同步柔和过渡，自然提示两侧均可继续滑动 */
.touch-bar__track.is-fade-end:not(.is-fade-start) {
  mask-image: linear-gradient(to right, black calc(100% - 16px), transparent 100%);
  -webkit-mask-image: linear-gradient(to right, black calc(100% - 16px), transparent 100%);
}

.touch-bar__track.is-fade-start:not(.is-fade-end) {
  mask-image: linear-gradient(to right, transparent 0%, black 16px);
  -webkit-mask-image: linear-gradient(to right, transparent 0%, black 16px);
}

.touch-bar__track.is-fade-start.is-fade-end {
  mask-image: linear-gradient(
    to right,
    transparent 0%,
    black 16px,
    black calc(100% - 16px),
    transparent 100%
  );
  -webkit-mask-image: linear-gradient(
    to right,
    transparent 0%,
    black 16px,
    black calc(100% - 16px),
    transparent 100%
  );
}

.touch-bar__track::-webkit-scrollbar {
  display: none;
}

/* 方案 A（通透无框工具栏）：常规键默认透明无底，按下/悬停浮出圆角底并带轻微缩放回弹 */
.touch-bar__key {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  min-width: 32px;
  padding: 0 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-family: var(--mono-font, monospace);
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 0.08s var(--ease-fade),
    color 0.08s var(--ease-fade),
    transform 0.1s var(--ease-motion);
}

.touch-bar__key--ctrl {
  min-width: 30px;
  padding: 0 5px;
  font-family: var(--ui-font);
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-dim);
}

.touch-bar__key--ctrl.is-wide {
  min-width: 36px;
  padding: 0 7px;
  color: color-mix(in srgb, var(--text) 78%, var(--text-dim));
  letter-spacing: 0.01em;
}

/* 智能推荐槽位：与右侧常规键保持同一通透无底材质，三槽样式统一，
   仅以柔和强调字色区分预测区，固定宽度避免后续按键抖动 */
.touch-bar__key--smart {
  min-width: 36px;
  padding: 0 6px;
  background: transparent;
  color: color-mix(in srgb, var(--accent-text) 72%, var(--text));
  font-size: 13.5px;
  font-weight: 500;
}

:where(html.is-hoverable) .touch-bar__key:hover {
  background: var(--bg-hover-soft);
  color: var(--text);
}

:where(html.is-hoverable) .touch-bar__key--smart:hover {
  background: var(--bg-hover-soft);
  color: var(--accent-text);
}

.touch-bar__key.is-pressed {
  background: var(--bg-hover);
  color: var(--text);
  transform: scale(0.93);
}

.touch-bar__key--smart.is-pressed {
  background: var(--bg-hover);
  color: var(--accent-text);
  transform: scale(0.93);
}

/* 组间拉长柔胶囊分隔：3×18px 柔和低对比圆头胶囊（竖排自动旋为 18×3px） */
.touch-bar__sep {
  flex: 0 0 auto;
  width: 3px;
  height: 18px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text-dim) 20%, transparent);
  margin: 0 5px;
}

.touch-bar__fixed {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 2px;
}

.touch-bar__pad {
  min-width: 32px;
  padding: 0;
  color: var(--text-dim);
  cursor: grab;
}

.touch-bar__pad.is-pressed {
  background: var(--bg-hover);
  color: var(--accent-text);
  transform: none;
  cursor: grabbing;
}

.touch-bar__pad.is-pressed.is-fast {
  background: var(--accent-face);
}

.touch-bar__pad-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.08s var(--ease-motion);
  pointer-events: none;
}

.touch-bar__dismiss {
  min-width: 32px;
  padding: 0;
  color: var(--text-dim);
  transition:
    background-color 0.08s var(--ease-fade),
    color 0.08s var(--ease-fade),
    opacity 0.12s var(--ease-fade),
    transform 0.1s var(--ease-motion);
}

.touch-bar__dismiss.is-pressed {
  background: var(--bg-hover);
  color: var(--text);
  transform: scale(0.93);
}

/* 手机/平板横屏：切换为独立圆角竖排轨（嵌在编辑区靠侧边栏一侧，被活动栏/侧栏隔开屏幕边缘 ≥58px，避开防误触） */
.touch-accessory-bar.is-vertical {
  flex-direction: column;
  width: 42px;
  height: 100%;
  min-height: 0;
  max-height: 100%;
  margin: 0;
  /* 独立竖岛上下各留 6px 呼吸，键盘弹起时底端用 cushion（防 OEM 输入法顶边压住） */
  padding: 6px 4px max(6px, var(--touch-bar-bottom-cushion, 0px));
  border: none;
  border-radius: var(--island-radius);
  touch-action: none;
}

.touch-accessory-bar.is-vertical .touch-bar__track {
  flex-direction: column;
  width: 100%;
  padding-right: 0;
  padding-bottom: 6px;
  overflow-x: hidden;
  overflow-y: auto;
  touch-action: none;
  overscroll-behavior-y: contain;
}

.touch-accessory-bar.is-vertical .touch-bar__track.is-fade-end:not(.is-fade-start) {
  mask-image: linear-gradient(to bottom, black calc(100% - 16px), transparent 100%);
  -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 16px), transparent 100%);
}

.touch-accessory-bar.is-vertical .touch-bar__track.is-fade-start:not(.is-fade-end) {
  mask-image: linear-gradient(to bottom, transparent 0%, black 16px);
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 16px);
}

.touch-accessory-bar.is-vertical .touch-bar__track.is-fade-start.is-fade-end {
  mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    black 16px,
    black calc(100% - 16px),
    transparent 100%
  );
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    black 16px,
    black calc(100% - 16px),
    transparent 100%
  );
}

.touch-accessory-bar.is-vertical .touch-bar__key {
  width: 34px;
  min-width: 34px;
  height: 30px;
  padding: 0 2px;
}

.touch-accessory-bar.is-vertical .touch-bar__key--ctrl.is-wide {
  font-size: 10.5px;
}

.touch-accessory-bar.is-vertical .touch-bar__key--smart {
  font-size: 11.5px;
  padding: 0 2px;
}

.touch-accessory-bar.is-vertical .touch-bar__fixed {
  flex-direction: column;
}

.touch-accessory-bar.is-vertical .touch-bar__sep {
  width: 18px;
  height: 3px;
  margin: 5px 0;
}
</style>

<style>
/* Teleport 到 body 的摇杆中心透明四向箭头：无框无卡片，按住从按钮中心向外绽放，移入方向高亮外推 + 持续推进脉动 */
.touch-pad-hud {
  position: fixed;
  z-index: 140;
  width: 0;
  height: 0;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

.touch-pad-hud__zone {
  position: absolute;
  left: -13px;
  top: -13px;
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  opacity: 0.44;
  transform: translate3d(var(--pad-tx, 0px), var(--pad-ty, 0px), 0) scale(1);
  transition:
    transform 0.14s var(--ease-motion),
    opacity 0.12s var(--ease-fade),
    background-color 0.12s var(--ease-fade),
    color 0.12s var(--ease-fade);
  animation: touch-pad-arrow-bloom 0.15s var(--ease-motion);
}

@keyframes touch-pad-arrow-bloom {
  from {
    opacity: 0;
    transform: translate3d(calc(var(--pad-tx, 0px) * 0.35), calc(var(--pad-ty, 0px) * 0.35), 0) scale(0.6);
  }
  to {
    opacity: 0.44;
    transform: translate3d(var(--pad-tx, 0px), var(--pad-ty, 0px), 0) scale(1);
  }
}

.touch-pad-hud__zone--up {
  --pad-tx: 0px;
  --pad-ty: calc(-1 * var(--pad-r-up, 34px));
  --pad-push-x: 0px;
  --pad-push-y: -4px;
  --pad-pulse-x: 0px;
  --pad-pulse-y: -7px;
  --pad-fast-x: 0px;
  --pad-fast-y: -8px;
  --pad-fast-pulse-x: 0px;
  --pad-fast-pulse-y: -13px;
  --pad-trail-x: 0px;
  --pad-trail-y: 7px;
}

.touch-pad-hud__zone--down {
  --pad-tx: 0px;
  --pad-ty: var(--pad-r-down, 34px);
  --pad-push-x: 0px;
  --pad-push-y: 4px;
  --pad-pulse-x: 0px;
  --pad-pulse-y: 7px;
  --pad-fast-x: 0px;
  --pad-fast-y: 8px;
  --pad-fast-pulse-x: 0px;
  --pad-fast-pulse-y: 13px;
  --pad-trail-x: 0px;
  --pad-trail-y: -7px;
}

.touch-pad-hud__zone--left {
  --pad-tx: calc(-1 * var(--pad-r-left, 34px));
  --pad-ty: 0px;
  --pad-push-x: -4px;
  --pad-push-y: 0px;
  --pad-pulse-x: -7px;
  --pad-pulse-y: 0px;
  --pad-fast-x: -8px;
  --pad-fast-y: 0px;
  --pad-fast-pulse-x: -13px;
  --pad-fast-pulse-y: 0px;
  --pad-trail-x: 7px;
  --pad-trail-y: 0px;
}

.touch-pad-hud__zone--right {
  --pad-tx: var(--pad-r-right, 34px);
  --pad-ty: 0px;
  --pad-push-x: 4px;
  --pad-push-y: 0px;
  --pad-pulse-x: 7px;
  --pad-pulse-y: 0px;
  --pad-fast-x: 8px;
  --pad-fast-y: 0px;
  --pad-fast-pulse-x: 13px;
  --pad-fast-pulse-y: 0px;
  --pad-trail-x: -7px;
  --pad-trail-y: 0px;
}

.touch-pad-hud__trail {
  position: absolute;
  inset: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transform: translate3d(0, 0, 0) scale(0.7);
  transition:
    opacity 0.14s var(--ease-fade),
    transform 0.16s var(--ease-motion);
  pointer-events: none;
}

.touch-pad-hud.has-active .touch-pad-hud__zone:not(.is-active) {
  opacity: 0.2;
}

/* 慢速精调态：单箭头 + 淡强调光晕 + 柔和短距外推 */
.touch-pad-hud__zone.is-active {
  opacity: 0.95;
  color: var(--accent-text);
  background: var(--accent-face-soft);
  transform: translate3d(
      calc(var(--pad-tx, 0px) + var(--pad-push-x, 0px)),
      calc(var(--pad-ty, 0px) + var(--pad-push-y, 0px)),
      0
    )
    scale(1.12);
}

.touch-pad-hud.is-gliding:not(.is-fast) .touch-pad-hud__zone.is-active {
  background: var(--accent-face);
  animation: touch-pad-arrow-pulse-slow 0.72s var(--ease-motion) infinite alternate;
}

/* 快速推进态：双箭头尾迹展开 + 深强调光环 + 更大幅度高频快进脉动 */
.touch-pad-hud.is-fast .touch-pad-hud__zone.is-active {
  opacity: 1;
  background: var(--accent-face-hover);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent-text) 38%, transparent);
  animation: touch-pad-arrow-pulse-fast 0.32s var(--ease-motion) infinite alternate;
}

.touch-pad-hud.is-fast .touch-pad-hud__zone.is-active .touch-pad-hud__trail {
  opacity: 0.72;
  transform: translate3d(var(--pad-trail-x, 0px), var(--pad-trail-y, 0px), 0) scale(0.92);
}

@keyframes touch-pad-arrow-pulse-slow {
  from {
    transform: translate3d(
        calc(var(--pad-tx, 0px) + var(--pad-push-x, 0px)),
        calc(var(--pad-ty, 0px) + var(--pad-push-y, 0px)),
        0
      )
      scale(1.1);
  }
  to {
    transform: translate3d(
        calc(var(--pad-tx, 0px) + var(--pad-pulse-x, 0px)),
        calc(var(--pad-ty, 0px) + var(--pad-pulse-y, 0px)),
        0
      )
      scale(1.16);
  }
}

@keyframes touch-pad-arrow-pulse-fast {
  from {
    transform: translate3d(
        calc(var(--pad-tx, 0px) + var(--pad-fast-x, 0px)),
        calc(var(--pad-ty, 0px) + var(--pad-fast-y, 0px)),
        0
      )
      scale(1.18);
  }
  to {
    transform: translate3d(
        calc(var(--pad-tx, 0px) + var(--pad-fast-pulse-x, 0px)),
        calc(var(--pad-ty, 0px) + var(--pad-fast-pulse-y, 0px)),
        0
      )
      scale(1.28);
  }
}
</style>
