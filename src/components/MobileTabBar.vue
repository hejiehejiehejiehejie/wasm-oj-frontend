<script setup>
/**
 * MobileTabBar —— 移动端 Level 2 极简单文件名文档顶栏（48px 全宽单行）。
 *
 * 1. 左固定区（44×44）：返回按钮（←），调用 handleMobileBack() 并向上 emit 'back'。
 * 2. 中单文件名文档标题区（flex: 1; min-width: 0）：
 *    展示当前活跃代码文件图标 + 单行省略文件名 + 未保存圆点 + 已打开文件数轻提示（>1）+ 下拉箭头，
 *    支持点击展开/收起全宽贴顶下拉面板（mobileTabPopoverOpen），
 *    并支持左右手势滑动（|dx| > 40 && |dx| > |dy| * 1.4）快速切换上/下一个已打开代码文件。
 * 3. 右固定区（48×40）：高辨识度运行/停止按钮（▶ / ■），读取 props 或 inject('mobileRunContext')，
 *    点击触发 runCtx?.triggerRunAll?.() 并向上 emit 'run-all'。
 */
import { computed, inject, nextTick, onBeforeUnmount, ref, unref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { appViewportBox, onViewportChange } from '../composables/useMobileKeyboard.js'
import { t } from '../i18n/index.js'
import { leafById } from '../services/editorPanes.js'
import { EDITOR_SETTING_RANGES } from '../services/editorOptions.js'
import { editorSettings, setEditorSetting } from '../services/editorSettings.js'
import { isViewId } from '../services/editorViewIds.js'
import { templateForPath } from '../services/fileTemplates.js'
import { fileIconName } from '../services/fileIcons.js'
import { handleMobileBack, mobileTabPopoverOpen } from '../services/mobileNav.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { closeTabItem, focusTab } from '../services/tabFlow.js'
import { stripOrder } from '../services/tabStrip.js'
import { defaultCode } from '../services/templates.js'
import { join } from '../services/vfs/paths.js'
import { uniqueNameIn } from '../services/vfs/treeOps.js'
import { getVFS } from '../services/vfs/vfsFactory.js'
import {
  activeLanguage,
  createFile,
  getNodeById,
  workspace,
} from '../services/vfs/workspaceStore.js'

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
const creatingTempFile = ref(false)
const popoverPos = ref({ top: 48, maxHeight: 420 })

const dragOffsetX = ref(0)
const isDragging = ref(false)
const switchAnim = ref('')

const [FONT_MIN, FONT_MAX] = EDITOR_SETTING_RANGES.fontSize ?? [8, 32]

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

const wordWrapOn = computed(() => editorSettings.value.wordWrap !== 'off')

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
  const rect = headerRef.value?.getBoundingClientRect?.()
  const box = appViewportBox()
  const top = rect && rect.bottom > 0 ? Math.round(rect.bottom) : 48
  const viewportBottom = box && box.bottom > 0 ? box.bottom : window.innerHeight || 640
  const maxHeight = Math.max(200, Math.round(viewportBottom - top - 12))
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

function toggleWordWrap() {
  setEditorSetting('wordWrap', wordWrapOn.value ? 'off' : 'on')
}

function canStepFontSize(delta) {
  const next = editorSettings.value.fontSize + delta
  return next >= FONT_MIN && next <= FONT_MAX
}

function stepFontSize(delta) {
  const next = editorSettings.value.fontSize + delta
  if (next < FONT_MIN || next > FONT_MAX) return
  setEditorSetting('fontSize', next)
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

async function onCreateTempFile() {
  if (creatingTempFile.value) return
  creatingTempFile.value = true
  try {
    const vfs = getVFS()
    const lang = activeLanguage.value === 'python' ? 'python' : 'cpp'
    const baseName = lang === 'python' ? 'scratch.py' : 'scratch.cpp'
    const fileName = await uniqueNameIn(vfs, '/', baseName, 'file')
    const fullPath = join('/', fileName)
    const template = templateForPath(fullPath)
    const content = template !== '' ? template : defaultCode(lang)
    const node = await createFile(fullPath, content, { open: true })
    if (node) {
      emit('select-tab', node.id)
    }
    closePopover()
  } catch {
    /* VFS 未就绪或只读时不阻塞顶栏交互 */
  } finally {
    creatingTempFile.value = false
  }
}
</script>

<template>
  <header ref="headerRef" class="mobile-tab-bar" :aria-label="t('app.mobile.tabsLabel')">
    <button
      type="button"
      class="mobile-tab-bar__btn mobile-tab-bar__back"
      :aria-label="t('app.mobile.backToHub')"
      :title="t('app.mobile.backToHub')"
      @click="onBackClick"
    >
      <AppIcon name="chevron" :size="16" class="mobile-tab-bar__back-icon" />
    </button>

    <button
      type="button"
      class="mobile-tab-bar__doc"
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
      class="mobile-tab-bar__btn mobile-tab-bar__run"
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
        <div class="mobile-tab-popover__quick">
          <div class="mobile-tab-popover__section-head">
            <AppIcon name="sliders" :size="13" class="mobile-tab-popover__section-icon" />
            <span class="mobile-tab-popover__section-title">{{ t('app.mobile.quickSettings') }}</span>
          </div>
          <div class="mobile-tab-popover__quick-grid">
            <button
              type="button"
              class="mobile-tab-popover__quick-card mobile-tab-popover__quick-switch"
              role="switch"
              :aria-checked="wordWrapOn"
              :aria-label="t('app.mobile.wordWrap')"
              @click="toggleWordWrap"
            >
              <span class="mobile-tab-popover__quick-label">{{ t('app.mobile.wordWrap') }}</span>
              <span class="mobile-tab-popover__switch" :class="{ 'is-on': wordWrapOn }" aria-hidden="true">
                <span class="mobile-tab-popover__switch-thumb"></span>
              </span>
            </button>

            <div class="mobile-tab-popover__quick-card mobile-tab-popover__quick-stepper">
              <span class="mobile-tab-popover__quick-label">{{ t('app.mobile.fontSize') }}</span>
              <div class="mobile-tab-popover__stepper">
                <button
                  type="button"
                  class="mobile-tab-popover__step"
                  :aria-label="t('app.mobile.fontSizeDecrease')"
                  :title="t('app.mobile.fontSizeDecrease')"
                  :disabled="!canStepFontSize(-1)"
                  @click="stepFontSize(-1)"
                >
                  <AppIcon name="hr" :size="12" />
                </button>
                <span class="mobile-tab-popover__font-value">{{ editorSettings.fontSize }}</span>
                <button
                  type="button"
                  class="mobile-tab-popover__step"
                  :aria-label="t('app.mobile.fontSizeIncrease')"
                  :title="t('app.mobile.fontSizeIncrease')"
                  :disabled="!canStepFontSize(1)"
                  @click="stepFontSize(1)"
                >
                  <AppIcon name="plus" :size="12" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="mobile-tab-popover__list-wrap">
          <div class="mobile-tab-popover__list-head">
            <span class="mobile-tab-popover__section-title">{{ t('app.mobile.openTabsTitle') }}</span>
            <span class="mobile-tab-popover__list-count">{{ codeTabs.length }}</span>
          </div>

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

        <footer class="mobile-tab-popover__footer">
          <button
            type="button"
            class="mobile-tab-popover__action"
            :disabled="!canCloseOthers"
            @click="onCloseOtherTabs"
          >
            <AppIcon name="close" :size="14" />
            <span>{{ t('app.mobile.closeOtherTabs') }}</span>
          </button>
          <button
            type="button"
            class="mobile-tab-popover__action mobile-tab-popover__action--primary"
            :disabled="creatingTempFile"
            @click="onCreateTempFile"
          >
            <AppIcon name="plus" :size="14" />
            <span>{{ t('app.mobile.newTempFile') }}</span>
          </button>
        </footer>
      </section>
    </Teleport>
  </header>
</template>

<style scoped>
.mobile-tab-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 48px;
  padding: 0 4px;
  box-sizing: border-box;
  background: var(--tabs-bar-bg, var(--bg-editor-pane));
  border-bottom: 1px solid var(--border-hairline);
  border-radius: 0;
  flex: 0 0 auto;
  user-select: none;
  -webkit-user-select: none;
}

.mobile-tab-bar__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  flex: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}

.mobile-tab-bar__back {
  width: 44px;
  height: 44px;
}

.mobile-tab-bar__back-icon {
  transform: rotate(90deg);
}

:where(html.is-hoverable) .mobile-tab-bar__back:hover {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-tab-bar__back:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-tab-bar__doc {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 0;
  min-width: 0;
  height: 40px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  overflow: hidden;
  cursor: pointer;
  touch-action: pan-y;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease;
}

:where(html.is-hoverable) .mobile-tab-bar__doc:hover {
  background: var(--icon-hover-bg);
}

.mobile-tab-bar__doc:active,
.mobile-tab-bar__doc.is-open {
  background: var(--icon-hover-bg);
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
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--bg-control);
  color: var(--text-dim);
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-badge);
  font-weight: 600;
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

.mobile-tab-bar__run {
  width: 48px;
  height: 40px;
  border-radius: 6px;
  background: var(--run-bg);
  color: var(--run-fg);
}

:where(html.is-hoverable) .mobile-tab-bar__run:not(:disabled):not(.is-running):hover {
  background: var(--run-bg-hover);
  color: var(--run-fg);
}

.mobile-tab-bar__run:not(:disabled):not(.is-running):active {
  background: var(--run-bg-active);
  color: var(--run-fg);
}

.mobile-tab-bar__run:focus-visible {
  outline: 2px solid var(--run-accent);
  outline-offset: -2px;
}

.mobile-tab-bar__run.is-running {
  background: var(--info-face);
  color: var(--info);
}

:where(html.is-hoverable) .mobile-tab-bar__run.is-running:not(:disabled):hover,
.mobile-tab-bar__run.is-running:not(:disabled):active {
  background: color-mix(in srgb, var(--info) 22%, transparent);
  color: var(--info);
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

.mobile-tab-bar__run:disabled {
  opacity: 0.35;
  background: transparent;
  color: var(--text-faint);
  cursor: default;
}

/* ---- 全宽贴顶下拉面板（Teleport 到 body） ---- */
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
  z-index: 125;
  width: 100%;
  display: flex;
  flex-direction: column;
  border: none;
  border-bottom: 1px solid var(--border-soft);
  border-radius: 0 0 10px 10px;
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

.mobile-tab-popover__quick {
  flex: 0 0 auto;
  padding: 12px 12px 10px;
  border-bottom: 1px solid var(--border-divider);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mobile-tab-popover__section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-dim);
}

.mobile-tab-popover__section-icon {
  flex: 0 0 auto;
}

.mobile-tab-popover__section-title {
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-caption);
  font-weight: 500;
  line-height: 1.2;
  color: var(--text-dim);
}

.mobile-tab-popover__quick-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.mobile-tab-popover__quick-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: var(--settings-surface);
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  box-sizing: border-box;
}

.mobile-tab-popover__quick-switch {
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-tab-popover__quick-stepper {
  padding-right: 4px;
}

.mobile-tab-popover__quick-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-caption);
  font-weight: 500;
  color: var(--text);
}

.mobile-tab-popover__switch {
  position: relative;
  display: inline-block;
  width: 32px;
  height: 18px;
  flex: 0 0 auto;
  border-radius: 10px;
  background: var(--text-faint);
  transition: background-color 0.16s ease;
}

.mobile-tab-popover__switch.is-on {
  background: var(--accent);
}

.mobile-tab-popover__switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--text-on-accent);
  transition: transform 0.16s ease;
}

.mobile-tab-popover__switch.is-on .mobile-tab-popover__switch-thumb {
  transform: translateX(14px);
}

.mobile-tab-popover__stepper {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.mobile-tab-popover__step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-tab-popover__step:hover:not(:disabled),
.mobile-tab-popover__step:active:not(:disabled) {
  background: var(--bg-control-hover);
  color: var(--text);
}

.mobile-tab-popover__step:disabled {
  opacity: 0.35;
  cursor: default;
}

.mobile-tab-popover__font-value {
  min-width: 26px;
  text-align: center;
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-caption);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}

.mobile-tab-popover__list-wrap {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 10px 8px 8px;
  overflow: hidden;
}

.mobile-tab-popover__list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px 6px;
}

.mobile-tab-popover__list-count {
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-badge);
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
}

.mobile-tab-popover__empty {
  margin: 0;
  padding: 16px 8px;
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
  min-height: 40px;
  padding: 2px 4px 2px 8px;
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
  padding: 4px 0;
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
  line-height: 1.35;
  color: var(--text);
  white-space: normal;
  word-break: break-word;
}

.mobile-tab-popover__item.is-active .mobile-tab-popover__item-name {
  font-weight: 500;
  color: var(--accent-text);
}

.mobile-tab-popover__item-dirty {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent-text);
  flex: 0 0 auto;
}

.mobile-tab-popover__item-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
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

.mobile-tab-popover__footer {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border-divider);
}

.mobile-tab-popover__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: var(--bg-control);
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-caption);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, opacity 0.12s ease;
}

:where(html.is-hoverable) .mobile-tab-popover__action:hover:not(:disabled),
.mobile-tab-popover__action:active:not(:disabled) {
  background: var(--bg-control-hover);
}

.mobile-tab-popover__action:disabled {
  opacity: 0.4;
  cursor: default;
}

.mobile-tab-popover__action--primary {
  background: var(--accent-face);
  color: var(--accent-text);
}

:where(html.is-hoverable) .mobile-tab-popover__action--primary:hover:not(:disabled),
.mobile-tab-popover__action--primary:active:not(:disabled) {
  background: var(--accent-face-hover);
}
</style>
