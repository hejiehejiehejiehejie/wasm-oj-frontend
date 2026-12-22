<script setup>
/**
 * EditorPane —— 编辑器面板（多标签、单编辑器组）。
 *
 * 重构要点：
 * - Monaco 实例只建一次，切文件只 editor.setModel()，绝不重建（HANDOFF 硬约束）；
 * - model 全部来自 ModelManager（按 fileId 单例，多分屏时可共享）；
 * - ViewState 按 fileId 在本面板内保存/恢复；
 * - ⌘S 保存当前文件；运行键不在这里注册 —— 全局快捷键挂在 window 捕获阶段，
 *   抢在 Monaco 之前就把按键拦走了（见 composables/useShortcutManager.js）。
 *   题解那 14 条格式键位是例外：它们只该在 .md 里生效，所以反过来注册在这里，
 *   靠 `editorLangId == markdown` 划作用域（见 registerMarkdownActions）；
 * - 「设置」「Codeforces 抽题」是与代码文件平级的合成页签：它们显示时只是把 Monaco 藏起来
 *   （v-show，实例和 model 都留着），视图铺在同一层、同一时刻只亮一个。
 */
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { t } from '../i18n/index.js'
import { monaco } from '../monaco-setup.js'
import { formatCombo, useShortcutManager } from '../composables/useShortcutManager.js'
import { isKeyboardShown, isTouchPointer, onViewportChange } from '../composables/useMobileKeyboard.js'
import { pageDropTarget } from '../composables/usePageDrop.js'
import { layoutMode } from '../services/shellSettings.js'
import { useEditorMenu } from '../composables/useEditorMenu.js'
import { useSelectionHandles } from '../composables/useSelectionHandles.js'
import { langMeta, langMetaByMonaco } from '../services/templates.js'
import { languageForPath } from '../services/monaco/language.js'
import {
  editorModelOptions,
  editorOptions,
  gutterIsCompact,
  themeScheme,
} from '../services/editorOptions.js'
import { modelManager } from '../services/monaco/modelManager.js'
import {
  releaseSyntaxDiagnostics,
  retainSyntaxDiagnostics,
  scheduleSyntaxCheck,
} from '../services/monaco/syntaxDiagnostics.js'
import { installMonacoInputCompat } from '../services/monaco/textareaCompat/index.js'
import { updateActiveSmartKeys } from '../services/smartKeys.js'
import {
  activeViewIdIn,
  anyViewOpen,
  viewActiveIn,
} from '../services/editorViews.js'
import {
  MD_VIEW_MODES,
  MD_VIEW_SHORTCUT,
  cycleMdView,
  exitFullscreen,
  mdActiveIn,
  mdFileActiveIn,
  mdFullscreen,
  mdViewModeIn,
  mdViewPreviewIn,
  mdViewSplitIn,
  setMdView,
  toggleMdFullscreen,
} from '../services/mdView.js'
import {
  closeEmptyPane,
  editorLeaves,
  editorPanes,
  leafById,
} from '../services/editorPanes.js'
import { getViewState, saveViewState } from '../services/editorViewStates.js'
import {
  activeLanguage,
  getNodeById,
  judgeLanguageOfPath,
  openFile,
  pinTab,
  saveActive,
  workspace,
} from '../services/vfs/workspaceStore.js'
import AppDialog from './AppDialog.vue'
import AppIcon from './AppIcon.vue'
import LoadingSpinner from './LoadingSpinner.vue'
import ContextMenu from './ContextMenu.vue'
import EditorSemanticStatus from './EditorSemanticStatus.vue'
import EditorTabs from './EditorTabs.vue'
import MobileTabBar from './MobileTabBar.vue'
// 三大重型非首屏合成视图按需拆包：首屏不下载、不解析；首次打开后由 v-show 常驻保状态
const CfCodeforcesPanel = defineAsyncComponent(() => import('./CfCodeforcesPanel.vue'))
const EditorSettingsPanel = defineAsyncComponent(() => import('./EditorSettingsPanel.vue'))
const MarkdownPreview = defineAsyncComponent(() => import('./MarkdownPreview.vue'))
import { MD_SHORTCUTS, MD_TOOL_GROUPS, formatMarkdown, markdownStats } from '../services/mdFormat.js'
import { watchBackLayer } from '../services/backStack.js'

const props = defineProps({
  settings: { type: Object, required: true },
  panelPosition: { type: String, required: true },
  timeLimit: { type: Number, required: true },
  // 全局内存上限（字节）：设置视图「评测」分组用，透传（见 services/runner.js 的 MEMORY_LIMIT_*）
  memoryLimit: { type: Number, required: true },
  // 全局输出比对方式（services/checkers.js 的 id）：同样只给「评测」分组，透传
  checker: { type: String, required: true },
  // 评测引擎状态：只有设置视图里的「评测」分组用得到，这里只做透传
  judge: { type: Object, required: true },
  connection: { type: Object, required: true },
  // 全局界面缩放比例：Monaco 在 postcss 黑名单里，它的尺寸不吃 rem，
  // 必须由这里乘进 editorOptions（见 services/editorOptions.js）
  uiScale: { type: Number, required: true },
  // 本组件是布局树里的哪一片叶子（见 services/editorPanes.js）。P0a 只渲染根叶；
  // 留空则退回「焦点窗格」，让调用方在单窗格阶段可以暂不改 App。
  paneId: { type: String, default: '' },
})

// ------------------------------------------------------------ 窗格口径的派生
// 组件里凡是「当前文件 / 当前视图」的判据都必须读**本窗格**，不能再吃全局单例：
// 分屏后非焦点窗格若继续读 workspace.activeId，会显示别的窗格的代码、
// md 工具栏也会整条消失（计划开头列出的那个已知故障）。
const paneActiveId = computed(() => {
  if (!props.paneId) return workspace.activeId
  // 窗格存在但 active 为 null（空窗格 / 全折叠兜底）时**不能**回落到全局 activeId：
  // 那会把焦点窗格的代码画到空窗格里（P1 分屏后每片叶子各看各的）。
  return leafById(props.paneId)?.active ?? null
})
const activeNode = computed(() =>
  paneActiveId.value ? getNodeById(paneActiveId.value) : null,
)
const viewActive = computed(() => viewActiveIn(props.paneId))

/**
 * 本窗格里正盖着编辑器的是哪张合成视图（null = 编辑器露着代码）。
 *
 * ⚠️ 下面那两块面板**不能**拿 `settingsTab.active` / `codeforcesTab.active` 直接做 v-show：
 * 那是 `editorViews.js` 里的**全局**开关（一张表只管「现在开的是谁」），而分屏后**每片窗格
 * 都常驻挂着一份**设置面板与抽题面板。照全局开关显示，打开设置就会让所有窗格一起变成设置页
 * （2026-11-17 用户报障：「多个窗格都出现了设置的页面」）。
 * 「这张视图归谁」不另存一份，就是 `paneOf(viewId)`（页签所在的叶子）——
 * `activeViewIdIn()` 正是按这个口径问「**这一片**里盖着的是谁」。窗格 id 缺省（单窗格）时
 * 它退回全局口径，与 viewActive 的降级一致。
 */
const paneViewId = computed(() => activeViewIdIn(props.paneId))
/** 设置面板此刻盖着的**是不是这一片**窗格 */
const settingsActive = computed(() => paneViewId.value === 'settings')
/** 抽题面板此刻盖着的**是不是这一片**窗格 */
const codeforcesActive = computed(() => paneViewId.value === 'codeforces')

const mdActive = computed(() => mdActiveIn(props.paneId))
const mdFileActive = computed(() => mdFileActiveIn(props.paneId))
const mdViewMode = computed(() => mdViewModeIn(props.paneId))
const mdViewSplit = computed(() => mdViewSplitIn(props.paneId))
const mdViewPreview = computed(() => mdViewPreviewIn(props.paneId))

// 一次性懒挂载门控：首次展示前不触发异步 chunk 加载，展示过一次后保持挂载并由 v-show 切换以保留状态
const mdPreviewMounted = ref(false)
const codeforcesMounted = ref(false)
const settingsMounted = ref(false)
watch(mdViewPreview, (open) => { if (open) mdPreviewMounted.value = true }, { immediate: true })
watch(codeforcesActive, (open) => { if (open) codeforcesMounted.value = true }, { immediate: true })
watch(settingsActive, (open) => { if (open) settingsMounted.value = true }, { immediate: true })

/**
 * 本窗格是不是**焦点窗格**。
 *
 * 状态栏（含右边的语义诊断胶囊）是「单例资源」：它报的是光标行列、语言、选中字数 ——
 * 只有正在操作的那片窗格才有意义。分屏后每片都挂一条，四片一起刷反而变成噪声，
 * 语义诊断还是一次网络/计算量。其余单例资源的口径一致（导出图片 / 全局快捷键都只认
 * 焦点窗格，见 EditorPaneGrid 的代理与 App.vue）。
 */
const paneFocused = computed(() =>
  props.paneId ? editorPanes.focusedPaneId === props.paneId : true,
)

const emit = defineEmits([
  'update:settings',
  'update:time-limit',
  'update:memory-limit',
  'update:checker',
  'update:ui-scale',
  'toggle-layout',
  'select-engine',
  'update-base',
  'test-connection',
  // 空态那块快捷键板：本组件不认识资源管理器、也拿不到全局动作表，所以只往上喊一个
  // **动作 id**（就是 useShortcutManager 里那一套），由 App 交给 SHORTCUT_HANDLERS 执行 ——
  // 点一行与按一下那个键因此永远走同一条出口，不会出现「点着会建、按着没反应」这种分岔。
  'shortcut',
])

const host = ref(null)
/** 内容区（Monaco / 预览 / 设置 / 空态都在这层里）—— 落点矩形、右键菜单与选区手柄的定位层都挂它 */
const stage = ref(null)
const editor = shallowRef(null)
const preview = ref(null)
const cursor = ref({ lineNumber: 1, column: 1 })
const selectedChars = ref(0)

/**
 * 这一格文件的判题语言（跑得动才非 null）——右键菜单里「运行代码」那一项的唯一判据。
 *
 * 读本窗格的 `activeNode` 而不是全局的 `activeLanguage`：分屏后右键落在哪一格，
 * 判的就是哪一格的文件；非焦点窗格若读全局，会拿别人的语言去决定这一格给不给运行。
 * 规则本身与全局那条同一个函数（`judgeLanguageOfPath`），不另写一份。
 */
const paneLanguage = computed(() => judgeLanguageOfPath(activeNode.value?.path))

/**
 * 右键菜单里的「运行代码」。与 ⌘ / Ctrl + Enter 走**同一条出口**：只往 App 喊一个动作 id
 * （`shortcut` → SHORTCUT_HANDLERS 的 `run` → runAll），所以「菜单里点」与「手上按」
 * 永远是同一个行为，不会分岔。
 *
 * 分屏下先把这一格的文件设成活跃：`runAll` 跑的是全局 `activeNode`，而 `workspace.activeId`
 * 的 setter 顺手会把焦点移到它所在的窗格（见 workspaceStore 里那条属性的 set）。
 * 同一格时是空操作。
 */
function runFromMenu() {
  const id = paneActiveId.value
  if (id && workspace.activeId !== id) workspace.activeId = id
  emit('shortcut', 'run')
}

// 编辑区的上下文菜单：桌面鼠标右键与触屏长按共用一份（见 composables/useEditorMenu.js）。
// 它同时负责拦掉 Monaco 自己的英文内置菜单。
const {
  menu: editorMenu,
  closeMenu: closeEditorMenu,
  onMenuSelect: onEditorMenuSelect,
  exportEditorImage,
  exporting: imageExporting,
  ask: imageAsk,
  answerImageAction,
  openMenu: openEditorMenuAt,
} = useEditorMenu({
  editor,
  host,
  // 「运行代码」只在这格文件跑得动时出现（题解 / .txt 这类没有判题语言 → 菜单里没有这一条）
  canRun: () => Boolean(paneLanguage.value),
  run: runFromMenu,
})

// 「生成图片」画布期间的局部等待胶囊。渲染通常只有一瞬，所以先等 140ms 再露 ——
// 快的时候一闪而过反而像画面抖了一下；题解带公式那种慢的才看得到它。
// 熄火立即生效（问句弹窗一出来就该是干净的），不等那个计时器。
const showImageExporting = ref(false)
let imageExportTimer = 0
watch(imageExporting, (busy) => {
  window.clearTimeout(imageExportTimer)
  if (!busy) {
    showImageExporting.value = false
    return
  }
  imageExportTimer = window.setTimeout(() => {
    showImageExporting.value = true
  }, 140)
})
onBeforeUnmount(() => window.clearTimeout(imageExportTimer))

// 询问弹窗的默认焦点由 AppDialog 的 initial-focus 决定（落在「复制」上）。

/**
 * 弹窗的答复口。取消时把焦点还给编辑器 —— 弹窗一撤焦点就落到 <body> 上，
 * 紧接着再按 ⌘P / 右键都会像失灵。触屏上不抢（键盘一弹视口会缩，见 useMobileKeyboard）。
 * @param {'copy' | 'save' | null} action
 */
function answerImage(action) {
  answerImageAction(action)
  if (!action && !isTouchPointer()) editor.value?.focus()
}

// 触屏选区手柄（见 composables/useSelectionHandles.js）：Monaco 没有这个能力，整层自己画。
// 只在触摸下出现，且编辑区真的露着时才出手柄 —— 被设置 / 抽题面板盖住时那一行是 v-show，
// 浮层若不收掉会浮在那些面板上面。
const handlesActive = computed(() => !viewActive.value && mdViewMode.value !== 'preview')
/** 放大镜那层的外壳：拖动时 v-if 出来，useSelectionHandles 往它里面搬编辑器的 DOM */
const magnifierEl = ref(null)
/** 手柄层元素：触摸锁只挂它（见 useSelectionHandles 的 handlesEl），不打断编辑区普通滚动 */
const handlesEl = ref(null)
/**
 * 放大镜要**冒充一个 Monaco 编辑器**，搬过来的 DOM 才认得出那些样式：token 颜色是全局 `.mtk*` 规则，
 * 但选中 / 当前行 / 缩进参考线全是 `.monaco-editor .xxx` 前缀。所以跟着主编辑器的主题
 * 挂 `vs-dark` / `vs`（这是 Monaco `getThemeTypeSelector()` 的口径，不是站内的 dark / light）。
 */
const lensTheme = computed(() => (themeScheme(props.settings.theme) === 'light' ? 'vs' : 'vs-dark'))
const {
  handles: selectionHandles,
  dragging: handlesDragging,
  probe: handleProbe,
  onHandleDown: onSelectionHandleDown,
} = useSelectionHandles({
  editor,
  host,
  stage,
  active: handlesActive,
  magnifier: magnifierEl,
  handlesEl,
  // 按住手柄不动 450ms = 第二拍（长按选区含手柄 = 弹菜单，iOS 同款）：
  // 手柄层在 host 之外，useEditorMenu 那条长按计时器够不着它，所以由手柄这边
  // 自己判（见 useSelectionHandles.js 文件头），到点把菜单开在按压点。
  onLongPress: openEditorMenuAt,
})

// 键盘弹起后可视视口变矮：重排一次 Monaco，并把光标带回可视区中间 ——
// 否则键盘顶上来之后，正在编辑的那一行常常被盖住（只在本片窗格保有文本焦点时做）。
let wasKeyboardUp = isKeyboardShown()
const stopViewportWatch = onViewportChange(() => {
  const up = isKeyboardShown()
  const becameUp = up && !wasKeyboardUp
  wasKeyboardUp = up
  if (!becameUp) return
  const instance = editor.value
  if (!instance?.hasTextFocus()) return
  nextTick(() => {
    instance.layout()
    const position = instance.getPosition()
    if (position) instance.revealPositionInCenterIfOutsideViewport(position)
  })
})
onBeforeUnmount(stopViewportWatch)

// ------------------------------------------------------------ 从外部打开文件

/**
 * 打开一个文件并把它固定成常开页签（已经开着就切过去，没开就新开一个）。
 *
 * 站内拖拽（文件树 → 编辑区）的落点已收口到渲染层
 * （`EditorPaneGrid` 的五区判定，见 services/paneDropTarget.js）—— 那边要按落点决定
 * 打开在哪片窗格 / 要不要切分，单个 EditorPane 看不到全图。这里只剩「从系统拖进来的
 * 单个文件」这条外部入口（App.vue 的 importDroppedItems）。
 *
 * 合成视图的让位不用在这里管：`openFile()` 在两条成功路径上都会调 `codeViewIntent.show`，
 * 与 activeId 有没有变化无关（原先这里手写了一次 `deactivateViews()`，2026-10-25 收口到那边后删掉）。
 *
 * @param {string} id 节点 id
 */
async function openNodeById(id) {
  try {
    await openFile(id, null)
  } catch {
    return // 拖到一半文件被删了之类：静默收场，没有行内位置可提示
  }
  // 它原本可能是预览页签：拖进来 / 刚导入的意思就是「固定住」
  pinTab(id)
}

/**
 * Monaco 隐藏 textarea / EditContext 统一输入兼容层（粘贴防阶梯缩进、触屏 Firefox 行首软退格、
 * Android 组字滞后补发、快捷栏动作前安全结束 IME 组字与 ?paste-diag=1 事件黑匣子，
 * 见 services/monaco/textareaCompat/index.js）。
 */
let inputCompat = null

// ------------------------------------------------------------ 题解（.md）
// 题解不判题、只编辑，于是多出一行工具栏（视图模式）与一块预览面板。
// 模式状态本身在 services/mdView.js —— App 也要读它（全屏时收掉侧栏与页签）。

/** 视图模式按钮的图标，键即模式名 */
const MD_VIEW_ICONS = { edit: 'edit', split: 'split', preview: 'eye' }

/** 工具栏与预览都只对题解有意义，且设置视图盖上来时整块让位（判据与 App 共用一份） */
const mdBarVisible = mdActive

/** 页签栏收不收起来的判据：条带里**再也没有东西可显示**才算空。
    这里不能照旧判「有没有活跃文件」（2026-10-10 那版是 `!activeNode && !anyViewOpen`）：
    2026-10-20 十七改起，折叠分组时若整条条带一张可见页签都没有、activeId 会被清成 null ——
    按旧口径这里会把整条页签栏（连同那枚唯一能点开分组的**组芯片**）一起收掉，组从此
    展不开，`lastActiveTabId` 的焦点恢复也就永远走不到。所以看的是「还开着文件页签吗 /
    还有合成视图页签开着吗」（anyViewOpen 而不是 viewActive：页签开着但没盖着编辑器时
    这条横栏必须留着，不然那两颗页签就凭空消失了 —— 2026-10-10）。
    编辑区正中那块占位提示的条件在模板里另写，只看 viewActive：视图没盖上来时空态照旧露出。 */
const stripEmpty = computed(() => {
  // 分屏后按**本窗格**判：隔壁窗格开着文件不该让这条空条带留下来。
  if (props.paneId) return (leafById(props.paneId)?.tabs.length ?? 0) === 0
  return !workspace.openTabIds.length && !anyViewOpen.value
})

/** 空窗格能不能关掉：只有分屏之后（**代码叶子**数 > 1）才有意义，根叶子与最后一片代码格永远留着 */
const canClosePane = computed(() => !!props.paneId && editorLeaves().length > 1)

/** 空窗格占位上的「关闭窗格」（与 ⌘/Ctrl+Alt+\\ 同一条出口） */
function closeThisPane() {
  if (props.paneId) closeEmptyPane(props.paneId)
}

/** 预览的正文来源：活跃 model 的当前内容 */
const mdSource = ref('')

/** 工具栏右端的「N 字 / M 行」：跟着 mdSource 走，不必再单独订阅一次 model */
const mdStats = computed(() => markdownStats(mdSource.value))

/** 极窄时那颗轮换键的提示：当前模式 + ⌘\ 键位，两者都得在 */
function viewCycleTitle() {
  return t('app.md.view.cycleTitle', {
    mode: t(`app.md.view.${mdViewMode.value}`),
    key: formatCombo(MD_VIEW_SHORTCUT),
  })
}

/** 链接 / 图片的填写行；null 即收起来 */
const insertForm = ref(null)
const insertFirst = ref(null)
const insertUrl = ref(null)

// 只用于状态栏那枚「运行」提示：键位可改，提示得跟着变
const { bindings } = useShortcutManager()

/**
 * 空态那块快捷键板的三行：动作 id + 动作名（中文文案在 i18n 的 app.emptyKeymap*）。
 *
 * 只放**真有的**动作：每一行的 `action` 都是 useShortcutManager 里登记过的一条，
 * 点下去走 App 的 SHORTCUT_HANDLERS —— 与按那个键完全同源。
 *
 * ⚠️ 别在这里写死键位字符串（「⌘ N」之类）。本项目没有 ⌘N：那个组合被浏览器 UI 层
 * 吃掉（见 useShortcutManager 的 BROWSER_RESERVED），「新建文件」绑的是 ⌥⌘N。
 * 键位一律由下面的 computed 从运行时绑定里取，设置里改过这里跟着变。
 */
const EMPTY_KEYMAP = [
  { action: 'new-file', labelKey: 'app.emptyKeymapNewFile' },
  { action: 'toggle-panel', labelKey: 'app.emptyKeymapTogglePanel' },
  { action: 'switch-panel', labelKey: 'app.emptyKeymapSwitchPanel' },
  { action: 'open-settings', labelKey: 'app.emptyKeymapOpenSettings' },
]


/**
 * 板上的行：动作名 + 拆好的键帽数组。
 *
 * 键位走 `formatCombo(bindings[action])` —— 全站唯一那一份格式化（macOS 出 `⌘ + B`、
 * 其它平台出 `Ctrl + B`），所以这块板与设置面板、右键菜单右列永远同一套符号。
 *
 * 拆的是 formatCombo 的**输出**（它固定以 ` + ` 连接），不是原始 combo 串：
 * 原始串是 `Mod+Alt+KeyN` 这种词，直接拆出来会得到「Mod」「KeyN」，没法当键帽用。
 * 绑定被用户清空时 formatCombo 回空串，keys 为空数组，模板据此不渲染键帽（行本身照旧可点）。
 */
const keymapRows = computed(() =>
  EMPTY_KEYMAP.map((row) => {
    const combo = formatCombo(bindings.value[row.action])
    return {
      action: row.action,
      label: t(row.labelKey),
      keys: combo ? combo.split(' + ') : [],
    }
  }),
)

/** 手机端空态分流（LAYOUT_SPEC §4.3）：隐藏键盘快捷键提示，改用触控大按钮 */
const isMobileLayout = computed(() => layoutMode.value === 'mobile')
/** 移动端顶部悬浮三胶囊是否直接覆在编辑舞台之上（非全屏、非题解双工具栏占位场景） */
const MOBILE_HEADER_BACKDROP_HEIGHT = 60
const MOBILE_HEADER_BREATH_PX = 4
const mobileFloatingHeaderActive = computed(() => isMobileLayout.value && !mdFullscreen.value)
const mobileStagePaddingActive = computed(
  () => mobileFloatingHeaderActive.value && !mdBarVisible.value,
)
const mobileTabBarRef = ref(null)
const safeTopProbeRef = ref(null)
const mobileSafeTopPx = ref(0)
/** 移动端底部悬浮评测胶囊（42px + 10px 底距）占位；Monaco 底部留白避免末行被胶囊压住 */
const MOBILE_JUDGE_PEEK_BOTTOM_PX = 60
const safeBottomProbeRef = ref(null)
const mobileSafeBottomPx = ref(0)
const mobileBackdropPx = ref(0)
let safeTopObserver = null
let mobileBackdropObserver = null

function syncMobileSafeTop() {
  const next = safeTopProbeRef.value?.getBoundingClientRect?.().height ?? 0
  const rounded = Math.max(0, Math.round(next))
  if (rounded !== mobileSafeTopPx.value) {
    mobileSafeTopPx.value = rounded
  }
  const bottom = Math.max(
    0,
    Math.round(safeBottomProbeRef.value?.getBoundingClientRect?.().height ?? 0),
  )
  if (bottom !== mobileSafeBottomPx.value) {
    mobileSafeBottomPx.value = bottom
  }
}

function syncMobileBackdropHeight() {
  const next = mobileTabBarRef.value?.backdropEl?.getBoundingClientRect?.().height ?? 0
  const rounded = Math.max(0, Math.ceil(next))
  if (rounded !== mobileBackdropPx.value) {
    mobileBackdropPx.value = rounded
  }
}

/**
 * 外部文件正被拖在页面上时，顶上那枚线框亮一档、微微放大 —— 这是空态唯一的拖拽反馈。
 *
 * 读 `usePageDrop` 的模块级 `pageDropTarget`，不在这里自己挂 dragenter / dragover：
 * 那边已经收口了「只认带 Files 的拖拽」「站内拖拽走 Pointer Events 不误判」这些判据，
 * 重挂一套必然两种口径。何况空态容器自己 `pointer-events: none`（那张底下的 Monaco 要能收
 * 右键与拖入），本地监听根本收不到事件。
 *
 * 板上刻意**不加**「拖到这里」的字样：整页都是落点（见 usePageDrop 文件头），
 * 只在编辑区里提示反而把能拖的范围说小了。
 */
const dropActive = computed(() => pageDropTarget.value !== null)

// 视图状态（滚动 / 光标 / 折叠）不再挂在本组件上：多窗格下它按 **fileId** 全局共享
// （见 services/editorViewStates.js）。「一个文件最多在一个窗格」让 fileId 与视图状态一一
// 对应，于是跨窗格拖页签时滚动位置与折叠状态可以无缝继承，不需要任何迁移代码。

/**
 * 状态栏的语言标签。判题语言（cpp/python，.c 也归 cpp）走 activeLanguage；
 * .md 这类不参与判题的文件 activeLanguage 是 null，只能按扩展名反查标签；
 * 未登记的扩展（.txt 等）沿用旧行为——这一格留空。
 */
const langLabel = computed(() => {
  if (activeLanguage.value) return langMeta(activeLanguage.value).label
  const path = activeNode.value?.path
  if (!path) return ''
  const monacoId = languageForPath(path)
  return monacoId === 'plaintext' ? '' : (langMetaByMonaco(monacoId)?.label ?? '')
})

/**
 * tabSize / insertSpaces 是 model 级选项（EditorOption 里没有它们），
 * 给它俩走 editor.create() / updateOptions() 会被 Monaco 静默丢掉。
 * 所以每挂上一个 model 都要补一次，否则新 model 会退回 4 空格默认值。
 */
function applyModelOptions(model) {
  model?.updateOptions(editorModelOptions(props.settings))
}

/**
 * 此刻的窄屏判定（`shellSettings.js` 的 `isNarrowLayout()` 背后是一个 ref，旋屏 / 拖窗口当场变）。
 * 走 computed 而不是现查：下面有两条 watch 要按它重下发选项，必须能被追到。
 */
const narrowLayout = computed(() => layoutMode.value !== 'desktop-wide')

/**
 * 这一片窗格里 Monaco 容器的实测宽（px，0 = 还没量到）。
 *
 * 宽屏下窗格也可能很窄（三四列分屏、题解双栏、侧栏拉开），行号栏该跟着收窄 ——
 * 判据在 `editorOptions.js` 的 `gutterIsCompact()`，这里只负责把宽度喂过去。
 * 量的是 host（Monaco 容器）而不是 `.editor-pane`：题解双栏时编辑器只占半边，
 * 行号栏挤不挤取决于这半边还剩多少，不是整片窗格有多宽。
 *
 * ⚠️ **刻意不是 ref**：拖分割条时它每帧都变，做成响应式会让整片窗格跟着每帧重渲染，
 * 而真正需要响应式的只有「该用哪一档」这一枚布尔（见下面的 `gutterCompact`）。
 */
let paneWidth = 0
let paneWidthObserver = null

/**
 * 行号栏是不是该用压缩档（窄屏 or 宽屏里的窄窗格）。**这一个布尔值同时喂三处**：
 * 下发给 Monaco 的选项、`is-tight` 那个类（CSS 的行号内边距与透明底色）、以及重下发的那条 watch。
 * 三处必须同一个判据，否则会出现「栏宽变了、内边距没变」那种错位。
 */
const gutterCompact = ref(false)

/** 用当前的宽度 / 窄屏 / 字号重判一次。只在翻面时改 ref，别的场合一个字节都不写 */
function syncGutterCompact() {
  gutterCompact.value = gutterIsCompact({
    narrow: narrowLayout.value,
    paneWidth,
    // 与 editorOptions() 里那份 fontSize 同口径（整数像素），阈值才与行号栏实际宽度对得上
    fontSize: Math.round(props.settings.fontSize * props.uiScale),
  })
}

/**
 * 当前该下发给 Monaco 的整套编辑器选项。**构造与四条 updateOptions 全部从这里取。**
 * 写成一个函数是为了不让「参数」散在五个调用点上：`markdown` / `narrow` / `paneWidth` 每加一格，
 * 逐个改五处迟早漏掉一处，症状是「切了文件 / 转了屏，某一格没跟着变」。
 */
function currentEditorOptions(settings = props.settings, scale = props.uiScale) {
  const base = editorOptions(settings, scale, {
    markdown: mdFileActive.value,
    narrow: narrowLayout.value,
    paneWidth,
    // 压缩档的行号列宽按「当前文件行数的位数 + 3」算（见 editorOptions.js 的 LINE_NUMBER_GUTTER），
    // 所以这里必须把行数一起交出去；create() 时还没挂 model，取不到就按 1 行算，随后
    // setModel 那条路径会把选项重发一遍
    lineCount: editor.value?.getModel()?.getLineCount() ?? 1,
  })
  const mobileBottom = mobileFloatingHeaderActive.value
    ? Math.ceil(MOBILE_JUDGE_PEEK_BOTTOM_PX * scale + mobileSafeBottomPx.value)
    : 0
  if (!mobileStagePaddingActive.value) {
    if (!mobileBottom) return base
    return {
      ...base,
      padding: {
        ...base.padding,
        bottom: Math.max(base.padding?.bottom ?? 0, mobileBottom),
      },
    }
  }
  const backdropHeight =
    mobileBackdropPx.value > 0
      ? mobileBackdropPx.value
      : Math.ceil(MOBILE_HEADER_BACKDROP_HEIGHT * scale + mobileSafeTopPx.value)
  const mobileTop = Math.ceil(backdropHeight + MOBILE_HEADER_BREATH_PX * scale)
  return {
    ...base,
    padding: {
      ...base.padding,
      top: Math.max(base.padding?.top ?? 0, mobileTop),
      ...(mobileBottom ? { bottom: Math.max(base.padding?.bottom ?? 0, mobileBottom) } : {}),
    },
  }
}

/**
 * 记住「当前文件行数有几位」。`syncGutterDigits` 是每敲一次键都要走一遍的路径（见 onMounted 里
 * 那条 onDidChangeModelContent），先比位数、没变就直接返回，别在这里白跑一次 updateOptions。
 */
let gutterDigits = 0
function rememberGutterDigits(instance) {
  gutterDigits = String(instance?.getModel()?.getLineCount() ?? 1).length
}

/**
 * 行数跨过 10 / 100 / 1000 行时，压缩档的行号列要多三格（那一档的 minChars = 位数 + 3），
 * 不重下发的话数字会顶到栏边。宽档的 minChars 是定值，多跑一次也无害。
 */
function syncGutterDigits(instance) {
  const digits = String(instance.getModel()?.getLineCount() ?? 1).length
  if (digits === gutterDigits) return
  rememberGutterDigits(instance)
  instance.updateOptions(currentEditorOptions())
}

// ------------------------------------------------------------ 题解：正文与滚动

/** 当前订阅着内容变化的 model（切文件时先退订旧的） */
let contentSub = null
/** C++ 语法诊断的订阅（与题解预览互不相干，单独一条） */
let syntaxSub = null
/** 「编辑器 → 预览」那一侧的 rAF 句柄，用来把连续滚动合并成一帧一次 */
let scrollFrame = 0

/**
 * 把预览的正文接到刚挂上的 model 上。
 * 只在题解上订阅 onDidChangeContent：cpp / python 用不到预览，每敲一个字取一遍全文纯属白干。
 */
function trackMarkdown(model) {
  contentSub?.dispose()
  contentSub = null
  mdSource.value = model?.getValue() ?? ''
  if (model && mdFileActive.value) {
    contentSub = model.onDidChangeContent(() => {
      mdSource.value = model.getValue()
    })
  }
}

/* ------------------------------------------------------------ 题解工具栏 */

/**
 * 按下工具栏任一按钮。
 * 全部变换都交给 services/mdFormat.js 的纯函数算，这里只负责「取选区 → 落地 → 回位」。
 * 两条纪律：
 * 1) 走 executeEdits 而不是改 model 的全文（后者会把撤销栈连根拔掉，用户按一次 Ctrl+Z 直接回到解放前）；
 * 2) 按钮上挂了 @mousedown.prevent，焦点始终留在编辑器里，所以这里拿到的就是用户当下的选区，
 *    也不需要在末尾 focus() 抢一次焦点。
 */
function runTool(action) {
  if (action === 'link' || action === 'image') openInsert(action)
  else applyTool(action)
}

/** @returns {boolean} 是否真的改了文档 */
function applyTool(action, options) {
  const instance = editor.value
  const model = instance?.getModel()
  if (!instance || !model) return false

  const ranges = instance.getSelections().map((selection) => ({
    start: model.getOffsetAt(selection.getStartPosition()),
    end: model.getOffsetAt(selection.getEndPosition()),
  }))
  const result = formatMarkdown(action, model.getValue(), ranges, options)
  if (!result?.edits.length) return false

  // 前后各推一个撤销点：一次按键正好是一步 Ctrl+Z
  instance.pushUndoStop()
  instance.executeEdits(
    'md-toolbar',
    result.edits.map((edit) => ({
      range: monaco.Range.fromPositions(model.getPositionAt(edit.start), model.getPositionAt(edit.end)),
      text: edit.text,
    })),
  )
  instance.setSelections(
    result.selections.map((selection) => {
      const from = model.getPositionAt(selection.start)
      const to = model.getPositionAt(selection.end)
      return new monaco.Selection(from.lineNumber, from.column, to.lineNumber, to.column)
    }),
  )
  instance.pushUndoStop()
  return true
}

function openInsert(kind) {
  const instance = editor.value
  const model = instance?.getModel()
  const selection = instance?.getSelection()
  const picked = selection && !selection.isEmpty() ? model.getValueInRange(selection) : ''
  // 显示文字直接用选中的那段（链接最常见的就是「把这句话变成链接」）；
  // 图片的描述是给读屏用的，不该拿正文里碰巧选中的话来充数，所以留空
  insertForm.value = { kind, label: kind === 'image' ? '' : picked, url: '', error: '' }
  nextTick(() => {
    const target = kind === 'image' || !picked ? insertFirst.value : insertUrl.value
    target?.focus()
  })
}

function commitInsert() {
  const form = insertForm.value
  if (!form) return
  const url = form.url.trim()
  if (!isHttpUrl(url)) {
    form.error = t('app.md.insert.invalidUrl')
    return
  }
  applyTool(form.kind, { label: form.label.trim(), url })
  insertForm.value = null
}

function cancelInsert() {
  insertForm.value = null
}

/** 只认 http / https：题解里的地址会被预览渲染成可点链接，别的协议不该混进来 */
function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/* -------------------------------------------------------- 题解快捷键（Monaco） */

/** 题解快捷键的作用域：只在 .md 里算数（键位表见 services/mdFormat.js 的 MD_SHORTCUTS） */
const MD_SCOPE = 'editorLangId == markdown'

/** 组合键里的修饰键 → Monaco 的位标志 */
const MONACO_MODS = {
  Mod: monaco.KeyMod.CtrlCmd,
  Ctrl: monaco.KeyMod.WinCtrl,
  Alt: monaco.KeyMod.Alt,
  Shift: monaco.KeyMod.Shift,
}

/**
 * `Mod+Shift+KeyE` → Monaco 的键位整数。
 *
 * 键码部分直接取 monaco.KeyCode 的同名成员：内部写法用的就是 KeyboardEvent.code
 * （KeyB / Backslash / Digit1…），而 Monaco 的 KeyCode 恰好是同一套命名，不必再维护一张对照表。
 * 认不出的写法返回 0，调用方跳过 —— 宁可少一条，也别绑成一个按下去静默不响的键。
 */
function monacoKeybinding(combo) {
  let keys = 0
  for (const part of combo.split('+')) {
    const bits = MONACO_MODS[part] ?? monaco.KeyCode[part]
    if (!bits) return 0
    keys |= bits
  }
  return keys
}

/**
 * 把题解快捷键一次性注册到 Monaco。
 *
 * 【为什么只注册这一次】Monaco 0.56 的 ICodeEditor 只有 addCommand、没有 removeCommand，
 * 每换一次文件或语言就重注册一遍，旧键位会永远留在键位表里（这正是全局快捷键当初从
 * addCommand 搬到 window 捕获阶段的原因，见 useShortcutManager 的文件头）。
 * 所以这里注册一次就不再动，作用域全部交给 precondition 在按键那一刻判定。
 *
 * 【与全局快捷键的关系】⌘B、⌘⇧E 与全局的「收侧栏」「翻侧栏面板」同键，焦点在编辑器里时
 * 由 App.vue 的 onKeydown 主动让路，按键才会走到这里（那边有详细说明）。
 *
 * 【⌘\ 不在这里】轮换视图模式改的是「编辑区怎么摆」，与光标在哪无关 —— 切到「仅预览」时
 * 编辑器整块被藏起来、焦点已经不在里面，Monaco 的 addAction 就再也收不到那一发了。
 * 所以那一条走 App.vue 的全局监听（按活跃文件是不是 .md 划作用域）。
 */
function registerMarkdownActions(instance) {
  const add = (id, labelKey, combo, run) => {
    const keys = monacoKeybinding(combo)
    if (!keys) return
    instance.addAction({
      id: `cp.md.${id}`,
      // 这一格只在 Monaco 自己的命令列表里露脸（本应用没有把它挂进右键菜单），
      // 取不到 translate 后的实时语言也无妨，就地取一次当前语言
      label: t(labelKey),
      keybindings: [keys],
      precondition: MD_SCOPE,
      run,
    })
  }

  for (const [action, combo] of Object.entries(MD_SHORTCUTS)) {
    add(action, `app.md.tool.${action}`, combo, () => runTool(action))
  }
}

/** 工具栏的悬浮提示：动作名 + 键位。键位是这条动作唯一的「说明书」，只能挂在这儿 */
function toolTitle(action) {
  return t('app.md.toolHint', {
    name: t(`app.md.tool.${action}`),
    key: formatCombo(MD_SHORTCUTS[action]),
  })
}

/**
 * 「预览 → 编辑器」那一次 setScrollTop 的回音判据（与 MarkdownPreview 里同一套做法）：
 * 比数值而不是挂布尔标志 —— Monaco 派发滚动事件的时机与浏览器并不一致，标志会漏掉。
 */
let expectedRatio = null
const ECHO_EPSILON = 0.01

function editorScrollRatio() {
  const instance = editor.value
  if (!instance) return 0
  const range = instance.getScrollHeight() - instance.getLayoutInfo().height
  return range > 0 ? instance.getScrollTop() / range : 0
}

/** 编辑器滚了：把预览带到同一比例 */
function onEditorScroll() {
  if (!mdViewSplit.value) return
  const ratio = editorScrollRatio()
  if (expectedRatio !== null && Math.abs(ratio - expectedRatio) < ECHO_EPSILON) {
    expectedRatio = null
    return
  }
  expectedRatio = null
  window.cancelAnimationFrame(scrollFrame)
  scrollFrame = window.requestAnimationFrame(() => preview.value?.syncScroll(ratio))
}

/** 预览滚了：同一比例落到编辑器上 */
function onPreviewScroll(ratio) {
  const instance = editor.value
  if (!instance || !mdViewSplit.value) return
  const range = instance.getScrollHeight() - instance.getLayoutInfo().height
  if (range <= 0) return
  const next = ratio * range
  // 位置没变就不会有回音。不先挡一下的话 expectedRatio 会一直挂着，
  // 把「碰巧滚到同一比例」的那一次真实滚动当成回音吞掉
  if (Math.abs(instance.getScrollTop() - next) < 1) return
  expectedRatio = ratio
  instance.setScrollTop(next)
}

/**
 * 全屏编辑的退出键。挂在 window 的**捕获**阶段：Monaco 自己的 Esc（关查找框、关补全）
 * 挂在编辑器内部的 DOM 上，而捕获是由外往内走的 —— 这样才轮得到我们判断这次 Esc 归谁。
 * 那些浮层开着时不抢：用户按 Esc 显然是想关浮层，不是想退出全屏。
 */
function onWindowKeydown(event) {
  if (event.key !== 'Escape' || !mdFullscreen.value) return
  const overlayOpen = document.querySelector(
    '.monaco-editor .find-widget.visible, .monaco-editor .suggest-widget.visible',
  )
  if (overlayOpen) return
  event.preventDefault()
  event.stopPropagation()
  exitFullscreen()
}

onMounted(() => {
  // 分屏后会有多片窗格共用同一份语法诊断调度器：先登记一个使用者（与 onBeforeUnmount 的 release 成对）
  retainSyntaxDiagnostics()
  const instance = monaco.editor.create(host.value, {
    // 用户可调的选项全部来自 services/editorOptions.js（构造与 updateOptions 共用同一份映射）
    ...currentEditorOptions(),
    // **显式传 null**：Monaco 只在 `model === undefined` 时才顺手造一个 inmemory://model/N。
    // 不传就等于每片窗格留一个永远没人用的孤儿 model（分屏后还会被邻窗格的清理逻辑误杀），
    // 传 null 就直接进「没有 model」的状态，下面挂真 model 即可，孤儿从根上不存在。
    model: null,
    theme: props.settings.theme,
    // 布局必须跟着容器走（面板拖宽 / 换边 / 折叠侧边栏）：交给 Monaco 自己的 ResizeObserver
    automaticLayout: true,
    overviewRulerBorder: false,
    fixedOverflowWidgets: true,
  })
  editor.value = instance

  // 统一输入兼容层：挂在持久容器 host 上，切文件 setModel 重建 textarea 时永不断联
  inputCompat = installMonacoInputCompat(instance, host.value)

  // 行号栏压缩档要看「这一片窗格到底有多宽」：窗格本身由网格按百分比摆，题解双栏时
  // Monaco 容器还会再让出一半，只有实测才知道。回调很密（拖分割条时每帧一次），但这里
  // 只写进 ref —— 真正下发选项的是下面那条 watch，只在「翻面」时动一次。
  // 量到 0 的场合（容器被 v-show 藏起来）直接忽略，保留上一次的宽度，别让行号栏闪一下。
  if (typeof ResizeObserver === 'function') {
    paneWidthObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width ?? 0
      if (!(width > 0)) return
      paneWidth = width
      syncGutterCompact()
    })
    paneWidthObserver.observe(host.value)
    if (safeTopProbeRef.value) {
      safeTopObserver = new ResizeObserver(syncMobileSafeTop)
      safeTopObserver.observe(safeTopProbeRef.value)
    }
    if (mobileTabBarRef.value?.backdropEl) {
      mobileBackdropObserver = new ResizeObserver(syncMobileBackdropHeight)
      mobileBackdropObserver.observe(mobileTabBarRef.value.backdropEl)
    }
  }
  syncMobileSafeTop()
  syncMobileBackdropHeight()
  if (mobileStagePaddingActive.value) {
    instance.updateOptions(currentEditorOptions())
  }

  // 启动时安静挂上当前 model（不抢焦点；会话恢复已建好 model）
  if (paneActiveId.value) {
    const model = modelManager.getExistingModel(paneActiveId.value)
    if (model) {
      instance.setModel(model)
      applyModelOptions(model)
      rememberGutterDigits(instance)
      // create() 时还没有 model（压缩档的行号列宽按行数算），补一次
      instance.updateOptions(currentEditorOptions())
      trackMarkdown(model)
    }
  }

  instance.onDidScrollChange(onEditorScroll)
  window.addEventListener('keydown', onWindowKeydown, true)

  // C++ 语法诊断：内容一停手就跑一次 `-fsyntax-only`（防抖与「只让最新一枪落地」
  // 都在 services/monaco/syntaxDiagnostics.js 里）。工具链没加载时它自己会静默跳过。
  // 同一条回调里顺手盯「行数位数」：压缩档的行号列宽 = 位数 + 3 个字符，跨过 10 / 100 / 1000 行
  // 要重下发一次（syncGutterDigits 先比位数，没跨就直接返回，不会每键一次 updateOptions）。
  syntaxSub = instance.onDidChangeModelContent(() => {
    scheduleSyntaxCheck(instance.getModel())
    syncGutterDigits(instance)
    if (instance.hasTextFocus()) scheduleSmartKeys(instance)
  })
  scheduleSyntaxCheck(instance.getModel(), { immediate: true })

  instance.onDidChangeCursorPosition((event) => {
    if (!internalPadMove) padGoalColumn = null
    cursor.value = { lineNumber: event.position.lineNumber, column: event.position.column }
    if (instance.hasTextFocus()) scheduleSmartKeys(instance)
  })

  instance.onDidFocusEditorText(() => {
    syncSmartKeys(instance)
  })

  instance.onDidChangeCursorSelection((event) => {
    selectedChars.value = instance.getModel()?.getValueInRange(event.selection)?.length ?? 0
    if (instance.hasTextFocus()) scheduleSmartKeys(instance)
  })

  if (isTouchPointer() && host.value) {
    suggestObserver = new MutationObserver(() => {
      const nextVisible = Boolean(host.value?.querySelector('.suggest-widget.visible'))
      if (nextVisible === lastSuggestVisible) return
      lastSuggestVisible = nextVisible
      if (instance.hasTextFocus()) syncSmartKeys(instance)
    })
    suggestObserver.observe(host.value, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    })
  }

  // 保存：用 addAction（不是 addCommand）—— 多实例下 addCommand 是无 id 的裸键位，
  // 后创建的实例会覆盖先创建的；addAction 有稳定 id 与标签，且回调拿得到具体实例。
  instance.addAction({
    id: 'cp.save',
    label: t('app.save'),
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
    run: () => {
      saveActive().catch(() => {})
    },
  })

  // 题解那 14 条格式键位是唯一的例外：它们按语言划作用域，只能走 Monaco 自己的 addAction
  registerMarkdownActions(instance)

  monaco.editor.setTheme(props.settings.theme)
})

/**
 * 装成 app 时的**系统返回** = 退出 Markdown 全屏（2026-10-30）。与 Esc 同一个出口
 * （`exitFullscreen`），但不共用事件链：Esc 那条还要先让 Monaco 的查找框 / 补全框
 * （见 `onWindowKeydown`），返回键没有这些竞争者。
 *
 * source 必须是 `mdFullscreen`（**生效态**）而不是 `mdView.fullscreen`（存档态）：
 * 在全屏里点开一个 .cpp 时，生效态会回落成 false（见 mdView 的 `mdActive`），
 * 那种情形下不该还占着一层。
 */
const stopBackFullscreen = watchBackLayer(mdFullscreen, exitFullscreen)

onBeforeUnmount(() => {
  stopBackFullscreen()
  pendingTouchActions = []
  touchFlushInFlight = false
  inputCompat?.dispose?.()
  inputCompat = null
  // 卸载前把本窗格当前文件的光标 / 滚动 / 折叠存回全局表（按 fileId，跨窗格共享）。
  // 关窗格 / 合并窗格 / 切换工作区都会真的卸载窗格，不存的话再打开就跳回文件开头。
  const leaving = editor.value
  if (leaving && paneActiveId.value) {
    const state = leaving.saveViewState()
    if (state) saveViewState(paneActiveId.value, state)
  }
  window.removeEventListener('keydown', onWindowKeydown, true)
  paneWidthObserver?.disconnect()
  paneWidthObserver = null
  safeTopObserver?.disconnect()
  safeTopObserver = null
  mobileBackdropObserver?.disconnect()
  mobileBackdropObserver = null
  window.cancelAnimationFrame(scrollFrame)
  if (smartKeysTimer) {
    window.clearTimeout(smartKeysTimer)
    smartKeysTimer = 0
  }
  suggestObserver?.disconnect()
  suggestObserver = null
  lastSuggestVisible = false
  contentSub?.dispose()
  contentSub = null
  syntaxSub?.dispose()
  syntaxSub = null
  releaseSyntaxDiagnostics()
  editor.value?.dispose()
  editor.value = null
})

// ------------------------------------------------------------ 切文件（只换 model）

watch(
  () => paneActiveId.value,
  (nextId, previousId) => {
    // 切换文件时放弃尚未回放的快捷栏队列，避免误落到新文件
    pendingTouchActions = []
    const instance = editor.value
    if (!instance) return
    if (previousId) saveViewState(previousId, instance.saveViewState())

    if (!nextId) {
      instance.setModel(null)
      trackMarkdown(null)
      return
    }
    const model = modelManager.getExistingModel(nextId)
    if (!model) return
    instance.setModel(model)
    applyModelOptions(model)
    // 行号「仅 Markdown 隐藏」这一档取决于当前文件：切进 .md / 切回代码文件都要把选项重下发一次，
    // 否则行号会跟着上一个文件的状态留在屏幕上
    instance.updateOptions(currentEditorOptions())
    rememberGutterDigits(instance)
    trackMarkdown(model)
    // 切进一个 C++ 文件：内容没变就直接重放上次的标记，没查过就立刻查一次
    scheduleSyntaxCheck(model, { immediate: true })
    const saved = getViewState(nextId)
    if (saved) instance.restoreViewState(saved)
    // 触屏上不抢焦点：点页签 / 点文件树只是「要看这个文件」，不该把软键盘唤起来。
    // 焦点本来就留在编辑器里（键盘弹着在改代码）的那种不受影响——这里只是不再主动 focus()，
    // 并没有 blur()，所以「键盘不许被自己收掉」那条口径照旧。
    if (!isTouchPointer()) instance.focus()
    else if (instance.hasTextFocus()) syncSmartKeys(instance)
  },
)

// 改名换掉扩展名（如 main.cpp → notes.md）时 activeId 不变，上面那条 watch 不会响：
// 于是「仅 Markdown 隐藏」这一档行号仍停在上一个扩展名的状态上 —— 文件已成 .md，行号却还在。
// 这里专门盯「当前文件算不算题解」，一变就把选项重下发一次，并重挂预览的正文订阅
// （订阅只挂在题解上，见 trackMarkdown；.cpp 改名成 .md 后不重挂的话，预览不会跟着输入更新）。
watch(mdFileActive, () => {
  const instance = editor.value
  if (!instance) return
  const model = instance.getModel()
  instance.updateOptions(currentEditorOptions())
  trackMarkdown(model)
})

// ------------------------------------------------------------ 合成视图页签

// Monaco 在 display: none 的容器里量到的是 0 尺寸。automaticLayout 的 ResizeObserver
// 通常能在重新显示时自愈，但刚切回来那一帧仍可能用的是旧尺寸（滚动位置、概览标尺错位），
// 显式补一次 layout 最稳。
watch(viewActive, (active) => {
  if (active) return
  nextTick(() => editor.value?.layout())
})

// 摆法变了就把编辑器重量一遍：全屏与视图模式是两个独立开关，任一变化都会改到它的宽度，
// 补一次 layout 最稳（automaticLayout 的反应没那么及时）
watch([mdViewMode, mdFullscreen], () => nextTick(() => editor.value?.layout()))

// 离开题解（切走文件、打开设置）就把没填完的填写行收掉：它的 v-if 虽然跟着工具栏一起消失，
// 但状态还在，下次进题解会平白冒出来一条上次的残留
watch(mdActive, (active) => {
  if (!active) insertForm.value = null
})

// ------------------------------------------------------------ 编辑器设置

// 所有可调项一次性交给 updateOptions（映射见 editorOptions.js）：逐项写 watch 的写法
// 每加一项设置都要在两处同步，漏一处就是「面板里有、编辑器不认」。主题是唯一的例外，
// 它必须走 setTheme；tabSize / insertSpaces 也要单独落到 model 上（model.updateOptions
// 只在值真的变了时才发事件，所以这里无条件补一次是安全的）。
watch(
  () => props.settings,
  (next, prev) => {
    const instance = editor.value
    if (!instance) return
    // 字号变了会挪动压缩档的阈值（见 gutterIsCompact），先把「该用哪一档」重判一次，
    // 否则类名与下面这份选项可能各说各话
    syncGutterCompact()
    instance.updateOptions(currentEditorOptions(next, props.uiScale))
    applyModelOptions(instance.getModel())
    if (prev?.theme !== next.theme) monaco.editor.setTheme(next.theme)
  },
  { deep: true },
)

// 全局缩放变化：Monaco 的 DOM 在 postcss 黑名单里，根本感知不到根字号变了，
// 必须把乘过 scale 的选项重新下发一次；容器尺寸同步也变了，再补一次 layout 最稳。
watch(
  () => props.uiScale,
  (scale) => {
    const instance = editor.value
    if (!instance) return
    // 同上：阈值跟着缩放后的字号走
    syncGutterCompact()
    instance.updateOptions(currentEditorOptions(props.settings, scale))
    nextTick(() => instance.layout())
  },
)

// 整屏窄 / 宽切换（旋屏、拖窗口跨过 600px）：压缩档的判据里有一半是它。
// 反过来的「窄屏题解强制换行」也吃它（见 editorOptions 的 effectiveWordWrap）：
// 旋屏跨过 600px 时行号档未必翻面（syncGutterCompact 不写 ref 就不触发下面那条 watch），
// 所以这里显式补一次选项下发。两条路都发一次是安全的 —— updateOptions 是幂等的。
watch(narrowLayout, () => {
  syncGutterCompact()
  editor.value?.updateOptions(currentEditorOptions())
})

// 移动端悬浮页头显隐、羽化遮罩高度变化或从 mobile 切回桌面端时，刷新 Monaco 顶部留白并重排
watch(
  [mobileStagePaddingActive, mobileFloatingHeaderActive, mobileSafeTopPx, mobileSafeBottomPx, mobileBackdropPx],
  () => {
    editor.value?.updateOptions(currentEditorOptions())
    nextTick(() => editor.value?.layout())
  },
)

watch(mobileFloatingHeaderActive, (active) => {
  nextTick(() => {
    if (active && typeof ResizeObserver === 'function') {
      if (safeTopProbeRef.value) {
        safeTopObserver?.disconnect()
        safeTopObserver = new ResizeObserver(syncMobileSafeTop)
        safeTopObserver.observe(safeTopProbeRef.value)
      }
      if (mobileTabBarRef.value?.backdropEl) {
        mobileBackdropObserver?.disconnect()
        mobileBackdropObserver = new ResizeObserver(syncMobileBackdropHeight)
        mobileBackdropObserver.observe(mobileTabBarRef.value.backdropEl)
      }
    } else if (!active) {
      safeTopObserver?.disconnect()
      safeTopObserver = null
      mobileBackdropObserver?.disconnect()
      mobileBackdropObserver = null
    }
    syncMobileSafeTop()
    syncMobileBackdropHeight()
  })
})

// 行号栏换档：窄屏 / 宽屏切换（旋屏、拖窗口跨过 600px）、窗格被拖宽拖窄、题解切双栏，
// 只要「该用哪一档」翻面就重下发一次（判据见 editorOptions.js 的 gutterIsCompact）。
// updateOptions 会自己重排，不用补 layout —— 容器的宽高这一下没变。
watch(gutterCompact, () => {
  editor.value?.updateOptions(currentEditorOptions())
})

// 触屏编码快捷栏的智能推荐键（最多向上回看 60 行，50ms 防抖避免长按方向键期间高频重算）
const SMART_KEYS_LOOKBACK_LINES = 60
const SMART_KEYS_DEBOUNCE_MS = 50
let smartKeysTimer = 0
let suggestObserver = null
let lastSuggestVisible = false

function syncSmartKeys(instance) {
  if (!instance || !isTouchPointer() || viewActive.value) return
  const model = instance.getModel()
  const pos = instance.getPosition()
  if (!model || !pos) return
  const startLine = Math.max(1, pos.lineNumber - (SMART_KEYS_LOOKBACK_LINES - 1))
  const beforeText = model.getValueInRange({
    startLineNumber: startLine,
    startColumn: 1,
    endLineNumber: pos.lineNumber,
    endColumn: pos.column,
  })
  const afterLine = model.getLineContent(pos.lineNumber).slice(pos.column - 1)
  const sel = instance.getSelection()
  const hasMultiLineSelection = Boolean(
    sel && !sel.isEmpty() && sel.startLineNumber !== sel.endLineNumber,
  )
  const suggestVisible = Boolean(host.value?.querySelector('.suggest-widget.visible'))
  lastSuggestVisible = suggestVisible
  const inSnippetMode = Boolean(instance.getContribution?.('snippetController2')?.isInSnippet?.())
  updateActiveSmartKeys({
    language: model.getLanguageId(),
    beforeText,
    afterLine,
    fullText: model.getValue(),
    suggestVisible,
    inSnippetMode,
    hasMultiLineSelection,
    count: 3,
  })
}

function scheduleSmartKeys(instance) {
  if (!isTouchPointer() || viewActive.value) return
  if (smartKeysTimer) window.clearTimeout(smartKeysTimer)
  smartKeysTimer = window.setTimeout(() => {
    smartKeysTimer = 0
    syncSmartKeys(instance)
  }, SMART_KEYS_DEBOUNCE_MS)
}

/**
 * 执行来自触屏编码快捷栏（TouchAccessoryBar）的按键动作：
 * - text：走 Monaco 原生 `type` 处理器，自动触发括号配对、缩进与代码补全；
 * - jumpOut：一步跳出紧邻闭合符（如 `)` / `]` / `"` / `>`），可选顺手追加字符（如 `);`）；
 * - tab：补全弹窗开着时优先接受选中项，否则执行正常缩进；
 * - moveCursor：四向触控摇杆专用二维光标移动（横向行内钳位不跨行折返，纵向换行记忆目标列）；
 * - command：执行 undo / redo 等编辑命令。
 */
let padGoalColumn = null
let internalPadMove = false
let pendingTouchActions = []
let touchFlushInFlight = false

function applyTouchKey(payload) {
  const instance = editor.value
  if (!instance || !instance.getModel() || !payload) return
  if (payload.type !== 'moveCursor') padGoalColumn = null
  if (payload.type === 'text' && typeof payload.text === 'string') {
    // 必须传 'keyboard'：Monaco 的 cursor.type 只在 source === 'keyboard' 时走
    // typeWithInterceptors（自动配对括号/引号、闭合符覆盖输入、自动反缩进）
    instance.trigger('keyboard', 'type', { text: payload.text })
  } else if (
    payload.type === 'jumpOut' &&
    Number.isFinite(payload.chars) &&
    payload.chars > 0
  ) {
    const pos = instance.getPosition()
    const model = instance.getModel()
    if (pos && model) {
      const maxCol = model.getLineMaxColumn(pos.lineNumber)
      const nextCol = Math.min(maxCol, pos.column + payload.chars)
      instance.setPosition({ lineNumber: pos.lineNumber, column: nextCol })
      if (typeof payload.append === 'string' && payload.append.length > 0) {
        instance.trigger('keyboard', 'type', { text: payload.append })
      }
    }
  } else if (payload.type === 'tab') {
    const suggestVisible = Boolean(host.value?.querySelector('.suggest-widget.visible'))
    const inSnippetMode = Boolean(instance.getContribution?.('snippetController2')?.isInSnippet?.())
    const cmd = suggestVisible
      ? 'acceptSelectedSuggestion'
      : inSnippetMode
        ? 'jumpToNextSnippetPlaceholder'
        : 'tab'
    instance.trigger('keyboard', cmd, null)
  } else if (payload.type === 'moveCursor') {
    const model = instance.getModel()
    const selection = instance.getSelection()
    const pos = instance.getPosition()
    if (model && pos) {
      const dx = Math.trunc(Number(payload.dx) || 0)
      const dy = Math.trunc(Number(payload.dy) || 0)
      const lineCount = model.getLineCount()
      let line = pos.lineNumber
      let col = pos.column

      if (selection && !selection.isEmpty() && dx !== 0 && dy === 0) {
        const edge = dx < 0 ? selection.getStartPosition() : selection.getEndPosition()
        line = edge.lineNumber
        col = edge.column
        padGoalColumn = col
      } else {
        if (padGoalColumn === null) {
          padGoalColumn = col
        }
        if (dy !== 0) {
          line = Math.max(1, Math.min(lineCount, line + dy))
          const maxCol = model.getLineMaxColumn(line)
          col = Math.max(1, Math.min(maxCol, padGoalColumn))
        }
        if (dx !== 0) {
          const maxCol = model.getLineMaxColumn(line)
          col = Math.max(1, Math.min(maxCol, col + dx))
          // 空行（maxCol === 1）无法横向移动，不拿空行第 1 列覆写已记住的目标列
          if (maxCol > 1) padGoalColumn = col
        }
      }
      internalPadMove = true
      try {
        instance.setPosition({ lineNumber: line, column: col })
      } finally {
        internalPadMove = false
      }
    }
  } else if (payload.type === 'command' && typeof payload.id === 'string') {
    instance.trigger('keyboard', payload.id, null)
  }
  const pos = instance.getPosition()
  if (pos) instance.revealPositionInCenterIfOutsideViewport(pos)
  syncSmartKeys(instance)
}

function enqueueTouchPayload(payload) {
  if (payload.type === 'moveCursor') {
    const dx = Math.trunc(Number(payload.dx) || 0)
    const dy = Math.trunc(Number(payload.dy) || 0)
    const last = pendingTouchActions[pendingTouchActions.length - 1]
    if (last && last.type === 'moveCursor') {
      last.dx += dx
      last.dy += dy
      return
    }
    pendingTouchActions.push({ type: 'moveCursor', dx, dy })
    return
  }
  pendingTouchActions.push(payload)
}

function drainTouchActions() {
  while (pendingTouchActions.length > 0) {
    const next = pendingTouchActions.shift()
    applyTouchKey(next)
  }
}

function execTouchKey(payload) {
  const instance = editor.value
  if (!instance || !instance.getModel() || !payload) return
  if (touchFlushInFlight) {
    enqueueTouchPayload(payload)
    return
  }
  // 非 EditContext（textarea 通道）且正处于 IME 组字态时，先用编辑器内代理 textarea 切焦回切，
  // 等 compositionend 与 blur 落稳后再执行快捷栏动作，避免搜狗继续把后续按键拼进旧词或把 .ime-input 浮层拖偏。
  if (inputCompat?.isComposing?.()) {
    enqueueTouchPayload(payload)
    touchFlushInFlight = true
    inputCompat
      .flushComposition()
      .catch(() => {})
      .finally(() => {
        touchFlushInFlight = false
        if (!editor.value || !editor.value.getModel()) {
          pendingTouchActions = []
          return
        }
        drainTouchActions()
      })
    return
  }
  applyTouchKey(payload)
}

// focus 给「从外部把焦点送回编辑区」用（扩展导入题目后 activeId 可能没变，
// 上面那个 watch 不会响，只能由调用方补一次）。触屏上同样不抢焦点，理由见上。
defineExpose({
  layout: () => editor.value?.layout(),
  // ⌘ / Ctrl+P（快捷键 export-image）走这条：与右键菜单那一项是同一份实现，
  // 没有选区时它导出整个文件
  exportImage: () => exportEditorImage(),
  focus: () => {
    if (isTouchPointer()) return
    editor.value?.focus()
  },
  // 从外面把一个文件打开成常开页签（目前只有「从系统拖进来的单个文件」用，
  // 见 App.vue 的 importDroppedItems）：与拖到编辑区那条同源，都走 openNodeById
  openNode: (id) => openNodeById(id),
  execTouchKey,
  getHorizontalScrollInfo: () => {
    const ed = editor.value
    if (!ed) return { scrollLeft: 0, canScrollHorizontally: false }
    const layoutInfo = ed.getLayoutInfo?.()
    const scrollWidth = ed.getScrollWidth?.() ?? 0
    const contentWidth = layoutInfo?.contentWidth ?? 0
    return {
      scrollLeft: ed.getScrollLeft?.() ?? 0,
      canScrollHorizontally: scrollWidth > contentWidth + 2,
    }
  },
})
</script>

<template>
  <!-- is-md 现在只剩一个用处：题解（.md）下把状态栏收掉（见样式表「状态栏的四道闸门」）。
       它已经不管页签栏那条分隔线（2026-10-19 删了），也不管选中页签底角那两只「脚」
       （同日 md 工具栏改成与编辑区同色后，脚在 md 下照画 —— 见 EditorTabs 的 ::before / ::after）。
       这里仍用 mdActive 而不是 mdFileActive：从 .md 切到设置 / 抽题这类合成视图时
       viewActive 变 true 但 activeId 没换（合成视图不占 activeId），mdFileActive 会仍为 true，
       is-md 类掉不掉就全看这一个口径 -->
  <div
    class="editor-pane"
    :class="{
      'is-md': mdActive,
      'is-tight': gutterCompact,
      'is-status-off': !settings.statusBar,
      'is-mobile-header': mobileFloatingHeaderActive,
    }"
  >
    <span
      v-if="mobileFloatingHeaderActive"
      ref="safeTopProbeRef"
      class="editor-pane__safe-probe"
      aria-hidden="true"
    ></span>
    <span
      v-if="mobileFloatingHeaderActive"
      ref="safeBottomProbeRef"
      class="editor-pane__safe-probe-bottom"
      aria-hidden="true"
    ></span>
    <!-- 全屏编辑时页签栏整条让位（Esc 或再点一次那颗按钮退出）；
         条带里一张页签都没有了才收掉那条空横条（判据见 stripEmpty —— 不是「有没有活跃文件」，
         全折叠时 activeId 是 null 但芯片还得留着让人点开） -->
    <MobileTabBar v-if="isMobileLayout && !mdFullscreen" ref="mobileTabBarRef" :pane-id="paneId" />
    <EditorTabs v-else v-show="!mdFullscreen && !stripEmpty" :pane-id="paneId" />

    <!-- 题解工具栏：左边文本格式与插入，右边字数与视图模式 -->
    <div v-if="mdBarVisible" class="editor-pane__bar">
      <!-- 一组按钮一条竖线分隔。窄面板下这一组横向滚动（min-width: 0 + overflow），
           字数与视图按钮钉在右边不跟着滚 -->
      <div class="md-tools" role="toolbar" :aria-label="t('app.md.toolGroup')">
        <template v-for="(group, index) in MD_TOOL_GROUPS" :key="index">
          <span v-if="index" class="md-tools__split"></span>
          <button
            v-for="action in group"
            :key="action"
            type="button"
            class="md-tool"
            :title="toolTitle(action)"
            :aria-label="t(`app.md.tool.${action}`)"
            @mousedown.prevent
            @click="runTool(action)"
          >
            <AppIcon :name="action" :size="16" />
          </button>
        </template>
      </div>

      <span class="grow"></span>

      <!-- 字数与行数各自「数字在上、单位在下」（单位相对数字居中）：横向只需两列
           各自较宽的那个，两块之间只隔一个小圆点 -->
      <span class="md-stats">
        <span class="md-stat">
          <span class="md-stat__num">{{ mdStats.chars }}</span>
          <span class="md-stat__unit">{{ t('app.md.stats.charsUnit') }}</span>
        </span>
        <span class="md-stat__dot" aria-hidden="true"></span>
        <span class="md-stat">
          <span class="md-stat__num">{{ mdStats.lines }}</span>
          <span class="md-stat__unit">{{ t('app.md.stats.linesUnit') }}</span>
        </span>
      </span>

      <!-- 三段是「选一个」，键位却是「挨个轮换」，所以键位挂在整组身上而不是某一段上 -->
      <div
        class="view-switch"
        role="group"
        :aria-label="t('app.md.view.label')"
        :title="t('app.md.view.cycleHint', { key: formatCombo(MD_VIEW_SHORTCUT) })"
      >
        <button
          v-for="mode in MD_VIEW_MODES"
          :key="mode"
          type="button"
          class="view-switch__item"
          :class="{ 'is-active': mdViewMode === mode }"
          :title="t(`app.md.view.${mode}`)"
          :aria-pressed="mdViewMode === mode"
          @click="setMdView(mode)"
        >
          <AppIcon :name="MD_VIEW_ICONS[mode]" :size="15" />
        </button>
      </div>

      <!-- 极窄（≤18rem）时三段胶囊放不下：收成一颗轮换键，图标即当前模式。
           两者都在 DOM 里，只由容器查询决定谁 display，避免再存一份模式状态 -->
      <button
        type="button"
        class="view-cycle"
        :title="viewCycleTitle()"
        :aria-label="viewCycleTitle()"
        @click="cycleMdView"
      >
        <AppIcon :name="MD_VIEW_ICONS[mdViewMode]" :size="15" />
      </button>

      <!-- 全屏是独立开关（不是第四种模式）：勾上之后「仅预览」「双栏」照样选得动，
           只是整块占满窗口而已 -->
      <button
        type="button"
        class="view-toggle"
        :class="{ 'is-active': mdFullscreen }"
        :title="t(mdFullscreen ? 'app.md.view.exitFullscreen' : 'app.md.view.fullscreen')"
        :aria-pressed="mdFullscreen"
        @click="toggleMdFullscreen"
      >
        <AppIcon :name="mdFullscreen ? 'collapse' : 'expand'" :size="15" />
      </button>
    </div>

    <!-- 链接 / 图片的填写行：贴在工具栏下面另起一行，不做浮层 ——
         省掉了点外部关闭与层级打架两件事，而且它就在按钮正下方，不容易找不着 -->
    <form
      v-if="mdBarVisible && insertForm"
      class="md-insert"
      @submit.prevent="commitInsert"
      @keydown.esc.prevent="cancelInsert"
    >
      <div class="md-insert__row">
        <span class="md-insert__title">
          {{ t(insertForm.kind === 'image' ? 'app.md.insert.image' : 'app.md.insert.link') }}
        </span>
        <input
          ref="insertFirst"
          v-model="insertForm.label"
          class="md-insert__input"
          :placeholder="insertForm.kind === 'image' ? t('app.md.insert.alt') : t('app.md.insert.label')"
        />
        <input
          ref="insertUrl"
          v-model="insertForm.url"
          class="md-insert__input is-url"
          type="text"
          inputmode="url"
          :placeholder="t('app.md.insert.url')"
        />
        <button type="submit" class="md-insert__btn is-primary">{{ t('app.md.insert.confirm') }}</button>
        <button type="button" class="md-insert__btn" @click="cancelInsert">{{ t('app.cancel') }}</button>
      </div>
      <p v-if="insertForm.error" class="md-insert__error">{{ insertForm.error }}</p>
    </form>

    <div class="editor-pane__stage" ref="stage">
      <!-- Monaco 的挂载点永远不重建：分栏只是让它把右半边让出来（改 inset），
           仅预览则整块藏起来（visibility，不是 display:none —— 编辑器保持原尺寸，
           切回来不必重新排版，也就不会闪一下） -->
      <div
        v-show="!viewActive"
        ref="host"
        class="editor-pane__host"
        :class="{ 'is-split': mdViewSplit, 'is-hidden': mdViewMode === 'preview' }"
      ></div>

      <!-- 触屏选区手柄：Monaco 没有「拖两端圆点改选区」的能力，这一层整块自己画
           （见 composables/useSelectionHandles.js）。坐标是相对 stage 的**盒子左上角**，
           由那边算好夹在编辑器可视区内；两颗手柄只在触摸下、有选区、且编辑区没被
           合成视图盖住时出现。z-index 取 4：压在编辑器正文之上、Monaco 自己的浮层
           （提示 / 补全）与站点菜单之下 -->
      <div
        v-if="selectionHandles"
        ref="handlesEl"
        class="selection-handles"
        :class="{ 'is-dragging': handlesDragging }"
        aria-hidden="true"
      >
        <span
          v-if="selectionHandles.start"
          class="selection-handle selection-handle--start"
          :style="{ left: `${selectionHandles.start.left}px`, top: `${selectionHandles.start.top}px` }"
          @pointerdown="onSelectionHandleDown('start', $event)"
          @contextmenu.prevent
        ></span>
        <span
          v-if="selectionHandles.end"
          class="selection-handle selection-handle--end"
          :style="{ left: `${selectionHandles.end.left}px`, top: `${selectionHandles.end.top}px` }"
          @pointerdown="onSelectionHandleDown('end', $event)"
          @contextmenu.prevent
        ></span>
      </div>

      <MarkdownPreview
        v-if="mdPreviewMounted"
        v-show="mdViewPreview"
        ref="preview"
        class="editor-pane__preview"
        :class="{ 'is-split': mdViewSplit }"
        :source="mdSource"
        :visible="mdViewPreview"
        @scroll="onPreviewScroll"
      />

      <!-- Codeforces：抽题 + 比赛合并在一个合成页签里（2026-10-27），内部自己切模式。
           v-show 保状态：切走再切回来，表单值、抽到的题、那场比赛都还在。
           active 必须传：子面板是常驻挂载的，只靠 v-show 它看不见「这一页没露出来」，
           赛程会连报名状态一起在整页启动时就取（扩展会为此开一个 CF 标签页）。 -->
      <CfCodeforcesPanel
        v-if="!isMobileLayout && codeforcesMounted"
        v-show="codeforcesActive"
        :active="codeforcesActive"
      />

      <!-- 设置视图与 Monaco 同一层，靠 v-show 互斥：切来切去不重建编辑器，
           也不重挂设置组件（它的运行环境探针订阅只建立一次） -->
      <EditorSettingsPanel
        v-if="!isMobileLayout && settingsMounted"
        v-show="settingsActive"
        :settings="settings"
        :panel-position="panelPosition"
        :time-limit="timeLimit"
        :memory-limit="memoryLimit"
        :checker="checker"
        :judge="judge"
        :connection="connection"
        :active="settingsActive"
        :ui-scale="uiScale"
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

      <!-- 空编辑区（2026-11-17 五改：双层线框 + 独立键帽；2026-12-15 顶部图形换成 Acorn 剪影）。
           一枚 72px 的 Acorn 单色剪影压住整片留白，下面是三行「动作 —— 独立键帽」，
           没有引导线、没有句子。键位读运行时绑定并拆成一颗颗键帽、整行可点
           （点它 = 按那个键，与全局快捷键同一条出口），逐条理由见样式表那一节 -->
      <div
        v-if="!activeNode && !viewActive"
        class="editor-pane__empty"
        :class="{ 'is-drop-active': dropActive }"
      >
        <div class="editor-pane__empty-panel">
          <!-- 空态 Acorn：完整版 40 个切面归并出的 23 块半透明分面（源自 gemini-svg (3).svg），
               viewBox 14 14 100 100。深/浅两套透明度各自成组（低透明度叠出体积），
               填充与描边都走 currentColor，由 .editor-pane__emblem-ink--* 按 data-scheme 切换，
               拖入态只放大并微提亮度 -->
          <div class="editor-pane__emblem" aria-hidden="true">
            <svg class="editor-pane__emblem-svg" viewBox="14 14 100 100" fill="none">
              <g class="editor-pane__emblem-ink editor-pane__emblem-ink--dark" fill="currentColor" stroke="currentColor" stroke-width="0.2" stroke-linejoin="round">
                  <polygon points="76.5,17.5 70,24 65.5,34.3 69,34 74.5,28.5" fill-opacity="0.08" stroke-opacity="0.08" />
                  <polygon points="76.5,17.5 82,24 74.5,28.5 73.5,36.4 69,34" fill-opacity="0.04" stroke-opacity="0.04" />
                  <polygon points="43,36 67,45 54,52" fill-opacity="0.11" stroke-opacity="0.11" />
                  <polygon points="31,47 43,36 54,52" fill-opacity="0.07" stroke-opacity="0.07" />
                  <polygon points="28,57 31,47 54,52 45,62 33,63" fill-opacity="0.05" stroke-opacity="0.05" />
                  <polygon points="45,62 54,52 62,65" fill-opacity="0.07" stroke-opacity="0.07" />
                  <polygon points="43,36 69,34 67,45" fill-opacity="0.05" stroke-opacity="0.05" />
                  <polygon points="54,52 67,45 76,58 62,65" fill-opacity="0.06" stroke-opacity="0.06" />
                  <polygon points="62,65 76,58 79,71" fill-opacity="0.04" stroke-opacity="0.04" />
                  <polygon points="69,34 84,42 76,58 67,45" fill-opacity="0.05" stroke-opacity="0.05" />
                  <polygon points="84,42 94,50 89,61 76,58" fill-opacity="0.035" stroke-opacity="0.035" />
                  <polygon points="94,50 99,65 96,74 89,61" fill-opacity="0.025" stroke-opacity="0.025" />
                  <polygon points="76,58 89,61 96,74 79,71" fill-opacity="0.02" stroke-opacity="0.02" />
                  <polygon points="35,62.8 45,62 44,91 32,85" fill-opacity="0.055" stroke-opacity="0.055" />
                  <polygon points="45,62 62,65 59,82" fill-opacity="0.10" stroke-opacity="0.10" />
                  <polygon points="62,65 79,71 59,82" fill-opacity="0.075" stroke-opacity="0.075" />
                  <polygon points="45,62 59,82 44,91" fill-opacity="0.08" stroke-opacity="0.08" />
                  <polygon points="44,91 59,82 69,96" fill-opacity="0.05" stroke-opacity="0.05" />
                  <polygon points="59,82 79,71 69,96" fill-opacity="0.04" stroke-opacity="0.04" />
                  <polygon points="79,71 90,73 82,96 69,96" fill-opacity="0.025" stroke-opacity="0.025" />
                  <polygon points="32,85 44,91 52,110 38,95" fill-opacity="0.04" stroke-opacity="0.04" />
                  <polygon points="44,91 69,96 52,110" fill-opacity="0.035" stroke-opacity="0.035" />
                  <polygon points="52,110 69,96 82,96 72,104" fill-opacity="0.02" stroke-opacity="0.02" />
                </g>
                <!-- 浅色主题：透明度阶梯反向映射（亮面更浅 0.03–0.04、过渡 0.06–0.08、暗面更实 0.11–0.13），
                     光线仍从左上打向右下，纯白底上右侧轮廓自然立住；填充色见 --emblem-ink（#0F172A） -->
                <g class="editor-pane__emblem-ink editor-pane__emblem-ink--light" fill="currentColor" stroke="currentColor" stroke-width="0.2" stroke-linejoin="round">
                  <polygon points="76.5,17.5 70,24 65.5,34.3 69,34 74.5,28.5" fill-opacity="0.03" stroke-opacity="0.03" />
                  <polygon points="76.5,17.5 82,24 74.5,28.5 73.5,36.4 69,34" fill-opacity="0.12" stroke-opacity="0.12" />
                  <polygon points="43,36 67,45 54,52" fill-opacity="0.03" stroke-opacity="0.03" />
                  <polygon points="31,47 43,36 54,52" fill-opacity="0.07" stroke-opacity="0.07" />
                  <polygon points="28,57 31,47 54,52 45,62 33,63" fill-opacity="0.08" stroke-opacity="0.08" />
                  <polygon points="45,62 54,52 62,65" fill-opacity="0.07" stroke-opacity="0.07" />
                  <polygon points="43,36 69,34 67,45" fill-opacity="0.08" stroke-opacity="0.08" />
                  <polygon points="54,52 67,45 76,58 62,65" fill-opacity="0.07" stroke-opacity="0.07" />
                  <polygon points="62,65 76,58 79,71" fill-opacity="0.12" stroke-opacity="0.12" />
                  <polygon points="69,34 84,42 76,58 67,45" fill-opacity="0.08" stroke-opacity="0.08" />
                  <polygon points="84,42 94,50 89,61 76,58" fill-opacity="0.12" stroke-opacity="0.12" />
                  <polygon points="94,50 99,65 96,74 89,61" fill-opacity="0.13" stroke-opacity="0.13" />
                  <polygon points="76,58 89,61 96,74 79,71" fill-opacity="0.13" stroke-opacity="0.13" />
                  <polygon points="35,62.8 45,62 44,91 32,85" fill-opacity="0.08" stroke-opacity="0.08" />
                  <polygon points="45,62 62,65 59,82" fill-opacity="0.035" stroke-opacity="0.035" />
                  <polygon points="62,65 79,71 59,82" fill-opacity="0.06" stroke-opacity="0.06" />
                  <polygon points="45,62 59,82 44,91" fill-opacity="0.04" stroke-opacity="0.04" />
                  <polygon points="44,91 59,82 69,96" fill-opacity="0.08" stroke-opacity="0.08" />
                  <polygon points="59,82 79,71 69,96" fill-opacity="0.11" stroke-opacity="0.11" />
                  <polygon points="79,71 90,73 82,96 69,96" fill-opacity="0.13" stroke-opacity="0.13" />
                  <polygon points="32,85 44,91 52,110 38,95" fill-opacity="0.11" stroke-opacity="0.11" />
                  <polygon points="44,91 69,96 52,110" fill-opacity="0.12" stroke-opacity="0.12" />
                  <polygon points="52,110 69,96 82,96 72,104" fill-opacity="0.13" stroke-opacity="0.13" />
                </g>
            </svg>
          </div>

          <div v-if="!isMobileLayout" class="editor-pane__keymap-list">
            <!-- 整行是 button：行本身就是动作，键位只是它的说明。容器 pointer-events: none，
                 每一行自己放行（见样式表） -->
            <button
              v-for="row in keymapRows"
              :key="row.action"
              type="button"
              class="editor-pane__keymap-row"
              @click="emit('shortcut', row.action)"
            >
              <span class="editor-pane__keymap-label">{{ row.label }}</span>
              <!-- 一个键一颗键帽，中间没有 "+"：比一串带加号的字更像键盘上的键。
                   绑被清空（值为 null）时 formatCombo 回空串、keys 为空数组，
                   那时不渲染键帽，行照旧可点 —— 空态不该因为用户清了绑定就少一行 -->
              <!-- 一个键一颗键帽，中间没有 "+"：比一串带加号的字更像键盘上的键（外框
                   形式照旧，2026-11-17 用户口径「原本的按键形式不能丢」）。键帽**里面**
                   的符号渲染跟设置页快捷键列表同一个方案（--ui-font，见样式表）——
                   等宽字体里 ⌘ ⇧ ⌥ 一枚字形都没有，逐字回退后每颗键帽大小参差。
                   绑被清空（值为 null）时 formatCombo 回空串、keys 为空数组，
                   那时不渲染键帽，行照旧可点 —— 空态不该因为用户清了绑定就少一行 -->
              <span v-if="row.keys.length" class="editor-pane__keycaps">
                <kbd
                  v-for="(key, index) in row.keys"
                  :key="index"
                  class="editor-pane__keycap"
                  :class="{ 'editor-pane__keycap--square': key.length === 1 }"
                >
                  {{ key }}
                </kbd>
              </span>
            </button>
          </div>

          <!-- 手机端空态（LAYOUT_SPEC §4.3）：隐藏所有键盘快捷键提示，改用可直接点击的大尺寸操作按钮 -->
          <div v-else class="editor-pane__mobile-actions">
            <button
              type="button"
              class="editor-pane__mobile-btn editor-pane__mobile-btn--primary"
              @click="emit('shortcut', 'new-file')"
            >
              <AppIcon name="file-plus" :size="18" aria-hidden="true" />
              <span>{{ t('app.emptyKeymapNewFile') }}</span>
            </button>
            <button
              type="button"
              class="editor-pane__mobile-btn"
              @click="emit('shortcut', 'toggle-panel')"
            >
              <AppIcon name="folder-open" :size="18" aria-hidden="true" />
              <span>{{ t('app.emptyMobileRecent') }}</span>
            </button>
          </div>

          <!-- 分屏后空出来的窗格要能收掉（根叶子不给关，所以只在叶子数 > 1 时出现）。
               2026-11-17 起「页签关光的窗格」由 editorPanes.reapEmptyPanes() 当场回收，
               走不到这一页了；这颗按钮只剩**分屏刚造出来、还没装过页签**的格子用得到。 -->
          <button
            v-if="stripEmpty && canClosePane"
            type="button"
            class="editor-pane__empty-close"
            @click="closeThisPane"
          >
            {{ t('app.closePane') }}
          </button>
        </div>
      </div>

      <!-- 生成图片的等待胶囊：画布这几百毫秒到几秒里，编辑区得有一处「还在动」的迹象。
           只盖在编辑区底部中央，不吃指针事件（这期间菜单已关、用户也不必点别处） -->
      <div v-if="showImageExporting" class="editor-pane__exporting" role="status">
        <LoadingSpinner :size="11" />
        <span>{{ t('app.imageAsk.exporting') }}</span>
      </div>
    </div>

    <!-- 状态栏说的都是活跃文件的事（行列、语言、空格数），看着合成视图时它没有意义；
         题解下要不要收掉见样式表末尾那组闸门。分屏后只给**焦点窗格**挂（见 paneFocused）——
         这也是它默认关闭的原因：没焦点的那片会连 22px 一起消失，切换焦点时正文会上下跳
         （2026-11-17 用户定，见 editorOptions 的 statusBar 注释）。 -->
    <footer v-if="paneFocused && activeNode && !viewActive" class="editor-pane__status">
      <span class="opt-file">{{ activeNode.name }}</span>
      <span class="dot opt-file"></span>
      <span class="opt-utf8">UTF-8</span>
      <span class="dot opt-utf8"></span>
      <span>{{ t('app.status.spaces', { count: settings.tabSize }) }}</span>
      <span class="grow"></span>
      <EditorSemanticStatus />
      <span v-if="selectedChars" class="picked">
        {{ t('app.status.selected', { count: selectedChars }) }}
      </span>
      <span>{{ t('app.status.cursor', { line: cursor.lineNumber, column: cursor.column }) }}</span>
      <span class="dot opt-lang"></span>
      <span class="opt-lang">{{ langLabel }}</span>
      <span class="dot"></span>
      <span :title="t('app.runAllTests')">{{ formatCombo(bindings.run) }}</span>
    </footer>

    <!-- 编辑区的右键 / 长按菜单。组件自己 Teleport 到 body，所以挂在哪一层都行 -->
    <ContextMenu
      v-if="editorMenu"
      :x="editorMenu.x"
      :y="editorMenu.y"
      :items="editorMenu.items"
      @select="onEditorMenuSelect"
      @close="closeEditorMenu"
    />

    <!-- 「生成图片」之后那一次询问：复制还是保存（设置项 codeImageAsk 关掉时不会走到这里）。
         外壳走 AppDialog —— 不用 window.confirm，原生弹窗在装成应用窗口打开时返回值不由我们掌控。 -->
    <AppDialog
      v-if="imageAsk"
      icon="image"
      size="sm"
      initial-focus=".js-primary"
      :title="t('app.imageAsk.title')"
      @close="answerImage(null)"
    >
      <p class="image-ask-desc">{{ t('app.imageAsk.desc') }}</p>

      <template #footer>
        <button type="button" class="app-dialog__btn" @click="answerImage(null)">
          {{ t('app.cancel') }}
        </button>
        <button type="button" class="app-dialog__btn" @click="answerImage('save')">
          {{ t('app.imageAsk.save') }}
        </button>
        <button
          type="button"
          class="app-dialog__btn app-dialog__btn--primary js-primary"
          @click="answerImage('copy')"
        >
          {{ t('app.imageAsk.copy') }}
        </button>
      </template>
    </AppDialog>

    <!-- 拖手柄时的放大镜：手指本身把落点附近的代码挡住了，就把**选区端点周围那一片**原尺寸
         搬到指针所在那一行的上方（iOS 的放大镜是同一个动机，只是那边会放大；这边要的是「看得见选中的是哪一处」，
         1:1 反而更好读，所以 LENS_ZOOM 是 1，见 useSelectionHandles.js）。
         横向纵向都跟着**指针**（＝端点）走，不跟指尖；且**永远在上方** —— 编辑区上方是页签栏，
         那一条允许被镜片盖住，所以没有「翻到行下方」那个分支。
         位置与镜片尺寸由 useSelectionHandles.js 算好送过来，
         内容（三层 DOM 的克隆）也由那边搬，这里只管画壳子。
         Teleport 到 body + fixed：**不能挂在 .selection-handles 里** —— 那层有 overflow: hidden
         （裁手柄盒子伸出去的部分），手指贴着编辑器上沿时镜片会被整颗裁掉。
         `monaco-editor` + 主题类名是关键：搬进来的 `.view-lines` / `.view-overlays` /
         `.cursors-layer` 靠它继承 token 与选中样式（不能开第二个 Monaco 实例，主题是全局单例）。
         ⚠️ 整条链路必须 pointer-events: none：它是编辑器 DOM 之外的元素，一旦压在手指落点上，
         Monaco 的 getTargetAtClientPoint 会命中它而返回 position: null，拖动当场卡死
         （详见 useSelectionHandles.js 文件头那条 ⚠️）。 -->
    <Teleport to="body">
      <div
        v-if="handleProbe"
        ref="magnifierEl"
        class="magnifier monaco-editor"
        :class="lensTheme"
        :style="{
          left: `${handleProbe.left}px`,
          top: `${handleProbe.top}px`,
          '--probe-lens-w': `${handleProbe.lensW}px`,
          '--probe-lens-h': `${handleProbe.lensH}px`,
          '--probe-gap': `${handleProbe.gap}px`,
        }"
        aria-hidden="true"
      >
        <div class="magnifier__lens">
          <div class="magnifier__snapshot lines-content">
            <div class="magnifier__overlays view-overlays"></div>
            <div class="magnifier__lines view-lines"></div>
            <div class="magnifier__cursors cursors-layer"></div>
            <!-- 正在拖的那两颗手柄也搬进来（否则镜片里看不出手指抓着哪一端）。
                 放在最后 = 画在最上层，与真实里 .selection-handles 压在正文之上一致。 -->
            <div class="magnifier__handles"></div>
          </div>
        </div>
        <span class="magnifier__beam"></span>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.editor-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  /* 与两套 Monaco 主题的 editor.background 保持一致，卡片才是一块完整的圆角面。
     用 --bg-editor-pane 而不是 --bg-panel：编辑区要比侧栏/输出/设置那些面板再暗一档 */
  background: var(--bg-editor-pane);
  /* 自成层叠上下文（2026-11-05 加）：窄屏的侧栏是浮在编辑区之上的抽屉（.pane--tests 的
     z-index: 30，见 App.vue），而编辑区内部有一批自带 z-index 的浮层 —— 页签组包络线
     （.editor-tabs__gline，z 101）、拖拽幽灵、生成图片的等待胶囊（z 140）、以及 Monaco
     自己的补全 / 提示浮层。编辑区不隔层，它们就与抽屉在同一个根层叠上下文里直接比数字，
     101 / 140 一律压过 30：抽屉一展开，标签组那条线（2px、贯穿整条页签栏）就横穿在
     抽屉上面（用户 2026-11-05 报的截图正是这个）。
     isolation 只做隔离、不动任何内部 z-index：编辑区在父上下文里仍是 auto（= 0），
     内部那批浮层被收进这一层后整体低于抽屉（30）与遮罩（29），该被盖住的都被盖住。
     ⚠️ 只隔离到 `.editor-pane` 为止，别上提到 `.pane--editor`：那边除了编辑区还挂着
     NotificationCenter（toast），收进去会连带改变它的层叠语义（见 App.vue 抽屉那段）。
     弹窗 / 菜单不在这里 —— 它们各自 Teleport 到 body，本来就在根层叠上下文里高于抽屉。 */
  isolation: isolate;
}

.editor-pane.is-mobile-header {
  position: relative;
}

.editor-pane__safe-probe {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: var(--mobile-safe-top, env(safe-area-inset-top, 0px));
  pointer-events: none;
  visibility: hidden;
}

.editor-pane__safe-probe-bottom {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 0;
  height: env(safe-area-inset-bottom, 0px);
  pointer-events: none;
  visibility: hidden;
}

/* 题解预览底部让出悬浮评测胶囊（仅移动端页头态） */
.editor-pane.is-mobile-header .editor-pane__preview :deep(.md-preview__body) {
  padding-bottom: calc(60px + env(safe-area-inset-bottom, 0px));
}

.editor-pane.is-mobile-header .editor-pane__bar {
  margin-top: calc(56px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
}

.editor-pane.is-mobile-header .editor-pane__empty {
  padding-top: calc(56px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
}

.editor-pane__stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
}

/* （坑口内阴影覆盖层已删，2026-11-18 06:12：--pit-shadow 连同浅色 none 那支一起撤，
   用户口径「页签栏与编辑区之间不要影」—— 接缝只靠页签栏与代码内芯的色阶分。） */

.editor-pane__host {
  position: absolute;
  inset: 0;
  /* iOS 长按会在我们自己的菜单之外再弹一份系统菜单（拷贝 / 查询 + 放大镜），两套叠在一起。
     关掉系统那份（Monaco 自己管选区，不受影响）。见 composables/useEditorMenu.js。 */
  -webkit-touch-callout: none;
}

/* 双栏：编辑器让出右半边，预览占另一半。两边各占 50% 是刻意的 ——
   这一版不做中间那条可拖的分隔线（整块工作区的分屏已经能拖了，编辑器内部再套一层
   会让人分不清拖的是哪一条） */
.editor-pane__host.is-split {
  right: 50%;
}

/* 仅预览：编辑器让位但仍按原尺寸待着，切回来即用 */
.editor-pane__host.is-hidden {
  visibility: hidden;
}

/* ------------------------------------------------------------ 触屏选区手柄 */

/* 浮层本身不吃事件，只有两颗手柄吃（否则整块编辑区都被这一层盖住）。
   overflow 同时干两件事：裁掉盒子里那点为了凑满 44px 触摸目标而伸到编辑器外的透明部分，
   以及让被裁掉的那部分**不参与命中测试**（否则它会盖住页签栏 / 状态栏上的一条）。
   圆点由 useSelectionHandles.js 夹在可视区内，不会被裁到。 */
.selection-handles {
  position: absolute;
  inset: 0;
  /* 压在编辑器正文之上；Monaco 自己的浮层（提示 / 补全，z-index 40+）与站点菜单（120）仍在上 */
  z-index: 4;
  overflow: hidden;
  pointer-events: none;
}

/* 盒子 44×44 是触摸目标的最小尺寸；**尺寸必须与 useSelectionHandles.js 的 HANDLE_BOX 一致**
   （那边读 --ui-scale 再乘上去做夹取，两边对不上手柄就会偏离选区端点）。
   圆点与杆都是伪元素画的，盒子本身透明。
   **两颗手柄的几何完全一致**：盒顶都贴「自己那一行的下沿」（起点贴选区第一行、终点贴最后一行），
   往下伸 44px，圆点贴盒顶、杆朝上接文字。所以这里不再有「朝上 / 朝下」两套规则。 */
.selection-handle {
  position: absolute;
  width: 44px;
  height: 44px;
  pointer-events: auto;
  /* 「按住再拖」三件套之一：这一层自己处理手势，别交给浏览器去滚页面 */
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

/* 拖动中把两颗手柄都设成对命中测试隐身（pointer-events: none 的元素会被
   `document.elementFromPoint` 跳过）。不这么做的话，手指移进手柄自己那 44px 的盒子时，
   Monaco 的 `getTargetAtClientPoint` 会命中手柄这个「编辑器之外的元素」而返回 position: null，
   拖动当场卡死 —— 详见 composables/useSelectionHandles.js 文件头那条 ⚠️。
   拖动本身不受影响：pointermove / pointerup 挂在 window 上，触摸另有隐式指针捕获。 */
.selection-handles.is-dragging .selection-handle {
  pointer-events: none;
}

/* 圆点：两个手柄共用一套 —— 贴盒子**顶边**（圆心在行底下方 14px = KNOB_GAP + KNOB_SIZE/2），
   杆从盒顶往上接文字。盒顶一律是「那一行的下沿」，所以两颗的摆法完全相同。
   ⚠️ 镜片里那颗是 `innerHTML` 克隆的，`data-v-*` 跟着过来，同一组选择器对克隆副本照样命中。 */
.selection-handle::before {
  content: '';
  position: absolute;
  left: 50%;
  width: 16px;
  height: 16px;
  margin-left: -8px;
  top: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
}

/* 杆：把圆点接到那一行的下沿上，不然圆点看着像凭空飘着 */
.selection-handle::after {
  content: '';
  position: absolute;
  left: 50%;
  width: 2px;
  height: 10px;
  margin-left: -1px;
  top: 0;
  background: var(--accent);
}

/* ------------------------------------------- 拖动时的放大镜胶囊 */

/* 外层只管定位：left / top 是**选区端点**的视口坐标（由 useSelectionHandles.js 算好 ——
   横向那一列、纵向那一行的顶边；跟着指针走，不跟指尖），
   translate 把「镜片 + 光束」整条的底边抬到那一行上方 —— 光束撑开的那段就是 LENS_GAP。
   **永远在上方，没有翻到行下方的分支**：编辑区上方是页签栏，那一条允许被镜片盖住；
   翻面会让镜片在拖动中忽然跳到另一行，比压住页签更难理解。
   **不加 transition**：位置每帧都在变，加了会拖出残影。
   ⚠️ pointer-events: none 必须一路继承到镜片：它是编辑器 DOM 之外的元素，压在落点上会让
   Monaco 的 getTargetAtClientPoint 返回 position: null，拖动当场卡死（同上面那两颗手柄）。
   z-index 118：压在手柄之上、也压过通知 toast（115），但仍低于菜单（120）/
   确认框（130）—— 它是拖动期间的附属指示，不该盖住任何一层可交互的东西。 */
.magnifier {
  position: fixed;
  z-index: 118;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translate(-50%, -100%);
  pointer-events: none;
  /* ⚠️ 必须显式抹掉底色。挂 `monaco-editor` 这个类是给搬进来的 DOM 认样式用的，
     但 Monaco 自己也有一条 `.monaco-editor { background-color: var(--vscode-editor-background) }`
     —— 那会给这层「定位壳」糊上一整块「镜片 + 光束」那么大的不透明底，把光束两侧的真实代码盖掉
     （实测：不加这句，手指那一行会被这块底压暗）。底色只属于镜片。 */
  background: none;
}

/* 镜片。尺寸由 JS 送来的三个变量撑开（常量只留 useSelectionHandles.js 那一份，
   这边不重复写死，见那边的 LENS_* 注释）。
   **胶囊形**：`border-radius: 999px` 在大值上恒被夹成「高的一半」，于是两端各是半个圆、
   上下两条边笔直 —— 半径不跟着宽高走，改尺寸不用同步改这个数。
   注意胶囊两端是圆的：正中间那一条（也就是选区端点所在那一行）才是满宽，
   越往上下，两侧收得越多，所以纵向别指望看到整行的开头和结尾。
   overflow: hidden 是必须的：搬进来的是**整屏宽**的内容，全靠这一层裁成一块。 */
.magnifier__lens {
  position: relative;
  width: var(--probe-lens-w);
  height: var(--probe-lens-h);
  overflow: hidden;
  border-radius: 999px;
  background: var(--probe-bg);
  border: 1px solid var(--probe-border);
  box-shadow: var(--probe-shadow);
  /* 按下即弹出来的一下；松手是直接撤（不做退场）—— 拖完立刻清干净比留个淡出更利索 */
  animation: magnifier-in 120ms ease-out;
}

/* 搬进来的内容层。三块克隆都是「整屏宽」的绝对定位层（`.view-line` 的内联 top / left
   就是内容坐标，见 useSelectionHandles.js 文件头），位移每帧由 JS 写在 transform 上。
   transform-origin **必须是 0 0**：反向位移的算式就是 `translate + 倍数 × 内容坐标`。
   lines-content / view-overlays / view-lines / cursors-layer 那几个类名是给 Monaco 的
   样式选择器用的，别删 —— `.view-line` 的绝对定位、`.cslr`、缩进参考线全靠它们命中。 */
.magnifier__snapshot {
  position: absolute;
  left: 0;
  top: 0;
  width: 100vw;
  height: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.magnifier__overlays,
.magnifier__lines,
.magnifier__cursors,
.magnifier__handles {
  position: absolute;
  left: 0;
  top: 0;
  width: 100vw;
  height: 0;
}

/* ⚠️ 搬进来的手柄必须把 pointer-events 重新钉死。
   `.selection-handle` 自己写了 `pointer-events: auto`（不写就抓不住拖动），而
   `pointer-events: none` 是**允许后代改回来**的：镜片整条链要求对命中测试隐身
   （见 useSelectionHandles.js 文件头那条 ⚠️），漏一颗手柄出来，手指落点就变成被镜片命中，
   Monaco 的 getTargetAtClientPoint 返回 position: null，拖动当场卡死。
   拖动期间真实那两颗本来就是 none（`.selection-handles.is-dragging`），这里只是照着钉一遍。 */
.magnifier__handles .selection-handle {
  pointer-events: none;
}

/* 搬过来的选中层在胶囊里没有焦点，Monaco 会按「窗口失焦」用 inactiveSelectionBackground
   （灰的）画 —— 覆盖成常亮那支，看着才和编辑器里拖选时一致。
   只能这样覆盖：Monaco 的主题是全局单例，`defineTheme` + `setTheme` 会把主编辑器一起改掉。 */
.magnifier.monaco-editor {
  --vscode-editor-inactiveSelectionBackground: var(--vscode-editor-selectionBackground);
}

/* 光束：把镜片和指针所在那一行连起来，长度就是 LENS_GAP（改这里也要同步那边；贴到视口上沿时
   会被 JS 收短，所以高度读的是变量）。**上宽下窄**的梯形 —— 镜片那头宽、行那头窄
   （多边形下边收成 38%–62%）；渐变同向：`0deg` = 零度指向上，第一档落在**下边**，
   也就是行那头最实、往镜片那头化开。两条都朝镜片「张」、朝行「收」，看着像一道从文字射向镜片的光。 */
.magnifier__beam {
  width: 18px;
  height: var(--probe-gap);
  background: linear-gradient(0deg, var(--probe-beam), transparent);
  clip-path: polygon(0 0, 100% 0, 62% 100%, 38% 100%);
}

@keyframes magnifier-in {
  from {
    opacity: 0;
    transform: scale(0.94);
  }

  to {
    opacity: 1;
    transform: scale(1);
  }
}

.editor-pane__preview {
  position: absolute;
  inset: 0;
}

.editor-pane__preview.is-split {
  left: 50%;
  border-left: 1px solid var(--border-soft);
}

/* ------------------------------------------------------------ 题解工具栏 */

.editor-pane__bar {
  flex: 0 0 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  /* 2026-10-19 由 --bg-panel-head 改为与编辑区同色（--bg-editor-pane，即 md 预览那层底色）：
     上面页签栏的选中页签也是这个色，于是「选中页签 → 工具栏 → 正文」是一条连通的同色面。
     代价是这条工具栏不再靠底色与下面的正文分开，只剩下面那根 1px --border-soft 断句。 */
  background: var(--bg-editor-pane);
  border-bottom: 1px solid var(--border-soft);
  /* 这条栏自己当查询容器：窄面板下统计与视图控件按栏宽逐档收（见文件末尾那组 @container）。
     不能挂在上层的 .editor-pane 上 —— 那会成为 Monaco fixedOverflowWidgets 的包含块。
     本栏内没有任何 fixed / absolute 后代，layout 包含不会伤到别处 */
  container: mdbar / inline-size;
}

.editor-pane__bar .grow {
  flex: 1 1 auto;
}

/* 14 颗按钮在双栏、窄屏下摆不下：这一组自己横向滚动（min-width: 0 是关键，
   否则 flex 子项的最小内容宽度会把整条工具栏撑破），右侧的字数与视图按钮不跟着滚 */
.md-tools {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
}

.md-tools::-webkit-scrollbar {
  display: none;
}

.md-tools__split {
  flex: 0 0 auto;
  width: 1px;
  height: 17px;
  margin: 0 6px;
  background: var(--border-soft);
}

/* 悬停只提亮图标与底色，不给按钮本身加边框：14 个框排一排会显得很吵 */
.md-tool {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 26px;
  border-radius: 4px;
  color: var(--text-dim);
}

:where(html.is-hoverable) .md-tool:hover {
  color: var(--text);
  background: var(--bg-control-hover);
}

/* 统计块：数字在上、单位在下（单位相对数字居中）。横向只按每列较宽的那个算，
   数字走等宽 + tabular-nums，位数变化时列宽不抖；单位回到界面字体
   （汉字与英文词本来就不需要等宽，整串套等宽只会把「chars / lines」撑宽） */
.md-stats {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--text-dim);
  white-space: nowrap;
}

.md-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  line-height: 1;
}

.md-stat__num {
  font: 400 11px/1 var(--mono-font);
  font-variant-numeric: tabular-nums;
}

.md-stat__unit {
  font: 400 var(--font-size-badge)/1 var(--ui-font);
  color: var(--text-faint);
}

/* 分隔用一个小圆点，而不是竖线：点只占一个字符宽，两侧各 3px（读起来是「一组数」，
   又不至于把两块推得太远） */
.md-stat__dot {
  flex: 0 0 auto;
  font: 400 10px/1 var(--ui-font);
  color: var(--text-faint);
}

.md-stat__dot::after {
  content: '·';
}

/* 三颗视图按钮 + 一颗全屏开关：与侧栏那颗胶囊同一套视觉语言（选中段是实心蓝），
   但它们都是可点的，所以老老实实用 <button>，不做「纯视觉元素」那套 */
.view-switch {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: var(--bg-control);
}

.view-switch__item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 24px;
  border-radius: 4px;
  color: var(--text-dim);
}

:where(html.is-hoverable) .view-switch__item:hover {
  color: var(--text);
  background: var(--bg-control-hover);
}

.view-switch__item.is-active {
  color: var(--text-on-accent);
  background: var(--accent);
}

/* 全屏开关：单独一颗，和那条三段的胶囊留出 8px（就是工具栏的 gap）区分开
   —— 它不是「第四种模式」，是叠在模式之上的一层；尺寸对齐胶囊整体高度 28px */
.view-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不参与收缩：工具栏摆不下时该由左边那组工具（.md-tools）自己横向滚动去让位。
     漏了这条，窄屏 + 110% 缩放（`cp.uiScale`）下它会被压到 min-content ——
     图标 15 + 按钮默认的左右 padding 12 = 27px，而高度仍是 30.8px，
     于是这颗按钮成了竖长方形（2026-10-31 用户报「全屏按钮不是正方形」）。 */
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: var(--text-dim);
  background: var(--bg-control);
}

:where(html.is-hoverable) .view-toggle:hover {
  color: var(--text);
  background: var(--bg-control-hover);
}

.view-toggle.is-active {
  color: var(--text-on-accent);
  background: var(--accent);
}

/* 三段胶囊在 ≤18rem 时换成的单键轮换（见下面那组容器查询）：图标即当前模式，
   提示里带模式名与键位。它不是「第四种模式」，所以没有 is-active 态 */
.view-cycle {
  display: none;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: var(--text-dim);
  background: var(--bg-control);
}

:where(html.is-hoverable) .view-cycle:hover {
  color: var(--text);
  background: var(--bg-control-hover);
}

/* 窄栏逐档收：先收间距，再缩数字，再收视图胶囊，最后收全屏。
   阈值写 rem：postcss-pxtorem 不处理 at-rule 参数，写 px 的话界面放大后
   会提前挤爆、断点却还停在原地（与状态栏那三档同一套理由）。
   触屏没有 hover，也不把数字降到 10px —— 11px 是手机上可读的下限。 */
@container mdbar (max-width: 26rem) {
  .md-stats {
    gap: 2px;
  }
}

@container mdbar (max-width: 20rem) {
  .md-stat__num {
    font-size: var(--font-size-badge);
  }
}

@media (pointer: coarse) {
  @container mdbar (max-width: 20rem) {
    .md-stat__num {
      font-size: 11px;
    }
  }
}

@container mdbar (max-width: 18rem) {
  .view-switch {
    display: none;
  }

  .view-cycle {
    display: inline-flex;
  }
}

@container mdbar (max-width: 13rem) {
  .view-toggle {
    display: none;
  }
}

/* 链接 / 图片的填写行：贴在工具栏下面，底色比工具栏深一档，像一张摊开的小卡片 */
.md-insert {
  flex: 0 0 auto;
  padding: 7px 10px;
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border-soft);
}

.md-insert__row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.md-insert__title {
  flex: 0 0 auto;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.md-insert__input {
  flex: 1 1 auto;
  min-width: 0;
  height: var(--ctrl-h);
  padding: 0 9px;
  background: var(--bg-input);
  border: 1px solid var(--border-soft);
  border-radius: 4px;
  color: var(--text);
  font-size: var(--font-size-input);
}

.md-insert__input:focus {
  border-color: var(--accent);
  outline: none;
}

/* 地址那一格给到两倍宽：显示文字通常很短，地址往往很长 */
.md-insert__input.is-url {
  flex: 2 1 auto;
}

.md-insert__btn {
  flex: 0 0 auto;
  height: var(--ctrl-h);
  padding: 0 12px;
  border-radius: 4px;
  color: var(--text);
  background: var(--bg-control);
  font-size: var(--font-size-caption);
}

:where(html.is-hoverable) .md-insert__btn:hover {
  background: var(--bg-control-hover);
}

.md-insert__btn.is-primary {
  color: var(--text-on-accent);
  background: var(--accent);
}

.md-insert__error {
  margin-top: 5px;
  color: var(--danger-text);
  font-size: 11px;
  line-height: 1.4;
}

/* ------------------------------------------------------------ 空编辑区

   2026-11-17 五改：**双层线框 + 独立键帽**。四改那版是「< / > 水印 + 三行带引导线」，
   引导线一多就像一张表，空地被看了一眼就该被忘掉，不该被当成一张表来读。
    这一版按用户给的 EmptyEditorState 重排（顶部图形 2026-12-15 换成 Acorn 剪影）：

     ┌──────────────┐      ← 72px Acorn 多切面半透明水印（23 块低透明度分面）
     │   ◆ 松果 ◆   │
     │              │
     └──────────────┘
     新建文件                ⌘  ⌥  N    ← 三个独立键帽，中间没有 "+" 也没有引导线
     显示 / 隐藏侧边栏       ⌘  B
     切换侧栏面板            ⌘  ⇧  E

   1. 顶部水印：23 块切面各自带 0.02–0.11 的极低不透明度，叠出 Acorn 的体积轮廓；
      填充/描边走 currentColor（--text），深浅主题由同一条规则自动适配，
      不再写死颜色也不再分页签明暗两支；
   2. 键帽各自独立：一个键一颗，之间只留 5px。比 `⌘ + ⌥ + N` 一串带加号更像「键盘上的键」，
      也不必在文案里管加号两边该不该有空格；
   3. 整行是一个 `<button>`，悬停铺一层极淡的底（与资源管理器行同一套语言）。
      点它 = 按那个键：两者都走 App 的 SHORTCUT_HANDLERS，结构上不可能分叉。

   ⚠️ 键帽里的字**不许写死**。用户给的那份组件里是 `'⌘' / '⌥' / 'N'` 三个字面量，本项目不能
   这么写：macOS 与非 mac 的符号不同、用户还能在设置里改键。「新建文件」尤其 —— 它绑的是
   ⌥⌘N 而不是 ⌘N（⌘N 被浏览器 UI 层吃掉、preventDefault 拦不住，见 useShortcutManager 的
   new-file 与 BROWSER_RESERVED）。所以键帽一律由 `formatCombo(bindings[action])` 拆出来
   （模板里 `row.keys`），设置里改过这里跟着变。

   与前几版一样的两条硬约束（不是审美分歧）：
   - 颜色全走变量 + color-mix，不写死十六进制：这里有十套主题、还有浅色底（lint:css 会拦）。
     剪影也不例外 —— 图形只用 currentColor，墨色在下面 `.editor-pane__emblem` 一条规则里定；
   - 容器 pointer-events: none —— 空编辑区同时是整页拖入的落点、也是右键闸门的判据
     （见 useEditorMenu「没有 model 就不弹菜单」那条）。让容器吃指针会把这两件事一起弄坏，
     所以只有每一行与「关闭窗格」按钮各自放行。 */
.editor-pane__empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  /* 自己当尺寸容器：剪影与行距按窗格短边（cqmin）缩放，分屏窄窗、手机竖屏、
     矮横屏都能跟着收，不再钉死在 72px。放在空态层而不是 .editor-pane ——
     后者挂 container-type 会让 Monaco 的 fixed 弹层错位（见状态栏那条注释） */
  container-type: size;
  /* 7vh：flex 居中再减去底部内边距的一半 → 视觉重心上移约 3.5%（光学居中，
     人眼习惯的视觉中心略高于几何中线）。用 vh 而不是固定 px —— 窗口很矮时
     它跟着一起收，不会把这块板顶出画面 */
  padding-bottom: 7vh;
  color: var(--text-faint);
  pointer-events: none;
}

/* 整块：宽度收紧到 252px（过 pxtorem 是 15.75rem，跟着界面缩放走）。行要对得齐，
   宽度就不能跟着窗格涨；252 落在 240–260 区间，左侧动作名到右侧键帽不再拉得太开，
   两列读作一组快捷键；分屏后窄窗格里它只是被 max-width 压窄，不会散架 */
.editor-pane__empty-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 252px;
  max-width: 100%;
}

/* 顶部 Acorn 水印：96px，与下面那组行留 34px 呼吸。
   图形由 23 块低透明度切面组成，每块的 fill-opacity / stroke-opacity 已在模板里写死；
   容器只提供 currentColor（--text）—— 深色主题是浮在暗面上的微光水印，浅色主题是浅灰压印，
   不再按 data-scheme 分写两支。尺寸按窗格短边（cqmin）缩放，见下一条 SVG 规则 */
.editor-pane__emblem {
  display: flex;
  margin-bottom: 34px;
  margin-bottom: clamp(20px, 4cqmin, 34px);
  color: var(--emblem-ink, var(--text));
  filter: brightness(0.92);
  transform-origin: center;
  transition:
    transform 0.2s ease,
    filter 0.2s ease;
}

/* 深色读微光水印（原透明度 0.02–0.11），浅色读反向阶梯（0.03–0.13 + #0F172A）。
   两套分面都在 DOM 里，只按 data-scheme 显隐一组 —— 不靠滤镜反转，线条粗细与体积方向各自可控 */
.editor-pane__emblem-ink--light {
  display: none;
}

:root[data-scheme='light'] .editor-pane__emblem-ink--dark {
  display: none;
}

:root[data-scheme='light'] .editor-pane__emblem-ink--light {
  display: inline;
}

.editor-pane__emblem-svg {
  display: block;
  width: 96px;
  height: 96px;
  /* 短边 12.5cqmin：桌面窗格（短边 ≥768）落到 96px 上限，常规窗口（~600）≈ 75px，
     分屏 / 手机 / 矮横屏收到下限 58px；上限 96px 与 252px 板宽保持比例。
     clamp 保住窄窗与矮横屏不溢出，同时大屏读作完整 96×96 水印 */
  width: clamp(58px, 12.5cqmin, 96px);
  height: clamp(58px, 12.5cqmin, 96px);
}

/* 拖入态：水印微微放大、亮度提一档。这是空态唯一的拖拽反馈 ——
   板上刻意不加「拖到这里」的字样：整页都是落点（见 usePageDrop 文件头），
   在编辑区里写反而把能拖的范围说小了 */
.editor-pane__empty.is-drop-active .editor-pane__emblem {
  transform: scale(1.04);
  filter: brightness(1.25);
}

/* 行间只留 2px：每行自己有 7px 的内边距，行距靠它撑；再给 gap 就散了 */
.editor-pane__keymap-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
}

/* 一行 = 一个动作。button 的默认外观全部清掉，只留排版；pointer-events: auto 是必须的 ——
   容器整体 none（见文件头），不在这里放行就点不动。
   padding 左右 12px 让悬停那块底比文字宽一点（像资源管理器的行），底色只在悬停时出现，
   平时它就是一排字。
   color 定在 45%（深色约 rgba(226,232,240,0.45)）：比键帽（30%）亮一档，
   动作名是这一行先被读到的层级，同时仍低于正文不抢眼；悬停才提到 62%，与键帽一起亮。 */
.editor-pane__keymap-row {
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 12px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: color-mix(in srgb, var(--text) 45%, transparent);
  font: inherit;
  font-size: 13px;
  letter-spacing: 0.02em;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

:where(html.is-hoverable) .editor-pane__keymap-row:hover {
  background: color-mix(in srgb, var(--text) 6%, transparent);
  color: color-mix(in srgb, var(--text) 62%, transparent);
}

/* 悬停时键帽跟着一起亮，但比动作名再亮一档：整行是一个动作，
   视线要顺着右边「怎么按」落下去 */
:where(html.is-hoverable) .editor-pane__keymap-row:hover .editor-pane__keycap {
  border-color: color-mix(in srgb, var(--text) 22%, transparent);
  color: color-mix(in srgb, var(--text) 54%, transparent);
}

/* 键盘可达：这块板上每一行都是动作，焦点环必须有
   （button 的默认 outline 在深色底上几乎看不见，显式换成主题色；
   offset 取 2px —— 行本身有 12px 内距，不会压到邻行） */
.editor-pane__keymap-row:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.editor-pane__keymap-label {
  flex-shrink: 0;
}

/* 键帽组：靠 5px 间距自然分隔，不再用 "+" 号串起来 */
.editor-pane__keycaps {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 5px;
}

/* 独立哑光键帽：22px 高、最小 22px 宽。立体感只靠两笔 —— 底色比面板亮一档、下沿 1.5px 实边充当厚度；这个尺寸下加投影
   只会糊成一团灰。圆角取 4px：§1.A 只有 10 / 6 / 4 三档，5px 会是第四个值。
   字体方案照设置页快捷键列表走（`--ui-font` 12px，2026-11-17）：等宽字体里
   ⌘ / ⌥ / ⇧ / ⌃ / ⌫ 一枚字形都没有，浏览器按字符逐个回退，符号比字母小一圈、
   `⇧` 更是细长空心箭头，整块板大小参差（用户口径「大小不一、Shift 有问题」）；
   macOS 的系统字体把这几个修饰键当**一族**字形设计，同字号下大小粗细天然对齐。
   字重 500：12px 的 ui-font 在 30% 墨色下偏细，抬半档才与 13px 的动作名同色阶。
   内容来自 formatCombo，与设置面板 / 右键菜单右列永远同一套符号 */
.editor-pane__keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border: 1px solid color-mix(in srgb, var(--text) 12%, transparent);
  border-bottom-width: 1.5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text) 5%, transparent);
  color: color-mix(in srgb, var(--text) 30%, transparent);
  font-family: var(--ui-font);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  transition:
    color 0.15s ease,
    border-color 0.15s ease;
}

/* 单字符键（⌘ ⌥ ⇧ ⌃ ⌫ N B E , …）钉成 22px 方帽：min-width 只兜下限，
   `⌘` 这类字形本身比 22 宽、`,` 又贴着下限，同一块板上帽子就有了两档宽度
   （2026-11-17 用户口径「这几个框都不等宽」）。钉死之后一颗键帽 = 一格键，
   横竖都对齐。多字符的词帽（Ctrl / Space / Esc / Enter …）**不走这条** ——
   它们比方块宽是键盘上本来的样子，硬裁会切字，仍靠基类的 min-width + padding 自适应。 */
.editor-pane__keycap--square {
  width: 22px;
  padding: 0;
}

/* 手机端空态操作按钮组（LAYOUT_SPEC §4.3）：大尺寸触控热区 >= 44px */
.editor-pane__mobile-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  padding: 0 8px;
  box-sizing: border-box;
}

.editor-pane__mobile-btn {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: max(44px, var(--ctrl-h));
  padding: 10px 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-control);
  color: var(--text);
  font-family: var(--ui-font);
  font-size: var(--font-size-body);
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.editor-pane__mobile-btn--primary {
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg-control));
  color: var(--text);
}

.editor-pane__mobile-btn:active {
  background: var(--bg-control-hover);
}

.editor-pane__mobile-btn--primary:active {
  background: color-mix(in srgb, var(--accent) 24%, var(--bg-control));
}

.editor-pane__mobile-btn:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}


/* 空窗格上那枚「关闭窗格」：容器整体 pointer-events: none，只有这颗按钮单独放行。
   它挂在整块最下面（块是 column + center，所以自己就居中），
   上边距比行间那 2px 松得多 —— 它不是这块板里的一行动作，得离远一点 */
.editor-pane__empty-close {
  pointer-events: auto;
  align-self: center;
  margin-top: 18px;
  padding: 4px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-dim);
  font-size: 12px;
  cursor: pointer;
}

:where(html.is-hoverable) .editor-pane__empty-close:hover {
  color: var(--text);
  border-color: var(--border);
}

/* 「生成图片」的局部等待：一枚贴底居中、跟着通知同一套玻璃质感的淡胶囊。
   z-index 140 只在编辑区内部比较（`.editor-pane` 已 `isolation: isolate`）；对编辑区外的
   toast（115）来说整个编辑区是一层 auto，胶囊仍在它之下 —— 两条同时出现时先读结果，不读等待。
   pointer-events: none：它不该拦住下面 Monaco 的任何一次点击（渲染期间也允许继续编辑，
   导出的本来就是点下那一刻的内容）。 */
.editor-pane__exporting {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 140;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--toast-bg);
  /* 只写标准属性：成对写前缀会被 Lightning CSS 只留前缀、Chrome 141+ 又不认前缀（见 CountdownCard） */
  backdrop-filter: blur(10px);
  box-shadow: var(--toast-shadow);
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
}

.editor-pane__status {
  flex: 0 0 22px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 12px;
  font-size: 11.5px;
  color: var(--statusbar-text);
  background: var(--statusbar-bg);
  /* 状态栏自身当容器：窄到放不下时由下面的 @container 逐项摘掉信息。
     不能挂在上层的 .editor-pane 上 —— container-type 带 layout 包含，
     会让它成为 position: fixed 后代的包含块，Monaco 的 fixedOverflowWidgets
     弹出的建议框就会错位。另外收住横向溢出，免得挤不下的部分画到面板外面 */
  container-type: inline-size;
  overflow: hidden;
}

/* 各项按内容宽度定死且不换行：默认的 flex-shrink: 1 会把「行 1，列 1」折成两行、
   把中文压成竖排，这就是「挤在一起」的成因。宽度不够时交给 @container 摘掉整项，
   留下来的项内部始终单行 */
.editor-pane__status > span {
  flex: 0 0 auto;
  white-space: nowrap;
}

.editor-pane__status .grow {
  flex: 1 1 auto;
}

.editor-pane__status .dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.5;
}

/* 「已选中 N 字符」比其它项亮一档就够：这里原先还加了 550 字重，
   压在这条浅蓝字上会突然跳出来（2026-11-01 用户反馈）。保持常规字重，
   只靠 --text-on-accent 这一点提亮区分 */
.editor-pane__status .picked {
  color: var(--text-on-accent);
}

/* 由窄到宽逐项隐藏：UTF-8 是常量、文件名在页签栏已经有一份，先摘这两项，
   再窄才轮到语言。每一项都连着身后的分隔点一起隐藏，避免留下孤零零一个圆点
   （opt-lang 的那颗点在前，所以跟着自己走）。阈值按无选中文本时的实测宽度取整，
   改字号或增删状态栏项后要重新量。
   阈值写成 rem 是为了全局缩放：postcss-pxtorem 不处理 at-rule 参数（见 vite.config.js），
   写成 px 的话界面放大后状态栏会提前挤爆，断点却还停在原地。 */
@container (max-width: 22.5rem) {
  .editor-pane__status .opt-utf8 {
    display: none;
  }
}

@container (max-width: 19.375rem) {
  .editor-pane__status .opt-file {
    display: none;
  }
}

@container (max-width: 15.625rem) {
  .editor-pane__status .opt-lang {
    display: none;
  }
}

/* 状态栏的四道闸门，统一放在这里 —— 都是「这 22px 此刻不值得占」，就不必分两种写法 */

/* 1) 题解（.md）下恒收掉：这条栏说的全是代码的事（判题语言 / 缩进宽度 / 行列），
   写题解时纯属噪音，而且它是一整条实心蓝，压在一屏散文底下太抢眼 */
.editor-pane.is-md .editor-pane__status {
  display: none;
}

/* 2) 设置里关掉了（默认开）。这一项不进 Monaco，只是面板自己的偏好 */
.editor-pane.is-status-off .editor-pane__status {
  display: none;
}

/* 3) / 4) 视口矮下去也收掉：矮视口下编辑区高度更值钱。这两道各管一半，不冲突：
   @media 看的是布局视口，桌面拖窗、Android 键盘都会缩它；
   .app.is-short 由 useMobileKeyboard 按 visualViewport 写，专管 iOS 键盘那种
   只缩可视视口、布局视口一动不动的情况。
   写 479 而不是 480：口径是「高度**小于** 480」，与 JS 那边的 `< 480` 等价 */
@media (max-height: 479px) {
  .editor-pane__status {
    display: none;
  }
}

.app.is-short .editor-pane__status {
  display: none;
}

/* ---------------------------------------------------------------- 生成图片：复制还是保存
   外壳 / 标题 / 按钮都在 AppDialog（含 base.css 的 .app-dialog__btn），这里只剩说明文字。 */
.image-ask-desc {
  margin: 0;
}
</style>
