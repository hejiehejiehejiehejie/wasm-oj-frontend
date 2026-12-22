<script setup>
/**
 * MobileHub —— 移动端 Level 1 工作台大厅（Phase 1 薄壳占位，Phase 2C 细化）。
 *
 * 合并原「文件」与「更多」入口：顶部提供工作区标题、全局设置/更多入口与返回编码按钮，
 * 主体先复用 `<NarrowFileWorkbench>` 承载文件管理与打开流转。
 */
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import NarrowFileWorkbench from './NarrowFileWorkbench.vue'
import { t } from '../i18n/index.js'
import { fileTabs } from '../services/editorPanes.js'
import { enterMobileEditor, openMobileOverlay } from '../services/mobileNav.js'

const props = defineProps({
  /** 移动端软键盘是否已弹起 */
  keyboardUp: { type: Boolean, default: false },
})

const emit = defineEmits([
  /** 从大厅切回 Level 2 代码编辑视图 */
  'enter-editor',
  /** 打开更多/设置覆盖层 */
  'open-more',
  /** 直接打开全部设置覆盖层 */
  'open-settings',
])

const workbenchRef = ref(null)
const hasCodeTabs = computed(() => fileTabs().length > 0)

function onEnterEditor() {
  enterMobileEditor()
  emit('enter-editor')
}

function onOpenMore() {
  openMobileOverlay('more')
  emit('open-more')
}

defineExpose({
  startCreate: (...args) => workbenchRef.value?.startCreate(...args),
  focusSearch: (...args) => workbenchRef.value?.focusSearch(...args),
})
</script>

<template>
  <section class="mobile-hub" :aria-label="t('app.mobile.hubTitle')">
    <header class="mobile-hub__bar">
      <h1 class="mobile-hub__title">{{ t('app.mobile.hubTitle') }}</h1>

      <div class="mobile-hub__actions">
        <button
          v-if="hasCodeTabs"
          type="button"
          class="mobile-hub__action mobile-hub__resume"
          @click="onEnterEditor"
        >
          <AppIcon name="braces" :size="15" />
          <span>{{ t('app.mobile.backToCode') }}</span>
        </button>

        <button
          type="button"
          class="mobile-hub__icon-btn"
          :aria-label="t('app.mobile.globalSettings')"
          :title="t('app.mobile.globalSettings')"
          @click="onOpenMore"
        >
          <AppIcon name="gear" :size="16" />
        </button>
      </div>
    </header>

    <div class="mobile-hub__body">
      <NarrowFileWorkbench
        ref="workbenchRef"
        class="mobile-files-stage"
        :keyboard-up="keyboardUp"
        @close="onEnterEditor"
      />
    </div>
  </section>
</template>

<style scoped>
.mobile-hub {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  gap: var(--island-gap);
}

.mobile-hub__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 44px;
  padding: 0 12px;
  box-sizing: border-box;
  background: var(--bg-panel);
  border-radius: var(--island-radius);
  flex: 0 0 auto;
}

.mobile-hub__title {
  margin: 0;
  font-size: var(--font-size-body);
  font-weight: 600;
  color: var(--text);
}

.mobile-hub__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.mobile-hub__action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: var(--bg-control);
  color: var(--text);
  font-size: var(--font-size-caption);
  cursor: pointer;
}

.mobile-hub__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
}

:where(html.is-hoverable) .mobile-hub__action:hover,
:where(html.is-hoverable) .mobile-hub__icon-btn:hover {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-hub__body {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
}
</style>
