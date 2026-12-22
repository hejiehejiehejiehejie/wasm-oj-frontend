<script setup>
/**
 * MobileOverlay —— 移动端独立全屏覆盖层宿主。
 *
 * 按 `mobileOverlay` 栈顶渲染 `'more'`（MobileMoreView）、`'settings' | 'sync'`（EditorSettingsPanel）
 * 或 `'codeforces'`（CfCodeforcesPanel），顶部提供统一单行返回栏调用 `closeMobileOverlay()` 逐层回退。
 */
import { computed, defineAsyncComponent, nextTick, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MobileMoreView from './MobileMoreView.vue'
import { t } from '../i18n/index.js'
import { COMPONENT_GROUPS } from '../services/activityBarPins.js'
import { settingsSectionEntry } from '../services/editorViews.js'
import { closeMobileOverlay, mobileOverlay, openMobileOverlay } from '../services/mobileNav.js'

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
  if (typeof kind === 'string' && kind.startsWith('tool:')) {
    const toolId = kind.slice(5)
    const item = COMPONENT_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === toolId)
    if (item?.labelKey) return t(item.labelKey)
  }
  return t('app.mobile.overlayToolTitle')
})

/**
 * EditorSettingsPanel 在桌面端常驻挂载，其内部 watch(settingsSectionEntry) 未设 immediate。
 * 覆盖层按需异步挂载时，补发一次落点变更让已记下的分栏（如 'cloud'）准确生效。
 */
function syncSettingsSection() {
  const target = settingsSectionEntry.value || (mobileOverlay.value === 'sync' ? 'cloud' : null)
  if (!target) return
  settingsSectionEntry.value = null
  nextTick(() => {
    settingsSectionEntry.value = target
  })
}

watch(
  mobileOverlay,
  (kind) => {
    if (kind === 'sync') {
      settingsSectionEntry.value = 'cloud'
    }
  },
  { immediate: true },
)

function onBack() {
  closeMobileOverlay()
  emit('close')
}

function onOpenAllSettings() {
  openMobileOverlay('settings')
}
</script>

<template>
  <section
    class="mobile-overlay"
    :class="{ 'is-flat-canvas': mobileOverlay === 'more' }"
    :aria-label="title"
    role="dialog"
    aria-modal="true"
  >
    <header class="mobile-overlay__bar">
      <button
        type="button"
        class="mobile-overlay__back"
        :aria-label="t('app.mobile.back')"
        @click="onBack"
      >
        <AppIcon name="chevron" :size="16" class="mobile-overlay__back-icon" />
        <span>{{ t('app.mobile.back') }}</span>
      </button>
      <h2 class="mobile-overlay__title">{{ title }}</h2>
      <button
        v-if="mobileOverlay === 'more'"
        type="button"
        class="mobile-overlay__all-btn"
        @click="onOpenAllSettings"
      >
        {{ t('app.mobile.allSettings') }}
      </button>
      <span v-else class="mobile-overlay__spacer" aria-hidden="true"></span>
    </header>

    <div class="mobile-overlay__body" :class="{ 'is-flat-canvas': mobileOverlay === 'more' }">
      <MobileMoreView v-if="mobileOverlay === 'more'" :hide-header="true" :flat="true" />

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
        @vue:mounted="syncSettingsSection"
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
  --mobile-header-bg: var(--bg-panel);
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
  background: var(--mobile-header-bg);
  padding:
    env(safe-area-inset-top, 0px)
    env(safe-area-inset-right, 0px)
    0
    env(safe-area-inset-left, 0px);
  box-sizing: border-box;
  z-index: 105;
}

.mobile-overlay.is-flat-canvas {
  --mobile-header-bg: var(--bg-ground);
}

.mobile-overlay__bar {
  position: relative;
  z-index: 4;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 56px;
  padding: 0 8px;
  box-sizing: border-box;
  background: var(--mobile-header-bg);
  border-bottom: none;
  border-radius: 0;
  flex: 0 0 auto;
}

.mobile-overlay__bar::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 100%;
  height: 14px;
  background: linear-gradient(
    to bottom,
    var(--mobile-header-bg) 0%,
    color-mix(in srgb, var(--mobile-header-bg) 0%, transparent) 100%
  );
  pointer-events: none;
}

.mobile-overlay__back {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 40px;
  padding: 0 10px 0 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-body);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-overlay__back-icon {
  flex: 0 0 auto;
  transform: rotate(90deg);
}

:where(html.is-hoverable) .mobile-overlay__back:hover,
.mobile-overlay__back:active {
  background: var(--icon-hover-bg);
}

.mobile-overlay__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-overlay__all-btn {
  justify-self: end;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--accent-text, var(--accent));
  font: inherit;
  font-size: var(--font-size-body);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-overlay__all-btn:hover,
.mobile-overlay__all-btn:active {
  background: var(--accent-face-soft);
}

.mobile-overlay__spacer {
  justify-self: end;
  width: 1px;
  height: 1px;
}

.mobile-overlay__body {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  border-radius: 0;
  background: var(--bg-panel);
  box-shadow: none;
  padding-bottom: env(safe-area-inset-bottom, 0px);
}

.mobile-overlay__body.is-flat-canvas {
  background: var(--bg-ground);
  padding-bottom: 0;
}

.mobile-overlay__body > :deep(*) {
  flex: 1 1 0;
  min-height: 0;
}

.mobile-overlay__body:not(.is-flat-canvas) > :deep(.settings-view),
.mobile-overlay__body:not(.is-flat-canvas) > :deep(.cf-codeforces) {
  top: 6px;
}
</style>
