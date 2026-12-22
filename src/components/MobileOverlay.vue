<script setup>
/**
 * MobileOverlay —— 移动端独立全屏模态覆盖层宿主（参考 Antigravity 模态风格）。
 *
 * 按 `mobileOverlay` 栈顶渲染 `'more'`（MobileMoreView）、`'settings' | 'sync'`（EditorSettingsPanel）
 * 或 `'codeforces'`（CfCodeforcesPanel）。
 * 1. `<Transition>` 位于组件内部，`mobileOverlay === null` 时保留 `renderedKind` 快照，确保下滑退场期间内容不闪白；
 * 2. 根节点 `'more'` 或外部直达页面（如首页云端入口直接打开设置）仅显示右侧圆形 `×` 关闭钮；
 * 3. 从 `'more'` 推入的子页面仅显示左侧仅图标返回钮（退回 `'more'`），不与 `×` 同时出现。
 */
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MobileMoreView from './MobileMoreView.vue'
import { t } from '../i18n/index.js'
import { COMPONENT_GROUPS } from '../services/activityBarPins.js'
import { settingsSectionEntry } from '../services/editorViews.js'
import {
  closeMobileOverlay,
  mobileOverlay,
  mobileOverlayStack,
} from '../services/mobileNav.js'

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

const isOpen = computed(() => mobileOverlay.value !== null)
const renderedKind = ref(mobileOverlay.value ?? 'more')
const canGoBack = ref(false)
const subTransitionName = ref('mobile-overlay-sub-fade')

const title = computed(() => {
  const kind = renderedKind.value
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

const showBackBtn = computed(() => renderedKind.value !== 'more' && canGoBack.value)
const showCloseBtn = computed(() => !showBackBtn.value)

/**
 * EditorSettingsPanel 在桌面端常驻挂载，其内部 watch(settingsSectionEntry) 未设 immediate。
 * 覆盖层按需异步挂载时，补发一次落点变更让已记下的分栏（如 'cloud'）准确生效。
 */
function syncSettingsSection() {
  const target = settingsSectionEntry.value || (renderedKind.value === 'sync' ? 'cloud' : null)
  if (!target) return
  settingsSectionEntry.value = null
  nextTick(() => {
    settingsSectionEntry.value = target
  })
}

watch(
  mobileOverlay,
  (next, prev) => {
    if (next === 'sync') {
      settingsSectionEntry.value = 'cloud'
    }
    if (next !== null) {
      if (prev === 'more' && next !== 'more') {
        subTransitionName.value = 'mobile-overlay-sub-push'
      } else if (prev !== null && prev !== 'more' && next === 'more') {
        subTransitionName.value = 'mobile-overlay-sub-pop'
      } else {
        subTransitionName.value = 'mobile-overlay-sub-fade'
      }
      canGoBack.value = next !== 'more' && mobileOverlayStack.value.length > 1
      renderedKind.value = next
    }
    // 关闭时（next === null）刻意保留 renderedKind / canGoBack 快照，确保下滑退场期间不闪白
  },
  { immediate: true },
)

function onBack() {
  closeMobileOverlay()
  emit('close')
}

function onCloseAll() {
  closeMobileOverlay({ clearAll: true })
  emit('close')
}
</script>

<template>
  <Transition name="mobile-overlay-modal">
    <section
      v-if="isOpen"
      class="mobile-overlay"
      :class="{ 'is-flat-canvas': renderedKind === 'more' }"
      :aria-label="title"
      role="dialog"
      aria-modal="true"
    >
      <header class="mobile-overlay__bar">
        <div
          v-if="renderedKind === 'more'"
          class="mobile-overlay__bar-backdrop"
          aria-hidden="true"
        >
          <div class="mobile-overlay__bar-blur"></div>
          <div class="mobile-overlay__bar-tint"></div>
        </div>
        <button
          v-if="showBackBtn"
          type="button"
          class="mobile-overlay__back"
          :aria-label="t('app.mobile.back')"
          :title="t('app.mobile.back')"
          @click="onBack"
        >
          <AppIcon name="chevron" :size="20" :stroke-width="2.3" class="mobile-overlay__back-icon" />
        </button>
        <span v-else class="mobile-overlay__edge-spacer" aria-hidden="true"></span>

        <h2 class="mobile-overlay__title">{{ title }}</h2>

        <button
          v-if="showCloseBtn"
          type="button"
          class="mobile-overlay__close"
          :aria-label="t('app.mobile.close')"
          :title="t('app.mobile.close')"
          @click="onCloseAll"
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
        <span v-else class="mobile-overlay__edge-spacer" aria-hidden="true"></span>
      </header>

      <div class="mobile-overlay__body" :class="{ 'is-flat-canvas': renderedKind === 'more' }">
        <Transition :name="subTransitionName" mode="out-in">
          <div v-if="renderedKind === 'more'" key="more" class="mobile-overlay__pane">
            <MobileMoreView :hide-header="true" :flat="true" />
          </div>

          <div
            v-else-if="renderedKind === 'settings' || renderedKind === 'sync'"
            key="settings"
            class="mobile-overlay__pane"
          >
            <EditorSettingsPanel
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
          </div>

          <div
            v-else-if="renderedKind === 'codeforces'"
            key="codeforces"
            class="mobile-overlay__pane"
          >
            <CfCodeforcesPanel :active="true" />
          </div>
        </Transition>
      </div>
    </section>
  </Transition>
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
    var(--mobile-safe-top, env(safe-area-inset-top, 0px))
    env(safe-area-inset-right, 0px)
    0
    env(safe-area-inset-left, 0px);
  box-sizing: border-box;
  z-index: 105;
}

.mobile-overlay.is-flat-canvas {
  --mobile-header-bg: var(--bg-ground);
  padding-top: 0;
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
  padding: 0 12px;
  box-sizing: border-box;
  background: var(--mobile-header-bg);
  border-bottom: none;
  border-radius: 0;
  flex: 0 0 auto;
}

.mobile-overlay.is-flat-canvas .mobile-overlay__bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 6;
  height: calc(56px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
  padding:
    var(--mobile-safe-top, env(safe-area-inset-top, 0px))
    max(12px, env(safe-area-inset-right, 0px))
    0
    max(12px, env(safe-area-inset-left, 0px));
  background: transparent;
  pointer-events: none;
}

.mobile-overlay.is-flat-canvas .mobile-overlay__bar > button,
.mobile-overlay.is-flat-canvas .mobile-overlay__title {
  position: relative;
  z-index: 1;
}

.mobile-overlay.is-flat-canvas .mobile-overlay__bar > button {
  pointer-events: auto;
}

.mobile-overlay__bar-backdrop {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: calc(70px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
  z-index: 0;
  pointer-events: none;
}

.mobile-overlay__bar-blur,
.mobile-overlay__bar-tint {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.mobile-overlay__bar-blur {
  backdrop-filter: blur(14px);
  -webkit-mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 50%, rgba(0, 0, 0, 0) 100%);
  mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 50%, rgba(0, 0, 0, 0) 100%);
}

.mobile-overlay__bar-tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--mobile-header-bg) 64%, transparent) 0%,
    color-mix(in srgb, var(--mobile-header-bg) 36%, transparent) 58%,
    color-mix(in srgb, var(--mobile-header-bg) 0%, transparent) 100%
  );
}

.mobile-overlay:not(.is-flat-canvas) .mobile-overlay__bar::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% - 2px);
  height: 16px;
  background: linear-gradient(
    to bottom,
    var(--mobile-header-bg) 0%,
    var(--mobile-header-bg) 2px,
    color-mix(in srgb, var(--mobile-header-bg) 0%, transparent) 100%
  );
  pointer-events: none;
}

.mobile-overlay__back {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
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
  font-size: 16.5px;
  font-weight: 600;
  color: var(--text);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-overlay__close {
  justify-self: end;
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
  transition: background-color 140ms var(--ease-fade), transform 120ms var(--ease-motion);
}

html[data-scheme='light'] .mobile-overlay__close {
  border: none;
  box-shadow: none;
  background: color-mix(in srgb, var(--text) 8%, transparent);
}

:where(html.is-hoverable) .mobile-overlay__close:hover,
.mobile-overlay__close:active {
  border: none;
  box-shadow: none;
  background: var(--bg-control-hover);
  color: var(--text);
}

html[data-scheme='light']:where(html.is-hoverable) .mobile-overlay__close:hover,
html[data-scheme='light'] .mobile-overlay__close:active {
  border: none;
  box-shadow: none;
  background: color-mix(in srgb, var(--text) 14%, transparent);
}

.mobile-overlay__close:active {
  transform: scale(0.94);
}

.mobile-overlay__edge-spacer {
  justify-self: end;
  width: 36px;
  height: 36px;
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
  padding-top: calc(56px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
  padding-bottom: 0;
}

.mobile-overlay__pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
}

.mobile-overlay__pane > :deep(*) {
  flex: 1 1 0;
  min-height: 0;
}

.mobile-overlay__body:not(.is-flat-canvas) > .mobile-overlay__pane > :deep(.settings-view),
.mobile-overlay__body:not(.is-flat-canvas) > .mobile-overlay__pane > :deep(.cf-codeforces) {
  top: 6px;
}

/* ---- 模态覆盖层整体自下而上升降过渡 ---- */
.mobile-overlay-modal-enter-active {
  transition:
    transform 290ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 220ms var(--ease-fade);
  will-change: transform, opacity;
}

.mobile-overlay-modal-leave-active {
  transition:
    transform 240ms cubic-bezier(0.4, 0, 1, 1),
    opacity 200ms var(--ease-fade);
  will-change: transform, opacity;
}

.mobile-overlay-modal-enter-from,
.mobile-overlay-modal-leave-to {
  transform: translateY(100%);
  opacity: 0.92;
}

/* ---- 子页与「更多」间轻量化切页动画 ---- */
.mobile-overlay-sub-push-enter-active,
.mobile-overlay-sub-push-leave-active,
.mobile-overlay-sub-pop-enter-active,
.mobile-overlay-sub-pop-leave-active,
.mobile-overlay-sub-fade-enter-active,
.mobile-overlay-sub-fade-leave-active {
  transition:
    transform 150ms var(--ease-motion),
    opacity 130ms var(--ease-fade);
}

.mobile-overlay-sub-push-enter-from {
  opacity: 0;
  transform: translateX(14px);
}

.mobile-overlay-sub-push-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}

.mobile-overlay-sub-pop-enter-from {
  opacity: 0;
  transform: translateX(-14px);
}

.mobile-overlay-sub-pop-leave-to {
  opacity: 0;
  transform: translateX(10px);
}

.mobile-overlay-sub-fade-enter-from,
.mobile-overlay-sub-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .mobile-overlay__close {
    transition: none;
  }

  .mobile-overlay__close:active {
    transform: none;
  }

  .mobile-overlay-modal-enter-active,
  .mobile-overlay-modal-leave-active,
  .mobile-overlay-sub-push-enter-active,
  .mobile-overlay-sub-push-leave-active,
  .mobile-overlay-sub-pop-enter-active,
  .mobile-overlay-sub-pop-leave-active,
  .mobile-overlay-sub-fade-enter-active,
  .mobile-overlay-sub-fade-leave-active {
    transition-duration: 0.01ms;
  }

  .mobile-overlay-modal-enter-from,
  .mobile-overlay-modal-leave-to,
  .mobile-overlay-sub-push-enter-from,
  .mobile-overlay-sub-push-leave-to,
  .mobile-overlay-sub-pop-enter-from,
  .mobile-overlay-sub-pop-leave-to {
    transform: none;
  }
}
</style>
