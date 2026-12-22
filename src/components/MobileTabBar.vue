<script setup>
/**
 * MobileTabBar —— 移动端 Level 2 顶部三段式代码标签栏（Phase 1 薄壳占位，Phase 2A 细化）。
 *
 * 仅渲染纯代码文件标签（过滤掉设置 / Codeforces 等合成视图），左侧提供返回工作台大厅按钮，
 * 右侧提供已打开标签总览开关。
 */
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { t } from '../i18n/index.js'
import { leafById } from '../services/editorPanes.js'
import { isViewId } from '../services/editorViewIds.js'
import { handleMobileBack, mobileTabPopoverOpen } from '../services/mobileNav.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { closeTabItem, focusTab } from '../services/tabFlow.js'
import { stripOrder } from '../services/tabStrip.js'
import { getNodeById, workspace } from '../services/vfs/workspaceStore.js'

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

const codeTabs = computed(() => {
  const rawTabs = props.paneId ? (leafById(props.paneId)?.tabs ?? []) : stripOrder.value
  return rawTabs.filter((id) => !isViewId(id))
})

const activeTabId = computed(() => {
  if (!props.paneId) return workspace.activeId
  return leafById(props.paneId)?.active ?? null
})

function tabName(id) {
  return getNodeById(id)?.name ?? t('app.tabs.untitled')
}

function isDirty(id) {
  return modelManager.isDirty(id)
}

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
</script>

<template>
  <header class="mobile-tab-bar" :aria-label="t('app.mobile.tabsLabel')">
    <button
      type="button"
      class="mobile-tab-bar__btn mobile-tab-bar__back"
      :aria-label="t('app.mobile.backToHub')"
      :title="t('app.mobile.backToHub')"
      @click="onBackClick"
    >
      <AppIcon name="arrow-left" :size="16" />
    </button>

    <div class="mobile-tab-bar__track" role="tablist" :aria-label="t('app.tabs.listLabel')">
      <div
        v-for="id in codeTabs"
        :key="id"
        class="mobile-tab-bar__tab"
        :class="{ 'is-active': id === activeTabId }"
      >
        <button
          type="button"
          role="tab"
          class="mobile-tab-bar__tab-btn"
          :aria-selected="id === activeTabId"
          @click="onSelectTab(id)"
        >
          <span v-if="isDirty(id)" class="mobile-tab-bar__dirty" aria-hidden="true"></span>
          <span class="mobile-tab-bar__title">{{ tabName(id) }}</span>
        </button>
        <button
          v-if="id === activeTabId"
          type="button"
          class="mobile-tab-bar__close"
          :aria-label="t('app.mobile.closeTab')"
          @click.stop="onCloseTab(id)"
        >
          <AppIcon name="close" :size="12" />
        </button>
      </div>
    </div>

    <button
      type="button"
      class="mobile-tab-bar__btn mobile-tab-bar__overview"
      :aria-expanded="mobileTabPopoverOpen"
      :aria-label="t('app.mobile.tabOverview')"
      :title="t('app.mobile.tabOverview')"
      @click="onToggleOverview"
    >
      <AppIcon name="chevron" :size="15" />
    </button>
  </header>
</template>

<style scoped>
.mobile-tab-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 42px;
  padding: 0 4px;
  box-sizing: border-box;
  background: var(--tabs-bar-bg);
  border-bottom: 1px solid var(--border-hairline);
  flex: 0 0 auto;
}

.mobile-tab-bar__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  flex: 0 0 auto;
  cursor: pointer;
}

:where(html.is-hoverable) .mobile-tab-bar__btn:hover {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-tab-bar__track {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1 1 0;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.mobile-tab-bar__track::-webkit-scrollbar {
  display: none;
}

.mobile-tab-bar__tab {
  display: inline-flex;
  align-items: center;
  max-width: 55vw;
  height: 32px;
  border-radius: var(--menu-item-radius);
  color: var(--text-dim);
  flex: 0 0 auto;
}

.mobile-tab-bar__tab.is-active {
  background: var(--bg-tab-active);
  color: var(--text);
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
  min-width: 0;
  cursor: pointer;
}

.mobile-tab-bar__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-tab-bar__dirty {
  width: 6px;
  height: 6px;
  border-radius: 4px;
  background: var(--accent-text);
  flex: 0 0 auto;
}

.mobile-tab-bar__close {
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
  cursor: pointer;
}
</style>
