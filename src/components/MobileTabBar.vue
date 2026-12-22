<script setup>
/**
 * MobileTabBar —— 移动端 Level 2 悬浮三胶囊页头（参考 Gemini 移动端浮空风格）。
 *
 * 1. 外层容器 `position: absolute; top: 0` 悬浮在编辑区顶部，自身透明且 `pointer-events: none`，
 *    胶囊之间的空白透传触摸与滚动事件给编辑器。
 * 2. 底部双层羽化遮罩（色相渐隐 + backdrop-filter 渐隐模糊）自然溶解滚动经过的代码。
 * 3. 三枚独立毛玻璃悬浮胶囊（`pointer-events: auto`）：
 *    - 左胶囊（正圆）：返回大厅按钮（←），调用 handleMobileBack() 并 emit 'back'。
 *    - 中胶囊（椭圆自适应居中）：语言图标 + 单行省略文件名 + 数量微标 + ⌄，支持点击展开文件总览
 *      及左右轻扫（|dx| > 40 && |dx| > |dy| * 1.4）快速切换上/下一个已打开代码文件。
 *    - 右胶囊（正圆）：高辨识度运行/停止按钮（▶ / ■），触发 runCtx?.triggerRunAll?.() 并 emit 'run-all'。
 */
import { computed, inject, nextTick, onBeforeUnmount, ref, unref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { appViewportBox, onViewportChange } from '../composables/useMobileKeyboard.js'
import { t } from '../i18n/index.js'
import { leafById } from '../services/editorPanes.js'
import { isViewId } from '../services/editorViewIds.js'
import { fileIconName } from '../services/fileIcons.js'
import { handleMobileBack, mobileTabPopoverOpen } from '../services/mobileNav.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { closeTabItem, focusTab } from '../services/tabFlow.js'
import { stripOrder } from '../services/tabStrip.js'
import { getNodeById, workspace } from '../services/vfs/workspaceStore.js'

const SWIPE_THRESHOLD_X = 40
const SWIPE_DOMINANCE_RATIO = 1.4
const SWIPE_DRAG_LIMIT = 18

/**
 * @typedef {Object} MobileTabBarProps
 * @property {string} [paneId=''] 所属编辑窗格 ID（缺省时读取全局焦点窗格投影）
 * @property {boolean} [running] 可选：显式传入运行状态（覆盖 inject 的 mobileRunContext）
 * @property {string|boolean} [runBlocked] 可选：显式传入运行闸门（覆盖 inject 的 mobileRunContext）
 */
const props = defineProps({
  /** 所属编辑窗格 ID */
  paneId: { type: String, default: '' },
  /** 可选：显式运行态 */
  running: { type: Boolean, default: undefined },
  /** 可选：显式运行阻塞原因 */
  runBlocked: { type: [String, Boolean], default: undefined },
})

const emit = defineEmits([
  /** 点击左侧返回按钮 */
  'back',
  /** 切换中间文档下拉总览面板 */
  'open-overview',
  /** 选中或滑动切换代码文件标签 */
  'select-tab',
  /** 关闭代码文件标签 */
  'close-tab',
  /** 点击右侧运行 / 停止按钮 */
  'run-all',
])

const runCtx = inject('mobileRunContext', null)

const headerRef = ref(null)
const docRef = ref(null)
const popoverPos = ref({ top: 56, maxHeight: 260 })

const dragOffsetX = ref(0)
const isDragging = ref(false)
const switchAnim = ref('')

const codeTabs = computed(() => {
  const rawTabs = props.paneId ? (leafById(props.paneId)?.tabs ?? []) : stripOrder.value
  return rawTabs.filter((id) => !isViewId(id))
})

const activeTabId = computed(() => {
  if (!props.paneId) return workspace.activeId
  return leafById(props.paneId)?.active ?? null
})

const displayTabId = computed(() => {
  const current = activeTabId.value
  if (current && !isViewId(current) && codeTabs.value.includes(current)) {
    return current
  }
  return codeTabs.value[0] ?? null
})

const activeDocName = computed(() =>
  displayTabId.value ? tabName(displayTabId.value) : t('app.mobile.noOpenTabs'),
)

const activeDocIcon = computed(() =>
  displayTabId.value ? tabIcon(displayTabId.value) : 'file',
)

const activeDocDirty = computed(() =>
  displayTabId.value ? isDirty(displayTabId.value) : false,
)

const docTitleAttr = computed(() => {
  if (codeTabs.value.length > 1) return t('app.mobile.swipeHint')
  if (displayTabId.value) return tabPath(displayTabId.value)
  return t('app.mobile.tabOverview')
})

const docAriaLabel = computed(() => {
  if (!displayTabId.value) return t('app.mobile.noOpenTabs')
  if (codeTabs.value.length > 1) {
    return `${activeDocName.value} · ${t('app.mobile.tabOverviewCount', { n: codeTabs.value.length })}`
  }
  return `${activeDocName.value} · ${t('app.mobile.switchFile')}`
})

const runningValue = computed(() =>
  props.running !== undefined ? Boolean(props.running) : Boolean(unref(runCtx?.running)),
)

const runBlockedValue = computed(() => {
  if (props.runBlocked !== undefined) return props.runBlocked
  return unref(runCtx?.runBlocked) ?? ''
})

const isRunDisabled = computed(() => Boolean(runBlockedValue.value) && !runningValue.value)

const runAriaLabel = computed(() =>
  runningValue.value ? t('tests.mobile.stop') : t('tests.mobile.run'),
)

const runTitle = computed(() => {
  if (isRunDisabled.value && typeof runBlockedValue.value === 'string' && runBlockedValue.value) {
    return runBlockedValue.value
  }
  return runningValue.value ? t('tests.mobile.stop') : t('tests.panel.runAll')
})

const docDragStyle = computed(() =>
  dragOffsetX.value !== 0 ? { transform: `translateX(${dragOffsetX.value}px)` } : undefined,
)

const canCloseOthers = computed(() => codeTabs.value.length > 1)

function tabName(id) {
  return getNodeById(id)?.name ?? t('app.tabs.untitled')
}

function tabPath(id) {
  return getNodeById(id)?.path ?? tabName(id)
}

function tabIcon(id) {
  return fileIconName(getNodeById(id)?.name ?? '')
}

function isDirty(id) {
  return modelManager.isDirty(id)
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  )
}

function updatePopoverPosition() {
  const docRect = docRef.value?.getBoundingClientRect?.()
  const headerRect = headerRef.value?.getBoundingClientRect?.()
  const anchorBottom =
    docRect && docRect.bottom > 0
      ? docRect.bottom
      : headerRect && headerRect.bottom > 0
        ? headerRect.bottom
        : 48
  const box = appViewportBox()
  const top = Math.round(anchorBottom + 8)
  const viewportBottom = box && box.bottom > 0 ? box.bottom : window.innerHeight || 640
  const maxHeight = Math.min(280, Math.max(160, Math.round((viewportBottom - top) * 0.48)))
  popoverPos.value = { top, maxHeight }
}

function closePopover() {
  if (mobileTabPopoverOpen.value) {
    mobileTabPopoverOpen.value = false
  }
}

function onPopoverKeydown(event) {
  if (event.key === 'Escape' && mobileTabPopoverOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    closePopover()
  }
}

let offViewport = null

function bindPopoverListeners() {
  if (offViewport) return
  window.addEventListener('keydown', onPopoverKeydown, true)
  window.addEventListener('resize', updatePopoverPosition)
  offViewport = onViewportChange(updatePopoverPosition)
}

function unbindPopoverListeners() {
  window.removeEventListener('keydown', onPopoverKeydown, true)
  window.removeEventListener('resize', updatePopoverPosition)
  offViewport?.()
  offViewport = null
}

watch(
  mobileTabPopoverOpen,
  (open) => {
    if (open) {
      nextTick(updatePopoverPosition)
      bindPopoverListeners()
    } else {
      unbindPopoverListeners()
    }
  },
  { immediate: true },
)

let swipeStartX = null
let swipeStartY = null
let swipeSource = ''
let swipeLastDx = 0
let swipeLastDy = 0
let swipeMoved = false
let suppressNextClick = false
let suppressTimer = null
let switchAnimTimer = null

function scheduleSuppressReset() {
  if (suppressTimer) clearTimeout(suppressTimer)
  suppressTimer = setTimeout(() => {
    suppressNextClick = false
    suppressTimer = null
  }, 350)
}

function triggerSwitchFeedback(direction) {
  if (prefersReducedMotion()) return
  if (switchAnimTimer) clearTimeout(switchAnimTimer)
  switchAnim.value = ''
  nextTick(() => {
    switchAnim.value = direction
    switchAnimTimer = setTimeout(() => {
      switchAnim.value = ''
      switchAnimTimer = null
    }, 220)
  })
}

function switchAdjacentTab(direction) {
  const tabs = codeTabs.value
  if (tabs.length <= 1) return
  const currentIdx = tabs.indexOf(displayTabId.value)
  const baseIdx = currentIdx >= 0 ? currentIdx : 0
  const delta = direction === 'next' ? 1 : -1
  const nextIdx = (baseIdx + delta + tabs.length) % tabs.length
  const targetId = tabs[nextIdx]
  if (!targetId) return
  focusTab(targetId)
  emit('select-tab', targetId)
  triggerSwitchFeedback(direction)
}

function startSwipe(x, y, source) {
  if (swipeStartX !== null || mobileTabPopoverOpen.value) return
  if (typeof x !== 'number' || Number.isNaN(x) || typeof y !== 'number' || Number.isNaN(y)) return
  swipeStartX = x
  swipeStartY = y
  swipeSource = source
  swipeLastDx = 0
  swipeLastDy = 0
  swipeMoved = false
}

function moveSwipe(x, y, source) {
  if (swipeStartX === null || swipeSource !== source) return
  if (typeof x !== 'number' || Number.isNaN(x) || typeof y !== 'number' || Number.isNaN(y)) return
  const dx = x - swipeStartX
  const dy = y - swipeStartY
  swipeLastDx = dx
  swipeLastDy = dy

  if (codeTabs.value.length <= 1) return

  if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy) * SWIPE_DOMINANCE_RATIO) {
    swipeMoved = true
    isDragging.value = true
    dragOffsetX.value = Math.max(-SWIPE_DRAG_LIMIT, Math.min(SWIPE_DRAG_LIMIT, dx * 0.45))
  } else if (Math.abs(dy) > Math.abs(dx) * SWIPE_DOMINANCE_RATIO && Math.abs(dy) > 12) {
    isDragging.value = false
    dragOffsetX.value = 0
  }
}

function endSwipe(x, y, source, cancelled = false) {
  if (swipeSource !== source) return
  const dx = typeof x === 'number' && !Number.isNaN(x) ? x - swipeStartX : swipeLastDx
  const dy = typeof y === 'number' && !Number.isNaN(y) ? y - swipeStartY : swipeLastDy
  const moved = swipeMoved

  swipeStartX = null
  swipeStartY = null
  swipeSource = ''
  swipeLastDx = 0
  swipeLastDy = 0
  swipeMoved = false
  isDragging.value = false
  dragOffsetX.value = 0

  if (cancelled) {
    if (moved) {
      suppressNextClick = true
      scheduleSuppressReset()
    }
    return
  }

  const canSwitch = codeTabs.value.length > 1
  const passedThreshold =
    Math.abs(dx) > SWIPE_THRESHOLD_X && Math.abs(dx) > Math.abs(dy) * SWIPE_DOMINANCE_RATIO

  if (canSwitch && passedThreshold) {
    suppressNextClick = true
    scheduleSuppressReset()
    // 右滑切到上一个代码文件，左滑切到下一个代码文件
    switchAdjacentTab(dx > 0 ? 'prev' : 'next')
    return
  }

  if (moved && Math.abs(dx) > 12) {
    suppressNextClick = true
    scheduleSuppressReset()
  }
}

function onDocPointerDown(event) {
  if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return
  startSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onDocPointerMove(event) {
  moveSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onDocPointerUp(event) {
  endSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`, false)
}

function onDocPointerCancel(event) {
  endSwipe(null, null, `p:${event.pointerId ?? '0'}`, true)
}

function onDocTouchStart(event) {
  const touch = event.touches?.[0]
  if (!touch) return
  startSwipe(touch.clientX, touch.clientY, 'touch')
}

function onDocTouchMove(event) {
  const touch = event.touches?.[0]
  if (!touch) return
  moveSwipe(touch.clientX, touch.clientY, 'touch')
}

function onDocTouchEnd(event) {
  const touch = event.changedTouches?.[0]
  endSwipe(touch?.clientX, touch?.clientY, 'touch', false)
}

function onDocTouchCancel() {
  endSwipe(null, null, 'touch', true)
}

function onDocClick() {
  if (suppressNextClick) {
    suppressNextClick = false
    if (suppressTimer) {
      clearTimeout(suppressTimer)
      suppressTimer = null
    }
    return
  }
  onToggleOverview()
}

onBeforeUnmount(() => {
  unbindPopoverListeners()
  if (suppressTimer) {
    clearTimeout(suppressTimer)
    suppressTimer = null
  }
  if (switchAnimTimer) {
    clearTimeout(switchAnimTimer)
    switchAnimTimer = null
  }
})

function onBackClick() {
  handleMobileBack()
  emit('back')
}

function onRunClick() {
  if (isRunDisabled.value) return
  runCtx?.triggerRunAll?.()
  emit('run-all')
}

function onToggleOverview() {
  mobileTabPopoverOpen.value = !mobileTabPopoverOpen.value
  emit('open-overview', mobileTabPopoverOpen.value)
}

function onSelectFromOverview(id) {
  focusTab(id)
  emit('select-tab', id)
  closePopover()
}

function onCloseFromOverview(id) {
  closeTabItem(id)
  emit('close-tab', id)
  if (codeTabs.value.length === 0) {
    closePopover()
  }
}

function onCloseOtherTabs() {
  if (!canCloseOthers.value) return
  const keepId =
    activeTabId.value && codeTabs.value.includes(activeTabId.value)
      ? activeTabId.value
      : codeTabs.value[0]
  const others = codeTabs.value.filter((id) => id !== keepId)
  for (const id of others) {
    closeTabItem(id)
    emit('close-tab', id)
  }
  if (keepId && activeTabId.value !== keepId) {
    focusTab(keepId)
    emit('select-tab', keepId)
  }
  closePopover()
}
</script>

<template>
  <header ref="headerRef" class="mobile-tab-bar" :aria-label="t('app.mobile.tabsLabel')">
    <div class="mobile-tab-bar__backdrop" aria-hidden="true">
      <div class="mobile-tab-bar__backdrop-blur"></div>
      <div class="mobile-tab-bar__backdrop-tint"></div>
    </div>

    <div class="mobile-tab-bar__row">
      <button
        type="button"
        class="mobile-tab-bar__pill mobile-tab-bar__back"
        :aria-label="t('app.mobile.backToHub')"
        :title="t('app.mobile.backToHub')"
        @click="onBackClick"
      >
        <AppIcon name="chevron" :size="16" class="mobile-tab-bar__back-icon" />
      </button>

      <button
        ref="docRef"
        type="button"
        class="mobile-tab-bar__pill mobile-tab-bar__doc"
        :class="{ 'is-open': mobileTabPopoverOpen }"
        :aria-expanded="mobileTabPopoverOpen"
        aria-haspopup="dialog"
        :aria-label="docAriaLabel"
        :title="docTitleAttr"
        @pointerdown="onDocPointerDown"
        @pointermove="onDocPointerMove"
        @pointerup="onDocPointerUp"
        @pointercancel="onDocPointerCancel"
        @touchstart.passive="onDocTouchStart"
        @touchmove.passive="onDocTouchMove"
        @touchend="onDocTouchEnd"
        @touchcancel="onDocTouchCancel"
        @click="onDocClick"
      >
        <span
          class="mobile-tab-bar__doc-inner"
          :class="{
            'is-dragging': isDragging,
            'is-switch-next': switchAnim === 'next',
            'is-switch-prev': switchAnim === 'prev',
          }"
          :style="docDragStyle"
        >
          <AppIcon
            :name="activeDocIcon"
            :size="15"
            class="mobile-tab-bar__icon"
            :class="`is-${activeDocIcon}`"
          />
          <span class="mobile-tab-bar__title">{{ activeDocName }}</span>
          <span
            v-if="activeDocDirty"
            class="mobile-tab-bar__dirty"
            :title="t('app.tabs.dirty')"
            aria-hidden="true"
          ></span>
          <span v-if="codeTabs.length > 1" class="mobile-tab-bar__count">{{ codeTabs.length }}</span>
          <AppIcon name="chevron" :size="13" class="mobile-tab-bar__doc-chevron" />
        </span>
      </button>

      <button
        type="button"
        class="mobile-tab-bar__pill mobile-tab-bar__run"
        :class="{ 'is-running': runningValue }"
        :disabled="isRunDisabled"
        :aria-label="runAriaLabel"
        :title="runTitle"
        @click="onRunClick"
      >
        <AppIcon
          :name="runningValue ? 'stop' : 'play-solid'"
          :size="15"
          class="mobile-tab-bar__run-icon"
        />
      </button>
    </div>

    <Teleport to="body">
      <div
        v-if="mobileTabPopoverOpen"
        class="mobile-tab-popover-scrim"
        aria-hidden="true"
        @click="closePopover"
        @wheel.prevent
        @contextmenu.prevent
      ></div>
      <section
        v-if="mobileTabPopoverOpen"
        class="mobile-tab-popover"
        role="dialog"
        aria-modal="true"
        :aria-label="t('app.mobile.tabOverview')"
        :style="{
          top: `${popoverPos.top}px`,
          maxHeight: `${popoverPos.maxHeight}px`,
        }"
        @click.stop
      >
        <div class="mobile-tab-popover__list-wrap">
          <p v-if="codeTabs.length === 0" class="mobile-tab-popover__empty">
            {{ t('app.mobile.noOpenTabs') }}
          </p>

          <ul v-else class="mobile-tab-popover__list" role="list">
            <li
              v-for="id in codeTabs"
              :key="id"
              class="mobile-tab-popover__item"
              :class="{ 'is-active': id === activeTabId }"
            >
              <button
                type="button"
                class="mobile-tab-popover__item-main"
                :aria-current="id === activeTabId ? 'true' : undefined"
                @click="onSelectFromOverview(id)"
              >
                <AppIcon
                  :name="tabIcon(id)"
                  :size="15"
                  class="mobile-tab-popover__file-icon"
                  :class="`is-${tabIcon(id)}`"
                />
                <span class="mobile-tab-popover__item-name">{{ tabName(id) }}</span>
                <span
                  v-if="isDirty(id)"
                  class="mobile-tab-popover__item-dirty"
                  :title="t('app.tabs.dirty')"
                  :aria-label="t('app.tabs.dirty')"
                ></span>
              </button>
              <button
                type="button"
                class="mobile-tab-popover__item-close"
                :aria-label="t('app.mobile.closeTab')"
                :title="t('app.mobile.closeTab')"
                @click.stop="onCloseFromOverview(id)"
              >
                <AppIcon name="close" :size="14" />
              </button>
            </li>
          </ul>
        </div>

        <button
          v-if="canCloseOthers"
          type="button"
          class="mobile-tab-popover__close-others"
          @click="onCloseOtherTabs"
        >
          {{ t('app.mobile.closeOtherTabs') }}
        </button>
      </section>
    </Teleport>
  </header>
</template>

<style scoped>
.mobile-tab-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  width: 100%;
  padding: calc(8px + env(safe-area-inset-top, 0px)) 12px 0;
  box-sizing: border-box;
  background: transparent;
  border-bottom: none;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

.mobile-tab-bar__backdrop {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: calc(68px + env(safe-area-inset-top, 0px));
  z-index: 0;
  pointer-events: none;
}

.mobile-tab-bar__backdrop-blur,
.mobile-tab-bar__backdrop-tint {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.mobile-tab-bar__backdrop-blur {
  backdrop-filter: blur(8px);
  -webkit-mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 42%, rgba(0, 0, 0, 0) 100%);
  mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 42%, rgba(0, 0, 0, 0) 100%);
}

.mobile-tab-bar__backdrop-tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--bg-editor-pane) 92%, transparent) 0%,
    color-mix(in srgb, var(--bg-editor-pane) 62%, transparent) 55%,
    color-mix(in srgb, var(--bg-editor-pane) 0%, transparent) 100%
  );
}

.mobile-tab-bar__row {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  pointer-events: none;
}

.mobile-tab-bar__pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  border: 1px solid var(--border-soft);
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-fab, var(--bg-raised)) 82%, transparent);
  color: var(--text);
  backdrop-filter: blur(12px);
  box-shadow: var(--shadow-float);
  box-sizing: border-box;
  flex: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    border-color 140ms var(--ease-fade),
    color 140ms var(--ease-fade),
    transform 120ms var(--ease-motion),
    opacity 140ms var(--ease-fade);
}

.mobile-tab-bar__back {
  width: 40px;
  padding: 0;
  color: var(--text-dim);
}

.mobile-tab-bar__back-icon {
  transform: rotate(90deg);
}

:where(html.is-hoverable) .mobile-tab-bar__pill.mobile-tab-bar__back:hover {
  background: color-mix(in srgb, var(--bg-control) 86%, transparent);
  color: var(--text);
}

.mobile-tab-bar__pill.mobile-tab-bar__back:active {
  background: color-mix(in srgb, var(--bg-control) 86%, transparent);
  color: var(--text);
  transform: scale(0.94);
}

.mobile-tab-bar__doc {
  flex: 0 1 auto;
  min-width: 96px;
  max-width: calc(100% - 100px);
  padding: 0 14px;
  overflow: hidden;
  touch-action: pan-y;
}

:where(html.is-hoverable) .mobile-tab-bar__pill.mobile-tab-bar__doc:hover,
.mobile-tab-bar__pill.mobile-tab-bar__doc.is-open {
  background: color-mix(in srgb, var(--bg-control) 86%, transparent);
}

.mobile-tab-bar__pill.mobile-tab-bar__doc:active {
  background: color-mix(in srgb, var(--bg-control) 86%, transparent);
  transform: scale(0.985);
}

.mobile-tab-bar__doc-inner {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
  transition: transform 0.18s var(--ease-motion);
}

.mobile-tab-bar__doc-inner.is-dragging {
  transition: none;
}

@media (prefers-reduced-motion: no-preference) {
  .mobile-tab-bar__doc-inner.is-switch-next {
    animation: mobile-tab-switch-next 0.2s var(--ease-motion);
  }

  .mobile-tab-bar__doc-inner.is-switch-prev {
    animation: mobile-tab-switch-prev 0.2s var(--ease-motion);
  }
}

@keyframes mobile-tab-switch-next {
  from {
    opacity: 0.55;
    transform: translateX(12px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes mobile-tab-switch-prev {
  from {
    opacity: 0.55;
    transform: translateX(-12px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

.mobile-tab-bar__icon {
  flex: 0 0 auto;
  color: var(--icon-code, currentColor);
}

.mobile-tab-bar__icon.is-cpp {
  color: var(--icon-cpp);
}

.mobile-tab-bar__icon.is-python {
  color: var(--icon-python);
}

.mobile-tab-bar__icon.is-markdown {
  color: var(--icon-markdown);
}

.mobile-tab-bar__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-body);
  font-weight: 500;
  color: var(--text);
}

.mobile-tab-bar__dirty {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-text);
  flex: 0 0 auto;
}

.mobile-tab-bar__count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 2px;
  border-radius: 0;
  background: transparent;
  color: var(--text-dim);
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-badge);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  flex: 0 0 auto;
}

.mobile-tab-bar__doc-chevron {
  flex: 0 0 auto;
  color: var(--text-dim);
  transition: transform 0.16s var(--ease-motion);
}

.mobile-tab-bar__doc.is-open .mobile-tab-bar__doc-chevron {
  transform: rotate(180deg);
}

.mobile-tab-bar__pill.mobile-tab-bar__run {
  width: 40px;
  padding: 0;
  color: var(--run-fg);
}

:where(html.is-hoverable) .mobile-tab-bar__pill.mobile-tab-bar__run:not(:disabled):not(.is-running):hover {
  background: color-mix(in srgb, var(--bg-control) 86%, transparent);
  color: var(--run-accent);
}

.mobile-tab-bar__pill.mobile-tab-bar__run:not(:disabled):not(.is-running):active {
  background: color-mix(in srgb, var(--bg-control) 86%, transparent);
  color: var(--run-accent);
  transform: scale(0.94);
}

.mobile-tab-bar__pill.mobile-tab-bar__run:focus-visible,
.mobile-tab-bar__pill:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.mobile-tab-bar__pill.mobile-tab-bar__run:focus-visible {
  outline-color: var(--run-accent);
}

.mobile-tab-bar__pill.mobile-tab-bar__run.is-running {
  color: var(--info);
}

:where(html.is-hoverable) .mobile-tab-bar__pill.mobile-tab-bar__run.is-running:not(:disabled):hover,
.mobile-tab-bar__pill.mobile-tab-bar__run.is-running:not(:disabled):active {
  background: color-mix(in srgb, var(--bg-control) 86%, transparent);
  color: var(--info);
}

.mobile-tab-bar__pill.mobile-tab-bar__run.is-running:not(:disabled):active {
  transform: scale(0.94);
}

@media (prefers-reduced-motion: no-preference) {
  .mobile-tab-bar__run.is-running .mobile-tab-bar__run-icon {
    animation: mobile-tab-run-pulse 1.2s ease-in-out infinite;
  }
}

@keyframes mobile-tab-run-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}

.mobile-tab-bar__pill.mobile-tab-bar__run:disabled {
  color: var(--text-faint);
  cursor: default;
}

.mobile-tab-bar__pill.mobile-tab-bar__run:disabled .mobile-tab-bar__run-icon {
  opacity: 0.38;
}

/* ---- 胶囊下方浮空文件总览面板（Teleport 到 body） ---- */
.mobile-tab-popover-scrim {
  position: fixed;
  inset: 0;
  z-index: 124;
  background: var(--drawer-scrim);
  touch-action: none;
  overscroll-behavior: contain;
}

.mobile-tab-popover {
  position: fixed;
  left: 12px;
  right: 12px;
  z-index: 125;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--bg-sidebar-solid, var(--menu-bg));
  box-shadow: var(--menu-shadow);
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
  animation: mobile-tab-popover-in 0.16s var(--ease-motion) forwards;
}

@keyframes mobile-tab-popover-in {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
}

.mobile-tab-popover__list-wrap {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 6px 8px;
  overflow: hidden;
}

.mobile-tab-popover__empty {
  margin: 0;
  padding: 12px 8px;
  text-align: center;
  font-size: var(--font-size-caption);
  color: var(--text-dim);
}

.mobile-tab-popover__list {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mobile-tab-popover__item {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 36px;
  padding: 0 4px 0 8px;
  border-radius: 6px;
  transition: background-color 0.12s ease;
}

.mobile-tab-popover__item.is-active {
  background: var(--accent-face);
}

:where(html.is-hoverable) .mobile-tab-popover__item:not(.is-active):hover {
  background: var(--bg-hover-soft);
}

.mobile-tab-popover__item-main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 36px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-tab-popover__file-icon {
  flex: 0 0 auto;
  color: var(--icon-code, currentColor);
}

.mobile-tab-popover__file-icon.is-cpp {
  color: var(--icon-cpp);
}

.mobile-tab-popover__file-icon.is-python {
  color: var(--icon-python);
}

.mobile-tab-popover__file-icon.is-markdown {
  color: var(--icon-markdown);
}

.mobile-tab-popover__item-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--font-size-body);
  line-height: 1.3;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-tab-popover__item.is-active .mobile-tab-popover__item-name {
  font-weight: 500;
  color: var(--accent-text);
}

.mobile-tab-popover__item-dirty {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-text);
  flex: 0 0 auto;
}

.mobile-tab-popover__item-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  flex: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-tab-popover__item-close:hover,
.mobile-tab-popover__item-close:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-tab-popover__close-others {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 34px;
  padding: 0 12px;
  border: none;
  border-top: 1px solid var(--border-divider);
  background: transparent;
  color: var(--text-dim);
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-caption);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: color 0.12s ease, background-color 0.12s ease;
}

:where(html.is-hoverable) .mobile-tab-popover__close-others:hover,
.mobile-tab-popover__close-others:active {
  background: var(--bg-hover-soft);
  color: var(--text);
}
</style>
