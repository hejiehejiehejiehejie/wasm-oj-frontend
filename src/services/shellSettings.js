/**
 * shellSettings —— 「外壳」那一层偏好的模块级单例：侧边栏位置、全局界面缩放
 * （窄屏折叠方向曾在这里可配，2026-12-11 起固定为「下」，见下面的 `narrowCollapseSide`）。
 *
 * 【为什么单独抽出来】前两项原本写在 App.vue 里（`cp.panelPosition` / `cp.uiScale`），
 * App 是唯一持有方，别的入口要改它们就只能往上 emit、再经 prop 传回来。设置下拉菜单
 * （`SettingsMenu.vue`）挂在侧栏页头与折叠后的图标栏里，离 App 隔着两层，为了改一次
 * 侧边栏位置去拉一条 emit 链不值得 —— 编辑器偏好抽到 `services/editorSettings.js`
 * 是同一个理由，那边注释里有更详细的说法。
 *
 * 抽成单例之后，App.vue 与菜单读的是同一份 ref、写的是同一个入口，
 * 「菜单改完 App 立刻跟着变」不需要任何同步代码。
 *
 * 【「外壳」指什么】属于整个界面、而不是某个文件或某种语言的偏好：侧边栏在左还是右、
 * 窄屏折叠后图标栏贴上边还是下边、整套界面放多大。判据是「它会在很多意料之外的入口里
 * 被想起来要去改」。
 * 分工是：
 * - `editorSettings.js`：编辑器那一组偏好（Monaco 那 24 项）
 * - 本文件：外壳偏好
 * - `i18n/index.js` / `fileTemplates.js` / `useShortcutManager.js` 等：各自领域的偏好，
 *   本来就是模块级单例（自带持久化），不搬进来
 */
import { nextTick, ref, watch } from 'vue'
import {
  applyUiScale,
  DEFAULT_UI_SCALE,
  normalizeUiScale,
  uiScale as uiScaleSingleton,
} from '../composables/useUiScale.js'

/**
 * 这几个键自己读写 localStorage，**刻意不用 usePersistentRef**。
 *
 * 那份 composable 的「首次访问也落盘」靠 `onMounted` —— 而服务层模块是在组件之外
 * 被 import 的，那里没有组件实例，那条钩子根本不会执行（Vue 只会给一句警告）。
 * 后果是第一次打开站点时不留下存档，回归脚本读 `cp.panelPosition` 得到 null。
 * 所以这里照 `editorSettings.js` / `i18n/index.js` / `fileTemplates.js` 那一体例：
 * 模块自己读盘，再用 `immediate` 的 watch 写回去（首值也立刻落盘）。
 */
const PANEL_POSITION_KEY = 'cp.panelPosition'
const UI_SCALE_KEY = 'cp.uiScale'
const CASE_VIEW_KEY = 'cp.caseView'
const TESTS_PANE_PLACEMENT_KEY = 'cp.testsPanePlacement'
const NARROW_TESTS_HEIGHT_KEY = 'cp.narrowTestsHeight'
const KEYMAP_PRESET_KEY = 'cp.keymapPreset'

function read(key, fallback, revive) {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null || raw === undefined) return fallback
    const value = JSON.parse(raw)
    return revive ? revive(value) : value
  } catch {
    return fallback
  }
}

function persist(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 隐私模式或配额已满：只在内存里工作 */
  }
}

/**
 * 本项目的核心布局偏好：'left' | 'right'，默认在左侧。
 *
 * 注意它决定的是**两栏谁先谁后**（App.vue 里的 order），与「侧边栏有没有折叠」
 * （App 自己的 panelVisible）不是一回事。
 */
export const panelPosition = ref(read(PANEL_POSITION_KEY, 'left', (value) => (value === 'right' ? 'right' : 'left')))
watch(panelPosition, (value) => persist(PANEL_POSITION_KEY, value), { immediate: true })

/**
 * 两档的取值名。**档位表的唯一出处在这里**（i18n 只管文案）：设置面板的单颗切换钮与
 * 设置菜单行尾的段钮都 import 这一份，加第三档只改这里。顺序是「左 → 右」，
 * 与两栏的实际排布一致。
 */
export const PANEL_POSITIONS = [
  { id: 'left', labelKey: 'settings.option.sideLeft' },
  { id: 'right', labelKey: 'settings.option.sideRight' },
]

/**
 * 窄屏（手机 / 平板竖屏）下，折叠后的图标栏贴工作区的哪条边。
 *
 * 2026-12-11 起**固定为 'bottom'**：手机上折叠后的图标栏一律贴底，设置面板「外观」栏与
 * 设置菜单里那条「折叠方向」两档选项已整体删除（用户要求 —— 一个只在窄屏可见、只有两种
 * 形态的开关，值不值得占一行）。原先由 `cp.narrowCollapseSide` 落盘 / 云同步的那条通路
 * 也一并断了：固定形态就不该让旧存档里的 'top' 有机会把图标栏翻到顶上。
 *
 * 为什么还留一个 ref 而不是裸字符串：`TestsGuide.vue` 的引导文案按它取
 * `tests.guide.barBottom` / `barTop`（那个文件在本轮重构里是禁改项）。恒为 'bottom' 之后
 * 它自然只走「下方」分支，那边一行不用动。
 *
 * 与 `panelPosition` 正交：那个管「侧栏在左还是在右」（宽屏主轴），这个管「窄屏图标栏贴哪条边」。
 */
export const narrowCollapseSide = ref('bottom')

/**
 * 「评测样例」面板的列表面孔：'list'（纵向卡片流）| 'tabs'（分项标签 + 单用例正文）。
 *
 * 【为什么在设置里】2026-11-19 两种视图刚落地时，切换钮是页头右上角一颗图标钮；
 * 同日用户要求把它挪进**设置 › 外观**（评测样例视图），与「侧边栏位置」这类外壳偏好
 * 排在一起 —— 它是「这块面板长什么样」的偏好，不是每次都要顺手点的动作，
 * 常驻页头反而占掉了 verdict / 耗时那一行的地方。
 *
 * 【谁读它】TestPanel 据此决定渲染哪一套外壳（见那边的 showTabs）；写它的有两处：
 * 设置面板「外观」那一行（`EditorSettingsPanel.vue` 的 SHELL_ROWS）与设置菜单同一行
 * （`settingsMenu.js`，2026-11-19 用户要求加进菜单）。几处读的是同一个 ref，
 * 所以哪边改完，面板当场就换 —— 不需要重新挂载，也不用刷新。
 *
 * 用例空着时两套空态各走各的（2026-11-21 用户要求）：列表流是「一行淡灰字 +
 * 底部通栏 Add New」；分项标签则**隐藏页签轨**，把「+ 添加测试样例」收回空态区块里、
 * 标题下方居中（2026-11-24 改，此前会在页头留一条带文案的空页签轨 —— 见 TestPanel
 * 的空态 `.empty__add`）。
 *
 * 【默认档】'tabs'（2026-11-20 用户要求）：首次使用直接落在分项标签视图，
 * 盯住一条样例改是更常用的动作；已经有存档的机器仍按存档走，不会被覆盖。
 */
export const caseView = ref(read(CASE_VIEW_KEY, 'tabs', (value) => (value === 'tabs' ? 'tabs' : 'list')))
watch(caseView, (value) => persist(CASE_VIEW_KEY, value), { immediate: true })

/**
 * 两档的取值名（与 PANEL_POSITIONS 同一体例：**档位表只在这里**，i18n 只管文案）。
 * 段钮仍按「列表 → 分项」排列（列表是更早出现的面孔，位置固定不跳）；
 * 默认档见上面的 `caseView`（2026-11-20 起为 'tabs'，与排列顺序无关）。
 */
export const CASE_VIEWS = [
  { id: 'list', labelKey: 'settings.option.caseViewList' },
  { id: 'tabs', labelKey: 'settings.option.caseViewTabs' },
]

/** 指定评测样例的列表面孔（设置面板那一行走这里；'tabs' 之外的一律按 'list' 处理） */
export function setCaseView(next) {
  if (next !== 'list' && next !== 'tabs') return
  caseView.value = next
}

/**
 * 评测岛停靠在编辑区的哪一侧：'left' | 'right' | 'bottom' | null（null = 自动判断）。
 *
 * 只在用户**手动拖动**评测岛页头落位之后才有值（`setTestsPanePlacement`，由自定义拖动出口
 * `moveTestsPane` 调用）；自动判断（窄屏 / 已有两列代码 → 底部，否则右侧）不落盘 —— 窗口换一次
 * 尺寸就沿用上次的自动结论，反而会与当下布局打架。真源在 `services/editorPanes.js` 的 `openTestsPane`。
 */
export const testsPanePlacement = ref(
  read(TESTS_PANE_PLACEMENT_KEY, null, (value) =>
    value === 'left' || value === 'right' || value === 'bottom' ? value : null,
  ),
)
watch(testsPanePlacement, (value) => persist(TESTS_PANE_PLACEMENT_KEY, value), { immediate: true })

/** 指定评测岛的停靠侧（拖动页头松手、`moveTestsPane` 走这里；仅 desktop-wide 有效） */
export function setTestsPanePlacement(next) {
  if (next !== 'left' && next !== 'right' && next !== 'bottom') return
  testsPanePlacement.value = next
}

/**
 * 电脑窄屏（desktop-narrow）与手机端（mobile）的评测面板显隐与高度记忆（LAYOUT_SPEC §5.3）。
 * 与 desktop-wide 的 `testsPanePlacement` / 布局树叶子严格隔离：
 * - `narrowTestsOpen` / `mobileTestsOpen` 默认 false，切入窄屏或手机端默认收起；
 * - `narrowTestsHeight` 持久化记录窄屏底部评测面板拖拽后的像素高度（默认 240px）。
 */
export const DEFAULT_NARROW_TESTS_HEIGHT = 240
export const MIN_NARROW_TESTS_HEIGHT = 140
export const narrowTestsOpen = ref(false)
export const narrowTestsMaximized = ref(false)
export const narrowTestsHeight = ref(
  read(NARROW_TESTS_HEIGHT_KEY, DEFAULT_NARROW_TESTS_HEIGHT, (value) => {
    const n = Number(value)
    return Number.isFinite(n) && n >= MIN_NARROW_TESTS_HEIGHT ? Math.round(n) : DEFAULT_NARROW_TESTS_HEIGHT
  }),
)
watch(narrowTestsHeight, (value) => persist(NARROW_TESTS_HEIGHT_KEY, value), { immediate: true })

export const mobileTestsOpen = ref(false)

/**
 * 快捷键方案预设：'auto'（跟随系统，默认）| 'macos'（macOS 访达风格）| 'windows'（Windows / 通用风格）。
 * 持久化键：`cp.keymapPreset`（LAYOUT_SPEC §5.4）。
 */
export const KEYMAP_PRESETS = [
  { id: 'auto', labelKey: 'settings.shortcut.preset.auto' },
  { id: 'macos', labelKey: 'settings.shortcut.preset.macos' },
  { id: 'windows', labelKey: 'settings.shortcut.preset.windows' },
]

export const keymapPreset = ref(
  read(KEYMAP_PRESET_KEY, 'auto', (value) =>
    value === 'macos' || value === 'windows' ? value : 'auto',
  ),
)
watch(keymapPreset, (value) => persist(KEYMAP_PRESET_KEY, value), { immediate: true })

/** 切换快捷键方案预设 */
export function setKeymapPreset(next) {
  if (next !== 'auto' && next !== 'macos' && next !== 'windows') return
  keymapPreset.value = next
}

/**
 * 全局界面缩放（档位 100% / 110% / 125% / 150%，默认 100%）。
 *
 * CSS 的 px 已被 postcss-pxtorem 转成 rem，所以这里只需要写一次根字号；物理尺寸
 * 与拖拽数学都不受影响（三条边界见 useUiScale.js 顶部）。
 *
 * 必须先于下方三端布局判定执行：逻辑宽度 `logicalWidth = window.innerWidth / uiScale`
 * 依赖当前真实缩放倍数，确保首帧即按恢复后的缩放倍率落定 `data-layout`。
 */
export const uiScalePref = ref(read(UI_SCALE_KEY, DEFAULT_UI_SCALE, normalizeUiScale))
watch(uiScalePref, (value) => persist(UI_SCALE_KEY, value), { immediate: true })

// 模块被 import 的那一刻就把缩放落到根字号上：早于首帧渲染，不会先按 100% 画一帧
// 再跳到目标档位（这条语句连同它的注释是从 App.vue 原样搬来的）
applyUiScale(uiScalePref.value)
watch(uiScalePref, applyUiScale)

/** 当前真实倍数（Monaco 侧要乘它）：与上面那个 ref 同一个单例，各处直接读它 */
export { uiScaleSingleton as uiScale }

/**
 * 三端布局形态（`layoutMode`）与输入设备密度（`inputMode`）—— 全站唯一真相源（LAYOUT_SPEC 第 1 节）。
 *
 * 两个正交维度实时同步到 `<html>` 根节点属性：
 * - `data-layout="desktop-wide" | "desktop-narrow" | "mobile"`
 * - `data-input="fine" | "coarse"`
 *
 * 【软键盘防抖约束】设备朝向与手机横屏短边一律读取 `window.screen`（`screen.orientation` /
 * `Math.min(screen.width, screen.height) < 500`），严禁读取 `window.innerHeight`，
 * 防止平板弹出软键盘削矮视口时误判为 `mobile`。
 */
export const NARROW_BREAKPOINT = 768
const PHONE_SHORT_SIDE_MAX = 500

const coarsePointerQuery = window.matchMedia('(pointer: coarse)')
const noHoverQuery = window.matchMedia('(hover: none)')

function computeIsCoarse() {
  return coarsePointerQuery.matches || noHoverQuery.matches
}

// 设备是不是竖屏。优先读 ScreenOrientation（语义最直白），不认它的浏览器退回比屏幕宽高。
// 两者描述的都是**屏幕**：键盘弹起、地址栏收放都改不动它们 —— 这一条的全部意义就在这里。
function isPortraitScreen() {
  const orientation = window.screen?.orientation
  if (typeof orientation?.type === 'string' && orientation.type) {
    return orientation.type.startsWith('portrait')
  }
  const screen = window.screen
  return Boolean(screen) && screen.height >= screen.width
}

function isPhoneShortSide() {
  const screen = window.screen
  if (!screen) return false
  const shortSide = Math.min(screen.width, screen.height)
  return shortSide > 0 && shortSide < PHONE_SHORT_SIDE_MAX
}

function computeLayoutState() {
  const isCoarse = computeIsCoarse()
  const nextInputMode = isCoarse ? 'coarse' : 'fine'
  const scale = Number(uiScaleSingleton.value) > 0 ? uiScaleSingleton.value : 1
  const logicalWidth = window.innerWidth / scale

  let nextLayoutMode
  if (isCoarse && (logicalWidth < NARROW_BREAKPOINT || isPortraitScreen() || isPhoneShortSide())) {
    nextLayoutMode = 'mobile'
  } else if (logicalWidth < NARROW_BREAKPOINT) {
    nextLayoutMode = 'desktop-narrow'
  } else {
    nextLayoutMode = 'desktop-wide'
  }

  return { layoutMode: nextLayoutMode, inputMode: nextInputMode }
}

/** @type {import('vue').Ref<'desktop-wide' | 'desktop-narrow' | 'mobile'>} */
export const layoutMode = ref('desktop-wide')
/** @type {import('vue').Ref<'fine' | 'coarse'>} */
export const inputMode = ref('fine')

// 旋屏 / 拖窗口 / 缩放档位变化 / 混合设备插拔键鼠当场更新。
// 软键盘触发的 resize 不改 innerWidth 也不改 screen，答案不会跟着抖。
function applyLayoutState() {
  const next = computeLayoutState()
  layoutMode.value = next.layoutMode
  inputMode.value = next.inputMode

  const root = document.documentElement
  root.dataset.layout = next.layoutMode
  root.dataset.input = next.inputMode
}

// 与上面那几个偏好一样是页面生命周期的单例，不回收：监听挂在模块上，全局只有一份
window.addEventListener('resize', applyLayoutState)
window.addEventListener('orientationchange', applyLayoutState)
window.screen?.orientation?.addEventListener?.('change', applyLayoutState)
// 混合设备（如平板插拔外接键鼠）实时切换输入精度与布局形态
coarsePointerQuery.addEventListener?.('change', applyLayoutState)
noHoverQuery.addEventListener?.('change', applyLayoutState)
// 全局界面缩放改变会直接改变 logicalWidth，需同步重算 layoutMode
watch(uiScaleSingleton, applyLayoutState)
// 模块加载时立即落定，早于首帧渲染
applyLayoutState()

/**
 * 系统「减弱动效」。全局那条兜底（`base.css` 的 `* { animation-duration: 0.01ms }`）压的是
 * CSS 动画，而**通配选择器不匹配伪元素** —— View Transitions 的时长恰恰挂在
 * `::view-transition-old / new` 上（同文件那 260ms），光靠 CSS 拦不住，所以凡是要播 VT
 * 的地方都得在 JS 里先问这一句。与 App.vue 的 `togglePanel` 同一口径（那边折叠也守它）。
 * 读的是 `.matches` 而不是包一层响应式：两个调用点都是「点一下才走一次」的动作，
 * 现取现判即可。
 */
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

/**
 * 把侧边栏换到另一侧（快捷键 `toggle-layout` 与设置面板那个下拉走这里）。
 *
 * 它只是「目标 = 另一边」的简写，真正的动作在 `setPanelPosition` —— 两个入口共用
 * 同一份动画实现，免得哪天只改了一处。
 */
export function flipPanelPosition() {
  setPanelPosition(panelPosition.value === 'right' ? 'left' : 'right')
}

/**
 * 指定侧边栏在哪一侧（设置菜单二级里那两档走这里）。
 *
 * 关键约束：这里只改 flex-direction / order，DOM 结构与 Monaco 实例都不动，
 * 所以切换布局不会销毁重建编辑器（不会闪屏）。改这块时别引入 `v-if`。
 *
 * 选的与当前相同时什么都不做 —— 用户点的是已经生效的那一档，那不是「再翻一次」。
 */
export function setPanelPosition(next) {
  if (next !== 'left' && next !== 'right') return
  if (next === panelPosition.value) return
  const apply = () => {
    panelPosition.value = next
  }
  // 减弱动效：整段直切。闸门放在最前面 —— 这一句同时管住下面两条路，
  // 免得开着减弱动效还让 settle 状态白翻一趟（它有 base.css 压着，看是看不出来，
  // 但没必要留个「在播」的状态）。口径与 App.vue 折叠那边一致。
  if (reduceMotion.matches) {
    apply()
    return
  }
  // 不支持 View Transitions 的浏览器：一步到位，不播任何动画 —— 与侧栏折叠同一口径
  // （2026-10-14 晚用户拍板统一）。这里原先会挂一个 `is-swapping` 类、让两栏自绘一段
  // 280ms 的 settle（`App.vue` 的 `pane-settle`），那是「同一类动作的第二种降级形态」；
  // 既然是降级，两边就都降成「直接翻」，那一套已连同 `swapping` 一起删掉。
  if (typeof document.startViewTransition !== 'function') {
    apply()
    return
  }
  // View Transitions 路径：只翻一次状态，位置与宽度由浏览器按快照补间
  document.startViewTransition(() => {
    apply()
    return nextTick()
  })
}
