<script setup>
/**
 * NarrowStatusBar —— 电脑窄屏（desktop-narrow）底部 28px 全局状态条（LAYOUT_SPEC §3.1）。
 *
 * 横跨整个应用宽度、位于所有编辑区分屏容器最下方：
 * - 左侧（全局入口）：[文件抽屉开关] / [组件] / [设置]，后两项直接复用桌面端的
 *   ComponentsMenu / SettingsMenu（与 ContextMenu 共享 `--menu-*` 令牌、无描边多层影、
 *   胶囊悬停、0.15s 阻尼入场动效与 MenuScrim），以 `placement="above-start"` 向上锚定展开；
 * - 右侧（评测控制）：[运行] 按钮（复用 runAll，非代码文件禁用并提示）+ 评测状态摘要（点击展开/收起评测面板）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ComponentsMenu from './ComponentsMenu.vue'
import SettingsMenu from './SettingsMenu.vue'
import { useGearSpin } from '../composables/useGearSpin.js'
import { t } from '../i18n/index.js'
import { countdown } from '../services/countdown.js'
import { codeforcesTab, settingsTab } from '../services/editorViews.js'

const props = defineProps({
  /** 左侧文件抽屉当前是否展开 */
  explorerOpen: { type: Boolean, default: false },
  /** 评测面板当前是否展开 */
  testsOpen: { type: Boolean, default: false },
  /** 当前文件的测试用例列表 */
  cases: { type: Array, default: () => [] },
  /** 是否正在运行 */
  running: { type: Boolean, default: false },
  /** 不可运行的原因（非空即禁用 [运行] 按钮并作为提示） */
  runBlocked: { type: String, default: '' },
})

const emit = defineEmits(['toggle-explorer', 'close-drawer', 'run-all', 'toggle-tests'])

const compTriggerRef = ref(null)
const settingsTriggerRef = ref(null)

const compMenuAnchor = ref(null)
const settingsMenuAnchor = ref(null)

const { spin: spinGear, style: gearSpinStyle } = useGearSpin()

// ------------------------------------------------------------------ 浮层定位与开关
// 菜单在捕获阶段用 pointerdown 收自己，点触发按钮想关菜单时会先被那一层收掉、
// 按钮 click 又进来；记一笔「刚刚那一发是否点在按钮上」，避免关了又立刻重开
// （与 ActivityBar / SidebarSwitcher 同一套机制）。
let suppressCompOpen = false
let suppressSettingsOpen = false

function onGlobalPointerDown(event) {
  suppressCompOpen = Boolean(compMenuAnchor.value && compTriggerRef.value?.contains(event.target))
  suppressSettingsOpen = Boolean(
    settingsMenuAnchor.value && settingsTriggerRef.value?.contains(event.target),
  )
}

function closeCompMenu() {
  compMenuAnchor.value = null
}

function closeSettingsMenu() {
  settingsMenuAnchor.value = null
}

function closePopovers() {
  compMenuAnchor.value = null
  settingsMenuAnchor.value = null
}

function toggleCompMenu() {
  if (suppressCompOpen) {
    suppressCompOpen = false
    return
  }
  const opening = !compMenuAnchor.value
  settingsMenuAnchor.value = null
  if (opening) emit('close-drawer')
  compMenuAnchor.value = opening ? compTriggerRef.value?.getBoundingClientRect() ?? null : null
}

function toggleSettingsMenu() {
  if (suppressSettingsOpen) {
    suppressSettingsOpen = false
    return
  }
  spinGear()
  const opening = !settingsMenuAnchor.value
  compMenuAnchor.value = null
  if (opening) emit('close-drawer')
  settingsMenuAnchor.value = opening
    ? settingsTriggerRef.value?.getBoundingClientRect() ?? null
    : null
}

function onToggleExplorer() {
  closePopovers()
  emit('toggle-explorer')
}

// 抽屉通过外部入口（如 ⌘B）打开时，收起所有已打开的 Popover，保持模态层互斥
watch(
  () => props.explorerOpen,
  (open) => {
    if (open) closePopovers()
  },
)

onMounted(() => window.addEventListener('pointerdown', onGlobalPointerDown, true))
onBeforeUnmount(() => window.removeEventListener('pointerdown', onGlobalPointerDown, true))

defineExpose({
  closePopovers,
  hasOpenPopover: () => Boolean(compMenuAnchor.value || settingsMenuAnchor.value),
})

// ------------------------------------------------------------------ 右侧评测控制与摘要

const runDisabled = computed(() => Boolean(props.runBlocked) || (!props.running && !props.cases.length))

const runTitle = computed(() => {
  if (props.runBlocked) return props.runBlocked
  if (!props.running && !props.cases.length) return t('tests.verdict.noCases')
  return t('tests.panel.runAll')
})

/**
 * 评测状态摘要（LAYOUT_SPEC §3.1）：
 * - 运行中：运行中…
 * - 无样例：无测试用例
 * - 有失败：首个失败样例判定码 + 序号（如 WA #2、TLE #1；CE 直接报 CE）
 * - 全部通过且新鲜：AC 3/3
 * - 结果过期：?/{total} AC
 * - 未运行 / 部分通过：{passed}/{total} AC
 */
const verdictSummary = computed(() => {
  if (props.running) {
    return { text: `${t('tests.verdict.running')}…`, tone: 'running' }
  }
  const list = props.cases
  const total = list.length
  if (!total) {
    return { text: t('tests.verdict.noCases'), tone: 'idle' }
  }

  let passed = 0
  let stale = false
  let firstFailedIndex = -1
  let firstFailedVerdict = ''

  for (let i = 0; i < total; i += 1) {
    const item = list[i]
    if (item.stale) stale = true
    if (item.status === 'passed') {
      passed += 1
    } else if (item.status === 'failed' && firstFailedIndex < 0) {
      firstFailedIndex = i
      firstFailedVerdict = String(item.verdict || 'WA').toUpperCase()
    }
  }

  if (firstFailedIndex >= 0) {
    const label =
      firstFailedVerdict === 'CE' ? 'CE' : `${firstFailedVerdict} #${firstFailedIndex + 1}`
    return { text: label, tone: stale ? 'stale' : 'failed' }
  }

  if (passed === total) {
    if (stale) return { text: t('tests.verdict.stale', { total }), tone: 'stale' }
    return { text: `AC ${passed}/${total}`, tone: 'passed' }
  }

  if (stale) {
    return { text: t('tests.verdict.stale', { total }), tone: 'stale' }
  }

  return { text: t('tests.verdict.partial', { passed, total }), tone: 'idle' }
})
</script>

<template>
  <footer class="narrow-status-bar" :aria-label="t('app.sidebar.switcherLabel')">
    <div class="narrow-status-bar__group narrow-status-bar__group--left">
      <button
        type="button"
        class="nsb-btn"
        :class="{ 'is-active': explorerOpen }"
        data-nsb="explorer"
        :title="t('app.sidebar.explorer')"
        :aria-label="t('app.sidebar.explorer')"
        :aria-pressed="explorerOpen"
        @click="onToggleExplorer"
      >
        <AppIcon name="files" :size="14" />
        <span class="nsb-btn__label">{{ t('app.sidebar.explorerShort') }}</span>
      </button>

      <button
        ref="compTriggerRef"
        type="button"
        class="nsb-btn nsb-btn--comp"
        :class="{ 'is-active': Boolean(compMenuAnchor) || codeforcesTab.active || countdown.open }"
        data-nsb="components"
        :title="t('components.menu.title')"
        :aria-label="t('components.menu.title')"
        aria-haspopup="menu"
        :aria-expanded="Boolean(compMenuAnchor)"
        @click="toggleCompMenu"
      >
        <AppIcon :name="compMenuAnchor ? 'grid-open' : 'grid'" :size="14" />
        <span class="nsb-btn__label">{{ t('components.menu.title') }}</span>
      </button>

      <button
        ref="settingsTriggerRef"
        type="button"
        class="nsb-btn nsb-btn--settings"
        :class="{ 'is-active': Boolean(settingsMenuAnchor) || settingsTab.active }"
        data-nsb="settings"
        :title="t('app.settings')"
        :aria-label="t('app.settings')"
        aria-haspopup="menu"
        :aria-expanded="Boolean(settingsMenuAnchor)"
        @click="toggleSettingsMenu"
      >
        <AppIcon name="gear" :size="14" :style="gearSpinStyle" />
        <span class="nsb-btn__label">{{ t('app.settings') }}</span>
      </button>
    </div>

    <div class="narrow-status-bar__group narrow-status-bar__group--right">
      <button
        type="button"
        class="nsb-btn nsb-btn--run"
        :class="{ 'is-running': running, 'is-blocked': runDisabled }"
        data-nsb="run"
        :data-blocked="runBlocked ? 'true' : null"
        :disabled="runDisabled"
        :title="runTitle"
        :aria-label="runTitle"
        @click="emit('run-all')"
      >
        <AppIcon :name="running ? 'stop' : 'play'" :size="12" />
        <span class="nsb-btn__label">{{ running ? t('tests.verdict.running') : t('tests.panel.runOneLabel') }}</span>
      </button>

      <button
        type="button"
        class="nsb-btn nsb-summary"
        :class="[`is-${verdictSummary.tone}`, { 'is-active': testsOpen }]"
        data-nsb="tests-summary"
        :title="t('app.sidebar.tests')"
        :aria-label="`${t('app.sidebar.tests')}: ${verdictSummary.text}`"
        :aria-pressed="testsOpen"
        @click="emit('toggle-tests')"
      >
        <span class="nsb-summary__dot" aria-hidden="true"></span>
        <span class="nsb-summary__text">{{ verdictSummary.text }}</span>
        <AppIcon :name="testsOpen ? 'chevron' : 'chevron-up'" :size="12" class="nsb-summary__chevron" />
      </button>
    </div>

    <ComponentsMenu
      v-if="compMenuAnchor"
      :anchor="compMenuAnchor"
      placement="above-start"
      @close="closeCompMenu"
    />

    <SettingsMenu
      v-if="settingsMenuAnchor"
      :anchor="settingsMenuAnchor"
      placement="above-start"
      @close="closeSettingsMenu"
    />
  </footer>
</template>

<style scoped>
.narrow-status-bar {
  position: relative;
  z-index: 35;
  flex: 0 0 28px;
  height: 28px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 8px;
  box-sizing: border-box;
  border-top: 1px solid var(--border-divider);
  background: var(--bg-panel);
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1;
  user-select: none;
}

.narrow-status-bar__group {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.nsb-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

:where(html.is-hoverable) .nsb-btn:not(:disabled):hover {
  background: var(--bg-hover);
  color: var(--text);
}

.nsb-btn.is-active {
  background: var(--accent-face);
  color: var(--text);
}

.nsb-btn:disabled,
.nsb-btn.is-blocked {
  opacity: 0.45;
  cursor: not-allowed;
}

.nsb-btn__label {
  font-weight: 500;
}

.nsb-btn--run {
  color: var(--ok);
}

:where(html.is-hoverable) .nsb-btn--run:not(:disabled):hover {
  background: var(--ok-face);
  color: var(--ok);
}

.nsb-btn--run.is-running {
  background: var(--warn-face);
  color: var(--warn);
}

.nsb-summary {
  gap: 5px;
}

.nsb-summary__dot {
  width: 6px;
  height: 6px;
  border-radius: 4px;
  background: var(--text-faint);
  flex: 0 0 auto;
}

.nsb-summary.is-passed {
  color: var(--ok);
}

.nsb-summary.is-passed .nsb-summary__dot {
  background: var(--ok);
}

.nsb-summary.is-failed {
  color: var(--fail);
}

.nsb-summary.is-failed .nsb-summary__dot {
  background: var(--fail);
}

.nsb-summary.is-running .nsb-summary__dot,
.nsb-summary.is-stale .nsb-summary__dot {
  background: var(--warn);
}

.nsb-summary.is-running,
.nsb-summary.is-stale {
  color: var(--warn);
}

.nsb-summary__text {
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}

.nsb-summary__chevron {
  opacity: 0.7;
}
</style>
