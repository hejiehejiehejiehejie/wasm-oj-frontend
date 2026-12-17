<script setup>
/**
 * 一条样例的正文（卡片流专用）：输入迷你编辑器 + 期望 / 实际输出对比卡。
 *
 * 【与分项标签（TestCaseBodyPane.vue）的关系】
 * 视觉语言与分项标签保持同一套「迷你编辑器」体系：
 *   - 相对暗槽 `--bg-field` + 1px `--io-card-line` 微缝 + 6px 同心圆角；
 *   - 26px `--io-head-bg` 微亮顶条（中文/本地化标题 + 行数统计 + 复制/粘贴/清空或誊写/复制工具）；
 *   - 24px 等宽行号槽（`--io-gutter`）与行级 WA 差异高亮（`--diff-line-bg` + `--diff-line-bar`）。
 *
 * 【针对卡片流的适配】
 *   1. 多张卡片纵向堆叠，不抢占 100% 视口高度，也不放可拖拽横/竖分隔条 ——
 *      输入框沿用 `autoGrow`（上限 `MAX_IO_HEIGHT = 320`），输出区上限 `360px`；
 *   2. 卡片头栏（TestCaseCard.vue）已经承载「样例 N + 判定微胶囊 + 耗时」，
 *      所以实际输出顶条不再重复画判定与耗时，保持信息只说一次；
 *   3. 响应式三档按 `.cases` 容器宽自动切换：
 *      - ≤22.5rem（窄侧栏 / 手机）：输入在上，输出对比卡内期望 / 实际上下堆叠，誊写箭头转 90° 朝上；
 *      - 22.5rem..56rem（常规侧栏 / 纵向评测岛）：输入在上，输出对比卡内期望 | 实际并排共框；
 *      - ≥56rem（底部横跨宽岛）：输入 | 期望 | 实际三张独立迷你编辑器并排（未运行时两列）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ContextMenu from './ContextMenu.vue'
import { locale, t } from '../i18n/index.js'
import { px, uiScale } from '../composables/useUiScale.js'
import { DEFAULT_CHECKER_ID } from '../services/checkers.js'
import { caseStampTone } from '../services/caseSummary.js'
import { editorSettings } from '../services/editorSettings.js'
import { notify } from '../services/notifications.js'
import { diffOutput, markSegments } from '../services/outputDiff.js'

const props = defineProps({
  testCase: { type: Object, required: true },
  /** 正在运行：整块正文锁定（输入框不可编辑、写入 / 清空 / 粘贴按钮按下不响） */
  locked: Boolean,
})

// 正文直接改用例对象本身：用例记录活在 App 的 `testCases` 里，
// 每个字段一条双向绑定就够了，不需要 emit 回写。
function field(name) {
  return computed({
    get: () => props.testCase[name],
    set: (value) => {
      props.testCase[name] = value
      if (props.testCase.status !== 'idle' && props.testCase.status !== 'running') {
        props.testCase.stale = true
      }
    },
  })
}

const input = field('input')
const expectedOutput = field('expectedOutput')

// ---------- 超长样例：截断显示 ----------
// 与 TestCaseBodyPane 共用同一套阈值与标记口径：超过阈值只渲染前缀 + 省略行，真值不动。
const IO_PREVIEW_TRIGGER = 6000
const IO_PREVIEW_CHARS = 4000
const MARKER_SEED = '\n\n……'
const MARKER_KEY = '……'

const inputId = computed(() => `case-${props.testCase.id}-input`)
const expectedId = computed(() => `case-${props.testCase.id}-expected`)

const isLong = (value) => typeof value === 'string' && value.length > IO_PREVIEW_TRIGGER

const fmt = (n) => n.toLocaleString(locale.value)

function previewBody(value) {
  const head = value.slice(0, IO_PREVIEW_CHARS)
  const cut = head.lastIndexOf('\n')
  return cut > 0 ? head.slice(0, cut) : head
}

const inputLong = computed(() => isLong(props.testCase.input))
const expectedLong = computed(() => isLong(props.testCase.expectedOutput))

const inputHidden = ref(0)
const expectedHidden = ref(0)

const hiddenOf = (value) => (isLong(value) ? value.length - previewBody(value).length : 0)

watch(
  inputLong,
  (long) => {
    inputHidden.value = long ? hiddenOf(props.testCase.input) : 0
  },
  { immediate: true },
)
watch(
  expectedLong,
  (long) => {
    expectedHidden.value = long ? hiddenOf(props.testCase.expectedOutput) : 0
  },
  { immediate: true },
)

function displayOf(fullRef, longRef, hiddenRef) {
  return computed(() => {
    const value = fullRef.value
    const hidden = hiddenRef.value
    if (!longRef.value || hidden <= 0 || value.length < hidden) return value
    return value.slice(0, value.length - hidden) + MARKER_SEED
  })
}

const inputDisplay = displayOf(input, inputLong, inputHidden)
const expectedDisplay = displayOf(expectedOutput, expectedLong, expectedHidden)

function commitEdit(fullRef, hiddenRef, raw) {
  const hidden = hiddenRef.value
  if (hidden <= 0) {
    fullRef.value = raw
    return
  }
  const at = raw.indexOf(MARKER_SEED)
  if (at < 0) {
    fullRef.value = raw
    hiddenRef.value = hiddenOf(raw)
    return
  }
  fullRef.value = raw.slice(0, at) + fullRef.value.slice(fullRef.value.length - hidden)
}

const inputModel = computed({
  get: () => inputDisplay.value,
  set: (raw) => commitEdit(input, inputHidden, raw),
})
const expectedModel = computed({
  get: () => expectedDisplay.value,
  set: (raw) => commitEdit(expectedOutput, expectedHidden, raw),
})

// ---------- 行号槽与行数统计 ----------
function lineCountOf(text) {
  return String(text ?? '').split('\n').length
}

const inputLineCount = computed(() => lineCountOf(inputDisplay.value))
const expectedLineCount = computed(() => lineCountOf(expectedDisplay.value))
const inputGutterLines = computed(() =>
  Array.from({ length: inputLineCount.value }, (_, i) => i + 1),
)
const expectedGutterLines = computed(() =>
  Array.from({ length: expectedLineCount.value }, (_, i) => i + 1),
)

const inputGutterEl = ref(null)
const expectedGutterEl = ref(null)
const expectedViewEl = ref(null)

/** 行号槽与正文同步滚动；空态固定停在第一行 */
function syncGutter(event, which) {
  const el = which === 'input' ? inputGutterEl.value : expectedGutterEl.value
  if (el) el.scrollTop = event.target.scrollTop
}

// ---------- 高度自适应（卡片流上限 320px） ----------
const MAX_IO_HEIGHT = 320
const inputEl = ref(null)
const expectedEl = ref(null)

function autoGrow(el) {
  if (!el) return
  if (!el.scrollHeight) return
  const cs = getComputedStyle(el)
  const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
  el.style.height = 'auto'
  const full = el.scrollHeight + border
  const cap = px(MAX_IO_HEIGHT)
  el.style.height = `${Math.min(full, cap)}px`
  el.style.overflowY = full > cap ? 'auto' : 'hidden'
}

function syncHeight() {
  autoGrow(inputEl.value)
  autoGrow(expectedEl.value)
}

watch([inputModel, expectedModel], syncHeight, { flush: 'post' })
watch(uiScale, syncHeight, { flush: 'post' })

let growObserver = null
let lastGrownWidth = 0
onMounted(() => {
  syncHeight()
  growObserver = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width ?? 0
    if (width === lastGrownWidth) return
    lastGrownWidth = width
    if (width > 0) syncHeight()
  })
  if (inputEl.value) growObserver.observe(inputEl.value)
})
onBeforeUnmount(() => growObserver?.disconnect())

// ---------- 实际输出与行级差异 ----------
/**
 * 系统说明（detail）：评测补的，不是程序自己打的输出 —— CE / TLE / MLE / RE / ERR 都算。
 * 它不占行号槽，统一 12px / 1.5，颜色跟判定结果走（见 CSS 的 data-tone）；
 * 没有对应判定时（运行中 / 空闲 / 结论过期）与「输出为空」同灰（--io-empty）。
 */
const systemDetail = computed(() => String(props.testCase.detail ?? '').trim())

/** 说明行的语义档：直接沿用徽标 / 状态点的那一套，不另造色 */
const detailTone = computed(() =>
  props.testCase.status === 'running' ? '' : caseStampTone(props.testCase),
)

/** 框里渲染的正文只有 stdout，决定行号与截断 */
const outputText = computed(() => {
  const { actualOutput } = props.testCase
  return [actualOutput].filter((part) => part && part.trim()).join('\n')
})

/** 「复制输出」仍带上系统说明：用户复制的是框里看到的全部内容 */
const fullOutputText = computed(() => {
  const { actualOutput, detail } = props.testCase
  return [actualOutput, detail].filter((part) => part && part.trim()).join('\n')
})

/** 有可显示的内容（正文或系统说明）：占位提示只在两者都空时出现 */
const hasOutput = computed(() => Boolean(outputText.value || systemDetail.value))

const showActual = computed(() => props.testCase.status !== 'idle')
const actualPlaceholder = computed(() =>
  props.testCase.status === 'running' ? t('tests.card.running') : t('tests.card.emptyOutput'),
)

const outputView = computed(() => {
  const text = outputText.value
  if (!isLong(text)) return { long: false, text, hidden: '' }
  const body = previewBody(text)
  return { long: true, text: `${body}${MARKER_SEED}`, hidden: fmt(text.length - body.length) }
})

const checkerId = computed(() => props.testCase.checker || DEFAULT_CHECKER_ID)

const diffMarks = computed(() => {
  const record = props.testCase
  if (record.status !== 'failed') return null
  if (!editorSettings.value.diffHighlights) return null
  return diffOutput(record.actualOutput ?? '', record.expectedOutput ?? '', checkerId.value)
})

function shownLength(text, truncated) {
  return truncated ? Math.max(0, text.length - MARKER_SEED.length) : text.length
}

const actualSegments = computed(() => {
  const marks = diffMarks.value?.got
  if (!marks?.length) return null
  const view = outputView.value
  return markSegments(view.text, marks, shownLength(view.text, view.long))
})

const expectedSegments = computed(() => {
  const marks = diffMarks.value?.want
  if (!marks?.length) return null
  const text = expectedDisplay.value
  return markSegments(text, marks, shownLength(text, expectedHidden.value > 0))
})

/**
 * ACTUAL 行视图（与分项标签同口径）：逐逻辑行渲染，行号与正文共用一行；
 * WA 时仅给与期望不符的逻辑行铺浅红底 + 行首 2px 指示条，正文保持常规代码色。
 */
const actualLines = computed(() => {
  const view = outputView.value
  if (!view.text) return []
  const cap = shownLength(view.text, view.long)
  const marks = (diffMarks.value?.got ?? []).filter((m) => m.from < cap)
  const segments = actualSegments.value ?? [{ text: view.text }]
  const rows = []
  let row = { no: 1, text: '', segments: [] }
  for (const seg of segments) {
    String(seg.text)
      .split('\n')
      .forEach((part, i) => {
        if (i > 0) {
          rows.push(row)
          row = { no: rows.length + 1, text: '', segments: [] }
        }
        if (!part) return
        row.text += part
        row.segments.push({ text: part, kind: seg.kind, pair: seg.pair, quiet: seg.quiet })
      })
  }
  rows.push(row)
  let offset = 0
  return rows.map((line) => {
    const start = offset
    const end = start + line.text.length
    offset = end + 1
    const mismatch = marks.some((m) => m.from < (line.text.length ? end : end + 1) && m.to > start)
    return { ...line, mismatch }
  })
})

const hoverPair = ref(-1)

function onMarkOver(event) {
  const hit = event.target instanceof Element ? event.target.closest('[data-pair]') : null
  hoverPair.value = hit ? Number(hit.getAttribute('data-pair')) : -1
}

function markClass(seg) {
  if (!seg.kind) return null
  return ['mk', `mk--${seg.kind}`, { 'mk--quiet': seg.quiet, 'is-lit': seg.pair === hoverPair.value }]
}

const editingExpected = ref(false)

function openExpectedEditor() {
  if (props.locked) return
  editingExpected.value = true
  nextTick(() => {
    autoGrow(expectedEl.value)
    const el = expectedEl.value
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
}

const expectedInView = computed(() => Boolean(expectedSegments.value) && !editingExpected.value)

watch(expectedInView, syncHeight, { flush: 'post' })

function editExpected(event) {
  const picked = String(window.getSelection() ?? '').trim()
  if (picked) return
  event?.preventDefault()
  openExpectedEditor()
}

function editExpectedByKey(event) {
  event?.preventDefault()
  openExpectedEditor()
}

// ---------- 复制 / 粘贴 / 清空 / 誊写期望 ----------
async function copyText(text) {
  if (!text) return
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      /* 没授权 / 文档失焦：落到临时 textarea 兜底 */
    }
  }
  const previous = document.activeElement
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.readOnly = true
  textarea.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;'
  document.body.appendChild(textarea)
  try {
    textarea.focus()
    textarea.setSelectionRange(0, text.length)
    document.execCommand('copy')
  } catch {
    /* 已无其它回退通道 */
  } finally {
    textarea.remove()
    if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body) {
      previous.focus({ preventScroll: true })
    }
  }
}

const copyOutput = () => copyText(fullOutputText.value)

const boxMenu = ref(null)

function textareaSelection(el) {
  if (!el || el.selectionStart === el.selectionEnd) return null
  return { start: el.selectionStart, end: el.selectionEnd }
}

function preSelection(el) {
  const sel = window.getSelection()
  if (!el || !sel || !sel.rangeCount || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null
  const head = document.createRange()
  head.selectNodeContents(el)
  head.setEnd(range.startContainer, range.startOffset)
  const start = head.toString().length
  return { start, end: start + range.toString().length }
}

function onBoxContextMenu(event, target) {
  event.preventDefault()
  const el = event.currentTarget
  boxMenu.value = {
    x: event.clientX,
    y: event.clientY,
    target,
    selection:
      target === 'expected' && expectedInView.value ? preSelection(el) : textareaSelection(el),
    display: target === 'input' ? inputDisplay.value : expectedDisplay.value,
    full: (target === 'input' ? props.testCase.input : props.testCase.expectedOutput) ?? '',
  }
}

const boxMenuItems = computed(() => {
  const m = boxMenu.value
  if (!m) return []
  const picked = m.selection ? m.display.slice(m.selection.start, m.selection.end) : ''
  return [
    { id: 'copy', label: t('tests.card.copy'), disabled: !picked && !m.full },
    { id: 'paste', label: t('tests.card.paste'), disabled: props.locked },
  ]
})

function copyFromBox(m) {
  const picked = m.selection ? m.display.slice(m.selection.start, m.selection.end) : ''
  copyText(!picked || picked.includes(MARKER_KEY) ? m.full : picked)
}

async function readClipboardText() {
  try {
    const text = await navigator.clipboard?.readText?.()
    return typeof text === 'string' ? text : ''
  } catch {
    return ''
  }
}

function applyPaste(el, text, selection) {
  if (!el) return
  const value = el.value
  const start = selection ? selection.start : 0
  const end = selection ? selection.end : value.length
  const caret = start + text.length
  el.focus({ preventScroll: true })
  el.setSelectionRange(start, end)
  let inserted = false
  try {
    inserted = document.execCommand('insertText', false, text)
  } catch {
    inserted = false
  }
  if (!inserted) {
    el.value = value.slice(0, start) + text + value.slice(end)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  nextTick(() => {
    el.focus({ preventScroll: true })
    el.setSelectionRange(caret, caret)
  })
}

async function pasteIntoBox(m) {
  if (props.locked) return
  const text = await readClipboardText()
  if (!text) {
    notify({
      type: 'warning',
      title: t('app.editorMenu.pasteBlockedTitle'),
      message: t('app.editorMenu.pasteBlockedBody'),
      duration: 4000,
    })
    return
  }
  if (m.target === 'input') {
    applyPaste(inputEl.value, text, m.selection)
    return
  }
  if (expectedInView.value) {
    openExpectedEditor()
    await nextTick()
  }
  applyPaste(expectedEl.value, text, m.selection)
}

function onBoxMenuSelect(id) {
  const m = boxMenu.value
  boxMenu.value = null
  if (id === 'copy') copyFromBox(m)
  else if (id === 'paste') void pasteIntoBox(m)
}

/** 顶条粘贴：插到当前光标 / 选区处（与分项标签同口径） */
async function pasteIntoField(which) {
  if (props.locked) return
  if (which === 'expected' && expectedInView.value) {
    openExpectedEditor()
    await nextTick()
  }
  const el = which === 'input' ? inputEl.value : expectedEl.value
  if (!el) return
  const text = await readClipboardText()
  if (!text) {
    // 与 pasteIntoBox 同一套文案：notify() 只收对象，传字符串会解构成一条全空的通知
    notify({
      type: 'warning',
      title: t('app.editorMenu.pasteBlockedTitle'),
      message: t('app.editorMenu.pasteBlockedBody'),
      duration: 4000,
    })
    return
  }
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? el.value.length
  applyPaste(el, text, { start, end })
}

/** 顶条清空：整段置空，并把截断态一起复位 */
function clearField(which) {
  if (props.locked) return
  if (which === 'input') {
    input.value = ''
    inputHidden.value = 0
  } else {
    expectedOutput.value = ''
    expectedHidden.value = 0
    editingExpected.value = false
  }
  nextTick(syncHeight)
}

/** 「誊进期望」的撤销快照：紧接着按 Cmd/Ctrl+Z 可一键撤回 */
const expectedUndo = ref(null)

function useActualAsExpected() {
  const text = props.testCase.actualOutput ?? ''
  if (!text) return
  if ((props.testCase.expectedOutput ?? '') === text) {
    nextTick(() => expectedEl.value?.focus({ preventScroll: true }))
    return
  }
  const snapshot = {
    value: props.testCase.expectedOutput ?? '',
    hidden: expectedHidden.value,
  }
  expectedOutput.value = text
  expectedHidden.value = hiddenOf(text)
  expectedUndo.value = snapshot
  nextTick(() => {
    syncHeight()
    const el = expectedEl.value
    if (!el) return
    el.focus({ preventScroll: true })
    const caret = el.value.length
    try {
      el.setSelectionRange(caret, caret)
    } catch {
      /* 只读态 / 类型不支持时忽略 */
    }
  })
}

function onExpectedKeydown(event) {
  if (!expectedUndo.value) return
  const mod = event.metaKey || event.ctrlKey
  if (!mod || event.shiftKey || event.altKey || String(event.key).toLowerCase() !== 'z') return
  event.preventDefault()
  const snapshot = expectedUndo.value
  expectedUndo.value = null
  expectedOutput.value = snapshot.value
  expectedHidden.value = snapshot.hidden
  nextTick(() => {
    syncHeight()
    const el = expectedEl.value || expectedViewEl.value
    if (!el) return
    el.focus({ preventScroll: true })
    if (el.selectionStart !== undefined) {
      const caret = el.value.length
      try {
        el.setSelectionRange(caret, caret)
      } catch {
        /* 忽略 */
      }
    }
  })
}

function onLongCopy(event, full) {
  const el = event.currentTarget
  const picked =
    typeof el?.selectionStart === 'number' && el.selectionStart !== el.selectionEnd
      ? el.value.slice(el.selectionStart, el.selectionEnd)
      : String(window.getSelection() ?? '')
  if (!picked.includes(MARKER_KEY)) return
  if (!event.clipboardData) return
  event.clipboardData.setData('text/plain', full)
  event.preventDefault()
}

function syncCaseState() {
  inputHidden.value = hiddenOf(props.testCase.input)
  expectedHidden.value = hiddenOf(props.testCase.expectedOutput)
  editingExpected.value = false
  hoverPair.value = -1
  expectedUndo.value = null
}
watch(() => props.testCase, syncCaseState)
watch(() => props.testCase, syncHeight, { flush: 'post' })

defineExpose({ syncHeight })
</script>

<template>
  <div class="card__body" :data-status="testCase.status">
    <div class="io">
      <div class="field field--input">
        <div class="field__label">
          <label class="field__name" :for="inputId">{{ t('tests.card.field.input') }}</label>
          <span class="field__head-right">
            <span v-if="inputDisplay" class="field__count">{{
              t('tests.card.lines', { n: inputLineCount })
            }}</span>
            <span class="field__actions">
              <button
                type="button"
                class="icon-btn"
                :title="t('tests.card.copy')"
                :disabled="!testCase.input"
                @click="copyText(testCase.input)"
              >
                <AppIcon name="copy" :size="12" />
              </button>
              <button
                type="button"
                class="icon-btn"
                :title="t('tests.card.paste')"
                :disabled="locked"
                @click="pasteIntoField('input')"
              >
                <AppIcon name="clipboard" :size="12" />
              </button>
              <button
                type="button"
                class="icon-btn"
                :title="t('tests.card.clear')"
                :disabled="locked || !testCase.input"
                @click="clearField('input')"
              >
                <AppIcon name="trash" :size="12" />
              </button>
            </span>
          </span>
        </div>
        <div class="buffer buffer--gutter">
          <div
            ref="inputGutterEl"
            class="gutter"
            :class="{ 'is-empty': !inputDisplay }"
            aria-hidden="true"
          >
            <span v-for="n in inputGutterLines" :key="n">{{ n }}</span>
          </div>
          <textarea
            :id="inputId"
            ref="inputEl"
            v-model="inputModel"
            class="ta"
            :class="{ 'ta--truncated': inputHidden > 0 }"
            spellcheck="false"
            wrap="soft"
            :disabled="locked"
            @copy="onLongCopy($event, testCase.input)"
            @contextmenu="onBoxContextMenu($event, 'input')"
            @scroll="syncGutter($event, 'input')"
          ></textarea>
        </div>
        <div v-if="inputHidden > 0" class="ionote">
          <span class="ionote__text">
            {{ t('tests.card.omitted', { n: fmt(inputHidden) }) }}
          </span>
          <button
            type="button"
            class="ionote__btn"
            :title="t('tests.card.copyFull')"
            @click="copyText(testCase.input)"
          >
            {{ t('tests.card.copyFullShort') }}
          </button>
        </div>
      </div>

      <!-- 输出对比卡：期望与实际共框（1px 竖线分隔；窄容器自动堆叠，宽容器展开为三列）。 -->
      <div class="compare">
        <div class="field field--expected">
          <div class="field__label">
            <label class="field__name" :for="expectedId">{{
              t('tests.card.field.expected')
            }}</label>
            <span class="field__head-right">
              <span v-if="expectedDisplay" class="field__count">{{
                t('tests.card.lines', { n: expectedLineCount })
              }}</span>
              <span class="field__actions">
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.copy')"
                  :disabled="!testCase.expectedOutput"
                  @click="copyText(testCase.expectedOutput)"
                >
                  <AppIcon name="copy" :size="12" />
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.paste')"
                  :disabled="locked"
                  @click="pasteIntoField('expected')"
                >
                  <AppIcon name="clipboard" :size="12" />
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.clear')"
                  :disabled="locked || !testCase.expectedOutput"
                  @click="clearField('expected')"
                >
                  <AppIcon name="trash" :size="12" />
                </button>
              </span>
            </span>
          </div>
          <!-- 期望侧有差异标记时切只读 <pre>；⚠️ 整段必须单行避免 <pre> 吃入缩进空白。 -->
          <div class="buffer buffer--gutter">
            <div
              ref="expectedGutterEl"
              class="gutter"
              :class="{ 'is-empty': !expectedDisplay }"
              aria-hidden="true"
            >
              <span v-for="n in expectedGutterLines" :key="n">{{ n }}</span>
            </div>
            <pre
              v-if="expectedSegments && !editingExpected"
              :id="expectedId"
              ref="expectedViewEl"
              class="ta ta--view"
              :class="{ 'ta--truncated': expectedHidden > 0 }"
              :style="{ maxHeight: `${px(MAX_IO_HEIGHT)}px` }"
              tabindex="0"
              @click="editExpected"
              @keydown.enter="editExpectedByKey"
              @copy="onLongCopy($event, testCase.expectedOutput)"
              @contextmenu="onBoxContextMenu($event, 'expected')"
              @mouseover="onMarkOver"
              @mouseleave="hoverPair = -1"
              @scroll="syncGutter($event, 'expected')"
              ><span v-for="(seg, i) in expectedSegments" :key="i" :class="markClass(seg)" :data-pair="seg.pair">{{ seg.text }}</span></pre
            >
            <textarea
              v-else
              :id="expectedId"
              ref="expectedEl"
              v-model="expectedModel"
              class="ta"
              :class="{ 'ta--truncated': expectedHidden > 0 }"
              spellcheck="false"
              wrap="soft"
              :disabled="locked"
              @copy="onLongCopy($event, testCase.expectedOutput)"
              @contextmenu="onBoxContextMenu($event, 'expected')"
              @blur="editingExpected = false"
              @keydown="onExpectedKeydown"
              @input="expectedUndo = null"
              @scroll="syncGutter($event, 'expected')"
            ></textarea>
          </div>
          <div v-if="expectedHidden > 0" class="ionote">
            <span class="ionote__text">
              {{ t('tests.card.omitted', { n: fmt(expectedHidden) }) }}
            </span>
            <button
              type="button"
              class="ionote__btn"
              :title="t('tests.card.copyFull')"
              @click="copyText(testCase.expectedOutput)"
            >
              {{ t('tests.card.copyFullShort') }}
            </button>
          </div>
        </div>

        <div v-if="showActual" class="field field--actual">
          <div class="field__label field__label--row">
            <span class="field__name">{{ t('tests.card.field.actual') }}</span>
            <span class="field__head-right">
              <span class="field__actions">
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.useActual')"
                  :disabled="locked || !testCase.actualOutput"
                  @click="useActualAsExpected"
                >
                  <AppIcon name="arrow-left" :size="14" class="io-arrow" />
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.copyOutput')"
                  :disabled="locked || !fullOutputText"
                  @click="copyOutput"
                >
                  <AppIcon name="copy" :size="12" />
                </button>
              </span>
            </span>
          </div>
          <div class="out-box" :class="{ 'is-truncated': outputView.long }">
            <p v-if="testCase.note" class="out-box__note">{{ testCase.note }}</p>
            <div class="buffer">
              <!-- 行级对比：⚠️ 整段必须单行避免 <pre> 吃入缩进空白。 -->
              <pre
                class="out"
                :class="{
                  'is-empty': !hasOutput,
                  'is-hint': !hasOutput && testCase.status !== 'running',
                  'code-lines': Boolean(outputView.text),
                }"
                tabindex="0"
                @copy="onLongCopy($event, fullOutputText)"
                @mouseover="onMarkOver"
                @mouseleave="hoverPair = -1"
                ><template v-if="outputView.text"><span v-for="line in actualLines" :key="line.no" class="code-line" :class="{ 'is-mismatch': line.mismatch }"><span class="code-line__no">{{ line.no }}</span><span class="code-line__text"><span v-for="(seg, i) in line.segments" :key="i" :class="markClass(seg)" :data-pair="seg.pair ?? undefined">{{ seg.text }}</span></span></span></template><template v-else-if="!systemDetail">{{ actualPlaceholder }}</template><span v-if="systemDetail" class="out-detail" :data-tone="detailTone || null">{{ systemDetail }}</span></pre
              >
            </div>
            <div v-if="outputView.long" class="ionote">
              <span class="ionote__text">
                {{ t('tests.card.omitted', { n: outputView.hidden }) }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <ContextMenu
      v-if="boxMenu"
      :x="boxMenu.x"
      :y="boxMenu.y"
      :items="boxMenuItems"
      @select="onBoxMenuSelect"
      @close="boxMenu = null"
    />
  </div>
</template>

<style scoped>
.card__body {
  /* 整数 px 行高：与分项标签（TestCaseBodyPane）同源，保证行号槽与 textarea 逐行对齐 */
  --case-line-h: 18px;
  /* 左右与卡片头栏、列表底部「添加样例」共用 .cases 的 --pane-px，这里不再另加左右缩进 */
  padding: 4px 0 4px;
  display: grid;
  gap: 8px;
}

.io {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

/* 迷你编辑器卡片：相对暗槽 --bg-field + 1px 微缝 + 6px 同心圆角 */
.field {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--io-card-line);
  border-radius: 6px;
  background: var(--io-field-bg);
  overflow: hidden;
}

/* 输出对比卡：期望 / 实际共框（中宽以上并排，窄栏自动堆叠），避免双层竖边与圆角碎片 */
.compare {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  min-width: 0;
  border: 1px solid var(--io-card-line);
  border-radius: 6px;
  background: var(--io-field-bg);
  overflow: hidden;
}

.compare > .field {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.compare > .field + .field {
  border-left: 1px solid var(--io-card-line);
}

/* 尚未运行时只有期望一侧：独占整张对比卡 */
.compare > .field--expected:only-child {
  grid-column: 1 / -1;
}

/* 26px 微亮顶条：与分项标签（TestCaseBodyPane）同一套迷你编辑器栏头 */
.field__label {
  flex: 0 0 26px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  height: 26px;
  min-height: 26px;
  margin: 0;
  padding: 0 10px;
  border-bottom: 1px solid var(--io-card-line);
  background: var(--io-head-bg);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
  transition: color 150ms var(--ease-fade);
}

.field__name {
  flex: 0 0 auto;
  white-space: nowrap;
}

/* 聚焦只提亮栏头文字，不画外发光框（与分项标签一致） */
.field:focus-within > .field__label {
  color: var(--text);
}

.field__head-right {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  margin-left: auto;
}

.field__count {
  flex: 0 0 auto;
  font-size: var(--font-size-badge);
  color: var(--text-faint);
  white-space: nowrap;
}

.field__actions {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
  margin-right: -4px;
}

.io-arrow {
  transition: transform 160ms var(--ease-motion);
}

/* 顶条图标按钮：22×22，三档不透明度（0.85 → 字段悬停 0.95 → 自身悬停/按下 1） */
.icon-btn {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 4px;
  color: var(--text-dim);
  opacity: 0.85;
  transition:
    background-color 150ms var(--ease-fade),
    color 150ms var(--ease-fade),
    opacity 150ms var(--ease-fade);
}

:where(html.is-hoverable) :where(.field:hover) .icon-btn:not(:disabled) {
  opacity: 0.95;
}

:where(html.is-hoverable) .icon-btn:hover:not(:disabled) {
  opacity: 1;
  background: var(--bg-hover);
  color: var(--text);
}

:where(html.is-hoverable) .icon-btn:active:not(:disabled) {
  opacity: 1;
  background: var(--bg-control);
  color: var(--text);
}

:where(html:not(.is-hoverable)) .icon-btn:not(:disabled) {
  opacity: 1;
}

.icon-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

/* 缓冲区：底色由外层卡片统一铺一次（避免半透明黑二次叠加），这里只留顶部内阴影 */
.buffer {
  position: relative;
  flex: 1 1 auto;
  display: flex;
  min-height: 0;
  background: transparent;
  box-shadow: var(--io-field-top-shade);
}

/* 行号槽绝对定位在左侧 24px：保证多行样例被 autoGrow 封顶到 320px 时，
   行号列不会反向把缓冲区撑破上限，滚动同步也与正文 1:1 贴合。 */
.buffer--gutter {
  padding-left: 24px;
}

.gutter {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 24px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: 6px 6px 10px 4px;
  overflow: hidden;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  text-align: right;
  color: var(--io-gutter);
  user-select: none;
  pointer-events: none;
}

.gutter span {
  flex: 0 0 var(--case-line-h);
  height: var(--case-line-h);
}

/* 空态行号收轻一档，避免空白框里一个 14.5px 的「1」反客为主 */
.gutter.is-empty {
  font-size: 12px;
}

.ta {
  display: block;
  box-sizing: border-box;
  flex: 1 1 auto;
  width: 100%;
  /* 卡片流多卡叠放：64px 起跳（约 2.5 行）既紧凑又好点，输入变多后由 autoGrow 涨至 320px */
  min-height: 64px;
  padding: 6px 10px 10px;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  font-variant-ligatures: none;
  tab-size: 2;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text);
  caret-color: var(--focus);
  resize: none;
  overflow-y: hidden;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--text-faint) 30%, transparent) transparent;
}

.ta:focus {
  outline: none;
}

/* 超长截断指示：框内底部极细渐变虚线（与分项标签同款，不沿圆角拐弯） */
.ta--truncated,
.out-box.is-truncated {
  background-image: repeating-linear-gradient(
    to right,
    color-mix(in srgb, var(--text-faint) 42%, transparent) 0 4px,
    transparent 4px 8px
  );
  background-size: calc(100% - 20px) 1px;
  background-position: center bottom 2px;
  background-repeat: no-repeat;
}

.ionote {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 10px 8px;
  font-size: 10.5px;
  color: var(--text-dim);
}

.ionote__text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ionote__btn {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg-control);
  color: var(--text-dim);
  font-size: 10.5px;
  white-space: nowrap;
  transition:
    background-color 150ms var(--ease-fade),
    color 150ms var(--ease-fade),
    border-color 150ms var(--ease-fade);
}

:where(html.is-hoverable) .ionote__btn:hover {
  background: var(--bg-control-hover);
  border-color: var(--border);
  color: var(--text);
}

.out-box {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.out-box__note {
  margin: 0;
  padding: 7px 10px 0;
  /* 编译期警告不对应判定结果：与「输出为空」同灰（2026-12-06） */
  color: var(--io-empty);
  font-size: 12px;
  line-height: 1.5;
}

.out {
  flex: 1 1 auto;
  width: 100%;
  margin: 0;
  min-height: 64px;
  max-height: 360px;
  overflow: auto;
  padding: 6px 10px 10px;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  font-variant-ligatures: none;
  tab-size: 2;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text);
  cursor: text;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--text-faint) 30%, transparent) transparent;
}

/* 系统说明行（2026-12-06）：评测补的那句不是程序输出 —— 不占行号槽，
   字号 / 行高与编译期警告（.out-box__note）同一档；颜色跟判定结果走，
   没有对应判定时与「输出为空」同灰。 */
.out-detail {
  display: block;
  color: var(--io-empty);
  font-size: 12px;
  line-height: 1.5;
}

.out-detail[data-tone='ok'] {
  color: var(--ok);
}

.out-detail[data-tone='err'] {
  color: var(--fail);
}

.out-detail[data-tone='warn'] {
  color: var(--warn);
}

.out-detail[data-tone='re'] {
  color: var(--err);
}

.out-detail[data-tone='info'] {
  color: var(--info);
}

.out.code-lines .out-detail {
  padding: 0 10px 0 30px;
}

.out:focus {
  outline: none;
}

/* 行级对比视图：行号 + 正文逐行；WA 只给错行铺浅红底 + 2px 指示条 */
.out.code-lines {
  padding: 6px 0 10px;
}

.code-line {
  display: flex;
  align-items: flex-start;
  min-height: var(--case-line-h);
}

.code-line__no {
  flex: 0 0 24px;
  padding: 0 6px 0 4px;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  color: var(--io-gutter);
  text-align: right;
  user-select: none;
}

.code-line__text {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 10px 0 6px;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  color: var(--text);
  white-space: pre-wrap;
  word-break: break-word;
}

.code-line.is-mismatch {
  background: var(--diff-line-bg);
  box-shadow: inset 2px 0 0 var(--diff-line-bar);
}

/* 行级红底已指认错行，行内差异段在 ACTUAL 侧不重复染字色，仅保留悬停配对下划线 */
.code-line__text .mk {
  color: inherit;
}

/* 空输出 / 运行中提示：UI 字体 + --text-faint 前景，与等宽数据清晰分层且可读 */
.out.is-empty,
.out.is-empty.is-hint {
  font-family: var(--ui-font);
  font-size: 12px;
  color: var(--text-faint);
  opacity: 1;
}

/* 期望侧的差异染色（悬停两侧同 pair 联动下划线） */
.mk--replace {
  color: var(--fail);
}

.mk--extra,
.mk--missing {
  color: var(--err);
}

.mk.is-lit {
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 2px;
}

.mk--quiet {
  color: inherit;
}

.mk--quiet.is-lit {
  color: var(--fail);
}

.ta--view {
  margin: 0;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  cursor: text;
}

/* ---------- 宽容器（底部横跨评测岛 ≥56rem）：三列并排（未运行时两列） ---------- */
@container (min-width: 56rem) {
  .card__body {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .card__body:has(.field--actual) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .io,
  .compare {
    display: contents;
  }

  .compare > .field {
    border: 1px solid var(--io-card-line);
    border-radius: 6px;
    background: var(--io-field-bg);
  }

  .compare > .field + .field {
    border-left: 1px solid var(--io-card-line);
  }

  .compare > .field--expected:only-child {
    grid-column: auto;
  }
}

/* ---------- 窄容器（≤22.5rem = 360px）：输出对比卡改上下堆叠 ---------- */
@container (max-width: 22.5rem) {
  .compare {
    grid-template-columns: minmax(0, 1fr);
  }

  .compare > .field + .field {
    border-left: 0;
    border-top: 1px solid var(--io-card-line);
  }

  /* 堆叠后期望在上、实际在下：← 转 90° 朝上指向期望输出 */
  .io-arrow {
    transform: rotate(90deg);
  }
}

/* 极窄容器：把行数与截断提示让位给操作按钮 */
@container (max-width: 15.625rem) {
  .field__count {
    display: none;
  }

  .ionote:has(.ionote__btn) .ionote__text {
    display: none;
  }
}
</style>
