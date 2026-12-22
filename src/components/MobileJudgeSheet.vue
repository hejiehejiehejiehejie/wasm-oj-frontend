<script setup>
/**
 * MobileJudgeSheet —— 移动端评测抽屉（收起悬浮胶囊 ↔ Antigravity 大圆角底部抽屉）。
 *
 * - `'collapsed'`：工作区底部悬浮的无边框单胶囊（42px，左右 12px，底距 10px + 安全区），
 *   胶囊下方铺 60px 向上羽化层；软键盘弹起时整体隐藏；点击或上滑 `>= 24px` 展开至 `'half'`；
 * - `'half'`（约 `46dvh`）/ `'full'`（`92dvh`）：Teleport 到 body 的满屏压暗遮罩 + 顶部 20px 大圆角抽屉，
 *   头部为「拖拽条独立一行 + 左圆钮（全屏/半屏）· 居中标题 · 右圆钮（×）」；点遮罩收起；
 * - 抽屉覆盖在编辑器之上，不再挤压编辑区；支持顶部拖拽/点击切换、CE 行号跳转。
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

const dragListeners = {
  pointerdown: onHandlePointerDown,
  pointermove: onHandlePointerMove,
  pointerup: onHandlePointerUp,
  pointercancel: onHandlePointerCancel,
  touchstart: onHandleTouchStart,
  touchmove: onHandleTouchMove,
  touchend: onHandleTouchEnd,
  touchcancel: onHandleTouchCancel,
  click: onHandleClick,
}

onBeforeUnmount(clearCeFlash)
</script>

<template>
  <!-- 收起态：悬浮单胶囊 + 底部短羽化（留在工作区内，随舞台转场一起位移） -->
  <section
    v-if="state === 'collapsed'"
    v-show="!keyboardUp"
    class="mobile-judge-sheet is-collapsed"
    :aria-label="t('tests.mobile.sheetLabel')"
  >
    <span class="mobile-judge-sheet__feather" aria-hidden="true"></span>
    <button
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
  </section>

  <!-- 展开态：Teleport 到 body 的满屏压暗遮罩 + 大圆角底部抽屉（half / full） -->
  <Teleport to="body">
    <Transition name="mobile-judge-scrim">
      <div
        v-if="state !== 'collapsed'"
        class="mobile-judge-scrim"
        aria-hidden="true"
        @click="updateState('collapsed')"
        @wheel.prevent
        @contextmenu.prevent
      ></div>
    </Transition>

    <Transition name="mobile-judge-drawer">
      <section
        v-if="state !== 'collapsed'"
        ref="sheetRef"
        class="mobile-judge-sheet"
        :class="[`is-${state}`, { 'is-dragging': isDragging }]"
        :style="dragStyle"
        role="dialog"
        aria-modal="true"
        :aria-label="t('tests.mobile.sheetLabel')"
        @click.stop
        @transitionend="onSheetTransitionEnd"
      >
        <div class="mobile-judge-sheet__top">
          <button
            type="button"
            class="mobile-judge-sheet__handle"
            :aria-label="t('tests.mobile.sheetDragHandle')"
            :title="t('tests.mobile.sheetDragHandle')"
            v-on="dragListeners"
          >
            <span class="mobile-judge-sheet__pill" aria-hidden="true"></span>
          </button>

          <div class="mobile-judge-sheet__bar">
            <button
              type="button"
              class="mobile-judge-sheet__ctrl"
              :aria-label="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFullscreen')"
              :title="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFullscreen')"
              @click="updateState(state === 'full' ? 'half' : 'full')"
            >
              <AppIcon :name="state === 'full' ? 'collapse' : 'expand'" :size="18" :stroke-width="2.25" />
            </button>

            <h2 class="mobile-judge-sheet__title" v-on="dragListeners">{{ t('tests.pane.title') }}</h2>

            <button
              type="button"
              class="mobile-judge-sheet__ctrl"
              :aria-label="t('tests.mobile.collapsePanel')"
              :title="t('tests.mobile.collapsePanel')"
              @click="updateState('collapsed')"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
                <path d="M6.5 6.5L17.5 17.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" />
                <path d="M17.5 6.5L6.5 17.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" />
              </svg>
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
      </section>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* ---- 收起态：悬浮无边框单胶囊（与顶栏三胶囊 / 大厅双胶囊同源质感） ---- */
.mobile-judge-sheet.is-collapsed {
  --peek-bg: color-mix(
    in srgb,
    color-mix(in srgb, var(--bg-panel-head) 78%, var(--bg-raised)) 80%,
    transparent
  );
  --peek-bg-active: color-mix(
    in srgb,
    color-mix(in srgb, var(--bg-panel-head) 45%, var(--bg-raised)) 88%,
    transparent
  );
  --peek-shadow: none;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 38;
  display: flex;
  padding: 0 max(12px, env(safe-area-inset-right, 0px)) calc(10px + env(safe-area-inset-bottom, 0px))
    max(12px, env(safe-area-inset-left, 0px));
  box-sizing: border-box;
  background: transparent;
  border: none;
  pointer-events: none;
}

:root[data-scheme='light'] .mobile-judge-sheet.is-collapsed {
  --peek-bg: color-mix(
    in srgb,
    color-mix(in srgb, var(--bg-control) 68%, var(--bg-control-hover)) 90%,
    transparent
  );
  --peek-bg-active: color-mix(in srgb, var(--bg-control-hover) 94%, transparent);
  --peek-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
}

/* 工作区在舞台转场时会给 .mobile-judge-sheet 加 position: relative；收起态必须始终浮在底部 */
.workspace .mobile-judge-sheet.is-collapsed[class] {
  position: absolute;
}

.mobile-judge-sheet__feather {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: calc(60px + env(safe-area-inset-bottom, 0px));
  pointer-events: none;
  background: linear-gradient(
    to top,
    color-mix(in srgb, var(--bg-editor-pane) 88%, transparent) 0%,
    color-mix(in srgb, var(--bg-editor-pane) 55%, transparent) 45%,
    color-mix(in srgb, var(--bg-editor-pane) 0%, transparent) 100%
  );
}

.mobile-judge-sheet__peek {
  position: relative;
  z-index: 1;
  pointer-events: auto;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: 1 1 auto;
  width: 100%;
  height: 42px;
  padding: 0 14px 0 16px;
  box-sizing: border-box;
  border: none;
  border-radius: 999px;
  background: var(--peek-bg);
  backdrop-filter: blur(12px);
  box-shadow: var(--peek-shadow);
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    transform 120ms var(--ease-motion);
}

:where(html.is-hoverable) .mobile-judge-sheet__peek:hover {
  background: var(--peek-bg-active);
}

.mobile-judge-sheet__peek:active {
  background: var(--peek-bg-active);
  transform: scale(0.985);
}

.mobile-judge-sheet__peek:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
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

/* ---- 展开态：压暗遮罩 + Antigravity 大圆角底部抽屉 ---- */
.mobile-judge-scrim {
  position: fixed;
  inset: 0;
  z-index: 124;
  background: var(--drawer-scrim);
  touch-action: none;
  overscroll-behavior: contain;
}

.mobile-judge-sheet:not(.is-collapsed) {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 125;
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  padding-bottom: env(safe-area-inset-bottom, 0px);
  box-sizing: border-box;
  border: none;
  border-radius: 20px 20px 0 0;
  background: var(--sheet-bg);
  box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.22);
  overflow: hidden;
  transition:
    height 220ms var(--ease-motion),
    transform 220ms var(--ease-motion);
}

/* 深色：与文件切换抽屉一致，用沉底的地面色（比代码画布更深）；浅色：白色浮起面 */
.mobile-judge-sheet:not(.is-collapsed) {
  --sheet-bg: var(--bg-ground);
}

:root[data-scheme='light'] .mobile-judge-sheet:not(.is-collapsed) {
  --sheet-bg: var(--bg-raised);
}

.mobile-judge-sheet.is-half {
  height: clamp(260px, 46dvh, 52dvh);
  max-height: calc(100dvh - 72px);
}

.mobile-judge-sheet.is-full {
  height: 92dvh;
  max-height: 92dvh;
}

.mobile-judge-sheet.is-dragging {
  transition: none;
}

.mobile-judge-scrim-enter-active {
  transition: opacity 260ms var(--ease-fade);
}

.mobile-judge-scrim-leave-active {
  transition: opacity 220ms var(--ease-fade);
}

.mobile-judge-scrim-enter-from,
.mobile-judge-scrim-leave-to {
  opacity: 0;
}

.mobile-judge-drawer-enter-active {
  transition: transform 280ms var(--ease-motion);
  will-change: transform;
}

.mobile-judge-drawer-leave-active {
  transition: transform 220ms var(--ease-motion);
  will-change: transform;
}

.mobile-judge-drawer-enter-from,
.mobile-judge-drawer-leave-to {
  transform: translateY(100%);
}

.mobile-judge-sheet__top {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
}

/* 独立拖拽条区：居中短圆角条，上下留白，不与标题 / 按钮同行 */
.mobile-judge-sheet__handle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 22px;
  padding: 10px 0 4px;
  box-sizing: border-box;
  border: none;
  background: transparent;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.mobile-judge-sheet__pill {
  width: 36px;
  height: 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text-dim) 34%, transparent);
  pointer-events: none;
  transition:
    background-color 140ms var(--ease-fade),
    width 140ms var(--ease-motion);
}

.mobile-judge-sheet.is-dragging .mobile-judge-sheet__pill {
  width: 44px;
  background: color-mix(in srgb, var(--text-dim) 56%, transparent);
}

/* 对称单行标题栏：左 圆形全屏/半屏钮 · 中 居中标题 · 右 圆形 × 关闭钮 */
.mobile-judge-sheet__bar {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) 36px;
  align-items: center;
  gap: 8px;
  padding: 4px 16px 12px;
}

.mobile-judge-sheet__title {
  margin: 0;
  font-family: var(--font-sans, system-ui);
  font-size: 16.5px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--text);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  touch-action: none;
  user-select: none;
}

.mobile-judge-sheet__ctrl {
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
  transition:
    background-color 140ms var(--ease-fade),
    transform 120ms var(--ease-motion);
}

html[data-scheme='light'] .mobile-judge-sheet__ctrl {
  background: color-mix(in srgb, var(--text) 8%, transparent);
}

:where(html.is-hoverable) .mobile-judge-sheet__ctrl:hover,
.mobile-judge-sheet__ctrl:active {
  background: var(--bg-control-hover);
  color: var(--text);
}

html[data-scheme='light']:where(html.is-hoverable) .mobile-judge-sheet__ctrl:hover,
html[data-scheme='light'] .mobile-judge-sheet__ctrl:active {
  background: color-mix(in srgb, var(--text) 14%, transparent);
}

.mobile-judge-sheet__ctrl:active {
  transform: scale(0.94);
}

.mobile-judge-sheet__ctrl:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.mobile-judge-sheet__ce {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 14px 8px;
  padding: 6px 12px;
  border-radius: 10px;
  background: var(--fail-face);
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
  border: none;
  border-radius: 6px;
  background: color-mix(in srgb, var(--fail) 14%, transparent);
  color: var(--fail);
  font-size: var(--font-size-caption);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-judge-sheet__ce-chip:hover {
  background: color-mix(in srgb, var(--fail) 22%, transparent);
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
  .mobile-judge-sheet__peek,
  .mobile-judge-scrim-enter-active,
  .mobile-judge-scrim-leave-active,
  .mobile-judge-drawer-enter-active,
  .mobile-judge-drawer-leave-active {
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
