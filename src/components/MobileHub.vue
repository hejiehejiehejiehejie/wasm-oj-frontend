<script setup>
/**
 * MobileHub —— 移动端 Level 1 工作台大厅。
 *
 * 1. 单行顶栏：工作区标题 + 云同步状态按钮 + 全局设置/更多入口；
 * 2. PWA 未安装横幅：可安装且未关闭时展示一键安装与暂不提示；
 * 3. 主体文件树：复用 `<NarrowFileWorkbench :hub-mode="true">`，单击文件直入 Level 2、长按文件触发只读快速预览；
 * 4. 底部活跃会话迷你条：存在已打开代码文件且软键盘收起时展示，一键回到 Level 2 编码光标处。
 */
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import NarrowFileWorkbench from './NarrowFileWorkbench.vue'
import { useInstallPrompt } from '../composables/useInstallPrompt.js'
import { usePersistentRef } from '../composables/usePersistentRef.js'
import { t } from '../i18n/index.js'
import { cloudAccount } from '../services/cloudSession.js'
import { fileTabs } from '../services/editorPanes.js'
import { isViewId } from '../services/editorViewIds.js'
import { fileIconName } from '../services/fileIcons.js'
import { enterMobileEditor, openMobileOverlay } from '../services/mobileNav.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { isSolvedNode } from '../services/solvedIndex.js'
import { getNodeById, workspace } from '../services/vfs/workspaceStore.js'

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

const openCodeTabs = computed(() => fileTabs())
const hasCodeTabs = computed(() => openCodeTabs.value.length > 0)

const cloudHandle = computed(() => cloudAccount.value?.handle || '')
const cloudBound = computed(() => Boolean(cloudHandle.value))
const cloudStatusLabel = computed(() => cloudHandle.value || t('app.mobile.cloudSync'))
const cloudAriaLabel = computed(() =>
  cloudBound.value
    ? t('app.mobile.cloudBound', { handle: cloudHandle.value })
    : t('app.mobile.cloudUnbound'),
)

const { canInstall, installed, runningStandalone, install } = useInstallPrompt()
const installDismissed = usePersistentRef('cp.mobileHub.installBannerDismissed', false)
const showInstallBanner = computed(
  () =>
    canInstall.value &&
    !installed.value &&
    !runningStandalone.value &&
    !installDismissed.value,
)

const activeSessionNode = computed(() => {
  const candidates = [workspace.activeId, ...openCodeTabs.value]
  for (const id of candidates) {
    if (!id || isViewId(id)) continue
    const node = getNodeById(id)
    if (node?.type === 'file') return node
  }
  return null
})

const activeSessionIcon = computed(() =>
  activeSessionNode.value ? fileIconName(activeSessionNode.value.name) : 'braces',
)
const activeSessionName = computed(
  () => activeSessionNode.value?.name ?? t('app.tabs.untitled'),
)
const activeSessionDirty = computed(() =>
  activeSessionNode.value ? modelManager.isDirty(activeSessionNode.value.id) : false,
)
const activeSessionSolved = computed(() =>
  activeSessionNode.value ? isSolvedNode(activeSessionNode.value) : false,
)

function onEnterEditor(payload) {
  if (!payload?.opened && fileTabs().length === 0) return
  enterMobileEditor()
  emit('enter-editor')
}

function onResumeSession() {
  enterMobileEditor()
  emit('enter-editor')
}

function onOpenCloudSettings() {
  openMobileOverlay('settings', 'cloud')
  emit('open-settings', 'cloud')
}

function onOpenMore() {
  openMobileOverlay('more')
  emit('open-more')
}

async function onInstallApp() {
  await install()
}

function onDismissInstall() {
  installDismissed.value = true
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
          type="button"
          class="mobile-hub__cloud-btn"
          :class="{ 'is-bound': cloudBound }"
          :aria-label="cloudAriaLabel"
          :title="cloudAriaLabel"
          @click="onOpenCloudSettings"
        >
          <AppIcon name="cloud" :size="15" class="mobile-hub__cloud-icon" />
          <span
            class="mobile-hub__cloud-dot"
            :class="{ 'is-bound': cloudBound }"
            aria-hidden="true"
          ></span>
          <span class="mobile-hub__cloud-text">{{ cloudStatusLabel }}</span>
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

    <aside
      v-if="showInstallBanner"
      class="mobile-hub__install"
      :aria-label="t('app.mobile.installBannerTitle')"
    >
      <div class="mobile-hub__install-main">
        <span class="mobile-hub__install-icon" aria-hidden="true">
          <AppIcon name="install" :size="16" />
        </span>
        <div class="mobile-hub__install-copy">
          <div class="mobile-hub__install-title">{{ t('app.mobile.installBannerTitle') }}</div>
          <div class="mobile-hub__install-desc">{{ t('app.mobile.installBannerDesc') }}</div>
        </div>
      </div>

      <div class="mobile-hub__install-actions">
        <button
          type="button"
          class="mobile-hub__install-btn mobile-hub__install-btn--dismiss"
          @click="onDismissInstall"
        >
          {{ t('app.mobile.installBannerDismiss') }}
        </button>
        <button
          type="button"
          class="mobile-hub__install-btn mobile-hub__install-btn--primary"
          @click="onInstallApp"
        >
          {{ t('app.mobile.installBannerAction') }}
        </button>
      </div>
    </aside>

    <div class="mobile-hub__body">
      <NarrowFileWorkbench
        ref="workbenchRef"
        class="mobile-files-stage"
        :hub-mode="true"
        :keyboard-up="keyboardUp"
        @close="onEnterEditor"
      />
    </div>

    <button
      v-if="hasCodeTabs && !keyboardUp"
      type="button"
      class="mobile-hub__session"
      :aria-label="`${t('app.mobile.activeSessionLabel')}: ${activeSessionName} · ${t('app.mobile.activeSession')}`"
      @click="onResumeSession"
    >
      <span class="mobile-hub__session-main">
        <AppIcon
          :name="activeSessionIcon"
          :size="16"
          class="mobile-hub__session-icon"
          :class="`is-${activeSessionIcon}`"
        />
        <span class="mobile-hub__session-meta">
          <span class="mobile-hub__session-label">{{ t('app.mobile.activeSessionLabel') }}</span>
          <span class="mobile-hub__session-file">
            <span class="mobile-hub__session-name">{{ activeSessionName }}</span>
            <AppIcon
              v-if="activeSessionSolved"
              name="check"
              :size="12"
              class="mobile-hub__session-solved"
              aria-hidden="true"
            />
            <span
              v-if="activeSessionDirty"
              class="mobile-hub__session-dirty"
              :title="t('app.tabs.dirty')"
              :aria-label="t('app.tabs.dirty')"
            ></span>
          </span>
        </span>
      </span>

      <span class="mobile-hub__session-cta">
        <span>{{ t('app.mobile.activeSession') }}</span>
        <AppIcon name="chevron" :size="14" class="mobile-hub__session-arrow" />
      </span>
    </button>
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
  padding-bottom: calc(var(--workspace-pad) + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
}

.mobile-hub__bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 44px;
  padding: 0 8px 0 14px;
  box-sizing: border-box;
  background: var(--bg-panel);
  border-radius: var(--island-radius);
  box-shadow: var(--island-ambient, none);
  flex: 0 0 auto;
}

.mobile-hub__bar::after,
.mobile-hub__install::after,
.mobile-hub__session::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-rim, none);
}

.mobile-hub__title {
  margin: 0;
  font-size: var(--font-size-body);
  font-weight: 600;
  color: var(--text);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-hub__actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.mobile-hub__cloud-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  max-width: 168px;
  padding: 0 10px;
  border: 1px solid var(--border-soft);
  border-radius: var(--menu-item-radius);
  background: var(--bg-control);
  color: var(--text-dim);
  font: inherit;
  font-size: var(--font-size-caption);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    border-color 140ms var(--ease-fade),
    color 140ms var(--ease-fade);
}

.mobile-hub__cloud-btn.is-bound {
  border-color: var(--border);
  color: var(--text);
}

.mobile-hub__cloud-icon {
  flex: 0 0 auto;
}

.mobile-hub__cloud-btn.is-bound .mobile-hub__cloud-icon {
  color: var(--accent-text, var(--accent));
}

.mobile-hub__cloud-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 4px;
  background: var(--text-faint);
}

.mobile-hub__cloud-dot.is-bound {
  background: var(--ok);
}

.mobile-hub__cloud-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-hub__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .mobile-hub__cloud-btn:hover,
.mobile-hub__cloud-btn:active {
  background: var(--bg-control-hover);
  color: var(--text);
}

:where(html.is-hoverable) .mobile-hub__icon-btn:hover,
.mobile-hub__icon-btn:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

/* ---- PWA 安装提示横幅 ---- */

.mobile-hub__install {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--island-radius);
  background: var(--bg-panel);
  box-shadow: var(--island-ambient, none);
  flex: 0 0 auto;
}

.mobile-hub__install-main {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.mobile-hub__install-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 6px;
  background: var(--accent-face);
  color: var(--accent-text, var(--accent));
}

.mobile-hub__install-copy {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mobile-hub__install-title {
  font-size: var(--font-size-body);
  font-weight: 600;
  line-height: 1.3;
  color: var(--text);
}

.mobile-hub__install-desc {
  font-size: var(--font-size-caption);
  line-height: 1.35;
  color: var(--text-dim);
}

.mobile-hub__install-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.mobile-hub__install-btn {
  height: 30px;
  padding: 0 12px;
  border: none;
  border-radius: 6px;
  font: inherit;
  font-size: var(--font-size-caption);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-hub__install-btn--dismiss {
  background: transparent;
  color: var(--text-dim);
}

:where(html.is-hoverable) .mobile-hub__install-btn--dismiss:hover,
.mobile-hub__install-btn--dismiss:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-hub__install-btn--primary {
  background: var(--accent);
  color: var(--text-on-accent);
}

:where(html.is-hoverable) .mobile-hub__install-btn--primary:hover,
.mobile-hub__install-btn--primary:active {
  background: var(--accent-hover);
}

/* ---- 主体文件树 ---- */

.mobile-hub__body {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
}

/* ---- 底部活跃会话迷你条 ---- */

.mobile-hub__session {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 48px;
  padding: 7px 12px;
  border: 1px solid var(--border-soft);
  border-radius: var(--island-radius);
  background: var(--bg-raised);
  color: var(--text);
  box-shadow: var(--island-ambient, none);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    transform 100ms var(--ease-motion);
}

.mobile-hub__session:active {
  transform: scale(0.99);
}

:where(html.is-hoverable) .mobile-hub__session:hover {
  background: var(--bg-control);
}

.mobile-hub__session-main {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 0;
  min-width: 0;
}

.mobile-hub__session-icon {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.mobile-hub__session-icon.is-cpp {
  color: var(--icon-cpp);
}

.mobile-hub__session-icon.is-header {
  color: var(--icon-code);
}

.mobile-hub__session-icon.is-python {
  color: var(--icon-python);
}

.mobile-hub__session-icon.is-markdown {
  color: var(--icon-markdown);
}

.mobile-hub__session-icon.is-file {
  color: var(--text-dim);
}

.mobile-hub__session-meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1 1 0;
}

.mobile-hub__session-label {
  font-size: 11px;
  line-height: 1.2;
  color: var(--text-dim);
}

.mobile-hub__session-file {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mobile-hub__session-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono-font);
  font-size: var(--font-size-body);
  font-weight: 600;
  line-height: 1.3;
  color: var(--text);
}

.mobile-hub__session-solved {
  flex: 0 0 auto;
  color: var(--ok);
}

.mobile-hub__session-dirty {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 4px;
  background: var(--warn);
}

.mobile-hub__session-cta {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  background: var(--accent-face);
  color: var(--accent-text, var(--accent));
  font-size: var(--font-size-caption);
  font-weight: 600;
  white-space: nowrap;
}

.mobile-hub__session-arrow {
  flex: 0 0 auto;
  transform: rotate(-90deg);
}
</style>
