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
import { t } from '../i18n/index.js'
import { leafById } from '../services/editorPanes.js'
import { isViewId } from '../services/editorViewIds.js'
import { fileIconName } from '../services/fileIcons.js'
import { handleMobileBack, mobileTabPopoverOpen } from '../services/mobileNav.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { layoutMode } from '../services/shellSettings.js'
import { closeTabItem, focusTab } from '../services/tabFlow.js'
import { stripOrder } from '../services/tabStrip.js'
import { getNodeById, workspace } from '../services/vfs/workspaceStore.js'

const SWIPE_THRESHOLD_X = 40
const SWIPE_DOMINANCE_RATIO = 1.4
const SWIPE_DRAG_LIMIT = 18

const SHEET_DRAG_SLOP = 6
const SHEET_CLOSE_DISTANCE = 80
const SHEET_FLICK_MIN_DY = 28
const SHEET_FLICK_VELOCITY = 0.45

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
const backdropRef = ref(null)
const docRef = ref(null)

defineExpose({
  backdropEl: backdropRef,
})

const dragOffsetX = ref(0)
const isDragging = ref(false)
const switchAnim = ref('')

const isSheetDragging = ref(false)
const sheetDragY = ref(0)

const isSheetOpen = computed(() => layoutMode.value === 'mobile' && mobileTabPopoverOpen.value)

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

const sheetStyle = computed(() =>
  sheetDragY.value > 0 ? { '--sheet-drag-y': `${Math.round(sheetDragY.value)}px` } : undefined,
)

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

function closePopover() {
  if (mobileTabPopoverOpen.value) {
    mobileTabPopoverOpen.value = false
  }
}

function onPopoverKeydown(event) {
  if (event.key === 'Escape' && isSheetOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    closePopover()
  }
}

let keydownBound = false

function bindPopoverListeners() {
  if (keydownBound) return
  window.addEventListener('keydown', onPopoverKeydown, true)
  keydownBound = true
}

function unbindPopoverListeners() {
  if (!keydownBound) return
  window.removeEventListener('keydown', onPopoverKeydown, true)
  keydownBound = false
}

watch(
  isSheetOpen,
  (open) => {
    if (open) {
      isSheetDragging.value = false
      sheetDragY.value = 0
      bindPopoverListeners()
    } else {
      isSheetDragging.value = false
      unbindPopoverListeners()
    }
  },
  { immediate: true },
)

let sheetPointerId = null
let sheetTouchOnly = false
let sheetDragStartY = 0
let sheetDragStartTime = 0
let sheetDidDrag = false

function beginSheetDrag(clientY, pointerId, touchOnly) {
  if (!isSheetOpen.value) return
  if (typeof clientY !== 'number' || Number.isNaN(clientY)) return
  sheetPointerId = pointerId
  sheetTouchOnly = touchOnly
  sheetDragStartY = clientY
  sheetDragStartTime = performance.now()
  sheetDidDrag = false
  isSheetDragging.value = true
}

function moveSheetDrag(clientY) {
  if (!isSheetDragging.value) return
  if (typeof clientY !== 'number' || Number.isNaN(clientY)) return
  const dy = clientY - sheetDragStartY
  if (Math.abs(dy) >= SHEET_DRAG_SLOP) {
    sheetDidDrag = true
  }
  sheetDragY.value = Math.max(0, dy)
}

function finishSheetDrag(cancelled = false) {
  if (!isSheetDragging.value) return
  const dy = sheetDragY.value
  const elapsed = Math.max(16, performance.now() - sheetDragStartTime)
  const velocity = dy / elapsed
  const wasDragged = sheetDidDrag

  isSheetDragging.value = false
  sheetPointerId = null
  sheetTouchOnly = false
  sheetDidDrag = false

  if (cancelled || !wasDragged) {
    sheetDragY.value = 0
    return
  }

  const shouldClose =
    dy >= SHEET_CLOSE_DISTANCE || (dy >= SHEET_FLICK_MIN_DY && velocity >= SHEET_FLICK_VELOCITY)
  if (shouldClose) {
    closePopover()
  } else {
    sheetDragY.value = 0
  }
}

function onSheetPointerDown(event) {
  if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return
  if (event.target?.closest?.('.mobile-tab-popover__close')) return
  if (isSheetDragging.value) return
  try {
    event.currentTarget?.setPointerCapture?.(event.pointerId)
  } catch {
    // 兼容不支持 pointer capture 的环境
  }
  beginSheetDrag(event.clientY, event.pointerId ?? 'mouse', false)
}

function onSheetPointerMove(event) {
  if (!isSheetDragging.value || sheetTouchOnly) return
  if (sheetPointerId !== null && event.pointerId !== undefined && event.pointerId !== sheetPointerId) {
    return
  }
  moveSheetDrag(event.clientY)
}

function onSheetPointerUp(event) {
  if (!isSheetDragging.value || sheetTouchOnly) return
  if (sheetPointerId !== null && event.pointerId !== undefined && event.pointerId !== sheetPointerId) {
    return
  }
  finishSheetDrag(false)
}

function onSheetPointerCancel(event) {
  if (!isSheetDragging.value || sheetTouchOnly) return
  if (sheetPointerId !== null && event.pointerId !== undefined && event.pointerId !== sheetPointerId) {
    return
  }
  finishSheetDrag(true)
}

function onSheetTouchStart(event) {
  if (event.target?.closest?.('.mobile-tab-popover__close')) return
  if (isSheetDragging.value) return
  const y = event.touches?.[0]?.clientY
  beginSheetDrag(y, null, true)
}

function onSheetTouchMove(event) {
  if (!isSheetDragging.value || !sheetTouchOnly) return
  const y = event.touches?.[0]?.clientY
  moveSheetDrag(y)
}

function onSheetTouchEnd() {
  if (!isSheetDragging.value || !sheetTouchOnly) return
  finishSheetDrag(false)
}

function onSheetTouchCancel() {
  if (!isSheetDragging.value || !sheetTouchOnly) return
  finishSheetDrag(true)
}

function onSheetAfterLeave() {
  sheetDragY.value = 0
}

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
</script>

<template>
  <header ref="headerRef" class="mobile-tab-bar" :aria-label="t('app.mobile.tabsLabel')">
    <div ref="backdropRef" class="mobile-tab-bar__backdrop" aria-hidden="true">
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
        <AppIcon name="menu" :size="19" :stroke-width="2.2" class="mobile-tab-bar__back-icon" />
      </button>

      <button
        ref="docRef"
        type="button"
        class="mobile-tab-bar__pill mobile-tab-bar__doc"
        :class="{ 'is-open': isSheetOpen }"
        :aria-expanded="isSheetOpen"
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
          <AppIcon name="chevron" :size="15" :stroke-width="2.25" class="mobile-tab-bar__doc-chevron" />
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
          :size="16"
          class="mobile-tab-bar__run-icon"
        />
      </button>
    </div>

    <Teleport to="body">
      <Transition name="mobile-tab-scrim">
        <div
          v-if="isSheetOpen"
          class="mobile-tab-popover-scrim"
          aria-hidden="true"
          @click="closePopover"
          @wheel.prevent
          @contextmenu.prevent
        ></div>
      </Transition>

      <Transition name="mobile-tab-sheet" @after-leave="onSheetAfterLeave">
        <section
          v-if="isSheetOpen"
          class="mobile-tab-popover"
          :class="{ 'is-dragging': isSheetDragging }"
          :style="sheetStyle"
          role="dialog"
          aria-modal="true"
          :aria-label="t('app.mobile.openTabsTitle')"
          @click.stop
        >
          <div
            class="mobile-tab-popover__top"
            @pointerdown="onSheetPointerDown"
            @pointermove="onSheetPointerMove"
            @pointerup="onSheetPointerUp"
            @pointercancel="onSheetPointerCancel"
            @touchstart.passive="onSheetTouchStart"
            @touchmove.passive="onSheetTouchMove"
            @touchend="onSheetTouchEnd"
            @touchcancel="onSheetTouchCancel"
          >
            <div class="mobile-tab-popover__handle-wrap" aria-hidden="true">
              <span class="mobile-tab-popover__handle"></span>
            </div>

            <div class="mobile-tab-popover__header">
              <span class="mobile-tab-popover__spacer" aria-hidden="true"></span>
              <h2 class="mobile-tab-popover__title">{{ t('app.mobile.openTabsTitle') }}</h2>
              <button
                type="button"
                class="mobile-tab-popover__close"
                :aria-label="t('app.mobile.close')"
                :title="t('app.mobile.close')"
                @click="closePopover"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M6.5 6.5L17.5 17.5"
                    stroke="currentColor"
                    stroke-width="2.1"
                    stroke-linecap="round"
                  />
                  <path
                    d="M17.5 6.5L6.5 17.5"
                    stroke="currentColor"
                    stroke-width="2.1"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            </div>
          </div>

          <div class="mobile-tab-popover__body">
            <div class="mobile-tab-popover__card">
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
                      :size="17"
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
                    <AppIcon name="close" :size="15" />
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </section>
      </Transition>
    </Teleport>
  </header>
</template>

<style scoped>
.mobile-tab-bar {
  --tab-pill-bg: color-mix(
    in srgb,
    color-mix(in srgb, var(--bg-panel-head) 78%, var(--bg-raised)) 80%,
    transparent
  );
  --tab-pill-bg-active: color-mix(
    in srgb,
    color-mix(in srgb, var(--bg-panel-head) 45%, var(--bg-raised)) 88%,
    transparent
  );
  --tab-pill-shadow: none;
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  width: 100%;
  padding:
    calc(8px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)))
    max(12px, env(safe-area-inset-right, 0px))
    0
    max(12px, env(safe-area-inset-left, 0px));
  box-sizing: border-box;
  background: transparent;
  border-bottom: none;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

:root[data-scheme='light'] .mobile-tab-bar {
  --tab-pill-bg: color-mix(
    in srgb,
    color-mix(in srgb, var(--bg-control) 68%, var(--bg-control-hover)) 90%,
    transparent
  );
  --tab-pill-bg-active: color-mix(in srgb, var(--bg-control-hover) 94%, transparent);
  --tab-pill-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
}

.mobile-tab-bar__backdrop {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  /* 8px 顶距 + 40px 胶囊 + 12px 短促羽化尾端（共 60px），避免拖尾盖到首行代码 */
  height: calc(60px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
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
  backdrop-filter: blur(12px);
  -webkit-mask-image: linear-gradient(
    to bottom,
    rgba(0, 0, 0, 1) 0%,
    rgba(0, 0, 0, 1) calc(100% - 18px),
    rgba(0, 0, 0, 0.32) calc(100% - 8px),
    rgba(0, 0, 0, 0) 100%
  );
  mask-image: linear-gradient(
    to bottom,
    rgba(0, 0, 0, 1) 0%,
    rgba(0, 0, 0, 1) calc(100% - 18px),
    rgba(0, 0, 0, 0.32) calc(100% - 8px),
    rgba(0, 0, 0, 0) 100%
  );
}

.mobile-tab-bar__backdrop-tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--bg-editor-pane) 68%, transparent) 0%,
    color-mix(in srgb, var(--bg-editor-pane) 50%, transparent) calc(100% - 16px),
    color-mix(in srgb, var(--bg-editor-pane) 16%, transparent) calc(100% - 7px),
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
  border: none;
  border-radius: 999px;
  background: var(--tab-pill-bg);
  color: var(--text);
  backdrop-filter: blur(12px);
  box-shadow: var(--tab-pill-shadow);
  box-sizing: border-box;
  flex: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    color 140ms var(--ease-fade),
    transform 120ms var(--ease-motion),
    opacity 140ms var(--ease-fade);
}

.mobile-tab-bar__back {
  width: 40px;
  padding: 0;
  color: var(--text-dim);
}

:where(html.is-hoverable) .mobile-tab-bar__pill.mobile-tab-bar__back:hover {
  background: var(--tab-pill-bg-active);
  color: var(--text);
}

.mobile-tab-bar__pill.mobile-tab-bar__back:active {
  background: var(--tab-pill-bg-active);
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
  background: var(--tab-pill-bg-active);
}

.mobile-tab-bar__pill.mobile-tab-bar__doc:active {
  background: var(--tab-pill-bg-active);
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
  background: var(--tab-pill-bg-active);
  color: var(--run-accent);
}

.mobile-tab-bar__pill.mobile-tab-bar__run:not(:disabled):not(.is-running):active {
  background: var(--tab-pill-bg-active);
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
  background: var(--tab-pill-bg-active);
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

/* ---- 贴底文件切换抽屉（Antigravity Bottom Sheet，Teleport 到 body） ---- */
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
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 125;
  display: flex;
  flex-direction: column;
  max-height: 70dvh;
  padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  border-top: 1px solid var(--border-soft);
  border-right: none;
  border-bottom: none;
  border-left: none;
  border-radius: 20px 20px 0 0;
  background: var(--bg-ground);
  box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.22);
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
  transform: translateY(var(--sheet-drag-y, 0px));
  transition: transform 220ms var(--ease-motion);
}

.mobile-tab-popover.is-dragging {
  transition: none;
}

.mobile-tab-scrim-enter-active {
  transition: opacity 260ms var(--ease-fade);
}

.mobile-tab-scrim-leave-active {
  transition: opacity 220ms var(--ease-fade);
}

.mobile-tab-scrim-enter-from,
.mobile-tab-scrim-leave-to {
  opacity: 0;
}

.mobile-tab-sheet-enter-active {
  transition: transform 280ms var(--ease-motion);
  will-change: transform;
}

.mobile-tab-sheet-leave-active {
  transition: transform 220ms var(--ease-motion);
  will-change: transform;
}

.mobile-tab-sheet-enter-from,
.mobile-tab-sheet-leave-to {
  transform: translateY(100%);
}

.mobile-tab-popover__top {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  touch-action: none;
}

.mobile-tab-popover__handle-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px 0 4px;
}

.mobile-tab-popover__handle {
  width: 36px;
  height: 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text-dim) 34%, transparent);
  transition:
    background-color 140ms var(--ease-fade),
    width 140ms var(--ease-motion);
}

.mobile-tab-popover.is-dragging .mobile-tab-popover__handle {
  width: 44px;
  background: color-mix(in srgb, var(--text-dim) 56%, transparent);
}

.mobile-tab-popover__header {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) 36px;
  align-items: center;
  gap: 8px;
  padding: 4px 16px 12px;
}

.mobile-tab-popover__spacer {
  width: 36px;
  height: 36px;
}

.mobile-tab-popover__title {
  margin: 0;
  font-family: var(--font-sans, system-ui);
  font-size: 16.5px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--text);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-tab-popover__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  line-height: 0;
  border: none;
  border-radius: 999px;
  box-shadow: none;
  background: var(--bg-control);
  color: var(--text);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    transform 120ms var(--ease-motion);
}

html[data-scheme='light'] .mobile-tab-popover__close {
  border: none;
  box-shadow: none;
  background: color-mix(in srgb, var(--text) 8%, transparent);
}

:where(html.is-hoverable) .mobile-tab-popover__close:hover,
.mobile-tab-popover__close:active {
  border: none;
  box-shadow: none;
  background: var(--bg-control-hover);
  color: var(--text);
}

html[data-scheme='light']:where(html.is-hoverable) .mobile-tab-popover__close:hover,
html[data-scheme='light'] .mobile-tab-popover__close:active {
  border: none;
  box-shadow: none;
  background: color-mix(in srgb, var(--text) 14%, transparent);
}

.mobile-tab-popover__close:active {
  transform: scale(0.94);
}

.mobile-tab-popover__body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0 14px;
}

.mobile-tab-popover__card {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-radius: 18px;
  border: none;
  background: var(--bg-editor-pane);
  overflow: hidden;
}

.mobile-tab-popover__empty {
  margin: 0;
  padding: 20px 16px;
  text-align: center;
  font-size: var(--font-size-body);
  color: var(--text-dim);
}

.mobile-tab-popover__list {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  display: flex;
  flex-direction: column;
}

.mobile-tab-popover__list::-webkit-scrollbar {
  display: none;
}

.mobile-tab-popover__item {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 50px;
  border-radius: 0;
  transition: background-color 120ms var(--ease-fade);
}

.mobile-tab-popover__item + .mobile-tab-popover__item {
  border-top: 1px solid var(--border-hairline);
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
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 50px;
  padding: 0 6px 0 16px;
  border: none;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-tab-popover__item-main:active {
  background: var(--bg-hover-soft);
}

.mobile-tab-popover__item.is-active .mobile-tab-popover__item-main:active {
  background: transparent;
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
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-body);
  font-weight: 500;
  line-height: 1.3;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-tab-popover__item.is-active .mobile-tab-popover__item-name {
  font-weight: 600;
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
  width: 38px;
  height: 38px;
  margin-right: 8px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  flex: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 120ms var(--ease-fade), color 120ms var(--ease-fade);
}

:where(html.is-hoverable) .mobile-tab-popover__item-close:hover,
.mobile-tab-popover__item-close:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

@media (prefers-reduced-motion: reduce) {
  .mobile-tab-popover,
  .mobile-tab-popover__handle,
  .mobile-tab-popover__close,
  .mobile-tab-scrim-enter-active,
  .mobile-tab-scrim-leave-active,
  .mobile-tab-sheet-enter-active,
  .mobile-tab-sheet-leave-active {
    transition: none;
  }

  .mobile-tab-popover__close:active {
    transform: none;
  }

  .mobile-tab-sheet-enter-from,
  .mobile-tab-sheet-leave-to {
    transform: none;
  }
}
</style>
