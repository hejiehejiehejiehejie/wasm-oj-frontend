<script setup>
/**
 * MobileJudgeSheet —— 移动端连续贴底评测抽屉（Level 2 Peek Bar ↔ Level 3 Bottom Sheet）。
 *
 * 单一连续容器贯穿三态：
 * - `'collapsed'`（Peek Bar 露头态）：作为 `.workspace` 纵向 Flex 底部兄弟项贴底露头
 *   （`40px + env(safe-area-inset-bottom)`），展示状态指示点、评测摘要与轻量上箭头；
 *   当软键盘弹起（`keyboardUp === true`）时整条自动隐藏让位；点击或上滑 `>= 24px` 展开至 `'half'`；
 * - `'half'`（约 `46dvh`）：作为 `.workspace` 纵向 Flex 底部兄弟项，为上方代码区保留可视与滚动空间；
 * - `'full'`（`92dvh`）：全宽覆盖工作区主舞台，便于样例编辑、长 Diff 对比与提交；
 * - 支持顶部把手拖拽/点击切换、右侧切换/收起按钮双保险、CE 行号跳转以及过渡后编辑器 `layout()` 同步。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import TestsPane from './TestsPane.vue'
import { t } from '../i18n/index.js'
import { monaco } from '../monaco-setup.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { setMobileJudgeSheet } from '../services/mobileNav.js'
import { workspace } from '../services/vfs/workspaceStore.js'

const SWIPE_UP_THRESHOLD = 24
const DRAG_MOVE_SLOP = 6
const DRAG_COMMIT_THRESHOLD = 36
const MAX_CE_CHIPS = 4
const CE_FLASH_DURATION_MS = 1400
const CE_LINE_RE = /(?:^|[\s(])(?:[^:\s]+:)?(\d+)(?::(\d+))?:/gm
const PY_LINE_RE = /(?:^|[\s,])line\s+(\d+)/gim

const props = defineProps({
  /** 面板展开态：'collapsed' | 'half' | 'full' */
  state: { type: String, default: 'collapsed' },
  /** 软键盘是否弹起（collapsed 态下隐藏露头条，避免与 TouchAccessoryBar 重叠） */
  keyboardUp: { type: Boolean, default: false },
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

let swipeStartY = null
let swipeSource = ''
let swipeTriggered = false
let suppressPeekClick = false

let ceFlashCollection = null
let ceFlashTimer = 0

function updateState(nextState) {
  setMobileJudgeSheet(nextState)
  emit('set-state', nextState)
  if (nextState === 'collapsed') emit('close')
}

const hasCompileError = computed(() =>
  props.cases.some(
    (item) => item && !item.stale && (item.verdict === 'CE' || item.status === 'ce'),
  ),
)

const peekSummary = computed(() => {
  const total = props.cases.length
  if (props.running) {
    return { tone: 'info', text: t('tests.mobile.running'), ce: false }
  }
  if (!total) {
    return { tone: 'idle', text: t('tests.mobile.viewCases'), ce: false }
  }
  if (hasCompileError.value) {
    return { tone: 'fail', text: t('tests.mobile.compileErrorTitle'), ce: true }
  }

  let passed = 0
  let hasError = false
  let hasWarn = false
  let hasFailed = false
  let hasStale = false
  for (const item of props.cases) {
    if (!item) continue
    if (item.stale) {
      hasStale = true
      continue
    }
    const verdict = item.verdict
    if (item.status === 'passed' || verdict === 'AC') {
      passed += 1
    } else if (item.status === 'error' || verdict === 'RE' || verdict === 'ERR') {
      if (verdict === 'TLE' || verdict === 'MLE') hasWarn = true
      else hasError = true
    } else if (item.status === 'failed' || verdict === 'WA') {
      hasFailed = true
    }
  }

  let tone = 'idle'
  if (hasError || ((hasFailed || hasWarn) && passed === 0)) {
    tone = 'fail'
  } else if (passed === total && !hasStale) {
    tone = 'ok'
  } else if (passed > 0 || hasFailed || hasWarn || hasStale) {
    tone = 'warn'
  }

  return {
    tone,
    text: t('tests.mobile.caseSummary', { passed, total }),
    ce: false,
  }
})

function startSwipe(y, source) {
  if (typeof y !== 'number' || Number.isNaN(y)) return
  swipeStartY = y
  swipeSource = source
  swipeTriggered = false
}

function moveSwipe(y, source) {
  if (swipeStartY === null || swipeSource !== source || swipeTriggered) return
  if (typeof y !== 'number' || Number.isNaN(y)) return
  if (swipeStartY - y >= SWIPE_UP_THRESHOLD) {
    swipeTriggered = true
    suppressPeekClick = true
    swipeStartY = null
    swipeSource = ''
    updateState('half')
  }
}

function endSwipe(source) {
  if (swipeSource !== source) return
  swipeStartY = null
  swipeSource = ''
  if (swipeTriggered) {
    swipeTriggered = false
    setTimeout(() => {
      suppressPeekClick = false
    }, 0)
  }
}

function onPeekPointerDown(event) {
  if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return
  startSwipe(event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onPeekPointerMove(event) {
  moveSwipe(event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onPeekPointerEnd(event) {
  endSwipe(`p:${event.pointerId ?? '0'}`)
}

function onPeekTouchStart(event) {
  if (swipeStartY !== null) return
  const y = event.touches?.[0]?.clientY
  startSwipe(y, 'touch')
}

function onPeekTouchMove(event) {
  const y = event.touches?.[0]?.clientY
  moveSwipe(y, 'touch')
}

function onPeekTouchEnd() {
  endSwipe('touch')
}

function onPeekClick() {
  if (suppressPeekClick) {
    suppressPeekClick = false
    return
  }
  updateState('half')
}

const dragStyle = computed(() => {
  if (!isDragging.value || !didDrag) return null
  if (props.state === 'half' && dragStartHeight > 0) {
    const nextHeight = Math.max(40, Math.round(dragStartHeight - dragDeltaY.value))
    return { flexBasis: `${nextHeight}px`, height: `${nextHeight}px` }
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

  if (cancelled) {
    nextTick().then(nextFrame).then(relayoutEditors)
    return
  }
  if (props.state === 'half') {
    if (dy <= -DRAG_COMMIT_THRESHOLD) updateState('full')
    else if (dy >= DRAG_COMMIT_THRESHOLD) updateState('collapsed')
    else nextTick().then(nextFrame).then(relayoutEditors)
  } else if (props.state === 'full') {
    if (dy >= DRAG_COMMIT_THRESHOLD) updateState('half')
    else nextTick().then(nextFrame).then(relayoutEditors)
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

function relayoutEditors() {
  const editors = monaco.editor.getEditors?.() ?? []
  if (!editors.length) return
  const active = findActiveCodeEditor()
  if (active) active.layout?.()
  for (const ed of editors) {
    if (ed !== active && ed?.getDomNode?.()?.offsetParent !== null) {
      ed?.layout?.()
    }
  }
}

function onSheetTransitionEnd(event) {
  if (event.target !== sheetRef.value) return
  if (
    event.propertyName === 'flex-basis' ||
    event.propertyName === 'height' ||
    event.propertyName === 'transform'
  ) {
    relayoutEditors()
  }
}

watch(
  () => props.state,
  async () => {
    isDragging.value = false
    dragDeltaY.value = 0
    dragPointerId = null
    dragTouchOnly = false
    didDrag = false
    swipeStartY = null
    swipeSource = ''
    swipeTriggered = false
    await nextTick()
    await nextFrame()
    relayoutEditors()
  },
)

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
    v-show="!(state === 'collapsed' && keyboardUp)"
    ref="sheetRef"
    class="mobile-judge-sheet"
    :class="[
      `is-${state}`,
      { 'is-dragging': isDragging },
    ]"
    :style="dragStyle"
    :aria-label="t('tests.mobile.sheetLabel')"
    @transitionend="onSheetTransitionEnd"
  >
    <button
      v-if="state === 'collapsed'"
      type="button"
      class="mobile-judge-sheet__peek"
      :aria-label="t('tests.mobile.peekOpen')"
      :title="t('tests.mobile.peekOpen')"
      @pointerdown="onPeekPointerDown"
      @pointermove="onPeekPointerMove"
      @pointerup="onPeekPointerEnd"
      @pointercancel="onPeekPointerEnd"
      @touchstart.passive="onPeekTouchStart"
      @touchmove.passive="onPeekTouchMove"
      @touchend="onPeekTouchEnd"
      @touchcancel="onPeekTouchEnd"
      @click="onPeekClick"
    >
      <span class="mobile-judge-sheet__peek-left">
        <AppIcon
          name="cases"
          :size="16"
          :stroke-width="2.2"
          class="mobile-judge-sheet__peek-icon"
          :class="`is-${peekSummary.tone}`"
        />
        <span class="mobile-judge-sheet__peek-text">{{ peekSummary.text }}</span>
      </span>
      <span class="mobile-judge-sheet__peek-arrow" aria-hidden="true">
        <AppIcon name="chevron" :size="17" :stroke-width="2.25" />
      </span>
    </button>

    <template v-else>
      <div class="mobile-judge-sheet__bar">
        <span class="mobile-judge-sheet__pill" aria-hidden="true"></span>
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
          <span class="mobile-judge-sheet__title">{{ t('tests.pane.title') }}</span>
          <span
            v-if="cases.length || running"
            class="mobile-judge-sheet__status"
            :class="`is-${peekSummary.tone}`"
          >
            {{ peekSummary.text }}
          </span>
        </button>

        <div class="mobile-judge-sheet__controls">
          <button
            type="button"
            class="mobile-judge-sheet__ctrl"
            :aria-label="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFullscreen')"
            :title="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFullscreen')"
            @click="updateState(state === 'full' ? 'half' : 'full')"
          >
            <AppIcon :name="state === 'full' ? 'collapse' : 'expand'" :size="18" :stroke-width="2.25" />
          </button>

          <button
            type="button"
            class="mobile-judge-sheet__ctrl"
            :aria-label="t('tests.mobile.collapsePanel')"
            :title="t('tests.mobile.collapsePanel')"
            @click="updateState('collapsed')"
          >
            <AppIcon name="close" :size="18" :stroke-width="2.25" />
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
          :embedded="true"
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
    </template>
  </section>
</template>

<style scoped>
.mobile-judge-sheet {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  margin: 0;
  padding-bottom: env(safe-area-inset-bottom, 0px);
  box-sizing: border-box;
  background: var(--bg-panel);
  border-top: 1px solid var(--border-soft);
  border-right: none;
  border-bottom: none;
  border-left: none;
  border-radius: 0;
  overflow: hidden;
  z-index: 38;
  transition:
    flex-basis 200ms var(--ease-motion),
    height 200ms var(--ease-motion),
    transform 200ms var(--ease-motion),
    background-color 180ms var(--ease-fade);
}

.mobile-judge-sheet.is-collapsed {
  position: static;
  order: 2;
  flex: 0 0 auto;
  border-top-color: var(--border-hairline);
  box-shadow: none;
}

.mobile-judge-sheet.is-half {
  position: static;
  order: 2;
  flex: 0 0 clamp(260px, 46dvh, 52dvh);
  height: clamp(260px, 46dvh, 52dvh);
  max-height: calc(100% - 44px);
  box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.22);
}

.mobile-judge-sheet.is-full {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 92dvh;
  max-height: 92dvh;
  z-index: 90;
  flex: none;
  background: var(--bg-raised);
  box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.22);
}

.mobile-judge-sheet.is-dragging {
  transition: none;
}

.mobile-judge-sheet__peek {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: 0 0 auto;
  width: 100%;
  height: 40px;
  padding: 0 14px;
  box-sizing: border-box;
  border: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .mobile-judge-sheet__peek:hover {
  background: var(--bg-hover-soft);
}

.mobile-judge-sheet__peek:active {
  background: var(--bg-hover);
}

.mobile-judge-sheet__peek-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}

.mobile-judge-sheet__peek-icon {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.mobile-judge-sheet__peek-icon.is-ok {
  color: var(--ok);
}

.mobile-judge-sheet__peek-icon.is-warn {
  color: var(--warn);
}

.mobile-judge-sheet__peek-icon.is-fail {
  color: var(--fail);
}

.mobile-judge-sheet__peek-icon.is-info {
  color: var(--info);
  animation: mobile-sheet-pulse 1.2s ease-in-out infinite;
}

.mobile-judge-sheet__peek-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-body);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.mobile-judge-sheet__peek-arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  color: var(--text-dim);
  transform: rotate(180deg);
}

.mobile-judge-sheet__bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 44px;
  padding: 6px 8px 0 14px;
  box-sizing: border-box;
  background: transparent;
  flex: 0 0 44px;
}

.mobile-judge-sheet__handle {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.mobile-judge-sheet__pill {
  position: absolute;
  top: 5px;
  left: 50%;
  transform: translateX(-50%);
  width: 32px;
  height: 3px;
  border-radius: 4px;
  background: var(--border);
  pointer-events: none;
  transition:
    background-color 140ms var(--ease-fade),
    width 140ms var(--ease-motion);
}

.mobile-judge-sheet.is-dragging .mobile-judge-sheet__pill {
  width: 44px;
  background: var(--text-dim);
}

.mobile-judge-sheet__title {
  flex: 0 0 auto;
  font-family: var(--font-sans, system-ui);
  font-size: var(--font-size-body);
  font-weight: 600;
  line-height: 1.2;
  color: var(--text);
  white-space: nowrap;
}

.mobile-judge-sheet__status {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-caption);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  color: var(--text-dim);
}

.mobile-judge-sheet__status.is-ok {
  color: var(--ok);
}

.mobile-judge-sheet__status.is-warn {
  color: var(--warn);
}

.mobile-judge-sheet__status.is-fail {
  color: var(--fail);
}

.mobile-judge-sheet__status.is-info {
  color: var(--info);
}

.mobile-judge-sheet__controls {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.mobile-judge-sheet__ctrl {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-judge-sheet__ctrl:hover,
.mobile-judge-sheet__ctrl:active {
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
  border-top: 1px solid var(--border-hairline);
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

@keyframes mobile-sheet-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mobile-judge-sheet,
  .mobile-judge-sheet__pill,
  .mobile-judge-sheet__peek {
    transition: none;
  }

  .mobile-judge-sheet__peek-icon.is-info {
    animation: none;
  }
}
</style>

<style>
.monaco-editor .mobile-ce-line-flash {
  background: color-mix(in srgb, var(--fail) 20%, transparent);
}
</style>
