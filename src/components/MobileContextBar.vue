<script setup>
/**
 * MobileContextBar —— 移动端 Level 2 底部上下文执行栏。
 *
 * 在软键盘与触屏快捷栏收起态且评测面板折叠时贴底展示：
 * - 左侧：评测状态指示点、样例摘要 / 编译错误徽标，支持点击或上滑（≥24px）拉起半屏评测面板；
 * - 右侧：Codeforces 提交次按钮与高亮运行/停止主按钮（开始运行时自动展开半屏评测面板）。
 */
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { t } from '../i18n/index.js'
import { mobileJudgeSheetState, setMobileJudgeSheet } from '../services/mobileNav.js'

const SWIPE_UP_THRESHOLD = 24

const props = defineProps({
  /** 当前活跃文件的测试用例列表 */
  cases: { type: Array, default: () => [] },
  /** 是否正在运行评测 */
  running: { type: Boolean, default: false },
  /** 本轮最慢样例耗时（ms） */
  elapsed: { type: Number, default: 0 },
  /** 无法运行时的闸门文案（空串表示可运行） */
  runBlocked: { type: String, default: '' },
  /** 是否展示提交到 Codeforces 入口 */
  showSubmit: { type: Boolean, default: false },
  /** 是否正在提交中 */
  submitting: { type: Boolean, default: false },
})

const emit = defineEmits([
  /** 点击运行 / 停止按钮 */
  'run-all',
  /** 点击提交按钮 */
  'submit',
  /** 点击或上滑左侧评测状态摘要展开评测面板 */
  'open-judge',
])

const isBarVisible = computed(() => mobileJudgeSheetState.value === 'collapsed')

const hasCompileError = computed(() =>
  props.cases.some(
    (item) => item && !item.stale && (item.verdict === 'CE' || item.status === 'ce'),
  ),
)

const statusSummary = computed(() => {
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

let swipeStartY = null
let swipeSource = ''
let swipeTriggered = false
let suppressNextClick = false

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
    suppressNextClick = true
    swipeStartY = null
    swipeSource = ''
    onOpenJudge()
  }
}

function endSwipe(source) {
  if (swipeSource !== source) return
  swipeStartY = null
  swipeSource = ''
  if (swipeTriggered) {
    swipeTriggered = false
    setTimeout(() => {
      suppressNextClick = false
    }, 0)
  }
}

function onJudgePointerDown(event) {
  if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return
  startSwipe(event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onJudgePointerMove(event) {
  moveSwipe(event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onJudgePointerEnd(event) {
  endSwipe(`p:${event.pointerId ?? '0'}`)
}

function onJudgeTouchStart(event) {
  if (swipeStartY !== null) return
  const y = event.touches?.[0]?.clientY
  startSwipe(y, 'touch')
}

function onJudgeTouchMove(event) {
  const y = event.touches?.[0]?.clientY
  moveSwipe(y, 'touch')
}

function onJudgeTouchEnd() {
  endSwipe('touch')
}

function onJudgeClick() {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  onOpenJudge()
}

function onOpenJudge() {
  setMobileJudgeSheet('half')
  emit('open-judge')
}

function onRunClick() {
  if (!props.running && !props.runBlocked) {
    setMobileJudgeSheet('half')
  }
  emit('run-all')
}
</script>

<template>
  <nav
    v-show="isBarVisible"
    class="mobile-context-bar"
    :aria-label="t('tests.mobile.contextBarLabel')"
  >
    <button
      type="button"
      class="mobile-context-bar__judge"
      :aria-label="statusSummary.text"
      @pointerdown="onJudgePointerDown"
      @pointermove="onJudgePointerMove"
      @pointerup="onJudgePointerEnd"
      @pointercancel="onJudgePointerEnd"
      @touchstart.passive="onJudgeTouchStart"
      @touchmove.passive="onJudgeTouchMove"
      @touchend="onJudgeTouchEnd"
      @touchcancel="onJudgeTouchEnd"
      @click="onJudgeClick"
    >
      <span
        class="mobile-context-bar__dot"
        :class="`is-${statusSummary.tone}`"
        aria-hidden="true"
      ></span>
      <AppIcon name="cases" :size="15" />
      <span v-if="statusSummary.ce" class="mobile-context-bar__ce">
        {{ t('tests.mobile.compileErrorBadge') }}
      </span>
      <span class="mobile-context-bar__summary">{{ statusSummary.text }}</span>
    </button>

    <div class="mobile-context-bar__actions">
      <button
        v-if="showSubmit"
        type="button"
        class="mobile-context-bar__btn mobile-context-bar__submit"
        :class="{ 'is-submitting': submitting }"
        :disabled="submitting || running"
        @click="emit('submit')"
      >
        <AppIcon name="upload" :size="14" />
        <span>{{ submitting ? t('tests.mobile.submitting') : t('tests.mobile.submit') }}</span>
      </button>

      <button
        type="button"
        class="mobile-context-bar__btn mobile-context-bar__run"
        :class="{ 'is-running': running }"
        :disabled="Boolean(runBlocked) && !running"
        :title="runBlocked || t('tests.panel.runAll')"
        @click="onRunClick"
      >
        <AppIcon :name="running ? 'stop' : 'play-solid'" :size="14" />
        <span>{{ running ? t('tests.mobile.stop') : t('tests.mobile.run') }}</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.mobile-context-bar {
  order: 2;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: calc(100% + var(--workspace-pad) * 2);
  margin: var(--island-gap) calc(-1 * var(--workspace-pad)) 0;
  min-block-size: calc(50px + env(safe-area-inset-bottom, 0px));
  padding: 5px var(--workspace-pad) calc(5px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  background: var(--bg-ground);
  border-top: 1px solid var(--border-hairline);
  z-index: 35;
}

.mobile-context-bar__judge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: 1 1 auto;
  min-width: 0;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--border-hairline);
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text);
  font-size: var(--font-size-body);
  font-weight: 500;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    transform 100ms var(--ease-motion);
}

.mobile-context-bar__judge:active {
  transform: scale(0.985);
}

.mobile-context-bar__dot {
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-faint);
}

.mobile-context-bar__dot.is-idle {
  background: color-mix(in srgb, var(--text-faint) 65%, transparent);
}

.mobile-context-bar__dot.is-ok {
  background: var(--ok);
}

.mobile-context-bar__dot.is-warn {
  background: var(--warn);
}

.mobile-context-bar__dot.is-fail {
  background: var(--fail);
}

.mobile-context-bar__dot.is-info {
  background: var(--info);
  animation: context-bar-pulse 1.2s ease-in-out infinite;
}

.mobile-context-bar__ce {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--fail-face);
  color: var(--fail);
  font-family: var(--mono-font);
  font-size: var(--font-size-badge);
  font-weight: 700;
  line-height: 1.3;
}

.mobile-context-bar__summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.mobile-context-bar__actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.mobile-context-bar__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 38px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--bg-control);
  color: var(--text);
  font-size: var(--font-size-body);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    border-color 140ms var(--ease-fade),
    opacity 140ms var(--ease-fade),
    transform 100ms var(--ease-motion);
}

.mobile-context-bar__btn:active:not(:disabled) {
  transform: scale(0.97);
}

.mobile-context-bar__submit {
  background: var(--bg-control);
  border-color: var(--border-soft);
  color: var(--text);
}

.mobile-context-bar__submit.is-submitting {
  animation: context-bar-pulse 1.2s ease-in-out infinite;
}

.mobile-context-bar__run {
  background: var(--run-green);
  color: var(--run-green-text);
  font-weight: 600;
}

.mobile-context-bar__run.is-running {
  background: var(--fail-face);
  border-color: color-mix(in srgb, var(--fail) 35%, transparent);
  color: var(--fail);
}

.mobile-context-bar__btn:disabled {
  opacity: 0.48;
  cursor: default;
}

:where(html.is-hoverable) .mobile-context-bar__judge:hover {
  background: var(--bg-hover);
}

:where(html.is-hoverable) .mobile-context-bar__submit:not(:disabled):hover {
  background: var(--bg-control-hover);
}

:where(html.is-hoverable) .mobile-context-bar__run:not(:disabled):not(.is-running):hover {
  background: var(--run-green-hover);
}

:where(html.is-hoverable) .mobile-context-bar__run.is-running:not(:disabled):hover {
  background: color-mix(in srgb, var(--fail) 24%, transparent);
}

@keyframes context-bar-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}
</style>
