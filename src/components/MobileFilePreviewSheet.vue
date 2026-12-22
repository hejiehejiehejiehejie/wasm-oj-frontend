<script setup>
/**
 * MobileFilePreviewSheet —— 移动端工作台大厅一步速览与操作抽屉。
 *
 * 贴底全宽弹出（z-index: 108），覆盖在 `--drawer-scrim` 遮罩之上，接入 `watchBackLayer` 支持系统返回键关闭：
 * - 文件节点：上半区展示文件图标、文件名、路径、总行数与可展开/收起的等宽代码预览（默认截取前 14 行）；
 *   下半区提供全宽触控操作行（打开编辑 / 重命名 / 创建副本 / 删除）；
 * - 目录节点：头部展示目录图标、目录名与路径，下方提供在此新建文件 / 在此新建子目录 / 重命名 / 删除。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { t } from '../i18n/index.js'
import { BACK_LAYER_PRIORITY, watchBackLayer } from '../services/backStack.js'
import { fileIconName } from '../services/fileIcons.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { getVFS } from '../services/vfs/vfsFactory.js'

const COLLAPSED_LINE_LIMIT = 14

const props = defineProps({
  /** 当前速览目标节点（null 时收起抽屉） */
  node: { type: Object, default: null },
})

const emit = defineEmits([
  /** 关闭抽屉 */
  'close',
  /** 打开文件进入 Level 2 编辑器 */
  'open-in-editor',
  /** 触发行内重命名 */
  'rename',
  /** 复制当前文件为同目录唯一副本 */
  'duplicate',
  /** 请求删除节点 */
  'delete',
  /** 在当前目录内行内新建文件 */
  'new-file-here',
  /** 在当前目录内行内新建文件夹 */
  'new-folder-here',
])

const rawContent = ref('')
const loading = ref(false)
const loadError = ref('')
const expanded = ref(false)

let loadSeq = 0
let pressedOnScrim = false

const isOpen = computed(() => Boolean(props.node))
const isDirectory = computed(() => props.node?.type === 'directory')

const iconName = computed(() => {
  if (!props.node) return 'file'
  return isDirectory.value ? 'folder' : fileIconName(props.node.name)
})

const iconClass = computed(() => {
  if (!props.node || isDirectory.value) return 'is-folder'
  return `is-${fileIconName(props.node.name)}`
})

const allLines = computed(() => {
  if (!rawContent.value) return []
  return rawContent.value.split(/\r\n|\r|\n/)
})

const lineCount = computed(() => allLines.value.length)

const canExpandPreview = computed(() => lineCount.value > COLLAPSED_LINE_LIMIT)

const displayedCode = computed(() => {
  if (!rawContent.value) return ''
  if (expanded.value || !canExpandPreview.value) return rawContent.value
  return allLines.value.slice(0, COLLAPSED_LINE_LIMIT).join('\n')
})

const lineCountLabel = computed(() => t('app.mobile.lineCount', { n: lineCount.value }))

async function loadPreview(node) {
  const seq = (loadSeq += 1)
  expanded.value = false
  loadError.value = ''

  if (!node || node.type !== 'file') {
    rawContent.value = ''
    loading.value = false
    return
  }

  const live = modelManager.peekValue(node.id)
  if (live !== null) {
    rawContent.value = live
    loading.value = false
    return
  }

  rawContent.value = ''
  loading.value = true
  try {
    const content = await getVFS().readFile(node.path)
    if (seq !== loadSeq) return
    rawContent.value = content ?? ''
  } catch {
    if (seq !== loadSeq) return
    rawContent.value = ''
    loadError.value = t('explorer.workbench.previewFailed')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

watch(
  () => props.node,
  (node) => {
    void loadPreview(node)
  },
  { immediate: true },
)

const stopBackLayer = watchBackLayer(
  isOpen,
  () => emit('close'),
  { priority: BACK_LAYER_PRIORITY.DEFAULT },
)

onBeforeUnmount(() => {
  stopBackLayer()
})

function onScrimPointerDown(event) {
  pressedOnScrim = event.target === event.currentTarget
}

function onScrimPointerUp(event) {
  const shouldClose = pressedOnScrim && event.target === event.currentTarget
  pressedOnScrim = false
  if (shouldClose) emit('close')
}

function onClose() {
  emit('close')
}
</script>

<template>
  <div v-if="node" class="mfps-root">
    <div
      class="mfps-scrim"
      aria-hidden="true"
      @pointerdown="onScrimPointerDown"
      @pointerup="onScrimPointerUp"
    ></div>

    <section
      class="mfps-sheet"
      role="dialog"
      aria-modal="true"
      :aria-label="isDirectory ? t('app.mobile.folderActionsTitle') : t('app.mobile.previewFile')"
    >
      <header class="mfps-head">
        <span class="mfps-head__icon" :class="iconClass" aria-hidden="true">
          <AppIcon :name="iconName" :size="18" />
        </span>

        <div class="mfps-head__meta">
          <div class="mfps-head__title-row">
            <h2 class="mfps-head__name">{{ node.name }}</h2>
            <span v-if="!isDirectory && !loading && !loadError" class="mfps-head__lines">
              {{ lineCountLabel }}
            </span>
          </div>
          <p class="mfps-head__path">{{ node.path }}</p>
        </div>

        <button
          type="button"
          class="mfps-close"
          :aria-label="t('app.mobile.close')"
          :title="t('app.mobile.close')"
          @click="onClose"
        >
          <AppIcon name="close" :size="18" />
        </button>
      </header>

      <div class="mfps-body">
        <!-- 文件节点：代码速览区 -->
        <section v-if="!isDirectory" class="mfps-preview" :aria-label="t('app.mobile.previewCode')">
          <div class="mfps-preview__bar">
            <span class="mfps-preview__label">{{ t('app.mobile.previewCode') }}</span>
            <button
              v-if="canExpandPreview && !loading && !loadError"
              type="button"
              class="mfps-preview__toggle"
              @click="expanded = !expanded"
            >
              {{ expanded ? t('app.mobile.collapsePreview') : t('app.mobile.expandFullPreview') }}
            </button>
          </div>

          <div v-if="loading" class="mfps-preview__state">{{ t('explorer.workbench.previewLoading') }}</div>
          <div v-else-if="loadError" class="mfps-preview__state mfps-preview__state--error">
            {{ loadError }}
          </div>
          <div v-else-if="!rawContent" class="mfps-preview__state">
            {{ t('app.mobile.emptyFilePreview') }}
          </div>
          <pre
            v-else
            class="mfps-preview__code"
            :class="{ 'is-expanded': expanded }"
          ><code>{{ displayedCode }}</code></pre>
        </section>

        <!-- 快捷操作清单（全宽 >= 44px 触控行） -->
        <nav
          class="mfps-actions"
          :aria-label="isDirectory ? t('app.mobile.folderActionsTitle') : t('app.mobile.moreActions')"
        >
          <template v-if="isDirectory">
            <button
              type="button"
              class="mfps-action"
              @click="emit('new-file-here', node)"
            >
              <AppIcon name="file-plus" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.newFileHere') }}</span>
            </button>

            <button
              type="button"
              class="mfps-action"
              @click="emit('new-folder-here', node)"
            >
              <AppIcon name="folder-plus" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.newFolderHere') }}</span>
            </button>

            <button
              type="button"
              class="mfps-action"
              @click="emit('rename', node)"
            >
              <AppIcon name="edit" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.renameItem') }}</span>
            </button>

            <button
              type="button"
              class="mfps-action mfps-action--danger"
              @click="emit('delete', node)"
            >
              <AppIcon name="trash" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.deleteItem') }}</span>
            </button>
          </template>

          <template v-else>
            <button
              type="button"
              class="mfps-action mfps-action--primary"
              @click="emit('open-in-editor', node)"
            >
              <AppIcon name="code" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.openInEditor') }}</span>
            </button>

            <button
              type="button"
              class="mfps-action"
              @click="emit('rename', node)"
            >
              <AppIcon name="edit" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.renameItem') }}</span>
            </button>

            <button
              type="button"
              class="mfps-action"
              @click="emit('duplicate', node)"
            >
              <AppIcon name="copy" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.duplicateItem') }}</span>
            </button>

            <button
              type="button"
              class="mfps-action mfps-action--danger"
              @click="emit('delete', node)"
            >
              <AppIcon name="trash" :size="17" class="mfps-action__icon" />
              <span class="mfps-action__label">{{ t('app.mobile.deleteItem') }}</span>
            </button>
          </template>
        </nav>
      </div>
    </section>
  </div>
</template>

<style scoped>
.mfps-scrim {
  position: fixed;
  inset: 0;
  background: var(--drawer-scrim);
  z-index: 107;
}

.mfps-sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  max-height: 85dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg-raised);
  border-top: 1px solid var(--border-soft);
  border-radius: 10px 10px 0 0;
  padding-bottom: env(safe-area-inset-bottom, 0px);
  box-sizing: border-box;
  overflow: hidden;
  z-index: 108;
}

.mfps-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 56px;
  padding: 10px 8px 10px 16px;
  border-bottom: 1px solid var(--border-hairline);
  box-sizing: border-box;
}

.mfps-head__icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-dim);
}

.mfps-head__icon.is-cpp {
  color: var(--icon-cpp);
}

.mfps-head__icon.is-header {
  color: var(--icon-code);
}

.mfps-head__icon.is-python {
  color: var(--icon-python);
}

.mfps-head__icon.is-markdown {
  color: var(--icon-markdown);
}

.mfps-head__meta {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mfps-head__title-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.mfps-head__name {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-body);
  font-weight: 600;
  line-height: 1.3;
  color: var(--text);
}

.mfps-head__lines {
  flex: 0 0 auto;
  font-size: var(--font-size-caption);
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
}

.mfps-head__path {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono-font);
  font-size: var(--font-size-caption);
  line-height: 1.25;
  color: var(--text-dim);
}

.mfps-close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 140ms var(--ease-fade), color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .mfps-close:hover,
.mfps-close:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mfps-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

.mfps-preview {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--border-hairline);
  background: var(--bg-field);
}

.mfps-preview__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 36px;
  padding: 4px 10px 4px 16px;
  border-bottom: 1px solid var(--border-hairline);
}

.mfps-preview__label {
  font-size: var(--font-size-caption);
  font-weight: 600;
  color: var(--text-dim);
}

.mfps-preview__toggle {
  min-height: 32px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--accent-text, var(--accent));
  font: inherit;
  font-size: var(--font-size-caption);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mfps-preview__toggle:hover,
.mfps-preview__toggle:active {
  background: var(--accent-face-soft);
}

.mfps-preview__state {
  padding: 18px 16px;
  font-size: var(--font-size-caption);
  color: var(--text-dim);
}

.mfps-preview__state--error {
  color: var(--danger-text);
}

.mfps-preview__code {
  margin: 0;
  padding: 10px 16px;
  max-height: 220px;
  overflow: auto;
  overscroll-behavior: contain;
  font-family: var(--mono-font);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text);
  tab-size: 4;
  white-space: pre;
}

.mfps-preview__code.is-expanded {
  max-height: 44dvh;
}

.mfps-actions {
  display: flex;
  flex-direction: column;
  width: 100%;
}

.mfps-action {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 0 16px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-body);
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  box-sizing: border-box;
  transition: background-color 140ms var(--ease-fade);
}

.mfps-action + .mfps-action {
  border-top: 1px solid var(--border-hairline);
}

:where(html.is-hoverable) .mfps-action:hover,
.mfps-action:active {
  background: var(--settings-row-hover);
}

.mfps-action__icon {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.mfps-action__label {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mfps-action--primary .mfps-action__icon,
.mfps-action--primary .mfps-action__label {
  color: var(--accent-text, var(--accent));
}

.mfps-action--danger .mfps-action__icon,
.mfps-action--danger .mfps-action__label {
  color: var(--danger-text);
}

:where(html.is-hoverable) .mfps-action--danger:hover,
.mfps-action--danger:active {
  background: var(--fail-face);
}
</style>
