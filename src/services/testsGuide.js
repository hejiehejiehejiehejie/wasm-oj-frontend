/**
 * 评测岛新手引导（2026-11-29 第三版：邀请式 + 三步）。
 *
 * 【为什么从「冷启动全屏」改成「邀请」】第一、二版都是页面加载 900ms 后直接压暗全屏、
 * 顺手把布局摆成考题，用户还没看清编辑器长什么样就被塞进一场手势考试 —— 在 IDE 这类
 * 「先上手看」的工具里，这等于夺走控制权。第三版起只有**用户自己点了**「15 秒试一下」
 * 才进全屏演练，平时只在通知中心里留一条常驻邀请（2026-12-02 起走全站通知系统
 * `notify()`，不再自绘弹窗 —— 位置、层叠、退场动画都交给 NotificationCenter）。
 *
 * 【为什么三步】五个动作里，`resize`（拖分隔条）是通用 IDE 直觉 + 有拖拽条悬停反馈，
 * 不教也能自发现；`float`（拖浮岛换边）和第二步 `move` 是**同一种手势**（抓页头拖到边），
 * 学会 move 之后只是换了个抓取点。所以宽屏只教 `detach → move → toggle`，
 * 窄屏不发 `move`（岛固定停底部，把 430px 竖屏再竖着切成两条 215px 没有意义），
 * 只教 `detach → toggle`。浮岛换边放在收尾卡里一句话带过。
 *
 * 【为什么收尾不直接关】第二版走完全程停在浮岛态，新手刚学完却找不到展开的评测区。
 * 现在最后一步完成时留在场上、把卡片换成收尾卡（`testsGuide.finished`）：
 * 「展开评测区」/「保持浮岛」由用户自己选，退出后落在他自己挑的形态上。
 *
 * 场景仍然只由步骤决定（见 prepareTestsGuideScene），不看用户当前开没开岛、停在哪一侧。
 *
 * 只存一个「看过没有」的布尔值（`cp.testsGuideSeen`），不存进度。
 */
import { reactive } from 'vue'
import { t } from '../i18n/index.js'
import { dismissByTag, notify } from './notifications.js'
import {
  closeTestsPane,
  collapseTestsPane,
  expandTestsPane,
  moveTestsPane,
  openTestsPane,
  testsLeaf,
  testsPaneSide,
  testsRail,
} from './editorPanes.js'
import { layoutMode } from './shellSettings.js'

const SEEN_KEY = 'cp.testsGuideSeen'

function readSeen() {
  try {
    return window.localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return false
  }
}

export const testsGuide = reactive({
  /** 全屏演练开着 */
  open: false,
  /** 最后一步已完成、正在显示收尾卡（仍在 open 内，场景不再变） */
  finished: false,
  step: 0,
  /** 第几次开：重看引导（帮助面板）时 +1，让 TestsGuide 重新初始化一轮 */
  runId: 0,
  seen: readSeen(),
})

/** 宽屏三步：分出岛 → 换边 → 折叠成浮岛 */
const STEPS_WIDE = ['detach', 'move', 'toggle']
/** 窄屏两步：岛固定停底部，「换边」不教 */
const STEPS_NARROW = ['detach', 'toggle']

/**
 * 本次会话的步骤表。**按屏宽分两套**，key 而不是下标才是步骤身份 ——
 * 组件里的完成判定 / 落点 / 文案全部按 key 走，两套表才不会各写一份分支。
 * 读 `isNarrowLayout()` 会登记依赖，放进 computed 里能跟着旋屏 / 拉窗口实时换。
 * @returns {string[]}
 */
export function guideSteps() {
  return layoutMode.value !== 'desktop-wide' ? STEPS_NARROW : STEPS_WIDE
}

/**
 * 侧栏开合的注入点：`panelVisible` 住在 App.vue（`usePersistentRef` 绑在组件生命周期上，
 * 不能挪到模块顶层），而引导在窄屏必须先把抽屉收起来 —— 窄屏的侧栏是**盖在编辑区上的**
 * 抽屉，不收起来编辑区整个在它下面，第一步既没有可拖的落点、也没有可看的编辑区
 * （与 App 的 collapsePanelForTreeDrag 同一个理由）。
 * 与 `testsPaneDrag.settle` 同一个体例：服务只说「要什么」，App 负责落位。
 */
export const testsGuideLayout = {
  /** @returns {boolean} 侧栏（窄屏的抽屉）此刻是否展开 */
  sidebarOpen: () => false,
  /** @param {boolean} open */
  setSidebarOpen: () => {},
}

function markSeen() {
  if (testsGuide.seen) return
  testsGuide.seen = true
  try {
    window.localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* 隐私模式：只在内存里记这次 */
  }
}

/**
 * 开场快照：记「开没开 / 是不是浮岛 / 停在哪一侧 / 浮岛吸在哪条边 / 抽屉开没开」，
 * 中途退出时按它还原。
 *
 * `side` 必须记 —— 不记的话 `openTestsPane()` 会按默认侧重开，用户原本停在左边、
 * 中途退出却还到右边（第三版补上的）。`floating` 时 `side` 是 null，改由 `edge` 还原。
 */
let restore = null

/**
 * 邀请的归属标识：通知中心里同时只留一条，岛一开 / 用户自己拖出岛就整条收掉
 * （配 `dismissByTag`，见 notifications.js 文件头 `tag` 那条）。
 */
const INVITE_TAG = 'tests-guide:invite'

/** 本次页面生命周期里是否已经递过邀请（EditorPaneGrid 重挂时不重复发） */
let invitedThisLoad = false

/**
 * 首次启动时递一条邀请（走全站通知系统），**不压暗、不动布局**。
 * 已看过 / 已经在跑 / 已经邀请过就不重复打扰。
 */
export function inviteTestsGuide() {
  if (layoutMode.value !== 'desktop-wide') return
  if (invitedThisLoad || testsGuide.seen || testsGuide.open) return
  // 岛已经在场上（老用户 / 存档里就停靠着）：他要的东西已经到手，不必再被邀请，
  // 直接记看过 —— 否则这条邀请会一直挂在通知中心里问「要不要试一下」。
  if (testsLeaf() || testsRail.floating) {
    markSeen()
    return
  }
  invitedThisLoad = true
  notify({
    type: 'info',
    title: t('tests.guide.inviteTitle'),
    message: t('tests.guide.inviteText'),
    // 常驻：两颗按钮都要用户自己选，替他关掉没有道理
    duration: 0,
    tag: INVITE_TAG,
    // 主按钮在前，与通知中心其余带按钮的引导（installGuides）同一顺序
    actions: [
      { label: t('tests.guide.inviteGo'), run: () => openTestsGuide() },
      { label: t('tests.guide.inviteLater'), run: () => dismissTestsGuideInvite() },
    ],
  })
}

/**
 * 用户点了「知道了」/ 自己把岛拖了出来：收起邀请并记为看过，以后只在帮助面板里出现。
 * （通知右上角的 × 只是关掉这一次，不记看过 —— 下次启动还会再递一次，理由同
 * 「知道了」与「关掉」在用户心里不是一回事。）
 */
export function dismissTestsGuideInvite() {
  dismissByTag(INVITE_TAG)
  markSeen()
}

export function openTestsGuide() {
  if (layoutMode.value !== 'desktop-wide') return
  restore = {
    open: Boolean(testsLeaf()),
    floating: testsRail.floating,
    side: testsPaneSide() ?? null,
    // 浮岛吸附边：`side` 在浮岛态是 null，形态的位置只能靠它还原
    edge: testsRail.edge,
    // 宽屏不碰侧栏，记 null 表示「不用还原」
    sidebarOpen: layoutMode.value !== 'desktop-wide' ? testsGuideLayout.sidebarOpen() : null,
  }
  // 固定开场：岛在侧栏里、抽屉收着，第一步才有拖出口。重看引导也走这里 ——
  // 之前只关不摆，岛停靠 / 浮岛着的时候重看，第一步的高亮落点根本不存在。
  prepareTestsGuideScene('detach')
  testsGuide.step = 0
  testsGuide.finished = false
  // 从通知里的「15 秒试一下」或帮助面板进来：挂在通知中心的邀请一并收走
  dismissByTag(INVITE_TAG)
  testsGuide.open = true
  testsGuide.runId += 1
}

/**
 * 把场景摆到某一步的「动作之前」：
 *   detach：岛在侧栏；move / toggle：岛停靠在编辑区。
 * 窄屏每一次都先把抽屉收起来（理由见 `testsGuideLayout`）。
 * @param {string} key 步骤 key（见 guideSteps）
 */
export function prepareTestsGuideScene(key) {
  if (layoutMode.value !== 'desktop-wide') testsGuideLayout.setSidebarOpen(false)
  if (key === 'detach') {
    if (testsLeaf() || testsRail.floating) closeTestsPane()
    return
  }
  // openTestsPane 自带「浮岛态直接展开」（摘掉 floating 标记后重建叶子），两种起点一个入口
  if (testsRail.floating || !testsLeaf()) openTestsPane()
}

/**
 * 最后一步做完：留在场上把卡片换成收尾卡，不关会话。
 * 第二版在这里直接 `closeTestsGuide({ keepScene: true })`，用户学完被丢在浮岛态，
 * 反而找不到展开的评测区 —— 展开与否交给他自己点。
 */
export function finishTestsGuide() {
  if (!testsGuide.open) return
  testsGuide.finished = true
}

/**
 * 关闭引导并记为看过。
 * @param {{ keepScene?: boolean }} [options] `keepScene`：不按开场快照还原（走完全程时用，
 *   让用户留在自己刚摆出的位置）；中途退出 / 跳过仍按快照还原。
 */
/**
 * 按开场快照把岛的形态对齐回去。
 *
 * ⚠️ 不能只写「该开的关了 / 该关的开着」这两个分支：用户原本停靠在**左侧**、重看引导
 * 走到第 2 步把它拖到右侧（或第 3 步折成浮岛）后退出时，`wasOpen` 与 `isOpen` 同为 true，
 * 那两个分支一个都不进 —— 岛就留在被教程改过的那一侧。所以这里按**目标终态**对齐：
 * 形态（停靠 / 浮岛）→ 停靠侧 / 吸附边，逐项比对，不一致才动。
 * @param {{ open: boolean, floating: boolean, side: string|null, edge: string }} snapshot
 */
function restoreIslandState(snapshot) {
  const wasOpen = Boolean(snapshot.open) || Boolean(snapshot.floating)
  const isOpen = Boolean(testsLeaf()) || testsRail.floating
  if (!wasOpen) {
    if (isOpen) closeTestsPane()
    return
  }
  if (snapshot.floating) {
    // 浮岛：先让它停在场上，再收成浮岛（这一步会把 edge 按当前停靠边写一遍），
    // 最后覆盖回原来的吸附边 —— `edge` 是响应式的，浮岛自己会挪过去。
    if (!isOpen) openTestsPane()
    if (!testsRail.floating) collapseTestsPane()
    testsRail.edge = snapshot.edge
    return
  }
  // 停靠：浮岛要先展开回停靠态；开着但被换到另一侧就搬回去
  if (!isOpen) openTestsPane()
  else if (testsRail.floating) expandTestsPane()
  if (snapshot.side && testsPaneSide() !== snapshot.side) moveTestsPane(snapshot.side)
}

export function closeTestsGuide(options = {}) {
  const keepScene = options?.keepScene === true
  testsGuide.open = false
  testsGuide.finished = false
  const snapshot = restore
  restore = null
  if (snapshot && !keepScene) {
    restoreIslandState(snapshot)
    // 窄屏开场抽屉是开着的：中途退出要还回去。**但岛上还开着就不还** ——
    // 窄屏没法并排，抽屉一展开就把刚摆出来的岛整块盖住（走完全程也不还，见 keepScene）。
    const islandLeft = Boolean(testsLeaf()) || testsRail.floating
    if (snapshot.sidebarOpen !== null && !islandLeft) {
      testsGuideLayout.setSidebarOpen(snapshot.sidebarOpen)
    }
  }
  markSeen()
}

export function setTestsGuideStep(step) {
  testsGuide.step = Math.min(guideSteps().length - 1, Math.max(0, step))
}
