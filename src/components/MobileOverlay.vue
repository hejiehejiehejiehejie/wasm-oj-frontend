<script setup>
/**
 * MobileOverlay —— 移动端独立全屏覆盖层宿主（Phase 1 薄壳占位，Phase 2C 细化）。
 *
 * 按 `mobileOverlay` 栈顶渲染 `'more'`（MobileMoreView）、`'settings'`（EditorSettingsPanel）
 * 或 `'codeforces'`（CfCodeforcesPanel），顶部提供统一返回栏调用 `closeMobileOverlay()` 逐层回退。
 */
import { computed, defineAsyncComponent } from 'vue'
import AppIcon from './AppIcon.vue'
import MobileMoreView from './MobileMoreView.vue'
import { t } from '../i18n/index.js'
import { closeMobileOverlay, mobileOverlay } from '../services/mobileNav.js'

const EditorSettingsPanel = defineAsyncComponent(() => import('./EditorSettingsPanel.vue'))
const CfCodeforcesPanel = defineAsyncComponent(() => import('./CfCodeforcesPanel.vue'))

const props = defineProps({
  /** 编辑器偏好设置对象 */
  settings: { type: Object, required: true },
  /** 侧边栏位置偏好 */
  panelPosition: { type: String, required: true },
  /** 全局运行时间上限（ms） */
  timeLimit: { type: Number, required: true },
  /** 全局运行内存上限（bytes） */
  memoryLimit: { type: Number, required: true },
  /** 输出比对方式 ID */
  checker: { type: String, required: true },
  /** 当前评测引擎描述对象 */
  judge: { type: Object, required: true },
  /** 评测服务连接探测状态 */
  connection: { type: Object, required: true },
  /** 全局界面缩放比例 */
  uiScale: { type: Number, required: true },
})

const emit = defineEmits([
  /** 关闭/回退当前覆盖层 */
  'close',
  /** 更新编辑器设置 */
  'update:settings',
  /** 更新全局时限 */
  'update:time-limit',
  /** 更新全局内存上限 */
  'update:memory-limit',
  /** 更新全局输出比对方式 */
  'update:checker',
  /** 更新全局界面缩放 */
  'update:ui-scale',
  /** 切换侧边栏位置 */
  'toggle-layout',
  /** 切换评测引擎 */
  'select-engine',
  /** 更新评测服务地址 */
  'update-base',
  /** 测试评测服务连通性 */
  'test-connection',
])

const title = computed(() => {
  const kind = mobileOverlay.value
  if (kind === 'settings') return t('app.mobile.overlaySettingsTitle')
  if (kind === 'codeforces') return t('app.mobile.overlayCodeforcesTitle')
  if (kind === 'sync') return t('app.mobile.overlaySyncTitle')
  if (kind === 'more') return t('app.mobile.overlayMoreTitle')
  return t('app.mobile.overlayToolTitle')
})

function onBack() {
  closeMobileOverlay()
  emit('close')
}
</script>

<template>
  <section class="mobile-overlay" :aria-label="title" role="dialog" aria-modal="true">
    <header class="mobile-overlay__bar">
      <button
        type="button"
        class="mobile-overlay__back"
        :aria-label="t('app.mobile.back')"
        @click="onBack"
      >
        <AppIcon name="arrow-left" :size="16" />
        <span>{{ t('app.mobile.back') }}</span>
      </button>
      <h2 class="mobile-overlay__title">{{ title }}</h2>
      <span class="mobile-overlay__spacer" aria-hidden="true"></span>
    </header>

    <div class="mobile-overlay__body">
      <MobileMoreView v-if="mobileOverlay === 'more'" />

      <EditorSettingsPanel
        v-else-if="mobileOverlay === 'settings' || mobileOverlay === 'sync'"
        :settings="settings"
        :panel-position="panelPosition"
        :time-limit="timeLimit"
        :memory-limit="memoryLimit"
        :checker="checker"
        :judge="judge"
        :connection="connection"
        :active="true"
        :ui-scale="uiScale"
        @update:settings="emit('update:settings', $event)"
        @update:time-limit="emit('update:time-limit', $event)"
        @update:memory-limit="emit('update:memory-limit', $event)"
        @update:checker="emit('update:checker', $event)"
        @update:ui-scale="emit('update:ui-scale', $event)"
        @toggle-layout="emit('toggle-layout')"
        @select-engine="emit('select-engine', $event)"
        @update-base="emit('update-base', $event)"
        @test-connection="emit('test-connection')"
      />

      <CfCodeforcesPanel
        v-else-if="mobileOverlay === 'codeforces'"
        :active="true"
      />
    </div>
  </section>
</template>

<style scoped>
.mobile-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-ground);
  padding: env(safe-area-inset-top, 0px) var(--workspace-pad) env(safe-area-inset-bottom, 0px);
  box-sizing: border-box;
  z-index: 45;
}

.mobile-overlay__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 44px;
  padding: 0 4px;
  flex: 0 0 auto;
}

.mobile-overlay__back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 8px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text);
  font-size: var(--font-size-body);
  cursor: pointer;
}

:where(html.is-hoverable) .mobile-overlay__back:hover {
  background: var(--icon-hover-bg);
}

.mobile-overlay__title {
  margin: 0;
  font-size: var(--font-size-body);
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-overlay__spacer {
  width: 60px;
  flex: 0 0 auto;
}

.mobile-overlay__body {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--island-radius);
  background: var(--bg-panel);
}
</style>
