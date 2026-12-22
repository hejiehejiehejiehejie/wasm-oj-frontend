<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import AppDialog from './components/AppDialog.vue'
import AppIcon from './components/AppIcon.vue'
import EditorPaneGrid from './components/EditorPaneGrid.vue'
import FullscreenStatusBar from './components/FullscreenStatusBar.vue'
import TouchAccessoryBar from './components/TouchAccessoryBar.vue'
import ContextMenu from './components/ContextMenu.vue'
import TestPanel from './components/TestPanel.vue'
import TestsPane from './components/TestsPane.vue'
import Sidebar from './components/Sidebar.vue'
import ActivityBar from './components/ActivityBar.vue'
import MobileHub from './components/MobileHub.vue'
import MobileJudgeSheet from './components/MobileJudgeSheet.vue'
import MobileOverlay from './components/MobileOverlay.vue'
import NarrowFileWorkbench from './components/NarrowFileWorkbench.vue'
import NarrowStatusBar from './components/NarrowStatusBar.vue'
import FileExplorer from './components/FileExplorer.vue'
import NotificationCenter from './components/NotificationCenter.vue'
// 低频/特定平台覆层组件按需拆包，避免进入首屏主包
const ToolchainGate = defineAsyncComponent(() => import('./components/ToolchainGate.vue'))
const CountdownCard = defineAsyncComponent(() => import('./components/CountdownCard.vue'))
const FeedbackDialog = defineAsyncComponent(() => import('./components/FeedbackDialog.vue'))
import { t } from './i18n/index.js'
import { usePersistentRef } from './composables/usePersistentRef.js'
import { uiScale } from './composables/useUiScale.js'
import { useCompanionImport } from './composables/useCompanionImport.js'
import { autoScrapeState, useCompanionBridge } from './composables/useCompanionBridge.js'
import { useMobileKeyboard } from './composables/useMobileKeyboard.js'
import { usePageDrop } from './composables/usePageDrop.js'
import { useInstallGuides } from './composables/useInstallGuides.js'
import { actionForCombo, comboFromEvent, recordingActive } from './composables/useShortcutManager.js'
import { contentElementAt } from './composables/contentHit.js'
import { flush, initAutoSave } from './services/autoSave.js'
import { activeSmartKeys } from './services/smartKeys.js'
import { disposeSmartKeysLearning, initSmartKeysLearning } from './services/smartKeysProfile.js'
import { getVFS } from './services/vfs/vfsFactory.js'
import { BACK_LAYER_PRIORITY, pushBackLayer, watchBackLayer } from './services/backStack.js'
import { DEFAULT_ENGINE_ID, defaultBases, getEngine } from './services/engines/index.js'
import { MEMORY_LIMIT_DEFAULT_BYTES, TIME_LIMIT_DEFAULT_MS, runCases } from './services/runner.js'
import { DEFAULT_CHECKER_ID, isCheckerId } from './services/checkers.js'
import { scheduleAutoPreload } from './services/runtimePreload.js'
import { prepareNativeToolchain } from './services/nativeToolchain.js'
import { requestPersistence } from './services/storageQuota.js'
import { IS_ANDROID, IS_DESKTOP } from './services/platform.js'
import { countdown } from './services/countdown.js'
import { feedbackOpen } from './services/feedback.js'
import { initWorkspace } from './services/vfs/migrate.js'
import {
  activeLanguage,
  activeNode,
  getNodeById,
  initWorkspaceStore,
  peekActiveContent,
  saveAll,
  updateFileConfig,
  workspace as workspaceStore,
} from './services/vfs/workspaceStore.js'
import {
  fetchSubmissionDetail,
  isDuplicateSubmission,
  rememberSubmission,
  shouldShowSubmit,
  submissionPageUrl,
  submitActiveSolution,
  submitBlockedReason,
  submitReasonText,
  submitVerdictText,
  submitVerdictType,
} from './services/ojSubmit.js'
import { clearRunNotify, notifyRunOutcome } from './services/runNotify.js'
import { markSolvedBySubmission } from './services/solvedIndex.js'
import { modelManager } from './services/monaco/modelManager.js'
import {
  PANES_STORAGE_KEY,
  TESTS_COLLAPSE_PX,
  TESTS_EXPAND_PX,
  TESTS_RAIL_PX,
  closeEmptyPane,
  closeTestsPane,
  collapseTestsPane,
  editorLeaves,
  enablePanesPersistence,
  expandTestsPane,
  fileTabs,
  focusedLeaf,
  hasTestsPane,
  leaves,
  openTestsPane,
  paneOf,
  rememberTestsRatio,
  resetRatio,
  resetTestsRail,
  restorePanes,
  setRatio,
  splitPane,
  testsPaneSide,
  testsRail,
  testsSplitInfo,
} from './services/editorPanes.js'
import {
  MD_VIEW_SHORTCUT,
  cycleMdView,
  exitFullscreen,
  mdActive,
  mdFullscreen,
} from './services/mdView.js'
import { MD_SHORTCUTS } from './services/mdFormat.js'
import {
  codeforcesTab,
  deactivateSettingsTab,
  deactivateViews,
  editorViewActivationSeq,
  openSettingsTab,
  restoreEditorViews,
  settingsTab,
} from './services/editorViews.js'
import { isViewId } from './services/editorViewIds.js'
import {
  clearMobileStageGesture,
  closeMobileOverlay,
  consumeMobileStageAnimSuppression,
  enterMobileEditor,
  finishMobileStageDrag,
  handleMobileBack,
  mobileJudgeSheetState,
  mobileLevel,
  mobileOverlay,
  mobileOverlayStack,
  mobileStageGesture,
  mobileTabPopoverOpen,
  returnToMobileHub,
  setMobileJudgeSheet,
  syncMobileEmptyTabs,
  updateMobileStageDrag,
} from './services/mobileNav.js'
import { focusedTabId } from './services/tabFlow.js'
import { confirmCloudEntry } from './services/cloudEntry.js'
import { celebrateAllPassed } from './services/confetti.js'
import {
  dismissByTag,
  flushFlashNotification,
  notify,
  updateNotification,
} from './services/notifications.js'
import { initSettingsUndo } from './services/settingsUndo.js'
import { editorSettings, updateEditorSettings } from './services/editorSettings.js'
// 模块求值阶段立即把当前主题的 data-ambient / --ambient-hue / --ambient-chroma 挂上 <html>
import './services/ambientSettings.js'
import { isFullscreen } from './composables/useSystemStatus.js'
import { testsGuideLayout } from './services/testsGuide.js'
import {
  beginTestsPaneDrag,
  testsDrop,
  testsDropCurrent,
  testsDropLabel,
  testsPaneDragSource,
  testsPaneDragging,
} from './services/testsPaneDrag.js'
import {
  MIN_NARROW_TESTS_HEIGHT,
  flipPanelPosition,
  layoutMode,
  narrowTestsHeight,
  narrowTestsMaximized,
  narrowTestsOpen,
  panelPosition,
  setTestsPanePlacement,
  uiScalePref,
} from './services/shellSettings.js'

// 倒计时卡仅在首次打开后常驻挂载，未打开时零 chunk 开销
const countdownMounted = ref(false)
watch(() => countdown.open, (open) => { if (open) countdownMounted.value = true }, { immediate: true })

// PWA 全屏状态细带（2026-12-02）：开关是 editorSettings 里的持久化偏好，是否全屏读
// useSystemStatus 的模块级 MediaQueryList（display-mode: fullscreen）。
// 两个条件都成立才挂载 —— 组件不挂载就不启动定时器 / Battery 订阅。
const showFullscreenStatusBar = computed(
  () => editorSettings.value.showFullscreenStatusBar !== false,
)

// ---------------------------------------------------------------- 持久化状态
// 侧边栏位置（panelPosition）与全局缩放（uiScalePref）
// 已下沉到 services/shellSettings.js：设置下拉菜单要直接改它们，不必再经一条通向 App 的 emit 链。
// （窄屏折叠方向原先也在这里，2026-12-11 起固定贴底，那一项已删，App 直接写死 `is-fold-bottom`。）
// 是否显示统一侧边栏（只影响显隐，文件树展开态与用例数据都不丢）。
// 三端显隐态隔离（LAYOUT_SPEC §5.3）：desktop-narrow / mobile 的抽屉开关不覆写
// desktop-wide 持久化的 cp.panelVisible，切回宽屏自动还原之前的分栏状态。
const widePanelVisible = usePersistentRef('cp.panelVisible', true)
const narrowDrawerVisible = ref(false)
const panelVisible = computed({
  get() {
    if (layoutMode.value === 'desktop-narrow') return narrowDrawerVisible.value
    if (layoutMode.value === 'mobile') return mobileLevel.value === 'hub'
    return widePanelVisible.value
  },
  set(value) {
    const next = Boolean(value)
    if (layoutMode.value === 'desktop-narrow') narrowDrawerVisible.value = next
    else if (layoutMode.value === 'mobile') {
      if (next) returnToMobileHub()
      else enterMobileEditor()
    } else widePanelVisible.value = next
  },
})
// 语言不独立持久化：由活跃文件扩展名派生（activeLanguage），顶栏已无语言下拉
const editorShare = usePersistentRef('cp.editorShare', 60)
const engineId = usePersistentRef('cp.engine', DEFAULT_ENGINE_ID)
// 存档里的引擎 id 可能是另一端写下的（云端同步带过来，或同一个 localhost 源在浏览器与桌面壳之间
// 来回切）：本端跑不了就当场归位到本端默认引擎，否则面板高亮的引擎与真正生效的那个会对不上
if (engineId.value !== getEngine(engineId.value).id) engineId.value = DEFAULT_ENGINE_ID
const judgeBases = usePersistentRef('cp.judgeBases', defaultBases())
// 全局时限（毫秒，只计运行段）：所有用例统一，超了判 TLE。
// 这是「没有题目时限时的默认值」；带 meta.timeLimit 的题目文件优先用题目时限。
const timeLimitMs = usePersistentRef('cp.timeLimitMs', TIME_LIMIT_DEFAULT_MS)
// 全局内存上限（字节）：所有用例统一，超了判 MLE。只有能兑现的引擎会用（wasm 沙箱 / Judge0）。
const memoryLimitBytes = usePersistentRef('cp.memoryLimitBytes', MEMORY_LIMIT_DEFAULT_BYTES)
/**
 * 输出比对方式（全局默认档，设置 › 评测 › 输出比对，2026-11-09 加）。
 *
 * 在此之前只有「按题覆盖」一条路（题目 meta 的 checker），而那道门在资源管理器右键的
 * 「题目信息」里 —— 手写 .cpp 练习的人根本碰不到。现在三档优先级：
 * **题目 meta > 这里的全局设置 > 内置默认（逐行）**，见 services/checkers.js。
 *
 * 存档里的值必须先过一遍注册表：这条偏好跟云端同步走，另一端的版本可能比这里旧
 * （甚至是从更早的存档迁过来的），认不出的 id 就地退回默认，别带进评测。
 */
const checkerId = usePersistentRef('cp.checker', DEFAULT_CHECKER_ID)
if (!isCheckerId(checkerId.value)) checkerId.value = DEFAULT_CHECKER_ID
// 实际生效的时限：活跃文件自带题目时限就用它，否则退回全局默认
const effectiveTimeLimitMs = computed(() => {
  const fromMeta = activeNode.value?.meta?.timeLimit
  return fromMeta && fromMeta > 0 ? fromMeta : timeLimitMs.value
})
// 实际生效的内存上限，与 effectiveTimeLimitMs 同构：扩展抓来的题在 config 里带
// memoryLimit（单位 MB，CC-for-Web 的 Task 契约），换算成字节优先用；不是题目
// 文件（或抓取源没给）退回全局设置。个别 parser 硬编码的值（如 Beecrowd 1024）
// 是该 OJ 的真实限制，照用不纠。
const effectiveMemoryLimitBytes = computed(() => {
  const mb = activeNode.value?.config?.memoryLimit
  return typeof mb === 'number' && mb > 0 ? mb * 1024 * 1024 : memoryLimitBytes.value
})
// 输出比对方式：题目 meta 里显式选了就用它（按题覆盖优先），否则用全局设置，
// 全局设置再不认识就退回内置默认逐行 —— 三层都在 services/checkers.js 里定。
// 与时限同构，只是多了一层全局档：普通文件走全局，题目文件可以自己指名。
const effectiveChecker = computed(() => activeNode.value?.meta?.checker || checkerId.value)

// 全局界面缩放（档位 100% / 110% / 125% / 150%，默认 100%）连同「写一次根字号」
// 都搬到了 services/shellSettings.js（模块被 import 时就落地，早于首帧渲染）。
// 这里仍要在拖拽数学里读当前倍数（measureLimits 的 scale），所以保留 uiScale 这个 ref。

// 编辑器偏好已抽到 services/editorSettings.js（模块级单例）。这里只 import 用它：
// :settings 传 editorSettings、@update:settings 接 updateEditorSettings，行为与抽离前完全一致。

const engine = computed(() => getEngine(engineId.value))
const judgeBase = computed(() => judgeBases.value[engineId.value] ?? engine.value.defaultBase)

// 评测引擎描述，面板与设置浮层共用同一份
const judgeSettings = computed(() => ({
  id: engine.value.id,
  label: engine.value.label,
  hint: engine.value.hint,
  executesCode: engine.value.executesCode !== false,
  base: judgeBase.value,
}))

const connection = ref({ state: 'idle', message: '' })
let connectionProbe = null

function selectEngine(id) {
  engineId.value = id
  connection.value = { state: 'idle', message: '' }
}

function updateBase(value) {
  judgeBases.value = { ...judgeBases.value, [engineId.value]: value }
  connection.value = { state: 'idle', message: '' }
}

async function testConnection() {
  if (connection.value.state === 'checking') return
  if (typeof engine.value.health !== 'function') {
    connection.value = { state: 'idle', message: t('engine.selfTestUnsupported') }
    return
  }
  connectionProbe?.abort()
  connectionProbe = new AbortController()
  connection.value = { state: 'checking', message: t('engine.checking') }
  const result = await engine.value.health(judgeBase.value, connectionProbe.signal)
  connection.value = { state: result.ok ? 'ok' : 'bad', message: result.message }
}
// （旧的 cph.drafts「每语言草稿」已由 VFS 取代：启动时一次性迁移，见 services/vfs/migrate.js）

// ------------------------------------------------------------------ 测试用例
let caseSeq = 0

function createCase(seed = {}) {
  return {
    id: ++caseSeq,
    input: '',
    expectedOutput: '',
    actualOutput: '',
    status: 'idle',
    detail: '',
    // 编译期诊断那一行（目前只有「编译期确定的除以零」）。只活在内存里 ——
    // 用例回写只取 input / expectedOutput 两栏，它不会进 config.tests。
    note: '',
    verdict: '',
    // 这一轮判定用的比对方式（services/checkers.js 的 id）。空 = 还没跑过，
    // 卡片据此按内置默认算差异；跑完之后固定成当时那一档，见 runner 的 evaluateCase。
    checker: '',
    durationMs: null,
    stale: false,
    collapsed: false,
    ...seed,
  }
}

/**
 * 样例的唯一出处是**当前文件**（node.config.tests，即扩展抓来的原文）：
 * 切到哪个文件就显示哪个文件的样例；用户自己建的 .cpp、或题目还没抓过样例，
 * 面板就是空的 —— 绝不把上一个文件留下的那份接着用。
 * 用户改了面板里的两栏，也会（防抖）回写进这个文件的 config，见下面「用例回写」。
 *
 * 这正好是「抽题导入（样例为空）→ 打开题目页 → 扩展补抓 → 样例落回同一个文件」
 * 这条链路在界面上的收尾：补抓会重写该文件的 config，紧接着的一次树重建就把它带进面板，
 * 所以这里不需要（也不该有）第二条写 testCases 的通路 —— 导入回调里直接灌一份的话，
 * 万一用户在导入落地前切换了文件，灌进来的就是别的题的样例。
 *
 * @param {unknown} raw node.config.tests
 * @returns {Array<{ input: string, expectedOutput: string }>}
 */
function normalizeTests(raw) {
  const tests = Array.isArray(raw) ? raw : []
  // 扩展送来的样例是 { input, output }，评测面板那一侧叫 expectedOutput，在这层翻一下。
  // 两栏一律收成字符串：面板里是 textarea，写回文件也要是字符串，否则「有没有变」比不出来。
  return tests
    .filter((test) => test && typeof test === 'object')
    .map((test) => ({ input: String(test.input ?? ''), expectedOutput: String(test.output ?? '') }))
}

/** 两组样例是不是一模一样（只比用户能改的两栏） */
function sameTests(a, b) {
  return (
    a.length === b.length &&
    a.every((item, i) => item.input === b[i].input && item.expectedOutput === b[i].expectedOutput)
  )
}

const testCases = ref([])

/** 面板里这批样例是从哪个文件读来的（回写靠它认路；null = 还没有文件） */
let casesNodeId = null

/**
 * 每个文件上一轮的评测结果（卡片对象原样留存，按文件 id 记账）。
 *
 * 运行结论 / 实际输出 / 耗时只活在内存里，config.tests 只存输入与期望两栏；
 * 切文件时 testCases 会被整批重建，不做这一层的话切走一次再切回来就只剩空白卡片。
 * 切回来时用 sameTests 核对两栏：对得上才认这份结论（没改过代码就原样保留），
 * 对不上说明样例被外部换过，按新样例重建。
 *
 * stale 也一起留在缓存里 —— 「编辑 → 判定过期」按文件 id 落账（见下面那条），
 * 改过代码的文件回来时仍是「待重测」，没改过的才保持新鲜。
 */
const caseCache = new Map()

// ------------------------------------------------------------ 用例回写
// 用户手写的两栏跟着文件走：切走再切回来、刷新页面，都还在（原本是全局存 localStorage，
// 那正是「打开 B 题却看见 A 题样例」的来源）。只动 config.tests 这一个字段，
// 扩展抓来的其余字段（name / url / timeLimit…）原样保留。
const CASES_WRITE_DELAY = 500
let casesWriteTimer = 0
/** 欠着的那一笔：{ id, tests }。快照在**调度时**就取好 —— 之后 testCases 换成了别的文件也不影响它 */
let casesWritePending = null

// 只看用户手写的两栏：状态 / 耗时 / 运行结论的变化不该触发回写
const casesSignature = computed(() =>
  JSON.stringify(testCases.value.map(({ input, expectedOutput }) => [input, expectedOutput])),
)

function flushCasesWrite() {
  window.clearTimeout(casesWriteTimer)
  casesWriteTimer = 0
  const pending = casesWritePending
  casesWritePending = null
  if (!pending?.id) return

  const node = getNodeById(pending.id)
  if (!node || node.type !== 'file') return
  // 与文件里现存的一样就什么都不做 —— 否则「读回来 → 写回去 → 树重建 → 再读回来」会空转
  if (sameTests(normalizeTests(node.config?.tests), pending.tests)) return
  // 存回扩展那套字段名（{ input, output }），下次读回来才对得上
  void updateFileConfig(node.path, {
    ...node.config,
    tests: pending.tests.map(({ input, expectedOutput }) => ({ input, output: expectedOutput })),
  })
}

watch(casesSignature, () => {
  if (!casesNodeId) return
  casesWritePending = {
    id: casesNodeId,
    tests: testCases.value.map(({ input, expectedOutput }) => ({ input, expectedOutput })),
  }
  window.clearTimeout(casesWriteTimer)
  casesWriteTimer = window.setTimeout(flushCasesWrite, CASES_WRITE_DELAY)
})

// ------------------------------------------------------- 面板跟随当前文件
watch(
  activeNode,
  (node) => {
    // 上一份欠着的回写先发出去：改完用例立刻切文件，不该丢掉这一笔
    flushCasesWrite()
    const id = node ? node.id : null
    const seeds = normalizeTests(node?.config?.tests)
    // 内容没变就原样留着：一来保住每张卡上的运行结论（回写自己也会引发一次树重建），
    // 二来省掉「刚写进去又当成一次外部修改读回来」的空转
    if (id === casesNodeId && sameTests(testCases.value, seeds)) return
    // 切走前把这一批（含运行结论）记到它自己名下，切回来再取
    if (casesNodeId && id !== casesNodeId) caseCache.set(casesNodeId, testCases.value)
    casesNodeId = id
    const cached = id === null ? null : caseCache.get(id)
    testCases.value =
      cached && sameTests(cached, seeds) ? cached : seeds.map((seed) => createCase(seed))
  },
  { immediate: true },
)

const workspace = ref(null)
const editorPane = ref(null)
// 资源管理器：F2 / ⌘⌫ 两条快捷键要落进它里面去执行（见 SHORTCUT_TREE_HANDLERS）。
// 它在 Sidebar 的具名插槽里，而那是 v-show 切换的，所以实例一直都在、这个 ref 稳定可用。
const fileExplorer = ref(null)
const narrowWorkbenchRef = ref(null)
const mobileHubRef = ref(null)
const sidebarRef = ref(null)
const narrowStatusBarRef = ref(null)
// 侧栏那一栏的外层 .pane--tests，与它里面那层负责定宽的壳（折叠动画的裁切对象，
// 见下面的 pinSidebarWidth）
const sidebarPane = ref(null)
const sidebarInner = ref(null)
const running = ref(false)

// order 换序：splitter 恒 2；统一侧边栏在右时 editor 1 / tests 3，反之对调。
// flexBasis 两栏之和恒为 100% —— 折叠态靠侧栏那一栏收到 0%（见下），
// 全屏编辑则是编辑器自己不给 basis（另一栏整个不参与排版）
/**
 * 编辑区是否处于分屏（两片及以上）。
 *
 * 这一栏的「悬浮岛」身份只属于单窗格：那时 `.pane--editor` 就是一张卡，网格是卡里的内容。
 * 分屏后必须把外圈这颗岛撤掉（见 `.pane--editor.is-split`），否则窗格之间的呼吸缝只能
 * 落在卡的内部，读起来仍是「一张大卡里画了几条分割线」。
 * 判据取自布局真源（editorPanes 的叶子数），不另存一份状态。
 */
const paneSplit = computed(() => {
  if (layoutMode.value !== 'desktop-wide') return editorLeaves().length > 1
  // 底部横跨的评测岛已提升到 .workspace 外层（见 wideBottomTests），编辑网格里只剩代码窗格：
  // 此时「编辑区是否分屏」只数代码叶子，别把评测叶算进去（否则单窗格会被误套 is-split）。
  return (wideBottomTests.value ? editorLeaves().length : leaves().length) > 1
})
/**
 * 评测样例是否已移出为编辑区窗格（单活：此时侧栏那页只显示占位，不再挂第二份 TestPanel）。
 * 真源仍是布局树，这里只是让模板与 runAll 读得到同一个响应式结论。
 */
const testsPaneOpen = computed(() => hasTestsPane())

/* ------------------------------------------------- 底部横跨评测岛升格到工作区最外层
   底部横跨态（testsPaneSide() === 'bottom'）的评测岛不再画在编辑网格最下方一格：
   那一格只够到编辑区宽度，侧栏还会一路顶到底。现在改为 .workspace 的绝对定位子项，
   贴工作区底部、横跨侧栏与编辑区全宽；同时 .workspace 用 padding-bottom 让出同高的
   内容区，上方所有岛自然收缩到它上方。布局树一个字段都不动（比例、折叠、换边与存档
   全照旧），只是渲染位置从 EditorPaneGrid 挪到这里。 */
const wideBottomTests = computed(
  () =>
    layoutMode.value === 'desktop-wide' &&
    testsPaneOpen.value &&
    !testsRail.floating &&
    testsPaneSide() === 'bottom',
)

const wideBottomInfo = computed(() => {
  if (!wideBottomTests.value) return null
  const info = testsSplitInfo()
  return info && info.axis === 'y' ? info : null
})

/** 评测岛占可分配高度的比例（0–1；布局树里 ratio 始终是 a 支占比） */
const wideBottomShare = computed(() => {
  const info = wideBottomInfo.value
  if (!info) return 0
  return Math.min(0.98, Math.max(0.02, info.testsIsA ? info.ratio : 1 - info.ratio))
})

/** 工作区实测尺寸（只供横跨评测岛的像素高度与拖拽换算用） */
const wideBottomMetrics = ref({ height: 0, padTop: 0, gap: 6 })
const wideBottomHeightPx = computed(() => {
  if (!wideBottomTests.value) return 0
  const { height, padTop, gap } = wideBottomMetrics.value
  const avail = height - padTop * 2 - gap
  if (!(avail > 0)) return 0
  return avail * wideBottomShare.value
})

/** 工作区能分给「上方岛 + 缝 + 横跨评测岛」的净高（不含上下留白与一道 island-gap） */
function wideBottomAvailable() {
  const { height, padTop, gap } = wideBottomMetrics.value
  return Math.max(1, height - padTop * 2 - gap)
}

function syncWideBottomMetrics() {
  const surface = workspace.value
  if (!surface) return
  const rect = surface.getBoundingClientRect()
  const style = getComputedStyle(surface)
  const padTop = Number.parseFloat(style.paddingTop) || 0
  // --island-gap 会被 pxtorem 转成 rem，computed 值未必是 px：按单位还原
  const rawGap = style.getPropertyValue('--island-gap').trim()
  let gap = 6
  const gapNumber = Number.parseFloat(rawGap)
  if (Number.isFinite(gapNumber)) {
    gap = rawGap.endsWith('rem')
      ? gapNumber * (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16)
      : gapNumber
  }
  const next = { height: rect.height, padTop, gap }
  const prev = wideBottomMetrics.value
  if (prev.height !== next.height || prev.padTop !== next.padTop || prev.gap !== next.gap) {
    wideBottomMetrics.value = next
  }
}

/** 横跨评测岛上沿的分割条：拖动调整高度，向下拖到阈值收回浮岛（与网格内旧分割条同口径） */
const wideTestsResizing = ref(false)

function beginWideTestsResize(event) {
  if (event.button !== 0) return
  if (!wideBottomInfo.value) return
  const surface = workspace.value
  if (!surface) return
  event.preventDefault()
  syncWideBottomMetrics()
  const metrics = wideBottomMetrics.value
  const avail = wideBottomAvailable()
  const contentTop = surface.getBoundingClientRect().top + metrics.padTop
  const pointerId = event.pointerId
  rememberTestsRatio()
  wideTestsResizing.value = true
  document.body.style.cursor = 'row-resize'
  document.body.style.userSelect = 'none'

  const move = (moveEvent) => {
    if (moveEvent.pointerId !== pointerId) return
    if (moveEvent.buttons === 0) {
      stop(moveEvent)
      return
    }
    const topShare = Math.min(1, Math.max(0, (moveEvent.clientY - contentTop - metrics.gap / 2) / avail))
    const bottomShare = 1 - topShare
    const bottomPx = bottomShare * avail
    const collapsePx = Math.max(
      TESTS_RAIL_PX + 8,
      Math.min(TESTS_COLLAPSE_PX, avail * 0.35),
    )
    const expandPx = Math.max(collapsePx + 24, Math.min(TESTS_EXPAND_PX, avail * 0.5))
    const info = testsSplitInfo()
    if (testsRail.collapsed) {
      if (bottomPx < expandPx) return
      // 折叠时 tests 叶已摘掉；按根 split 重新展开，新叶在 b 支（底部）
      expandTestsPane({ ratio: topShare })
      return
    }
    if (!info || info.axis !== 'y') return
    if (bottomPx <= collapsePx) {
      collapseTestsPane()
      return
    }
    const ratio = info.testsIsA ? bottomShare : topShare
    setRatio(info.splitId, ratio)
  }

  const stop = (upEvent) => {
    if (upEvent?.pointerId != null && upEvent.pointerId !== pointerId) return
    wideTestsResizing.value = false
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('blur', stop)
    nextTick(() => syncWideBottomMetrics())
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  window.addEventListener('blur', stop)
}

function resetWideTestsSplitter() {
  const info = testsSplitInfo()
  if (!info) return
  resetTestsRail()
  resetRatio(info.splitId)
}

/** 拖拽评测岛时的「底部横跨」落点预览（铺满全宽，与升格后的落点形状一致） */
const wideTestsDropPreview = computed(
  () => layoutMode.value === 'desktop-wide' && testsDrop.value === 'bottom',
)
const wideTestsDropHeight = computed(() => {
  if (wideBottomTests.value) return wideBottomHeightPx.value
  return wideBottomAvailable() * 0.35
})

/** 横跨评测岛页头「再点一下折叠」：气泡与判定仍复用 EditorPaneGrid 那一套 */
function onWideBottomToggleCollapse(point) {
  editorPane.value?.toggleTestsCollapseAt(point)
}

function onWideBottomDragStart(event) {
  beginTestsPaneDrag(event, 'island')
}
const editorPaneStyle = computed(() => ({
  order: panelPosition.value === 'right' ? 1 : 3,
  // 像素直连拖拽期间：编辑器只负责填满剩余空间（面板宽由 tests 的像素 flex-basis 定死），
  // 其余时刻仍走百分比 basis（含折叠态，图标栏固定 44px 那套逻辑不变）。
  ...(mdFullscreen.value
    ? {}
    : dragPanelPx.value !== null
      ? { flexGrow: 1, flexShrink: 1, flexBasis: '0px' }
      : { flexBasis: `${editorShare.value}%` }),
}))
const testsPaneStyle = computed(() => ({
  order: panelPosition.value === 'right' ? 3 : 1,
  // 像素直连拖拽期间：面板宽直接定为像素值（1:1 跟手，绕开百分比/舍入），
  // 之外走百分比：折叠期间给 0%（动画的终点），折叠到底后元素被 display 摘掉。
  ...(dragPanelPx.value !== null
    ? { flexGrow: 0, flexShrink: 0, flexBasis: `${dragPanelPx.value}px` }
    : { flexBasis: panelVisible.value ? `${100 - editorShare.value}%` : '0%' }),
}))
// 折叠后顶替侧栏的那条图标栏：恒贴在侧栏那一侧的最外侧
// （侧栏在右 → 排在最后；在左 → 排在最前），所以 order 是 4 / 0 这一对端点值
const activityBarStyle = computed(() => ({
  order: panelPosition.value === 'right' ? 4 : 0,
}))
// 图标栏要画面板表与「当前停在哪个面板」。表本身归 Sidebar（cp.sidebarTab 只有那一份），
// 经 defineExpose 透传上来；首帧 ref 还没落地时先给空数组，下一 tick 即补齐（不会闪一下布局）
//
// 窄屏（2026-12-10）高亮要在**这里**重算，不能沿用 Sidebar 的 `active`：那一份的判据是
// `activeTab`（抽屉里停在哪一页），而窄屏抽屉只剩文件树，两个面板入口的真实状态变成了
// 「抽屉开着没有」与「底部评测岛开着没有」—— 它们都只有 App 知道（panelVisible / 测试岛）。
// 判据写在这里的另一个理由：Sidebar 的 panels 仍是桌面那一份原样，A 组断言不受影响。
const isDesktopWide = computed(() => layoutMode.value === 'desktop-wide')
const isCompactLayout = computed(() => layoutMode.value !== 'desktop-wide')
const isDesktopNarrow = computed(() => layoutMode.value === 'desktop-narrow')
const isMobileLayout = computed(() => layoutMode.value === 'mobile')

const sidebarPanels = computed(() => {
  const list = sidebarRef.value?.panels ?? []
  if (isDesktopWide.value) return list
  return list.map((panel) => {
    if (panel.id === 'explorer') return { ...panel, active: panelVisible.value }
    if (panel.id === 'tests') {
      return {
        ...panel,
        active: narrowTestsOpen.value,
        detached: false,
        statusDot: null,
      }
    }
    return panel
  })
})

/** 电脑窄屏底部评测面板样式（LAYOUT_SPEC §3.3）：默认 240px，上限 75% 工作区高度，支持一键最大化 */
const narrowTestsStyle = computed(() => {
  if (!isDesktopNarrow.value || !narrowTestsOpen.value || narrowTestsMaximized.value) return {}
  return {
    flexBasis: `${narrowTestsHeight.value}px`,
    height: `${narrowTestsHeight.value}px`,
  }
})

/** 电脑窄屏底部评测面板与上方编辑区之间那道缝里的拖拽手柄（与其它岛间 .ide-splitter 同款） */
const narrowTestsResizing = ref(false)

function beginNarrowTestsResize(event) {
  if (!isDesktopNarrow.value || event.button !== 0) return
  const surface = workspace.value
  if (!surface) return
  event.preventDefault()
  if (narrowTestsMaximized.value) narrowTestsMaximized.value = false
  const startY = event.clientY
  const startHeight = narrowTestsHeight.value
  const pointerId = event.pointerId
  narrowTestsResizing.value = true
  document.body.style.cursor = 'row-resize'
  document.body.style.userSelect = 'none'

  const move = (moveEvent) => {
    if (moveEvent.pointerId !== pointerId) return
    if (moveEvent.buttons === 0) {
      stop(moveEvent)
      return
    }
    const wsHeight = surface.clientHeight || window.innerHeight
    const maxH = Math.max(MIN_NARROW_TESTS_HEIGHT, Math.floor(wsHeight * 0.75))
    const nextH = Math.round(startHeight + (startY - moveEvent.clientY))
    narrowTestsHeight.value = Math.max(MIN_NARROW_TESTS_HEIGHT, Math.min(maxH, nextH))
    editorPane.value?.layout()
  }
  const stop = (upEvent) => {
    if (upEvent?.pointerId != null && upEvent.pointerId !== pointerId) return
    narrowTestsResizing.value = false
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('blur', stop)
    editorPane.value?.layout()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  window.addEventListener('blur', stop)
}

// 触摸屏默认开启的「键盘模式」：键盘弹起时整块应用收缩到键盘上方（见 .app.is-keyboard），
// 并保证滑动只滚动、轻点输入框才唤键盘。鼠标设备上它不生效，行为与之前完全一致。
// keyboardUp 是「键盘**真的**弹着」（visualViewport 实测收缩），窄屏贴底那条图标栏靠它
// 收起来（见 .app.is-typing 那条规则）——active 在整台触摸设备上恒真，分不出弹没弹。
const {
  active: keyboardMode,
  shortViewport,
  keyboardUp,
  viewportHeight,
} = useMobileKeyboard()

// 触屏编码快捷栏（方案 A：竖屏/平板贴底横排，手机横屏贴侧边栏竖排）：
// 显隐按「触屏 + 焦点在 Monaco 编辑区 + 未被收键盘抑制 + 非实体键盘输入态」判定，
// 同时兼容停靠软键盘、悬浮软键盘与外接实体键盘（蓝牙 / 磁吸 / USB）。
const editorFocused = ref(false)
const accessorySuppressed = ref(false)
// 停靠键盘视口恢复（可能是返回键收起，也可能是切到悬浮模式）：收起整栏并在编辑区右下角留极小唤起钮，
// 滑代码/点外部随焦点清除自动消失，切悬浮模式点一下或直接敲字/点正文即刻展开。
const accessoryRecallable = ref(false)
// 实体键盘接管态：触屏平板连接蓝牙/磁吸键盘敲字时自动隐藏快捷栏与唤起钮，点编辑区换光标也不反复弹出；
// 切回停靠软键盘（keyboardUp → true）或用悬浮软键盘打字（无物理扫描码的编辑）时自动恢复。
const HW_KEY_WINDOW_MS = 450
const HARDWARE_KEY_CODE_RE =
  /^(Key[A-Z]|Digit[0-9]|Numpad|Space|Tab|Escape|Arrow|Home|End|PageUp|PageDown|Delete|Insert|Minus|Equal|Bracket|Backslash|IntlBackslash|Semicolon|Quote|Backquote|Comma|Period|Slash|Shift|Control|Alt|Meta|F([1-9]|1[0-2]))/
const hardwareKeyboardActive = ref(false)
let lastHardwareKeyAt = 0

function noteHardwareKeyboard(event) {
  if (!keyboardMode.value || !event.isTrusted || keyboardUp.value) return
  const code = event.code
  if (!code) return
  if (HARDWARE_KEY_CODE_RE.test(code)) {
    lastHardwareKeyAt = performance.now()
    if (!hardwareKeyboardActive.value) {
      hardwareKeyboardActive.value = true
      accessoryRecallable.value = false
    }
    return
  }
  // 极少数安卓 OEM 软键盘可能对 Enter/Backspace 补写同名 code，不拿它首次触发实体态；
  // 但已处于实体键盘态后，实体 Enter/Backspace 需续期时间窗，避免被 onDidEdit 误认成悬浮软键盘输入。
  if (hardwareKeyboardActive.value && (code === 'Enter' || code === 'Backspace')) {
    lastHardwareKeyAt = performance.now()
  }
}
const viewportWidth = ref(typeof window === 'undefined' ? 0 : window.innerWidth)
const windowHeight = ref(typeof window === 'undefined' ? 0 : window.innerHeight)

function syncWindowMetrics() {
  viewportWidth.value = window.innerWidth
  windowHeight.value = window.innerHeight
}

function isFocusedInEditor() {
  const el = document.activeElement
  return el instanceof Element && Boolean(el.closest('.monaco-editor'))
}

let focusOutTimer = 0

function onEditorFocusIn(event) {
  if (focusOutTimer) {
    window.clearTimeout(focusOutTimer)
    focusOutTimer = 0
  }
  const inEditor =
    event.target instanceof Element && Boolean(event.target.closest('.monaco-editor'))
  editorFocused.value = inEditor
  if (inEditor) {
    accessorySuppressed.value = false
    accessoryRecallable.value = false
  }
}

function onEditorFocusOut() {
  if (focusOutTimer) window.clearTimeout(focusOutTimer)
  // Monaco 的 focusEditor() 会先 blur 再 focus（间隔约 2ms），留 60ms 窗口吸收这次瞬时重聚焦，
  // 避免悬浮键盘下换光标时快捷栏闪一下并丢掉滚动位置。切到其它输入框或点收键盘仍会立即生效。
  focusOutTimer = window.setTimeout(() => {
    focusOutTimer = 0
    const focused = isFocusedInEditor()
    editorFocused.value = focused
    if (!focused) accessoryRecallable.value = false
  }, 60)
}

// 停靠键盘弹起时解除抑制并同步焦点；停靠键盘视口恢复（keyboardUp: true → false）时立刻收起整栏
// 并切到可唤起小钮态（accessoryRecallable）：返回键收键盘后滑代码/点外部会自动消失，
// 切到悬浮模式则可一键唤起，或直接敲字（onDidEdit）/ 轻点正文（-monaco-gesturetap）自动展开。
watch(keyboardUp, (up, prev) => {
  if (up) {
    hardwareKeyboardActive.value = false
    accessorySuppressed.value = false
    accessoryRecallable.value = false
    editorFocused.value = isFocusedInEditor()
  } else if (prev) {
    accessorySuppressed.value = true
    accessoryRecallable.value =
      !hardwareKeyboardActive.value && editorFocused.value && isFocusedInEditor()
  }
})

function onEditorGestureTap(event) {
  if (event.defaultPrevented || !accessorySuppressed.value || hardwareKeyboardActive.value) return
  const inEditor =
    event.target instanceof Element && Boolean(event.target.closest('.monaco-editor'))
  if (!inEditor) return
  accessorySuppressed.value = false
  accessoryRecallable.value = false
  editorFocused.value = true
}

function recallTouchAccessoryBar() {
  hardwareKeyboardActive.value = false
  accessorySuppressed.value = false
  accessoryRecallable.value = false
  editorFocused.value = true
}

const showTouchAccessoryBar = computed(
  () =>
    keyboardMode.value &&
    editorFocused.value &&
    !accessorySuppressed.value &&
    !hardwareKeyboardActive.value &&
    !mdFullscreen.value,
)

const showTouchAccessoryRecall = computed(
  () =>
    keyboardMode.value &&
    editorFocused.value &&
    accessorySuppressed.value &&
    accessoryRecallable.value &&
    !hardwareKeyboardActive.value &&
    !mdFullscreen.value,
)

// 手机横屏（可视高 < 320 或屏高 < 500，且宽度充裕 ≥ 500 且横大于竖）：切为侧边栏内侧竖排轨，0px 高度开销
const accessoryVertical = computed(() => {
  const w = viewportWidth.value
  const vvh = viewportHeight.value
  return w >= 500 && w > vvh && (vvh < 320 || windowHeight.value < 500)
})

// 横排且下方没有折叠侧边栏时（停靠键盘弹起 / 宽屏平板 / 窄屏顶置图标栏 / 侧栏展开）：
// 与上方代码岛保持 6px 缝与顶部圆角，下方改为直角直通最底边；
// 窄屏悬浮键盘且底部有折叠图标栏时保持四角圆角独立岛，浮在折叠侧边栏上方。
// 2026-12-11：窄屏折叠栏固定贴底（「折叠方向」选项已删），原先那句
// `narrowCollapseSide.value === 'bottom'` 恒真，直接去掉。
const accessoryFlushBottom = computed(
  () =>
    showTouchAccessoryBar.value &&
    !accessoryVertical.value &&
    !(isMobileLayout.value && mobileLevel.value === 'editor' && !keyboardUp.value),
)

function onTouchAccessoryAction(payload) {
  editorPane.value?.execTouchKey?.(payload)
}

function dismissTouchKeyboard() {
  if (focusOutTimer) {
    window.clearTimeout(focusOutTimer)
    focusOutTimer = 0
  }
  accessorySuppressed.value = true
  accessoryRecallable.value = false
  const activeEl = document.activeElement
  if (activeEl instanceof HTMLElement && activeEl !== document.body) {
    activeEl.blur()
  }
  editorFocused.value = false
}
// 页头耗时 = 本轮最慢的那张卡片，口径与卡片完全一致（只计运行段）：
// 编译 / 链接 / 排队 / WASI 启动都不算，跑完一批后不会比最快的样例大出一个量级。
const elapsed = computed(() => {
  let max = 0
  for (const item of testCases.value) {
    if (typeof item.durationMs === 'number' && item.durationMs > max) max = item.durationMs
  }
  return max
})
const dragging = ref(false)
// 像素直连拖拽：非 null 表示「拖拽中直接按像素定位侧栏内容宽」，绕开 flex-basis 百分比
// + 分隔条占位 + 逐次舍入这三层，让蓝线严格 1:1 跟手（多轮折叠展开后也不漂移）。
// null 时走正常的百分比流（editorShare）。见 move / handoffDrag / finish。
const dragPanelPx = ref(null)

// 拖拽手势的状态位（都只在一次按下—松手之内有意义，见 beginDrag / handoffDrag）：
// - dragLive：手势还活着（window 上的 move / up 监听还挂着）。
//   注意它和 dragging 是两码事：越界翻转期间手势不结束，而 dragging 照旧为真 ——
//   两条路径都不再摘它（摘它是为了给已删的 CSS 补间让路，见 handoffDrag）。
// - handoffPending：一次越界翻转还没落到 panelVisible 上（VT 的更新回调是异步的），
//   这期间再来的重复触发要挡掉，否则同一帧翻两次等于没翻。
let dragLive = false
let handoffPending = false

let abortController = null

// -------------------------------------------------------------- 布局切换
// 「往另一侧翻」这套动作（View Transitions 一条路，无 VT 直切）在 services/shellSettings.js
// 的 flipPanelPosition() —— 设置下拉菜单里的「侧边栏位置」也走那一个出口，
// 所以这里不另写一份。关键约束不变：那里只改 order，DOM 结构与 Monaco 实例都不动，
// 因此切换布局不会触发编辑器销毁重建（不会闪屏）。

// ------------------------------------------------------------------ 折叠规则
// 编辑器最窄 24%（= 面板最宽 76%）。面板最低宽度是 .pane--tests 的 min-width 那组值
// （宽屏 240px、窄屏按内容宽 50%，读 .workspace 的三个 CSS 变量），不在这里再写一份。
// 拖拽上线就是「编辑器最窄 24%」对应的面板最宽 76%；面板能拖多窄由 CSS min-width 决定。
const MIN_SHARE = 24
// 「折叠之后侧栏真正占的宽度」= 那条图标栏（ActivityBar 的 .activity-bar，44px；
// 2026-10-26 按用户「收窄一点」从 48 收来），
// 也就是**宽屏**折叠态下分隔条停的位置。它**不再直接当折叠判定边界**（2026-10-11 改）：
// 真正的边界取它与「展开到最窄时分隔条停的位置」的中点，见 measureLimits 的 hingePx。
// ⚠️ 窄屏例外：那里既不用这条 44px，也不用中点，改用固定的指针容差 NARROW_HINGE_PX（见下）。
// 44 会被 postcss-pxtorem 转成 rem、跟着全局缩放走（见 ActivityBar.vue 里那条注释），
// 所以这里只存设计值，实际像素在 measureLimits 里乘 uiScale。
const ACTIVITY_BAR_PX = 44

// 窄屏折叠折点：指针离侧栏那一侧的边缘 **30px** 以内就折叠（2026-10-13 用户第二次改口径）。
// 上一版窄屏取的是 `minPanelPx / 2`（「最窄宽度的一半」，因为窄屏折叠后图标栏是通栏横条、
// 折叠停位等价于 0）—— 390 档实测落在离边缘 94.5px 处，手指拖到一半稍一用力就越线，用户报
// 「感觉容易误触」。30 是**指针容差**，与 TAP_SLOP 同一性质：UI 缩放改的是界面元素的逻辑尺寸，
// 不改手指的物理活动范围，所以**不乘 uiScale**（不同于 ACTIVITY_BAR_PX —— 那是某个元素的实际宽度）。
// 坐标系与 hingePx 相同：`panelW` 就是指针到面板边缘的像素距离（见 move()），所以「离边缘 30px」
// 直接写成 `hingePx = 30`，不用换坐标。
const NARROW_HINGE_PX = 30

// 拖拽与方向键共用的虚拟比例：它可能超出面板能压缩的范围，用来表达「鼠标离边缘还有多远」。
// 面板可见时它就等于 editorShare；折叠后 editorShare 冻结在折叠前的宽度（展开时原样回来），
// 虚拟比例则继续跟着鼠标走，好判断什么时候拖离了边缘。
let virtualShare = editorShare.value

// 量一次工作区，推出拖拽界线
function measureLimits() {
  const surface = workspace.value
  if (!surface) return { width: 1, paneSpace: 1, left: 0, contentRight: 1, minPanelPx: 0, maxPanelPx: 1, collapsedPx: 44, hingePx: 22, maxShare: 24, edgeShare: 100 }
  // 百分比 flex-basis 是按「内容盒」算的，而 getBoundingClientRect 含外侧留白，
  // 用后者会把鼠标位移折算小了、分隔条跟不满 1:1，所以这里要扣掉 padding。
  const style = getComputedStyle(surface)
  const width =
    surface.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight) || 1
  // 面板最低宽度读的是 .workspace 上那三个 CSS 变量（和 .pane--tests 的 min-width 同源，
  // 免得同一个数字在样式与 JS 里各写一份）：内容宽 × ratio，再卡进 [floor, cap]。
  // floor / cap 是「逻辑尺寸」（100% 下的设计值），要随全局缩放一起变大，所以这里乘一次
  // scale；ratio 是相对工作区物理宽度的比例，不乘。CSS 侧同款乘法见 .pane--tests 的 calc。
  const cssNumber = (name, fallback) => {
    const value = Number.parseFloat(style.getPropertyValue(name))
    return Number.isFinite(value) ? value : fallback
  }
  const scale = uiScale.value
  const panelMin = Math.max(
    cssNumber('--tests-min-floor', 160) * scale,
    Math.min(cssNumber('--tests-min-cap', 240) * scale, width * cssNumber('--tests-min-ratio', 0.5)),
  )
  // 折叠之后侧栏占的宽度：那条图标栏，随全局缩放一起变大（见 ACTIVITY_BAR_PX）
  const collapsedPx = ACTIVITY_BAR_PX * scale
  // 折叠 / 展开的分界线：取「折叠后分隔条停的位置」与「展开到最窄时分隔条停的位置
  // （panelMin）」的中点（2026-10-11 用户定的口径）。于是这条线本身就是判据 ——
  // 面板比它窄就折叠、比它宽就展开，两侧各留一段对称的死区（面板已经被 min-width / 折叠宽度
  // 顶住、无法再变），越过中点才算改状态。两个端点都含 scale，中点自动跟着缩放走。
  // ⚠️ 窄屏（isNarrowLayout）不走这个中点，改用固定的指针容差 NARROW_HINGE_PX（2026-10-13
  // 用户第二次改口径，理由见那个常量）：窄屏折叠后图标栏是一条通栏横条、横向上什么都没拿走，
  // 中点会落在「最窄宽度的一半」——390 档离边缘 94.5px，太远、容易误触。宽屏照旧。
  const hingePx = isCompactLayout.value ? NARROW_HINGE_PX : (collapsedPx + panelMin) / 2
  // 分隔条的**净占宽**：热区盒（--splitter-hit，触屏 24px）减去它那条负外边距，
  // 真正从两栏手里拿走的只有 --island-gap（现 6px）—— 两个值都由样式表的 calc 决定，
  // 这里只按实测 rect 反推，不复制任何数字。
  //（样式表 .splitter 那段注释里有算式；缩放时三者同乘 --ui-scale，差值不变）。
  // 两个数都要读：宽度用 rect（缩放后的真实值），外边距用计算值（负的，抵消一部分宽度）。
  const splitterEl = surface.querySelector('.splitter')
  const splitterRect = splitterEl?.getBoundingClientRect().width ?? 0
  const splitterStyle = splitterEl ? getComputedStyle(splitterEl) : null
  const splitterOuter =
    splitterRect > 0 && splitterStyle
      ? splitterRect +
        (Number.parseFloat(splitterStyle.marginLeft) || 0) +
        (Number.parseFloat(splitterStyle.marginRight) || 0)
      : 0
  // 两栏真正能分到的宽度：百分比 flex-basis 是按**内容宽** width 算的，可这一行里还有个分隔条，
  // 于是每条 basis 都会被按比例缩掉一点（shrink 权重 = 各自 basis，所以面板那条少的正是
  // splitterOuter × 面板占比）。松手反算占比时除以它才是「这块地方真有多宽」（见 finish）。
  const paneSpace = Math.max(1, width - splitterOuter)
  return {
    width,
    // 两栏可分的总宽（= 内容宽 − 分隔条净占宽），见上面那段
    paneSpace,
    // 内容盒左右边界：像素直连拖拽里，把鼠标位置直接换算成面板内容宽
    left: surface.getBoundingClientRect().x + Number.parseFloat(style.paddingLeft),
    contentRight: surface.getBoundingClientRect().x + Number.parseFloat(style.paddingLeft) + width,
    // 面板内容宽（像素）的合法区间：下限是 CSS min-width 那组值，上限是「编辑器最窄 24%」留给面板的余量
    minPanelPx: panelMin,
    maxPanelPx: (width * (100 - MIN_SHARE)) / 100,
    // 折叠态下侧栏真正占的宽度（面板宽的坐标系）；百分比路径的折叠线仍按它算
    collapsedPx,
    // 折叠 / 展开的分界（像素直连）：面板宽压到它以下折叠，撑到它以上展开
    hingePx,
    // 百分比路径（键盘方向键 / reclamp）的编辑器占比上限：面板顶到最窄时编辑器该占多少。
    // ⚠️ 分母必须是 paneSpace、且只扣 panelMin（2026-11-02 修）：百分比 basis 的缩小由两栏
    // 按各自 basis 分担，分隔条的净占宽已经落在 paneSpace 里；照 width 再扣一次 splitterRect
    // 会把这条线算**低**一截（1400 宽 / 240 面板实测 80.0 对 80.92）。拖到最窄松手时存下的
    // 是 80.92，于是它一直是个「越界值」—— 任何一次 resize（软键盘弹起就是一次）触发
    // reclampShare 都会把它夹到 80.0，面板当场凭空胖十几像素；夹取又是单向的（Math.min
    // 只压不放），收键盘也不回去。用户报的「键盘一弹侧栏就变宽一截」正是这一条。
    maxShare: ((paneSpace - panelMin) / paneSpace) * 100,
    edgeShare: ((width - collapsedPx) / width) * 100,
  }
}

// 百分比收口规则，只服务方向键（nudgeShare）与窗口变化收敛（reclampShare）——
// 鼠标拖拽已改走 move() 的像素直连，不再经过这里。
// 面板可见时被 maxShare 卡在最窄、顶到 edgeShare（= 折叠之后的宽度）才折叠；
// 折叠后往回走到 maxShare（最窄宽度）就展开，编辑器占比落在与最窄宽度一致的位置。
function applyShare(raw, limits) {
  const share = Math.round(Math.min(limits.maxShare, Math.max(MIN_SHARE, raw)) * 10) / 10
  if (panelVisible.value) {
    editorShare.value = share
    if (raw >= limits.edgeShare) panelVisible.value = false
    return
  }
  if (raw <= limits.maxShare) {
    editorShare.value = share
    panelVisible.value = true
  }
}

// 像素直连越过阈值（折叠 / 展开）：交给与「单击分隔条」完全同一套折叠 / 展开。
// 手势不结束 —— 监听留着，好让光标反向再越过对面阈值时能接着触发（不然一次按住只能翻一下）。
// 摘 is-dragging 这件事已经不需要了：它本来是给 CSS 补间让路用的（那条
// `.workspace.is-dragging .pane { transition: none }` 会让过渡整段失效），而折叠现在
// 只有 View Transitions 一条路（走 ::view-transition 伪元素、跟这个类无关）、无 VT 直切，
// 没有什么要让它。反过来摘掉有害：pinSidebarWidth 会把内层壳钉成 flex: 0 0 auto，靠那条
// .is-dragging .pane__inner.is-fixed 覆盖规则才能恢复流体，摘了拖拽就跟手迟一帧
// （用户报的「几轮展开后不跟手」正是这一条）。所以两条路径一律不摘（2026-10-14 统一）。
//
// 落点按占比定：展开落到最窄宽度（minPanelPx 反算出的 editorShare），折叠则从当前拖到的
// 像素宽反算出的占比起算 —— 让 togglePanel 的动画起点/终点接得上，也与键盘 / reclamp 共用
// 同一套舍入口径。
function handoffDrag(expand, limits) {
  if (handoffPending) return
  handoffPending = true
  if (expand) {
    // 展开：**只**动占比，不提前把像素直连接管（dragPanelPx 保持 null）。
    // 折叠态那一帧的 flex-basis 必须是 0% —— 那是展开动画的起点。这里一旦钉成 minPanelPx，
    // 面板会在仍挂着 is-collapsed（图标栏还占着 44px、侧栏挤在它右边）时就整块撑到最窄，
    // 分隔条先跳到「折叠位 + 最窄宽」处，动画收尾图标栏让位时又往回收 44px —— 看着就是
    // 「展开那一下出现在别处，动画结束还再跳一次」（2026-10-11 用户报）。
    // 钉子交给翻转后的下一帧：那时 panelVisible 已为真，move 的展开分支会按指针位置把
    // dragPanelPx 夹进 [minPanelPx, maxPanelPx]，动画期间占比与像素都等于最窄宽，不会抖动。
    editorShare.value = Math.round(((limits.width - limits.minPanelPx) / limits.width) * 100 * 10) / 10
  } else {
    // 折叠：把当前拖到的像素宽反算回占比，作为折叠动画的起点（早于最窄时就松手也不跳）
    if (dragPanelPx.value !== null) {
      editorShare.value = Math.round(((limits.width - dragPanelPx.value) / limits.width) * 100 * 10) / 10
    }
    dragPanelPx.value = null
  }
  nextTick(() => togglePanel())
}

// 跨端切换时默认收起窄屏/手机端文件抽屉与评测面板，不污染 desktop-wide 的停靠位置与状态（LAYOUT_SPEC §5.3）
watch(layoutMode, (next, prev) => {
  if (next === 'desktop-narrow') {
    narrowDrawerVisible.value = false
    narrowTestsOpen.value = false
    narrowTestsMaximized.value = false
  } else if (next === 'mobile') {
    closeMobileOverlay({ clearAll: true })
    setMobileJudgeSheet('collapsed')
    deactivateViews()
    if (fileTabs().length > 0) enterMobileEditor()
    else returnToMobileHub()
  }
  if (prev && next !== prev) {
    sidebarPinned.value = false
    if (sidebarInner.value) sidebarInner.value.style.width = ''
    nextTick(() => {
      if (panelVisible.value) pinSidebarWidth()
      editorPane.value?.layout()
    })
  }
})

// 越界翻转真正落到 panelVisible 上时才解锁，重复的那一帧才有得挡。
watch(panelVisible, () => {
  handoffPending = false
})

function nudgeShare(delta) {
  virtualShare = Math.min(100, Math.max(MIN_SHARE, virtualShare + delta))
  applyShare(virtualShare, measureLimits())
}

// 面板最低宽度会随缩放变化（minTests 里的面板下限要乘 scale），窗口一窄 50% 那一项也会接手，
// 两者都让 maxShare 变小；而持久化里的比例不会自己跟着变回来。于是它一直是个「越界值」：
// 面板被 CSS 的 min-width 撑着，JS 眼里的合法区间却已经挪走了 —— 第一次拖拽时 applyShare
// 会一口气把它夹进新区间，表现就是「拖一下就猛地跳一段」。
// 这里只做收敛：越界才写回，本来就合法则原样不动。
function reclampShare() {
  if (!panelVisible.value) return
  // 窄屏整个跳过（2026-10-30）：那一档侧栏是浮在编辑区之上的抽屉，编辑区**不再分**侧栏那条
  // 宽度（见样式表「窄屏展开态」那块），所以这里的算式对它没有意义；照旧夹取反而有害 ——
  // 390 宽下 maxShare 只有 50 左右，手机横过来再竖回去，宽屏那份 60 就被永久夹成 50，
  // 侧栏凭空胖出一圈（实测 1200 宽：474 → 592）。窄屏里没有拖拽入口，占比也没处改，
  // 留着原值等回到宽屏再由那一次的 ResizeObserver 正常收敛才是对的。
  if (isCompactLayout.value) return
  applyShare(editorShare.value, measureLimits())
  virtualShare = editorShare.value
}

let layoutObserver = null
let reclampTimer = 0

// 缩放的收敛是确定性的（一次跳变由一个 nextTick 接住）；视口变化不能照搬：
// ResizeObserver 在拖窗口 / 切换视口的途中会喂进一串「过渡尺寸」，拿它们夹取会把用户的比例
// 永久改小 —— 夹取是单向的（Math.min 只压不放），尺寸涨回去也不会自己长回来。
// 所以等尺寸停稳 150ms 再收敛。
function scheduleReclamp() {
  window.clearTimeout(reclampTimer)
  reclampTimer = window.setTimeout(reclampShare, 150)
}

// 缩放一变，派生的面板最低宽度就变；nextTick 是为了让 --ui-scale 与新一轮排版都已生效
watch(uiScale, () =>
  nextTick(() => {
    syncWideBottomMetrics()
    reclampShare()
  }),
)

// 刚切到「底部横跨」时首帧度量一次（其余时机由 ResizeObserver 盯住工作区尺寸）
watch(wideBottomTests, (open) => {
  if (open) nextTick(syncWideBottomMetrics)
})

// 折叠 / 展开。折叠期间 editorShare 不动，所以展开回到的就是折叠前的宽度。
// 三条入口共用它：键盘（toggle-panel）、程序内调用（revealTestsPanel / switchSidebarPanel）、
// 以及鼠标 / 触摸端单击分隔条（在 beginDrag 的 pointerup 里认，见下）。
//
// 动画只有一条路径：**一次状态翻转 + View Transitions 补间**；闸门过不去就直切，
// 直切只翻状态，不做任何补偿动作（不挂 class、不守闸门、不等时长）。
//
// 这里原先还有一套纯 CSS 的两段式：宽度 200ms 伸缩（`.pane--tests.is-animating` 与
// ActivityBar 的 `flex-basis` transition）+ 180ms 后浮现（`panel-fade-in`），配一个
// `PANEL_LOCK_MS = 300` 的闸门与「接缝 / 残留」两处收尾；更早还试过「图标从一头飞到另一头」。
// 2026-10-14 连同无 VT 时的 CSS 兜底一起删干净了（见坑 46）：同一类动作留着两套降级形态，
// 只会让一部分设备上多出一种「半套」动画，而它在窄屏遮不住主轴翻转的跳变。
//
// 系统开了「减弱动效」：这时候整段走直切，不播 View Transitions。这道闸门必须在 JS 里守 ——
// base.css 那条 `* { animation-duration: 0.01ms }` 压不着 `::view-transition-*` 伪元素
// （通配选择器不匹配伪元素），光靠 CSS 拦不住。
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

// View Transitions 支持探测：侧栏折叠 / 展开与布局换边共用同一个判据
// （flipPanelPosition 里那道检查保持原样，这一轮只动侧栏这一条路径）
const canViewTransition = () => typeof document.startViewTransition === 'function'

// 过渡期间把两栏的 view-transition-name 临时摘掉（整屏交叉淡化，见 togglePanel 里的说明）。
// 必须在 startViewTransition **之前**同步改掉：旧快照那一刻就得是不带名字的状态，
// 所以直接操作 DOM 而不是走响应式（响应式要等 nextTick，晚一帧就来不及了）。
// 传 '' 恢复，让样式表里那两条 view-transition-name 重新生效（布局换边还要用）。
function setPaneTransitionNames(name) {
  workspace.value?.querySelectorAll('.pane').forEach((el) => {
    el.style.viewTransitionName = name
  })
}

// 内层定宽 + 外层裁切：把 .pane__inner 的宽度钉在外层 .pane--tests 的实测宽度上。
// 宽度一变，内层若跟着变，里面的文件树与用例卡片就会重排（文字反复换行、@container
// 规则反复重算），看着是「内容被挤扁」而不是「被推开」。钉住之后内层的排版一动不动，
// 由外层自己的 overflow: hidden 负责裁掉多出来的部分。
// 平时这个观察器跟着外层的实测宽度走（与流式布局等价），拖分隔条时整条规则让路
// （见样式表里 .is-dragging 那条），所以日常使用与流式没有区别。
const sidebarPinned = ref(false)
let sidebarPinObserver = null

function pinSidebarWidth() {
  const pane = sidebarPane.value
  if (!pane || !sidebarInner.value) return
  // 宽度取 rect 再四舍五入，不取 clientWidth：后者会把 663.99 截成 663，
  // 收尾那一帧就会把钉子钉在 663、下一帧再被 RO 改回 664 —— 白送一次 1px 的内容重排。
  // rect 是边框盒，.pane 恒为左右各 1px 边框，扣掉才是内容盒（= 内层该有的宽度）。
  const border = getComputedStyle(pane)
  const width = Math.round(
    pane.getBoundingClientRect().width -
      Number.parseFloat(border.borderLeftWidth) -
      Number.parseFloat(border.borderRightWidth),
  )
  // width 为 0 只会在整块被 v-show 收起时出现（题解全屏）。不能把 0 写进去：
  // 那会抹掉下次展开要用的那个宽度。
  if (!width) return
  sidebarInner.value.style.width = `${width}px`
  sidebarPinned.value = true
}

function syncSidebarPin() {
  // 折叠态不量：外层这时只有 1px（见样式表里 .pane--tests.is-collapsed），
  // 量了会把「展开要用的那个宽度」覆盖成 1px，下次展开就是一条缝。
  if (!panelVisible.value) return
  pinSidebarWidth()
}

function togglePanel({ instant = false } = {}) {
  // 四处不播动画，直接切：
  // - 调用方点名（题解全屏退出那一下整块布局是跳变的，没有可补间的起点，见 SHORTCUT_HANDLERS）；
  // - 系统开了「减弱动效」；
  // - 题解全屏还盖在上面（例如全屏里点运行，自动亮出评测面板但侧栏整块是藏着的）；
  // - 浏览器不支持 View Transitions（2026-10-14 拍板，见坑 46）：CSS 补间那条路在窄屏
  //   遮不住主轴翻转的跳变，与其留着一条「只在部分设备上好看」的动画，不如无 VT 就直切。
  // 窄屏（2026-12-10）：图标栏是常驻的，抽屉开合只挪正文那一块。View Transitions 会把
  // 整棵 root 拍成快照再交叉淡化，而窄屏的几何（抽屉绝对定位 + 遮罩 + 底栏让位）在快照
  // 里是**两套不同高度**的画面 —— 实感是整屏闪一下、底栏那 4 颗图标在半透明里叠影。
  // 所以窄屏直接换状态，不挂补间；宽屏一行都没动。
  const animate =
    !instant &&
    !mdFullscreen.value &&
    !reduceMotion.matches &&
    !isCompactLayout.value &&
    canViewTransition()

  // View Transitions 路径：只翻一次状态，宽度 / 位置全交给浏览器按快照补间。
  // 好处是动画期间 DOM 一动不动（不逐帧改 flex-basis），Monaco 也就不会逐帧重排 ——
  // 原先那套「宽度伸缩 + 浮现」的 CSS 两段式、以及伺候「逐帧改宽度」的接缝 / 残留补丁，
  // 都随两段式一起删了。
  //
  // 两栏的 view-transition-name 在这里被摘掉，故意不让它们各自成组：
  // 命名元素会成为独立过渡组，而组盒子在改尺寸时会把快照位图拉过去（文字横向变形）。
  // 摘掉之后两栏并进 root 快照，root 的盒子恒等于整个应用、尺寸不变，只剩透明度补间，
  // 拉伸在结构上不可能发生。代价是整屏交叉淡化——旧布局（带侧栏）与新布局会同时叠印。
  if (animate) {
    // 翻状态前先把定宽壳退回流体：VT 只翻一次 DOM，而旧钉子（折叠时可能已被写成 1px）
    // 会被原样带进快照，反而把内容压扁。
    sidebarPinned.value = false
    if (sidebarInner.value) sidebarInner.value.style.width = ''
    // 摘名字必须发生在 startViewTransition 之前：旧快照就得不带名字，
    // 否则两栏仍各自成组、组盒子改尺寸那条拉伸路径照旧。
    setPaneTransitionNames('none')
    const transition = document.startViewTransition(() => {
      panelVisible.value = !panelVisible.value
      virtualShare = panelVisible.value ? editorShare.value : 100
      return nextTick()
    })
    // 收尾：先恢复名字（布局换边还要用），再把钉子校准回这一帧的实测宽度
    // （折叠到底时不钉，见 syncSidebarPin）。成功与失败两路都要走，否则名字会永久留在 none。
    const settled = () => {
      setPaneTransitionNames('')
      if (panelVisible.value) pinSidebarWidth()
    }
    transition.finished.then(settled, settled)
    // 把「动画走完」这条出口交出去：调用方若要在展开后**接着做一件依赖侧栏可见的事**
    // （目前只有空编辑区那块板的「新建文件」行 / ⌥⌘N，见 createFileInExplorer），得等这之后 ——
    // 折叠态那层 `visibility: hidden` 要等 VT 的回调跑完（下一帧）才摘掉。
    return transition.finished
  }

  // 直切：一步到位（闸门过不去的都是这一路）。只翻状态，不挂任何动画 class；
  // 钉子交给 RO 那条路补。
  panelVisible.value = !panelVisible.value
  virtualShare = panelVisible.value ? editorShare.value : 100
  nextTick(() => {
    // 拖拽态不用补：越界翻转期间 dragging 一直是真（见 handoffDrag）
    if (panelVisible.value && isDesktopWide.value) pinSidebarWidth()
  })
}

/**
 * 窄屏：从文件树里把文件拖向编辑区时，先把侧栏抽屉收起来（2026-11-17）。
 *
 * 窄屏的侧栏是**覆盖在编辑区之上**的抽屉（见样式表那块注释），展开时指针底下永远是
 * 侧栏 / 遮罩。于是「拖文件到编辑区」这一整条路都走不通：`hitDropZone` 的命中元素不在
 * 编辑区里，`resolvePaneDrop` 也拿不到窗格 —— 鼠标和触摸一模一样，看着就是「手势没反应」。
 * 收起抽屉后编辑区露出来，同一次拖拽继续有效（幽灵在 body 上、指针监听在 window 上，
 * 源行只是被藏起来；`useTreeDrag` 每轮只在**真的离开树**时报一次，树内换目录不受影响）。
 *
 * 用 `instant`：拖拽中不要播 View Transition，那会把整个界面拍成快照，跟手的幽灵会顿一下。
 */
function collapsePanelForTreeDrag() {
  if (!isCompactLayout.value || !panelVisible.value) return
  togglePanel({ instant: true })
}

// 窄屏：从侧栏 / 活动栏把「评测」拖向编辑区时，同样先把抽屉收起来 —— 抽屉盖在编辑区之上，
// 不收的话指针底下永远是侧栏 / 遮罩，落点永远停在 `'sidebar'`，拖不进编辑区。
// 与 collapsePanelForTreeDrag 同口径；只在越过阈值、真正进入拖拽后触发（普通点击不受影响）。
watch(testsPaneDragging, (dragging) => {
  if (!dragging || testsPaneDragSource.value !== 'sidebar') return
  collapsePanelForTreeDrag()
})

/**
 * 新手引导读 / 写侧栏开合的注入点（2026-11-22）。
 *
 * 引导的三步手势全在服务层与 `EditorPaneGrid` 里判，可窄屏第一步必须先把抽屉收起来
 * （同 `collapsePanelForTreeDrag` 的理由：抽屉盖在编辑区上，不收就没有可拖的落点），
 * 而 `panelVisible` 是绑在本组件生命周期上的持久化 ref —— 只能在这里回填。
 * 体例与 `testsPaneDrag.settle` 一致：服务只声明「要什么」，落位留在知道布局的这一层。
 */
testsGuideLayout.sidebarOpen = () => panelVisible.value
testsGuideLayout.setSidebarOpen = (open) => {
  if (panelVisible.value !== open) togglePanel({ instant: true })
}

// 轻点的位移上限（与触摸端「轻点 / 滑动」的判定口径一致）：超过它算拖拽，不算轻点
const TAP_SLOP = 10

// 「单击分隔条 = 折叠 / 展开」的判定（2026-10-20 收紧，用户报「本是在拖动，却判定成点击」）。
// 手机端那条「按了没动就把占比原样退回」仍用上面的 TAP_SLOP；下面这三支只服务宽屏这条入口。
//
// 三条都过才算单击，任一条不过就按拖拽处理（拖拽不翻面）：
//   ① 横向位移 ≤ CLICK_SLOP —— **只量横向**：分隔条只做横向拖拽，纵向抖动不该被算成「动手了」。
//      鼠标 4px（点击抖动通常 ≤2px，仍有余量）；手指 / 笔沿用 10px —— 触屏点按的抖动本来就大，
//      压到 4 会让宽屏触控设备上「点一下收起」直接失灵。
//   ② 这一趟**真的改过面板宽**（> CLICK_WIDTH_EPS）—— 宽度跟手变过就是在拖。这条专治
//      「只挪了三四像素」：位移还在 slop 里，但面板已经被拖着变窄了，那就不是点击。
//   ③ 松手是 pointerup（pointercancel 一律不翻面，原样保留）。
//
// 为什么不用「按了多久」当判据：按住不动再松手仍然是点击意图，用时长卡它只会让「按一下想收起」
// 偶尔失灵；位移与宽度这两条已经把「在拖」这个意图分干净了。
const CLICK_SLOP_MOUSE = 4
const CLICK_SLOP_TOUCH = TAP_SLOP
// 宽度改动超过它才算「拖动过」：1px 是点击时按下点与松手点之间的常态抖动
const CLICK_WIDTH_EPS = 2

// 运行中照样能拖 / 能单击折叠（2026-10-18 去掉开头的 `if (running.value) return`）：
// 那条守卫是建仓时留下的，键盘方向键（nudgeShare）从来没有对应限制，于是同一段时间里
// 「按方向键能调宽、抓分隔条没反应」——编译一久（大数组带 vector 的用例可达 40s+）就只剩
// 干等。拖拽本身只写 dragPanelPx / editorShare，与 runCases 不共用任何状态；唯一要留意的
// 是运行中把侧栏收起来会看不见进度，但结果有 runNotify 那条常驻通知兜底。
function beginDrag(event) {
  // 只认主键（左键 / 触摸）：右键不该拖动分隔条。修复前 pointerdown 不看按键，
  // 右键按住一拖同样会改宽度，且松手还会弹原生菜单（现已被全局压掉）——
  // 与 EditorPaneGrid 的分屏分隔条（beginResize）同一条口径。
  if (event.button !== 0) return
  // 上一趟的手势还活着（多指 / 收尾没来）：这一下不另起炉灶
  if (dragLive) return
  const startPointerId = event.pointerId
  const surface = workspace.value
  if (!surface) return
  // 取消 pointerdown 会按规范抑制兼容的 mousedown/mouseup，用来阻断从分隔条起手的
  // 原生文字选中拖拽；配合 .workspace.is-dragging 的 user-select: none 双保险。
  // 注意别指望别的浏览器也像 Chrome 那样把 click 补回来——宽屏的单击折叠 / 展开因此不依赖 click，
  // 而是在下面的 pointerup 上自己认（见 stop；**窄屏没有这个入口**，2026-10-13 起去掉）。
  event.preventDefault()
  let moved = 0
  // 横向位移单独记一份：宽屏的单击判定只看它（见 CLICK_SLOP_*），纵向抖动不算「动手了」。
  // `moved` 仍按两轴取大值 —— 窄屏那条「原样退回占比」沿用的是触摸端「轻点 / 滑动」口径。
  let dragDx = 0
  const startX = event.clientX
  const startY = event.clientY
  // 按下那一刻的占比：窄屏的「轻点」要原样退回去（见 finish），否则按在热区里会把面板顶宽十几像素
  const startShare = editorShare.value
  const limits = measureLimits()
  // 面板在右时，面板内容宽 = 容器右边界到鼠标的距离；在左则 = 鼠标到容器左边界。
  // 像素直连按下图换算，跟手不打折、不累计误差（多轮折叠展开后也不漂移）。
  const panelOnRight = panelPosition.value === 'right'
  // 按下那一刻「按同一套像素直连算出来的面板宽」，只用来判断这一趟有没有真的改过宽度（判据 ②）。
  // 它的绝对值偏不偏不重要：热区是整块铺在细线一侧的 24px 盒子，按下点未必落在线上，
  // 但那个偏移在首尾两端同时出现、相减即消 —— 比的是差值。
  const pressPanelW = Math.max(
    limits.minPanelPx,
    Math.min(limits.maxPanelPx, panelOnRight ? limits.contentRight - startX : startX - limits.left),
  )
  dragging.value = true
  // 新手势：可能上一次的越界翻转还卡在 pending 上（例如中途被别的入口翻了状态），一并清掉。
  dragLive = true
  handoffPending = false

  // 抓住指针。折叠边界（= 折叠宽度与最窄宽度的中点）落在图标栏那一带，
  // 松手时指针可能已压在窗口边框上、甚至跑到窗口外，这一发 pointerup 就可能到不了页面。捕获之后事件始终投给
  // 分隔条，松手才算数 —— 这是「松开左键还在拖」的正解，下面 move 里那条是它失灵时的兜底。
  const captureTarget = event.currentTarget
  if (captureTarget instanceof Element && captureTarget.setPointerCapture) {
    try {
      captureTarget.setPointerCapture(event.pointerId)
    } catch {
      /* 指针已经失效（例如按下瞬间就抬起），忽略即可 */
    }
  }

  const move = (moveEvent) => {
    // 多指：只认起手那根手指，第二根手指的移动不参与改宽
    if (moveEvent.pointerId !== startPointerId) return
    // 兜底：只要收到一个「没按任何键」的移动，就当场收尾。buttons 对鼠标是按键位、
    // 对触摸是按住期间恒为 1，所以松手后的第一下晃动就会结束拖拽，
    // 不会再出现「已经松手，面板还跟着鼠标走」。
    if (moveEvent.buttons === 0) {
      stop(moveEvent)
      return
    }
    moved = Math.max(moved, Math.abs(moveEvent.clientX - startX), Math.abs(moveEvent.clientY - startY))
    dragDx = Math.max(dragDx, Math.abs(moveEvent.clientX - startX))
    // 面板目标内容宽（像素），由鼠标位置一次算到位
    const panelW = panelOnRight ? limits.contentRight - moveEvent.clientX : moveEvent.clientX - limits.left
    if (panelVisible.value) {
      // 展开态：[minPanelPx, maxPanelPx] 内是「可变宽」区间，面板严格 1:1 跟手；
      // 压到 minPanelPx 以下就是死区（钉在最窄不动），一直拖过 hingePx 才折叠 ——
      // hingePx 宽屏是「折叠后的分隔条位置」与「最窄时的分隔条位置」的中点，窄屏则是固定的
      // 30px 指针容差（见 NARROW_HINGE_PX），所以它是这条线上唯一的判据：比它窄就折叠
      //（侧栏在左时 = 指针往左越过它，在右时对称）。
      if (panelW <= limits.hingePx) {
        handoffDrag(false, limits)
        editorPane.value?.layout()
        return
      }
      if (moveEvent.pointerType !== 'mouse' && Math.abs(dragDx) < CLICK_SLOP_TOUCH) {
        // 触屏起手的小抖动先不跟手：松手时按「轻点」原样退回，避免面板凭空宽十几像素
      } else {
        dragPanelPx.value = Math.max(limits.minPanelPx, Math.min(limits.maxPanelPx, panelW))
      }
    } else {
      // 折叠态：蓝线钉在折叠位置（死区），直到鼠标越过 hingePx 才展开 ——
      // 与上面同一条线、同一个方向判据，不会「折叠要拖到底、展开只要抬一点」。
      if (panelW >= limits.hingePx) handoffDrag(true, limits)
    }
    editorPane.value?.layout()
  }
  // 收尾：摘监听 + 手势态归位。越界翻转中途（handoffDrag）**不走这里** —— 那时监听还留着，
  // 好让光标反向再越回来时能接着翻（不然一次按住只能翻一下）。
  const finish = () => {
    // 松手：把最终像素宽反算回 editorShare%（一次舍入），再退出像素直连回到百分比流
    if (panelVisible.value && dragPanelPx.value !== null) {
      // 窄屏的「轻点」什么都该不做，所以这里原样退回按下时的占比：像素直连的落点是「指针到边缘
      // 距离」（绝对量），而热区是一只 24px（触屏）的盒子、整个铺在细线**一侧**（侧栏在左时铺在
      // 右侧，由 calc 从 --splitter-hit − --island-gap 算出，在右时镜像到左侧，见样式表 .splitter），
      // 按在热区中间就等于把面板边缘当成指针 → 面板凭空宽十几像素并落盘。宽屏不必这么兜 ——
      // 那边轻点会整块翻面，这点宽度变化看不出来（且翻回来时落点由 togglePanel 决定）。
      // 分母是 **paneSpace**（内容宽 − 分隔条净占宽），不是 width：百分比 flex-basis 是按
      // 内容宽算的，而这一行里还要放下分隔条，于是每条 basis 都按自己的占比缩掉一点，
      // 面板那条少的正是「净占宽 × 面板占比」（现 6 × 面板占比）。老式子拿 width 当分母，
      // 等于把这段收缩算漏了 ——
      // 松手瞬间面板会当场窄 1~2px（实测 1400 宽：拖到 470.531 → 松手 469.172，差 1.36），
      // 就是用户报的「松手时有 1px 抖动」。
      // 舍入也一并收紧到 0.01%：0.1% 在 1400 宽上还有 ≤0.7px 的余量，松手照样看得见半像素位移。
      editorShare.value =
        isCompactLayout.value && moved <= TAP_SLOP
          ? startShare
          : Math.round((1 - dragPanelPx.value / limits.paneSpace) * 10000) / 100
      virtualShare = editorShare.value
    }
    dragPanelPx.value = null
    dragging.value = false
    dragLive = false
    handoffPending = false
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('blur', bail)
    document.removeEventListener('visibilitychange', onVisibility)
  }
  // 兜底收尾两条（2026-10-30 加）：系统手势（从屏幕边缘往回划、下拉通知栏、来电）会把整串
  // 指针事件直接吞掉 —— 页面既收不到 pointerup 也收不到 pointercancel，于是 dragging 永远为真，
  // 那条蓝把柄（`.splitter.is-active .ide-splitter__grip`，类由 dragging 绑上去）就一直亮着，直到下一次拖拽。手指
  // 明明已经抬起来了，这就是用户报的「有的时候松手之后蓝线还在」。窗口失焦、页面转到后台
  // 时一律按「松手」处理：那时候已经没人在按住这条线了。
  function bail() {
    finish()
  }
  function onVisibility() {
    if (document.visibilityState === 'hidden') finish()
  }
  const stop = (upEvent) => {
    // 只认起手那根手指的抬手
    if (upEvent.pointerId !== startPointerId) return
    // 判据 ② 必须在这里先算：下面 finish() 会把 dragPanelPx 清成 null
    const resized =
      dragPanelPx.value !== null && Math.abs(dragPanelPx.value - pressPanelW) > CLICK_WIDTH_EPS
    finish()
    editorPane.value?.layout()
    // 窄屏不给「单击分隔条 = 折叠 / 展开」这个入口（2026-10-13 用户要求「去掉窄屏模式里的
    // 点击拖拽线来折叠」）：窄屏的折点已经贴到离边缘 30px（见 NARROW_HINGE_PX），而分隔条停在
    // 最窄落点上，手指按住它稍一抖动就会被当成轻点、面板整块翻面。窄屏要收起请拖到底，
    // 或用底栏那枚箭头 / 图标栏那颗按钮 —— 那两条入口一直都有，与这里无关。
    if (isCompactLayout.value) return
    // 「单击」判定（2026-10-20 收紧，三条判据见 CLICK_SLOP_* 那段）：横向位移在 slop 内
    // **且**这一趟没真的改过面板宽，才算单击。拖到贴边那次折叠因此不会被松手这一下再翻回去。
    // 特意不看原生 click：pointerdown 里的 preventDefault 会抑制兼容鼠标事件，
    // 各浏览器补不补回 click 并不一致，所以在自己的 pointerup 上收口。
    if (upEvent.type !== 'pointerup') return
    const slop = upEvent.pointerType === 'mouse' ? CLICK_SLOP_MOUSE : CLICK_SLOP_TOUCH
    if (dragDx > slop || resized) return
    togglePanel()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
  window.addEventListener('blur', bail)
  document.addEventListener('visibilitychange', onVisibility)
}

// ------------------------------------------------------------------ 运行逻辑
/**
 * 运行开始时的清场。**actualOutput / detail 刻意不清**（2026-10-23 改）：
 * 清掉的话 ACTUAL 会先跳回占位语「尚未运行」，上一轮输出高于框的最小高度时整张卡片
 * 先塌一截、新结果回来再长回去 —— 用户报的「点运行，侧边栏卡片闪一下」就是这个。
 * 上一轮的输出留着，等新补丁（applyPatch）落下来整份替换；运行中的身份由徽标
 * 「运行中」与圆点的涟漪交代，旧输出不会被误读成这一轮的结果。
 * verdict / durationMs 仍然要清：它们没有「留旧值」这个选项，留着就是假判定。
 */
function resetCase(item) {
  item.status = 'running'
  item.verdict = ''
  item.durationMs = null
  item.stale = false
}

// 引擎送回的补丁直接落到对应卡片上，界面不需要知道用的是哪个引擎
function applyPatch(target, patch, index) {
  Object.assign(target, patch, { stale: false })
}

/**
 * 对拍那行提示的落点（见 services/runner.js 的 crossCheckBest）。
 *
 * 它与普通补丁的差别只在**到达时刻**：AC 之后 1–2 秒才回来，而中间界面很可能已经做过一次
 * 用例回写（flushCasesWrite → rebuildTree），把整批用例换成了新对象 —— 补丁若还落在旧的
 * testCase 引用上，卡片永远看不到（2026-10-31 实测：结论回来了、界面没变）。索引在整批
 * 重写前后是稳定的，所以按 index 去当前那一批里找卡片。
 * 判定照旧一个字都不改：只写 note，而且只写在「跑完了、且这一轮还没被换掉」的卡片上
 * （用户可能已经重跑、复位，或者改了代码 —— 那条结论针对的是旧代码）。
 * AC / WA 都收：对拍说的是「两个优化级别行为不同」，与这张卡片过没过无关
 * （2026-10-31 用户口径，见 services/runner.js 的 crossCheckBest）。
 */
function applyLateNote(note, index) {
  const target = testCases.value[index]
  const finished = target?.status === 'passed' || target?.status === 'failed'
  if (!finished || target.stale) return
  target.note = note
}

/**
 * 这一组用例是不是「全过且结论新鲜」。
 *
 * status 之外还看 stale：改过代码之后，上一轮的 AC 已经不作数了（见下面那条
 * dirty → stale 的 watch），拿它凑「全过」会庆祝一份并没有真正验证过的代码。
 */
function isAllAccepted(list) {
  return Boolean(list?.length) && list.every((item) => item.status === 'passed' && !item.stale)
}

/**
 * 「全部样例都通过」才放的庆祝纸屑（services/confetti.js，2026-10-23 加；同日从
 * 「每张 AC 放一次」改成「整份提交全过才放一次」）。纸屑落在**样例面板整块**里
 * （`.panel__confetti`，见 TestPanel.vue），不是整页：这一栏就是「评测页」，庆祝落在这里。
 *
 * 判据只有一条：**手上这一组用例全部 `passed` 且不 stale**。所以它必须等整轮跑完再判，
 * 不能挂在 applyPatch 里逐张看 —— 逐张看只会得到「这一张过了」，那正是要改掉的旧行为。
 *
 * `runAll`（页脚 ▶ / ⌘·Ctrl+Enter）在这里调；逐张的 ▶ 走 `runOne` 里的
 * 「这一跑刚好凑齐全过」判断（2026-10-24 补：用户用逐张 ▶ 跑齐全过时也期望庆祝）。
 *
 * 中断（abort）的那次不庆祝：那种「全过」只是没跑完的假象。
 * 开关在 设置 › 评测（`cp.editorSettings.celebration`，默认开）。
 */
function celebrateIfAllPassed(list) {
  if (!editorSettings.value.celebration) return
  if (!isAllAccepted(list)) return
  celebrateAllPassed()
}

// 切到某个侧栏面板，并保证它看得见：折叠着就先展开（折叠时侧栏整栏不显示）。
// 折叠态那条图标栏与运行入口共用这一条路径，不写两套「展开 + 切面板」。
function selectSidebarPanel(id) {
  if (isDesktopNarrow.value) {
    if (id === 'tests') {
      narrowTestsOpen.value = !narrowTestsOpen.value
      if (!narrowTestsOpen.value) narrowTestsMaximized.value = false
      nextTick(() => editorPane.value?.layout())
      return
    }
    if (id === 'explorer') togglePanel()
    return
  }
  if (isMobileLayout.value) {
    if (id === 'explorer') {
      returnToMobileHub()
      return
    }
    if (id === 'tests') {
      enterMobileEditor()
      setMobileJudgeSheet('half')
      nextTick(() => editorPane.value?.layout())
      return
    }
    if (id === 'more') {
      openMobileOverlay('more')
      return
    }
    enterMobileEditor()
    nextTick(() => editorPane.value?.layout())
    return
  }
  if (!panelVisible.value) togglePanel()
  sidebarRef.value?.showPanel(id)
}

// 运行入口有两处（⌘/Ctrl + Enter、评测面板页脚那颗 ▶），都并到 runAll 这一个出口。
// 跑之前先保证「看得到结果」：侧栏若收起了就展开，
// 若停在资源管理器就切到评测样例（已经在评测样例上则什么都不做，不影响页签持久化）
function revealTestsPanel() {
  if (isDesktopNarrow.value) {
    if (panelVisible.value) togglePanel()
    narrowTestsOpen.value = true
    nextTick(() => editorPane.value?.layout())
    return
  }
  if (isMobileLayout.value) {
    closeMobileOverlay({ clearAll: true })
    enterMobileEditor()
    setMobileJudgeSheet('half')
    nextTick(() => editorPane.value?.layout())
    return
  }
  selectSidebarPanel('tests')
}

function openTestsPaneFromSidebar(side) {
  if (!isDesktopWide.value) return
  if (side === 'left' || side === 'right' || side === 'bottom') setTestsPanePlacement(side)
  const id = openTestsPane()
  if (!id) {
    notify({ type: 'info', message: t('app.splitLimit'), duration: 2600, tag: 'split-editor' })
    return
  }
  if (testsRail.preferFloating) collapseTestsPane()
  sidebarRef.value?.showPanel('explorer')
}

function dockTestsPane() {
  if (!isDesktopWide.value) return
  closeTestsPane()
  selectSidebarPanel('tests')
}

function closeDrawerForActivityMenu() {
  if (isDesktopNarrow.value && panelVisible.value) togglePanel()
}

function toggleNarrowExplorer() {
  selectSidebarPanel('explorer')
}

function closeNarrowDrawer() {
  if (isDesktopNarrow.value && narrowDrawerVisible.value) togglePanel()
}

function closeFileWorkbench({ opened = false } = {}) {
  if (isDesktopNarrow.value) {
    if (!narrowDrawerVisible.value) return
    narrowDrawerVisible.value = false
    nextTick(() => editorPane.value?.focus())
    return
  }
  if (isMobileLayout.value) {
    if (mobileLevel.value !== 'hub') return
    enterMobileEditor()
    nextTick(() => editorPane.value?.layout())
  }
}

function toggleNarrowTests() {
  selectSidebarPanel('tests')
}

function closeNarrowTests() {
  narrowTestsOpen.value = false
  narrowTestsMaximized.value = false
  nextTick(() => editorPane.value?.layout())
}

// 快捷键版的「翻到另一个面板」。侧栏收起着就先把它捞回来 —— 否则按下去什么也看不见，
// 会被当成快捷键没生效。真正的翻面还是交给 Sidebar.vue 的 togglePanel（它负责动画与落盘）。
// instant 由调用方传（题解全屏退出那一下布局是跳变的，见 SHORTCUT_HANDLERS）。
function switchSidebarPanel({ instant = false } = {}) {
  if (!panelVisible.value) togglePanel({ instant })
  sidebarRef.value?.switchPanel()
}

/**
 * 运行闸门：只有认得出来的判题语言（C++ / Python）才跑得动。
 * 题解（.md）这类非代码文件 activeLanguage 是 null，引擎根本没有对应语言可编，
 * 于是把它变成**入口上的禁用态**而不是「点了没反应」——
 * 非空字符串即「不可运行」，这句话同时充当提示行文案与两个 ▶ 的 title。
 * 「一个文件都没打开」与「打开的不是代码」是两回事，别混成一句话说。
 * 2026-11-18 起它还兼职评测面板**空态那行原因**（跑不了时出现；正常空态标题
 * 已于 2026-11-24 删除，见 TestPanel 的 `.empty`）与右上角 verdict 的隐藏判据
 * （`showVerdict`）—— 所以这两句都必须能独立成句，别写成依赖上下文的短语。
 */
const runBlockedReason = computed(() => {
  if (activeLanguage.value) return ''
  return activeNode.value ? t('tests.panel.runBlocked') : t('tests.panel.runBlockedNoFile')
})

/**
 * 一键提交到 Codeforces（2026-10-23 加）。
 *
 * 提交这件事本站自己做不了：提交页要 CSRF token、跨源也拿不到登录 cookie，
 * 所以动作整个交给浏览器扩展（见 services/ojSubmit.js 与 useCompanionBridge 的 requestSubmit）。
 * 这里只管三件事：判断按钮在不在 / 能不能按、发通知、把扩展回来的判定码翻成人话。
 *
 * 按钮只在**这一屏真的交得了**的时候出现（2026-10-23 改，用户要求：「如果无法提交，
 * 干脆就不要显示这个按钮，不要占用视觉」）。以前是「是题就显示、交不了置灰 + 页脚
 * 一行原因」—— 一颗永远灰着的按钮加一句「没装插件 / 不是 CF 题」，占着页脚，而那两样
 * 对绝大多数文件都用不上。现在交不了就整个不出现（连同那行原因一起收掉）。
 * ⚠️ 快捷键（Mod+Shift+Enter）没有「不出现」这个选项，按下去仍要能解释为什么没动静 ——
 * 所以 `submitBlocked` 保留，只给 requestSubmitConfirmation 那条路用，不再往面板里传。
 * ⚠️ 它**不能**先按 `shouldShowSubmit` 短路成空串：快捷键那条路要靠它拿到「没有文件 /
 * 不是题目 / 桌面端」这几句原因。短路之后 `requestSubmitConfirmation` 会把「交不了」
 * 当成「可交」，给普通文件弹出确认卡；`activeNode` 为 null 时还会在取 `node.id` 时抛错。
 * 按钮出不出现由下面的 `showSubmit` 单独判。
 *
 * 点按钮 / 按快捷键都**不直接提交**：先把目标记进 `pendingSubmit`、弹一张确认卡，
 * 点「确认提交」才真的发（2026-10-23 用户要求加确认；提交会在 Codeforces 上留一条
 * 删不掉的记录，误触的代价比多一次点击大）。确认前再核一次身份：弹窗开着时切了文件，
 * 宁可一条都不发，也不要把 A 的代码交到 B 的题上。
 *
 * 同一份源码重交时，确认卡换成「这份代码已经提交过」（2026-10-23 加）：CF 不生成提交
 * 记录，只把提交页刷回来并提示「You have submitted exactly the same code before」，
 * 扩展那头看到的只是「没跳到 /my」。指纹表在 services/ojSubmit.js（跨刷新保留），
 * 这里只负责把那一趟的结论带进确认卡、并在拒收时换一句具体的话。
 */
const submitting = ref(false)
const pendingSubmit = ref(null)


const submitBlocked = computed(() =>
  submitBlockedReason({
    node: activeNode.value,
    language: activeLanguage.value,
    capability: canSubmitCode.value,
    checking: extensionChecking.value,
  }),
)
const showSubmit = computed(() => shouldShowSubmit(activeNode.value) && !submitBlocked.value)

// 默认焦点由 AppDialog 的 initial-focus 决定（见模板）：普通情形落在「确认提交」，
// 重复代码那一版落在「取消」—— 重交注定被拒，别让多按一下 Enter 就送出去。

/** 门卫：能交才弹确认；交不了的那一屏没有按钮可点，按快捷键也得听一句解释 */
function requestSubmitConfirmation() {
  // 弹窗已经开着：再按一次不用叠第二张，也不用解释
  if (pendingSubmit.value) return

  // 运行 / 提交在途：按钮是灰的，但快捷键没有置灰态 —— 静默会被读成键位失灵
  if (submitting.value || running.value) {
    notify({
      type: 'warning',
      title: t('tests.submit.failedTitle'),
      message: t('tests.submit.busy'),
      duration: 5000,
    })
    return
  }

  if (submitBlocked.value) {
    notify({
      type: 'warning',
      title: t('tests.submit.failedTitle'),
      message: submitBlocked.value,
      duration: 5000,
    })
    return
  }

  const node = activeNode.value
  pendingSubmit.value = {
    id: node.id,
    name: node.name,
    duplicate: isDuplicateSubmission({ node, source: peekActiveContent() }),
  }
}

function cancelSubmit() {
  // 焦点由 AppDialog 归还给打开前的元素（即那颗提交按钮），这里不用再 nextTick 抢一次
  pendingSubmit.value = null
}

/**
 * 装成 app 时的**系统返回** = 取消（2026-10-30）：与 Esc、点遮罩同一个出口。
 *
 * 提交会在 Codeforces 上留一条删不掉的记录，所以这张卡必须能被返回键关掉 ——
 * 独立 app 里返回键的语义是「退掉眼前这一件」，比误交一次安全得多。
 *
 * 注册与注销都跟着 `pendingSubmit` 走：Esc / 点遮罩关掉时 `watchBackLayer` 会自己出栈，
 * 这里不用另接一条钩子（那正是它存在的理由，见 services/backStack.js）。
 */
const stopBackSubmit = watchBackLayer(() => Boolean(pendingSubmit.value), cancelSubmit)

/**
 * 装成 app 时的**系统返回**（三级工作台栈同步）：
 * 绑定所有移动端可回退状态（覆盖层栈 → 标签总览 → Level 3 评测面板 → Level 2 编码回到大厅），
 * 并按栈深度压入/释放对应层，保证多层覆盖层（如 `'more' -> 'settings'`）逐级回退。
 */
const mobileBackDepth = computed(() => {
  if (!isMobileLayout.value) return 0
  let depth = 0
  if (mobileLevel.value === 'editor') depth += 1
  if (mobileJudgeSheetState.value !== 'collapsed') depth += 1
  if (mobileTabPopoverOpen.value) depth += 1
  depth += mobileOverlayStack.value.length
  return depth
})

const mobileBackReleases = []

function onMobileBackLayerPop() {
  const consumed = handleMobileBack()
  if (consumed && mobileLevel.value === 'editor') {
    nextTick(() => editorPane.value?.layout())
  }
}

const stopBackMobileDepthWatch = watch(
  mobileBackDepth,
  (nextDepth) => {
    while (mobileBackReleases.length < nextDepth) {
      mobileBackReleases.push(
        pushBackLayer(onMobileBackLayerPop, { priority: BACK_LAYER_PRIORITY.MOBILE_VIEW }),
      )
    }
    while (mobileBackReleases.length > nextDepth) {
      const release = mobileBackReleases.pop()
      release?.()
    }
  },
  { immediate: true, flush: 'sync' },
)

function stopBackMobileView() {
  stopBackMobileDepthWatch()
  while (mobileBackReleases.length) {
    const release = mobileBackReleases.pop()
    release?.()
  }
}

// 手机端工作台大厅 ↔ 代码区切换过渡状态：'none' | 'to-editor' | 'to-hub'
const mobileStageAnim = ref('none')
let mobileStageAnimTimer = 0
const MOBILE_STAGE_ANIM_MS = 280

const isMobileStageInteractive = computed(
  () =>
    isMobileLayout.value &&
    !mdFullscreen.value &&
    (mobileStageGesture.phase === 'dragging' || mobileStageGesture.phase === 'settling'),
)

const workspaceStyle = computed(() => {
  const style = {}
  if (wideBottomTests.value) {
    style['--wide-tests-h'] = `${wideBottomHeightPx.value}px`
  }
  if (isMobileStageInteractive.value) {
    style['--mobile-stage-reveal'] = String(mobileStageGesture.reveal)
  }
  return Object.keys(style).length ? style : null
})

function clearMobileStageAnim() {
  if (mobileStageAnimTimer) {
    window.clearTimeout(mobileStageAnimTimer)
    mobileStageAnimTimer = 0
  }
  mobileStageAnim.value = 'none'
}

function startMobileStageAnim(direction) {
  if (mobileStageAnimTimer) {
    window.clearTimeout(mobileStageAnimTimer)
    mobileStageAnimTimer = 0
  }
  if (reduceMotion.matches) {
    mobileStageAnim.value = 'none'
    return
  }
  mobileStageAnim.value = direction
  mobileStageAnimTimer = window.setTimeout(() => {
    mobileStageAnimTimer = 0
    mobileStageAnim.value = 'none'
  }, MOBILE_STAGE_ANIM_MS + 20)
}

watch(
  mobileLevel,
  (next, prev) => {
    if (!isMobileLayout.value || mdFullscreen.value || !prev || next === prev) return
    if (consumeMobileStageAnimSuppression()) return
    if (next === 'editor' && prev === 'hub') {
      startMobileStageAnim('to-editor')
    } else if (next === 'hub' && prev === 'editor') {
      startMobileStageAnim('to-hub')
    }
  },
  { flush: 'sync' },
)

watch(
  () => mobileStageGesture.phase,
  (phase, prev) => {
    if (phase === 'dragging' && prev === 'idle' && isMobileLayout.value && mobileLevel.value === 'hub') {
      nextTick(() => editorPane.value?.layout())
    }
  },
)

watch([isMobileLayout, mdFullscreen], ([mobile, full]) => {
  if (!mobile || full) {
    clearMobileStageAnim()
    clearMobileStageGesture()
  }
})

// 手机端代码区右滑跟手返回文件大厅（严格避开 Monaco 横向滚动与顶栏滑切手势）
const EDITOR_SWIPE_ACTIVATE_PX = 12
const EDITOR_SWIPE_COMMIT_MAX_REVEAL = 0.76
const EDITOR_SWIPE_VELOCITY_THRESHOLD = 0.32
const EDITOR_SWIPE_BACK_THRESHOLD_X = 56
const EDITOR_SWIPE_DOMINANCE_RATIO = 1.5
let editorSwipeSource = ''
let editorSwipeStartX = null
let editorSwipeStartY = null
let editorSwipeLastX = null
let editorSwipeLastTime = 0
let editorSwipeVelX = 0
let editorSwipeLastDx = 0
let editorSwipeLastDy = 0
let editorSwipeDragging = false
let editorSwipeAborted = false
let editorSwipeInMonaco = false
let editorSwipeScrollEls = []

function canRunEditorSwipeBack() {
  return (
    isMobileLayout.value &&
    mobileLevel.value === 'editor' &&
    !mdFullscreen.value &&
    mobileOverlay.value === null &&
    !mobileTabPopoverOpen.value &&
    mobileJudgeSheetState.value === 'collapsed'
  )
}

function editorStageWidth() {
  const w = workspace.value?.clientWidth || window.innerWidth || 390
  return Math.max(260, w)
}

function collectHorizontalScrollableAncestors(target, boundary) {
  const list = []
  let el = target instanceof Element ? target : null
  while (el && el !== boundary) {
    if (el.scrollWidth > el.clientWidth + 2) {
      list.push(el)
    }
    el = el.parentElement
  }
  return list
}

function hasActiveHorizontalScrollOffset() {
  if (editorSwipeInMonaco) {
    const info = editorPane.value?.getHorizontalScrollInfo?.()
    if (info && info.scrollLeft > 1) return true
  }
  return editorSwipeScrollEls.some((el) => el.scrollLeft > 1)
}

function resetEditorSwipe() {
  editorSwipeSource = ''
  editorSwipeStartX = null
  editorSwipeStartY = null
  editorSwipeLastX = null
  editorSwipeLastTime = 0
  editorSwipeVelX = 0
  editorSwipeLastDx = 0
  editorSwipeLastDy = 0
  editorSwipeDragging = false
  editorSwipeAborted = false
  editorSwipeInMonaco = false
  editorSwipeScrollEls = []
}

function startEditorSwipe(x, y, source, event) {
  if (editorSwipeSource && editorSwipeSource !== source) return
  if (typeof x !== 'number' || typeof y !== 'number' || !canRunEditorSwipeBack()) {
    resetEditorSwipe()
    return
  }
  const target = event.target
  if (!(target instanceof Element)) {
    resetEditorSwipe()
    return
  }
  if (
    target.closest(
      '.mobile-tab-bar, .touch-accessory-bar, .md-tools, .selection-handle, .editor-selection-handles, .context-menu, [role="menu"], [role="dialog"], .monaco-menu, .find-widget, .suggest-widget, .parameter-hints-widget, .rename-box, .mobile-judge-sheet, input, textarea, select, button',
    )
  ) {
    resetEditorSwipe()
    return
  }
  editorSwipeSource = source
  editorSwipeStartX = x
  editorSwipeStartY = y
  editorSwipeLastX = x
  editorSwipeLastTime = performance.now()
  editorSwipeVelX = 0
  editorSwipeLastDx = 0
  editorSwipeLastDy = 0
  editorSwipeDragging = false
  editorSwipeInMonaco = Boolean(target.closest('.monaco-editor'))
  editorSwipeScrollEls = collectHorizontalScrollableAncestors(
    target,
    event.currentTarget instanceof Element ? event.currentTarget : null,
  )
  editorSwipeAborted = hasActiveHorizontalScrollOffset()
}

function abortEditorSwipeDrag() {
  if (editorSwipeDragging) {
    editorSwipeDragging = false
    finishMobileStageDrag('editor', { reducedMotion: reduceMotion.matches })
  }
  editorSwipeAborted = true
}

function moveEditorSwipe(x, y, source) {
  if (editorSwipeSource !== source || editorSwipeAborted) return
  if (typeof x !== 'number' || typeof y !== 'number') return
  const now = performance.now()
  const dt = now - editorSwipeLastTime
  if (dt > 4 && typeof editorSwipeLastX === 'number') {
    const instV = (x - editorSwipeLastX) / dt
    editorSwipeVelX = editorSwipeVelX * 0.4 + instV * 0.6
    editorSwipeLastX = x
    editorSwipeLastTime = now
  }
  const dx = x - editorSwipeStartX
  const dy = y - editorSwipeStartY
  editorSwipeLastDx = dx
  editorSwipeLastDy = dy

  if (!editorSwipeDragging) {
    if (dx < -10 || hasActiveHorizontalScrollOffset()) {
      editorSwipeAborted = true
      return
    }
    if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.1) {
      editorSwipeAborted = true
      return
    }
    if (dx > EDITOR_SWIPE_ACTIVATE_PX && dx > Math.abs(dy) * EDITOR_SWIPE_DOMINANCE_RATIO) {
      editorSwipeDragging = true
    }
  }

  if (editorSwipeDragging) {
    if (hasActiveHorizontalScrollOffset()) {
      abortEditorSwipeDrag()
      return
    }
    const reveal = Math.max(0, Math.min(1, 1 - (dx - EDITOR_SWIPE_ACTIVATE_PX) / editorStageWidth()))
    updateMobileStageDrag(reveal)
  }
}

function endEditorSwipe(x, y, source, cancelled = false) {
  if (editorSwipeSource !== source) return
  const wasDragging = editorSwipeDragging
  const scrollBlocked = hasActiveHorizontalScrollOffset()
  const aborted = editorSwipeAborted || cancelled || scrollBlocked
  const dx = typeof x === 'number' && !Number.isNaN(x) ? x - editorSwipeStartX : editorSwipeLastDx
  const dy = typeof y === 'number' && !Number.isNaN(y) ? y - editorSwipeStartY : editorSwipeLastDy
  const velX = editorSwipeVelX
  resetEditorSwipe()

  if (!wasDragging) {
    if (aborted || !canRunEditorSwipeBack()) return
    if (dx > EDITOR_SWIPE_BACK_THRESHOLD_X && dx > Math.abs(dy) * EDITOR_SWIPE_DOMINANCE_RATIO) {
      returnToMobileHub()
    }
    return
  }

  const reveal = Math.max(0, Math.min(1, 1 - (dx - EDITOR_SWIPE_ACTIVATE_PX) / editorStageWidth()))
  const commit =
    !aborted &&
    canRunEditorSwipeBack() &&
    (reveal <= EDITOR_SWIPE_COMMIT_MAX_REVEAL || (velX > EDITOR_SWIPE_VELOCITY_THRESHOLD && dx > 40))

  finishMobileStageDrag(commit ? 'hub' : 'editor', {
    reducedMotion: reduceMotion.matches,
  })
}

function onEditorSwipePointerDown(event) {
  if (event.pointerType !== 'pen') return
  startEditorSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`, event)
}

function onEditorSwipePointerMove(event) {
  if (event.pointerType !== 'pen') return
  moveEditorSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onEditorSwipePointerUp(event) {
  if (event.pointerType !== 'pen') return
  endEditorSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`, false)
}

function onEditorSwipePointerCancel(event) {
  if (event.pointerType !== 'pen') return
  endEditorSwipe(null, null, `p:${event.pointerId ?? '0'}`, true)
}

function onEditorSwipeTouchStart(event) {
  if ((event.touches?.length ?? 0) > 1) {
    abortEditorSwipeDrag()
    return
  }
  const touch = event.touches?.[0]
  if (!touch) return
  startEditorSwipe(touch.clientX, touch.clientY, 'touch', event)
}

function onEditorSwipeTouchMove(event) {
  if ((event.touches?.length ?? 0) > 1) {
    abortEditorSwipeDrag()
    return
  }
  const touch = event.touches?.[0]
  if (!touch) return
  moveEditorSwipe(touch.clientX, touch.clientY, 'touch')
}

function onEditorSwipeTouchEnd(event) {
  const touch = event.changedTouches?.[0]
  endEditorSwipe(touch?.clientX, touch?.clientY, 'touch', false)
}

function onEditorSwipeTouchCancel() {
  endEditorSwipe(null, null, 'touch', true)
}

// 切回 Level 2 编辑态或调整评测 Bottom Sheet 高度后触发 Monaco 重排
watch([mobileLevel, mobileJudgeSheetState], ([level]) => {
  if (isMobileLayout.value && level === 'editor') {
    nextTick(() => editorPane.value?.layout())
  }
})

// 移动端关闭最后一个代码文件标签时自动退回工作台大厅（'hub'）
watch(
  () => fileTabs().length,
  (count) => {
    if (!isMobileLayout.value || !workspaceStore.ready) return
    if (count === 0) syncMobileEmptyTabs(false)
  },
)

/**
 * 底层联动守卫：
 * - mobile：激活真实代码文件标签（排除合成视图 ID）时关闭覆盖层并切入 `'editor'`；
 * - desktop-narrow：激活任意页签时自动收起窄屏文件工作台抽屉。
 */
watch(
  [focusedTabId, editorViewActivationSeq],
  ([nextTabId, nextViewSeq], [prevTabId, prevViewSeq]) => {
    const viewActivated = nextViewSeq !== prevViewSeq
    // 在工作台中点击标签 × 批量关闭当前激活页签时，焦点会自动顺移给相邻页签；
    // 若旧页签已关闭（不在任何分屏中），不视为用户主动打开/激活目标页签，保持留在工作台内。
    const prevTabClosed = Boolean(prevTabId) && !paneOf(prevTabId)
    const tabActivated = Boolean(nextTabId) && nextTabId !== prevTabId && !prevTabClosed
    if (!tabActivated && !viewActivated) return

    if (isMobileLayout.value) {
      if (tabActivated && nextTabId && !isViewId(nextTabId)) {
        closeMobileOverlay({ clearAll: true })
        enterMobileEditor()
        nextTick(() => editorPane.value?.layout())
      }
      return
    }
    if (isDesktopNarrow.value && narrowDrawerVisible.value) {
      narrowDrawerVisible.value = false
      nextTick(() => editorPane.value?.focus())
    }
  },
)

const stopBackDrawer = watchBackLayer(
  computed(() => isDesktopNarrow.value && narrowDrawerVisible.value),
  () => closeFileWorkbench(),
  { priority: BACK_LAYER_PRIORITY.WORKBENCH },
)

async function confirmSubmit() {
  const pending = pendingSubmit.value
  pendingSubmit.value = null
  if (!pending) return

  if (activeNode.value?.id !== pending.id) {
    notify({
      type: 'warning',
      title: t('tests.submit.failedTitle'),
      message: t('tests.submit.targetChanged'),
      duration: 5000,
    })
    return
  }

  await submitActiveFile({ duplicate: pending.duplicate })
}

/** 同一道题连着交两次时，只让最后那一条通知留下（旧提交的判定回来不许盖掉新的） */
let submitSeq = 0

/** 这些失败连 CF 的提交按钮都没点到，下一趟同样的代码不算重复 */
const NOT_DELIVERED_REASONS = new Set([
  'unsupported',
  'unsupported-url',
  'empty',
  'not-logged-in',
  'challenge',
  'problem-missing',
  'language-missing',
  'page',
  'no-tab',
  'rejected',
])

async function submitActiveFile({ duplicate = false } = {}) {
  // 确认卡可能开了一小会儿：这期间若已有运行 / 提交在跑，说清楚再收场 ——
  // 弹窗关掉却没有下文，用户会把它当成「已提交」
  if (submitting.value || running.value) {
    notify({
      type: 'warning',
      title: t('tests.submit.failedTitle'),
      message: t('tests.submit.busy'),
      duration: 5000,
    })
    return
  }

  // 弹窗可能开了一小会儿：这期间扩展被关掉 / 语言变了，末尾这道闸门还要再拦一次
  if (submitBlocked.value) {
    notify({
      type: 'warning',
      title: t('tests.submit.failedTitle'),
      message: submitBlocked.value,
      duration: 5000,
    })
    return
  }

  const node = activeNode.value
  const url = node.meta?.url
  // 指纹要取「这一趟真正发出去的那份」：往返期间用户可能继续改代码，
  // 回头再 peek 一次会把没交过的内容记成已提交
  const source = peekActiveContent()
  const tag = `submit:${node.path}`
  const seq = ++submitSeq

  // 提交号一到就查细节，和评测并行 —— contest.status 对老题目要 8 秒上下，
  // 等判定回来才查的话，通知多半已经到期了（耗时见 ojSubmit 的说明）
  const detail = { promise: null, value: null }
  const loadDetail = (submissionId) => {
    if (detail.value || detail.promise) return detail.promise ?? Promise.resolve(detail.value)
    if (!/^\d+$/.test(String(submissionId ?? ''))) return Promise.resolve(null)
    detail.promise = fetchSubmissionDetail({ url, submissionId }).then((value) => {
      detail.value = value
      detail.promise = null
      return value
    })
    return detail.promise
  }

  dismissByTag(tag)
  submitting.value = true
  notify({
    type: 'info',
    title: t('tests.submit.submitting'),
    message: node.name,
    duration: 0,
    tag,
  })

  const result = await submitActiveSolution({
    // 判定由扩展在 Codeforces 页内轮询推送（见 useCompanionBridge 的 cp-submit-status），
    // 常驻「提交中」到这一步才收；中间那条 testing 不算结果，继续等。
    onVerdict: (status) => {
      // testing 只是「评测机接单了」的中转，不是结果 —— 常驻那条「提交中」刚刚换成
      // 「已提交」，这里再弹一条「其他结果」只会是噪音
      if (status.verdict === 'testing') return
      // 判定到手了：AC 就地记成「已通过」，文件树 / 页签 / 抽题结果区的那几枚勾立刻亮
      // （不必等 user.status 那一趟：它有 12h 缓存，刚交的题在窗口里根本看不见）
      if (status.verdict === 'ac') markSolvedBySubmission(url)
      void reportSubmitVerdict({ seq, tag, node, status, url, loadDetail })
    },
  })

  // 扩展有时在回执里就直接给了判定（cp-submit-status 只推后续变化，这一趟可能一次都不来）
  if (result.ok && result.verdict === 'ac') markSolvedBySubmission(url)

  if (result.ok && result.submissionId) void loadDetail(result.submissionId)

  // 记指纹不看「这一趟还是不是最新的」：代码确实递到了 CF，只是被后来的提交抢了通知位
  if (result.ok || !NOT_DELIVERED_REASONS.has(result.reason)) rememberSubmission({ node, source })

  if (seq !== submitSeq) return
  submitting.value = false
  dismissByTag(tag)

  if (!result.ok) {
    notify({
      type: 'error',
      title: t('tests.submit.failedTitle'),
      // 用户是看过「这份代码提交过」的警告后坚持要交的：再回一句笼统的「被拒收」
      // 等于没回答他 —— 这里把重复这件事说死
      message:
        duplicate && result.reason === 'rejected'
          ? t('tests.submit.duplicateRejected')
          : submitReasonText(result.reason),
      duration: 6000,
      tag,
    })
    return
  }

  notify({
    type: 'success',
    title: t('tests.submit.submittedTitle'),
    message: result.submissionId
      ? t('tests.submit.submittedMessage', { id: result.submissionId })
      : t('tests.submit.submittedUnknown'),
    duration: 6000,
    tag,
    // 点这条直接去 CF 看这次提交（2026-11-12）。没有提交号时 submissionPageUrl 给空串，
    // 那条就不可点 —— 与其猜一个地址，不如老实不能点。
    link: submissionPageUrl(url, result.submissionId),
  })
}

/** 内存按 Codeforces 界面的口径：1 MB 以上给一位小数，否则给 KB */
function formatMemory(bytes) {
  if (!(bytes > 0)) return ''
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.round(bytes / 1024)} KB`
}

/**
 * 判定通知的第二行：文件名 · 挂点 · 耗时 · 内存。
 *
 * 挂点 = passedTestCount + 1：CF 只告诉「过了几个」，失败的正是下一个。AC 时这个数
 * 就是总测试点数。CE 没有测试点，只报耗时（内存那栏 CF 自己也是空的）。
 */
function verdictDetailMessage(name, detail) {
  const notes = []
  const passed = detail.passedTestCount
  if (passed != null && detail.verdict === 'ac') {
    notes.push(t('tests.submit.detailPassed', { n: passed }))
  } else if (passed != null && detail.verdict !== 'ce') {
    notes.push(t('tests.submit.detailFailedOn', { n: passed + 1 }))
  }
  if (detail.timeConsumedMillis > 0) notes.push(`${detail.timeConsumedMillis} ms`)
  const memory = formatMemory(detail.memoryConsumedBytes)
  if (memory) notes.push(memory)
  return [name, ...notes].join(' · ')
}

/**
 * 判定到了：先把结论弹出来，再用官方 API 补「挂点 / 耗时 / 内存」，原地替换正文。
 *
 * 预取通常已经跑了有一会儿（提交号一到就发，见 submitActiveFile）。它若赶上评测还在跑，
 * API 里是 TESTING，映射不成判定码 → 这里是 null，判定既已终就再查一次。
 * 仍拿不到（群组 / 可见性 / 限流 / 网络）就维持扩展给的判定码那版。
 */
async function reportSubmitVerdict({ seq, tag, node, status, url, loadDetail }) {
  if (seq !== submitSeq) return
  dismissByTag(tag)

  const verdict = submitVerdictText(status.verdict)
  const id = notify({
    type: submitVerdictType(status.verdict),
    title: status.submissionId ? `#${status.submissionId} ${verdict}` : verdict,
    message: node.name,
    // 30 秒（2026-11-12 由 12 / 8 秒提到 30 秒）：这条通知就是插件推来的判定本身，
    // 而判定常常在用户低头写代码、或切到别的窗口时才到 —— 8 秒抬头就已经没了，AC 尤其
    // 容易被错过（绿勾在文件树上，但「过了几个点 / 耗时 / 内存」只有这里有）。
    // 有提交号时下面还会原地补细节并重置时限，两处同一个值，改一处记得改另一处。
    duration: 30000,
    tag,
    // 点这条去 CF 看提交原文（2026-11-12）。判定通知是「想深究」的那一条：
    // 想知道挂在哪个点、想看 CF 上的 hack / 讨论，都从这一下进去。没有提交号就不可点。
    link: submissionPageUrl(url, status.submissionId),
  })

  let detail = await loadDetail(status.submissionId)
  if (!detail && seq === submitSeq && status.submissionId) {
    detail = await fetchSubmissionDetail({ url, submissionId: status.submissionId })
  }
  // 等 API 这几秒里用户可能又交了一次，或者自己把这条关掉了 —— 两种都不该再动界面
  if (!detail || seq !== submitSeq) return
  updateNotification(id, {
    message: verdictDetailMessage(node.name, detail),
    duration: 30000,
  })
}

/**
 * 空态里那行「样例还没到」的提示。
 *
 * 判据是**当前文件是一道题**（meta.url 有值，说明它是抓下来的、不是用户自己建的）
 * 且样例还是空的 —— 用户自己写的新文件不该被塞一句「打开题目页会自动抓」。
 * 题目从哪来、抓得到抓不到，由 useCompanionBridge 那台状态机说了算。
 */
const emptyNotice = computed(() => {
  const node = activeNode.value
  if (!node?.meta?.url || testCases.value.length) return null

  // 桌面端没有浏览器扩展，也没有别的自动抓题通路（见 HANDOFF 第 14 节第 6 条）：
  // 那几句「打开题目页会自动抓」「没检测到插件」在那边全是假话，一句都不说。
  if (IS_DESKTOP) return null

  const state = autoScrapeState(node.meta.url)
  if (state === 'fetching') return { text: t('tests.empty.fetching'), tone: 'info' }
  if (state === 'failed') return { text: t('tests.empty.fetchFailed'), tone: 'warn' }
  // 握手已确认「没装插件」时给另一句实话：此时点题目链接也不会有人抓。
  // 只有**第一次**探活还悬着（checking 且从未出过结论）时才不急着下结论，先按正常文案
  // 显示，免得闪一下错话；已经陈述过「没装」之后再重探（设置面板那颗刷新、切回来重探），
  // 结论出来前仍按「没装」说 —— 中途翻成「会自动抓」那句是假话（2026-11-24 修）。
  // 这句里的「安装或重载插件」是个**站内跳转**（2026-11-12 改）：插件装在浏览器里，
  // 用户要的那份安装 / 下载入口就在设置面板的「浏览器插件」那一栏，把他送过去比让他自己找强。
  if (!extensionInfo.value && (!extensionChecking.value || extensionProbed.value)) {
    return {
      tone: 'warn',
      before: t('tests.empty.awaitingNoExtensionBefore'),
      linkText: t('tests.empty.awaitingNoExtensionLink'),
      after: t('tests.empty.awaitingNoExtensionAfter'),
      action: () => openSettingsTab('extension'),
    }
  }
  // 「还没到手」这句中间的「题目链接」是可点的：给 TestPanel 一个 url，让它拼出 <a>
  return {
    tone: '',
    url: node.meta.url,
    before: t('tests.empty.awaitingFetchBefore'),
    linkText: t('tests.empty.awaitingFetchLink'),
    after: t('tests.empty.awaitingFetchAfter'),
  }
})

async function runAll() {
  if (running.value) {
    abortController?.abort()
    return
  }
  if (!testCases.value.length) return
  // 兜底：入口已经按 runBlockedReason 置灰（含快捷键那条），这里再挡一次，
  // 保证「没有判题语言就绝不进编译」这条不依赖 UI 是否画对
  if (!activeLanguage.value) return

  // 保证「看得到结果」：评测岛开在编辑区时它就在眼前，侧栏此时也只剩文件页，
  // 不必（也无法）把侧栏翻到评测页
  if (!testsPaneOpen.value) revealTestsPanel()
  running.value = true
  const controller = new AbortController()
  abortController = controller
  const signal = controller.signal
  // 评测结果通知（services/runNotify.js）挂在本文件名下：重跑即收掉上一条常驻
  // CE —— 结果好坏另说，反正待会会有新的一条来接替
  const entryPath = activeNode.value?.path
  if (entryPath) clearRunNotify(entryPath)
  /** 这一轮真正交给 runCases 的那批卡片；异常时也要靠它把「运行中」复位 */
  let queue = []
  try {
    // 运行前自动保存全部 dirty model，再取活跃文件快照
    await saveAll()
    const snapshot = peekActiveContent() ?? ''
    queue = [...testCases.value]
    queue.forEach(resetCase)

    await runCases({
      engine: engine.value,
      base: judgeBase.value,
      languageId: activeLanguage.value,
      entryPath,
      cases: queue,
      code: snapshot,
      timeLimitMs: effectiveTimeLimitMs.value,
      memoryLimitBytes: effectiveMemoryLimitBytes.value,
      checker: effectiveChecker.value,
      signal,
      onCase: applyPatch,
      // 对拍那行事后提示：只带 note + 索引，判定不受影响（见 applyLateNote）
      onNote: applyLateNote,
    })

    // 结果通知在状态归位后发。**必须用 queue 而不是 testCases.value**：用例回写
    // （flushCasesWrite → updateFileConfig → rebuildTree）会在运行途中把卡片对象
    // 整批换成新的一批，patch 落在 queue 持有的旧引用上 —— 读 testCases.value 会
    // 读到没跑过的新对象（实测 verdict 全空）。queue 与 patch 的落点是同一批引用。
    // 被中断（abort）的那次不弹 —— 中断几乎总紧跟着一次新的运行，弹一条半截的结果只会误导
    if (!signal.aborted) notifyRunOutcome({ path: entryPath, cases: queue })
    // 庆祝纸屑同理，且用 queue 而不是 testCases.value（理由同上一条）
    if (!signal.aborted) celebrateIfAllPassed(queue)
  } finally {
    // 中途中断 / 抛错时，未跑到的卡片回到待运行，不留假的“运行中”。
    // 它们这一轮根本没有产出，上一轮的输出也不再是「这次的结果」——
    // 复位时留下的那一份在这里一并清掉，退回占位语（与引擎给的 cancelled 补丁同口径：
    // 那种卡片已经被补丁清过了，不会走到这个分支）。
    //
    // 这一步必须在 finally 里：runCases / saveAll 一旦抛错，旧写法会把 running 永久
    // 留在 true（再点 ▶ 只 abort 一个没人听的 controller 然后 return），只能刷新页面。
    for (const item of queue) {
      if (item.status !== 'running') continue
      item.status = 'idle'
      item.actualOutput = ''
      item.detail = ''
      item.note = ''
    }
    running.value = false
    if (abortController === controller) abortController = null
  }
}

/**
 * 移动端单文件名顶栏运行入口：
 * 非停止态且未被运行闸门阻塞时，若评测抽屉处于收起露头态（collapsed），自动拉起至半屏（half）并触发 Monaco 重排。
 */
function runFromMobileHeader() {
  if (!running.value && !runBlockedReason.value) {
    if (mobileJudgeSheetState.value === 'collapsed') {
      setMobileJudgeSheet('half')
    }
    nextTick(() => editorPane.value?.layout())
  }
  return runAll()
}

provide('mobileRunContext', {
  cases: testCases,
  running,
  elapsed,
  runBlocked: runBlockedReason,
  triggerRunAll: () => runFromMobileHeader(),
})

async function runOne(target) {
  if (running.value || !target) return
  if (!activeLanguage.value) return // 同 runAll：UI 已置灰，这里是兜底
  running.value = true
  const controller = new AbortController()
  // 与 runAll 同一套通知纪律：单跑也是「一次运行」，先收旧的常驻 CE，跑完发新的一条
  const entryPath = activeNode.value?.path
  if (entryPath) clearRunNotify(entryPath)
  // 逐张 ▶ 也可能把整组凑成全过（用户的实际用法）：先记下跑之前的样子。
  // 多样例时只有「这一跑刚好凑齐」才庆祝 —— 已经全过时重跑任意一张不再放，避免重复庆祝；
  // 单样例时不再拦：那一次运行本身就是整份提交，与页脚 runAll 的行为对齐（用户 2026-10-24 要求）。
  const queue = [...testCases.value]
  const wasAccepted = isAllAccepted(queue)
  const isSingleCase = queue.length === 1
  // 对拍提示按索引回指卡片（见 applyLateNote），而这一跑只把 target 一张交给 runCases，
  // 引擎交回的索引恒为 0。先记下它在当前那一批里的真实位置，否则提示会落到第 1 张上。
  const targetIndex = testCases.value.indexOf(target)
  // 与 runAll 同一套清场口径（含「不清上一轮输出」那条），见 resetCase
  resetCase(target)
  try {
    await saveAll()
    await runCases({
      engine: engine.value,
      base: judgeBase.value,
      languageId: activeLanguage.value,
      entryPath,
      cases: [target],
      code: peekActiveContent() ?? '',
      timeLimitMs: effectiveTimeLimitMs.value,
      memoryLimitBytes: effectiveMemoryLimitBytes.value,
      checker: effectiveChecker.value,
      signal: controller.signal,
      onCase: applyPatch,
      // 与 runAll 同一条出口，索引换成 target 在当前那一批里的位置（见 targetIndex）
      onNote: (note) => applyLateNote(note, targetIndex),
    })
    if (target.status === 'running') target.status = 'idle'
    if (!controller.signal.aborted) {
      notifyRunOutcome({ path: entryPath, cases: [target] })
      // 中途切了文件就不放：庆祝的落点是「此刻这份文件的样例栏」。
      if ((!wasAccepted || isSingleCase) && activeNode.value?.path === entryPath && isAllAccepted(queue)) {
        if (editorSettings.value.celebration) celebrateAllPassed()
      }
    }
  } finally {
    running.value = false
  }
}

function addCase() {
  // 兜底：跑不了的活跃文件（题解这类非代码文件、或一个文件都没打开）页脚那颗「添加测试样例」
  // 已经置灰，快捷键 `new-case` 那条也一并挡在这里 —— 用例是写进活跃文件的 config.tests 的，
  // 加在一个根本跑不起来的文件上，只会凭空多出一份永远用不到的样例
  if (runBlockedReason.value) return
  testCases.value = [...testCases.value, createCase()]
  nextTick(() => {
    const list = workspace.value?.querySelector('.cases')
    if (list) list.scrollTop = list.scrollHeight
  })
}

function removeCase(target) {
  testCases.value = testCases.value.filter((item) => item.id !== target.id)
}

// ------------------------------------------------- 常驻评测通知的页签生命周期
// CE 通知常驻（tag = run:<路径>），「切换 / 关闭对应页签就收」在这里实现：
// - 切走：activeNode 变了，收掉**前一个**文件的；
// - 关页签 / 删文件：开着页签的路径集合里消失的那些，一并收。
// 两处都调 clearRunNotify（幂等），关活跃页签时两个 watch 会重复收一次，无害。
watch(
  () => activeNode.value?.path,
  (next, prev) => {
    if (prev && prev !== next) clearRunNotify(prev)
  },
)

// openTabIds 是原地 splice 的（workspaceStore.closeTab），watch 数组引用不会触发，
// 所以盯着拼接后的 id 串：内容变了才算变。路径在节点还在索引里时就要取走 ——
// 删文件走的 rebuildTree 会把节点一并清掉，那时就无从对号了。
let lastOpenPaths = []
watch(
  () => workspaceStore.openTabIds.join('\n'),
  () => {
    const paths = workspaceStore.openTabIds
      .map((id) => getNodeById(id)?.path)
      .filter(Boolean)
    for (const prev of lastOpenPaths) {
      if (!paths.includes(prev)) clearRunNotify(prev)
    }
    lastOpenPaths = paths
  },
  { immediate: true },
)

// 用户输入之后，之前那一轮判定不再代表现在这份代码，标成「待重测」。
// 记账按**文件 id**：被编辑的文件可能就在眼前（testCases），也可能已经被切走
// （卡片住在 caseCache 里）—— 两处都要落，且只落被改的那一份。
// 原先只盯 dirtyIds.size，任何文件一改就把眼前这批全标 stale，切文件后
// 会把别的文件的结论一起带脏；保存（dirty 清零）也会触发同一套逻辑。
let staleTimer = 0
const staleNodeIds = new Set()
const stopEditWatch = modelManager.onDidEdit((id) => {
  const recentHardwareKey = performance.now() - lastHardwareKeyAt < HW_KEY_WINDOW_MS
  if (!recentHardwareKey && isFocusedInEditor()) {
    if (hardwareKeyboardActive.value) {
      hardwareKeyboardActive.value = false
    }
    if (accessorySuppressed.value) {
      accessorySuppressed.value = false
      accessoryRecallable.value = false
      editorFocused.value = true
    }
  }
  staleNodeIds.add(id)
  window.clearTimeout(staleTimer)
  staleTimer = window.setTimeout(() => {
    const ids = [...staleNodeIds]
    staleNodeIds.clear()
    for (const id of ids) {
      const list = id === casesNodeId ? testCases.value : caseCache.get(id)
      if (!list) continue
      for (const item of list) {
        if (item.status !== 'idle' && item.status !== 'running') item.stale = true
      }
    }
  }, 400)
})

// ------------------------------------------------------------ 全局快捷键
// 键位表在 useShortcutManager 里（含持久化与冲突检测），这里只把动作 id 接上真正的函数。

/**
 * 分屏 / 收掉空窗格（`split-editor`）。
 *
 * 同一个键两种语义，按焦点窗格当前的状态决定：
 *   · 焦点窗格是空的且不是最后一格 → 收掉它（分屏后反悔最自然的一步）；
 *   · 否则 → 把焦点窗格一分为二（新窗格在后，且获焦）。
 * 宽窄屏共用同一套行为：一律左右分，上限同为 4 片（`MAX_PANES`）。 */
function toggleSplitPane() {
  const pane = focusedLeaf()
  if (!pane) return
  if (pane.tabs.length === 0 && editorLeaves().length > 1) {
    closeEmptyPane(pane.id)
    return
  }
  if (!splitPane(pane.id, 'x', 'after')) {
    notify({ type: 'info', message: t('app.splitLimit'), duration: 2600, tag: 'split-editor' })
  }
}

// 下面这张 SHORTCUT_HANDLERS 是「在哪儿按都算」的那些；另有两条**作用域受限**的
// （F2 重命名 / ⌘⌫ 删除资源树节点，Delete 是后者的别名键）在它下面单独一张表里，理由见那里的注释。
// 监听挂在 window 的**捕获**阶段：Monaco 的键位服务挂在编辑器内部的 DOM 上，捕获是从外
// 往内走的，所以在 window 上就能先一步拦下按键并 stopPropagation，编辑器里也归这套表管。
const SHORTCUT_HANDLERS = {
  run: () => runAll(),
  // 与样例面板页脚那颗提交按钮同源（见 requestSubmitConfirmation）：先弹确认，
  // 交不了时它弹一条说明，不像按钮那样有置灰态可看
  'submit-solution': () => requestSubmitConfirmation(),
  // 全屏编辑时侧栏整块让位，这两条按下去什么也看不见 —— 先退出全屏再执行，
  // 免得看起来像快捷键失灵（与 runAll 里 revealTestsPanel 的思路一致）。
  // instant 取的是 exitFullscreen **之前**那个值：退出全屏是「编辑器从铺满跳回两栏」，
  // 那一下没有可补间的起点，再叠一层宽度动画只会是闪一下，所以这一趟走直切。
  'toggle-panel': () => {
    const instant = mdFullscreen.value
    exitFullscreen()
    togglePanel({ instant })
  },
  'switch-panel': () => {
    const instant = mdFullscreen.value
    exitFullscreen()
    switchSidebarPanel({ instant })
  },
  'toggle-layout': () => flipPanelPosition(),
  // 分屏 / 收掉空窗格：同一个键按焦点窗格的状态切换（见上面的 toggleSplitPane）
  'split-editor': () => toggleSplitPane(),
  'new-case': () => addCase(),
  // 新建文件（2026-11-17 加）：与空编辑区那块快捷键板的第一行、侧栏页头那颗按钮同源。
  // 全局可按下 —— 空态、评测面板、题解全屏里都能起一个（落点仍按 FileExplorer 的主选中算）
  'new-file': () => createFileInExplorer(),
  // 查找文件（2026-11-17 加）：与资源管理器右键菜单那条同源（FileExplorer.openSearch）
  'find-file': () => findFileInExplorer(),
  'open-settings': () => {
    if (isMobileLayout.value) {
      if (mobileOverlay.value === 'settings') closeMobileOverlay()
      else openSettingsTab()
      return
    }
    if (settingsTab.active) deactivateSettingsTab()
    else openSettingsTab()
  },
  // 生成图片：落在 EditorPane 里（那边持有 Monaco 实例与选区）。没有选区时导出整个文件，
  // 没开文件（或文件为空）时静默返回 —— 与右键菜单那一项同源
  'export-image': () => editorPane.value?.exportImage?.(),
}

/** 题解在编辑器里生效的那 14 条键位（注册在 Monaco，见 EditorPane 的 registerMarkdownActions） */
const MD_EDITOR_COMBOS = new Set(Object.values(MD_SHORTCUTS))

/**
 * 作用域受限的三条动作（重命名 / 删除 / ⌘·Ctrl+A 全选 资源树里的节点；重命名的键位按平台分岔，
 * macOS 是 Enter、其它平台 F2，见 useShortcutManager）：只有焦点在
 * **资源管理器那块面板**里时才生效（行上、或树的空白处都算 —— 见下面的 treeScopeFrom）。
 *
 * 为什么不放进 SHORTCUT_HANDLERS：上面那些都是「在哪儿按都算」，而这三条得先过一道闸门 ——
 * 尤其删除那颗 **Delete 别名**不带修饰键（主键是 ⌘⌫，2026-11-17 起）、⌘/Ctrl+A 在编辑器里是
 * 「全选文本」，不设闸门的话在编辑器里按一下删字符 / 全选文本，就会顺手弹出删除确认框、或把整棵树选起来。
 * 闸门**必须拦在 preventDefault 之前**：不在资源管理器里时就整条放行，原生行为（删字符、退格、全选）照旧。
 *
 * 执行落在资源管理器里（`FileExplorer` 经 defineExpose 给出 startRename / requestDelete /
 * selectAllNodes），与右键菜单那两条**同源**。三条的作用对象都是**行 id**：落在某一行上就是那一行，
 * 落在树的空白处是 null —— 前两条那时由 FileExplorer 自己拿主选中那一行顶上（见 keyboardRowId），
 * 全选把「空白处」读成「焦点在根上」（见 folderContentIds）。
 * 树里的焦点与主选中的同步由 FileTreeItem 的点击 / 键盘各自完成（见 FileExplorer.onTreeFocus 的注释）。
 *
 * ⌘ / Ctrl + A 另有一条**指针优先**的判据（F2 / ⌘⌫ 不看指针）：桌面端点开文件时焦点会被
 * EditorPane 抢进 Monaco，只看 DOM 焦点的话「点文件 → 马上 ⌘A」全选的是代码 —— 所以指针还在
 * 资源管理器里时按「焦点在文件上」算。细节见 treeScopeFrom / regionUnderPointer。
 */
const SHORTCUT_TREE_HANDLERS = {
  /** @param {string|null} rowId 见上：null = 焦点在树的空白处，交给 FileExplorer 定夺 */
  'rename-node': (rowId) => fileExplorer.value?.startRename(rowId),
  'delete-node': (rowId) => fileExplorer.value?.requestDelete(rowId),
  // 全选要的是「哪一行算焦点」：给到行 id，FileExplorer 拿它算**父文件夹里的内容**
  // （给 null = 焦点在树的空白处，那边读成「焦点在根上」，选根的内容）
  'select-all-nodes': (rowId) => fileExplorer.value?.selectAllNodes(rowId),
}

// ------------------------------------------------- 指针在哪一块（⌘/Ctrl+A 的区域判据）

/**
 * 指针当下停在哪一块，是 ⌘ / Ctrl + A 的**区域判据**（下面 regionUnderPointer）。
 *
 * 为什么 ⌘A 不能只看 DOM 焦点：桌面端点开一个还没打开过的文件时，EditorPane 会把焦点主动
 * 送进 Monaco（`if (!isTouchPointer()) instance.focus()` —— 为的是「点开就能直接打字」），
 * 于是「点文件 → 马上按 ⌘A」按 DOM 焦点判就成了「在编辑器里按的」，全选的是代码。
 * 用户 2026-10-12 报的正是这个；触屏不受影响（那边本来就不抢焦点，走 DOM 焦点那条老路）。
 *
 * 记账方式：只在鼠标移动时存两个数（`pointerType` 不是 mouse 的一律不记，触摸 / 笔不参与），
 * 按键那一刻用 `elementFromPoint` 现算 —— 不存「上一次点了哪」，因为用户要的就是
 * 「看鼠标现在在哪里」。
 */
let pointerX = Number.NaN
let pointerY = Number.NaN

/** @param {PointerEvent} event */
function onPointerMove(event) {
  if (event.pointerType !== 'mouse') return
  pointerX = event.clientX
  pointerY = event.clientY
}

/** 指针底下那个元素；没记过位置（纯键盘操作、触摸）或已经移出窗口时给 null。
 *  穿透浮层（覆盖式滚动条滑块 / 分隔条热区）取真正的内容元素 —— 不穿透的话，
 *  鼠标停在树右缘那一条上会被判成「不在任何一区」，⌘A 就退回 DOM 焦点判据了
 *  （判据与另两处同款，见 composables/contentHit.js）。 */
function pointerTarget() {
  if (!Number.isFinite(pointerX)) return null
  return contentElementAt(pointerX, pointerY)
}

/**
 * 指针停在哪个区：'explorer'（资源管理器面板）/ 'editor'（编辑区）/ null（别处、或没有指针）。
 *
 * 编辑区取 `.pane--editor` 而不是 `.monaco-editor`：设置 / 抽题也铺在这一栏里，指针停在
 * 它们上面同样算「不在文件树里」，⌘A 该原样放行（那边自己的输入框有自己的全选）。
 * 指针在两者之外（活动栏、页签栏、logo、浮层…）时返回 null —— 那是「不插嘴」，退回 DOM 焦点判据。
 */
function regionUnderPointer() {
  const el = pointerTarget()
  if (!el) return null
  if (el.closest('[data-panel="explorer"]')) return 'explorer'
  if (el.closest('.pane--editor')) return 'editor'
  return null
}

/**
 * 这一发按键算不算「在资源管理器里按的」？在就返回该动作作用于哪一行
 * （`{ rowId }`，落在空白处时为 null），不在就返回 undefined。
 *
 * 两类都要排掉：**可编辑元素**（内联新建那个输入框、以及内联重命名的输入框 —— 后者就在行
 * **内部**，不排掉的话改名时按 Delete 会删不掉字符、反倒弹出删除确认框），以及资源管理器之外
 * 的一切（编辑器、设置页…）。
 *
 * 作用域取 `[data-panel="explorer"]`（Sidebar 给两个面板标的那个属性），**不是**「落点必须在某一行上」：
 * 树的空白处也是资源管理器的一部分（点空白时容器自己拿到焦点，见 FileExplorer 的 onTreePointerDown），
 * 只认行的话「在空白处停一下再按 ⌘A」就整条失灵 —— 用户 2026-10-12 报的正是这个。
 * 隐藏的那个面板（v-show）里收不到事件，所以不必再判面板可不可见。
 *
 * **⌘ / Ctrl + A 例外**：它先看指针停在哪一块，指针说了算（桌面端）。
 * - 指针还在资源管理器里 → 按「焦点在文件上」算，且作用于**指针底下那一行**（点过哪一行
 *   指针就压在哪一行上；压在树的空白处 / 面板其他部位时给 null，由 FileExplorer 退回主选中，
 *   都没有就是「焦点在根上」）。这一条压过 DOM 焦点，因为 DOM 焦点可能已经被 EditorPane
 *   抢进了 Monaco。
 * - 指针在编辑区里 → 一律 `undefined`（放行）：这时 ⌘A 就是编辑器自己的「全选代码」。
 * - 指针在别处（或根本没有指针：纯键盘、触摸）→ 落回下面的 DOM 焦点判据。
 *
 * 为什么只给 ⌘A 开这个口子，重命名 / 删除不看指针：删除那颗 **Delete 别名**不带修饰键，光标
 * 在代码里、指针恰巧搭在侧栏上时按一下 Delete 就成了「弹删除文件确认框」—— 那个方向的风险比
 * 收益大得多。主键 ⌘⌫ 虽然带修饰键、误触面小得多，但它和别名是**同一个动作**，判据分岔只会让
 * 「同样一颗删除键，指针挪一寸就换了行为」，所以两条路都只认 DOM 焦点。
 * @param {KeyboardEvent} event
 * @param {string} actionId
 * @returns {{ rowId: string|null }|undefined}
 */
function treeScopeFrom(event, actionId) {
  const target = event.target
  if (!(target instanceof Element)) return undefined
  // 输入框优先放行：查找文件 / 内联新建 / 重命名的输入框里，⌘A 必须是「全选文本」，
  // 不能被下面那条「指针还在资源管理器里」的分支抢成选节点
  if (target.closest('input, textarea, select, [contenteditable]')) return undefined

  if (actionId === 'select-all-nodes') {
    const region = regionUnderPointer()
    if (region === 'editor') return undefined
    if (region === 'explorer') {
      return { rowId: pointerTarget()?.closest('[data-tree-id]')?.dataset.treeId ?? null }
    }
  }

  if (!target.closest('[data-panel="explorer"]')) return undefined

  // 重命名另加两道（2026-10-20）：它在 macOS 上的键位是**裸 Enter**，误触的代价是
  // 「在编辑器里按一下回车，树上的文件被改了名」。所以除了事件落点，还要求：
  //   ① `document.activeElement` 真的在树里 —— 焦点在编辑器 / 页签栏 / 顶栏时一律不认；
  //      不能只信 `event.target`：合成事件、或窗口刚被激活那一瞬，两者会对不上。
  //   ② 落点不是在按钮 / 链接上 —— 那类元素自己的 Enter 是「按一下」，不该被抢走。
  // Delete / ⌘⌫ / ⌘A 不加这两道：它们的既有判据（焦点在树里、不在可编辑元素上）已经够用，
  // 擅自收紧会改变用户已经用顺手的行为。
  if (actionId === 'rename-node') {
    const active = document.activeElement
    if (!(active instanceof Element) || !active.closest('[data-panel="explorer"]')) return undefined
    if (target.closest('button, a, [role="button"]')) return undefined
  }

  return { rowId: target.closest('[data-tree-id]')?.dataset.treeId ?? null }
}

/** 这一发按键是不是发生在 Monaco 编辑器内部 */
function inMonacoEditor(event) {
  const target = event.target
  return target instanceof Element && target.closest('.monaco-editor') !== null
}

/**
 * 冒泡阶段 Esc 处理（LAYOUT_SPEC §3.3 & §5.1）：
 * desktop-narrow 下按 Popover → 文件抽屉 → 底部评测面板分层关闭。
 * 放在冒泡阶段是为了确保 Monaco 内部微件（自动补全、查找框、参数提示、多光标、Vim 模式）
 * 先消费 Esc（event.defaultPrevented === true）；仅当事件未被消费且无可见编辑器微件时，
 * 才收起底部评测面板。
 */
function hasActiveMonacoWidget() {
  const active = document.activeElement
  if (!(active instanceof Element)) return false
  const editorRoot = active.closest('.monaco-editor')
  if (!editorRoot) return false
  return Boolean(
    editorRoot.querySelector(
      '.suggest-widget.visible, .find-widget.visible, .parameter-hints-widget.visible, .rename-box.visible, .context-view .monaco-menu',
    ),
  )
}

function onBubbleKeydown(event) {
  if (
    !isDesktopNarrow.value ||
    event.key !== 'Escape' ||
    event.defaultPrevented ||
    event.isComposing ||
    !narrowTestsOpen.value
  ) {
    return
  }
  if (
    pendingSubmit.value ||
    recordingActive.value ||
    panelVisible.value ||
    narrowStatusBarRef.value?.hasOpenPopover?.() ||
    document.querySelector('.context-menu, .app-dialog, .nfw-sheet-scrim')
  ) {
    return
  }
  if (hasActiveMonacoWidget()) return
  event.preventDefault()
  closeNarrowTests()
  nextTick(() => editorPane.value?.focus())
}

function onKeydown(event) {
  // 实体键盘检测放在最前：即便是拼音输入法组字期间（isComposing === true），实体键盘仍带物理扫描码
  noteHardwareKeyboard(event)
  // 输入法组字期间的按键不算快捷键（否则拼音选词会被当成命令）
  if (event.isComposing) return
  // 提交确认弹窗打开时，键盘只归它自己：全局快捷键不执行，而且**带修饰键的站点组合要拦下来** ——
  // 否则 Enter 会落到当前聚焦的「确认提交」按钮上，Mod+Enter 反而把确认点掉。
  // 纯 Enter / Space（按钮激活）与 Esc / Tab（弹窗自己的键盘路径）必须放行；
  // ⚠️ 不能用「命中 actionForCombo 就拦」当判据：macOS 上裸 Enter 是「重命名」的别名，
  // 那样连确认按钮的回车都会一起吞掉（实测）。
  if (pendingSubmit.value) {
    const plainActivation =
      (event.key === 'Enter' || event.key === ' ') && !event.metaKey && !event.ctrlKey && !event.altKey
    if (!plainActivation && actionForCombo(comboFromEvent(event))) {
      event.preventDefault()
      event.stopPropagation()
    }
    return
  }
  // 正在录制快捷键：全局这条在捕获阶段，永远早于录制框自己的监听，得主动让路
  if (recordingActive.value) return

  // desktop-narrow 下的 Esc 分层关闭（LAYOUT_SPEC §5.1 / §5.4）：
  // 行内重命名 / 右键菜单 / 二级弹窗 → Popover → 文件工作台浮层 → 底部评测面板。
  if (
    isDesktopNarrow.value &&
    event.key === 'Escape' &&
    !event.defaultPrevented &&
    panelVisible.value &&
    !narrowStatusBarRef.value?.hasOpenPopover?.() &&
    !narrowWorkbenchRef.value?.hasActiveOverlay?.() &&
    !document.querySelector('.context-menu, .app-dialog, .nfw-sheet-scrim')
  ) {
    const target = event.target
    if (!(target instanceof Element && target.closest('input, textarea, select, [contenteditable]'))) {
      event.preventDefault()
      event.stopPropagation()
      togglePanel()
      nextTick(() => editorPane.value?.focus())
      return
    }
  }

  const combo = comboFromEvent(event)
  const actionId = actionForCombo(combo)

  // 编辑器优先。题解里 ⌘B（加粗）与 ⌘⇧E（行内代码）和全局的「收侧栏」「翻侧栏面板」
  // 撞了同一个组合，而这条监听在捕获阶段，拦下来 Monaco 就永远收不到 ——
  // 所以焦点在编辑器的题解里时那 14 条一律不拦，原样放行给 Monaco 按 precondition 处理。
  // 让路的判据取「焦点在编辑器里」而不是「活跃文件是 .md」：在题解旁边摸着测试面板按 ⌘B，
  // 该收的还是侧栏；只有真在写字的时候，⌘B 才是加粗（VS Code 也是这个口径）。
  if (mdActive.value && inMonacoEditor(event) && MD_EDITOR_COMBOS.has(combo)) return

  // ⌘\ 轮换视图模式。它改的是「编辑区怎么摆」，与光标在哪无关，所以没跟着上面那 14 条
  // 进 Monaco：切到「仅预览」时编辑器整块被藏起来、焦点已经不在里面，Monaco 就再也收不到
  // 那一发了（走出去回不来）。作用域照样钉在题解上，只是判断从「焦点在编辑器里」换成
  // 「活跃文件是 .md」。用户要是把这个组合显式绑给了别的动作，以那条为准。
  if (mdActive.value && combo === MD_VIEW_SHORTCUT && !actionId) {
    event.preventDefault()
    event.stopPropagation()
    cycleMdView()
    return
  }

  // 作用域受限的三条（重命名 / ⌘⌫ 删除 / ⌘·Ctrl+A）：不在资源管理器里就整条放行，不拦原生行为
  if (actionId && SHORTCUT_TREE_HANDLERS[actionId]) {
    const scope = treeScopeFrom(event, actionId)
    if (!scope) return
    event.preventDefault()
    event.stopPropagation()
    SHORTCUT_TREE_HANDLERS[actionId](scope.rowId)
    return
  }

  const handler = actionId ? SHORTCUT_HANDLERS[actionId] : null
  if (!handler) return
  event.preventDefault()
  // 拦住后续传播：既不让 Monaco 再按自己的内置键位处理一遍（如 Ctrl+Enter 会在下方插入一行），
  // 也不让页面里其它监听重复响应
  event.stopPropagation()
  handler()
}

// ------------------------------------------------------- 浏览器扩展导入题目
// 扩展推来的题目由 problemImport 落进 VFS，并顺手把编辑器切过去；评测面板里的样例
// 由上面那条跟随 activeNode 的重载负责 —— 抓来的 tests 就在这个文件的 config 里。
// 这里只补一脚：若这道题本就开着、activeId 没变，EditorPane 的 watch 不响，
// 得自己把焦点抢回编辑区。
useCompanionImport({
  onImported: () => editorPane.value?.focus(),
})

// ------------------------------------------------------- 空编辑区那块快捷键板
/**
 * 「新建文件」——空编辑区快捷键板的第一行，也是 ⌥⌘N / Ctrl+Alt+N 那一条全局动作。
 *
 * 【为什么放在 App】EditorPane 不认识资源管理器：它只有 Monaco 和文件模型，`creating`
 * 那套状态活在 FileExplorer 里，面板开合也归这里。所以它只 emit 一个动作 id，由这里动手。
 *
 * 【为什么先亮侧栏】新建的输入行渲染在树里，侧栏整块收着的时候它只有 1px 宽
 * （`.pane--tests.is-collapsed`），焦点送进去也看不见。这条路径可能是用户从屏幕中央
 * 发起的（点板上那一行），不先亮出来就等于「点了没反应」。`togglePanel()` 走的是完整
 * 动画那条路 —— 与手动点开一致。
 *
 * 【为什么得 await】折叠态那层内容整块 `visibility: hidden`（见样式表），而展开动画把这层
 * 揭掉发生在**下一帧**（View Transition 的回调里才翻状态）。不等它就把焦点往输入框里送，
 * 浏览器会**静默失败**：`focus()` 不抛错、也不发光标（实测：输入框建出来了、值也对，
 * 焦点却还留在原来那一行上）。所以这里等 `togglePanel()` 给出的「动画走完」，再起新建；
 * 侧栏本来就是展开的走不到这条分支，点下去当场聚焦。
 */
async function createFileInExplorer() {
  if (isDesktopNarrow.value) {
    narrowStatusBarRef.value?.closePopovers?.()
    narrowDrawerVisible.value = true
    await nextTick()
    narrowWorkbenchRef.value?.startCreate('file')
    return
  }
  if (isMobileLayout.value) {
    closeMobileOverlay({ clearAll: true })
    returnToMobileHub()
    await nextTick()
    mobileHubRef.value?.startCreate?.('file')
    return
  }
  await revealExplorer()
  fileExplorer.value?.startCreate('file')
}

/**
 * 查找文件（⌘⇧F / Ctrl+Shift+F）：与新建文件同一条前置路径 —— 先亮出资源管理器或工作台，
 * 再聚焦搜索框。
 */
async function findFileInExplorer() {
  if (isDesktopNarrow.value) {
    narrowStatusBarRef.value?.closePopovers?.()
    narrowDrawerVisible.value = true
    await nextTick()
    narrowWorkbenchRef.value?.focusSearch()
    return
  }
  if (isMobileLayout.value) {
    closeMobileOverlay({ clearAll: true })
    returnToMobileHub()
    await nextTick()
    mobileHubRef.value?.focusSearch?.()
    return
  }
  await revealExplorer()
  fileExplorer.value?.openSearch()
}

/**
 * 亮出侧栏并切到资源管理器。新建文件与查找文件共用：两条都可能从屏幕中央发起
 * （快捷键 / 空编辑区那块板），不先亮出来就等于「按了没反应」。
 */
async function revealExplorer() {
  if (!panelVisible.value) {
    try {
      await togglePanel()
    } catch {
      // 动画被跳过（连点 / 中途又切了一次）：状态其实已经翻了，照常往下走
    }
  }
  sidebarRef.value?.showPanel('explorer')
}

/**
 * 空编辑区那块快捷键板上的一行被点了：按动作 id 交给全局那张表执行。
 *
 * 板上只放已经登记的动作（`SHORTCUT_HANDLERS` 的键），所以这里不做兜底分支 ——
 * 认不出来的 id 静默吞掉即可（真出现了就是板上写错了 id，lint / 回归会先撞上）。
 * 这一层存在的意义是**同源**：点一行与按一下那个键走的是同一个函数，
 * 不会出现「点着会建、按着没反应」这种分岔。
 */
function runShortcutAction(actionId) {
  SHORTCUT_HANDLERS[actionId]?.()
}

// ------------------------------------------------------- 从系统里拖文件进来
/**
 * 外部文件拖在页面上的那段时间，把侧栏临时撑开（2026-10-13 用户定）。
 *
 * 【为什么要它】「拖进来」这件事本身没有落点可言 —— 落点是**指针此刻压在哪个目录上**，
 * 而那只在资源管理器里看得见（树上的落点高亮就是它）。所以拖入期间把侧栏整个亮出来、撑到
 * 最宽，让「要落到哪儿」有个明白的语境；一松手（或是拖出窗口）就原样还回去 ——
 * 不接管用户原本的折叠状态、面板、宽度。
 *
 * 【只做三件事】亮出侧栏、切到资源管理器、把占比压到 `MIN_SHARE`（= 面板最宽 76%）。
 * 三件都复用现成的出口（`togglePanel` 的直切路径 / Sidebar 的 `showPanel`），
 * 不另开一套「临时布局」——临时态就只活在下面这个闭包变量里，不进持久化。
 *
 * `dropRestore` 非空即「已经记过原样」：拖出去再拖回来不该把临时态当成原样记下来
 * （那样一松手就再也回不到用户自己那一版了）。
 */
let dropRestore = null

function previewDropTargetLayout(on) {
  const sidebar = sidebarRef.value
  if (on) {
    if (dropRestore) return
    dropRestore = {
      visible: panelVisible.value,
      share: editorShare.value,
      // 当前停在哪一块：Sidebar 经 defineExpose 透上来的那张表，取不到就给默认值
      panel: sidebar?.panels?.find((item) => item.active)?.id ?? 'explorer',
    }
    if (!panelVisible.value) togglePanel({ instant: true })
    sidebar?.showPanel('explorer')
    editorShare.value = MIN_SHARE
    // virtualShare 是方向键 / reclamp 的「虚拟比例」，不跟 editorShare 自动走；
    // 不在这里同步的话，还原前按一下方向键会从旧值起算、猛跳一段
    virtualShare = MIN_SHARE
    return
  }
  if (!dropRestore) return
  const saved = dropRestore
  dropRestore = null
  editorShare.value = saved.share
  virtualShare = saved.share
  if (saved.visible !== panelVisible.value) togglePanel({ instant: true })
  sidebar?.showPanel(saved.panel)
}

/**
 * 拖入导入的结果播报：走**全局通知**，不走资源管理器里那条行内横幅。
 *
 * 换掉横幅有两个理由：① 这一趟的收尾就是把侧栏还回原样（可能整块收起、也可能切回评测面板），
 * 横幅挂在资源管理器里，那时压根看不见；② 「放在什么位置」是这条通知的重点 ——
 * 侧栏还原之后屏幕上不再有落点的痕迹，只剩这句话交代文件去了哪儿。
 *
 * @param {{ kind: 'done'|'empty'|'failed', path: string, imported?: number, skipped?: number, message?: string }} result
 */
function reportDropImport({ kind, path, imported = 0, skipped = 0, message = '' }) {
  if (kind === 'empty') {
    notify({ type: 'warning', title: t('explorer.transfer.importEmpty'), duration: 5000 })
    return
  }
  if (kind === 'failed') {
    notify({ type: 'error', title: t('explorer.transfer.importFailed'), message, duration: 5000 })
    return
  }
  notify({
    type: 'success',
    title: t('explorer.transfer.dropDoneTitle'),
    message: t(skipped ? 'explorer.transfer.dropDoneSkipped' : 'explorer.transfer.dropDone', {
      n: imported,
      where: path === '/' ? t('explorer.transfer.whereRoot') : path,
      k: skipped,
    }),
    duration: 5000,
  })
}

/**
 * 外部文件拖进页面后的落地：写进工作区，再按规矩决定要不要顺手打开它。
 *
 * 落点由 usePageDrop 算好（第一个参数就是**目标目录的绝对路径**）：压在资源管理器里的某一行上
 * 就是那个目录，别处一律根目录 —— 整页都是落点。导入本身落在资源管理器里
 * （`importDroppedItems`，与页头那两颗「导入」按钮**同源**），这条只管
 * 「拖进来的是谁、要不要接着开、结果怎么报」。
 *
 * 「恰好一个文件就打开它」（2026-10-12 用户拍板）：拖文件夹、或一次拖多个文件，只导入不开页签，
 * 免得一下冒出几十个。拖进来的若是文件夹，`items` 里每一项都至少带一层路径
 * （`chapter1/a.cpp`），所以用「不带斜杠」认出「这就是单独一个文件」。
 *
 * @param {string} targetPath 目标目录的绝对路径（'/' = 根目录）
 * @param {import('./services/fileTransfer.js').ImportItem[]} items
 */
async function importDroppedFiles(targetPath, items) {
  const stats = await fileExplorer.value?.importDroppedItems(targetPath, items, {
    announce: reportDropImport,
  })
  if (!stats?.firstId) return
  if (items.length === 1 && !items[0].rel.includes('/')) editorPane.value?.openNode(stats.firstId)
}

/** 全应用只挂一次：窗口级的 dragenter / dragover / drop（判定与落点见 composables/usePageDrop.js） */
const { active: dropActive } = usePageDrop({ onFiles: importDroppedFiles })

// 拖入期间撑开侧栏看落点、离开（或落定）还原：见 previewDropTargetLayout
watch(dropActive, previewDropTargetLayout)

// 空态提示要按「插件装没装」分岔：attach 是幂等的，这里只为读全局状态
const { extensionInfo, checking: extensionChecking, probed: extensionProbed, canSubmitCode } =
  useCompanionBridge()

// 安装引导（装成应用 / 装插件）的开机自动弹一次：不画东西，只在这里挂上计时与监听。
// 放在这一行下面是有意的 —— 它要读的就是上面那份插件状态，早于 attach 评估会读到「没装」。
useInstallGuides()

// 「改了某个设置 → 带撤回的通知」的监听（全站唯一，也不画东西）：挂在模块级设置单例上，
// 面板、齿轮菜单、快捷键改的都在内。见 services/settingsUndo.js。
initSettingsUndo()

// ------------------------------------------------------------ 自动保存
// 只剩两个离开时点要挂在这里：窗口失焦、页面切到后台。
// 不用 beforeunload —— 卸载时异步写 IndexedDB 大概率来不及，visibilitychange 才可靠。
let disposeAutoSave = null
function onWindowBlur() {
  void flush()
  // 面板里刚敲下去的用例也一并算清：点刷新按钮会先触发 window blur，
  // 那 500ms 的防抖窗口里不该丢掉最后一笔
  flushCasesWrite()
}
function onVisibilityChange() {
  if (document.hidden) void flush()
}

/**
 * 全局禁用浏览器原生右键菜单（2026-11-19 用户口径），并在**没有站内菜单接管**的地方兜底
 * 弹出一条「刷新」菜单。
 *
 * 挂 window 的**冒泡阶段**（不写 capture）是这里的关键：
 * - 站内自己的右键处理器都挂得更近（目标元素 / 编辑区容器），它们先跑。只要其中任何一个
 *   `preventDefault()` 过（等于「这一处有站内菜单 / 已被接管」），`event.defaultPrevented`
 *   就是真，这里直接放过，绝不叠一份兜底菜单。
 * - 带 `.stop` / `stopPropagation` 的处理器（文件树、页签、编辑区）干脆不让事件冒到
 *   window，本函数连跑都不会跑 —— 它们已经开过自己的菜单，同样无需兜底。
 * - 只有**谁都没管**的那一处才落到这里：取消默认动作压掉原生菜单，再弹「刷新」。
 *
 * 以后新加的右键功能只要沿用普通 `contextmenu` 处理器（preventDefault 或 stop），
 * 都会自动落进上面两条通道，不受影响。
 *
 * 兜底菜单只给鼠标右键（`button === 2`）：触屏长按与键盘菜单键同样压掉原生菜单，
 * 但不该冒出一个「刷新」。
 */
const nativeFallbackMenu = ref(null)

function onGlobalContextMenu(event) {
  // 站内处理器已经接管（开过自己的菜单 / 主动吞掉）：什么都不加
  if (event.defaultPrevented) return
  // 输入框里的长按要留给系统的「粘贴 / 全选」菜单，不能连它一起压掉
  if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]'))
    return
  // 压掉原生菜单。触屏长按、键盘菜单键也一并取消，与上一版口径一致
  event.preventDefault()
  if (event.button !== 2) return
  nativeFallbackMenu.value = {
    x: event.clientX,
    y: event.clientY,
    items: [{ id: 'reload', label: t('app.nativeMenu.reload') }],
  }
}

/** 兜底菜单目前只有「刷新」一条；以后扩条目在这一处加分支 */
function onNativeFallbackSelect(id) {
  nativeFallbackMenu.value = null
  if (id === 'reload') window.location.reload()
}

onMounted(async () => {
  // 上一次动作寄下的那条通知（云端导入 / 登录成功会整页刷新，通知只能先寄存 —— 见
  // services/notifications.js 文件头那条例外）。放在第一行：它说的是「你刚做完的那件事」，
  // 越早露面越像是紧接着上一步发生的。
  flushFlashNotification()
  // Android 端先把随包编译器解到应用目录（首次几秒，之后瞬间返回）。**刻意不 await**：
  // 它只是把文件铺好，不参与下面任何一步；界面由 ToolchainGate 按状态铺遮罩。
  // 非 Android 上是空调用（见 nativeToolchain.js），桌面端与网页版都不受影响。
  void prepareNativeToolchain()
  // 捕获阶段：见上面 onKeydown 的说明（要抢在 Monaco 之前）
  window.addEventListener('keydown', onKeydown, true)
  // 冒泡阶段：desktop-narrow 底部评测面板的 Esc 收起（确保 Monaco 内部微件先消费 Esc）
  window.addEventListener('keydown', onBubbleKeydown, false)
  // 只为了记下指针位置（⌘/Ctrl+A 的区域判据），被动监听、每次只写两个数
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  // 订阅编辑事件（回调是运行时读集合，所以早于 / 晚于 model 创建都不影响）
  disposeAutoSave = initAutoSave()
  window.addEventListener('blur', onWindowBlur)
  document.addEventListener('visibilitychange', onVisibilityChange)
  // 全局压掉浏览器原生右键菜单，未接管的落点兜底弹「刷新」（冒泡阶段，见函数注释）
  window.addEventListener('contextmenu', onGlobalContextMenu)
  // 初始化 VFS（含旧草稿迁移）→ 恢复上次会话的 tab 与 model
  try {
    await initWorkspace()
    await initWorkspaceStore()
  } catch {
    /* 存储不可用时静默；界面仍可使用 */
  }
  // 分屏布局：会话恢复先把页签灌进根叶子（initWorkspaceStore → editorPanes.hydrate），
  // 这一步再把上次的分割树摆回去。存档里认不出来的页签（文件删了 / 工作区换了）会被丢掉，
  // 对应的 model 由这里释放 —— 会话恢复时它们刚被 retain 过。
  try {
    const raw = window.localStorage.getItem(PANES_STORAGE_KEY)
    const saved = raw ? JSON.parse(raw) : null
    if (saved) {
      const restored = fileTabs()
      const dropped = restorePanes(saved, (id) => restored.includes(id))
      for (const id of dropped) modelManager.release(id)
    }
  } catch {
    /* 存档坏了就当没存过：hydrate 建出来的单叶树照常可用 */
  }
  // 上次开着的设置 / Codeforces 页签摆回来（含「哪一个正盖着编辑器」）。**必须在会话恢复之后**：
  // 那边会把 workspace.activeId 设回上次那个文件，editorViews 的「活跃文件一变就让开」会把
  // 早一步恢复的视图立刻按下去（见 services/editorViews.js 的 restoreEditorViews）。
  // 放在 try 之外：存储出错时视图页签照样该恢复。
  restoreEditorViews()
  // 布局与视图页签都归位之后才开落盘闸门：否则启动那一刻的默认单叶树会把用户的分屏覆盖掉
  enablePanesPersistence()
  // 移动端启动落地：不保留编辑区内的合成视图覆盖，按已开代码标签数决定默认进 'editor' 还是 'hub'
  if (isMobileLayout.value) {
    deactivateViews()
    if (fileTabs().length > 0) enterMobileEditor()
    else returnToMobileHub()
  }
  // 云配置的两条入口都在 confirmCloudEntry 里，这一次调用同时照顾它们：
  // - 地址里带了 /<handle> → 先确认云端有没有这份配置，再决定要不要打开设置页；
  //   云端没有配置时会把地址抹回根路径、只弹一句提示，这里就不开设置页。
  // - 地址里没有 handle → 本机记着「上次跟的是谁」就用谁，静默对齐（可能刷新页面），
  //   不会打开设置页，也不需要用户点头。
  // 必须等上面两步跑完：会话恢复会把 workspace.activeId 设回上次那个文件，而 editorViews 的
  // 规矩是「活跃文件一变就让开」（见 editorViews.js 末尾那个 watch），早开一步会被紧接着的
  // 这次变更立刻关掉。识别在 main.js 里做了（地址保持原样不抹，见 cloudEntry.js）。
  // **刻意不 await**：这一步要发一个网络请求，卡在这里会把下面三件事一并推迟到它回来之后
  // （网络一直不回来就永远轮不到）。它只要求排在会话恢复之后，排在下面那几行前还是后无所谓
  // —— 下面几行都不改两个面板的宽度。
  void confirmCloudEntry().then((open) => {
    if (open) openSettingsTab()
  })
  // 首帧排版稳定后先收敛一次（视口很窄时连默认的 60 都可能越界），之后交给 ResizeObserver
  // 盯住视口尺寸变化（它自己也会立刻回调一次，走 debounce 那条路）。
  nextTick(reclampShare)
  syncWideBottomMetrics()
  layoutObserver = new ResizeObserver(() => {
    syncWideBottomMetrics()
    scheduleReclamp()
  })
  if (workspace.value) layoutObserver.observe(workspace.value)
  // 侧栏那层定宽壳跟着外层宽度走（见 pinSidebarWidth）；observe 会立刻回调一次，
  // 紧接着的这次调用是为了首帧就有钉子（回调要等下一帧）
  sidebarPinObserver = new ResizeObserver(syncSidebarPin)
  if (sidebarPane.value) sidebarPinObserver.observe(sidebarPane.value)
  // 走 syncSidebarPin 而不是直接 pin：首帧就是折叠态时（外层只有 1px）不能把钉子钉上去
  syncSidebarPin()
  // 「本地运行环境」里勾了预下载的，等浏览器空闲再悄悄补齐（见 runtimePreload.js）
  scheduleAutoPreload()
  // 触屏智能符号推荐：空闲期扫描本地工作区并监听保存，增量沉淀个人编码习惯（纯本地、不传云端）
  initSmartKeysLearning(getVFS)
  // 趁早申请存储持久化：IndexedDB 默认是 best-effort，存储吃紧时浏览器能静默清掉
  // 整个源（也就是用户的全部代码）。**刻意不 await** —— 它要等浏览器回话，而 Chrome 之外
  // 多半还要用户手势才批，卡在这里没意义。这是隐性申请：拿不到就算了，界面上不展示状态
  // 也不给按钮（设置 › 应用 只报占用）。
  void requestPersistence()
  document.addEventListener('focusin', onEditorFocusIn, true)
  document.addEventListener('focusout', onEditorFocusOut, true)
  document.addEventListener('-monaco-gesturetap', onEditorGestureTap, true)
  window.addEventListener('resize', syncWindowMetrics)
  window.addEventListener('orientationchange', syncWindowMetrics)
})

onBeforeUnmount(() => {
  stopBackSubmit()
  stopBackDrawer()
  stopBackMobileView()
  clearMobileStageAnim()
  clearMobileStageGesture()
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('keydown', onBubbleKeydown, false)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('blur', onWindowBlur)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('contextmenu', onGlobalContextMenu)
  document.removeEventListener('focusin', onEditorFocusIn, true)
  document.removeEventListener('focusout', onEditorFocusOut, true)
  document.removeEventListener('-monaco-gesturetap', onEditorGestureTap, true)
  window.removeEventListener('resize', syncWindowMetrics)
  window.removeEventListener('orientationchange', syncWindowMetrics)
  if (focusOutTimer) window.clearTimeout(focusOutTimer)
  disposeAutoSave?.()
  disposeAutoSave = null
  disposeSmartKeysLearning()
  stopEditWatch()
  window.clearTimeout(staleTimer)
  window.clearTimeout(reclampTimer)
  abortController?.abort()
  layoutObserver?.disconnect()
  layoutObserver = null
  sidebarPinObserver?.disconnect()
  sidebarPinObserver = null
})
</script>

<template>
  <div
    class="app"
    :class="{
      'is-keyboard': keyboardMode,
      'is-short': shortViewport,
      'is-typing': keyboardMode && keyboardUp,
      'has-fullscreen-status': isFullscreen && showFullscreenStatusBar,
    }"
  >
    <!-- 临时调试读数条已删（2026-12-02）：安卓状态栏改为透明沉浸后，这条 fixed 在
         top: 0 的读数条会正好压在状态栏图标背后，变成一道深色横带。 -->
    <!-- 全屏 PWA 的透明状态细带（时间 / 电量）：Z=0 壳层，挂在所有业务岛之上、
         .workspace 之前。非全屏或设置里关掉时不渲染、不占一行高度。 -->
    <FullscreenStatusBar v-if="isFullscreen && showFullscreenStatusBar" />

    <div class="app-body">
      <!-- 窄屏折叠栏固定贴底（2026-12-11 删掉「折叠方向」选项），类名写死；
           下面 CSS 里 .is-fold-bottom 那一组就是它的实现。 -->
      <main
        ref="workspace"
        class="workspace"
        :class="[
          `is-${panelPosition}`,
          'is-fold-bottom',
          {
            'is-dragging': dragging,
            'is-collapsed': !panelVisible,
            'is-mobile-full-stage': isMobileLayout && mobileLevel !== 'editor' && mobileStageAnim !== 'to-hub' && !isMobileStageInteractive,
            'is-mobile-stage-animating': isMobileLayout && (mobileStageAnim !== 'none' || isMobileStageInteractive),
            'is-mobile-stage-dragging': isMobileLayout && mobileStageGesture.phase === 'dragging',
            'is-mobile-stage-settling': isMobileLayout && mobileStageGesture.phase === 'settling',
            'is-mobile-stage-to-editor': isMobileLayout && mobileStageAnim === 'to-editor',
            'is-mobile-stage-to-hub': isMobileLayout && mobileStageAnim === 'to-hub',
            'is-mobile-tests-open': isMobileLayout && mobileLevel === 'editor' && mobileJudgeSheetState !== 'collapsed',
            'has-wide-tests-bottom': wideBottomTests,
          },
        ]"
        :style="workspaceStyle"
      >
      <section
        v-show="!(isMobileLayout && mobileLevel !== 'editor' && mobileStageAnim !== 'to-hub' && !isMobileStageInteractive)"
        class="pane pane--editor"
        :class="{
          'is-split': paneSplit,
          'is-has-vertical-bar': showTouchAccessoryBar && accessoryVertical,
          'is-has-bottom-bar': showTouchAccessoryBar && !accessoryVertical,
          'is-bar-flush-bottom': accessoryFlushBottom,
          'is-bar-right': panelPosition === 'right',
        }"
        :style="editorPaneStyle"
        @pointerdown="onEditorSwipePointerDown"
        @pointermove="onEditorSwipePointerMove"
        @pointerup="onEditorSwipePointerUp"
        @pointercancel="onEditorSwipePointerCancel"
        @touchstart.passive="onEditorSwipeTouchStart"
        @touchmove.passive="onEditorSwipeTouchMove"
        @touchend="onEditorSwipeTouchEnd"
        @touchcancel="onEditorSwipeTouchCancel"
      >
        <!-- 手机/平板横屏竖排快捷栏：贴在编辑区靠近侧边栏的一侧（被活动栏/侧栏隔开屏幕物理边缘 ≥58px），
             彻底避开设备边缘防误触区与系统侧滑返回热区，且随侧栏左右停靠自动换边。 -->
        <TouchAccessoryBar
          v-if="showTouchAccessoryBar && accessoryVertical"
          :language="activeLanguage"
          vertical
          :smart-keys="activeSmartKeys"
          @action="onTouchAccessoryAction"
          @dismiss="dismissTouchKeyboard"
        />
        <EditorPaneGrid
          ref="editorPane"
          :settings="editorSettings"
          :panel-position="panelPosition"
          :time-limit="timeLimitMs"
          :memory-limit="memoryLimitBytes"
          :checker="checkerId"
          :judge="judgeSettings"
          :connection="connection"
          :ui-scale="uiScalePref"
          :cases="testCases"
          :running="running"
          :elapsed="elapsed"
          :run-blocked="runBlockedReason"
          :notice="emptyNotice"
          :show-submit="showSubmit"
          :submitting="submitting"
          @update:settings="updateEditorSettings"
          @update:time-limit="timeLimitMs = $event"
          @update:memory-limit="memoryLimitBytes = $event"
          @update:checker="checkerId = $event"
          @update:ui-scale="uiScalePref = $event"
          @toggle-layout="flipPanelPosition"
          @select-engine="selectEngine"
          @update-base="updateBase"
          @test-connection="testConnection"
          @shortcut="runShortcutAction"
          @add="addCase"
          @remove="removeCase"
          @run-one="runOne"
          @run-all="runAll"
          @submit="requestSubmitConfirmation"
          @dock-tests="dockTestsPane"
          @open-tests="openTestsPaneFromSidebar"
        />
        <!-- 竖屏/平板横排快捷栏：作为独立圆角岛摆在编辑区正下方；
             窄屏悬浮键盘态下自然落在底部折叠侧边栏（ActivityBar）上方，与代码岛及底栏各保持 6px 统一岛缝，
             停靠键盘态下底栏自动收起，快捷栏顺势紧贴键盘上沿。 -->
        <TouchAccessoryBar
          v-if="showTouchAccessoryBar && !accessoryVertical"
          :language="activeLanguage"
          :vertical="false"
          :flush-bottom="accessoryFlushBottom"
          :smart-keys="activeSmartKeys"
          @action="onTouchAccessoryAction"
          @dismiss="dismissTouchKeyboard"
        />
        <!-- 全站通知（toast）：桌面端锚在编辑区右下角（容器 absolute，含块 = 本栏）；
             手机端改由下方 .workspace 直接承载，避免切到文件 / 评测 / 更多时被 v-show 隐藏。 -->
        <NotificationCenter v-if="!isMobileLayout" />
        <!-- 停靠键盘视口恢复后的极小唤起钮（方案 1）：切悬浮键盘一键恢复快捷栏，返回键退出后随滚屏/失焦自动消失 -->
        <button
          v-if="showTouchAccessoryRecall"
          type="button"
          class="touch-accessory-recall"
          :aria-label="t('app.touchBar.recall')"
          :title="t('app.touchBar.recall')"
          @mousedown.prevent
          @click="recallTouchAccessoryBar"
        >
          <AppIcon name="keyboard" :size="15" />
        </button>
      </section>

      <!-- 电脑窄屏（desktop-narrow）居中文件工作台浮层（LAYOUT_SPEC §3.2） -->
      <NarrowFileWorkbench
        v-if="isDesktopNarrow && narrowDrawerVisible && !mdFullscreen"
        ref="narrowWorkbenchRef"
        :keyboard-up="keyboardUp"
        @close="closeFileWorkbench"
      />

      <!-- 手机端（mobile）Level 1 工作台大厅 -->
      <Transition
        :name="mobileStageAnim !== 'none' ? 'mobile-hub-stage' : ''"
        :css="mobileStageAnim !== 'none'"
      >
        <MobileHub
          v-if="isMobileLayout && (mobileLevel === 'hub' || isMobileStageInteractive) && !mdFullscreen"
          ref="mobileHubRef"
          class="mobile-files-stage"
          :keyboard-up="keyboardUp"
          @enter-editor="enterMobileEditor"
        />
      </Transition>

      <!-- 电脑窄屏（desktop-narrow）平级独立底部评测面板（LAYOUT_SPEC §3.3 / §6.1）：
           位于全局工作区底部（28px NarrowStatusBar 上方），脱离 Sidebar 与 EditorPaneGrid -->
      <TestsPane
        v-if="isDesktopNarrow && narrowTestsOpen && !mdFullscreen"
        mode="narrow-bottom"
        class="narrow-tests-dock"
        :style="narrowTestsStyle"
        :maximized="narrowTestsMaximized"
        :cases="testCases"
        :running="running"
        :elapsed="elapsed"
        :run-blocked="runBlockedReason"
        :notice="emptyNotice"
        :show-submit="showSubmit"
        :submitting="submitting"
        @add="addCase"
        @remove="removeCase"
        @run-one="runOne"
        @run-all="runAll"
        @submit="requestSubmitConfirmation"
        @toggle-maximize="narrowTestsMaximized = !narrowTestsMaximized"
        @close="closeNarrowTests"
      />

      <!-- 电脑窄屏（desktop-narrow）底部评测面板与上方编辑区之间的缝隙：拖拽手柄直接
           落在岛缝里，视觉与其它岛间分隔条同源（.ide-splitter：轨道 + 中心把柄、
           悬停显影、按下点亮拉长）。 -->
      <div
        v-if="isDesktopNarrow && narrowTestsOpen && !narrowTestsMaximized && !mdFullscreen"
        class="narrow-tests-splitter ide-splitter ide-splitter--y"
        :class="{ 'is-active': narrowTestsResizing }"
        role="separator"
        aria-orientation="horizontal"
        :aria-label="t('tests.pane.resizeLabel')"
        :aria-valuenow="Math.round(narrowTestsHeight)"
        :style="{ '--narrow-tests-h': `${narrowTestsHeight}px` }"
        @pointerdown="beginNarrowTestsResize"
      >
        <span class="ide-splitter__track"></span>
        <span class="ide-splitter__grip"></span>
      </div>

      <!-- 手机端（mobile）Level 3 评测 Bottom Sheet（常驻贴底挂载：collapsed 露头态 → half → full） -->
      <MobileJudgeSheet
        v-if="isMobileLayout && (mobileLevel === 'editor' || mobileStageAnim === 'to-hub' || isMobileStageInteractive) && !mdFullscreen"
        :state="mobileJudgeSheetState"
        :keyboard-up="keyboardUp"
        :cases="testCases"
        :running="running"
        :elapsed="elapsed"
        :run-blocked="runBlockedReason"
        :notice="emptyNotice"
        :show-submit="showSubmit"
        :submitting="submitting"
        @add="addCase"
        @remove="removeCase"
        @run-one="runOne"
        @run-all="runAll"
        @submit="requestSubmitConfirmation"
      />

      <!-- 手机端（mobile）独立全屏覆盖层（更多 / 全部设置 / Codeforces 等；内部管理升降 Transition） -->
      <MobileOverlay
        v-if="isMobileLayout"
        :settings="editorSettings"
        :panel-position="panelPosition"
        :time-limit="timeLimitMs"
        :memory-limit="memoryLimitBytes"
        :checker="checkerId"
        :judge="judgeSettings"
        :connection="connection"
        :ui-scale="uiScalePref"
        @update:settings="updateEditorSettings"
        @update:time-limit="timeLimitMs = $event"
        @update:memory-limit="memoryLimitBytes = $event"
        @update:checker="checkerId = $event"
        @update:ui-scale="uiScalePref = $event"
        @toggle-layout="flipPanelPosition"
        @select-engine="selectEngine"
        @update-base="updateBase"
        @test-connection="testConnection"
      />

      <!-- 折叠态的分隔条上不再画那三点抓手（2026-10-22 用户要求去掉，见样式表里
           .ide-splitter 上面那段说明）：这里只剩热区，与静置时看不见的轨道 / 把柄。 -->
      <div
        v-show="!mdFullscreen"
        class="splitter ide-splitter ide-splitter--x"
        :class="{ 'is-active': dragging }"
        role="separator"
        aria-orientation="vertical"
        :aria-valuenow="Math.round(editorShare)"
        :style="{ order: 2 }"
        tabindex="0"
        @pointerdown="beginDrag"
        @keydown.left.prevent="nudgeShare(-2)"
        @keydown.right.prevent="nudgeShare(2)"
      >
        <!-- 视觉层（方案三）：轨道（4px，恒比缝窄 2px）+ 中心 2×28 把柄，样式在 base.css 的 .ide-splitter -->
        <span class="ide-splitter__track"></span>
        <span class="ide-splitter__grip"></span>
        <!-- 触屏的纵向命中层：上下各让出 1/4，只有中间一半接指针（见样式表 .splitter__grab）。
             名字里的 grab 是「抓取面」，不是上面那颗视觉把柄（grip）。 -->
        <span class="splitter__grab"></span>
      </div>

      <!-- 统一侧边栏：资源管理器与评测样例合并成一个页签容器，
           整体仍按原来的 .pane--tests 参与分屏拖拽与折叠（宽度 / 阈值逻辑不变） -->
      <!-- 折叠态留在排版里、宽度收到 1px（见样式表里 .pane--tests.is-collapsed）。
           View Transitions 靠「旧快照 vs 新快照」做补间，display:none 的元素没有旧快照，
           展开会退化成凭空出现，所以折叠态必须有个（哪怕很小的）盒子。 -->
      <section
        ref="sidebarPane"
        v-show="!mdFullscreen"
        class="pane pane--tests"
        :class="{ 'is-collapsed': !panelVisible }"
        :style="testsPaneStyle"
      >
        <!-- 定宽壳：宽度由 pinSidebarWidth 钉住，宽度变化时内部的排版一动不动
             （is-fixed 只在量到过一次真实宽度后才上，见那里） -->
        <div ref="sidebarInner" class="pane__inner" :class="{ 'is-fixed': sidebarPinned }">
          <Sidebar ref="sidebarRef" :panel-position="panelPosition" @collapse="togglePanel()">
            <template #explorer>
              <FileExplorer
                ref="fileExplorer"
                @drag-out="collapsePanelForTreeDrag"
              />
            </template>
            <template #tests>
              <!-- 单活：仅 desktop-wide 且未外置为编辑区评测岛时在侧栏挂载 TestPanel；
                   desktop-narrow 与 mobile 由平级独立 TestsPane 承载（LAYOUT_SPEC §6.1）。 -->
              <TestPanel
                v-if="isDesktopWide && !testsPaneOpen"
                :cases="testCases"
                :running="running"
                :elapsed="elapsed"
                :run-blocked="runBlockedReason"
                :notice="emptyNotice"
                :show-submit="showSubmit"
                :submitting="submitting"
                @add="addCase"
                @remove="removeCase"
                @run-one="runOne"
                @run-all="runAll"
                @submit="requestSubmitConfirmation"
              />
            </template>
          </Sidebar>
        </div>
      </section>

      <!-- 折叠后顶替侧栏的竖向图标栏（仿 VS Code 的 Activity Bar）：只在侧栏收起时出现，
           装在侧栏那一侧的最外侧（order 见 activityBarStyle）。展开时页头里仍是胶囊 + 齿轮那套，
           两者不会同时出现，所以入口没有重复。它与 .pane--tests 都参与分屏：固定 44px、
           不参与增长（编辑器是唯一 grow 的，剩下的宽度全归它）。
           显隐只认状态：动画交给 View Transitions，它出现在不在都由快照自己比。 -->
      <ActivityBar
        v-if="layoutMode === 'desktop-wide'"
        v-show="!panelVisible && !mdFullscreen"
        :class="{ 'is-collapsed': !panelVisible }"
        :style="activityBarStyle"
        :panels="sidebarPanels"
        :panel-position="panelPosition"
        @select="selectSidebarPanel"
        @close-panel="closeDrawerForActivityMenu"
        @run-tests="runAll"
      />

      <!-- 底部横跨态评测岛（desktop-wide）：升格为工作区最外层、横跨侧栏与编辑区全宽。
           上方所有岛由 .workspace 的 padding-bottom 让出同高内容区，天然收缩到它上方；
           分隔条同样横贯全宽，拖动改高度（向下拖到阈值收回浮岛）。 -->
      <!-- 拖拽底部落点预览：与横跨岛同宽同底，替代网格里那条只覆盖编辑区宽度的旧预览
           （从左侧/右侧岛拖到底部时，横跨岛此时还没打开，所以它在 v-if 外面） -->
      <div
        v-if="wideTestsDropPreview"
        class="wide-tests-drop"
        :class="{ 'is-current': testsDropCurrent }"
        :style="{ height: `${wideTestsDropHeight}px` }"
        aria-hidden="true"
      >
        <span class="wide-tests-drop__label">{{ testsDropLabel }}</span>
      </div>
      <template v-if="wideBottomTests">
        <div
          class="wide-tests-splitter ide-splitter ide-splitter--y"
          :class="{ 'is-active': wideTestsResizing }"
          role="separator"
          aria-orientation="horizontal"
          :aria-valuenow="Math.round(wideBottomShare * 100)"
          @pointerdown="beginWideTestsResize"
          @dblclick="resetWideTestsSplitter"
        >
          <span class="ide-splitter__track"></span>
          <span class="ide-splitter__grip"></span>
        </div>
        <div class="wide-span-tests">
          <TestsPane
            mode="docked"
            :cases="testCases"
            :running="running"
            :elapsed="elapsed"
            :run-blocked="runBlockedReason"
            :notice="emptyNotice"
            :show-submit="showSubmit"
            :submitting="submitting"
            @add="addCase"
            @remove="removeCase"
            @run-one="runOne"
            @run-all="runAll"
            @submit="requestSubmitConfirmation"
            @drag-start="onWideBottomDragStart"
            @toggle-collapse="onWideBottomToggleCollapse"
          />
        </div>
      </template>

      <!-- 手机端（mobile）全站通知：挂载在 .workspace 内，跨越文件 / 代码 / 评测 / 更多四个平级视图 -->
      <NotificationCenter v-if="isMobileLayout" />
      </main>

      <!-- 电脑窄屏（desktop-narrow）底部 28px 全局状态条（LAYOUT_SPEC §3.1）：
           横跨整个应用宽度，位于所有编辑区分屏容器最下方 -->
      <NarrowStatusBar
        v-if="isDesktopNarrow && !mdFullscreen"
        ref="narrowStatusBarRef"
        :explorer-open="panelVisible"
        :tests-open="narrowTestsOpen"
        :cases="testCases"
        :running="running"
        :run-blocked="runBlockedReason"
        @toggle-explorer="toggleNarrowExplorer"
        @close-drawer="closeNarrowDrawer"
        @run-all="runAll"
        @toggle-tests="toggleNarrowTests"
      />
    </div>

    <!-- Android 端首次准备随包编译器时的等待遮罩（固定定位，不参与上面的排版） -->
    <ToolchainGate v-if="IS_ANDROID" />

    <!-- 悬浮倒计时卡：首次打开后常驻挂载，显隐只看 services/countdown.js 里的 open；
         位置/计时跨刷新保留，入口在齿轮菜单的「倒计时」 -->
    <CountdownCard v-if="countdownMounted" />

    <!-- 反馈卡：入口在组件菜单底部那一行。挂在这里而不是菜单里 ——
         菜单点完就收、整棵卸载，弹窗得比它活得久一些（开关见 services/feedback.js）。 -->
    <FeedbackDialog v-if="feedbackOpen" />

    <!-- 提交确认：点页脚那颗提交 / 按 Mod+Shift+Enter 都先停在这里，点「确认提交」
         才真的发。外壳走 AppDialog，点遮罩 / Esc = 取消。
         同一份代码重交时换一版文案（CF 必然拒收）并染警示色，默认焦点落在「取消」上；
         普通情形落在「确认提交」上。纯键盘两种都能走完。 -->
    <AppDialog
      v-if="pendingSubmit"
      role="alertdialog"
      :icon="pendingSubmit.duplicate ? 'alert' : 'upload'"
      :tone="pendingSubmit.duplicate ? 'warn' : 'default'"
      size="sm"
      :describedby="pendingSubmit.duplicate ? 'submit-confirm-desc' : ''"
      :initial-focus="pendingSubmit.duplicate ? '.js-cancel' : '.js-primary'"
      :title="
        pendingSubmit.duplicate
          ? t('tests.submit.duplicateTitle')
          : t('tests.submit.confirmTitle', { name: pendingSubmit.name })
      "
      @close="cancelSubmit"
    >
      <p v-if="pendingSubmit.duplicate" id="submit-confirm-desc" class="submit-confirm-desc">
        {{ t('tests.submit.duplicateDesc', { name: pendingSubmit.name }) }}
      </p>

      <template #footer>
        <button type="button" class="app-dialog__btn js-cancel" @click="cancelSubmit">
          {{ t('app.cancel') }}
        </button>
        <button
          type="button"
          class="app-dialog__btn app-dialog__btn--primary js-primary"
          @click="confirmSubmit"
        >
          {{ pendingSubmit.duplicate ? t('tests.submit.duplicateAction') : t('tests.submit.confirmAction') }}
        </button>
      </template>
    </AppDialog>

    <!-- 原生右键被压掉、又没有站内菜单接管的落点：兜底一条「刷新」 -->
    <ContextMenu
      v-if="nativeFallbackMenu"
      :x="nativeFallbackMenu.x"
      :y="nativeFallbackMenu.y"
      :items="nativeFallbackMenu.items"
      @select="onNativeFallbackSelect"
      @close="nativeFallbackMenu = null"
    />
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  /* 壳层 = 曜石中性黑底 + 四层无模糊对称深色相氛围光（2026-12-06 方案二 · 色相分层）：
     不再靠发白的高明度灰去「提亮」画布，而是用低明度、带明显色相的宝石暗光（深靛 / 钴蓝 /
     暮紫 / 深松青）拉开画布与中性岛面的视觉层次；感知亮度（Y）始终严格低于 Z=1 岛面，
     无需任何 1px 描边即可保住 Zero-Border 10px 圆角与 6px 分屏缝的清晰分界：
     1. 天顶色晕核（50% -18%）：顶中柔和主色相漫射；
     2. 左右双肩深色相漫射（6% -6% / 94% -6%）：严格左右对称，照亮图标轨与半透明侧栏上半区，
        侧边栏停靠在左 / 在右、展开 / 折叠均零跳变；
     3. 底部对位色温回弹（50% 114%）：邻近色温轻托底部，避免中下段单调死黑。
     整组光层收拢到局部自定义属性 --canvas-ambient，常规 / standalone / fullscreen
     三处复用同一份公式。无 backdrop-filter，无常驻动画。
     **2026-12-02 从 .workspace 搬到 .app**：安卓状态栏透明沉浸后，光从屏幕最上沿就开始铺，
     一直透到状态栏图标背后，状态栏与下方编辑区看到的是同一张渐变。 */
  --canvas-ambient:
    /* 1. 天顶色晕核：6 段缓出曲线，低明度色相自顶边外 -18% 柔和铺开 */
    radial-gradient(
      ellipse 76% 52% at 50% -18%,
      var(--canvas-glow-core) 0%,
      color-mix(in srgb, var(--canvas-glow-core) 72%, transparent) 18%,
      color-mix(in srgb, var(--canvas-glow-core) 42%, transparent) 38%,
      color-mix(in srgb, var(--canvas-glow-core) 19%, transparent) 60%,
      color-mix(in srgb, var(--canvas-glow-core) 6%, transparent) 80%,
      transparent 100%
    ),
    /* 2. 左肩深色相漫射：贴顶外缘轻拂左侧图标轨与半透明侧栏上半区 */
    radial-gradient(
      ellipse 54% 68% at 6% -6%,
      var(--canvas-glow-shoulder) 0%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 70%, transparent) 20%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 38%, transparent) 42%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 15%, transparent) 66%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 4%, transparent) 84%,
      transparent 100%
    ),
    /* 3. 右肩深色相漫射：与左肩严格镜像对称 */
    radial-gradient(
      ellipse 54% 68% at 94% -6%,
      var(--canvas-glow-shoulder) 0%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 70%, transparent) 20%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 38%, transparent) 42%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 15%, transparent) 66%,
      color-mix(in srgb, var(--canvas-glow-shoulder) 4%, transparent) 84%,
      transparent 100%
    ),
    /* 4. 底部对位色温回弹：柔和承接底部图标与操作栏 */
    radial-gradient(
      ellipse 110% 56% at 50% 114%,
      var(--canvas-glow-bounce) 0%,
      color-mix(in srgb, var(--canvas-glow-bounce) 66%, transparent) 22%,
      color-mix(in srgb, var(--canvas-glow-bounce) 34%, transparent) 46%,
      color-mix(in srgb, var(--canvas-glow-bounce) 12%, transparent) 72%,
      transparent 100%
    );
  background-color: var(--canvas-bg);
  background-image: var(--canvas-ambient);
  /* 独立应用里页面铺满整屏（viewport-fit=cover）：
     · 顶部优先吃安卓壳注入的 --status-bar-inset（原生 WindowInsets 实测值，横竖屏
       都会重发），取不到时回退 env(safe-area-inset-top) —— WebView 的系统栏不含在
       safe-area 里，只靠 env 会让内容钻到状态栏底下；
     · 右 / 左 / 底仍走安全区；浏览器里这些值都是 0，桌面端布局不受影响。
       横屏全屏下的左右例外见下面「横屏全屏：挖孔不再单占一列」（2026-12-03） */
  padding: max(env(safe-area-inset-top, 0px), var(--status-bar-inset, 0px))
    env(safe-area-inset-right) 0 env(safe-area-inset-left);
}

/* 关闭微光时直接跳过壳层渐变绘制 */
html[data-ambient='off'] .app {
  background-image: none;
}

/* PWA / 触屏顶部衔接（2026-12-02）：安卓 PWA（display: standalone）的系统状态栏是一条
   不透明实色栏（取 <meta name="theme-color">，即 --canvas-bg），网页从状态栏正下方 y=0
   起绘；而 .app 的棚顶光在 y=0 处已把底色微幅提亮，与上方 --canvas-bg 撞出亮度台阶。
   这里只在最顶层前置一道**从 100% canvas 起步**的 4 段缓出暗羽化，复用 --canvas-ambient：
   第一行像素与状态栏像素级同色，再在 34px 内化开到棚顶光，硬缝彻底消失。
   命中条件：PWA 独立窗口（display-mode: standalone，安卓 / 桌面 / iPad 都算）或触屏
   设备（hover:none + pointer:coarse，覆盖手机浏览器与连了键盘 / 触控笔 / 鼠标的平板
   —— 后者常常不再匹配纯 hover:none）。普通桌面浏览器标签页两条都不命中，保持原棚顶光。 */
@media (display-mode: standalone), (hover: none) and (pointer: coarse) {
  html[data-ambient='on'] .app {
    background-image:
      /* 0px 处 100% 匹配 theme-color（--canvas-bg）：状态栏下沿没有亮度台阶 */
      linear-gradient(
        180deg,
        var(--canvas-bg) 0%,
        color-mix(in srgb, var(--canvas-bg) 72%, transparent) 10px,
        color-mix(in srgb, var(--canvas-bg) 28%, transparent) 22px,
        transparent 34px
      ),
      var(--canvas-ambient);
  }
}

/* 全屏 PWA（display: fullscreen，2026-12-02）：manifest 已改成 fullscreen，系统状态栏
   整条隐藏，不再存在「系统栏 vs 天光」的接缝 —— 把上面那条 34px 暗羽化撤掉，让棚顶光
   直接铺到屏幕最顶边、透到透明状态细带（FullscreenStatusBar）背后。
   **顶部 padding 归零**：安卓状态栏 / 挖孔都位于屏幕短边，竖屏时短边在顶部，Chrome
   即使隐藏了系统栏仍会把那条高度报进 env(safe-area-inset-top)（横屏时短边转到左右，
   top 回到 0）—— 继续避让就会在竖屏顶部空出一条。全屏本来就该画到屏幕边缘，细带的
   时间在左、电量在右，避开了居中的挖孔。 */
@media (display-mode: fullscreen) {
  .app {
    padding-top: 0;
    padding-left: 0;
    padding-right: 0;
  }

  html[data-ambient='on'] .app {
    background-image: var(--canvas-ambient);
  }
}

/* 系统「降低透明度」兜底：排在 standalone / fullscreen 之后，确保任何显示模式下都彻底停绘 */
@media (prefers-reduced-transparency: reduce) {
  html[data-ambient='on'] .app {
    background-image: none;
  }
}

/* PWA 独立模式同样不做横向挖孔避让，仅保留底部手势条安全区。 */
@media (display-mode: standalone) {
  .app {
    padding-left: 0;
    padding-right: 0;
  }
}

/* 安卓顶部避让只看原生注入的 `--status-bar-inset`（2026-12-02）：
   `env(safe-area-inset-top)` 在安卓上会把状态栏高度一起算进来，而全屏 PWA 首次启动时
   状态栏「先显后隐」、Chrome 不一定立刻重算，页面会一直按那条旧 inset 在顶部留一条
   暗带，直到旋转屏幕才恢复。PWA / 浏览器里 `--status-bar-inset` 恒为 0（:root 兜底），
   只有安卓原生壳会写值 —— 于是原生壳照旧避让，全屏 PWA 顶到屏幕最上沿。
   放在所有 `.app` 规则之后：`:where()` 不计特异性，靠源序压过上面两条 padding-top。 */
:where(html[data-platform='android']) .app {
  padding-top: var(--status-bar-inset, 0px);
}

/* 手机端全宽画布统一下放顶部安全区 / 挖孔避让变量：
   - `.app` 自身不垫实色 padding-top，让工作区顶到屏幕最上沿（y=0），避免在 PWA 全屏或刘海屏顶部留出一道死板暗带；
   - 由各手机端页头（代码三胶囊 / 大厅顶栏 / 更多设置顶栏）统一消费 `--mobile-safe-top`，配合背景毛玻璃模糊透出下方滚动内容。 */
:where(html[data-layout='mobile']) .app {
  --mobile-safe-top: max(env(safe-area-inset-top, 0px), var(--status-bar-inset, 0px));
  padding-top: 0;
}

:where(html[data-layout='mobile']) .app.has-fullscreen-status {
  --mobile-safe-top: max(30px, env(safe-area-inset-top, 0px), var(--status-bar-inset, 0px));
}

:where(html[data-layout='mobile']) .app > :deep(.fullscreen-status) {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 60;
}

/* 键盘弹起时贴着底边的是键盘，Home 指示条被盖住，底部安全区不用再让出来 */
.app:not(.is-typing) {
  --touch-bar-safe-bottom: env(safe-area-inset-bottom);
  padding-bottom: env(safe-area-inset-bottom);
}

/* 手机端固定贴底通栏：底部安全区改由通栏自身 padding-bottom 承接，避免双重留白 */
:where(html[data-layout='mobile']) .app:not(.is-typing) {
  padding-bottom: 0;
}

.app.is-typing {
  --touch-bar-safe-bottom: 0px;
}

/* 非 iOS 停靠键盘（安卓手机/平板的 OEM 输入法与全屏 PWA）常在 visualViewport 底沿额外
   压入约 6–10px（输入法顶边工具条/圆角与 WindowInsets.ime 偏差）；给贴底快捷栏补一段
   底部缓冲，避免按键下沿被键盘切掉。按「非 iOS」判别，一并覆盖平板桌面版 UA。
   2026-12-11：11px → 4px。键盘上沿本身已经贴着栏底（--vvh 实测，栏底与键盘 0 缝），
   这段缓冲是栏内按键下沿的保险量，原先按「最坏 10px」取满，实测在常见输入法下多出来
   的只是一条 15px 的纯底色空带（按键 30px 高，下沿离键盘 15px、上沿离栏顶只有 4px）。
   现在留 4px（栏底 4px 内边距之外）兜住 IME 顶边的圆角/工具条，合计 8px。要更贴键盘
   就把这里降到 0–2px（栏内 4px 内边距仍在），个别输入法若把按键下沿啃掉，回 6–8px。 */
:where(html:not([data-platform='ios'])) .app.is-typing {
  --touch-bar-bottom-cushion: 4px;
}

/* 触摸屏（默认开启，鼠标设备上 .app 不带这个类）：键盘弹起来之后，看得见的只剩
   「可视视口」那一截，而 100% 量的是布局视口（iOS 上它不跟着键盘缩），所以整块应用
   改挂到 visualViewport 实测出来的范围上（--vvh / --vv-top 由 useMobileKeyboard 写）。
   用 fixed + top 是为了连「可视区被顶上去」的那段偏移一起对上，
   否则底部会被键盘盖住。left/right 归零让宽度仍跟视口走，两栏是 flex 会自己重排。 */
.app.is-keyboard {
  position: fixed;
  top: var(--vv-top, 0px);
  left: 0;
  right: 0;
  height: var(--vvh, 100%);
}

/* 临时调试读数条（.focus-probe）已随安卓状态栏透明沉浸一起删除（2026-12-02）：
   它 fixed 在 top: 0，透明状态栏之后会直接压在时间 / Wi-Fi / 电量图标背后。 */

.app-body {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

/* 快捷栏在编辑区底边直通最下方时，由 .pane--editor.is-bar-flush-bottom 自行吃掉底边留白与安全区，
   不影响宽屏左右侧边栏维持原本的 --workspace-pad（8px）孤岛下边距。 */

/* 停靠键盘视口恢复后的极小悬浮唤起钮：锚在编辑区右下角，半透明去线框，不抢代码视野 */
.touch-accessory-recall {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 18;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-raised) 84%, transparent);
  color: var(--text-dim);
  box-shadow: var(--menu-shadow);
  cursor: pointer;
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  transition: background-color 0.08s var(--ease-fade), color 0.08s var(--ease-fade);
}

.touch-accessory-recall:active {
  background: var(--bg-hover);
  color: var(--text);
}

.workspace {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: flex;
  /* 窄屏的抽屉（侧栏展开时改为浮在编辑区之上，见下面「窄屏展开态」那一块）的定位基准。
     不写它，那个 `position: absolute` 会一路找到初始包含块（视口），抽屉就跑页头上面去了。
     这里只是成为包含块，不动主轴、不建层叠上下文（没有 z-index），宽屏排版一个像素都不变。 */
  position: relative;
  /* 布局对调只发生在这里 */
  flex-direction: row;
  /* 四周留白 + 两栏之间的呼吸缝都走全局几何 token（:root 的 --workspace-pad / --island-gap，
     2026-11-29「岛间缝隙审查」后收拢）：编辑器那张卡浮在地面上，侧栏是地面让出来的一块。
     现状 外 8 / 主缝 6 / 子缝 6（分隔条的净占宽由 .splitter 用 calc 算出，不再写死 4px）。
     沿革：2026-11-18（悬浮岛）留白 6 → 8；同日 05:39 缝曾 4 → 8，06:54 用户「8px 间隔有些宽了」
     又退回 4（本注释此前一直停在「4 → 8」，与实际不符，2026-11-29 一并订正）；
     地面也从 --bg-editor 换成 --bg-ground（更暗一档）—— 岛要浮起来，脚下的地必须先沉下去。 */
  --workspace-bottom-pad: var(--workspace-pad);
  padding: var(--workspace-pad) var(--workspace-pad) var(--workspace-bottom-pad) var(--workspace-pad);
  /* 底色与两层广角微光已上移到 .app（2026-12-02）：状态栏透明沉浸后，光要从屏幕
     最上沿铺起才盖得住图标背后那一截；这里保持透明，露出 .app 那一层，避免同一张
     渐变在两块盒子里各画一遍、在 .workspace 上沿重新接出一道边。 */
  background: transparent;
  /* 统一侧边栏（原评测面板所在的「测试栏」）最低宽度的三个参数。JS 的拖拽上限
     （measureLimits）读的就是这三个变量，同一个数字不在样式和脚本里各写一份。
     变量名保留 --tests-* 是历史沿革，现在约束的就是这个统一侧边栏。
     宽屏封顶 240px（原来 320px，为了让侧边栏能拖得更窄）；
     窄屏按内容宽的 50% 收缩 —— 侧边栏与编辑器各占一半，两边都还能用；
     地板 160px 是实测硬底：再窄卡片头部就开始横向溢出。
     240px 能成立的前提是卡片头部在窄容器下会让步：间距收紧，徽标图标与「结果待重测」
     按容器宽度逐级让位（每例的运行耗时始终保留，见 TestCaseCard.vue 的 @container 规则），
     所以头部不会是「谁都不肯缩、最后叠在一起」。

     三个值都是「100% 下的设计值」，刻意留在 px（见 vite.config.js 的 propList 排除名单）：
     JS 要 parseFloat 它们做拖拽数学，转成 rem 会读成 15 而不是 240。代价是 rem 自动缩放
     带不动它们，所以使用处（下面的 .pane--tests 与 App.vue 的 measureLimits）各乘一次
     --ui-scale / scale 来补偿。ratio 是比例、不乘。 */
  --tests-min-cap: 240px;
  --tests-min-ratio: 0.5;
  --tests-min-floor: 160px;
}

/* 换边始终用 row，靠 order 换序（不用 row-reverse：那会把两栏一起甩到另一边） */

/* 两块独立的圆角卡片容器：overflow:hidden 让内部方角（Monaco 画布、
   面板页头页脚）被圆角裁掉，卡片边界才干净。
   圆角读 :root 的 --island-radius（与活动图标栏、分屏窗格的内圆角同源），
   不同值会在折叠/展开之间露出两种圆角。
   ⚠️ 下面那条 1px 描边对两个使用方都是死属性：`.pane--editor` 与 `.pane--tests` 各自
   显式写了 `border: none`（2026-11-18「去线框化」方案二：--island-rim 归零，全站无框，
   岛与地的分界只靠色阶）。留着它只是兜底，别据此认为「面板有 1px 线」——
   量对比度、量缝宽时一律以实测为准（2026-11-29 审查踩过这个坑）。 */
/* 底部横跨评测岛（desktop-wide）：整座岛贴工作区底部、横跨侧栏与编辑区全宽。
   padding-bottom 由 --wide-tests-h（像素，App 脚本实时量）加一道 island-gap 组成，
   flex 行里的编辑器 / 侧栏 / 分隔条 / 活动栏全被收进上方内容区，自然停在评测岛上方。 */
.workspace.has-wide-tests-bottom {
  padding-bottom: calc(var(--workspace-pad) + var(--wide-tests-h, 0px) + var(--island-gap));
}

.wide-span-tests {
  position: absolute;
  left: var(--workspace-pad);
  right: var(--workspace-pad);
  bottom: var(--workspace-pad);
  height: var(--wide-tests-h, 0px);
  z-index: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-radius: var(--island-radius);
  background: var(--bg-panel);
  box-shadow: var(--island-ambient, none);
}

.wide-span-tests :deep(.tests-pane) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.wide-span-tests::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-rim);
}

.wide-tests-drop {
  position: absolute;
  left: var(--workspace-pad);
  right: var(--workspace-pad);
  bottom: var(--workspace-pad);
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  border-radius: var(--island-radius);
  background: var(--bg-drop-root);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent-text) 28%, transparent);
}

.wide-tests-drop.is-current {
  background: none;
  box-shadow: none;
}

.wide-tests-drop__label {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--text);
  white-space: nowrap;
}

.wide-tests-drop.is-current .wide-tests-drop__label {
  color: var(--text-dim);
}

.wide-tests-splitter {
  position: absolute;
  left: var(--workspace-pad);
  right: var(--workspace-pad);
  bottom: calc(
    var(--workspace-pad) + var(--wide-tests-h, 0px) + var(--island-gap) / 2 - var(--splitter-hit) / 2
  );
  height: var(--splitter-hit);
  cursor: row-resize;
}

.pane {
  min-width: 0;
  display: flex;
  overflow: hidden;
  border-radius: var(--island-radius);
  background: var(--bg-panel);
}

/* 子组件默认 flex: 0 1 auto 会收缩到内容宽度，必须拉伸才能撑满所属栏位 */
.pane > * {
  flex: 1 1 auto;
  min-width: 0;
}

/* 侧栏那层定宽壳（见上面的 pinSidebarWidth）。默认是流式的，与直接放 Sidebar 时没有区别；
   量到过真实宽度之后换成定宽（is-fixed），宽度由 JS 逐帧或冻结地写着 ——
   外面的 .pane 自带 overflow: hidden，多出来的部分会被裁掉，内部排版不动。
   拖分隔条时退回流式：那种场合内容就该逐帧跟着宽度重排，否则会落后一帧、看着发粘。 */
.pane__inner {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.pane__inner > * {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.pane__inner.is-fixed {
  flex: 0 0 auto;
}

.workspace.is-dragging .pane__inner.is-fixed {
  flex: 1 1 auto;
}

/* 两栏 flex-basis 之和恒为 100%（右栏 basis 由 App 内联写为 100 - editorShare）：
   basis 之外若还留出剩余空间，会被两栏的 flex-grow 平分，
   于是分隔条只以一半幅度跟手。 */
.pane--editor {
  flex: 1 1 60%;
  /* 通知 toast（NotificationCenter）的含块：absolute 锚在本栏右下角，
     侧边栏无论停靠左 / 右都不会被浮层盖到 */
  position: relative;
  view-transition-name: pane-editor;
  /* 编辑区 = **便当盒里装着坑的那座岛**（2026-11-18 05:54，口径见 base.css）：
     外壳透明、无外影 —— 岛面由内部的页签栏（--tabs-bar-bg = --bg-editor-pane）
     铺出来，坑由 EditorPane 的 --bg-editor-pane（#111113）铺出来
     （stage 的坑口内阴影 --pit-shadow 已于 06:12 随「页签栏与编辑区之间不要影」
     一并删掉）；岛沿走下面 `::after` 的
     `var(--island-rim)` 岛沿（「去线框化」方案二：十套归零，几何由主题变量接管）。
     历史上这栏加过三代「岛」的折腾（15% 黑沿 → 6% 白沿 → 五档阴影），全部回滚；
     便当盒里它的身份是「一座岛 + 岛内挖坑」，不向外交影。
     ⚠️ 别恢复**重**外 box-shadow：粗 engagement 的外影会让这座岛重新「浮起来」，
     与缝的分割语言打架。2026-11-18 深夜方案三放进来的是浅色系专属的微重力槽
     （--island-ambient，1px 下偏 / 2px blur / 5% 黑）—— 量级差三个数量级，
     只在岛底给一线空气分离感，不改变「贴地便当盒」的读法；深色系恒 none。
     ⚠️ `::after` 的环在 contrast 会画 #5a5a5a 实线（那套全黑，没线就没有边界）。 */
  border: none;
  background: transparent;
  /* 岛外影：方案三微重力槽（浅色系生效，深色 none）；分屏时由下面 is-split 显式归零 */
  box-shadow: var(--island-ambient, none);
}

/* 分屏：外圈依然什么都不画（透明、无影、无底色）—— 背板从编辑区里透出来，
   每片窗格自己是一个坑（坑面 / 子缝 / 缝缘浅槽影全在 EditorPaneGrid 的 is-split 那组里；
   子缝宽度读 :root 的 --pane-gap，现 6px）。
   2026-11-18 05:39 口径：缝底 = 地面 —— 05:48 地面提亮成背板后，缝里透出的正是背板，
   「两块背板之间的空隙」与实心背板模型天然自洽；
   外圈若再铺底色或影，缝就退回「一张大卡内部的装饰线」。 */
.pane--editor.is-split {
  background: transparent;
  box-shadow: none;
}

/* 快捷栏嵌在编辑区内侧成为独立圆角岛，用 --island-gap（6px）拉开与代码岛的统一岛缝：
   - 横屏竖排（is-has-vertical-bar）：贴靠近侧边栏一侧，避开屏幕物理边缘防误触区与侧滑返回热区；
   - 竖屏/平板横排（is-has-bottom-bar）：摆在编辑区正下方、窄屏折叠侧边栏上方，左右与代码岛严格齐平。 */
.pane--editor.is-has-vertical-bar,
.pane--editor.is-has-bottom-bar {
  min-height: 0;
  gap: var(--island-gap);
  box-shadow: none;
  overflow: visible;
}

.pane--editor.is-has-bottom-bar {
  flex-direction: column;
}

.pane--editor.is-bar-flush-bottom {
  margin-bottom: calc(-1 * (var(--workspace-pad) + var(--touch-bar-safe-bottom, 0px)));
}

.pane--editor.is-has-vertical-bar.is-bar-right {
  flex-direction: row-reverse;
}

.pane--editor.is-has-vertical-bar > :deep(.touch-accessory-bar.is-vertical),
.pane--editor.is-has-bottom-bar > :deep(.touch-accessory-bar) {
  flex: 0 0 auto;
}

.pane--editor.is-has-bottom-bar > :deep(.editor-grid) {
  min-height: 0;
}

.pane--editor.is-has-vertical-bar:not(.is-split) > :deep(.editor-grid),
.pane--editor.is-has-bottom-bar:not(.is-split) > :deep(.editor-grid) {
  border-radius: var(--island-radius);
  overflow: hidden;
  box-shadow: var(--island-ambient, none);
}

.pane--editor.is-has-vertical-bar:not(.is-split)::after,
.pane--editor.is-has-bottom-bar:not(.is-split)::after {
  display: none;
}

/* 编辑区的岛沿：画在**内侧**（贴 padding-box，圆角 10px 与本栏一致），与分屏窗格、侧栏
   同读一支 `var(--island-rim)`（2026-11-18 深夜「去线框化」**方案二：Zero-Border
   彻底归零**）：除 contrast（四层全黑、必须全环）外，十套全部 `none` —— 连顶部 1px
   高光都不要的绝对扁平无框（Arc / Linear 口径）。岛与地的分离完全交给「地面压深 +
   色阶硬切」，::after 仅作为 contrast 全环的挂载点留在原位。
   方案一（顶部 1px 迎光刃，深 0.05~0.07 / 浅 0.70~0.85）的完整参数在 git 历史 11ca677，
   想切回单向顶光把各主题块的 --island-rim 照抄回去即可。
   用伪元素而不是 inset box-shadow：后者画在子内容**下面**，页签栏 / Monaco 一铺就看不见了
   （分屏窗格踩过同一个坑）。
   ⚠️ 只在单窗格出现：分屏时最外圈窗格自己有一条，两层叠在一起会在最外沿画成 2px 亮线。 */
.pane--editor:not(.is-split)::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-rim);
}

/* 侧栏评测页的占位态已随「岛在编辑区 → 侧栏由文件独占」一并删除：
   评测页签此时根本不可用，不需要一句「已在编辑区打开」的说明。 */

.pane--tests {
  flex: 1 1 auto;
  /* 侧栏 = **一座普通的岛**（2026-11-18 05:54 深色便当盒，定稿）：铺 --bg-panel，
     沿（--island-rim）由下面 ::after 画在岛沿（现为主题变量接管的顶光刃）。
     2026-11-18 07:05 用户「浅色主题下，外面一圈样式不同」：原先侧栏用 `0 0 0 1px`
     把沿画在**盒外**（环叠在地面色上），编辑区却画在盒内（环叠在岛面色上）——
     同一支半透明沿压在两种底色上合成出两圈深浅不同的线：深色下都是极淡白沿看不出
     差别，浅色下地面 #e3e5e8 上的环 ≈#d5、岛面 #fcfcfd 上的环 ≈#ed，一眼两种。
     统一成编辑区同一条 `inset 0 0 0 1px`：环永远叠在自己的岛面上，各主题两侧的
     底色关系从此一致。历史口径链：10-23 贴地 → 05:19 亮墙 → 05:37 贴地 → 05:44
     路由变量 → 05:48 实心背板 → 05:54 便当盒 → 本版（口径见 base.css 顶部注释）。
     地面（--bg-ground 近黑 / 浅色 #e3e5e8）从缝里流过它和编辑区之间 —— 分割交给缝，
     不交给墙或影。侧栏与编辑区内芯是等高岛（等高岛模型，口径见 base.css 顶部注释）。
     内部 .sidebar / 折叠图标栏（ActivityBar）都留 transparent，只由这条盒子铺
     --bg-sidebar（宽屏开微光时 78% Alpha，其余实底），别在内层再铺一层。
     这条盒子同时是窄屏抽屉的定位基准（见下面窄屏展开态），动背景前先看那里。
     用伪元素而不是 inset box-shadow：后者画在子内容**下面**，Sidebar 一铺底色
     就盖没了（编辑区同款踩坑，见 `.pane--editor:not(.is-split)::after`）。 */
  position: relative;
  border: none;
  /* 侧栏底色走 --bg-sidebar：宽屏 + 微光开启时是纵向梯度透光（顶 74% / 中 84% / 底 78%），
     其余情况（关闭微光 / 窄屏覆盖抽屉 / oled / contrast / 浅色）回落实底。 */
  background: var(--bg-sidebar);
  /* 岛外影：方案三微重力槽（浅色系生效，深色 none），与编辑区同口径 */
  box-shadow: var(--island-ambient, none);
  /* 统一侧边栏的最低宽度随视口收缩（参数见 .workspace）：宽屏恒为 240px；
     窄屏不再是硬邦邦的 240px，否则 375px 的屏上编辑器会被压成一条缝。
     floor / cap 要乘 --ui-scale 才会跟全局缩放一起变大（它们留在 px、吃不到 rem，
     理由见 .workspace 上那段注释）；ratio 是比例，不乘。JS 侧的 measureLimits 同款处理，
     两边必须保持一致，否则分隔条会与浏览器强行撑开的那条线错位。 */
  min-width: clamp(
    calc(var(--tests-min-floor) * var(--ui-scale, 1)),
    calc(var(--tests-min-ratio) * 100%),
    calc(var(--tests-min-cap) * var(--ui-scale, 1))
  );
  view-transition-name: pane-tests;
}

/* 侧栏的岛沿：与编辑区（`.pane--editor:not(.is-split)::after`）和分屏窗格
   （EditorPaneGrid 的 `.editor-grid__cell::after`）同读一支 `var(--island-rim)`
   （2026-11-18 深夜「去线框化」方案二：除 contrast 全环外，十套彻底归零 none）。
   圆角读 --island-radius，与岛面同源（两处不同值会在 contrast 那套里露出双环错位）。
   z-index / pointer-events 同编辑区那版。 */
.pane--tests::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-rim);
}

/* 折叠态留在排版里、宽度收到 1px（不再 display: none）。
   View Transitions 靠「旧快照 vs 新快照」补间，display:none 的元素没有旧快照，
   展开会退化成凭空出现，所以折叠态必须有个（哪怕很小的）盒子。
   取 1px 而不是 0：零面积的盒子各家浏览器可能干脆不给快照；1px 又在视觉上不可见。
   三件事必须一起改，否则收不干净：
   - flex-grow 归 0：.pane--tests 是 flex: 1 1 auto，basis 归零后它仍会从剩余空间里
     分走一半，编辑器就涨不满；
   - min-width：上面那个 clamp()（宽屏 240px）会把宽度钉在那儿，收不下去；
   - border-width 归 0：border-box 的边框盒最小就是 2px，不收掉会留一条常驻竖线。
   2026-11-18 便当盒补两条（用户报「折叠之后旁边一条细线」）：05:54 改版给 .pane--tests
   新增了两个**会画墨迹**的属性，它们不归 border 管、上面三条收不掉 ——
     - background: var(--bg-panel)：1px 缝自己就铺着停靠平面色（现 #111113），压在画布
       （现 #070708）上是一条亮缝；
     - box-shadow / 岛沿环（07:05 起是上面 ::after 的 inset 环，之前是盒外
       `0 0 0 1px`）：1px 沿立在缝边上，缝的两侧各多 1px 墨迹。
   合计 ≈3px 墨迹立在图标栏旁边。改版前地面 / 面板色差小看不出来，地面压黑后显形。
   折叠态它必须什么都不画：透明底 + 摘掉 ::after，露出脚下的地面才等于不存在。
   （View Transitions 不受影响：展开的新快照自带完整底色与沿，折叠的旧快照本来就该
   收成「看不见」。） */
.pane--tests.is-collapsed {
  flex-grow: 0;
  min-width: 1px;
  border-width: 0;
  background: transparent;
  /* 方案三起 .pane--tests 带了 --island-ambient 外影：折叠态的 1px 卡必须显式归零，
     否则 1px 缝自己又投出一段微影，「折叠后旁边一条细线」会换个画法回来 */
  box-shadow: none;
}

.pane--tests.is-collapsed::after {
  content: none;
}

/* 收到底之后，侧栏里那层内容整块退出绘制。
   原因：折叠态那张卡只剩 1px，可里面的内容（定宽壳 / 文件树 / 用例卡片）照旧排版，
   而它们的内容盒左缘**就压在卡的左缘上** —— 于是凡是自带底色或外框的东西，都会从这
   1px 里透出一条竖线：最典型的是文件树里选中那一行的 `--bg-hover` 底色，以及它被键盘
   聚焦时 `:focus-visible` 那道 1px `--focus` 蓝圈（2026-10-10 用户报的「选中底色从侧边
   漏出来一点」）。整块子树的绘制都归这一层管，关掉它就一次关干净。
   收窄 / 展开的交叉淡化由 View Transitions 按快照做，不经过这一层：旧快照拍的是折叠前的
   样子，新快照拍的是折叠后的样子，中途没人看得见这层内容。

   两条属性是有分工的，别删掉任何一条：
   - visibility 让整块退出 Tab 序与无障碍树（折叠着还能 Tab 进那些看不见的行与输入框，
     本来就是个说不通的状态）；**但它是继承的、后代写 `visible` 就能顶掉** ——
     `TestCaseCard` 的 `.card__fold > .card__body` 正是这么写的（它自己那套卡片折叠动画要用），
     所以只留它并不保险。
   - opacity 负责「一定不画」：它不继承、后代也顶不掉（整棵子树并进同一个合成组再按 0
     输出），将来谁往这层里加一个「自带满铺底色」的容器，也不会再从这 1px 里漏出来。
     它同样不进布局，getClientRects / offsetParent / ResizeObserver 的判据全部照旧
     （回归脚本与 syncSidebarPin 都读这些）。
   两条都不是 display：折叠态那张卡必须留在排版里（见上一条），摘掉内层也一样会
   打歪 syncSidebarPin 与 View Transitions 的快照。 */
.pane--tests.is-collapsed .pane__inner {
  visibility: hidden;
  opacity: 0;
}

/* ------------------------------------------------- 窄屏展开态：侧栏是抽屉，不占编辑区（2026-10-30）

   窄屏两栏并排分的是同一条只有几百像素的宽度：侧栏按 `min-width` 那组 clamp（160 / 50% / 240）
   直接拿走近一半，编辑器只剩一百多像素（390 宽实测 175px）—— 一行代码都读不全，等于
   「一开侧栏就写不了代码」（用户 2026-10-30 原话：编辑区过窄的时候，是不可用的）。
   所以窄屏的展开态改成**抽屉**：侧栏脱离主轴、绝对定位浮在编辑区之上，编辑器照旧吃满整行；
   收起后是「编辑器 + 一条通栏图标栏」（见下面折叠态那块）—— 两种形态都不挤。

   四条缺一不可：
   - `position: absolute` + `inset-block: 8px`：脱离主轴（编辑器是 `flex: 1 1 60%`，grow 还在，
     行里只剩它一个就自然铺满）；上下缘与 8px 内边距同值，与编辑器卡片对齐；
   - 宽度 `min(86%, 420px)`：手机上基本铺满（留出编辑器的一条边，暗示后面还有东西），
     平板竖屏封顶 420px —— 768 宽的机器上不至于盖掉大半个屏；
   - 贴它停靠的那一侧：默认 `left`，`.is-right` 时镜像到右边（与宽屏 order 同一套判据）；
   - `z-index: 30`：压得住编辑器那一栏，又低于 toast（115）/ 菜单（120 / 125）/ 确认框（130）——
     抽屉开着时「运行完成」那条通知照样看得见。

   底面仍是地面色（2026-10-23 用户口径「侧栏折叠 / 展开都跟页面底色一样」，2026-11-18 起
   那支变量是 --bg-ground），于是边界交给「1px 淡环 + 一层投影」，与 CF 页那个小面板
   同一套写法（`.cf-handle__panel`）。
   刻意不画真 `border`：`pinSidebarWidth` 靠 `borderLeftWidth / borderRightWidth` 反算内容宽，
   多一条真边框就多扣 2px，钉出来的内层会比外层窄两像素。

   ⚠️ 折叠态不在这条规则里（选择器排除了 `.is-collapsed`）：那边侧栏已经收成 1px 留在排版里，
   等 View Transitions 拍快照（见上面 `.pane--tests.is-collapsed` 那段），改不得。
   ⚠️ 判据照旧只有 `html.is-narrow` 这一份（`shellSettings.js` 的 `isNarrowLayout()`），
   `:where()` 只是为了不贡献特异性 —— 与上面两块同一个写法。 */
/* 电脑窄屏与手机端（LAYOUT_SPEC §3.2 / §4.2）：旧覆盖抽屉已统一由 NarrowFileWorkbench 承载，
   此处彻底隐藏 .pane--tests，让 Sidebar 仅专注服务 desktop-wide。 */
:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .workspace .pane--tests {
  display: none;
}

:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .workspace .splitter {
  display: none;
}

/* ------------------------------------------------- 窄屏图标栏：横过来常驻贴边（2026-10-13，2026-12-10 改常驻）

   ⚠️ 2026-12-12 收口：图标栏在窄屏**只在抽屉收起时出现**（v-show 回到 `!panelVisible`）——
   抽屉与 `···` 浮层打开时整条收起，避免悬浮胶囊压在抽屉 / 浮层 / 遮罩上；
   评测岛是非模态的，胶囊照常浮在画布上。下面这一整块的选择器仍是 `.workspace`
   （窄屏形态与折叠方向无关），只是展开态不画而已。

   窄屏展开态的左簇已经沉到侧栏底部（同一个 `is-narrow` 判据，见 Sidebar.vue），折叠态却还留着一竖条
   44px 的图标栏贴在屏幕左边 —— 两个形态对不上；而且折叠之后唯一剩下的入口是那条「边界线」，
   它在触屏上根本指望不上（线平时 opacity: 0、触屏又没有 hover；那阵子热区正中还有一列
   2px 的三点抓手，而 2px 远小于指尖 —— 三点后来在 2026-10-22 也撤掉了），
   热区左半又正好压在图标栏中部那片没有按钮的空白上（点下去什么都不会发生）——
   手指基本指不准，用户反馈的「触屏点边界线展不开」就是这个。
   所以折叠态也统一成横排：**图标栏横过来、通栏贴在工作区的一条边上**，展开 / 选面板由它的
   两枚面板按钮承担（指尖大小、看得见）。

   贴哪条边：**2026-12-11 起固定贴底**（原先那项「折叠方向（上 / 下）」的设置已整体删除，
   一个只在窄屏可见、只有两种形态的开关不值得占一行，用户要求）。模板上固定落
   `.is-fold-bottom`，下面那**两条 flex-direction** 就是它的全部实现。

   竖排怎么排出来的：**不碰 JS 写在内联 style 上的 order**（那边是布局换边的唯一出处），
   改用 flex-direction 把主轴翻过来 —— 图标栏在两个停靠侧上 order 的位置不同，正好各用一条：
     · 侧栏在左 → order 是「图标栏 0 / 侧栏 1 / 分隔条 2 / 编辑器 3」，
       反排 column-reverse（**最小**的 order 落到最下）；
     · 侧栏在右 → order 是「编辑器 1 / 分隔条 2 / 侧栏 3 / 图标栏 4」，
       正排 column 正好落在最下。
   于是两条规则都不需要 !important 去压内联 order（两个停靠侧各一条，互不重叠）。

   ⚠️ 分隔条在这一形态下整条不参与排版：竖排里它那点 flex-basis（--splitter-hit）会变成一条
   同样高的横带，而它想表达的那条竖缝已经不存在了。折叠态本来也无从拖宽（侧栏已经收没），要改宽先展开。
   ⚠️ 侧栏那一栏（.pane--tests）仍留在排版里、高度收成 0 —— View Transitions 要靠它的旧快照
   补间，摘掉 display 会让展开退化成「凭空出现」（同上面折叠态那段的理由）。
   ⚠️ 判据是一个**类**（`shellSettings.js` 的 `isNarrowLayout()` 给 <html> 挂 `is-narrow`，
   2026-10-13 从 @media 挪进 JS：键盘会把布局视口削矮、`orientation: portrait` 随之翻面）。
   上面那块与下面这一整块都用 `:where(html.is-narrow)` 包着它 —— `:where()` 不贡献特异性，
   所以下面注释里那些 (0,x,0) 算式、「压得住 ActivityBar.vue 里那条 (0,2,0)」逐条照旧。 */
/* 手机端全宽画布基座（Edge-to-Edge）：
   外层纵向 Flex 容器，去掉外留白、圆角浮岛与岛间间隙，以 1px 发丝线（--border-hairline）分隔。
   严格限定在 :where(html[data-layout='mobile']) 下，不影响 desktop-wide / desktop-narrow。 */
:where(html[data-layout='mobile']) .workspace,
:where(html[data-layout='mobile']) .workspace.is-fold-bottom.is-left,
:where(html[data-layout='mobile']) .workspace.is-fold-bottom.is-right {
  --workspace-pad: 0px;
  --workspace-bottom-pad: 0px;
  --island-gap: 0px;
  flex-direction: column;
  padding: 0;
  gap: 0;
}

/* 手机端文件 / 评测主视图：主舞台保留与代码视图一致的 --workspace-pad 外留白，
   视图自身按岛包装（见下方 .mobile-files-stage / .mobile-tests-fullscreen），
   底栏仍通过负外边距铺满全宽。 */

/* 电脑窄屏：纵向堆叠（代码编辑区在上，独立底部评测面板在下，再下方为 28px NarrowStatusBar） */
:where(html[data-layout='desktop-narrow']) .workspace,
:where(html[data-layout='desktop-narrow']) .workspace.is-fold-bottom.is-left,
:where(html[data-layout='desktop-narrow']) .workspace.is-fold-bottom.is-right {
  flex-direction: column;
  gap: var(--island-gap);
  /* 底部状态条改为透明极简页脚后，工作区底留白收到一道 island-gap；
     叠加页脚自身 2px 上内边距后，最下方岛屿与页脚控件的净呼吸仍为 8px（与四周 --workspace-pad 同值）。 */
  --workspace-bottom-pad: var(--island-gap);
}

:where(html[data-layout='desktop-narrow']) .workspace .pane--editor {
  order: 1 !important;
  flex: 1 1 0 !important;
  min-height: 0;
}

.narrow-tests-dock {
  order: 2;
  flex: 0 0 auto;
  width: 100%;
  max-height: 75%;
  min-height: 140px;
}

/* 窄屏评测岛与上方编辑区的岛缝手柄：绝对定位在 flex gap 的中线（不占排版、不额外多一道缝）。
   位置 = 工作区底部留白 + 评测岛高度 + 半道 island-gap；热区厚度走 --splitter-hit，
   视觉层的轨道与中心把柄由 base.css 的 .ide-splitter 统一提供。 */
.narrow-tests-splitter {
  position: absolute;
  left: var(--workspace-pad);
  right: var(--workspace-pad);
  bottom: calc(
    var(--workspace-bottom-pad, var(--island-gap)) + var(--narrow-tests-h, 0px) + var(--island-gap) / 2 - var(--splitter-hit) / 2
  );
  height: var(--splitter-hit);
  cursor: row-resize;
}

.narrow-tests-dock.is-maximized {
  position: absolute;
  inset: var(--workspace-pad);
  z-index: 20;
  width: auto;
  height: auto !important;
  max-height: none;
}

.mobile-files-stage {
  order: 1;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  height: auto;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-animating {
  overflow: hidden;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-animating .mobile-files-stage,
:where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-enter-active,
:where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-leave-active {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
  pointer-events: none;
  will-change: transform, opacity;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging .mobile-files-stage,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling .mobile-files-stage {
  transform: translate3d(0, calc(var(--mobile-stage-reveal, 0) * 16px), 0)
    scale(calc(1 - var(--mobile-stage-reveal, 0) * 0.015));
  opacity: calc(1 - var(--mobile-stage-reveal, 0) * 0.28);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-hub__fab),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-hub__fab) {
  transform: translate3d(0, calc(var(--mobile-stage-reveal, 0) * 8px), 0)
    scale(calc(1 - var(--mobile-stage-reveal, 0) * 0.02));
  filter: brightness(calc(1 - var(--mobile-stage-reveal, 0) * 0.16));
  will-change: transform, filter;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging .pane--editor,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-judge-sheet),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling .pane--editor,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-judge-sheet) {
  position: relative;
  z-index: 38;
  pointer-events: none;
  will-change: transform;
  transform: translate3d(calc((1 - var(--mobile-stage-reveal, 1)) * 100%), 0, 0);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging .pane--editor,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling .pane--editor {
  background: var(--bg-editor-pane);
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.22);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-judge-sheet__peek),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-judge-sheet__peek) {
  transform: translate3d(0, calc((1 - var(--mobile-stage-reveal, 1)) * 56px), 0);
  opacity: var(--mobile-stage-reveal, 1);
  will-change: transform, opacity;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-judge-sheet__feather),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-judge-sheet__feather) {
  opacity: var(--mobile-stage-reveal, 1);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging .mobile-files-stage,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-hub__fab),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging .pane--editor,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-judge-sheet),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-judge-sheet__peek),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-dragging :deep(.mobile-judge-sheet__feather) {
  transition: none;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling .mobile-files-stage {
  transition:
    transform 240ms var(--ease-motion),
    opacity 240ms var(--ease-fade);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-hub__fab) {
  transition:
    transform 240ms var(--ease-motion),
    filter 240ms var(--ease-fade);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-judge-sheet),
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-judge-sheet__peek) {
  transition:
    transform 240ms var(--ease-motion),
    opacity 240ms var(--ease-fade);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling :deep(.mobile-judge-sheet__feather) {
  transition: opacity 240ms var(--ease-fade);
}

:where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-enter-active {
  animation: mobile-hub-rise-in 280ms var(--ease-motion) both;
}

:where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-enter-active :deep(.mobile-hub__fab) {
  animation: mobile-hub-fab-rise-in 280ms var(--ease-motion) both;
  will-change: transform, filter;
}

:where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-leave-active {
  animation: mobile-hub-recess-out 280ms var(--ease-motion) both;
}

:where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-leave-active :deep(.mobile-hub__fab) {
  animation: mobile-hub-fab-recess-out 280ms var(--ease-motion) both;
  will-change: transform, filter;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-settling .pane--editor {
  transition: transform 240ms var(--ease-motion);
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor .pane--editor,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor :deep(.mobile-judge-sheet) {
  position: relative;
  z-index: 38;
  will-change: transform;
  animation: mobile-editor-cover-in 280ms var(--ease-motion) both;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor :deep(.mobile-judge-sheet__peek) {
  animation: mobile-judge-peek-rise-in 280ms var(--ease-motion) 40ms both;
  will-change: transform, opacity;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor :deep(.mobile-judge-sheet__feather) {
  animation: mobile-judge-feather-in 240ms var(--ease-fade) 40ms both;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub .pane--editor,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub :deep(.mobile-judge-sheet) {
  position: relative;
  z-index: 38;
  pointer-events: none;
  will-change: transform;
  animation: mobile-editor-cover-out 260ms var(--ease-motion) both;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub :deep(.mobile-judge-sheet__peek) {
  animation: mobile-judge-peek-retract-out 220ms var(--ease-motion) both;
  will-change: transform, opacity;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub :deep(.mobile-judge-sheet__feather) {
  animation: mobile-judge-feather-out 200ms var(--ease-fade) both;
}

:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor .pane--editor,
:where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub .pane--editor {
  background: var(--bg-editor-pane);
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.22);
}

@keyframes mobile-hub-recess-out {
  from {
    transform: translate3d(0, 0, 0) scale(1);
    opacity: 1;
  }
  to {
    transform: translate3d(0, 16px, 0) scale(0.985);
    opacity: 0.72;
  }
}

@keyframes mobile-hub-rise-in {
  from {
    transform: translate3d(0, 16px, 0) scale(0.985);
    opacity: 0.72;
  }
  to {
    transform: translate3d(0, 0, 0) scale(1);
    opacity: 1;
  }
}

@keyframes mobile-hub-fab-recess-out {
  from {
    transform: translate3d(0, 0, 0) scale(1);
    filter: brightness(1);
  }
  to {
    transform: translate3d(0, 8px, 0) scale(0.98);
    filter: brightness(0.84);
  }
}

@keyframes mobile-hub-fab-rise-in {
  from {
    transform: translate3d(0, 8px, 0) scale(0.98);
    filter: brightness(0.84);
  }
  to {
    transform: translate3d(0, 0, 0) scale(1);
    filter: brightness(1);
  }
}

@keyframes mobile-editor-cover-in {
  from {
    transform: translate3d(100%, 0, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

@keyframes mobile-editor-cover-out {
  from {
    transform: translate3d(0, 0, 0);
  }
  to {
    transform: translate3d(100%, 0, 0);
  }
}

@keyframes mobile-judge-peek-rise-in {
  from {
    transform: translate3d(0, calc(100% + 20px), 0);
    opacity: 0;
  }
  to {
    transform: translate3d(0, 0, 0);
    opacity: 1;
  }
}

@keyframes mobile-judge-peek-retract-out {
  from {
    transform: translate3d(0, 0, 0);
    opacity: 1;
  }
  to {
    transform: translate3d(0, calc(100% + 20px), 0);
    opacity: 0;
  }
}

@keyframes mobile-judge-feather-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes mobile-judge-feather-out {
  from {
    opacity: 1;
  }
  to {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mobile-hub-stage-enter-active,
  .mobile-hub-stage-leave-active,
  :where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-enter-active :deep(.mobile-hub__fab),
  :where(html[data-layout='mobile']) .workspace .mobile-files-stage.mobile-hub-stage-leave-active :deep(.mobile-hub__fab),
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor .pane--editor,
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor :deep(.mobile-judge-sheet),
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor :deep(.mobile-judge-sheet__peek),
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-editor :deep(.mobile-judge-sheet__feather),
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub .pane--editor,
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub :deep(.mobile-judge-sheet),
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub :deep(.mobile-judge-sheet__peek),
  :where(html[data-layout='mobile']) .workspace.is-mobile-stage-to-hub :deep(.mobile-judge-sheet__feather) {
    animation: none;
  }
}

:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .workspace .splitter {
  display: none;
}

/* 手机端主内容舞台：全宽铺满、去浮岛、以 1px 发丝线分隔 */
:where(html[data-layout='mobile']) .workspace .pane--editor {
  order: 1 !important;
  flex: 1 1 0 !important;
  min-height: 0;
  width: 100%;
  gap: 0;
  border: none;
  border-radius: 0;
  box-shadow: none;
}

:where(html[data-layout='mobile']) .workspace .pane--editor.is-bar-flush-bottom {
  margin-bottom: 0;
}

:where(html[data-layout='mobile']) .workspace .pane--editor::after {
  display: none;
}

:where(html[data-layout='mobile']) .workspace .pane--editor > .pane__inner,
:where(html[data-layout='mobile']) .workspace .pane--editor > :deep(.editor-grid),
:where(html[data-layout='mobile']) .workspace .pane--editor.is-has-vertical-bar:not(.is-split) > :deep(.editor-grid),
:where(html[data-layout='mobile']) .workspace .pane--editor.is-has-bottom-bar:not(.is-split) > :deep(.editor-grid) {
  border-radius: 0;
  box-shadow: none;
}

:where(html[data-layout='mobile']) .workspace .pane--editor > :deep(.touch-accessory-bar) {
  border: none;
  border-top: 1px solid var(--border-hairline);
  border-radius: 0;
  box-shadow: none;
}

:where(html[data-layout='mobile']) .workspace .pane--editor > :deep(.touch-accessory-bar.is-flush-bottom) {
  border-radius: 0;
}

:where(html[data-layout='mobile']) .workspace .pane--editor > :deep(.touch-accessory-bar)::after {
  display: none;
}

:where(html[data-layout='mobile']) .workspace .pane--editor > :deep(.touch-accessory-bar.is-vertical) {
  border-top: none;
  border-right: 1px solid var(--border-hairline);
  border-radius: 0;
}

:where(html[data-layout='mobile']) .workspace .pane--editor.is-bar-right > :deep(.touch-accessory-bar.is-vertical) {
  border-right: none;
  border-left: 1px solid var(--border-hairline);
}

:where(html[data-layout='mobile']) .workspace .mobile-files-stage,
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-card),
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-body) {
  gap: 0;
}

:where(html[data-layout='mobile']) .workspace .mobile-files-stage,
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.mobile-hub__install),
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-dir-island),
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-open-section),
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-preview) {
  border-radius: 0;
  box-shadow: none;
}

:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.mobile-hub__install)::after,
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-dir-island)::after,
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-open-section)::after,
:where(html[data-layout='mobile']) .workspace .mobile-files-stage :deep(.nfw-preview)::after {
  display: none;
}

/* 软键盘弹起：评测页脚（.panel__foot）收起，全部可视高度让给当前输入区。
   ⚠️ is-typing 是 useMobileKeyboard 实测的「键盘真的弹着」，与 .app.is-keyboard
   （那个只表示「这是台触摸设备」）不是一回事，别拿后者当判据。 */
:where(html[data-layout='mobile']) .app.is-typing :deep(.mobile-tests-fullscreen .panel__foot) {
  display: none;
}

.workspace.is-dragging {
  cursor: col-resize;
  user-select: none;
}

/* 分隔条（2026-11-29 方案三：收束轨道 + 中心把柄）。视觉与三种状态（悬停 80ms 后浮出、
   按下 / 拖动 / 聚焦点亮并拉长把柄）全在 base.css 的 `.ide-splitter` 里，这里只剩
   「热区盒放在哪、多宽」—— 它是 flex 项，占宽就是那条缝加上一点可抓余量。
   **缝宽不再写死**（2026-11-29「岛间缝隙审查」后）：热区 = --splitter-hit、缝 = --island-gap，
   负外边距由二者相减算出（热区 − 缝），于是「缝 4 → 6」只是改 token 的事。
   触屏的 --splitter-hit 由 base.css 那条媒体查询覆盖成 24px ⇒ flex 与负边距一起跟着变，
   净占宽仍是 --island-gap —— 放大只加可抓范围，两块卡片的位置一点没动，
   所以这里**不再需要**单独写一条触屏媒体查询（旧版那对 24 / −20 的硬编码已删）。
   ⚠️ 负外边距**只向编辑器一侧扩**，不左右对称（2026-10-13 改）：热区左缘必须正好落在
   侧栏右缘上，否则会压住资源树那条覆盖式滚动条（滑块右缘只在侧栏右缘里 1px），瞄准缝
   左侧想抓分隔条时反而抓到滚动条。代价：热区盒与缝**不同心** —— 盒左缘就是缝的起点，
   缝心在盒内「缝宽的一半」处，所以视觉层的锚点是 `--sp-seam-x`（不是 50%，见下面那两条）。
   ⚠️ 上面只描述「侧栏在左」。侧栏停到右边时同一个方向就变成往侧栏里长，必须整体镜像
   （margin 反向 + 缝心改从盒右缘量），见 `.workspace.is-right` 那两条。 */
.splitter {
  flex: 0 0 var(--splitter-hit);
  margin: 0 calc((var(--splitter-hit) - var(--island-gap)) * -1) 0 0;
  /* 不加这行，热区会被 flex 的自动最小尺寸（内容宽度）影响 */
  min-width: 0;
  position: relative;
  cursor: col-resize;
  /* 缝心相对热区盒左缘的位置 = 缝宽的一半（触屏 24px 盒同理：
     负外边距让盒左缘仍然压在缝的起点上，所以这一条不用分触屏再写一份）。 */
  --sp-seam-x: calc(var(--island-gap) / 2);
}

/* 轨道（4px）与把柄（2×28）都钉在缝心上；居中用的 translate 在 base.css 统一给 */
.splitter .ide-splitter__track,
.splitter .ide-splitter__grip {
  left: var(--sp-seam-x);
}

/* 触屏专用的纵向命中层（空元素）：鼠标下完全不存在，见下面 @media (pointer: coarse)。
   不能并进 .splitter 自己：根节点是满高的，纵向没法只让中间一半接指针。 */
.splitter__grab {
  display: none;
}

/* 侧栏停在**右边**时，热区整体镜像：多出来的宽度改从**编辑器**那一侧借，热区永远
   「一侧贴住侧栏、其余铺在编辑器上」（2026-10-13 加，用户报「侧栏在右、窄屏下热区有问题」）。
   不镜像的后果：那条「只往右扩」的负外边距本是冲着侧栏在左时那只覆盖式滚动条去的
   （左缘必须正好落在侧栏右缘上才不压它），侧栏一到右边，同一个方向就整段长进侧栏里 ——
   热区（10px，触屏 24px）里会有一多半压在侧栏左缘上，树行最左边那一段（含文件夹的
   展开箭头）点不动，而且在上面拖**滑不动树**；宽屏那 10px 里也会压进几像素，还会被当成
   「单击分隔条」直接把侧栏折了（宽屏的轻点入口）。
   镜像后在左 / 在右逐像素对称：净空隙同为 --island-gap，热区盒只是翻转了朝哪边长的方向 ——
   于是缝心也改成从盒**右缘**往左量（盒右缘正好是缝的终点，退「缝宽的一半」回缝心）。 */
.workspace.is-right .splitter {
  margin: 0 0 0 calc((var(--splitter-hit) - var(--island-gap)) * -1);
  --sp-seam-x: calc(100% - var(--island-gap) / 2);
}

/* 折叠态（宽屏）：两侧不再是两座岛面 —— 图标栏是一条透明竖条（融进地面），侧栏本身只留
   1px 透明占位。轨道若继续锚在缝心上，就会紧贴编辑岛（离岛 1px、离图标列约 6px），
   看上去像贴在编辑岛边上，而不是浮在空档中间（2026-12-06 用户口径：悬停浮现的轨道
   要在图标列与编辑岛之间居中）。
   这里把视觉锚点挪到「图标列内缘 ↔ 编辑岛边缘」的中点：
     · 图标列内缘距分隔条盒起点 = 活动栏内边距 4px（44px 栏 − 40px 方块）+ 折叠占位 1px = 5px；
     · 编辑岛在盒起点 + --island-gap 处；
     ⇒ 轨道中线应落在盒起点 + (--island-gap − 5px) / 2 处。
   轨道 4px 宽，会有一侧 1.5px 伸出原热区盒：热区朝图标栏一侧同步多探 1.5px，
   让可见轨道（含把柄）整段都能悬停；净占宽仍是 --island-gap，编辑岛位置一动不动。
   ⚠️ 5px 是「活动栏内边距 + 折叠占位」的和，改 .activity-bar 的 44/40 或折叠态的 1px
   要回来对一下这里。窄屏折叠态的 .splitter 是 display:none，不在这两条规则里。 */
.workspace.is-collapsed:not(.is-right) .splitter {
  /* 热区左缘向左探 1.5px：外层占宽仍是 6px（宽 10 + 左 −1.5 + 右 −2.5） */
  margin-left: -1.5px;
  margin-right: calc((var(--splitter-hit) - var(--island-gap) - 1.5px) * -1);
  --sp-seam-x: calc((var(--island-gap) - 5px) / 2 + 1.5px);
}

.workspace.is-collapsed.is-right .splitter {
  /* 右停靠镜像：盒右缘向右探 1.5px（宽 10 → 11.5，margin-right −1.5 补回净占宽） */
  flex-basis: calc(var(--splitter-hit) + 1.5px);
  margin-right: -1.5px;
  --sp-seam-x: calc(100% - (var(--island-gap) - 5px) / 2 - 1.5px);
}

/* 触屏：纵向热区只留中间一半（2026-11-02 用户要求）。
   问题出在高度上 —— 热区是满高的，最顶上那一段正好与页签栏同高，而触屏的 24px 热区又有
   十几像素铺在编辑区左缘上，于是手指想点最靠左的页签组时先撞上这条看不见的热区：宽屏那条
   「轻点分隔条 = 展开侧栏」当场被误触发，侧栏弹出来。
   所以粗指针下让根节点整块退出命中测试，改由 __grab 只承接中间 50%（上下各让出 1/4）：
   上下两段直接透给底下的页签栏 / 侧栏，轻点落在页签上就是点页签。
   ⚠️ 不能只在 beginDrag 里按 Y 提前 return：pointerdown 的 target 仍是分隔条，那一趟既不会
   开始拖、也不会落到页签上，等于白点一下。必须让指针真的穿过去。
   ⚠️ 宽度那套（热区 = --splitter-hit，触屏 24px；负边距 = 热区 − --island-gap）这一条不改：
   可见的缝、净空隙、左右可抓范围都维持原样（热区放大只由 base.css 覆盖 --splitter-hit 完成）。 */
@media (pointer: coarse) {
  .splitter {
    pointer-events: none;
  }

  .splitter__grab {
    display: block;
    position: absolute;
    left: 0;
    right: 0;
    /* 上下各 1/4 不可拖，中间一半可拖 */
    top: 25%;
    bottom: 25%;
    /* 移回命中测试；touch-action 沿祖先那条 none 生效，纵向滑动仍归拖拽 */
    pointer-events: auto;
  }
}

/* 折叠态的分隔条不再像以前那样贴窗口边缘加宽到 24px 才抓得住：现在两侧是编辑器卡片和
   折叠图标栏、不是边缘。取代它的是上面那两条折叠态规则 —— 只有视觉锚点挪位 + 朝图标栏
   一侧多探 1.5px 热区；净空隙仍恒为 --island-gap（触屏 24px 热区由 base 的媒体查询覆盖，
   负外边距跟着 calc 走），折叠前后两块卡片的间距保持一致。 */

/* 显影（悬停 80ms 防抖、按下 / 拖动 / 聚焦点亮并拉长把柄）不再写在这里：2026-11-29
   起两条分隔条共用 base.css 的 `.ide-splitter` 那一套，本条只保留「缝心锚点」两条。
   三态判据仍各自成立 —— 悬停走 `.splitter:hover`（在 base 里带 is-hoverable 门），
   拖动走本元素的 `.is-active`（模板上由 `dragging` 绑），键盘走 `:focus-visible`（tabindex=0 那一条）。
   ⚠️ 拖动那条**只能挂在被拖的元素上**：写成 `.workspace.is-dragging .ide-splitter…` 会连
   编辑器里的分屏缝一起点亮（2026-11-29 用户报的 bug，见 base.css 那段说明）。 */

/* 折叠态的分隔条上曾有一列三点抓手（2026-10-11 加，2026-10-22 用户要求去掉）。
   那时它是折叠后「往这边拖能拉出来」的常驻视觉提示；去掉的理由是它太吵 ——
   折叠态本来就只剩一条图标栏，中缝上再挂三个小点，像多出一串挂件。
   去掉之后把侧栏拉回来仍有几条路，都不依赖它：拖这条热区（悬停 / 聚焦 / 拖拽时
   轨道与把柄才显影）、宽屏轻点分隔条走 togglePanel、窄屏点图标栏上那两枚面板按钮。
   ⚠️ 因此别顺手把 .splitter 的热区收窄：点没了之后，那 10px（触屏 24px）就是
   折叠态唯一的抓取面。颜色变量 --splitter-dot 随三点一起从 base.css 删掉了。 */

/* ---------------------------------------------------------------- 提交确认
   外壳 / 标题 / 按钮都在 AppDialog（含 base.css 的 .app-dialog__btn），这里只剩正文。 */
.submit-confirm-desc {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>

<style>
/* View Transitions 需要全局选择器：两栏各自成为独立的过渡组。 */
.pane--editor {
  view-transition-name: pane-editor;
}

.pane--tests {
  view-transition-name: pane-tests;
}

::view-transition-group(pane-editor),
::view-transition-group(pane-tests) {
  animation-duration: 280ms;
  animation-timing-function: cubic-bezier(0.22, 0.61, 0.36, 1);
}

/* 评测拖动期间（EditorPaneGrid / testsPaneDrag 给 body 挂的类）：指针无论移到哪儿都保持
   抓取光标，并禁掉文本选择 —— 从侧栏「评测」段或岛页头起手时都不会拖出一片蓝色选区。
   放在全局块里 —— body 不是任何组件模板的一部分。 */
body.is-tests-pane-dragging,
body.is-tests-pane-dragging * {
  cursor: grabbing !important;
  user-select: none !important;
}

/* 「拎起」反馈（2026-11-20 方案四）：跨过阈值、真正开始拖时整座评测岛降到 0.45，
   松手 / Esc 后恢复。放在全局块里 —— `:global(body…) .tests-pane` 在 scoped CSS 中
   会被编译成只剩 body 选择器，后代那个类会丢（实测）。 */
body.is-tests-pane-dragging .tests-pane {
  opacity: 0.45;
  transition: opacity 0.12s ease;
}

/* 评测岛拖到侧栏上方：展开的整座侧栏、折叠态的活动栏都整片亮起来。
   「能放回去」这件事必须落在指针所在的那一块上 —— 编辑区里那枚
   「松开以停靠回侧边栏」的胶囊在指针移到侧栏时已经离得很远。
   2026-11-19 晚按用户要求去掉外圈描边：用一层大面积半透明填色盖满整块
   （::before 盖在内容之上），与编辑区落点带同一种 --bg-drop-root。
   两份 DOM 分别对应两种形态：展开看 .pane--tests，折叠看 .activity-bar。
   ⚠️ 折叠态的 .pane--tests 只剩 1px 宽（见下面 is-collapsed），它的 ::before
   带 10px 圆角后会在这个 1px 盒子里被夹成一条独立竖线，正好贴着活动栏的圆角
   露出来 —— 所以折叠态必须把 pane 这一份排除掉，只亮活动栏。 */
body.is-tests-drop-sidebar .pane--tests:not(.is-collapsed)::before,
body.is-tests-drop-sidebar .activity-bar::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 12;
  border-radius: inherit;
  background: var(--bg-drop-root);
  pointer-events: none;
}

/* 活动栏平时没有定位上下文，伪元素要落满它得先补一个 */
body.is-tests-drop-sidebar .activity-bar {
  position: relative;
}

/* 折叠态竖向活动栏：栏宽 44、方块宽 40。左停靠时方块贴左（左 0、右侧剩 4），
   高亮往左探 4px 成 48px 宽，方块正好在高亮里居中；右停靠镜像到右边。
   栏本身 overflow: hidden 会裁掉探出的那 4px，拖动期间放开。
   窄屏横排（is-narrow）不适用，保持原样贴边。 */
:where(html[data-layout='desktop-wide']) body.is-tests-drop-sidebar .activity-bar {
  overflow: visible;
}

:where(html[data-layout='desktop-wide']) body.is-tests-drop-sidebar .activity-bar::before {
  left: -4px;
}

:where(html[data-layout='desktop-wide']) body.is-tests-drop-sidebar .activity-bar[data-side='right']::before {
  left: 0;
  right: -4px;
}
</style>
