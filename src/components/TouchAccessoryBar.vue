<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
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
 * 3) 触屏下唯一点击出口在 pointerup（非刹停 + 位移未超门限 + 未滚动 + 未触发连发）；
 *    竖排额外要求「慢按 + 超 3px 漂移」不算点击，避免把起滑前的小幅短拨判成点按；
 * 4) 竖排关闭方向键长按连发（横屏拇指起手常先按住再滑，连发会抢在滚动判定之前）；
 * 5) 鼠标仍走原生 click 与滚轮。
 */
const props = defineProps({
  /** 当前活跃文件语言：决定符号区内容（cpp / python / markdown） */
  language: { type: String, default: 'cpp' },
  /** true = 手机横屏贴右竖排；false = 贴底横排 */
  vertical: { type: Boolean, default: false },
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
const REPEAT_DELAY_MS = 450
const REPEAT_INTERVAL_MS = 65
const MOMENTUM_WINDOW_MS = 90
const MOMENTUM_STALE_MS = 60
const MOMENTUM_MIN_VELOCITY = 0.08 // px/ms
const MOMENTUM_STOP_VELOCITY = 0.03 // px/ms
const MOMENTUM_FRICTION = 0.92 // 每 16ms 帧阻尼系数
const MOMENTUM_BRAKE_GRACE_MS = 120
const COMPAT_CLICK_GUARD_MS = 800

const trackEl = ref(null)
const pressedKeyId = ref('')

// 只有方向键开启长按连发：Tab / Undo / Redo 在可滚动窄轨上误触发长按代价过大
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
  {
    id: 'left',
    icon: 'chevron-left',
    ariaKey: 'app.touchBar.left',
    payload: { type: 'command', id: 'cursorLeft' },
    repeatable: true,
  },
  {
    id: 'right',
    icon: 'chevron-right',
    ariaKey: 'app.touchBar.right',
    payload: { type: 'command', id: 'cursorRight' },
    repeatable: true,
  },
  {
    id: 'up',
    icon: 'chevron-up',
    ariaKey: 'app.touchBar.up',
    payload: { type: 'command', id: 'cursorUp' },
    repeatable: true,
  },
  {
    id: 'down',
    icon: 'chevron',
    ariaKey: 'app.touchBar.down',
    payload: { type: 'command', id: 'cursorDown' },
    repeatable: true,
  },
]

const SYMBOLS_BY_LANGUAGE = {
  cpp: [
    '{', '}', '(', ')', '[', ']', ';', '<', '>', '=', '&', '|', '!', '"', "'", ':', '#', '_',
    '\\', '<<', '>>', '<=', '>=', '->', '::',
  ],
  python: [
    ':', '(', ')', '[', ']', '{', '}', '=', '"', "'", '_', '#', '<', '>', ',', '.', '+', '-',
    '*', '/', '%', '!=', '==', '<=', '>=',
  ],
  markdown: ['#', '`', '$', '$$', '*', '-', '[', ']', '(', ')', '>', '_', '|'],
}

const symbolKeys = computed(() => {
  const lang = props.language
  if (lang === 'python') return SYMBOLS_BY_LANGUAGE.python
  if (lang === 'markdown') return SYMBOLS_BY_LANGUAGE.markdown
  return SYMBOLS_BY_LANGUAGE.cpp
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
    const idx = Number(keyId.slice(4))
    const sym = symbolKeys.value[idx]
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
    return clamped
  }
  const max = Math.max(0, el.scrollWidth - el.clientWidth)
  const clamped = Math.max(0, Math.min(max, value))
  el.scrollLeft = clamped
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

  if (!gesture.dragging) return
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
  if (current.stoppedMomentum || current.firedRepeat) return
  if (current.maxDist >= dragStartPx) return
  // 竖排：慢按且已有轻微漂移，按「想起滑」处理，不当作点击
  if (
    props.vertical &&
    performance.now() - current.startedAt >= TAP_SLOW_MS &&
    current.maxDist >= TAP_SLOW_DRIFT_PX
  ) {
    return
  }
  if (Math.abs(readScroll() - current.startScroll) >= 1) return
  if (!current.keyItem) return
  const upEl = document.elementFromPoint?.(event.clientX, event.clientY)
  const upKeyId = upEl instanceof Element ? upEl.closest('[data-key-id]')?.dataset?.keyId : undefined
  if (upKeyId && upKeyId !== current.keyItem.keyId) return
  emit('action', current.keyItem.payload)
}

function onTrackPointerCancel(event) {
  if (!gesture) return
  if (event && event.pointerId != null && event.pointerId !== gesture.pointerId) return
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
  const now = performance.now()
  const stoppedMomentum = stopMomentum() || now - lastMomentumStopAt < MOMENTUM_BRAKE_GRACE_MS
  const axisPos = props.vertical ? event.clientY : event.clientX
  dismissGesture = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startAxisPos: axisPos,
    maxDist: 0,
    dragging: false,
    dragAnchor: axisPos,
    dragStartScroll: readScroll(),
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
  if (!props.vertical) return
  pushSample(dismissGesture.samples, performance.now(), event.clientY)
  if (
    !dismissGesture.dragging &&
    (Math.abs(dy) >= DRAG_START_VERTICAL_PX || dist >= DRAG_START_VERTICAL_PX)
  ) {
    dismissGesture.dragging = true
    dismissGesture.dragAnchor =
      Math.abs(dy) >= DRAG_START_VERTICAL_PX
        ? dismissGesture.startAxisPos + Math.sign(dy) * DRAG_START_VERTICAL_PX
        : event.clientY
    dismissGesture.dragStartScroll = readScroll()
  }
  if (!dismissGesture.dragging) return
  event.preventDefault()
  writeScroll(dismissGesture.dragStartScroll - (event.clientY - dismissGesture.dragAnchor))
}

function onDismissPointerUp(event) {
  if (!dismissGesture || event.pointerId !== dismissGesture.pointerId) return
  markTouchActivity()
  const start = finishDismissGesture()
  if (!start) return
  const dist = Math.hypot(event.clientX - start.startX, event.clientY - start.startY)

  if (!props.vertical) {
    if (dist < TAP_MAX_MOVE_PX) emit('dismiss')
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
  if (start.stoppedMomentum) return
  if (performance.now() - start.startedAt >= TAP_SLOW_MS && start.maxDist >= TAP_SLOW_DRIFT_PX) return
  if (dist < TAP_MAX_MOVE_PX) emit('dismiss')
}

function onDismissPointerCancel() {
  if (!dismissGesture) return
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

onBeforeUnmount(() => {
  stopMomentum()
  finishGesture()
  finishDismissGesture()
})
</script>

<template>
  <div
    class="touch-accessory-bar"
    :class="{ 'is-vertical': vertical }"
    role="toolbar"
    :aria-label="t('app.touchBar.label')"
  >
    <div
      ref="trackEl"
      class="touch-bar__track"
      @touchstart.passive="markTouchActivity"
      @touchend.passive="markTouchActivity"
      @touchcancel.passive="markTouchActivity"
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

      <span class="touch-bar__sep" aria-hidden="true"></span>

      <button
        v-for="(sym, idx) in symbolKeys"
        :key="sym"
        :data-key-id="`sym-${idx}`"
        type="button"
        class="touch-bar__key touch-bar__key--sym"
        :class="{ 'is-pressed': pressedKeyId === `sym-${idx}` }"
        :aria-label="sym"
        @mousedown.prevent
      >
        <span>{{ sym }}</span>
      </button>
    </div>

    <button
      type="button"
      class="touch-bar__key touch-bar__dismiss"
      :aria-label="t('app.touchBar.dismiss')"
      @touchstart.passive="markTouchActivity"
      @touchend.passive="markTouchActivity"
      @touchcancel.passive="markTouchActivity"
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
</template>

<style scoped>
.touch-accessory-bar {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 4px var(--workspace-pad, 8px) calc(4px + var(--touch-bar-bottom-cushion, 0px));
  /* 与全站 Zero-Border 去线框语言一致：不画 1px 亮色边界线，靠 Z=0 画布与 Z=1 岛面色阶 + 顶角圆弧自然分界 */
  background: var(--bg-panel);
  border: none;
  border-radius: var(--island-radius) var(--island-radius) 0 0;
  box-shadow: var(--island-rim);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  box-sizing: border-box;
  overflow: hidden;
  z-index: 20;
}

.touch-bar__track {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 4px;
  padding-right: 10px;
  overflow-x: auto;
  overflow-y: hidden;
  /* 末尾羽化渐隐替代硬分割线，同时自然暗示轨道可滑动 */
  mask-image: linear-gradient(to right, black calc(100% - 14px), transparent 100%);
  -webkit-mask-image: linear-gradient(to right, black calc(100% - 14px), transparent 100%);
  /* 触屏滚动由 pointer 状态机 1:1 接管（4px 起滚 + 惯性），绕开浏览器窄条原生滚动的起滚死区 */
  touch-action: none;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}

.touch-bar__track::-webkit-scrollbar {
  display: none;
}

.touch-bar__key {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  min-width: 34px;
  padding: 0 7px;
  border: none;
  border-radius: 6px;
  background: var(--bg-raised);
  color: var(--text);
  font-family: var(--mono-font, monospace);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  transition: background-color 0.08s var(--ease-fade);
}

.touch-bar__key--ctrl {
  font-family: var(--ui-font);
  font-size: 11px;
  font-weight: 500;
  color: var(--text-dim);
}

.touch-bar__key--ctrl.is-wide {
  min-width: 38px;
}

/* 智能推荐槽位：固定宽度 + 柔和主题强调面，内容变化时不引起后面常规按钮抖动 */
.touch-bar__key--smart {
  min-width: 38px;
  padding: 0 5px;
  background: var(--accent-face);
  color: var(--accent-text);
  font-weight: 500;
}

.touch-bar__key.is-pressed,
:where(html.is-hoverable) .touch-bar__key:active {
  background: var(--bg-hover);
  color: var(--text);
}

.touch-bar__key--smart.is-pressed,
:where(html.is-hoverable) .touch-bar__key--smart:active {
  background: var(--accent-face-hover);
  color: var(--accent-text);
}

/* 组间弱分隔点：替代刺眼的 1px 亮色细线，横竖排同形 */
.touch-bar__sep {
  flex: 0 0 auto;
  width: 4px;
  height: 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text-dim) 32%, transparent);
  margin: 0 3px;
}

.touch-bar__dismiss {
  min-width: 34px;
  padding: 0;
  color: var(--text-dim);
}

.touch-bar__dismiss:active {
  background: var(--bg-hover);
  color: var(--text);
}

/* 手机横屏：切换为右侧竖排轨，0 像素垂直高度消耗 */
.touch-accessory-bar.is-vertical {
  flex-direction: column;
  width: 42px;
  height: 100%;
  min-height: 0;
  max-height: 100%;
  /* 底端就是键盘上沿：只留 6px 呼吸，键盘弹起时用 cushion（防 OEM 输入法顶边压住），
     不再叠加 workspace-pad，否则收起键盘按钮离键盘太远 */
  padding: var(--workspace-pad, 8px) 4px max(6px, var(--touch-bar-bottom-cushion, 0px));
  border: none;
  border-radius: var(--island-radius) 0 0 var(--island-radius);
  touch-action: none;
}

.touch-accessory-bar.is-vertical .touch-bar__track {
  flex-direction: column;
  width: 100%;
  padding-right: 0;
  padding-bottom: 10px;
  overflow-x: hidden;
  overflow-y: auto;
  mask-image: linear-gradient(to bottom, black calc(100% - 14px), transparent 100%);
  -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 14px), transparent 100%);
  touch-action: none;
  overscroll-behavior-y: contain;
}

.touch-accessory-bar.is-vertical .touch-bar__key {
  width: 34px;
  min-width: 34px;
  height: 30px;
  padding: 0 2px;
}

.touch-accessory-bar.is-vertical .touch-bar__key--ctrl.is-wide {
  font-size: 10px;
}

.touch-accessory-bar.is-vertical .touch-bar__key--smart {
  font-size: 11px;
  padding: 0 2px;
}

.touch-accessory-bar.is-vertical .touch-bar__sep {
  margin: 3px 0;
}

/* 全屏横屏下右侧可能有挖孔安全区，竖轨自动让出 */
@media (display-mode: fullscreen) and (orientation: landscape) {
  .touch-accessory-bar.is-vertical {
    width: calc(42px + env(safe-area-inset-right, 0px));
    padding-right: calc(3px + env(safe-area-inset-right, 0px));
  }
}
</style>
