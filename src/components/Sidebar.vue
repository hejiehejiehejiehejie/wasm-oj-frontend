<script setup>
/**
 * Sidebar —— 统一侧边栏外壳：页头（面板切换 + 各面板的上下文动作）+ 内容区两个面板
 * （具名插槽由 App.vue 填入 FileExplorer / TestPanel）。
 *
 * 页头只有一份（2026-10-11 重构）：切换器曾经渲染在两个面板各自的页头里、靠 v-show
 * 藏一个来「看起来只有一份」，代价是滑动动画只能用 keyframes 假装、两份 DOM 要防
 * 首屏误播。现在切换器上提到这里、全站单实例，滑动是真实的 transform 过渡；
 * 右侧的上下文动作区（新建文件/文件夹、verdict + 耗时）仍归各面板所有 ——
 * 它们经 Teleport 投进 #sidebar-context，只投当前激活的那一份。
 *
 * 两个面板都用 v-show 切换（不是 v-if）：文件树的展开态、评测样例里用户手写的输入
 * 与卡片折叠态都挂在 DOM 上，不能因切换而销毁重建。
 *
 * 页签状态与持久化都留在这里，经 provide 下发给页头里的切换组件与两个面板。
 * 宽度与显隐不在这里管：外层 .pane--tests 作为一个整体参与与 Monaco 的分屏拖拽
 * （见 App.vue 的 .splitter 与 measureLimits）。
 */
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import SidebarSwitcher from './SidebarSwitcher.vue'
import ContextMenu from './ContextMenu.vue'
import { t } from '../i18n/index.js'
import { isTouchPointer } from '../composables/useMobileKeyboard.js'
import { usePersistentRef } from '../composables/usePersistentRef.js'
import { uiScale } from '../composables/useUiScale.js'
import { countdown } from '../services/countdown.js'
import { flipPanelPosition, layoutMode } from '../services/shellSettings.js'
import {
  closeSettingsTab,
  codeforcesTab,
  openSettingsTab,
  settingsTab,
} from '../services/editorViews.js'
import { closeTestsPane, hasTestsPane } from '../services/editorPanes.js'
import { activeLanguage } from '../services/vfs/workspaceStore.js'

// 侧栏停靠在哪一侧（'left' / 'right'，状态归 services/shellSettings.js，由 App 透传进来）。
// 本组件只拿它算一件事：窄屏底部那颗「收起侧栏」的箭头朝哪边（见下面的 collapseEntry）。
const props = defineProps({
  panelPosition: { type: String, default: 'left' },
})

// 收起侧栏：窄屏底部那条上那颗箭头按钮。动作本身不在本组件（折叠是 App 的 togglePanel ——
// 宽度、动画、View Transitions 全在那儿），这里只派发出去，与拖分隔条到边界走的是同一条路。
const emit = defineEmits(['collapse'])

// 侧边栏里的两个面板。数组顺序就是页头胶囊里两段的顺序。
// 只存 key：翻译必须发生在渲染那一刻（见 i18n 的调用纪律），下面的两个 computed 负责 t()。
// labelKey 是全称（title / aria-label 用），shortLabelKey 是胶囊段位上图标旁的短标签。
// iconActive 是「这一栏正开着」时的图标（可选，2026-11-12 加）：资源管理器开着一枚
// 掀盖的文件夹（Lucide `folder-open`），与组件那颗的 grid / grid-open 是同一套语言。
// ⚠️ 折叠态那条图标栏（ActivityBar）**不吃** iconActive：那时侧栏整个收着、面板并没有
// 打开，它照旧画合着的 folder —— 见 SidebarSwitcher 里选图标那一处。
const PANEL_TABS = [
  {
    id: 'explorer',
    labelKey: 'app.sidebar.explorer',
    shortLabelKey: 'app.sidebar.explorerShort',
    icon: 'files',
    iconActive: 'folder-open',
  },
  {
    id: 'tests',
    labelKey: 'app.sidebar.tests',
    shortLabelKey: 'app.sidebar.testsShort',
    icon: 'cases',
  },
]

/** 给一个页签补上当前语言的显示名（全称 + 短标签） */
const withLabel = (tab) => ({
  ...tab,
  label: t(tab.labelKey),
  shortLabel: t(tab.shortLabelKey),
})

// 当前页签：默认落在资源管理器，与改动前的默认视觉一致
const activeTab = usePersistentRef('cp.sidebarTab', 'explorer')
// 存档里可能是旧值 / 脏值：认不出来就退回默认页签，免得两个面板被一起藏掉
if (!PANEL_TABS.some((tab) => tab.id === activeTab.value)) activeTab.value = 'explorer'

const isDesktopWide = computed(() => layoutMode.value === 'desktop-wide')

// 评测岛在编辑区里时（全站单活），侧栏由「资源管理器」独占。这里要分开两个概念：
//   · availableTabs —— **能切换**的面板（动作路由：toggle / 快捷键 / showPanel 的兜底）；
//   · panels         —— 页头**要画**的面板，永远是两段；评测那段标 `detached`，
//                       表达「它不是另一个待选页签，而是在编辑区里」。
const testsDocked = computed(() => isDesktopWide.value && hasTestsPane())

const availableTabs = computed(() =>
  testsDocked.value ? PANEL_TABS.filter((tab) => tab.id !== 'tests') : PANEL_TABS,
)

watch(
  testsDocked,
  (docked) => {
    if (docked && activeTab.value === 'tests') activeTab.value = 'explorer'
  },
  // immediate：冷启动就带着岛（布局是恢复出来的）时，存档里的 tests 页签要当场让位，
  // 否则会落进「文件面板藏着、评测面板又没挂载」的空白侧栏。
  { immediate: true },
)

// 页头胶囊（定稿形态见 SidebarSwitcher 头注释）：两段并排、当前段填亮，
// 整枚是一颗 toggle 按钮 —— 点轨道上任意位置都翻到另一个面板。
const panels = computed(() =>
  PANEL_TABS.map((tab) => ({
    ...withLabel(tab),
    active: tab.id === activeTab.value,
    detached: tab.id === 'tests' && testsDocked.value,
    blocked: tab.id === 'tests' && layoutMode.value === 'mobile' && !activeLanguage.value,
    iconActive: tab.iconActive ?? tab.icon,
  })),
)

// 胶囊上要写的是「将要去的那一个」：整枚是一个动作按钮，文案得说清点下去会去哪
const targetPanel = computed(() =>
  withLabel(availableTabs.value.find((tab) => tab.id !== activeTab.value) ?? availableTabs.value[0]),
)

const pillTitle = computed(() =>
  testsDocked.value
    ? t('app.sidebar.dockTests')
    : t('app.sidebar.switchTo', { panel: targetPanel.value.label }),
)

function togglePanel() {
  // 外置态：胶囊整枚就是「把评测收回来」，不存在「翻到另一页」——那一页此刻没有挂载
  if (testsDocked.value) {
    dockTestsPanel()
    return
  }
  // 只有两个面板时就是「另一个」；写成 find 是为了数组真变长时也不会错得很离谱
  const next = availableTabs.value.find((tab) => tab.id !== activeTab.value)
  if (!next) return
  activeTab.value = next.id
}

/**
 * 把编辑区里的评测岛收回侧栏，并把侧栏翻到评测页。
 *
 * `closeTestsPane()` 是同步改树的：树一变，App 那个 `v-if="!testsPaneOpen"` 的 #tests
 * 槽与下面的 v-show 会在**同一次渲染**里对齐，不会先亮出一块空面板。
 * 关不掉（理论上到不了）就什么都不做 —— 不能留一个 activeTab='tests' 的空侧栏。
 */
function dockTestsPanel() {
  if (!closeTestsPane()) return
  activeTab.value = 'tests'
}

function toggleSettings() {
  // 再点一次＝收起设置，回到刚才那个代码文件（与顶栏那颗齿轮的旧行为一致）
  settingsTab.active ? closeSettingsTab() : openSettingsTab()
}

// 设置那颗整条做成一个 computed 对象：属性跟着 settingsTab 走，
// 下发给子组件后在模板里直接写 settings.active 就行（不用 .value）
const settingsEntry = computed(() => ({
  icon: 'gear',
  label: t('app.settings'),
  active: settingsTab.active,
}))

// 「组件」那颗（2026-10-20 起是这个身份）：点它弹出组件菜单（ComponentsMenu），
// 菜单里是 Codeforces 与倒计时并排的两格（2026-11-14 起不分「类」了，抬头只写「组件」）。
// 按钮不再跟着 cfReady 显隐（过去叫 Codeforces 那颗时是「没下载就不渲染」）：
// 工具那一类与 Codeforces 装没装无关，卸载了模块照样要有入口。
// 开着任一组件（Codeforces 页签或倒计时卡）时填亮，与齿轮「填亮＝开着」同一种语言。
const componentsEntry = computed(() => ({
  icon: 'grid',
  label: t('components.menu.title'),
  active: codeforcesTab.active || countdown.open,
}))

// 「收起侧栏」那颗（2026-10-13 加，只出现在窄屏的底部那条上）：
// 箭头指向**侧栏收走的方向** —— 停在左朝左（←）、停在右朝右（→），位置也贴那一侧的外端，
// 所以「箭头指哪、按钮就在哪、点下去就往哪收」三者一致。它与折叠后那条图标栏是互补的：
// 展开态从这里收起来，折叠态在图标栏上点回来。
const collapseEntry = computed(() => ({
  icon: props.panelPosition === 'right' ? 'chevron-right' : 'chevron-left',
  side: props.panelPosition === 'right' ? 'right' : 'left',
  label: t('app.sidebar.collapse'),
  toggle: () => emit('collapse'),
}))

// ------------------------------------------------------------ 页头右键菜单（2026-11-19 加）
/**
 * 页头右键＝折叠态那条图标栏右键菜单里的「侧边栏移到左/右侧」这一项（用户口径）。
 *
 * 判据与 ActivityBar 的 onBarContextMenu 完全一致：**窄屏 / 触屏不接管**。
 * 窄屏页头是 display: contents、左簇已经沉到侧栏底部，没有桌面意义上的「页头」；
 * 触屏长按同样会派发 contextmenu，放开会让长按页头冒出一份桌面菜单。
 * 这两种情况直接 return（不 preventDefault），交给全局那条兜底。
 */
const headMenuAt = ref(null)

function onHeadContextMenu(event) {
  if (!isDesktopWide.value || isTouchPointer()) return
  event.preventDefault()
  headMenuAt.value = { x: event.clientX, y: event.clientY }
}

// 动作项写「移到另一侧」而不是「当前在哪侧」—— 与 ActivityBar 的 barMenuItems 同一套文案
const headMenuItems = computed(() => [
  {
    id: 'flip-side',
    label: t(props.panelPosition === 'right' ? 'components.bar.moveLeft' : 'components.bar.moveRight'),
  },
])

function onHeadMenuSelect(id) {
  headMenuAt.value = null
  if (id === 'flip-side') flipPanelPosition()
}

// ------------------------------------------------------------ 页头的两种自适应
const rootEl = ref(null)

// ① 两档紧凑：判定文案先收、胶囊段位标签后收（2026-11-01 用户要求「异步收窄」）。
//   - verdictCompact（< 400 逻辑 px）：评测面板页头的「全部 AC / n/m AC」先换短文案
//     （去掉「 AC」后缀，见 TestPanel 的 verdict），这一档先省下 ~25px；
//   - compact：胶囊段位再收起文字标签、退回纯图标 —— 带标签那一份**实测**，右侧上下文
//     动作区按**常规内容的固定预留**估（理由与取值见下）。
//   两档分开而不是共用一条：一起收的话，页头会在同一档宽度上「整排缩一下」。
//
//   分界线怎么算（2026-11-20 用户问「是不是太宽、还有很大空间」）：
//     sidebarW ≥ 左内边距 4 + 带标签的切换器 208 + 右内边距 8 + 预留 76 ≈ 296
//   （预留 76 里已经含两簇间距 8 与常规内容 61~67；判据就是「页头右沿 − 切换器右沿 ≥ 76」。）
//   之前预留取 120（「耗时 + 判定」最宽那一档），于是 344 才放行、而平时右侧只占 54~67，
//   中间那一大段就白留了。现在按**常驻内容**取值：资源管理器两颗图标钮 54、评测的
//   「无测试用例 / 0/2 AC」61~67 —— 76 刚好盖住（再小会在两个面板之间出现几像素的翻面带），
//   随 uiScale 缩放（与 verdictCompact 的 400 同口径）。跑完带耗时的结论会到 98 左右，
//   真放不下时页头先折行，由下面的单向收合接住；不会为了它把整条线抬到三百四十多。
//
//   稳定性怎么保（2026-11-20 用户两次报「胶囊换来换去」）：
//   - **不观察 #sidebar-context**。那簇宽度跟着文件和运行结果变；只在侧栏宽度变了时完整
//     重判（含「弹回带标签」），页头自己折行（= 内容真放不下）时只许收、不许弹。
//     于是内容变化最多让标签收一次，绝不会来回翻。
//
//   两条滞回（hysteresis）：折了立刻收；回弹平时要多留 8px（`slack >= 16` = 两簇间距 8 +
//   呼吸 8），中间这一档维持现状，免得拖分隔条压在临界点上抖。侧栏正在**变宽**时按 0 放行
//   （见 onMounted 的 judge）：挂载那一帧宽度从 0 长上来，不给这条出口会把临界宽度锁死。
//   （slack 是「带标签时」两簇之间的空当；收到最紧时它就是那条 gap = 8。）
//
//   用 ResizeObserver 而不用 @container：页头里有 fixed 定位的浮层（SettingsMenu），
//   container-type 附带的 layout containment 会把它的定位基准从视口改到页头。
const compact = ref(false)
const verdictCompact = ref(false)
const headEl = ref(null)
const switcherRef = ref(null)
let compactObserver = null

/**
 * 右侧上下文动作区在**判据里**占的宽度（逻辑 px，随 uiScale 缩放）。
 * 76 = 两个面板的常规内容（资源管理器 54 / 评测 61~67）留一点余量 —— 再小就会在
 * 两个面板之间出现几像素的翻面带（一侧放得下、另一侧差 2~3px）。
 * 别按最坏文案（带耗时的 98+）取：那条会把分界线抬到 340 多，平时白留一大截
 * （2026-11-20 用户报）；真放不下由「折行只收不弹」那条兜住，不会来回翻。
 */
const CONTEXT_RESERVE = 76

/** 页头「带标签」时还放得下吗；顺便回一段左右余量给滞回用 */
function headFitWithLabels() {
  const head = headEl.value
  // 窄屏页头是 display: contents（没有自己的盒子），那一档不吃 compact —— 底栏另有判据
  if (!head || head.getClientRects().length === 0) return null
  const ctx = head.querySelector('.sidebar__context')
  if (!ctx) return null

  // 直接读切换器在展开态下的理论总宽，不再临时摘掉 .is-compact 强刷布局，
  // 否则段位正在播放的 200ms 宽度过渡会被同步掐断、且 t=0 读到的仍是紧凑旧宽。
  const expandedNavW = switcherRef.value?.labeledWidth?.() ?? 0
  if (expandedNavW <= 0) return null

  const headBox = head.getBoundingClientRect()
  const headStyle = getComputedStyle(head)
  const headPadLeft = Number.parseFloat(headStyle.paddingLeft) || 0
  const headPadRight = Number.parseFloat(headStyle.paddingRight) || 0
  const headGap = Number.parseFloat(headStyle.columnGap) || 0
  const headContentW = headBox.width - headPadLeft - headPadRight
  const ctxW = ctx.getBoundingClientRect().width

  // 按固定预留算余量，此刻是哪个面板、结论文案多长都不影响判据（见上面 ①）
  const slack = headContentW - expandedNavW - CONTEXT_RESERVE * uiScale.value
  // 实际右侧内容在展开态下是否会挤出单行（等价于原先临时摘类后量 ctxBox.top >= navBox.bottom）
  const wrapped = slack < 0 || expandedNavW + headGap + ctxW > headContentW + 0.5
  return { wrapped, slack }
}

// ② 滚动显影：列表没滚动时页头与正文一色（2026-10-04「透明页头」的定稿不变）；
//   一旦内容滚动，页头下沿浮出 1px 发丝线，交代「内容正从页头底下穿过」。
const headScrolled = ref(false)
const scrollCleanups = []

/** 读当前激活面板的滚动容器：scrollTop > 0 就给页头描边 */
function syncHeadScrolled() {
  const selector = activeTab.value === 'explorer' ? '.explorer__tree' : '.cases'
  const scroller = rootEl.value?.querySelector(selector)
  headScrolled.value = (scroller?.scrollTop ?? 0) > 0
}

// 切面板后按新面板的滚动位置重算（两个面板的 scrollTop 各自独立）
watch(activeTab, syncHeadScrolled)

onMounted(() => {
  // 两个面板都常驻 DOM（v-show），两个滚动容器这时都已存在
  for (const selector of ['.explorer__tree', '.cases']) {
    const scroller = rootEl.value?.querySelector(selector)
    if (!scroller) continue
    scroller.addEventListener('scroll', syncHeadScrolled, { passive: true })
    scrollCleanups.push(() => scroller.removeEventListener('scroll', syncHeadScrolled))
  }
  syncHeadScrolled()

  /**
   * @param {boolean} allowExpand 是否允许「弹回带标签」。只有侧栏宽度真的变了才允许 ——
   *   内容变宽 / 页头折行触发的这一轮只许收（内容回瘦时不跟着弹，否则切文件就来回翻）。
   * @param {number} expandAt 回弹需要的余量：平常留 16px 呼吸带；侧栏正在**变宽**时
   *   按 0 放行 —— 挂载那一帧宽度是从 0 长上来的，不给这条出口的话，临界宽度会被
   *   一次「窄宽度下的提前收合」永久锁在图标档（同一个宽度、刷新两次结果不一样）。
   */
  const judge = (allowExpand = true, expandAt = 16) => {
    const width = rootEl.value?.getBoundingClientRect().width ?? 0
    // 阈值是逻辑尺寸，要随 uiScale 走（与 useUiScale 的 px() 同口径）
    verdictCompact.value = width > 0 && width < 400 * uiScale.value
    const fit = headFitWithLabels()
    if (!fit) return
    if (fit.wrapped) compact.value = true
    else if (allowExpand && fit.slack >= expandAt) compact.value = false
    // 夹在中间就维持现状：这一条就是滞回带，别改成 else compact = false
  }
  // 盯两处：侧栏宽度（rootEl，完整重判）与页头自身高度（headEl，只用来兜底折行）。
  // **不观察 .sidebar__context**：那簇宽度跟着文件 / 运行结果变，一观察就等于把内容
  // 放回判据，胶囊会随切文件来回翻（见上面 ①）。
  let lastWidth = 0
  compactObserver = new ResizeObserver((entries) => {
    const width = rootEl.value?.getBoundingClientRect().width ?? 0
    const widthChanged = entries.some((entry) => entry.target === rootEl.value)
    const grew = widthChanged && width > lastWidth + 0.5
    if (widthChanged) lastWidth = width
    judge(widthChanged, grew ? 0 : 16)
  })
  if (rootEl.value) {
    compactObserver.observe(rootEl.value)
    if (headEl.value) compactObserver.observe(headEl.value)
  }
  judge()
})

onBeforeUnmount(() => {
  scrollCleanups.forEach((cleanup) => cleanup())
  compactObserver?.disconnect()
})

provide('sidebarTabs', {
  panels,
  targetPanel,
  pillTitle,
  testsDocked,
  togglePanel,
  settings: settingsEntry,
  toggleSettings,
  components: componentsEntry,
  collapse: collapseEntry,
  // 两个面板拿它判「是不是该我把上下文动作投进页头」；切换器拿它判要不要收起文字标签
  activeTab,
  compact,
  // 评测面板专用：verdict 换短文案的阈值比胶囊标签的更宽（见上面 ① 的说明）
  verdictCompact,
})

// 供父组件从外部切到指定面板（如 App.vue 在开跑时要把「评测样例」亮出来）。
// 状态与持久化仍只在这一处，这里只是多一个入口，不让父组件自己存一份
function showPanel(id) {
  // 评测岛在编辑区时点「评测」（折叠态活动栏、拖回入口都走这里）＝ 把它收回来，
  // 而不是切到一个此刻没有挂载的页签。availableTabs 在这条分支之后才会放行。
  if (id === 'tests' && testsDocked.value) {
    dockTestsPanel()
    return
  }
  if (availableTabs.value.some((tab) => tab.id === id)) activeTab.value = id
}

/**
 * 快捷键（Mod+Shift+E）的「翻到另一个面板」：只在 availableTabs 里翻。
 * 不外置时它与 togglePanel 完全等价；外置时**是 no-op** —— 快捷键不该顺手把
 * 评测岛收回来，那是胶囊那一颗有明确文案与视觉的动作。
 */
function switchAvailablePanel() {
  const next = availableTabs.value.find((tab) => tab.id !== activeTab.value)
  if (next) activeTab.value = next.id
}

defineExpose({
  showPanel,
  // 供快捷键用（App.vue 的 switch-panel）：走的仍是「翻到另一个面板」这一条，
  // 只是在外置态下不把评测算进可翻的那一组（见 switchAvailablePanel 的注释）。
  // 动画与持久化照旧一致，不会出现「键盘切过去没动画」这种两套行为。
  switchPanel: switchAvailablePanel,
  // 供折叠态那条图标栏用（ActivityBar）：它要画「有哪两个面板、我停在哪一个、
  // 哪一个外置在编辑区（detached）」，但它不是本组件的子组件（是工作区的兄弟节点），
  // inject 够不到这里的 provide，所以由 App 把这份（已翻译、带 active / detached 的）
  // 表透传过去，状态仍只有这里一份
  panels,
})
</script>

<template>
  <div ref="rootEl" class="sidebar" :class="{ 'is-tests-active': activeTab === 'tests' }">
    <!-- Sidebar 仅专注服务 desktop-wide（desktop-narrow 与 mobile 已统一由 NarrowFileWorkbench 承载） -->
    <header
      ref="headEl"
      class="sidebar__head"
      :class="{ 'is-scrolled': headScrolled }"
      @contextmenu="onHeadContextMenu"
    >
      <div class="sidebar__switcher"><SidebarSwitcher ref="switcherRef" /></div>
      <span id="sidebar-context" class="sidebar__context"></span>
    </header>

    <div class="sidebar__body">
      <div
        v-show="activeTab === 'explorer'"
        class="sidebar__panel"
        data-panel="explorer"
      >
        <slot name="explorer" />
      </div>
      <div
        v-if="isDesktopWide"
        v-show="activeTab === 'tests'"
        class="sidebar__panel"
        data-panel="tests"
      >
        <slot name="tests" />
      </div>
    </div>

    <!-- 页头右键菜单（自己 Teleport 到 body，挂在这里只为就近读状态） -->
    <ContextMenu
      v-if="headMenuAt"
      :x="headMenuAt.x"
      :y="headMenuAt.y"
      :items="headMenuItems"
      @select="onHeadMenuSelect"
      @close="headMenuAt = null"
    />
  </div>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  contain: layout style;
  /* 2026-12-01 路线二：侧栏底色统一由外层 .pane--tests 的 --bg-sidebar 决定，
     这里留 transparent —— 宽屏开微光时那层是 74% Alpha，内层再铺一遍实底就会
     把光完全盖住。窄屏覆盖抽屉仍由 .pane--tests 的 --bg-sidebar-solid 保证 100% 实底。 */
  background: transparent;
}

/* ---------------------------------------------------------------- 页头
   不铺底纹（2026-10-04 定稿不变）：侧栏展开后它是整栏最上一条，整块侧栏从头到尾
   一个色，胶囊自己浮在上面。底边那 1px 留给滚动显影 —— 常时透明、不占视觉，
   列表一滚动才描成发丝线（.is-scrolled），所以常态高度仍是 35px 不抖动。
   2026-12-06（方案一）：宽屏页头锁死单行 35px（flex-wrap: nowrap + overflow: hidden）。
   胶囊从带标签收成纯图标有 200ms 宽度过渡，原先留 flex-wrap: wrap 会在这 200ms 中间态里
   把右侧 verdict 挤到第二行（35 → 52 → 35 闪一下）；现在 verdict 已收成纯圆环，收完标签后
   宽屏侧栏稳态下永不超行，锁死单行彻底消除高度抖动并完整保留 200ms 收展动画。 */
.sidebar__head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 8px;
  box-sizing: border-box;
  min-height: max(35px, calc(var(--ctrl-h) + 6px));
  padding: 3px 8px 3px 4px;
  overflow: hidden;
  background: transparent;
  border-bottom: 1px solid transparent;
  transition: border-color 0.15s ease;
}

.sidebar__head.is-scrolled {
  border-bottom-color: var(--border-soft);
}

/* 页头左侧那一块（面板胶囊 + 抽题 + 齿轮）的壳。宽屏下允许在胶囊 200ms 收缩过渡期里
   由胶囊段位吸收多余挤压（下限仍是纯图标宽），避免左侧把右侧 verdict 顶偏或顶出边界；
   窄屏下这一整块要沉到侧栏底部（见下面的窄屏段），所以单独包一层。 */
.sidebar__switcher {
  display: flex;
  flex: 0 1 auto;
  min-width: 0;
}

/* 页头右侧的上下文动作位：当前面板经 Teleport 把动作投进来。
   锁死 flex: 0 0 auto 钉在右沿，彻底杜绝左侧过渡期间把它往右挤。 */
.sidebar__context {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  min-width: 0;
  margin-left: auto;
}

/* 换面板时右侧动作区整体换了一份：淡入一下，不要硬跳。
   挂 > * 上：投进来的那份根节点一挂载就播，与是哪块内容无关 */
.sidebar__context > * {
  animation: sidebar-context-in 0.16s ease;
}

@keyframes sidebar-context-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* ---------------------------------------------------------------- 内容区
   占满剩余高度；面板过长时由面板自己滚动，不撑破外层卡片 */
.sidebar__body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.sidebar__panel {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
</style>
