<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { t } from '../i18n/index.js'
import AppIcon from './AppIcon.vue'

/**
 * 触屏编码扩展栏（Accessory Bar）：
 * - 竖屏 / 平板：贴底横排（停靠键盘时随 .app 的 --vvh 紧贴键盘上沿；悬浮键盘时贴屏幕底边）。
 * - 手机横屏：复用同一组件切换为贴右竖排（flex-direction: column），0 像素垂直高度开销。
 *
 * 保焦约定：所有按键仅用 `@mousedown.prevent` 阻止焦点转移，不拦 `pointerdown` 默认行为，
 * 这样可滚动轨道的 `touch-action: pan-x` / `pan-y` 仍由浏览器原生流畅驱动；同时配合
 * `useMobileKeyboard.js` 对 `.touch-accessory-bar` 的豁免，悬浮键盘下点按或滑动都不会失焦。
 */
const props = defineProps({
  /** 当前活跃文件语言：决定符号区内容（cpp / python / markdown） */
  language: { type: String, default: 'cpp' },
  /** true = 手机横屏贴右竖排；false = 贴底横排 */
  vertical: { type: Boolean, default: false },
})

const emit = defineEmits(['action', 'dismiss'])

const REPEAT_DELAY_MS = 450
const REPEAT_INTERVAL_MS = 65
const REPEAT_MOVE_SLOP = 5
const CLICK_CANCEL_SLOP = 8

const trackEl = ref(null)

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

// 长按连发状态（仅方向键启用）：任何滚动、touchmove/pointermove 越界或抬手/取消立刻中止
let repeatState = null
let suppressNextClickId = ''
// 轨道滑动保护：本次触摸只要滚过轨道或手指移动超过阈值，抬手时不误触按键 click
let trackTouch = null
let suppressClickAfterScroll = false
let suppressResetTimer = 0

function onTrackTouchStart(event) {
  const touch = event.touches[0]
  if (suppressResetTimer) {
    window.clearTimeout(suppressResetTimer)
    suppressResetTimer = 0
  }
  suppressClickAfterScroll = false
  trackTouch = touch
    ? { x: touch.clientX, y: touch.clientY }
    : null
}

function onTrackTouchMove(event) {
  const touch = event.touches[0]
  if (!touch) return
  if (
    trackTouch &&
    (Math.abs(touch.clientX - trackTouch.x) > CLICK_CANCEL_SLOP ||
      Math.abs(touch.clientY - trackTouch.y) > CLICK_CANCEL_SLOP)
  ) {
    suppressClickAfterScroll = true
    stopRepeat()
  }
  if (
    repeatState &&
    (Math.abs(touch.clientX - repeatState.x) > REPEAT_MOVE_SLOP ||
      Math.abs(touch.clientY - repeatState.y) > REPEAT_MOVE_SLOP)
  ) {
    stopRepeat()
  }
}

function onTrackTouchEnd() {
  trackTouch = null
  if (suppressClickAfterScroll) {
    if (suppressResetTimer) window.clearTimeout(suppressResetTimer)
    suppressResetTimer = window.setTimeout(() => {
      suppressResetTimer = 0
      suppressClickAfterScroll = false
    }, 350)
  }
}

function onTrackScroll() {
  if (trackTouch) suppressClickAfterScroll = true
  stopRepeat()
}

function stopRepeat() {
  if (!repeatState) return
  if (repeatState.delayTimer) window.clearTimeout(repeatState.delayTimer)
  if (repeatState.intervalTimer) window.clearInterval(repeatState.intervalTimer)
  window.removeEventListener('pointermove', onRepeatMove, true)
  window.removeEventListener('pointerup', onRepeatEnd, true)
  window.removeEventListener('pointercancel', onRepeatEnd, true)
  window.removeEventListener('touchend', onRepeatEnd, true)
  window.removeEventListener('touchcancel', onRepeatEnd, true)
  window.removeEventListener('blur', onRepeatEnd)
  repeatState = null
}

function hasTrackScrolled(state) {
  const el = trackEl.value
  if (!el) return false
  return Math.abs(el.scrollTop - state.scrollTop) > 1 || Math.abs(el.scrollLeft - state.scrollLeft) > 1
}

function onRepeatMove(event) {
  if (!repeatState || event.pointerId !== repeatState.pointerId) return
  if (
    Math.abs(event.clientX - repeatState.x) > REPEAT_MOVE_SLOP ||
    Math.abs(event.clientY - repeatState.y) > REPEAT_MOVE_SLOP ||
    hasTrackScrolled(repeatState)
  ) {
    stopRepeat()
  }
}

function onRepeatEnd(event) {
  if (!repeatState) return
  if (event && event.pointerId != null && event.pointerId !== repeatState.pointerId) return
  if (repeatState.fired) suppressNextClickId = repeatState.id
  stopRepeat()
}

function onControlPointerDown(event, item) {
  if (!item.repeatable || event.button !== 0) return
  stopRepeat()
  suppressNextClickId = ''
  const el = trackEl.value
  repeatState = {
    id: item.id,
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    scrollTop: el ? el.scrollTop : 0,
    scrollLeft: el ? el.scrollLeft : 0,
    fired: false,
    delayTimer: 0,
    intervalTimer: 0,
  }
  repeatState.delayTimer = window.setTimeout(() => {
    if (!repeatState) return
    if (suppressClickAfterScroll || hasTrackScrolled(repeatState)) {
      stopRepeat()
      return
    }
    repeatState.delayTimer = 0
    repeatState.fired = true
    emit('action', item.payload)
    repeatState.intervalTimer = window.setInterval(() => {
      if (!repeatState || suppressClickAfterScroll || hasTrackScrolled(repeatState)) {
        stopRepeat()
        return
      }
      emit('action', item.payload)
    }, REPEAT_INTERVAL_MS)
  }, REPEAT_DELAY_MS)
  window.addEventListener('pointermove', onRepeatMove, true)
  window.addEventListener('pointerup', onRepeatEnd, true)
  window.addEventListener('pointercancel', onRepeatEnd, true)
  window.addEventListener('touchend', onRepeatEnd, true)
  window.addEventListener('touchcancel', onRepeatEnd, true)
  window.addEventListener('blur', onRepeatEnd)
}

function onControlClick(item) {
  if (suppressClickAfterScroll) {
    suppressClickAfterScroll = false
    return
  }
  if (suppressNextClickId === item.id) {
    suppressNextClickId = ''
    return
  }
  emit('action', item.payload)
}

function onSymbolClick(text) {
  if (suppressClickAfterScroll) {
    suppressClickAfterScroll = false
    return
  }
  emit('action', { type: 'text', text })
}

onBeforeUnmount(stopRepeat)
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
      @touchstart.passive="onTrackTouchStart"
      @touchmove.passive="onTrackTouchMove"
      @touchend.passive="onTrackTouchEnd"
      @touchcancel.passive="onTrackTouchEnd"
      @scroll.passive="onTrackScroll"
    >
      <button
        v-for="item in CONTROL_KEYS"
        :key="item.id"
        type="button"
        class="touch-bar__key touch-bar__key--ctrl"
        :class="{ 'is-wide': item.wide }"
        :aria-label="item.ariaKey ? t(item.ariaKey) : item.label"
        @mousedown.prevent
        @pointerdown="onControlPointerDown($event, item)"
        @click="onControlClick(item)"
      >
        <AppIcon v-if="item.icon" :name="item.icon" :size="14" />
        <span v-else>{{ item.label }}</span>
      </button>

      <span class="touch-bar__sep" aria-hidden="true"></span>

      <button
        v-for="sym in symbolKeys"
        :key="sym"
        type="button"
        class="touch-bar__key touch-bar__key--sym"
        :aria-label="sym"
        @mousedown.prevent
        @click="onSymbolClick(sym)"
      >
        <span>{{ sym }}</span>
      </button>
    </div>

    <span class="touch-bar__edge-sep" aria-hidden="true"></span>

    <button
      type="button"
      class="touch-bar__key touch-bar__dismiss"
      :aria-label="t('app.touchBar.dismiss')"
      @mousedown.prevent
      @click="emit('dismiss')"
    >
      <AppIcon name="chevron" :size="15" />
    </button>
  </div>
</template>

<style scoped>
.touch-accessory-bar {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 4px;
  height: 38px;
  padding: 3px var(--workspace-pad, 8px);
  background: var(--bg-panel);
  border-top: 1px solid var(--border);
  touch-action: pan-x;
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
  overflow-x: auto;
  overflow-y: hidden;
  touch-action: pan-x;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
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

.touch-bar__key:active {
  background: var(--bg-hover);
  color: var(--text);
}

.touch-bar__sep,
.touch-bar__edge-sep {
  flex: 0 0 auto;
  width: 1px;
  height: 18px;
  background: var(--border);
  margin: 0 2px;
}

.touch-bar__dismiss {
  min-width: 34px;
  padding: 0;
  color: var(--text-dim);
}

/* 手机横屏：切换为右侧竖排轨，0 像素垂直高度消耗 */
.touch-accessory-bar.is-vertical {
  flex-direction: column;
  width: 42px;
  height: 100%;
  min-height: 0;
  max-height: 100%;
  padding: var(--workspace-pad, 8px) 3px;
  border-top: none;
  border-left: 1px solid var(--border);
  touch-action: pan-y;
}

.touch-accessory-bar.is-vertical .touch-bar__track {
  flex-direction: column;
  width: 100%;
  overflow-x: hidden;
  overflow-y: auto;
  touch-action: pan-y;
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

.touch-accessory-bar.is-vertical .touch-bar__sep,
.touch-accessory-bar.is-vertical .touch-bar__edge-sep {
  width: 18px;
  height: 1px;
  margin: 2px 0;
}

/* 全屏横屏下右侧可能有挖孔安全区，竖轨自动让出 */
@media (display-mode: fullscreen) and (orientation: landscape) {
  .touch-accessory-bar.is-vertical {
    width: calc(42px + env(safe-area-inset-right, 0px));
    padding-right: calc(3px + env(safe-area-inset-right, 0px));
  }
}
</style>
