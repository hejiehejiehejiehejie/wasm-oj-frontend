<script setup>
/**
 * MobileJudgeSheet —— 移动端 Level 3 评测 Bottom Sheet。
 *
 * - `'half'`：作为 `.workspace` 纵向 Flex 底部兄弟项（`clamp(260px, 46dvh, 52dvh)`），
 *   自然压缩上方 `.pane--editor` 并保持代码区可视与可滚动；
 * - `'full'`：覆盖工作区主舞台的近全屏布局，便于样例批量编辑、长 Diff 对比与提交；
 * - 支持顶部把手上下拖拽与点击切换、右侧展开/收起按钮双保险，以及编译错误行号跳转。
 */
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import TestsPane from './TestsPane.vue'
import { t } from '../i18n/index.js'
import { monaco } from '../monaco-setup.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { setMobileJudgeSheet } from '../services/mobileNav.js'
import { workspace } from '../services/vfs/workspaceStore.js'

const DRAG_MOVE_SLOP = 6
const DRAG_COMMIT_THRESHOLD = 36
const MAX_CE_CHIPS = 4
const CE_FLASH_DURATION_MS = 1400
const CE_LINE_RE = /(?:^|[\s(])(?:[^:\s]+:)?(\d+)(?::(\d+))?:/gm
const PY_LINE_RE = /(?:^|[\s,])line\s+(\d+)/gim

const props = defineProps({
  /** 面板展开态：'collapsed' | 'half' | 'full' */
  state: { type: String, default: 'half' },
  /** 测试用例列表 */
  cases: { type: Array, default: () => [] },
  /** 是否正在运行评测 */
  running: { type: Boolean, default: false },
  /** 本轮最慢样例耗时（ms） */
  elapsed: { type: Number, default: 0 },
  /** 无法运行时的闸门文案 */
  runBlocked: { type: String, default: '' },
  /** 空态抓样提示对象 */
  notice: { type: Object, default: null },
  /** 是否显示提交按钮 */
  showSubmit: { type: Boolean, default: false },
  /** 是否正在提交 */
  submitting: { type: Boolean, default: false },
})

const emit = defineEmits([
  /** 添加样例 */
  'add',
  /** 删除样例 */
  'remove',
  /** 运行单条样例 */
  'run-one',
  /** 运行全部样例 */
  'run-all',
  /** 提交到 Codeforces */
  'submit',
  /** 切换半屏/全屏/收起状态 */
  'set-state',
  /** 收起评测面板 */
  'close',
])

const sheetRef = ref(null)
const isDragging = ref(false)
const dragDeltaY = ref(0)

let dragPointerId = null
let dragTouchOnly = false
let dragStartY = 0
let dragStartHeight = 0
let didDrag = false
let suppressNextClick = false

let ceFlashCollection = null
let ceFlashTimer = 0

function updateState(nextState) {
  setMobileJudgeSheet(nextState)
  emit('set-state', nextState)
  if (nextState === 'collapsed') emit('close')
}

const dragStyle = computed(() => {
  if (!isDragging.value || !didDrag) return null
  if (props.state === 'half' && dragStartHeight > 0) {
    const nextHeight = Math.max(140, Math.round(dragStartHeight - dragDeltaY.value))
    return { flexBasis: `${nextHeight}px` }
  }
  if (props.state === 'full') {
    const offset = Math.max(0, Math.round(dragDeltaY.value))
    return { transform: `translateY(${offset}px)` }
  }
  return null
})

function beginDrag(clientY, pointerId, touchOnly) {
  if (typeof clientY !== 'number' || Number.isNaN(clientY)) return
  dragPointerId = pointerId
  dragTouchOnly = touchOnly
  dragStartY = clientY
  dragStartHeight = sheetRef.value?.getBoundingClientRect?.().height ?? 0
  dragDeltaY.value = 0
  didDrag = false
  isDragging.value = true
}

function moveDrag(clientY) {
  if (!isDragging.value) return
  if (typeof clientY !== 'number' || Number.isNaN(clientY)) return
  const dy = clientY - dragStartY
  if (Math.abs(dy) >= DRAG_MOVE_SLOP) {
    didDrag = true
  }
  dragDeltaY.value = dy
}

function finishDrag(cancelled = false) {
  if (!isDragging.value) return
  const dy = dragDeltaY.value
  const wasDragged = didDrag

  isDragging.value = false
  dragDeltaY.value = 0
  dragPointerId = null
  dragTouchOnly = false
  didDrag = false

  if (!wasDragged) return
  suppressNextClick = true
  setTimeout(() => {
    suppressNextClick = false
  }, 0)

  if (cancelled) return
  if (props.state === 'half') {
    if (dy <= -DRAG_COMMIT_THRESHOLD) updateState('full')
    else if (dy >= DRAG_COMMIT_THRESHOLD) updateState('collapsed')
  } else if (props.state === 'full') {
    if (dy >= DRAG_COMMIT_THRESHOLD) updateState('half')
  }
}

function onHandlePointerDown(event) {
  if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return
  try {
    event.currentTarget?.setPointerCapture?.(event.pointerId)
  } catch {
    // 兼容不支持 pointer capture 的环境
  }
  beginDrag(event.clientY, event.pointerId ?? 'mouse', false)
}

function onHandlePointerMove(event) {
  if (!isDragging.value || dragTouchOnly) return
  if (dragPointerId !== null && event.pointerId !== undefined && event.pointerId !== dragPointerId) {
    return
  }
  moveDrag(event.clientY)
}

function onHandlePointerUp(event) {
  if (!isDragging.value || dragTouchOnly) return
  if (dragPointerId !== null && event.pointerId !== undefined && event.pointerId !== dragPointerId) {
    return
  }
  finishDrag(false)
}

function onHandlePointerCancel(event) {
  if (!isDragging.value || dragTouchOnly) return
  if (dragPointerId !== null && event.pointerId !== undefined && event.pointerId !== dragPointerId) {
    return
  }
  finishDrag(true)
}

function onHandleTouchStart(event) {
  if (isDragging.value) return
  const y = event.touches?.[0]?.clientY
  beginDrag(y, null, true)
}

function onHandleTouchMove(event) {
  if (!isDragging.value || !dragTouchOnly) return
  const y = event.touches?.[0]?.clientY
  moveDrag(y)
}

function onHandleTouchEnd() {
  if (!isDragging.value || !dragTouchOnly) return
  finishDrag(false)
}

function onHandleTouchCancel() {
  if (!isDragging.value || !dragTouchOnly) return
  finishDrag(true)
}

function onHandleClick() {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  updateState(props.state === 'full' ? 'half' : 'full')
}

const compileErrorLines = computed(() => {
  const entries = []
  const seen = new Set()
  for (const item of props.cases) {
    if (!item || item.stale) continue
    if (item.verdict !== 'CE' && item.status !== 'ce') continue
    const raw = String(item.detail ?? item.compileLog ?? '')
    if (!raw) continue

    CE_LINE_RE.lastIndex = 0
    let match
    while ((match = CE_LINE_RE.exec(raw)) !== null) {
      const line = Number(match[1])
      const col = match[2] ? Number(match[2]) : 1
      if (!Number.isFinite(line) || line < 1 || seen.has(line)) continue
      seen.add(line)
      entries.push({ line, col: Number.isFinite(col) && col >= 1 ? col : 1 })
      if (entries.length >= MAX_CE_CHIPS) return entries
    }

    if (!entries.length) {
      PY_LINE_RE.lastIndex = 0
      while ((match = PY_LINE_RE.exec(raw)) !== null) {
        const line = Number(match[1])
        if (!Number.isFinite(line) || line < 1 || seen.has(line)) continue
        seen.add(line)
        entries.push({ line, col: 1 })
        if (entries.length >= MAX_CE_CHIPS) return entries
      }
    }
  }
  return entries
})

function nextFrame() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve())
    } else {
      setTimeout(resolve, 16)
    }
  })
}

function findActiveCodeEditor() {
  const editors = monaco.editor.getEditors?.() ?? []
  if (!editors.length) return null
  const activeId = workspace.activeId
  const activeModel = activeId ? modelManager.getExistingModel(activeId) : null
  if (activeModel) {
    const byModel = editors.find((ed) => ed.getModel?.() === activeModel)
    if (byModel) return byModel
  }
  if (activeId) {
    const targetUri = `vfs://file/${activeId}`
    const byUri = editors.find((ed) => ed.getModel?.()?.uri?.toString?.() === targetUri)
    if (byUri) return byUri
  }
  return (
    editors.find((ed) => ed.getModel?.() && ed.getDomNode?.()?.offsetParent !== null) ||
    editors.find((ed) => ed.getModel?.()) ||
    editors[0]
  )
}

function clearCeFlash() {
  if (ceFlashTimer) {
    clearTimeout(ceFlashTimer)
    ceFlashTimer = 0
  }
  ceFlashCollection?.clear?.()
  ceFlashCollection = null
}

async function jumpToCompileError(entry) {
  if (!entry || !Number.isFinite(entry.line)) return
  if (props.state === 'full') {
    updateState('half')
  }
  await nextTick()
  await nextFrame()

  const targetEditor = findActiveCodeEditor()
  if (!targetEditor) return

  const model = targetEditor.getModel?.()
  const maxLine = model?.getLineCount?.() ?? entry.line
  const safeLine = Math.max(1, Math.min(entry.line, maxLine))
  const maxCol = model?.getLineMaxColumn?.(safeLine) ?? entry.col ?? 1
  const safeCol = Math.max(1, Math.min(entry.col || 1, maxCol))

  targetEditor.layout?.()
  targetEditor.revealLineInCenter?.(safeLine)
  targetEditor.setPosition?.({ lineNumber: safeLine, column: safeCol })
  targetEditor.setSelection?.({
    startLineNumber: safeLine,
    startColumn: safeCol,
    endLineNumber: safeLine,
    endColumn: safeCol,
  })

  if (typeof targetEditor.createDecorationsCollection === 'function' && monaco.Range) {
    clearCeFlash()
    ceFlashCollection = targetEditor.createDecorationsCollection([
      {
        range: new monaco.Range(safeLine, 1, safeLine, 1),
        options: {
          isWholeLine: true,
          className: 'mobile-ce-line-flash',
        },
      },
    ])
    ceFlashTimer = setTimeout(clearCeFlash, CE_FLASH_DURATION_MS)
  }
}

onBeforeUnmount(clearCeFlash)
</script>

<template>
  <section
    ref="sheetRef"
    class="mobile-judge-sheet"
    :class="{
      'is-full': state === 'full',
      'is-half': state === 'half',
      'is-dragging': isDragging,
    }"
    :style="dragStyle"
    :aria-label="t('tests.mobile.sheetLabel')"
  >
    <div class="mobile-judge-sheet__bar">
      <button
        type="button"
        class="mobile-judge-sheet__handle"
        :aria-label="t('tests.mobile.sheetDragHandle')"
        :title="t('tests.mobile.sheetDragHandle')"
        @pointerdown="onHandlePointerDown"
        @pointermove="onHandlePointerMove"
        @pointerup="onHandlePointerUp"
        @pointercancel="onHandlePointerCancel"
        @touchstart.passive="onHandleTouchStart"
        @touchmove.passive="onHandleTouchMove"
        @touchend="onHandleTouchEnd"
        @touchcancel="onHandleTouchCancel"
        @click="onHandleClick"
      >
        <span class="mobile-judge-sheet__pill"></span>
      </button>

      <div class="mobile-judge-sheet__controls">
        <button
          type="button"
          class="mobile-judge-sheet__ctrl"
          :aria-label="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFull')"
          :title="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFull')"
          @click="updateState(state === 'full' ? 'half' : 'full')"
        >
          <AppIcon :name="state === 'full' ? 'collapse' : 'expand'" :size="15" />
        </button>

        <button
          type="button"
          class="mobile-judge-sheet__ctrl"
          :aria-label="t('tests.mobile.collapseSheet')"
          :title="t('tests.mobile.collapseSheet')"
          @click="updateState('collapsed')"
        >
          <AppIcon name="close" :size="15" />
        </button>
      </div>
    </div>

    <div
      v-if="compileErrorLines.length"
      class="mobile-judge-sheet__ce"
      role="region"
      :aria-label="t('tests.mobile.compileErrorTitle')"
    >
      <span class="mobile-judge-sheet__ce-badge">
        {{ t('tests.mobile.compileErrorBadge') }}
      </span>
      <div class="mobile-judge-sheet__ce-chips">
        <button
          v-for="entry in compileErrorLines"
          :key="entry.line"
          type="button"
          class="mobile-judge-sheet__ce-chip"
          :title="t('tests.mobile.compileErrorJump', { line: entry.line })"
          :aria-label="t('tests.mobile.compileErrorJump', { line: entry.line })"
          @click="jumpToCompileError(entry)"
        >
          {{ t('tests.mobile.compileErrorLine', { line: entry.line }) }}
        </button>
      </div>
    </div>

    <div class="mobile-judge-sheet__body">
      <TestsPane
        mode="mobile-fullscreen"
        embedded
        class="mobile-tests-fullscreen"
        :cases="cases"
        :running="running"
        :elapsed="elapsed"
        :run-blocked="runBlocked"
        :notice="notice"
        :show-submit="showSubmit"
        :submitting="submitting"
        @add="emit('add')"
        @remove="emit('remove', $event)"
        @run-one="emit('run-one', $event)"
        @run-all="emit('run-all')"
        @submit="emit('submit')"
        @close="updateState('collapsed')"
      />
    </div>
  </section>
</template>

<style scoped>
.mobile-judge-sheet {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--bg-panel);
  border-radius: var(--island-radius);
  box-shadow: var(--island-ambient, none);
  overflow: hidden;
  z-index: 38;
  transition:
    flex-basis 180ms var(--ease-motion),
    transform 180ms var(--ease-motion);
}

.mobile-judge-sheet::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-rim, none);
}

.mobile-judge-sheet.is-half {
  position: static;
  order: 2;
  flex: 0 0 clamp(260px, 46dvh, 52dvh);
  width: 100%;
  max-height: calc(100% - var(--island-gap) - var(--workspace-pad) - env(safe-area-inset-bottom, 0px));
  margin: var(--island-gap) 0 calc(var(--workspace-pad) + env(safe-area-inset-bottom, 0px));
}

.mobile-judge-sheet.is-full {
  position: absolute;
  inset: var(--workspace-pad) var(--workspace-pad) calc(var(--workspace-pad) + env(safe-area-inset-bottom, 0px));
  z-index: 90;
  flex: none;
  height: auto;
  margin: 0;
  background: var(--bg-raised);
  box-shadow: var(--menu-shadow, var(--island-ambient, none));
}

.mobile-judge-sheet.is-dragging {
  transition: none;
}

.mobile-judge-sheet__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 36px;
  padding: 0 8px;
  background: var(--bg-panel-head);
  border-bottom: 1px solid var(--border-hairline);
  flex: 0 0 auto;
}

.mobile-judge-sheet__handle {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.mobile-judge-sheet__pill {
  width: 38px;
  height: 4px;
  border-radius: 4px;
  background: var(--border);
  transition:
    background-color 140ms var(--ease-fade),
    width 140ms var(--ease-motion);
}

.mobile-judge-sheet.is-dragging .mobile-judge-sheet__pill {
  width: 48px;
  background: var(--text-dim);
}

.mobile-judge-sheet__controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.mobile-judge-sheet__ctrl {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-judge-sheet__ctrl:hover {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-judge-sheet__ce {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  background: var(--fail-face);
  border-bottom: 1px solid var(--border-hairline);
}

.mobile-judge-sheet__ce-badge {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--fail) 20%, transparent);
  color: var(--fail);
  font-family: var(--mono-font);
  font-size: var(--font-size-badge);
  font-weight: 700;
  line-height: 1.4;
}

.mobile-judge-sheet__ce-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.mobile-judge-sheet__ce-chips::-webkit-scrollbar {
  display: none;
}

.mobile-judge-sheet__ce-chip {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--fail) 35%, transparent);
  border-radius: 4px;
  background: var(--bg-panel);
  color: var(--fail);
  font-size: var(--font-size-caption);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-judge-sheet__ce-chip:hover {
  background: color-mix(in srgb, var(--fail) 16%, var(--bg-panel));
}

.mobile-judge-sheet__body {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
</style>

<style>
.monaco-editor .mobile-ce-line-flash {
  background: color-mix(in srgb, var(--fail) 20%, transparent);
}
</style>
