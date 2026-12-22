<script setup>
/**
 * MobileTabBar —— 移动端 Level 2 顶部三段式代码标签栏。
 *
 * 1. 左固定区（40×40）：返回按钮（←），调用 handleMobileBack() 并向上 emit 'back'。
 * 2. 中滚动轨道（flex: 1; min-width: 0）：仅渲染代码文件标签（过滤合成视图），
 *    带左右渐隐遮罩、超长截断、激活签自动居中入框、仅激活签显示关闭按钮、未保存圆点。
 * 3. 右固定区：已打开文件计数 + 展开箭头，点击切换标签总览下拉面板（mobileTabPopoverOpen）。
 *    面板内提供高频编辑快捷设置（自动换行、字号步进）、全部已打开代码文件列表与底部操作行
 *    （「关闭其他」与「新建临时文件」）。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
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
  tabRevealIntent,
  workspace,
} from '../services/vfs/workspaceStore.js'

/**
 * @typedef {Object} MobileTabBarProps
 * @property {string} [paneId=''] 所属编辑窗格 ID（缺省时读取全局焦点窗格投影）
 */
const props = defineProps({
  /** 所属编辑窗格 ID */
  paneId: { type: String, default: '' },
})

const emit = defineEmits([
  /** 点击左侧返回按钮 */
  'back',
  /** 点击右侧标签总览按钮 */
  'open-overview',
  /** 选中代码文件标签 */
  'select-tab',
  /** 关闭代码文件标签 */
  'close-tab',
])

const headerRef = ref(null)
const tabEls = new Map()
const creatingTempFile = ref(false)
const popoverPos = ref({ top: 48, maxHeight: 420 })

const [FONT_MIN, FONT_MAX] = EDITOR_SETTING_RANGES.fontSize ?? [8, 32]

const codeTabs = computed(() => {
  const rawTabs = props.paneId ? (leafById(props.paneId)?.tabs ?? []) : stripOrder.value
  return rawTabs.filter((id) => !isViewId(id))
})

const activeTabId = computed(() => {
  if (!props.paneId) return workspace.activeId
  return leafById(props.paneId)?.active ?? null
})

const wordWrapOn = computed(() => editorSettings.value.wordWrap !== 'off')

const canCloseOthers = computed(() => codeTabs.value.length > 1)

function setTabRef(id, el) {
  if (el) tabEls.set(id, el)
  else tabEls.delete(id)
}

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

function scrollActiveTabIntoView() {
  const id = activeTabId.value
  if (!id) return
  const el = tabEls.get(id)
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ inline: 'center', block: 'nearest' })
  }
}

watch(
  [activeTabId, () => codeTabs.value.length, () => tabRevealIntent.seq],
  () => {
    nextTick(scrollActiveTabIntoView)
  },
  { flush: 'post', immediate: true },
)

function updatePopoverPosition() {
  const rect = headerRef.value?.getBoundingClientRect?.()
  const box = appViewportBox()
  const top = rect && rect.bottom > 0 ? Math.round(rect.bottom + 6) : 48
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

onBeforeUnmount(() => {
  unbindPopoverListeners()
  tabEls.clear()
})

function onBackClick() {
  handleMobileBack()
  emit('back')
}

function onSelectTab(id) {
  focusTab(id)
  emit('select-tab', id)
}

function onCloseTab(id) {
  closeTabItem(id)
  emit('close-tab', id)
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

    <div class="mobile-tab-bar__track" role="tablist" :aria-label="t('app.tabs.listLabel')">
      <div
        v-for="id in codeTabs"
        :key="id"
        :ref="(el) => setTabRef(id, el)"
        class="mobile-tab-bar__tab"
        :class="{ 'is-active': id === activeTabId }"
        :data-tab-id="id"
      >
        <button
          type="button"
          role="tab"
          class="mobile-tab-bar__tab-btn"
          :aria-selected="id === activeTabId"
          :title="tabPath(id)"
          @click="onSelectTab(id)"
        >
          <span
            v-if="isDirty(id)"
            class="mobile-tab-bar__dirty"
            :title="t('app.tabs.dirty')"
            aria-hidden="true"
          ></span>
          <AppIcon
            v-else
            :name="tabIcon(id)"
            :size="13"
            class="mobile-tab-bar__icon"
            :class="`is-${tabIcon(id)}`"
          />
          <span class="mobile-tab-bar__title">{{ tabName(id) }}</span>
        </button>
        <button
          v-if="id === activeTabId"
          type="button"
          class="mobile-tab-bar__close"
          :aria-label="t('app.mobile.closeTab')"
          :title="t('app.mobile.closeTab')"
          @click.stop="onCloseTab(id)"
        >
          <AppIcon name="close" :size="12" />
        </button>
      </div>
    </div>

    <button
      type="button"
      class="mobile-tab-bar__btn mobile-tab-bar__overview"
      :class="{ 'is-open': mobileTabPopoverOpen }"
      :aria-expanded="mobileTabPopoverOpen"
      :aria-label="t('app.mobile.tabOverviewCount', { n: codeTabs.length })"
      :title="t('app.mobile.tabOverview')"
      @click="onToggleOverview"
    >
      <span class="mobile-tab-bar__count">{{ codeTabs.length }}</span>
      <AppIcon name="chevron" :size="13" class="mobile-tab-bar__overview-chevron" />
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
            <AppIcon name="file-plus" :size="14" />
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
  gap: 2px;
  height: 42px;
  padding: 0 4px;
  box-sizing: border-box;
  background: var(--tabs-bar-bg, var(--bg-editor-pane));
  border-bottom: 1px solid var(--border-hairline);
  flex: 0 0 auto;
  user-select: none;
  -webkit-user-select: none;
}

.mobile-tab-bar__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  flex: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.mobile-tab-bar__back {
  width: 40px;
}

.mobile-tab-bar__back-icon {
  transform: rotate(90deg);
}

.mobile-tab-bar__overview {
  min-width: 40px;
  padding: 0 6px;
  gap: 3px;
}

.mobile-tab-bar__overview.is-open {
  background: var(--accent-face);
  color: var(--accent-text);
}

.mobile-tab-bar__count {
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-badge);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.mobile-tab-bar__overview-chevron {
  transition: transform 0.16s var(--ease-motion);
}

.mobile-tab-bar__overview.is-open .mobile-tab-bar__overview-chevron {
  transform: rotate(180deg);
}

:where(html.is-hoverable) .mobile-tab-bar__btn:hover {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-tab-bar__btn:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-tab-bar__track {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1 1 0;
  min-width: 0;
  padding: 0 14px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  mask-image: linear-gradient(
    90deg,
    transparent,
    rgba(0, 0, 0, 1) 14px,
    rgba(0, 0, 0, 1) calc(100% - 14px),
    transparent
  );
  -webkit-mask-image: linear-gradient(
    90deg,
    transparent,
    rgba(0, 0, 0, 1) 14px,
    rgba(0, 0, 0, 1) calc(100% - 14px),
    transparent
  );
}

.mobile-tab-bar__track::-webkit-scrollbar {
  display: none;
}

.mobile-tab-bar__tab {
  display: inline-flex;
  align-items: center;
  max-width: 55vw;
  height: 32px;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  flex: 0 0 auto;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.mobile-tab-bar__tab.is-active {
  background: var(--bg-tab-active);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border-soft);
}

.mobile-tab-bar__tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: inherit;
  font-size: var(--font-size-body);
  flex: 1 1 auto;
  min-width: 0;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-tab-bar__tab.is-active .mobile-tab-bar__tab-btn {
  padding-right: 4px;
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
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-tab-bar__dirty {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-text);
  flex: 0 0 auto;
}

.mobile-tab-bar__close {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 28px;
  margin-right: 2px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  flex: 0 0 auto;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-tab-bar__close::before {
  content: '';
  position: absolute;
  inset: -6px -4px;
}

:where(html.is-hoverable) .mobile-tab-bar__close:hover,
.mobile-tab-bar__close:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

/* ---- 总览下拉浮层（Teleport 到 body） ---- */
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
  right: var(--workspace-pad, 8px);
  z-index: 125;
  width: min(calc(100vw - var(--workspace-pad, 8px) * 2), 360px);
  display: flex;
  flex-direction: column;
  border: none;
  border-radius: var(--island-radius);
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
