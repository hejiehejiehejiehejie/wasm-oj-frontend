<script setup>
/**
 * EditorTabs —— 编辑器标签栏（单编辑器组）。
 * - 点击切换活跃标签；中键关闭；× 按钮关闭；双击钉住预览页签。
 * - **焦点与关闭交接归 services/tabFlow.js**（2026-11-09 收口）：本文件只负责报出「点了 /
 *   关的是哪一格」，文件页签与合成视图走**同一条路**（focusTab / closeTabItem）。关掉一张
 *   之后焦点交给条带上最近的可见邻居（不分类型），关到一张不剩才清空 —— 原先每个类型、
 *   每条路径各写一份「关完切谁」，才会出现「关掉文件页签、旁边的 Codeforces 不接手」。
 *   加一种视图时本文件不用动（它长什么样见 editorViews.EDITOR_VIEWS）。
 * - **拖动页签改顺序**（2026-10-10 加；2026-10-20 十一改改「实时让位」）：按住页签横向拖，
 *   其余页签实时滑出空位（Chrome 原生手感），松手才提交顺序。文件页签与合成视图页签
 *   （设置 / Codeforces）**混排在同一条序列里**、可以跨类换位（2026-10-11 起），
 *   顺序归 services/tabStrip.js 的 stripOrder —— 它只管顺序，写回时分发成 openTabIds
 *   （含持久化）与 viewOrder 两份，所以视图 id 仍然进不了 openTabIds（纪律见 tabStrip
 *   与 editorViews 的文件头）。手势与让位判据在 composables/useTabDrag.js，本文件只提供
 *   根元素、转交 pointerdown、渲染拖拽态，并在拖拽期间用 rAF 让分组包络线逐帧贴合。
 *   拖入 / 拖出分组（2026-10-20 十三改）也在拖拽中实时判定：归属翻转经 useTabDrag 的
 *   liveGroup 喂进包络线测量（线当场拉长 / 收缩），松手才随下标一起结算成员关系，
 *   被拖空的组到那时才摘除（拖拽期间芯片保留，反悔拖回还能吸进去）。
 *   分组芯片本身也是拖把柄（2026-10-20 十八改）：按住芯片拖 = 整组搬移，落盘走
 *   tabStrip.moveStripRun，成员关系不动。
 * - **触屏**（2026-10-10 初版；2026-10-20 十九改升级成手势状态机）：按下后 200ms 内滑走
 *   10px = 横向滚动条带；按住不动 200ms = 「可拖」（进度底 → 弹一下 + 放大 + 轻震）；
 *   再动 5px = 拖拽（锁滚动、放大 1.04 + 投影）；一直不动到 500ms = 弹自定义菜单；
 *   200ms 内抬手 = 轻点（切页签 / 折叠分组）。状态机全在 useTabDrag 里，本文件只接
 *   三个回调（onTap / onLongPress / onDragStart）并渲染各态样式。
 *   页签与芯片上都声明了 `touch-action: pan-x` + `user-select: none` +
 *   `-webkit-touch-callout: none`，理由写在样式表那两处注释里，**改拖拽时别忘了它们**。
 * - 预览页签（单击文件树开出来的那个）标签用斜体，见 workspace.previewTabId。
 * - dirty 文件显示圆点替代图标；活跃标签顶边取主题强调色。开着自动保存时不显示圆点
 *   （dirty 只存在几百毫秒，圆点只会闪一下），见下面的 isDirtyTab。
 * - 横向溢出时可横向滚动，不换行。
 *
 * 这里不再有运行按钮（2026-09-28 删）：运行入口只剩全局快捷键（⌘/Ctrl + Enter）
 * 与评测样例面板页脚那颗 ▶，两处都直连 App.vue 的 runAll，跑起来会自己把侧栏
 * 展开并切到「评测样例」，所以删掉页签栏这颗不会出现「点了看不到结果」。
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from 'vue'
import AppIcon from './AppIcon.vue'
import ContextMenu from './ContextMenu.vue'
import TabGroupCard from './TabGroupCard.vue'
import { useScrollReveal } from '../composables/useScrollReveal.js'
import { useTabDrag } from '../composables/useTabDrag.js'
import { isPrimaryModifier, primaryModLabel } from '../services/keymap.js'
import { t } from '../i18n/index.js'
import { autoSaveEnabled } from '../services/autoSave.js'
import * as tabGroups from '../services/tabGroups.js'
import { fileIconName } from '../services/fileIcons.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { openProblemUrl, problemUrlOf } from '../services/problemMeta.js'
import {
  isSolvedNode,
  solvedLockedOfUrl,
  solvedSourceOfUrl,
  toggleSolvedUrl,
} from '../services/solvedIndex.js'
import { viewOf, viewState, activeViewIdIn } from '../services/editorViews.js'
import { closeTabItem, focusTab } from '../services/tabFlow.js'
import { isViewId, moveStripItem, moveStripRun, stripOrder } from '../services/tabStrip.js'
import { editorPanes, leafById, paneOf, placeTab } from '../services/editorPanes.js'
import {
  clearPaneTabDrag,
  createPaneForDrop,
  setPaneTabDragSource,
} from '../services/editorPaneDrop.js'
import { paneResizing } from '../services/paneResize.js'
import { clearPaneDropHint, resolvePaneDrop } from '../services/paneDropTarget.js'
import {
  clearActiveTab,
  getNodeById,
  pinTab,
  tabRevealIntent,
  workspace,
} from '../services/vfs/workspaceStore.js'

/**
 * 这条页签栏属于布局树里的哪片叶子（见 services/editorPanes.js）。
 * 留空 = 旧口径：读全局焦点叶子的投影，供单窗格 / 尚未接线的调用方兜底。
 */
const props = defineProps({
  paneId: { type: String, default: '' },
})

// ------------------------------------------------------------ 窗格口径
// 分屏后每条条带只画**本叶子**的页签：顺序取 leaf.tabs（真源），焦点与预览槽
// 也按叶子取 —— 继续读全局 stripOrder / focusedTabId 会让两片窗格互相串台。

/** 本叶子的页签序列（真源）；paneId 缺省时退回全局投影 */
const paneTabs = computed(() => {
  if (!props.paneId) return stripOrder.value
  return leafById(props.paneId)?.tabs ?? []
})

/** 本叶子是否有焦点页签（合成视图优先，与 tabFlow.focusedTabId 同一口径） */
const paneFocusedTabId = computed(() => {
  if (!props.paneId) return activeViewIdIn(null) ?? workspace.activeId
  return activeViewIdIn(props.paneId) ?? leafById(props.paneId)?.active ?? null
})

/** 本叶子的预览页签（分屏后每个窗格各有一个预览槽） */
const panePreviewId = computed(() => {
  if (!props.paneId) return workspace.previewTabId
  return leafById(props.paneId)?.preview ?? null
})

/** 本叶子的活跃**文件**（折叠 / 展开组时的焦点结算只看本窗格） */
const paneActiveId = computed(() => {
  if (!props.paneId) return workspace.activeId
  return leafById(props.paneId)?.active ?? null
})

/** 清空本叶子的活跃文件（折叠组兜底；不碰别的窗格） */
function clearPaneActive() {
  if (!props.paneId) {
    clearActiveTab()
    return
  }
  const leaf = leafById(props.paneId)
  if (leaf) leaf.active = null
}

/**
 * 点页签（含 ⌘ / Ctrl + 单击打开题目）。
 *
 * 切页签本身不在这里拼各类型的激活分支：文件与合成视图都交给 tabFlow.focusTab，
 * 它按 id 判类型（本文件只需要知道「点的是哪一格」）。
 *
 * 修饰键那一下与文件树同一个语义：**只开题目，不切页签**。开成了就到此为止；没链接
 * （`openTabProblem` 回 false）整条退化成普通单击，照旧切过去。
 * @param {string} id
 * @param {MouseEvent} [event]
 */
function activate(id, event) {
  // 拖动收尾那一下会顺带来一个 click：吃掉它，否则拖完顺带把页签切过去
  if (consumeClickSuppression()) return
  if (event && isProblemClick(event) && openTabProblem(id)) return
  focusTab(id)
  // 点的就是当前激活页签时 id 不变，watch 不会响；点按本身仍要保证它完整可见
  revealFocusedTab()
}

/** 双击钉住预览页签；拖动收尾那一串点击同样要挡掉（否则拖完会顺带把它钉住） */
function onTabDblClick(id) {
  if (consumeClickSuppression()) return
  pinTab(id)
}

/** 页签上这个未保存标记要不要显示：开了自动保存就不显示（dirty 只存在几百毫秒） */
function isDirtyTab(id) {
  return !autoSaveEnabled.value && modelManager.isDirty(id)
}

/**
 * 页签上这个「磁盘已变更」标记要不要显示：外部编辑器改了这个文件，而这里还有没保存的
 * 内容（见 modelManager.staleIds）。保存一次就清除 —— 本地缓冲覆盖磁盘，冲突解除。
 * @param {string} id
 */
function isStaleTab(id) {
  return modelManager.isStale(id)
}

/**
 * 页签上的文件 logo。走 services/fileIcons.js —— 与资源管理器同一份映射，
 * 别在这儿另写一套（同名的图标同时是着色类后缀，见下面 .editor-tabs__icon.is-*）。
 * 节点还没索引出来时回落 'file'，与标签的 untitled 回退对齐。
 * @param {string} id
 */
function tabIcon(id) {
  return fileIconName(getNodeById(id)?.name ?? '')
}

/**
 * 页签上的 ×：先看这次 click 是不是拖拽 / 手势收尾那一下，再关。
 * **触屏特别需要这一条**（十九改）：轻点未激活页签时，onTap 先把页签激活、× 随之从
 * `pointer-events: none` 变成可点；而浏览器是在**抬手那一刻**做 click 的命中测试 ——
 * 同一个落点，按下时命中页签本体、抬手时命中刚露出来的 ×，「第一次点只切换」就变成了
 * 「第一次点直接关掉」（探针实测踩到）。抑制标记是 useTabDrag 为这串收尾压上的，这里消费。
 */
function onCloseClick(id) {
  if (consumeClickSuppression()) return
  closeTabItem(id)
}

/** 合成视图页签上的 ×（同一条抑制规则；关完的焦点交接同样归 tabFlow） */
function onViewCloseClick(view) {
  if (consumeClickSuppression()) return
  closeTabItem(view.id)
}

/** 中键关掉合成视图页签（设置 / Codeforces 同一套） */
function onViewMouseDown(event, id) {
  if (event.button === 1) {
    event.preventDefault()
    closeTabItem(id)
  }
}

/** 点视图页签本体：拖动收尾那一下会顺带来一个 click，先吃掉（与 activate 同一条路），
 *  否则拖完换位会顺带把视图切过去。激活走 tabFlow（与文件页签同一条路）。 */
function onViewClick(view) {
  if (consumeClickSuppression()) return
  focusTab(view.id)
  revealFocusedTab()
}

/**
 * 合成视图页签（设置 / Codeforces）的渲染描述。图标 / 文案 / 开关都在这里现取，render 期间执行，
 * 所以语言切换、视图开关变化都会让它重算。
 *
 * **这里没有 if 分支**：一个视图长什么样全在 editorViews.EDITOR_VIEWS 那张登记表里
 * （id / 图标 / 描边粗细 / 文案 key），加一种视图不用回来加一档。开关与激活也不在这里拼 ——
 * 前者是 viewState(id)，后者统一 `focusTab(id)`。
 * 「谁先开谁靠左」这条规矩也不是这里的事 —— 2026-10-11 起条带是一条**混排**序列，
 * 顺序归 services/tabStrip.js 的 stripOrder（文件页签与视图页签可以互相穿插）。
 */
function viewMeta(id) {
  const view = viewOf(id)
  const state = viewState(id)
  return {
    id,
    key: `view:${id}`,
    icon: view.icon,
    label: t(view.labelKey),
    closeLabel: t(view.closeLabelKey),
    active: !!state?.active,
    // 没登记就留 undefined，交给 AppIcon 的默认值（2）——别在这里再写一份默认数
    strokeWidth: view.strokeWidth,
  }
}

/**
 * 条带的渲染单元：**一条混排序列**（tabStrip.stripOrder），文件页签与合成视图页签穿插排列，
 * 拖动因此能跨类换位。每一项打平成一个描述对象：文件那栏带上 `id` 与分组信息（组对象 /
 * 是否组首组尾 / 是否被折叠藏起来），视图那栏带上 viewMeta 的字段；组首前面还会插一枚
 * 「芯片」渲染单元（kind: 'chip'，不是页签 —— 不带 data-strip-id，拖拽的落点数学看不见它）。
 * `key` 三类各自用自己的（文件 = 节点 id，视图 = `view:<id>`，芯片 = `group:<id>`）。
 *
 * **折叠组的成员照样在这份列表里**（只是多一个 `hidden` 标志，渲染时 display: none）：
 * 拖拽的下标数学建立在「DOM 顺序 == stripOrder」这条等式上，把它们摘掉，按 DOM 数出来的
 * 下标就会与 stripOrder 错位（详见 useTabDrag 的 collectUnits 与 tabGroups 的文件头）。
 */
const stripItems = computed(() => {
  const order = paneTabs.value
  const out = []
  for (let i = 0; i < order.length; i += 1) {
    const id = order[i]
    if (isViewId(id)) {
      out.push({ kind: 'view', ...viewMeta(id) })
      continue
    }
    const group = tabGroups.groupOf(id)
    // 组首：自己是组员而左邻不是同组（芯片插在整段组的左缘）
    const runStart = !!group && tabGroups.groupOf(order[i - 1])?.id !== group.id
    if (runStart) {
      out.push({
        kind: 'chip',
        key: `group:${group.id}`,
        group,
      })
    }
    out.push({
      kind: 'file',
      key: id,
      id,
      group,
      groupFirst: runStart,
      groupLast: !!group && tabGroups.groupOf(order[i + 1])?.id !== group.id,
      hidden: !!group?.collapsed,
    })
  }
  // 边缘标记（十八改）：可见单元里的第一名 / 末名。贴着条带端缘的页签**没有地方落外扩脚**
  //（条带不再为脚预留 9px 内边距，见样式表 .editor-tabs__strip 那段），激活的是它们时
  // CSS 侧不画朝外的脚、SVG 侧不画朝外的右脚 —— 不然脚会被滚动容器裁平，还会把条带撑出
  // 几像素的假滚动行程。芯片排第一 / 末位时标记落在芯片上（CSS 只吃页签类，等于无操作），
  // 它身后的组员照常有脚 —— 脚锚在组员身上，永远够不到条带端缘。
  const visible = out.filter((it) => it.kind !== 'file' || !it.hidden)
  if (visible.length) {
    visible[0].stripFirst = true
    visible[visible.length - 1].stripLast = true
  }
  // 拖拽期覆盖（二十一改）：被拖项的端缘标记按 useTabDrag 每帧算好的**视觉位置**覆盖，
  // 不吃上面按 DOM 顺序打的标。stripOrder 松手才提交，而脚的显隐（--active 的两只
  // ::before/::after 与包络线的 atRightEdge）吃的是这份标记 —— 不覆盖的话，「把最左的
  // 激活页签拖到中间」整路上它都顶着 is-strip-first、左脚被压着，一松手才突然长出来
  //（2026-10-20 用户报「放下时突然出现一个圆角」）；反向（中间拖到端缘）则是拖着一只
  // 会被裁掉的脚。**离开端缘也要覆盖**（dragEdge 为 null 时写成 false）：被拖项原来
  // 挂着的标是 DOM 序打的，视觉上已不在端缘就得摘，否则右脚在半路上还是被压着。
  // 芯片拖动不走这里：draggingId 是 `group:<gid>` 哨兵、匹配不到页签，组员的端缘标记
  // 维持原样（脚锚在组员身上，永远够不到端缘）。
  if (draggingId.value) {
    const dragged = out.find((it) => it.kind !== 'chip' && it.id === draggingId.value)
    if (dragged) {
      dragged.stripFirst = dragEdge.value === 'first'
      dragged.stripLast = dragEdge.value === 'last'
    }
  }
  return out
})

/* 「单页签静默」（2026-11-30 用户口径）：条带里只剩一格（一个页签、没有分组芯片，
   也没有第二个视图页签）时，槽底与右侧微光拖尾不再有任何存在理由 —— 没有未选中签
   需要明度差对比，那截亮面纯粹是为托住右圆角而亮着，写代码时反而抢专注度。
   此刻根节点挂 is-single-tab，CSS 侧把微光总开关 --tabs-vis 压到
   --tabs-single-vis（深色 0 = 彻底隐去；悬停顶栏 / 拖拽仍会显影，见样式表）。
   ≥2 格（多文件、开了设置页签、建了分组）走普通 --tabs-idle-vis 半隐档。 */
const isSingleTab = computed(() => stripItems.value.length === 1)

/**
 * 折叠芯片右侧那根竖线的例外：右邻（跳过隐藏组员后的第一个**可见**项）是激活签时
 * 要藏掉（2026-12-01 用户实拍：蓝色组块右侧、激活签左弧肩旁多出一根淡灰线）。
 * 只算**折叠**芯片 —— 展开态本来就不画这根线，不必挂标（避免类名噪音）。
 * 不能写成 CSS `:has(+ .editor-tabs__item--active)` —— 折叠组的成员留在 DOM 里
 * 只是 display: none，芯片的相邻兄弟是隐藏组员而不是激活签；这里在数据侧跳过
 * hidden 项找到真正的可见右邻，模板据此挂 `--before-active`。
 */
const chipsBeforeActive = computed(() => {
  const set = new Set()
  const items = stripItems.value
  for (let i = 0; i < items.length; i += 1) {
    const chip = items[i]
    if (chip.kind !== 'chip' || !chip.group?.collapsed) continue
    for (let j = i + 1; j < items.length; j += 1) {
      const next = items[j]
      if (next.hidden) continue
      if (next.id === paneFocusedTabId.value) set.add(chip.key)
      break
    }
  }
  return set
})

function onMouseDown(event, id) {
  // 中键关闭（auxclick 在部分时机不一致，统一在 mousedown 处理）
  if (event.button === 1) {
    event.preventDefault()
    closeTabItem(id)
  }
}

/* ------------------------------------------------------------ 页签进场 / 退场
   2026-12-01 重构：三组页签动画（关/开、预览顶替、分组折叠）统一走文档流内的 WAAPI。
   · 关 / 开：页签**不再脱离文档流**，盒宽在 180ms 内从实测值坍缩到 0 / 从 0 撑开到
     自然值。右侧页签、条带亮槽与 rest 拖尾由 flex 逐帧重排自然跟随 —— 没有 FLIP 的
     第 0 帧位移，也没有绝对定位残影。
   · 预览顶替：旧签当帧退场，新签宽度从被顶替那一格的实测宽过渡到自然宽。
   · 分组折叠 / 展开：见 toggleGroup。
   减弱动效：WAAPI 不受 base.css 的 transition-duration 约束，必须在这里自己判断。 */

const TAB_ANIM_MS = 180
/** 与 base.css 的 --ease-motion 同值：JS 动画拿不到 CSS 变量，改一处要同步另一处 */
const TAB_ANIM_EASE = 'cubic-bezier(0.2, 0, 0, 1)'

/** 系统开启「减弱动效」时，三组 JS 动画一律瞬时完成 */
function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

/** 正在跑的页签宽度动画数：包络线跟随循环的续命条件（取代原来探测 .tab-move） */
let tabAnimCount = 0

/**
 * 给一条 WAAPI 动画接上收尾：onfinish / oncancel 都只跑一次，清理临时状态后再 done()。
 * 快速连点关闭时上一段动画会被 cancel —— 不接 oncancel 就会留下永不卸载的僵尸 DOM。
 */
function settleTabAnim(anim, done, cleanup) {
  let settled = false
  const settle = () => {
    if (settled) return
    settled = true
    anim.onfinish = null
    anim.oncancel = null
    tabAnimCount = Math.max(0, tabAnimCount - 1)
    cleanup?.()
    done()
  }
  anim.onfinish = settle
  anim.oncancel = settle
}

/* 页签关闭：留在文档流内，宽度坍缩到 0。
   不能给 .editor-tabs__item 本身加 overflow: hidden（会裁掉激活签向外伸出的 8px
   反圆角脚）—— 内容由 .editor-tabs__content 包裹并裁切，反圆角脚由 .is-leaving
   提前淡出（见样式表）。 */
function onTabLeave(el, done) {
  if (
    instantSwap.value ||
    animatingGroups.size > 0 ||
    paneResizing.value ||
    draggingId.value ||
    prefersReducedMotion()
  ) {
    done()
    return
  }
  const rect = el.getBoundingClientRect()
  // 折叠组里的隐藏成员（display: none）量出来是 0：没有可看的动画，当帧退场
  if (!rect.width) {
    done()
    return
  }
  const cs = getComputedStyle(el)
  el.classList.add('is-leaving')
  const anim = el.animate(
    [
      {
        width: `${rect.width}px`,
        minWidth: '0px',
        maxWidth: `${rect.width}px`,
        paddingLeft: cs.paddingLeft,
        paddingRight: cs.paddingRight,
        flexGrow: 0,
        flexShrink: 0,
      },
      {
        width: '0px',
        minWidth: '0px',
        maxWidth: '0px',
        paddingLeft: '0px',
        paddingRight: '0px',
        flexGrow: 0,
        flexShrink: 0,
      },
    ],
    { duration: TAB_ANIM_MS, easing: TAB_ANIM_EASE, fill: 'forwards' },
  )
  tabAnimCount += 1
  startGlineFollow(TAB_ANIM_MS)
  settleTabAnim(anim, done, () => el.classList.remove('is-leaving'))
}

/* 预览页签被顶替：**进出场不做交叉淡化，但宽度做平滑过渡**。
   交叉淡化会让两个不同长度的文件名叠在同一槽位、条带底色透出来（亮度塌陷），看着就是闪，
   所以进出场是瞬时的；可页签宽度是按文件名自适应的，若让新页签直接以自然宽度出场，它自己
   当帧跳变、右边页签却平滑移动，两者不一致反而更别扭。于是让新页签先按被顶替那一格的宽度
   「起跑」，再在 TAB_ANIM_MS 内用 WAAPI 过渡到自己的自然宽度 —— 整条 bar 的 flex 布局逐帧
   重排，右侧页签跟着同一次动作滑过去，全条栏是一个连贯的收放。见下面的 onTabEnter。
   store 的 openFile 把「删旧 + 在原位插新」压在同一个 tick 里完成，所以这里能靠数组 diff
   认出来：长度不变、只有一处 id 不同。固定标签的打开/关闭、中键关闭等仍走 name="tab"。 */
const rootEl = ref(null)
const instantSwap = ref(false)

// 拖动排序：条带上的页签都从这里起手（useTabDrag 认 data-strip-id，两类页签都带它），
// 条带是一条混排序列，所以文件页签与视图页签可以互相穿插换位。
// 放在 rootEl 之后 —— useTabDrag 拿的是这个 ref 对象，声明顺序上不能提前。
const { draggingId, draggingIds, settlingGid, dragEdge, touchDrag, pressingId, armedId, liveGroup, onTabPointerDown: dragPointerDown, onChipPointerDown, consumeClickSuppression } =
  useTabDrag({
    rootEl,
    // 落盘走 tabStrip：由它改 stripOrder，再分部写回 openTabIds / viewOrder。
    // payload 两型：页签拖动 { kind:'tab', id, liveGid }（liveGid 是被拖页签的**实时归属**
    // —— 拖出组 = null、拖进组 = 组 id，在此结算成员关系，比松手后按落点猜的
    // syncAfterDrop 准 —— 用户特意拖出脱离阈值又拖回来的意图，只有拖拽过程知道）；
    // 芯片拖动 { kind:'group', gid } —— 搬组不改成员关系，整段挪 stripOrder。
    onDrop: onStripDrop,
    // 触屏的三个出口（鼠标全都不走：按下即获焦、click 照常、右键原生）：
    //   onTap —— 轻点（<200ms、<10px）切页签 / 折叠分组；
    //   onLongPress —— 按住 500ms 不动，在手指位置弹自定义菜单；
    //   onDragStart —— 拖拽真正开始的那一帧，补「拖谁就切谁」。
    onTap: onStripTap,
    onLongPress: onStripLongPress,
    onDragStart: onStripDragStart,
    // 菜单弹出后又动起来要拖（二十二改）：两种长按菜单就地收起 —— 不收的话那张浮层会
    // 跟着被拖页签走完整个拖拽（它是 Teleport 到 body 的 fixed 元素，不会自己让路）。
    onMenuDismiss: dismissStripMenus,
  })

/* ------------------------------------------------------------ 焦点页签滚进视野
   文件管理器打开 / 切换文件、快捷键切页签、关闭后的焦点交接……最终都只表现为
   `paneFocusedTabId` 变化，所以监听这一条就够了。两处例外需要点按时兜底：
     · 点的是**已经激活**但被滚出视野的页签 —— id 没变，watch 不会响；
     · 触屏轻点走 useTabDrag 的 onTap（不经过 click），由 onStripTap 自己补一次。
   滚动容器是 `.editor-tabs__strip`（35px 的 `.editor-tabs` 只是 overflow: hidden 的外壳），
   目标按 `data-strip-id` 现取；inset 32 让激活页签两侧露出一点邻签、不贴死边。
   落点 / 平滑 / scrollend 复核 / 用户打断 / 卸载清理见 composables/useScrollReveal.js。 */
const stripEl = () => rootEl.value?.querySelector('.editor-tabs__strip') ?? null

const { schedule: scheduleTabReveal } = useScrollReveal({
  container: stripEl,
  target: (strip) => {
    const id = paneFocusedTabId.value
    if (!id) return null
    return strip.querySelector(`.editor-tabs__item[data-strip-id="${CSS.escape(String(id))}"]`)
  },
  inset: 32,
  axis: 'x',
})

/**
 * 拖拽中的焦点变化是「拖谁就切谁」的副产物，这时滚条带只会跟手势抢位置。
 *
 * 同 id 短时间去重：鼠标点页签时 pointerdown 已经切过一次焦（watch 排了一次滚动），
 * 抬手后的 click 还会再走 activate / onViewClick。两次落在同一颗页签上时若各排一次，
 * useScrollReveal 的「快速连切」会把第二发降级成 instant，正在播的平滑动画被硬切 ——
 * 这里把同一目标的重复触发压掉，动画就能完整跑完。
 */
let lastRevealId = null
let lastRevealAt = 0
const REVEAL_DEDUPE_MS = 120

function revealFocusedTab() {
  if (draggingId.value || touchDrag.value) return
  const id = paneFocusedTabId.value
  if (!id) return
  const now = performance.now()
  if (id === lastRevealId && now - lastRevealAt < REVEAL_DEDUPE_MS) return
  lastRevealId = id
  lastRevealAt = now
  scheduleTabReveal()
}

// flush: 'post' —— 文件管理器新开文件时 tabs 与 activeId 同拍变更，等 DOM 落位再找元素；
// schedule 自身还会再等 nextTick + rAF，新页签挂载慢一帧也接得住。
// 首屏恢复会话（刷新后开着 18 个文件、焦点在最右那张）：首次定位必须 instant ——
// 进页面时条带从 0 平滑扫到最右很抢眼，用户要的是「打开就已经在那儿」。
let initialRevealDone = false
watch(
  paneFocusedTabId,
  () => {
    if (!initialRevealDone) {
      // 首屏 activeId 可能晚一帧才从会话里恢复：等到有目标再做那次 instant
      if (!paneFocusedTabId.value) return
      initialRevealDone = true
      scheduleTabReveal({ instant: true })
      return
    }
    revealFocusedTab()
  },
  { immediate: true, flush: 'post' },
)

// 文件树重复点同一份文件 / 页签菜单再次选中当前项：activeId 不变，上面那条 watch 不响，
// 但「用户点了」这件事仍然要落成一次完整入框。多窗格时只让目标页签所在的那条栏认领。
watch(
  () => tabRevealIntent.seq,
  () => {
    if (tabRevealIntent.id !== paneFocusedTabId.value) return
    // 分屏：只让目标窗格那条条带响应，隔壁窗格不跟着滚
    if (tabRevealIntent.paneId && props.paneId && tabRevealIntent.paneId !== props.paneId) return
    revealFocusedTab()
  },
  { flush: 'post' },
)

// 切到本窗格的正文区（分屏 A → B）：B 的激活页签若早先被手动滑走了，补一次可见性适配。
// 走 revealFocusedTab 的去重，避免「点 B 的页签」时这次 focus 与页签点击各排一次。
watch(
  () => editorPanes.focusedPaneId,
  (id) => {
    if (!props.paneId || id !== props.paneId) return
    revealFocusedTab()
  },
)

// 条带变宽 / 变窄（拖窗格分隔条、窗口缩放、全局缩放）后，激活页签可能又被裁掉一截；
// 尺寸变化期间跟手，直接瞬时落位，不排平滑动画。
let stripObserver = null
onMounted(() => {
  stripObserver = new ResizeObserver(() => {
    if (draggingId.value || touchDrag.value) return
    scheduleTabReveal({ instant: true })
  })
  if (rootEl.value) stripObserver.observe(rootEl.value)
  nextTick(observeActiveItem)
})
onBeforeUnmount(() => {
  stripObserver?.disconnect()
  stripObserver = null
  activeItemObserver?.disconnect()
  activeItemObserver = null
  window.clearTimeout(dragRevealTimer)
})

// 激活页签自己变宽（未保存圆点 / 重命名变长 / 置顶后重新落位）时，它可能被挤出右缘。
// 条带本身尺寸没变，上面的 ResizeObserver 收不到；单独盯住这一颗元素。
let activeItemObserver = null
let dragRevealTimer = 0
function observeActiveItem() {
  activeItemObserver?.disconnect()
  activeItemObserver = null
  const strip = stripEl()
  const id = paneFocusedTabId.value
  if (!strip || !id) return
  const el = strip.querySelector(`.editor-tabs__item[data-strip-id="${CSS.escape(String(id))}"]`)
  if (!el) return
  activeItemObserver = new ResizeObserver(() => {
    if (draggingId.value || touchDrag.value) return
    scheduleTabReveal()
  })
  activeItemObserver.observe(el)
}
watch(paneFocusedTabId, () => nextTick(observeActiveItem), { flush: 'post' })

// 拖拽落位后（含 Esc / 拖出边界取消）补一次瞬时校正：松手时页签可能停在只露半截的位置。
// 等 180ms 让 useTabDrag 的归位补间结束，避免量到中间态。
watch(draggingId, (now, before) => {
  if (!before || now) return
  window.clearTimeout(dragRevealTimer)
  dragRevealTimer = window.setTimeout(() => {
    scheduleTabReveal({ instant: true })
  }, 180)
})

/* ------------------------------------------------------------ 跨窗格拖页签
   本条条带只知道自己的窗格。开拖的那一帧把源窗格写给渲染层（EditorPaneGrid 据此判断
   「指针下面是哪片窗格的哪个区」并高亮），松手 / 取消 / 卸载时清空。真正的搬家在
   onStripDrop：useTabDrag 的 payload 带着松手坐标，`resolvePaneDrop`（elementsFromPoint
   —— 被拖页签浮在指针下面，普通 elementFromPoint 会沿父链认成源窗格，见
   services/paneDropTarget.js）据此找到目标窗格与五区。 */
watch(draggingId, (id) => {
  if (id && !id.startsWith('group:') && paneOf(id)) {
    setPaneTabDragSource(props.paneId || paneOf(id)?.id || null)
  } else {
    clearPaneTabDrag()
  }
})

onBeforeUnmount(() => {
  clearPaneTabDrag()
  clearPaneDropHint()
})

/**
 * 跨窗格落点的插入下标（返回**目标叶子** `tabs` 的下标；undefined = 追加到末尾）。
 *
 * 指针落在目标条带的竖直范围内才按「页签中心线」算位置；落在编辑器正文里就追加。
 * 折叠组的成员在 DOM 里 `display: none`（不占位），先按**可见项**算序号，再映射回
 * `leaf.tabs` 的下标 —— 否则往带折叠组的条带里插会少算几格。
 */
function insertIndexAt(paneId, pointer) {
  if (!pointer) return undefined
  const leaf = leafById(paneId)
  if (!leaf) return undefined
  const cell = [...document.querySelectorAll('.editor-grid__cell')].find(
    (el) => el.dataset.paneId === paneId,
  )
  const strip = cell?.querySelector('.editor-tabs__strip')
  if (!strip) return undefined
  const box = strip.getBoundingClientRect()
  if (pointer.y < box.top || pointer.y > box.bottom) return undefined
  let visibleAt = 0
  for (const el of strip.querySelectorAll('.editor-tabs__item[data-strip-id]')) {
    if (!el.offsetWidth) continue
    const r = el.getBoundingClientRect()
    if (pointer.x > r.left + r.width / 2) visibleAt += 1
  }
  let seen = 0
  for (let i = 0; i < leaf.tabs.length; i += 1) {
    if (!tabGroups.isTabVisible(leaf.tabs[i])) continue
    if (seen === visibleAt) return i
    seen += 1
  }
  return leaf.tabs.length
}

/**
 * 跨窗格搬家（在 onStripDrop 最前面分流）。返回 true 表示已经处理完，不再走本条条带的
 * 排序 / 入组结算。
 *
 * 落点判定的分区（中心 + 四边 + 页签栏）在 services/paneDropTarget.js：
 *   · 页签栏 → 搬进目标窗格并**插到指针所在的那条缝**（页签栏绝不会判成上边缘切分）；
 *   · 中心区 → 搬进目标窗格（插到指针所在位置）；
 *   · 四边 → 先把目标窗格在该边一分为二，再搬进**新窗格**（新窗格获焦）；
 *   · 编辑区**最外沿**（并排 ≥3 片的底部、三排的左右…）→ 新窗格**横跨整块编辑区**，
 *     不是切一片（见 createPaneForDrop 与 paneDropTarget 的 spanTargetOf）；
 *   · 同一片窗格的中心区不算跨窗格（返回 null，交回条带自身排序）。
 *
 * 「源窗格只有一张页签、落点在自己的边缘」**不需要特判**（2026-11-18 用户口径，取代
 * 2026-11-17 的「只切分、不搬页签」）：照常建窗格 + 搬页签，源窗格随即空掉，placeTab
 * 自带的那步 `closeEmptyPane` 会把它收掉、兄弟顶位 —— 三列并排、把中间那格唯一的页签
 * 拖到外沿底部，结果就是中间那格**消失**、底下多出一条横跨三列的新窗格（页签在里面）。
 * 旧口径留下的「旁边多一格空的、页签原地不动」正是用户报的 bug；它当时担心的
 * 「切完又并回去、白切一趟」只在源窗格是**整块编辑区唯一一片**时成立，而那种情形
 * 已在 resolvePaneDrop 里拦掉（`allTabs() ≤ 1`，2026-11-17 口径不变）。
 *
 * 两条限制：
 *   · 组是**窗格内**的概念 —— 搬过去之前先退组（旧组空了随后摘掉），不做跨叶入组；
 *   · 芯片（整组）不跨窗格：组一拆或一搬就会在两片条带之间劈成两半，v1 明确不支持。
 */
function moveAcrossPanes(payload) {
  if (payload.kind !== 'tab' || !props.paneId) return false
  const target = resolvePaneDrop(payload.pointer, { sourcePaneId: props.paneId })
  if (!target) return false

  if (tabGroups.groupOf(payload.id)) tabGroups.removeFromGroup(payload.id)
  let paneId = target.paneId
  if (target.zone !== 'center' && target.zone !== 'tabstrip') {
    paneId = createPaneForDrop(target) || target.paneId
  }
  // 视图页签不吃 placeTab 的 makeActive：`leaf.active` 按不变式只装文件 id
  // （editorViews.show 的说明），且「视图盖住窗格」判的是 editorViews 的
  // `state[id].active`（activeViewIdIn）—— placeTab 摸不到那一层，只搬页签的话
  // 页签过去了、内容却永远「点不开」（用户 2026-11-18 报的另一半 bug）。
  // 激活交给 focusTab：activateView → show() 翻 open/active、焦点交给宿主窗格，
  // 与点这条页签本身是同一条路。文件页签维持 makeActive，行为不变。
  const isView = isViewId(payload.id)
  placeTab(payload.id, {
    paneId,
    // 页签栏落点 = 插到指针所在的那两格之间；中心区也按条带位置插（指针在正文里时
    // insertIndexAt 返回 undefined，等于追加到末尾）；边缘落点刚切出来的新窗格是空的，
    // 下标没有意义。
    index:
      target.zone === 'center' || target.zone === 'tabstrip'
        ? insertIndexAt(paneId, payload.pointer)
        : undefined,
    makeActive: !isView,
  })
  if (isView) focusTab(payload.id)
  tabGroups.removeEmptyGroups()
  tabGroups.normalizeRuns()
  clearPaneTabDrag()
  clearPaneDropHint()
  return true
}

/**
 * 页签 pointerdown（2026-10-20 十四改「按下即获焦」；十九改给触屏开口子）：
 * **鼠标 / 笔**在 pointerdown 瞬间就把 activeId 切过去，不等 click、也不等拖动阈值 ——
 * 被拖页签当即穿上激活态样式，包络线经 MutationObserver 立即重绘成包裹它的形态，后续
 * pointermove 全程跟着走。三条豁免：中键（关页签，Chrome 同款不抢焦）、落点在关闭
 * 按钮上（`.editor-tabs__close` 的 click.stop 关闭，按下那一下不能顺带切走别的焦点）、
 * 以及 ⌘ / Ctrl + 单击（只开题目，不抢焦 —— 见下面那条注释）。
 * 走 focusTab 而不是 activate：这里的时机在拖拽开始前，绝不能吃掉拖拽收尾那 300ms
 * 的 click 抑制窗口。
 *
 * **触屏不在这里切**（十九改）：手指落在页签上很可能只是想横向滚一下条带，按下就切
 * 会让「滚着看一眼」变成「连着切了三个文件」。触屏的两个出口在 useTabDrag 里 ——
 * 轻点（<200ms、<10px）走 onTap、真正开拖走 onDragStart，两条都会回来切页签。
 */
function onTabPointerDown(event, id) {
  const hitClose = event.target.closest?.('.editor-tabs__close')
  const touch = (event.pointerType ?? 'mouse') !== 'mouse'
  // ⌘ / Ctrl + 单击只开题目，**按下也不抢焦点**（与树行同一条语义：修饰键不是「看这个文件」，
  // 是「开它的题目页」）。没链接就照旧按下即获焦。
  const problemClick = !touch && isProblemClick(event) && !!tabProblemUrl(id)
  // 分隔条手势持有期间「按下即获焦」让位（2026-11-18 口径「冲突优先分隔条」）：
  // 双指并发时那一下按下是落在分隔条手势的回合里的，切焦点等于第二个手势插队。
  // 触屏本就不在这里切（见下），useTabDrag 的入口让位把建档一并拦了。
  if (event.button !== 1 && !hitClose && !touch && !problemClick && !paneResizing.value) focusTab(id)
  // × 上按下连拖拽起手都不给：关按钮不是拖把柄，按住 × 横移不该拖走页签
  if (!hitClose) dragPointerDown(event, id)
}

/**
 * 视图页签（设置 / Codeforces）pointerdown：与文件页签同一套判据（鼠标按下即获焦、
 * 触屏等 tap）。激活同样走 tabFlow.focusTab —— 它会自己判类型，本文件不必再分一套。
 */
function onViewPointerDown(event, viewItem) {
  const hitClose = event.target.closest?.('.editor-tabs__close')
  const touch = (event.pointerType ?? 'mouse') !== 'mouse'
  // 与 onTabPointerDown 同一条让位规则：分隔条手势持有期间不抢焦点
  if (event.button !== 1 && !hitClose && !touch && !paneResizing.value) focusTab(viewItem.id)
  if (!hitClose) dragPointerDown(event, viewItem.id)
}

/** 触屏轻点：切页签（文件与视图同一条路）、芯片折叠 / 展开分组。
 *  这里已经晚了 click 一步（useTabDrag 先压了 click 抑制），所以两条路只走一条。 */
function onStripTap({ id, gid }) {
  if (gid) {
    const group = tabGroups.groupOfId(gid)
    // fromGesture: 抑制标记是 useTabDrag 为「紧随其后的 click」压的，
    // 不是给这条手势路径设的 —— 不绕过的话芯片会被连点两次（展开又折叠）
    if (group) toggleGroup(group, { fromGesture: true })
    return
  }
  if (id) {
    focusTab(id)
    revealFocusedTab()
  }
}

/** 触屏拖拽真正开始的那一帧：拖谁就切谁（与鼠标「按下即获焦」对齐）。
 *  芯片没有 id，搬组不改焦点。 */
function onStripDragStart({ id, gid }) {
  if (gid || !id) return
  focusTab(id)
}

/**
 * 触屏长按满 500ms 仍不动：弹各自的菜单。两条路的锚点**故意不同**（2026-11-13）：
 *   · 页签 → 手指位置（原生菜单就是这么弹的）；
 *   · 分组卡片 → **芯片矩形**（与右键完全同一个预设锚点），不用手指位置。
 * 后者是用户的口径：「长按弹出的位置直接就是预设位置」。原因不只是审美 ——
 * 真机在长按判定的同一时刻还会派发一发 `contextmenu`（系统长按菜单），那一发走到
 * 芯片上的 `@contextmenu` 就按**芯片矩形**再开一次卡片；锚点若取手指，卡片会先出现在
 * 手指下、随即被第二次打开拽回芯片下方，看着就是「先闪一下再跳到预设位置」。
 * 两处锚点对齐之后，这一发（哪怕真漏进来）落在同一个坐标上，不再产生位移 ——
 * 触屏和右键弹出的卡片因此只有一处区别：手指按住时芯片自己有放大反馈（`--armed` 那条），
 * 量到的左缘会比静止态偏左几像素，看着仍是「从芯片左下方长出来」。
 */
function onStripLongPress({ id, gid, x, y }) {
  if (gid) {
    const group = tabGroups.groupOfId(gid)
    if (!group) return
    const chip = chipOfGroup(gid)
    // 芯片查不到（组刚被折叠 / 重排到别处）时退回手指位置：位置差一点也好过弹不出来
    if (chip) openGroupCardFromChip(group, chip)
    else openGroupCardAt(group, x, y + 12)
    return
  }
  const item = stripItemOf(id)
  if (item) openTabMenuAt(item, { preset: 'cursor', x, y, offsetY: 12 })
}

/**
 * 条带上某组的芯片元素。芯片不看 `data-strip-id`（拖拽的落点数学里组由成员段代表，
 * 见模板上那段注释），认的是 `data-group-id`。
 * @param {string} gid
 * @returns {HTMLElement|null}
 */
function chipOfGroup(gid) {
  return rootEl.value?.querySelector(`.editor-tabs__chip[data-group-id="${CSS.escape(gid)}"]`) ?? null
}

/** 条带里某一项（文件页签 / 合成视图页签）的渲染描述 —— 长按要按 id 反查回来 */
function stripItemOf(id) {
  if (!id) return null
  return stripItems.value.find((it) => (it.kind === 'file' || it.kind === 'view') && it.id === id) ?? null
}

/** 拖动落盘：页签拖动先照旧改顺序，再按实时归属结算被拖那张的成员关系，最后摘掉被拖空
 *  的组（拖拽期间空组的芯片故意保留 —— 反悔往回拖还能吸进去，松手才真正销毁）。
 *  芯片拖动（十八改）：搬组不改成员关系，整段成员挪到落点即可（moveStripRun）。
 *  instantSwap 顶起一拍：提交重排的那一帧 TransitionGroup 不发 FLIP —— 各页签从
 *  拖拽 / 让位位置到新车位的补间由 useTabDrag 的 settle() 统一做，两套动画叠着会打架。 */
function onStripDrop(payload, index) {
  instantSwap.value = true
  // 松手落在**另一片窗格**上：搬家，不走本条的排序 / 入组结算（见 moveAcrossPanes）
  if (moveAcrossPanes(payload)) {
    nextTick(() => {
      instantSwap.value = false
    })
    return
  }
  if (payload.kind === 'group') {
    moveStripRun(tabGroups.membersOf(payload.gid), index)
    // 二十四改：整段搬移的落点若落在**另一个组**的成员之间，那个组会被劈成两段
    //（渲染成两枚芯片）。所有落盘出口统一在这里把每组的成员重新贴成一段。
    tabGroups.normalizeRuns()
  } else {
    moveStripItem(payload.id, index)
    if (payload.liveGid === undefined) {
      // 没带实时归属（防御分支，正常提交路径都会带）：兜底走落点启发式
      tabGroups.syncAfterDrop(payload.id)
    } else {
      const before = tabGroups.groupOf(payload.id)?.id ?? null
      if (payload.liveGid && payload.liveGid !== before) tabGroups.addToGroup(payload.id, payload.liveGid)
      else if (!payload.liveGid && before) tabGroups.removeFromGroup(payload.id)
      tabGroups.removeEmptyGroups()
      tabGroups.normalizeRuns()
    }
  }
  nextTick(() => {
    instantSwap.value = false
  })
}

// ------------------------------------------------------------ 右键菜单与分组卡片

/** 页签上的右键菜单（ContextMenu 是 Teleport 到 body 的通用件，文件树同款） */
const menu = ref(null)

/**
 * 这个文件页签有没有可打开的题目链接。判据与出图都在 `services/problemMeta.js`
 * （`problemUrlOf` / `openProblemUrl`）—— 与资源管理器右键菜单、树行上的 ⌘ / Ctrl + 单击
 * 是同一份实现，别在这里另写一套 URL 校验。
 * @param {string} id 文件页签的节点 id
 * @returns {string}
 */
function tabProblemUrl(id) {
  return problemUrlOf(getNodeById(id)?.meta)
}

/**
 * 这个文件页签的题通过了吗（CF 账号 AC 或手动标记，见 services/solvedIndex.js）。
 * 判据与文件树那一行同一个函数（`isSolvedNode`）—— 两处不会对同一道题给出两种答案。
 * @param {string} id
 * @returns {boolean}
 */
function isSolvedTab(id) {
  return isSolvedNode(getNodeById(id))
}

/** 切换这个页签的「已通过」手动标记（自动命中的切换不动，判据在 solvedIndex 里） */
function toggleTabSolved(id) {
  const url = tabProblemUrl(id)
  if (url) toggleSolvedUrl(url)
}

/**
 * 在新标签页打开这个页签对应的题目。返回「到底开没开」—— ⌘ / Ctrl + 单击要靠它决定
 * 要不要退化成普通单击（没链接时照旧切页签）。
 * @param {string} id
 * @returns {boolean}
 */
function openTabProblem(id) {
  return openProblemUrl(getNodeById(id)?.meta)
}

/**
 * 这一次点击是不是「打开题目」的手势（⌘ / Ctrl + 单击）。
 * 平台主修饰键按 IS_MAC 分岔：macOS 上 Control + 单击是系统右键，不能拿来当「打开」
 * （与 FileTreeItem 的判据同款）。
 * @param {MouseEvent} event
 * @returns {boolean}
 */
function isProblemClick(event) {
  return isPrimaryModifier(event)
}

/**
 * 页签右键：文件页签给「打开题目」（有链接才给）+ 分组两项 + 关闭；合成视图页签只有关闭。
 * 关闭这一项两类共用一个 id（`close`）—— 关的动作归 tabFlow.closeTabItem，它按 id 自己判类型。
 * 「打开题目」与文件树同款：右列不是 keydown 组合键，而是 ⌘ / Ctrl + 单击这个**手势**本身，
 * 走不了 formatCombo，但它是真的能按的，所以照旧填右列。
 * @param {{kind: string, id: string}} item stripItems 里那一项
 */
function buildTabMenuItems(item) {
  if (item.kind !== 'file') return [{ id: 'close', label: t('app.tabs.closeTab') }]
  const items = []
  if (tabProblemUrl(item.id)) {
    items.push({
      id: 'open-url',
      label: t('app.tabs.openUrl'),
      shortcut: t('app.tabs.openUrlPointer', { mod: primaryModLabel.value }),
      // 「单击」画成一枚指针，与资源管理器那份菜单同一个口径（见 ContextMenu 的 shortcutIcon）
      shortcutIcon: 'pointer',
    })
  }
  // 「已通过」标记：与文件树右键菜单同一份文案与判据（cf.solved.*）。
  // 锁住的（CF 上的 OK 提交 / 本站刚交过 AC）时**不给这一项** —— 手动取消不了
  // （见 solvedIndex 文件头）。
  const url = tabProblemUrl(item.id)
  if (url) {
    const source = solvedSourceOfUrl(url)
    if (!solvedLockedOfUrl(url)) {
      items.push({
        id: 'toggle-solved',
        label: source === 'manual' ? t('cf.solved.unmark') : t('cf.solved.mark'),
      })
    }
  }
  if (items.length) items.push({ id: 'div-open', divider: true })
  items.push(
    tabGroups.groupOf(item.id)
      ? { id: 'remove-from-group', label: t('app.tabs.removeFromGroup') }
      : { id: 'add-to-new-group', label: t('app.tabs.addToNewGroup') },
  )
  items.push({ id: 'div-close', divider: true })
  items.push({ id: 'close', label: t('app.tabs.closeTab') })
  return items
}

/**
 * 页签右键（条目见 buildTabMenuItems：打开题目 / 分组 / 关闭）。
 * @param {MouseEvent} event
 * @param {{kind: string, id: string}} item stripItems 里那一项
 */
function openTabMenu(event, item) {
  event.preventDefault()
  const anchorRect =
    event.currentTarget instanceof Element ? event.currentTarget.getBoundingClientRect() : null
  openTabMenuAt(item, {
    preset: anchorRect ? 'element-y' : 'cursor',
    x: event.clientX,
    y: event.clientY,
    anchorRect,
  })
}

/**
 * 在指定位置弹页签菜单（右键与触屏长按共用；长按拿不到 MouseEvent，只有坐标）。
 * @param {{preset: string, x: number, y: number, anchorRect?: DOMRect|null, offsetY?: number}} policy
 *   声明式定位策略：右键给 `element-y`（纵向贴页签上下沿，绝不压住文件名），
 *   长按给 `cursor` + `offsetY: 12`（落在指尖下方）。
 */
function openTabMenuAt(item, policy) {
  menu.value = { policy, tabId: item.id, items: buildTabMenuItems(item) }
}

function onMenuSelect(id) {
  const m = menu.value
  // 选中即收：菜单留着手感很怪，而且它盖住的那片区域会吞掉下一次按下（实测踩过：
  // 开着菜单直接去拖页签，第一下 pointerdown 落在菜单上被dismiss，拖拽没起手）
  menu.value = null
  if (!m) return
  if (id === 'open-url') openTabProblem(m.tabId)
  else if (id === 'toggle-solved') toggleTabSolved(m.tabId)
  else if (id === 'add-to-new-group') tabGroups.createGroupWithTab(m.tabId)
  else if (id === 'remove-from-group') tabGroups.removeFromGroup(m.tabId)
  else if (id === 'close') closeTabItem(m.tabId)
}

/* ------------------------------------------------------------ 展开 / 折叠的动画
   （2026-10-20 加）折叠后的成员是 `display: none`，可它们在 TransitionGroup 眼里始终是
   「同一批 key 没进没出」—— 展开时 Vue 逐个记位置，隐藏元素量出来的 rect 全是 0，于是给
   每一张算出一段「从条带左端飞回来」的 move 补间，再叠上当场出现的最终宽度，看着就是乱飞。
   所以折叠 / 展开这一段**不走 TransitionGroup**：自己量宽度，用 Web Animations 逐帧改
   width + padding + opacity，兄弟页签跟着 flex 逐帧重排滑过去 —— 与 Chrome 收放标签组同款。
   三件配套，少一件就出问题：
   · 动画期间把组 id 记进 `animatingGroups`：模板据此**暂缓** is-group-hidden，否则
     display: none 在动画开始前就把元素整个拿掉，什么都看不见；
   · 同一个标志同时把 `:name` 切成 `tab-instant`（无 `-move` 类）：Vue 于是整段跳过
     move-FLIP，位移只由宽度动画驱动，不会两层叠加；
   · 展开时元素还藏着、量不到宽度 —— 先在同一个任务里临时放出来量自然宽度、随即压回 0
     （浏览器不会在任务中间绘制，看不到闪一下）。
   收尾统一走 finishGroupAnim：**先清内联 → 再让 animatingGroups 触发重渲染（折叠的
   display: none 落下去）→ 最后 cancel 动画**。顺序反了会在中间露一帧全宽（折叠）或
   宽度 0（展开）—— 清内联时动画的 fill: both 还托着终态，所以那时不会跳。 */
const animatingGroups = reactive(new Set())
const groupAnims = new Map()

function memberElsOf(gid) {
  return rootEl.value
    ? [...rootEl.value.querySelectorAll(`.editor-tabs__item[data-group-id="${gid}"]`)]
    : []
}

function resetGroupAnimInline(el) {
  el.style.width = ''
  el.style.paddingLeft = ''
  el.style.paddingRight = ''
  el.style.opacity = ''
  el.style.display = ''
  el.style.pointerEvents = ''
  // 宽度动画期间的内容裁切与（折叠时）反圆角脚避让，见样式表
  el.classList.remove('is-collapsing', 'is-expanding')
}

/** 打断进行中的折叠 / 展开（连点芯片时）：取消动画、清内联、解锁重渲染 */
function cancelGroupAnim(gid) {
  const rec = groupAnims.get(gid)
  if (!rec) return
  for (const a of rec.animations) a.cancel()
  for (const el of rec.els) resetGroupAnimInline(el)
  groupAnims.delete(gid)
  animatingGroups.delete(gid)
}

/**
 * @param {string} gid
 * @param {{els: HTMLElement[], animations: Animation[]}} rec
 * @param {{reveal?: boolean}} [opts] `reveal`：这次收尾是**展开**，完了把条带往右让一点
 *   （见 revealExpandedGroup）
 */
function finishGroupAnim(gid, rec, { reveal = false } = {}) {
  if (groupAnims.get(gid) !== rec) return
  for (const el of rec.els) resetGroupAnimInline(el)
  groupAnims.delete(gid)
  animatingGroups.delete(gid)
  nextTick(() => {
    for (const a of rec.animations) a.cancel()
    // 排在 cancel 之后：fill: both 还托着终态时量到的 offsetLeft / offsetWidth 未必是布局值，
    // 撤掉动画再滚，落点才是最终几何
    if (reveal) revealExpandedGroup(gid)
  })
}

/** 展开后往右滚时，组尾右缘与条带右缘之间留的余量。取激活页签那只右下外扩脚的宽度
 *  （`.editor-tabs__item--active::after`：8×8、`right: -8px`，画在盒子外面）：正好滚到
 *  「组尾贴住条带右缘」的话，那只脚会被滚动容器裁平，选中的圆角看着被切了一刀。 */
const GROUP_REVEAL_GUTTER = 8

/** 落点与当前 `scrollLeft` 相差不到这个距离就**不滚**（2026-11-16 用户口径：「当标签页组在最左侧，
 *  点击会发生抖动，添加一个防抖，如果移动的距离小于某个距离，则不会有移动」）。
 *
 *  最左那一组展开时，上面「最多推到芯片贴左缘」那道夹紧给出的是 `chip.offsetLeft`，而芯片带
 *  `margin: 0 6px` —— 落点只有 6px。实测（900px 窗口 / 八张页签全在一组、组在条带最左）：
 *  展开 `scrollLeft` 0 → 6，收起时内容缩回去、`max` 归 0，浏览器把 `scrollLeft` 夹回 0，
 *  于是每点一下条带就左右各抖 6px。阈值取 12（大于那 6px 边距，又小到「少滚 12px」肉眼看不出）：
 *  短于它的行程一律不做，条带原地不动。 */
const GROUP_REVEAL_MIN_STEP = 12

/**
 * 展开组之后把条带往右滚一点（2026-11-16 用户口径：「在展开一个标签页组的时候，如果标签页组
 * 在最右边，有的时候会导致整体的宽度增加，我想让滚动条往右滚动一点，看到更多的标签页组的
 * 内容」）。
 *
 * 条带是 overflow-x 的滚动容器（滚动条本身隐藏），展开只让 `scrollWidth` 变大、`scrollLeft`
 * 原地不动 —— 组贴着右缘时，新露出来的成员全在可视区**右边**，看不到也够不着。实测 760px
 * 窗口 / 六张页签 / 组在最右：展开前后 `scrollLeft` 都是 91，而组尾右缘从可视区右侧跑出去
 * 192px（页面本身没被撑宽，撑宽的是条带内容）。
 *
 * 落点：把组尾右缘推到可视区右缘（外加一只脚的余量），两头夹紧 ——
 * · **只往右滚**：往左拉回会把人正在看的邻签甩走；
 * · **最多推到芯片贴左缘为止**：组比可视宽度还宽时，认得出「这是哪一组」比看全所有成员要紧；
 * · **不到 GROUP_REVEAL_MIN_STEP 的行程不做**（见上，最左那组的 6px 抖）。
 *
 * **不做逐帧跟随**：展开动画期间成员的 offsetLeft 还是收拢态，跟着量只能滚到中途，还会和
 * 动画抢布局；等收尾（内联宽度与 `fill: both` 都撤掉）一次性 smooth 过去，正好接上那 180ms
 * 的宽度动画。
 * @param {string} gid 刚展开的组
 */
function revealExpandedGroup(gid) {
  // 连点芯片（展开 → 当场折叠）：这条会晚一步才跑到这里，组已经折回去了就不该再滚
  if (tabGroups.groupOfId(gid)?.collapsed) return
  const strip = rootEl.value?.querySelector('.editor-tabs__strip')
  if (!strip) return
  const chip = strip.querySelector(`.editor-tabs__chip[data-group-id="${gid}"]`)
  const members = [...strip.querySelectorAll(`.editor-tabs__item[data-group-id="${gid}"]`)].filter(
    (el) => !el.classList.contains('is-group-hidden'),
  )
  if (!chip || !members.length) return
  const max = strip.scrollWidth - strip.clientWidth
  if (max <= 0) return
  // 内容坐标：条带是定位祖先（position: relative），offsetLeft 与 SVG 包络线、滚动条吃的
  // 是同一套坐标（条带没有内边距），且 offsetWidth 不受 FLIP 的 transform 影响
  const right = Math.max(...members.map((el) => el.offsetLeft + el.offsetWidth))
  // 取整：落点里全是小数（offsetWidth 常带 .5），不取整会留下半像素的行程，回回都要认定「能滚」
  const target = Math.round(
    Math.min(right + GROUP_REVEAL_GUTTER - strip.clientWidth, chip.offsetLeft, max),
  )
  if (target - strip.scrollLeft < GROUP_REVEAL_MIN_STEP) return
  strip.scrollTo({ left: target, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
}

/**
 * 折叠组的焦点转移（2026-10-20 十四改，需求 2 的状态机；十七改补全折叠兜底）：
 * 焦点（activeId）在被折叠的组里 → 立即交给相邻**可见**页签（先右后左，寻址见
 * tabGroups.findNextVisibleTab，anchor 传组内第一名成员的下标 —— 组内其余成员已被折叠
 * 隐藏，右扫天然越过整段组）；焦点不在组内则不动。
 *
 * **视图页签也是候选（2026-10-26 用户口径「转至离得最近的一个标签页」）**：条带是文件与
 * 合成视图混排的一条序列，紧挨着组的可能就是设置 / Codeforces 页签。以前 findNextVisibleTab
 * 一律跳过视图，于是焦点会越过它落到更远的文件上；整条只剩视图页签时还会误判成「全折叠」
 * 把焦点清空。视图走它自己的激活轴，activeId 装不进视图 id —— 所以先把被藏起来的那个文件
 * 从 activeId 上撤下来（否则关掉视图会露出一张条带里看不见的页签），并记进 lastActiveTabId，
 * 展开时与全折叠兜底同一条路还回去。落地统一走 focusTab（任意类型都由它判）。
 *
 * **全折叠兜底（十七改）**：向右向左都找不到可见页签 = 折叠之后条带上一张页签都看不见了。
 * 这时绝不能把焦点留在被藏起来的那张上 —— 否则编辑区还开着那个文件、页签栏里却找不到它
 * （用户报的「状态幽灵化」）。处理：把它记进组的 `lastActiveTabId`（展开时用来恢复），
 * 然后清空焦点，EditorPane 随之卸掉 model、露出「未打开任何文件」的占位。
 * 十四改当时的口径是「不转移」；十七改按用户要求改成现在这套。曾经用来兜底那条残留的
 * 芯片提示环已于二十八改（2026-10-20 用户口径）删除。
 * @param {string} gid 刚被折叠的组
 */
function transferFocusOutOfGroup(gid) {
  if (tabGroups.groupOf(paneActiveId.value)?.id !== gid) return
  const members = tabGroups.membersOf(gid)
  if (!members.length) return
  const first = Math.min(...members.map((m) => paneTabs.value.indexOf(m)))
  const next = tabGroups.findNextVisibleTab(first, paneActiveId.value, true, paneTabs.value)
  if (next) {
    if (isViewId(next)) {
      const group = tabGroups.groupOfId(gid)
      if (group) group.lastActiveTabId = paneActiveId.value
      clearPaneActive()
    }
    focusTab(next)
    return
  }
  const group = tabGroups.groupOfId(gid)
  if (group) group.lastActiveTabId = paneActiveId.value
  clearPaneActive()
}

/**
 * 展开分组的焦点恢复（十七改，与上面的全折叠兜底配对）：上一次折叠把焦点清空了
 * （全局 activeId 为 null），展开就把焦点还给组里 —— 优先 `lastActiveTabId`（折叠前
 * 最后停着的那个文件），它已经被关掉或摘出组了则退回组内第一名成员。activeId 有值
 * （用户在这期间点开了别的文件）一概不动。
 * @param {string} gid 刚被展开的组
 */
function restoreFocusIntoGroup(gid) {
  if (paneActiveId.value) return
  const members = tabGroups.membersOf(gid)
  if (!members.length) return
  const saved = tabGroups.groupOfId(gid)?.lastActiveTabId
  // 走 focusTab 而不是 setActiveTab：与「点页签」同一条路 —— 合成视图若正盖在编辑区上，
  // 恢复焦点同时要把它让开，否则文件回来了却仍被视图挡着
  focusTab(saved && members.includes(saved) ? saved : members[0])
}

/** 折叠 / 展开之后的焦点结算：折叠走转移（含全折叠兜底），展开走恢复 */
function settleFocusAfterToggle(gid, collapsing) {
  if (collapsing) transferFocusOutOfGroup(gid)
  else restoreFocusIntoGroup(gid)
}

/**
 * 芯片左键：展开 / 折叠这一组（Chrome 的手感 —— 芯片就是这一组的把柄）。
 * **菜单挪到右键**（2026-10-19 用户口径）：左键点芯片弹卡片会被读成「我想折叠，结果弹了个框」。
 * 十八改起芯片可以拖着整组走，所以这里要挡拖拽收尾的 click 抑制 —— 拖完松手那一下的
 * click 不能被读成「我要折叠」。
 *
 * 十九改起触屏的轻点由手势状态机直接调到这里（onStripTap），那条路要先压 click 抑制、
 * 再自己走一次 —— 传 fromGesture 跳过抑制检查，否则标记被这里吃掉，紧随其后的 click
 * 又会再折叠一次（展开完当场收起）。
 * @param {{id: string, collapsed: boolean}} group
 * @param {{fromGesture?: boolean}} [opts]
 */
function toggleGroup(group, { fromGesture = false } = {}) {
  if (!fromGesture && consumeClickSuppression()) return
  const gid = group.id
  const collapsing = !group.collapsed
  cancelGroupAnim(gid)
  const els = memberElsOf(gid)
  if (!els.length) {
    tabGroups.toggleCollapsed(gid)
    settleFocusAfterToggle(gid, collapsing)
    return
  }

  const widths = new Map()
  if (collapsing) {
    // 此刻还看得见，直接量（offsetWidth 不受 FLIP 的 transform 影响，量的就是布局宽度）
    for (const el of els) widths.set(el, el.offsetWidth)
  } else {
    // 还藏着：临时放出来量自然宽度，随即压回 0
    for (const el of els) {
      el.style.display = 'inline-flex'
      widths.set(el, el.offsetWidth)
    }
    for (const el of els) {
      el.style.width = '0px'
      el.style.paddingLeft = '0px'
      el.style.paddingRight = '0px'
      el.style.opacity = '0'
    }
  }
  // 内容的裁切交给 .editor-tabs__content（不再给盒子上 overflow: hidden —— 那会把
  // 激活签画在盒子外面的 8px 反圆角脚一起裁掉）
  for (const el of els) {
    el.style.pointerEvents = 'none'
  }

  animatingGroups.add(gid)
  tabGroups.toggleCollapsed(gid)
  // 焦点结算（十七改）：折叠 → 转给相邻可见页签、全折叠则清空；展开 → 恢复上次的焦点。
  // 必须在 toggleCollapsed 之后调：isHiddenTab 的判据吃的就是刚翻面的 collapsed 标志
  settleFocusAfterToggle(gid, collapsing)

  nextTick(() => {
    const rec = { els, animations: [] }
    groupAnims.set(gid, rec)
    // 减弱动效：跳过 WAAPI，直接走收尾（先清内联，再让重渲染落 display: none）
    if (prefersReducedMotion()) {
      finishGroupAnim(gid, rec, { reveal: !collapsing })
      return
    }
    for (const el of els) {
      const natural = widths.get(el) ?? 0
      if (!natural) continue
      // 宽度动画期间由内容包裹层裁切；折叠末段宽度会小于两只脚相加的 16px，
      // 提前 60ms 把反圆角脚淡出，免得左右页签的脚互相顶穿（见样式表）。
      el.classList.add(collapsing ? 'is-collapsing' : 'is-expanding')
      // 首尾两帧的 padding 与 .editor-tabs__item 的 `0 6px 5px 9px` 对齐 ——
      // 宽度收到 0 时内边距也得跟着收，否则盒子的下限还留在 15px。
      // min/max/flex 一并钉死：页签自身的 min-width 会让折叠末尾卡住再突跳。
      const open = {
        width: `${natural}px`,
        minWidth: '0px',
        maxWidth: `${natural}px`,
        paddingLeft: '9px',
        paddingRight: '6px',
        flexGrow: 0,
        flexShrink: 0,
        opacity: '1',
      }
      const shut = {
        width: '0px',
        minWidth: '0px',
        maxWidth: '0px',
        paddingLeft: '0px',
        paddingRight: '0px',
        flexGrow: 0,
        flexShrink: 0,
        opacity: '0',
      }
      rec.animations.push(
        el.animate(collapsing ? [open, shut] : [shut, open], {
          duration: TAB_ANIM_MS,
          easing: TAB_ANIM_EASE,
          fill: 'both',
        }),
      )
    }
    if (!rec.animations.length) {
      finishGroupAnim(gid, rec, { reveal: !collapsing })
      return
    }
    Promise.all(rec.animations.map((a) => a.finished.catch(() => null))).then(() =>
      finishGroupAnim(gid, rec, { reveal: !collapsing }),
    )
  })
}

/* ------------------------------------------------ 分组包络线（SVG 统一绘制，2026-10-20 十改）
   Chrome 原生 Tab Group 的连续包络线：整条线（无激活 = 底部一条水平线；有激活 = 从线面
   经左下外扩脚、竖边、左上圆角、顶边、右上圆角、竖边、右下外扩脚回到线面的**一条连续
   path**）由一个盖在条带内容上的 SVG 图层统一画，几何全部现场量 DOM —— 此前「成员各画
   一段 inset 下划线 + 选中成员背景渐变描边 + 两只圆环脚伪元素 + 挖缺」的零散 CSS 已整段
   删除（用户口径：那样画左下 / 右下角会出现断裂和向内弯曲）。 */
const GROUP_LINE_R = 8
/** 选中页签的底色比页签盒**上抬**多少（2026-10-20 用户口径「被选中的样式高度应该和高亮的
 *  区域高度对齐」）。页签盒只有 30px 且贴底；选中块的**上缘**用 box-shadow 往上多铺 2.5px
 *  （见样式表 `--active` 那条），下缘照旧铺到条带底缘、与编辑区连成一片。
 *  ⚠️ 三处必须同值：这里的 TAB_RAISE、`:hover::before` 的 `inset: -2.5px 0 0 0`、
 *  `--active` 的 `box-shadow: 0 -2.5px …`。（2026-11-30 上午「内缩圆角块」版本曾把
 *  悬停高光与这道檐解耦成两处，同日悬停形状改回旧版后恢复三处同源。） */
const TAB_RAISE = 2.5
/**
 * 【几何不进响应式】（2026-11-11 按用户审阅的方案重写）
 * 模板只按 `tabGroups.tabGroups.groups` 渲染每组的 `<g>` —— 组一从状态里消失，那个 `<g>`
 * 就在**当帧**被卸载，线与芯片、组员落在同一次 patch 里退场（2026-11-10 用
 * `visibleGroupLines` 过滤想达到的正是这件事，现在由列表渲染直接做到，那 5 个响应式变量
 * 全部删除）。而 `d` / `width` / `--group-c` 这三样每帧都可能变的东西**直写 SVG DOM**。
 *
 * 为什么非绕开响应式不可：`groupLines` 一旦是被模板依赖的 ref，逐帧写它就是逐帧重渲染
 * 整个 EditorTabs —— 每帧重置一次渲染与计时，动画永远收敛不了（2026-10-20 实测 1.2s 内
 * 761 次 childList 变更、补间卡在 currentTime 0 永不出第一帧）。
 * 2026-12-01 起页签宽度动画统一走 WAAPI（不进响应式、不写内联），逐帧跟随只需读几何 +
 * 直写 SVG DOM，量 rect 与写路径都不再惊动 Vue 的渲染。
 */
const glineSvgEl = ref(null)

/** 上一次测量结果的签名。**必须比对后再写 DOM**：签名不变还去写 `d` 的话，浏览器每帧都要
 *  重新解析路径、重描一遍（`d` 是字符串属性，Vue / DOM 都没有「值相同就跳过」这层优化），
 *  而绝大多数测量（观察者的一次合帧、拖拽暂停不动的那几帧）几何根本没变。 */
let glineSig = ''

/** 上一次写给 SVG 的宽度。跟签名同理：值没变就别碰 `style.width`（改它会让 SVG 重排） */
let glineWidthVal = 0

/**
 * 上一次测量后**一层线都没画**（无分组 / 全折叠 / 只剩退场残影）。
 * 有了它，`measureGroupLines` 才能在一次布局读取都不做的情况下早退：判断「没有 chip」
 * 只需要查一次 DOM 树（不触发布局），而 `getBoundingClientRect()` / `scrollLeft`
 * 会强制浏览器同步算一遍布局 —— 在没有分组的页面上，普通页签的每一次拖拽、每一次
 * FLIP 补位都会叫到这里，那一遍布局纯属白算。
 * 不能拿 `!glineSig` 代替：签名里并入了已挂载 `<g>` 的数量，清空后的签名是 `0@` 而非空串。
 */
let glineEmpty = true

/**
 * 这个元素是不是正在退场（TransitionGroup 的离场过渡里，它还留在 DOM 上，带 `-leave-active`）。
 * 包络线**不认退场元素**：被关掉的页签、被删掉的组在 120ms 的淡出里仍然挂着自己的
 * data-group-id，把它们量进去，线就会跟着那半透明的残影多留一会儿。跳过的直接后果是
 * 「组一删、线当场跟着组员一起退场」，而不是等残影散尽。
 * @param {Element} el
 */
function isLeaving(el) {
  return (
    el.classList.contains('tab-leave-active') ||
    el.classList.contains('tab-instant-leave-active')
  )
}

function measureGroupLines() {
  const strip = rootEl.value?.querySelector('.editor-tabs__strip')
  const svg = glineSvgEl.value
  if (!strip || !svg) return
  // 先查 chip（纯 DOM 树查询，不触发布局），**再**去读 rect / scrollLeft。
  // 顺序反了对没有分组的页面就是白算一遍布局：普通页签的每次拖拽、每次 FLIP 补位都会
  // 叫到这里，而这里根本没有线要画。零线且已清空时直接走人。
  //
  // 选择器里一次排掉「折叠的」与「退场中的」：折叠组不画线；带 `-leave-active` 的芯片是
  // 已删组的残影（还在 120ms 淡出里）。早退判据因此也准 —— 若只数「有没有 chip 元素」，
  // 删组后的那 120ms 残影会让每一帧都白跑一遍完整测量，而结果是零行。
  const chips = strip.querySelectorAll(
    '.editor-tabs__chip[data-group-id]:not(.editor-tabs__chip--collapsed)' +
      ':not(.tab-leave-active):not(.tab-instant-leave-active)',
  )
  if (!chips.length && glineEmpty && !glineWidthVal) return
  // 条带高必须量**小数**（2026-10-20 用户报「组线下面的横线比上面细」）：35px 在 rem 化 +
  // 界面缩放（如 1.1）之后是 38.5px，clientHeight 会取整成 39 —— 底边线锚在 h-1 = 38、
  // 2px 描边要占到 39，而 SVG 视口只有 38.5，下沿被裁掉半像素，看着就比顶边细一档。
  // getBoundingClientRect().height 保留小数，线正好画到条带底、粗细与顶边一致。
  const stripRect = strip.getBoundingClientRect()
  const h = stripRect.height
  // 视觉几何：getBoundingClientRect 换算回条带**内容坐标**（含 scrollLeft）。用 rect 而不是
  // offsetLeft，是因为 rect 带着 transform —— 拖拽的实时让位、让位滑动的中途、FLIP 补位、
  // WAAPI 展开动画改的宽度全都反映在 rect 上，包络线才能逐帧贴合页签的**视觉**位置。
  const originX = stripRect.left - strip.scrollLeft
  // **每个元素只量一次**：一次测量里同一个成员要被问 5～8 次（排序比较、两端极值、激活成员的
  // 左右缘），每次都 getBoundingClientRect 就是同一份布局结果反复取。顺带把结果量化到
  // 0.5px —— 补间末端的浮点残差（如 271.0000001 与 270.9999999）会让签名每帧都"变"，
  // 于是每帧重写一遍 `d`、每帧重描一遍，而肉眼完全看不出差别。
  const rectCache = new Map()
  const getBox = (el) => {
    let box = rectCache.get(el)
    if (!box) {
      const r = el.getBoundingClientRect()
      const left = Math.round((r.left - originX) * 2) / 2
      const width = Math.round(r.width * 2) / 2
      box = { left, width, right: left + width }
      rectCache.set(el, box)
    }
    return box
  }
  // 拖拽中的**实时归属预览**：被拖页签的 data-group-id 还是旧值（真实归属松手才提交），
  // 包络线必须按 useTabDrag 维护的实时归属画 —— 从旧组的成员里剔掉它、往实时归属的那组
  // 并入它（拖进哪组、线就当场拉长包到哪；拖出组，线当场收缩）。
  const dragEl = draggingId.value
    ? strip.querySelector(`.editor-tabs__item[data-strip-id="${draggingId.value}"]`)
    : null
  const rows = []
  // 「右端收口」（2026-10-20 二十四改，用户口径「最右边为直线的时候，缩短一点它的长度，让它
  // 正好能露出右边的标签选中的时候的圆角」；二十五改去掉「右邻选中」这个前置；二十六改按用户
  // 口径「无论右边有没有页签，都缩短这个线尾」把「右邻是不是页签」也去掉）：
  // **右端是直线（组尾没有激活成员接下去画）就一律内收 r px，不看右邻是谁、有没有。**
  // 收口本身是为了让出右邻选中时它左下外扩脚占的那一格（样式表
  // `.editor-tabs__item--active::before`：8×8、left: -8px、半径 8 的凹弧）—— 组线 2px 宽、
  // 画在 y=h-1，那两行会把弧的下沿横着削平，看上去就是「选中的圆角被一条直边切掉」。
  // 往回收 **r px** 正好停在弧与底边的切点：圆心在 (x1-r, h-r)，(x1-r, h) 处切线水平，
  // 线尾与圆弧相切 —— 不交叉，也不在中间留缝（半圆半径与脚同值，改 r 时两边一起改）。
  // 无条件收还顺带消掉三种「跟着右邻跳」的情形：右邻选中 / 未选中切换、右邻是另一组芯片、
  // 右邻不存在（组在条带最末）—— 以前这三种落点不同，现在线尾位置只由组尾自己决定。
  const straightTail = (end, floor) => Math.max(end - GROUP_LINE_R, floor)
  // ⚠️ maxX 只能从**元素几何**取，绝不能拿 strip.scrollWidth 当初值：SVG 是条带的子元素，
  // scrollWidth 会把 SVG 自己的宽度算进去 —— 以 scrollWidth 为底就变成「宽 = scrollWidth + 1
  // → SVG 变宽 1px → scrollWidth 跟着大 1 → 再测再 +1」的自增长反馈（2026-10-20 实测每帧 +1、
  // 1.2s 内 754 次 childList 变更）。没有组时宽 0 即可 —— SVG 里没有任何路径，宽度无意义。
  let maxX = 0
  for (const chip of chips) {
    // 「折叠的不画」「退场中的是残影」这两条已在上面那个选择器里排除掉了（那里要它来做
    // 早退判据，这里不重复判一遍类名）
    const gid = chip.dataset.groupId
    let members = [
      ...strip.querySelectorAll(`.editor-tabs__item[data-group-id="${gid}"]`),
    ].filter((el) => !el.classList.contains('is-group-hidden') && !isLeaving(el))
    if (dragEl) {
      members = members.filter((el) => el !== dragEl)
      if (liveGroup.value === gid) members.push(dragEl)
    }
    if (!members.length) continue
    // 被拖页签并进来后视觉位置未必在 DOM 序末尾（可能还在滑），按视觉左缘排序再取两端
    members.sort((a, b) => getBox(a).left - getBox(b).left)
    // 两端都向成员的视觉极值取：被拖页签从左 / 从右吸进来时，线的两端跟着它的视觉
    // 位置当场拉长，把它整个包进包络线（x0 取 min 是给「从左吸入、页签还压着芯片」
    // 那一段用的 —— 此时页签左缘在芯片左边）
    const x0 = Math.min(getBox(chip).left, getBox(members[0]).left)
    const x1 = Math.max(...members.map((el) => getBox(el).right))
    const active = members.find((el) => el.classList.contains('editor-tabs__item--active'))
    let d
    const fills = []
    if (!active) {
      d = `M ${x0} ${h - 1} L ${straightTail(x1, x0)} ${h - 1}`
    } else {
      // r 预留：两只外扩脚各要向左右多占 r px，路径弧指令见样式表那段的总说明
      const left = getBox(active).left
      const right = left + getBox(active).width
      const r = GROUP_LINE_R
      // 顶边的 y（2026-10-20「缩小高亮区域」）：原先是写死的 1（页签顶到条带顶时才成立）。
      // 现在页签自己矮了 5px、由条带的 align-items: flex-end 从**顶部**让出那一截，
      // 顶边要跟着页签的**实测**上缘走，否则线的顶边会悬在页签上方、把让出来的那一截
      // 又圈回高亮里。offsetTop 相对条带（定位祖先），不受 transform 影响（只影响横向跟手）。
      // 再减 TAB_RAISE：选中页签的底色靠 box-shadow 往上多铺了 2.5px（与悬停高光的上缘齐平），
      // 线不跟着抬就会在块面里往下切 2.5px、看着像画歪了。
      const top = active.offsetTop - TAB_RAISE + 1
      // 激活成员贴着条带最右（is-strip-last，十八改）：右脚没有地方落（条带不为脚预留
      // 内边距），改从页签右缘直落到底收口，楔形填充一并省掉 —— 硬画的话脚会被滚动
      // 容器裁平，还会把条带撑出几像素的假滚动行程
      const atRightEdge = active.classList.contains('is-strip-last')
      d =
        `M ${x0} ${h - 1} L ${left - r} ${h - 1}` +
        ` A ${r} ${r} 0 0 0 ${left} ${h - 1 - r}` +
        ` L ${left} ${top + r}` +
        ` A ${r} ${r} 0 0 1 ${left + r} ${top}` +
        ` L ${right - r} ${top}` +
        ` A ${r} ${r} 0 0 1 ${right} ${top + r}` +
        ` L ${right} ${h - 1 - r}` +
        (atRightEdge ? ` L ${right} ${h - 1}` : ` A ${r} ${r} 0 0 0 ${right + r} ${h - 1}`)
      // 激活成员就是组尾时右脚落地即终点，别再往回画一段线
      if (!atRightEdge && x1 > right + r) {
        d += ` L ${straightTail(x1, right + r)} ${h - 1}`
      }
      // 两只脚的楔形另用一条 path 填激活底色 —— 页签元素的底色盖不到外扩圆角内部
      fills.push(
        `M ${left - r} ${h - 1} A ${r} ${r} 0 0 0 ${left} ${h - 1 - r} L ${left} ${h - 1} Z`,
      )
      if (!atRightEdge) {
        fills.push(
          `M ${right + r} ${h - 1} A ${r} ${r} 0 0 1 ${right} ${h - 1 - r} L ${right} ${h - 1} Z`,
        )
      }
      maxX = Math.max(maxX, atRightEdge ? right : right + r)
    }
    maxX = Math.max(maxX, x1)
    rows.push({ id: gid, colorVar: chip.style.getPropertyValue('--group-c'), d, fills })
  }
  // 签名里并入**已挂载 `<g>` 的数量**：芯片与 `<g>` 都由 tabGroups 驱动，但分成两次
  // patch 落地。若某帧 chip 先到、`<g>` 晚一拍，那一帧算出的行集合与上一帧相同 → 签名不变
  // → 跳过写入 → 新挂上的空 `<g>` 一直没人填 `d`，直到下一次无关的 DOM 变动。把节点数
  // 拼进来就能让「挂载完备性」本身参与比较，这一格恰好补掉。
  const gEls = svg.querySelectorAll('g[data-gline-id]')
  const sig =
    `${gEls.length}@` +
    rows.map((r) => `${r.id}|${r.colorVar}|${r.d}|${r.fills.join(';')}`).join('::')
  glineEmpty = !rows.length
  if (sig !== glineSig) {
    glineSig = sig
    // 直写 DOM，**不经过响应式**：这是整条链路不惊动 TransitionGroup 的关键（见 glineSvgEl
    // 上方那段）。两处写法上的讲究：
    // · `fills` 拼成一条 `d`（多个 M 子路径）—— 同一条 path 的多个子路径共用一次填充，
    //   渲染结果与「两个同 class 的 path」一致，每组从此固定只有一个填充节点；
    // · 命中不到行（组刚没了、`<g>` 还等着被 Vue 摘）就把 `d` 清空，别留一段无人认领的线。
    const rowById = new Map(rows.map((r) => [r.id, r]))
    for (const gEl of gEls) {
      const row = rowById.get(gEl.dataset.glineId)
      const fillEl = gEl.querySelector('.editor-tabs__gline-fill')
      const strokeEl = gEl.querySelector('.editor-tabs__gline-stroke')
      if (!row) {
        fillEl?.removeAttribute('d')
        strokeEl?.removeAttribute('d')
        continue
      }
      gEl.style.setProperty('--group-c', row.colorVar)
      fillEl?.setAttribute('d', row.fills.join(' '))
      strokeEl?.setAttribute('d', row.d)
    }
  }
  // 没有线可画（全折叠 / 只剩退场残影）时宽度归 0：图层不占位，也不留下上一次的宽度
  const width = rows.length ? Math.ceil(maxX) + 1 : 0
  if (width !== glineWidthVal) {
    glineWidthVal = width
    svg.style.width = `${width}px`
  }
}

// 量几何的调度口：DOM 任何相关变动（增删 / 换位 / 类名 / 文案宽度 / 改名）都汇到这里，
// rAF 合帧 —— MutationObserver 一帧内报 N 次也只量一次
let glineScheduled = false
function scheduleGroupLineMeasure() {
  if (glineScheduled) return
  glineScheduled = true
  requestAnimationFrame(() => {
    glineScheduled = false
    const strip = rootEl.value?.querySelector('.editor-tabs__strip')
    if (!strip) return
    // 页签宽度动画（WAAPI）不会触发 MutationObserver 的逐帧回调：观察者只在关闭开始
    // （加 .is-leaving / -leave-active 类）时被叫醒一次。那 180ms 里的几何变化只能靠
    // rAF 逐帧量，所以只要还有宽度动画在跑就挂上跟随循环（见 tabAnimCount）。
    //
    // ⚠️ **挂上循环之后不要 return**：这段回调本身就跑在 rAF 里，`startGlineFollow` 里的
    // requestAnimationFrame(glineTick) 会排到**下一帧**；再 return 掉当帧的 measure，
    // 这一次调度就白跑一趟，线要等下一帧才动。
    if (tabAnimCount > 0) startGlineFollow(TAB_ANIM_MS)
    measureGroupLines()
  })
}

// 展开动画是 WAAPI 逐帧改宽度（不走内联样式、MutationObserver 看不见）；拖拽的实时让位
// 虽然改的是内联 transform（会触发观察者），但包络线要**每帧**贴着页签走，不能靠观察者
// 合帧节流 —— 动画 / 拖拽 / 补位期间一律挂 rAF 循环逐帧量。
let glineRafId = 0
/** 松手后的兜底跟随窗口（ms）：让位（200ms）与 settle 回弹（150ms）两段补间都在
 *  draggingId 归零**之后**才跑，循环不能跟着归零一起停 —— 否则包络线冻在动画起点的
 *  几何上，页签滑完了它才被下一次无关的 DOM 变动拽过去（2026-10-20 自查单第 3 项）。
 *  窗口盖住两段动画；结束时终态几何已被窗口内最后一次测量写进 DOM，自然收敛。 */
const GLINE_SETTLE_MS = 350
let glineSettleUntil = 0
/** 开一段跟随：`durationMs > 0` 时把跟随窗口至少撑到那时（与已有窗口取晚者）。
 *  窗口到点后循环不会立刻死 —— 见 glineTick，最后还要再量一帧才收手。 */
function startGlineFollow(durationMs = 0) {
  if (durationMs > 0) {
    glineSettleUntil = Math.max(glineSettleUntil, performance.now() + durationMs)
  }
  if (!glineRafId) glineRafId = requestAnimationFrame(glineTick)
}
function glineTick() {
  measureGroupLines()
  // 续命条件：分组折叠 / 页签拖动 / 页签宽度动画（WAAPI）只要还有一段在跑就继续逐帧量。
  // `hasGroups` 放在最外层：一层组都没有时，谁在动都不必跟着量（此时 measureGroupLines
  // 已在上方的快速路径里零开销返回，但循环本身也不该再空转）。
  const hasGroups = tabGroups.tabGroups.groups.length > 0
  const isAnimating =
    hasGroups &&
    (animatingGroups.size > 0 ||
      tabAnimCount > 0 ||
      Boolean(draggingId.value) ||
      performance.now() < glineSettleUntil)
  glineRafId = isAnimating ? requestAnimationFrame(glineTick) : 0
}
watch(animatingGroups, () => {
  if (animatingGroups.size) startGlineFollow()
})

/* 非动画路径的展开也要让位（2026-11-16，与 revealExpandedGroup 配对）：`tabGroups` 状态层
   自己把 `collapsed` 翻成 false 的那几处（点开藏在折叠组里的文件 → expandGroupOfActiveTab、
   往折叠组里加页签 → addTabsToGroup）不经过 toggleGroup，收不到 finishGroupAnim 的 reveal，
   组在最右时同样会「展开了却看不见」。这里盯住 true → false 的翻转补一刀。
   **只补没在动画里的组**：芯片点击那条路自己会滚，两边都滚就是两段行程抢同一个 scrollLeft。
   （toggleGroup 里 `animatingGroups.add` 在 `toggleCollapsed` 之前，所以本回调跑到时判据
   已经立起来了。） */
let collapsedMemo = new Map(tabGroups.tabGroups.groups.map((g) => [g.id, g.collapsed]))
watch(
  () => tabGroups.tabGroups.groups.map((g) => `${g.id}:${g.collapsed}`).join(','),
  () => {
    const expanded = tabGroups.tabGroups.groups
      .filter(
        (g) =>
          !g.collapsed &&
          collapsedMemo.get(g.id) === true &&
          !animatingGroups.has(g.id) &&
          !groupAnims.has(g.id),
      )
      .map((g) => g.id)
    collapsedMemo = new Map(tabGroups.tabGroups.groups.map((g) => [g.id, g.collapsed]))
    if (!expanded.length) return
    nextTick(() => {
      for (const id of expanded) revealExpandedGroup(id)
    })
  },
)
// 拖拽起手就把包络线切到逐帧跟随：被拖页签（含它是激活组员时那只外扩脚）与让位滑动
// 的中途位置全部实时反映进 SVG 路径。松手 / 取消后循环**不**立刻停 —— 让位与 settle
// 两段补间还在跑，撑 GLINE_SETTLE_MS 的窗口继续逐帧贴，跑完自然收敛归零。
watch(draggingId, (v) => {
  // 没有任何分组、图层也是空的：拖普通页签根本不需要包络线跟手，连 rAF 都别挂。
  // 判据读响应式状态而不是查 DOM —— 这只是「值不值得开循环」，精确性交给 glineTick。
  if (!tabGroups.tabGroups.groups.length && glineEmpty) return
  startGlineFollow(v ? 0 : GLINE_SETTLE_MS)
})

let glineObserver = null
onMounted(() => {
  nextTick(measureGroupLines)
  // 页签宽度的变化源太多（改名、i18n、图标、关闭按钮显隐……），与其逐个 watch，
  // 不如直接监听条带子树的 DOM 变动统一调度
  const strip = rootEl.value?.querySelector('.editor-tabs__strip')
  if (strip) {
    glineObserver = new MutationObserver((mutations) => {
      // **图层自己的改写不算「条带变了」**：`d` / `width` / `--group-c` 现在是直写 DOM 的，
      // 每帧都在改；不滤掉就是「量一次 → 写一次 → 又当成一次变动去量」的白跑一圈。
      //
      // 只滤 `attributes`，**不滤 `childList`**：`<g>` 的增删是 v-for 的结果，target 正好是
      // 图层元素本身（`closest` 也成立），一起滤掉的话，若某次 `<g>` 的挂载与 `.chip` 的
      // 插入不在同一批微任务里，就会漏掉一次「新建组」的测量。`d` / `width` / `--group-c`
      // 这三样恰好全是属性写入（setAttribute / style.setProperty），按 type 判就够，且更窄。
      const onlyLayerAttr = mutations.every(
        (m) =>
          m.type === 'attributes' &&
          m.target instanceof Element &&
          m.target.closest('.editor-tabs__gline'),
      )
      if (onlyLayerAttr) return
      scheduleGroupLineMeasure()
    })
    glineObserver.observe(strip, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    })
  }
  window.addEventListener('resize', scheduleGroupLineMeasure)
})

onBeforeUnmount(() => {
  glineObserver?.disconnect()
  glineObserver = null
  window.removeEventListener('resize', scheduleGroupLineMeasure)
  if (glineRafId) cancelAnimationFrame(glineRafId)
})

/** 分组卡片（右键芯片弹出）；锚点是芯片自己的矩形下缘 */
const groupCard = ref(null)

/**
 * 分组卡片的锚点（两个入口共用一处定义）：芯片左缘、芯片下缘下移 6px。
 * 右键与触屏长按都走这里 —— 触屏为什么不取手指位置见 onStripLongPress。
 * @param {object} group tabGroups.groups 里的那一项
 * @param {HTMLElement} chip 该组的芯片元素
 */
function openGroupCardFromChip(group, chip) {
  const rect = chip.getBoundingClientRect()
  openGroupCardAt(group, rect.left, rect.bottom + 6)
}

function openGroupCard(group, event) {
  openGroupCardFromChip(group, event.currentTarget)
}

/** 在指定位置弹分组卡片（锚点换算见 openGroupCardFromChip；找不到芯片时的那条兜底也落这里） */
function openGroupCardAt(group, x, y) {
  groupCard.value = { group, x, y }
}

/**
 * 收起条带上的长按浮层（页签菜单与分组卡片共用这一个出口）。
 * 由 useTabDrag 在「菜单弹出后又动起来要拖」时调用（二十二改）：那一刻手势从「看菜单」
 * 改口成「拖页签」，浮层必须让路 —— 它是 Teleport 到 body 的 fixed 元素，
 * 不主动收掉就会盖在被拖页签上一路跟着走。
 */
function dismissStripMenus() {
  menu.value = null
  groupCard.value = null
}

// 被顶替那一格在更新前的宽度，供新页签的宽度过渡当起点（见 onTabEnter）
let swapFromWidth = 0

watch(
  () => paneTabs.value.filter((id) => !isViewId(id)),
  (next, prev) => {
    if (next.length !== prev.length) return
    let changedAt = -1
    for (let i = 0; i < next.length; i += 1) {
      if (next[i] === prev[i]) continue
      if (changedAt !== -1) return // 不止一处不同，不是预览顶替
      changedAt = i
    }
    if (changedAt === -1) return
    // 此刻 DOM 还是更新前的：按 id 找到即将被顶替的那一张 —— 混排之后不能再用 openTabIds
    // 的下标去 strip.children 上取（视图页签插在中间时两个下标不再对齐），改认 data-strip-id。
    const outdated = rootEl.value?.querySelector(
      `.editor-tabs__item[data-strip-id="${prev[changedAt]}"]`,
    )
    swapFromWidth = outdated?.offsetWidth ?? 0
    instantSwap.value = true
    // 复位必须跨过**一次绘制**：整段过渡期间 `:name` 都得是 tab-instant，让 Vue 的
    // enter/leave 走瞬时档（不进离流 / 不叠类过渡）。nextTick 落在同一批微任务里 ——
    // 浏览器还没画就已经改回来了，属于「靠巧合正确」；两帧 rAF 才是「第一帧画完、再复位」。
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        instantSwap.value = false
        // 起点宽度已被 onTabEnter 消费；清掉，防止拖拽落盘等其它 instantSwap
        // 路径误用上一次预览顶替的残留值
        swapFromWidth = 0
      })
    })
  },
)

/** 预览顶替上一段宽度动画（连点多个预览文件时先 cancel 掉它） */
let previewSwapAnim = null

/* 页签打开：
   · 普通打开 —— 从 0 宽撑到自然宽。宽度在文档流内变化，右侧页签、条带亮槽与 rest 拖尾
     逐帧跟随，不再需要 FLIP（`.tab-move` 已删）。
   · 预览顶替 —— 旧签当帧退场（见 onTabLeave 的 instantSwap 分支），新签只做
     swapFromWidth → 自然宽 的宽度过渡。起点宽度在更新前量好（见上面 watch），这里直接
     用 WAAPI，不再写内联 style.transition / style.width，也没有 setTimeout(220) 竞态。
   **这个钩子必须挂在 @enter 上，绝不能挂 @before-enter**：Vue 是先调 before-enter、
   再把元素插进 DOM，那一刻 offsetWidth 读出来是 0 —— 「自然宽度」会被当成 0，页签从
   旧宽一路缩到没有、之后再弹回真实宽度。@enter 走 queuePostRenderEffect，元素已经在
   DOM 里了，这时量到的才是真宽度。 */
function onTabEnter(el, done) {
  // 减弱动效：普通打开 / 预览顶替都直接到位
  if (prefersReducedMotion()) {
    swapFromWidth = 0
    done()
    return
  }

  // 预览顶替：只过渡宽度，不做交叉淡化
  if (instantSwap.value) {
    const from = swapFromWidth
    swapFromWidth = 0
    const naturalWidth = el.offsetWidth
    if (!from || !naturalWidth || naturalWidth === from) {
      done()
      return
    }
    if (previewSwapAnim) {
      const prev = previewSwapAnim
      previewSwapAnim = null
      prev.cancel()
    }
    el.classList.add('is-entering')
    const anim = el.animate(
      [
        { width: `${from}px`, minWidth: '0px', flexShrink: 0 },
        { width: `${naturalWidth}px`, minWidth: '0px', flexShrink: 0 },
      ],
      { duration: TAB_ANIM_MS, easing: TAB_ANIM_EASE },
    )
    previewSwapAnim = anim
    tabAnimCount += 1
    startGlineFollow(TAB_ANIM_MS)
    settleTabAnim(anim, done, () => {
      if (previewSwapAnim === anim) previewSwapAnim = null
      el.classList.remove('is-entering')
    })
    return
  }

  // 拖分割条 / 分组动画 / 页签拖动期间：布局由别的手势驱动，开页签瞬时到位
  if (animatingGroups.size > 0 || paneResizing.value || draggingId.value) {
    done()
    return
  }

  const width = el.offsetWidth
  if (!width) {
    done()
    return
  }
  const cs = getComputedStyle(el)
  el.classList.add('is-entering')
  const anim = el.animate(
    [
      {
        width: '0px',
        minWidth: '0px',
        maxWidth: '0px',
        paddingLeft: '0px',
        paddingRight: '0px',
        flexGrow: 0,
        flexShrink: 0,
        opacity: 0,
      },
      {
        width: `${width}px`,
        minWidth: '0px',
        maxWidth: `${width}px`,
        paddingLeft: cs.paddingLeft,
        paddingRight: cs.paddingRight,
        flexGrow: 0,
        flexShrink: 0,
        opacity: 1,
      },
    ],
    { duration: TAB_ANIM_MS, easing: TAB_ANIM_EASE },
  )
  tabAnimCount += 1
  startGlineFollow(TAB_ANIM_MS)
  settleTabAnim(anim, done, () => el.classList.remove('is-entering'))
}

/**
 * 标准 ARIA tablist 键盘方向键导航（Modern Web Guidance `tabs` 规范）：
 * ArrowLeft / ArrowRight / Home / End 在可见页签之间移动焦点，不拦截输入框或修饰键。
 */
function onTablistKeyDown(event) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const strip = event.currentTarget
  if (!(strip instanceof HTMLElement)) return
  const tabs = Array.from(strip.querySelectorAll('[role="tab"]'))
  if (tabs.length < 2) return
  const current = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
  const idx = current ? tabs.indexOf(current) : -1
  if (idx < 0) return
  event.preventDefault()
  let nextIdx = idx
  if (event.key === 'Home') nextIdx = 0
  else if (event.key === 'End') nextIdx = tabs.length - 1
  else if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length
  else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length
  const target = tabs[nextIdx]
  target?.focus()
  target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
</script>

<template>
  <!-- is-dragging 的判据是 draggingId（二十改），不是 draggingIds.length：折叠组的芯片
       拖动时，块里一个可见组员都没有、draggingIds 是空数组，可它明明是拖拽的主语。
       挂不上的代价是实打实的 —— 抬层（--dragging 的 z-index: 100）与邻居的让位过渡
       全都写在 .is-dragging 下面，于是芯片被右边的页签整块盖住、邻居瞬移不滑。
       is-single-tab（2026-11-30）：条带只剩一格时挂上，槽底 / 暗缝 / 微光拖尾在
       CSS 里据此沉入全隐档 —— 判据见脚本 isSingleTab。 -->
  <div
    ref="rootEl"
    class="editor-tabs"
    :class="{ 'is-dragging': !!draggingId, 'is-touch-drag': touchDrag, 'is-single-tab': isSingleTab }"
  >
      <!-- TransitionGroup 直接反映 openTabIds / 视图 open 状态的变化，所以打开、关闭、
           切换、预览页签被顶替四种操作共用这一套进出场，workspaceStore 不用改。
           子项都带 key（文件 = 节点 id，视图 = `view:<id>`）。
           **拖拽 / 拖分割条 / 分组动画期间切 tab-instant**：这些时机布局由别的手势驱动，
           开关页签必须瞬时到位（脚本钩子也会同步 done()），不能和手势抢位移。
           2026-12-01 起 `.tab-move` FLIP 规则已删除，拖拽期间的实时让位不会再被
           TransitionGroup 倒拖回旧位置；`:name` 的瞬时档留给脚本钩子做快速返回。 -->
    <TransitionGroup
      tag="div"
      class="editor-tabs__strip"
      role="tablist"
      :aria-label="t('app.tabs.listLabel')"
      :name="
        instantSwap || animatingGroups.size || draggingId || paneResizing ? 'tab-instant' : 'tab'
      "
      @keydown="onTablistKeyDown"
      @leave="onTabLeave"
      @enter="onTabEnter"
    >
      <!-- 一条混排序列（stripOrder）：每一格要么是文件页签、要么是合成视图页签，
           两类混着排、拖动能跨类换位。组首前面还会插一枚「分组芯片」（见 stripItems）。
           key 打在 template 上。 -->
      <template v-for="item in stripItems" :key="item.key">
        <!-- 分组芯片：Chrome 把它渲染成组前的一枚独立小圆（不是页签本体的一部分）。
             **左键 = 展开 / 折叠，右键 = 分组卡片，按住拖动 = 搬走整组**（十八改，
             Chrome 同款 —— 芯片就是组的把柄；拖拽的收尾 click 由 toggleGroup 里的
             click 抑制吃掉，不会误触折叠）。芯片没有 data-strip-id（拖拽的落点数学
             里组由成员段代表），但**让位序列算它**：页签拖过组边界时芯片要跟着滑，
             否则组包络线断开；折叠组的成员在 useTabDrag.collectUnits 里反过来记在
             它名下，提交时由它展开换算下标。 -->
        <button
          v-if="item.kind === 'chip'"
          type="button"
          class="editor-tabs__chip"
          :class="{
            'editor-tabs__chip--named': item.group.name,
            'editor-tabs__chip--collapsed': item.group.collapsed,
            'editor-tabs__chip--pressing': pressingId === `group:${item.group.id}`,
            'editor-tabs__chip--armed': armedId === `group:${item.group.id}`,
            'editor-tabs__chip--dragging': draggingId === `group:${item.group.id}`,
            'editor-tabs__chip--settling': settlingGid === item.group.id,
            'editor-tabs__chip--tail': item.stripLast,
            'editor-tabs__chip--before-active': chipsBeforeActive.has(item.key),
          }"
          :style="{ '--group-c': `var(--group-${item.group.color})` }"
          :data-group-id="item.group.id"
          :title="item.group.name || t('app.tabs.groupChip')"
          :aria-label="item.group.name || t('app.tabs.groupChip')"
          :aria-expanded="!item.group.collapsed"
          @click.stop="toggleGroup(item.group)"
          @pointerdown="onChipPointerDown($event, item.group.id)"
          @contextmenu.prevent="openGroupCard(item.group, $event)"
        >
          <span v-if="item.group.name" class="editor-tabs__chip-name">{{ item.group.name }}</span>
        </button>

        <button
          v-if="item.kind === 'file'"
          type="button"
          class="editor-tabs__item"
          :class="{
            'editor-tabs__item--active': item.id === paneFocusedTabId,
            'editor-tabs__item--preview': item.id === panePreviewId,
            'editor-tabs__item--dragging': draggingIds.includes(item.id),
            'editor-tabs__item--settling': settlingGid !== null && item.group?.id === settlingGid,
            'editor-tabs__item--pressing': item.id === pressingId,
            'editor-tabs__item--armed': item.id === armedId,
            'is-grouped': !!item.group,
            'is-group-first': item.groupFirst,
            'is-group-last': item.groupLast,
            'is-group-hidden': item.hidden && !animatingGroups.has(item.group?.id),
            'is-strip-first': item.stripFirst,
            'is-strip-last': item.stripLast,
          }"
          :style="item.group ? { '--group-c': `var(--group-${item.group.color})` } : undefined"
          role="tab"
          :data-strip-id="item.id"
          :data-tab-id="item.id"
          :data-group-id="item.group?.id"
          :data-preview="item.id === panePreviewId || undefined"
          :aria-selected="item.id === paneFocusedTabId"
          :title="getNodeById(item.id)?.path"
          @click="activate(item.id, $event)"
          @dblclick="onTabDblClick(item.id)"
          @mousedown="onMouseDown($event, item.id)"
          @pointerdown="onTabPointerDown($event, item.id)"
          @contextmenu="openTabMenu($event, item)"
        >
          <!-- 内容包裹层：关闭 / 折叠时盒宽收到 0，由它裁掉图标与文字（不给页签盒子加
               overflow: hidden —— 那会把激活签画在盒外的 8px 反圆角脚一起裁掉） -->
          <span class="editor-tabs__content">
            <span
              v-if="isStaleTab(item.id)"
              class="editor-tabs__stale"
              :title="t('app.tabs.diskChanged')"
              :aria-label="t('app.tabs.diskChanged')"
            ></span>
            <span
              v-else-if="isDirtyTab(item.id)"
              class="editor-tabs__dot"
              :title="t('app.tabs.dirty')"
            ></span>
            <!-- 文件 logo 与资源管理器同一份映射（services/fileIcons.js），dirty 时让位给圆点 -->
            <AppIcon
              v-else
              :name="tabIcon(item.id)"
              :size="12"
              class="editor-tabs__icon"
              :class="`is-${tabIcon(item.id)}`"
            />
            <span class="editor-tabs__label">{{
              getNodeById(item.id)?.name ?? t('app.tabs.untitled')
            }}</span>
            <!-- 已通过的题：名字后面一枚小勾。只显示、不做交互（页签上一颗可点的勾会与
                 中键关闭 / 拖动抢命中区），标记与取消都在右键菜单里（菜单项按同一份状态给） -->
            <AppIcon
              v-if="isSolvedTab(item.id)"
              name="check"
              :size="10"
              class="editor-tabs__solved"
              :title="t('cf.solved.label')"
            />
            <span
              class="editor-tabs__close"
              role="button"
              :aria-label="t('app.tabs.closeTab')"
              @click.stop="onCloseClick(item.id)"
            >
              <AppIcon name="close" :size="12" />
            </span>
          </span>
        </button>

        <!-- 合成视图页签（设置 / 抽题）：与代码文件同一个皮，位置由 stripOrder 决定，
             拖动可在整条序列里挪（含排到文件页签左边 / 中间）。
             图标 / 文案 / 开关由 viewMeta 现取，设置没有 dirty 圆点（即时生效，
             没有保存概念），所以图标固定是齿轮。 -->
        <!-- ⚠️ 必须是 v-else-if 而不是 v-else：前面还有「芯片」那一支 v-if，
             写成 v-else 的话芯片项会把视图按钮也渲染一份（空文案的幽灵页签，实测踩过） -->
        <button
          v-else-if="item.kind === 'view'"
          type="button"
          class="editor-tabs__item"
          :class="{
            'editor-tabs__item--active': item.active,
            'editor-tabs__item--dragging': draggingIds.includes(item.id),
            'editor-tabs__item--pressing': item.id === pressingId,
            'editor-tabs__item--armed': item.id === armedId,
            'is-strip-first': item.stripFirst,
            'is-strip-last': item.stripLast,
          }"
          role="tab"
          :data-strip-id="item.id"
          :data-view-id="item.id"
          :aria-selected="item.active"
          :title="item.label"
          @click="onViewClick(item)"
          @mousedown="onViewMouseDown($event, item.id)"
          @pointerdown="onViewPointerDown($event, item)"
          @contextmenu="openTabMenu($event, item)"
        >
          <span class="editor-tabs__content">
            <AppIcon
              :name="item.icon"
              :size="12"
              :stroke-width="item.strokeWidth"
              class="editor-tabs__icon"
            />
            <span class="editor-tabs__label">{{ item.label }}</span>
            <span
              class="editor-tabs__close"
              role="button"
              :aria-label="item.closeLabel"
              @click.stop="onViewCloseClick(item)"
            >
              <AppIcon name="close" :size="12" />
            </span>
          </span>
        </button>
      </template>

      <!-- 分组包络线图层（2026-10-20 十改；2026-11-11 改成「结构归 Vue、几何归 DOM」）：
           盖在条带内容上统一画各组的线与激活脚的楔形填充。
           · **结构**：`<g>` 直接按 `tabGroups.groups` 渲染 —— 组一从状态里消失，节点当帧卸载，
             这正是 2026-10-10 那次「线比组慢一拍」想要的同帧退场，现在不需要任何过滤计算。
           · **几何**：`d` / `width` / `--group-c` 由 measureGroupLines 直写 DOM（每帧都可能变，
             走响应式就会逐帧重渲染整条页签栏、把 TransitionGroup 的补间搅烂，见 glineSvgEl）。
           每条组固定两个 path：填充（两只脚的楔形拼成一条 `d`）+ 描边。
           absolute 定位所以不占 flex 位；pointer-events:none 不挡命中。静态子元素给个固定
           key，TransitionGroup 不对它做进出场。 -->
      <svg
        ref="glineSvgEl"
        key="group-lines"
        class="editor-tabs__gline"
        v-show="tabGroups.tabGroups.groups.length > 0"
        aria-hidden="true"
      >
        <g
          v-for="group in tabGroups.tabGroups.groups"
          :key="group.id"
          :data-gline-id="group.id"
        >
          <path class="editor-tabs__gline-fill" />
          <path class="editor-tabs__gline-stroke" />
        </g>
      </svg>
    </TransitionGroup>

    <!-- 「右侧空白」占位（2026-11-29，方案一「槽色只包住页签区」）：条带改收缩到
         内容宽（flex: 0 1 auto + 16px 右尾垫）之后，这一格吃掉行内剩下的全部宽度，
         用 --tabs-rest-image 把槽色渐隐回顶栏暗底 —— 亮面不再横贯全屏。
         必须是条带的**兄弟**而不能进 TransitionGroup：放进条带里它会占一个 flex 位
         （min-width 24 且 grow），把条带从「收缩到内容宽」重新撑胖 24px，渐隐也就
         画到条带内部去了（首版实测 stripW 145 = 签 105 + 24 + 16，就是这么错的）。
         放在外层后它是纯背景层，pointer-events 关掉，命中一律穿到根节点。 -->
    <div class="editor-tabs__rest" aria-hidden="true" />

    <!-- 页签右键菜单（通用件，文件树同款）：打开题目（有 meta.url 才有）+ 分组 + 关闭 -->
    <ContextMenu
      v-if="menu"
      :policy="menu.policy"
      :items="menu.items"
      @select="onMenuSelect"
      @close="menu = null"
    />

    <!-- 分组卡片（点芯片弹出）：命名 / 换色 / 在组内新建 / 关闭组 / 取消分组 -->
    <TabGroupCard
      v-if="groupCard"
      :group="groupCard.group"
      :x="groupCard.x"
      :y="groupCard.y"
      @close="groupCard = null"
    />
  </div>
</template>

<style scoped>
.editor-tabs {
  flex: 0 0 35px;
  display: flex;
  align-items: stretch;
  /* 横向滚动归内部的 .editor-tabs__strip */
  overflow: hidden;
  position: relative;
  /* 页签栏 = **「条」**（2026-11-18 06:17 归位）：铺 --bg-panel-head —— 与侧栏页头 /
     资源管理器页头 / 帮助面板页头同一条色（浅 #f5f5f5 / 深 #1c1c21）。
     ⚠️ 之前误铺 --bg-panel：浅色下与代码内芯 #ffffff 只差 2 阶，06:12 接缝的影一删
     就「混成一块」（用户原话）；而且与侧栏那条「条」不同色，同屏两套条。
     选中页签是 --bg-tab-active（深色与池底同色）—— 一颗「通向下面池子的洞口」。
     向下那道墙影（--wall-shadow-tabs）已删（06:12）：接缝只靠条与代码内芯的色阶分。
     页签栏底下那条 1px（--border-soft）2026-10-19 就删了。
     **2026-11-29 方案一（局部亮槽）**：深色段改为铺 --tabs-bar-bg（= 编辑区色）——
     问题不在 #202022 的亮度，而在**面积**：页签只占左侧两三百像素，右侧大片空槽
     平涂成亮灰就是全屏最大的一块亮面。现在外层退成暗底，槽色收进条带
     （见 .editor-tabs__strip），右侧空白经 .editor-tabs__rest 渐隐透出这里。
     底部那条 1px **白亮发丝线**（--tabs-bar-shadow）2026-11-30 按用户口径废弃：
     「大脑会把白丝读成反光」，改用**暗缝线** rgba(0,0,0,0.42)（比编辑区更暗，读成
     自然的物理微缝），且不再铺外层通栏 —— 收进两处：条带底部一条实缝
     （--tab-track-seam，见 .editor-tabs__strip）、右侧空白经 rest 的 ::after 随槽底
     同步渐隐（--tabs-rest-seam）。激活签照旧把缝盖在身下、直通编辑区。
     ⚠️ 2026-11-18 06:55 撤过同位的「岛上沿线」，这次是用户点名的重写 —— 若要再动
     这条缝，先回到这段注释。
     浅色段不定义这些 token，走回退值（--bg-panel-head / none），观感与线上相同。 */
  background: var(--tabs-bar-bg, var(--bg-panel-head));
  /* 微光总开关（2026-11-30 用户口径「写代码时顶部彻底安静」；2026-12-10 方案二扩成
     「光学曲线 + 三层微错峰 + 拖尾呼吸」）。槽底、暗缝与右侧微光拖尾的可见度按状态分四档：
       · 默认（编辑态，指针在代码区）：--tabs-idle-vis（深色 0.45 半隐 —— 多页签时
         「亮白字 vs 暗灰字」照旧分得清谁是当前文件，灰雾退成一层极淡的托底）；
       · 条带只剩一格（.is-single-tab，判据见脚本 isSingleTab）：全 0（槽底、暗缝、
         拖尾、缝倍率一起归零，单开 new.cpp 刷题时顶部纯净暗色）；
       · 悬停顶栏：1 = 原版 Chrome 曲边、槽底与微光拖尾完整显影，指针移回代码区
         又按 460/520/360 三层错峰悄悄沉回暗面；
       · 正在拖拽（.is-dragging / .is-touch-drag）：1 且时序收短到 180/210/200。
     下游消费：条带的槽底 / 暗缝吃 --tab-slot-vis / --tab-seam-vis（见
     .editor-tabs__strip），rest 的拖尾与缝走伪元素 opacity + transform（渐变图之间
     不可插值，见 .editor-tabs__rest）。⚠️ 槽色 / 缝色的显影**不能用 calc(var(--tabs-vis)
     * 100%) 一支合成** —— 但 2026-12-10 复验：**calc 本身完全可用**（百分比位里
     calc(0.32 * 100%) 与写死 32% 算出同一个 13.4% alpha，两主题逐字符一致；base.css 的
     --tab-seam-idle 现在就靠它吃 --tabs-seam-idle-vis）。当年那次「整条声明失效」的真因
     是 **var 取不到值**：在 :root 里引用只挂在 .editor-tabs 上的 --tabs-vis，即
     guaranteed-invalid，整条 color-mix 计算值为空 → 恒透明。所以按状态挑 token 的做法
     保留，但别再当成「calc 进 color-mix 不行」去回避。
     --tabs-vis 只喂 rest 侧 opacity。深浅两主题的档位值都在 base.css 显式定义
     （浅色恒显影、恒透明槽色、尺度恒 1）。 */
  --tabs-vis: var(--tabs-idle-vis, 1);
  --tab-slot-vis: var(--tab-slot-idle, transparent);
  --tab-seam-vis: var(--tab-seam-idle, none);
  /* 暗缝与拖尾呼吸（2026-12-10 方案二）：这两支**显式**挂在这里，不再靠 rest 侧的
     fallback 去猜。为什么必须显式 --
     · 条带的缝是 inset 阴影（alpha 已烘焙进 --tab-seam-idle 的 32% 里），拖尾的缝是
       一张渐变图（alpha 烘焙不进图，只能乘 opacity），两者对齐只能「一支变量 + 一支倍率」；
     · --tabs-rest-seam-vis 的 0.32 与 base.css 的 --tabs-seam-idle-vis 同源，
       净色都 ≈13.4% 黑（42% × 32%），交界处因此一条断层都没有。
     改 --tab-seam-idle 的 32% 时，这里必须同步，否则条带亮、拖尾暗（或反之）会立刻露馅。
     --tabs-rest-scale 是拖尾的横向「呼吸」尺度，静置 0.78 / 悬停 1 / 触屏 0.86，
     取值与理由见 base.css 那两条 token；浅色段显式归 1。 */
  --tabs-rest-seam-vis: var(--tabs-seam-idle-vis, 0.32);
  --tabs-rest-scale: var(--tabs-rest-scale-idle, 0.78);

  /* 显影时序（2026-12-10 方案二「三层微错峰 + 余晖」）：默认档 = 指针在代码区，或刚移出。
       暗缝 360 → 槽底 460 → 拖尾 520，越靠外的层越慢 —— 回落时是一层层「松」下去，
       不是一个整体齐刷刷变暗（后者在极暗底上会被读成「屏幕调了一次亮度」）；
       曲线用 --ease-light-out（2026-12-10 二改：起手比初版缓一档，前 30% 走 76% 而非
       88%，起手斜率 3.4 而非 6.25），所以 520ms 并不显得拖沓，明度那 8 级灰阶也不再
       被压进前 3~4 帧（节拍表见 base.css 该 token 处）。
       --tabs-delay 45ms 是退出滞回：指针扫过页签缝 / 在栏边缘抖一下时，46ms 内回来
       就完全不会启动回落，点亮不被切断。
     进入档（下面 :hover）把三支改写成 210 / 240 / 250 且 delay 归 0，即时跟手。
     ⚠️ CSS 过渡取**变化后**的 transition-* 值：所以「进来快、回退慢」不需要 JS 分叉，
     只需要两套变量各自挂在两档上 —— 别把时长写成内联过渡去「手动」切。 */
  --tabs-fade: 460ms;
  --tabs-rest-fade: 520ms;
  --tabs-seam-fade: 360ms;
  --tabs-delay: 45ms;
  --tabs-ease: var(--ease-light-out);
}

/* ⚠️ 单页签静默档已**下移**到显影档（:hover）之后（2026-12-10 方案二）：它的三条声明
   与显影档同为 (0,2,0)（:where 不计权），必须靠源序压过显影档；而方案二又给它加了
   「悬停也不许亮」的口径，所以还额外写了一条 (0,3,0) 的 :hover 变体做双保险。
   别把这个块再挪回显影档前面 —— 挪回去等于单开一个文件时悬停仍亮出一段孤立拖尾。 */

/* 显影档：悬停顶栏（rest 已 pointer-events: none，指针落进空白区也命中这里）
   完整亮出原版 Chrome 轮廓。悬停分支必须套 is-hoverable 门（lint：
   hover-without-gate），触屏设备本就没有悬停，门恰好也把它关掉。
   2026-12-10 方案二「三层微错峰」：进入是 210（槽底先亮）→ 240（拖尾漫开）→
   250（暗缝略晚压实）。**顺序故意不是 210/240/250 三支同值**：缝最后压实，
   是因为它最细（1px），最先动会像一条线被「抽」出来；让它压轴，观感是槽与光先起、
   缝随后落定。延迟差只有 10ms 量级，人眼读不出「错」，只读得出「有层次」。
   进入档 delay 归 0、曲线换 --ease-light-in（柔起），与默认档的余晖曲线成对。 */
:where(html.is-hoverable) .editor-tabs:hover {
  --tabs-vis: 1;
  --tab-slot-vis: var(--tab-slot-full, transparent);
  --tab-seam-vis: var(--tab-seam-full, none);
  /* 默认档显式把缝倍率压到 0.32，这里必须**显式**拉回 1（不能省：省了就是继承 0.32，
     悬停时右侧缝永远只有条带的三分之一深，交界处立刻露出台阶）。 */
  --tabs-rest-seam-vis: 1;
  --tabs-rest-scale: 1;

  --tabs-fade: 210ms;
  --tabs-rest-fade: 240ms;
  --tabs-seam-fade: 250ms;
  --tabs-delay: 0ms;
  --tabs-ease: var(--ease-light-in);
}

/* 单页签静默档（2026-11-30 加；2026-12-10 方案二改为「零值 + 双保险」并下移到这里）：
   · `.editor-tabs.is-single-tab` = (0,2,0)，与上面的显影档同权，靠**源序靠后**压过它；
   · 再补一条 `:where(html.is-hoverable) .editor-tabs.is-single-tab:hover` = (0,3,0) ——
     这条是冗余保险，但方案二把单页签从「沿用 --tabs-single-* 那组 token」改成组件内
     直接写 0，一旦有人日后往显影档上加选择器、权重涨到 (0,3,0)，源序就不再是保险。
   ⚠️ 值写死 0 / transparent / none，**不再引用 base.css 的 --tab-slot-single 等三支**：
     那三支在浅色段被显式定义为 transparent / none，本身就没东西可关；组件里写死之后，
     单页签口径只有一个地方（这里），不会再出现「token 改了、组件没跟上」的漂移。
   ⚠️ 关掉的不只是 --tabs-vis：--tabs-rest-seam-vis 在默认档是 0.32，不显式归 0 的话
     单页签下仍会画出一条 32% 的缝尾（槽底透明、缝还在，看着就是一条悬空的灰线）。 */
.editor-tabs.is-single-tab,
:where(html.is-hoverable) .editor-tabs.is-single-tab:hover {
  --tabs-vis: 0;
  --tab-slot-vis: transparent;
  --tab-seam-vis: none;
  --tabs-rest-seam-vis: 0;
}

/* 触屏补丁（2026-12-01 用户口径「触屏模式下，让标签栏的悬停高亮固定下来」；
   2026-12-02 改为折中实色档；2026-12-10 方案二接入光学时序）：
   触屏没有「悬停显影」这一刻 —— 手指一按 hoverCapability 就摘掉 is-hoverable，
   槽底与右侧那条微光渐变拖尾便永远停在 idle 半隐档，于是标签栏在平板上总像没被点亮。
   这里让「此刻没有可悬停指针」的环境常驻 touch 折中档：
   槽底是 100% 不透明实色（full 的 56% 混入编辑器底），右侧拖尾用同一支
   --tabs-rest-touch-image 且 opacity 拉到 1，左右起点严格同色；暗缝退到 idle，
   既保留触控边界，又不让非激活槽底亮过 #111113 的激活签。
   **2026-12-10 方案二的两处变化**：
   ① 暗缝不再换 --tabs-rest-touch-seam 那张图（它已删），改为复用桌面 --tabs-rest-seam
      并乘 --tabs-seam-idle-vis（0.32）—— 净色仍 ≈13.4% 黑，与条带 --tab-seam-touch
      逐像素对齐；而触屏长按进拖拽态时只是 opacity 0.32→1，不再硬切一张图。
      所以这里**刻意不设** --tabs-rest-seam-active：留空即走 fallback 的桌面图，
      这正是「图恒定、只动倍率」的实现方式。
   ② 拖尾尺度落 0.86（--tabs-rest-scale-touch），比静置 0.78 略放、比悬停 1 收 ——
      常驻档本来就该「亮着一点、但不是满幅」。
   ⚠️ 判据是 html:not(.is-hoverable)（此刻的输入能力），不是 @media (hover: none)：
   触屏本插着鼠标、或手机开了桌面版网站时媒体查询判不了「这一次是手指」，
   而 is-hoverable 正是全站唯一那份按输入事件算出来的答案（见 hoverCapability.js）。
   鼠标 / 触控笔一动，is-hoverable 回来，这条随即失效，交还给真正的 :hover 拉档。
   ⚠️ 本档权重只有 (0,1,0)：它靠的是「与 .editor-tabs 同权 + 源序更晚」压过默认档，
   所以它必须排在默认档之后；而上面的单页签档 (0,2,0) 无论排哪儿都压得过它。 */
:where(html:not(.is-hoverable)) .editor-tabs {
  --tabs-vis: var(--tabs-touch-vis, 0.84);
  --tab-slot-vis: var(--tab-slot-touch, transparent);
  --tab-seam-vis: var(--tab-seam-touch, none);
  --tabs-rest-image-active: var(--tabs-rest-touch-image, var(--tabs-rest-image, none));
  --tabs-rest-vis: 1;
  --tabs-rest-seam-vis: var(--tabs-seam-idle-vis, 0.32);
  --tabs-rest-scale: var(--tabs-rest-scale-touch, 0.86);

  --tabs-fade: 210ms;
  --tabs-rest-fade: 240ms;
  --tabs-seam-fade: 250ms;
  --tabs-delay: 0ms;
  --tabs-ease: var(--ease-light-in);
}

/* 单页签保护（触屏）：单页签时槽底已归零/透明，右侧拖尾与暗缝也没有可衔接的槽底，
   一并归零（2026-12-02 用户口径「透明态自然隐身」），不留一条悬在空白里的拖尾。
   2026-12-10 方案二：桌面档已把 --tabs-vis 写成 0，这里仍要**再写一遍**并显式关掉
   --tabs-rest-image-active / --tabs-rest-seam-active —— 触屏档是 (0,1,0)，本条 (0,3,0)
   压得过它没错，但 touch 档把拖尾图换成了 --tabs-rest-touch-image，而那个赋值写在
   档位上、不是写在本条能继承的位置；不显式 none 的话，图还在（只是 opacity 0），
   一旦将来有人动了 opacity 的 fallback，就会冒出一条无主的亮尾。 */
:where(html:not(.is-hoverable)) .editor-tabs.is-single-tab {
  --tabs-vis: 0;
  --tab-slot-vis: transparent;
  --tab-seam-vis: none;
  --tabs-rest-image-active: none;
  --tabs-rest-vis: 0;
  --tabs-rest-seam-active: none;
  --tabs-rest-seam-vis: 0;
}

/* 拖拽态落档：鼠标拖拽与触屏长按排序都必须回到 full，
   源码顺序放在触屏常亮规则之后（对同权规则靠源序取胜；对它上面那两条 (0,3,0)
   的单页签规则则本来就压不过 —— 见下）。
   2026-12-10 方案二：时序收短到 180 / 210 / 200（跟手优先，拖拽期间任何一层拖后腿
   都会被读成「跳帧」），并显式把拖尾尺度拉回 1 —— 拖拽是「把这一整条拎起来」，
   呼吸要收，此时拖尾必须是满幅的底板。
   2026-12-10 二改「单页签不点亮」：规则加 :not(.is-single-tab)。
   ⚠️ 原注释写的「单页签拖拽也能压过 touch 档」是错的，别再照抄 —— 实测（真机 puppeteer）
   单页签拖起时 class 是 `is-dragging is-single-tab`、--tabs-vis 却仍是 0：
     · 鼠标：指针捕获让 root 保持 :hover，`.editor-tabs.is-single-tab:hover`(0,3,0) 赢过这里(0,2,0)；
     · 触屏：`:where(html:not(.is-hoverable)) .editor-tabs.is-single-tab`(0,3,0) 同样赢。
   也就是说单页签从来就没被这条规则覆盖过。加 :not() 只是把那件事从「靠指针捕获维持 hover
   这个浏览器行为」变成显式契约 —— 未来若有人去掉 setPointerCapture、或 Chrome 改了捕获下的
   hover 语义，单页签拖拽不会突然整条闪亮一下再闪回去（那一下读起来像 bug）。
   代价：分屏把最后一张页签拖到另一窗格时，本栏也不再亮「空槽」提示；拖拽身份由页签自身的
   浮起 + 投影承担，缺口本来就看得到。要恢复提示就删掉两个 :not(.is-single-tab)。 */
.editor-tabs.is-dragging:not(.is-single-tab),
.editor-tabs.is-touch-drag:not(.is-single-tab) {
  --tabs-vis: 1;
  --tab-slot-vis: var(--tab-slot-full, transparent);
  --tab-seam-vis: var(--tab-seam-full, none);
  --tabs-rest-image-active: var(--tabs-rest-image, none);
  --tabs-rest-vis: 1;
  --tabs-rest-seam-active: var(--tabs-rest-seam, none);
  --tabs-rest-seam-vis: 1;
  --tabs-rest-scale: 1;

  --tabs-fade: 180ms;
  --tabs-rest-fade: 210ms;
  --tabs-seam-fade: 200ms;
  --tabs-delay: 0ms;
  --tabs-ease: var(--ease-light-in);
}

.editor-tabs__strip {
  /* 方案一（2026-11-29）：由 1 1 auto 收成 **0 1 auto** —— 条带收缩到「页签 + 右尾垫」
     的内容宽，不再铺满整行；剩下的宽度交给后面的 .editor-tabs__rest 渐隐。
     页签溢出时照旧靠 flex-shrink + min-width: 0 收到可用宽、进横向滚动。
     底色 = 槽色（深色 --tab-slot-bg，#202022 微压半档）：槽色只存在于**有页签的地方**
     —— 条带自己的盒（含顶部让出的 5px 与右尾垫）就是槽的全部，Chrome 页签「挂在
     槽上」的观感不变。浅色段不定义该 token，回退 transparent，露出外层的
     --bg-panel-head，与线上逐像素一致。
     ⚠️ 背景是元素盒背景，不随内容滚动（默认 attachment）—— 滚动中槽色恒铺满可见段，
     正确。 */
  flex: 0 1 auto;
  /* 触屏：横向滑动留给条带自己滚，纵向不参与（页签拖拽由 useTabDrag 接管） */
  touch-action: pan-x;
  /* 槽底 / 暗缝的**显影**（2026-11-30 微光总开关）：根节点按状态挂的
     --tab-slot-vis / --tab-seam-vis（编辑态半隐 45%、单页签全透明、悬停 / 拖拽原档，
     见 .editor-tabs 那几条规则），这里的 background-color 与 box-shadow 直接吃。
     不用伪元素 + opacity 的原因：条带是滚动容器，abspos 伪元素会随内容滚（槽色与缝
     必须钉在**可见盒**上，背景与 inset 阴影天然如此），而 opacity 会连页签一起隐掉。
     background-color 与等长影子列表的 box-shadow 都可插值，走 --tabs-fade /
     --tabs-seam-fade / --tabs-ease 平滑显隐 —— 与 rest 侧伪元素的 opacity 过渡
     属于同一组三层微错峰（2026-12-10 方案二：条带这里就占了「槽底」与「暗缝」两层，
     所以它们**必须用两支不同时长**，否则条带自己内部先齐步走，错峰就只剩一层皮）。
     浅色段把全部档位 token 显式定义为透明 / none（⚠️ 不写就会继承深色段的
     定义，浅色会被污染 —— 第四次踩同一个坑，这次直接预防）。 */
  background-color: var(--tab-slot-vis, transparent);
  /* 三层微错峰（2026-12-10 方案二）：
       · 槽底 —— 进入 210 / 回退 460，延迟 0 / 45ms；
       · 暗缝 —— 进入 250 / 回退 360，同上延迟。
     暗缝进得最晚（250）、退得最早（360），所以它在视觉上永远是「最后一个亮起来、
     第一个松掉」的那一层 —— 1px 的细线不该抢戏。hero 层的槽底则两头都居中。
     ⚠️ transition-delay 也吃「变化后的值」：回退时多等 45ms 才启动（滞回），
     进入时 delay 归 0 立刻走，两者不需要额外的 JS 计时器。 */
  transition:
    background-color var(--tabs-fade, 460ms) var(--tabs-ease, var(--ease-light-out))
      var(--tabs-delay, 0ms),
    box-shadow var(--tabs-seam-fade, 360ms) var(--tabs-ease, var(--ease-light-out))
      var(--tabs-delay, 0ms);
  /* 暗缝线（2026-11-30 用户口径）：只铺在**有页签的条带**底部，比编辑区更暗一档、
     读成「页签与编辑区之间的物理微缝」而非反光。页签画在它之上 —— 激活签是实色
     洞口正好把它盖住，缝只在未选中签底下与右尾垫上可见，随后在 rest 里随槽底
     同步渐隐。inset 阴影固定在盒边不随滚动 —— 条带滚动时缝恒在底缘，正确。
     显影合成见上面 background-color 那段：缝色随 --tabs-vis 同步缩放（--tab-seam-vis），
     与槽底一层不差地同沉浮。 */
  box-shadow: var(--tab-seam-vis, none);
  display: flex;
  /* 页签与条带**底边对齐**（2026-10-20 用户口径「缩小高亮区域」，高度跟着页签自己的
     height 走，见 .editor-tabs__item 的 height）：选中页签仍要接住下面的
     编辑区，所以只能从**顶部**收 —— 条带顶上留出那一截就是收掉的高度。
     芯片是 align-self: center，不受这里影响。 */
  align-items: flex-end;
  min-width: 0;
  /* 包络线 SVG 是条带里的 absolute 图层（几何按条带内容坐标量），所以条带得是定位祖先。
     它同时是横向滚动容器，absolute 子元素会跟着内容一起滚，符合预期。 */
  position: relative;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  /* 条带两端不留内边距（十八改，用户口径「最左页签的外扩曲线虚假占用空间」）：
     页签顶到条带端缘。外扩脚贴端缘的两只由 is-strip-first / is-strip-last 关掉
     （CSS 伪元素与 SVG 包络线各有一处，见下面那两条规则）—— 此前两端各留 9px 给
     「可能顶到端缘的组芯片 + 它的外扩脚」，实测最左激活页签的左脚会悬空画出一段
     弧线、看着像凭空多占一块；而包络线的脚锚在**组员**身上，组员左边永远垫着芯片
     （≥20px），左向的脚根本伸不到端缘，这段预留只对右向的脚有意义，右向的那只
     现在按「贴端缘不画」处理，预留整个作废。条内所有坐标数学 —— SVG 绝对定位、
     measureGroupLines 的 rect 换算、useTabDrag 的 offsetLeft 槽位 —— 以条带边界
     为原点，与内边距无关。
     **2026-11-29 方案一改「右独留尾垫」，2026-12-01 由 16px 收到 12px**：条带收缩到
     内容宽之后，末位激活签的右脚（::after 伸到盒右缘外 8px）再无条带的多余宽度可落、
     会被滚动容器裁平 —— 十八改「贴端缘不画」的前提（条带铺满全宽、右向脚恒有地方落）
     不复存在，而那只脚又**不能**关（用户 2026-10-20 口径：末位选中签要与左边对称地
     摊出去）。所以右端以 12px 尾垫的形式把预留请回来（刚好包住 8px 右脚 + 4px 余量），
     脚落在垫上、垫是槽色，观感与「脚落进条带空白」逐像素相同。左端维持 0
     （is-strip-first 照旧关左脚）。尾垫宽与 base.css --tabs-rest-image 渐变是一组
     （12px 实垫 + rest 侧 104~156px 弹性渐隐带），改一处要同步看另一处。
     拖拽兼容性（已核）：useTabDrag 的移动钳制用 clientWidth（含尾垫）→ 被拖块能推进
     垫区；端缘标记 dragEdge 的判据用槽位模型的内容总宽（不含尾垫）→ 拖到垫区即触发
     edge='last'，与旧行为一致。 */
  padding: 0 12px 0 0;
}

.editor-tabs__strip::-webkit-scrollbar {
  height: 0;
}

/* 「右侧空白」占位（2026-11-29，方案一）：条带收缩后行内剩下的全部宽度都归它，
   用 --tabs-rest-image 把槽色平滑化开、透出外层顶栏暗底 —— 亮面收敛到
   「有页签的地方」，右侧几百像素彻底安静。
   条带自身已垫 12px 槽色尾垫托住末位激活签的右脚，这里从 0 起渐隐即可：
   「末签之后」实得 12px 实槽 + 104~156px 渐隐带。
   2026-12-02 拖尾由固定 56px 拉长成**弹性 104~156px 的 5 段缓出消融**
   （clamp(104px, 24%, 156px)，百分比相对 rest 的剩余宽）：空间充足时舒展到
   156px，窄分屏 / 页签开满时随 rest 收窄，max-width: 100% 兜底。rest 是条带的
   **兄弟**、在滚动容器之外，改宽动不了 scrollWidth，不会多出横向滚动距离。
   浅色段不定义该 token（回退 none → 全透明），单页签跟着 --tab-slot-vis 归零，
   露出外层 --bg-panel-head。pointer-events: none：纯背景层，命中一律穿到根节点。
   2026-11-30 微光总开关：渐变图与渐隐缝都搬进伪元素、走 **opacity** 显隐
   （background-image 渐变之间不可插值，opacity 可以），由根节点 --tabs-vis 驱动 ——
   编辑态 0.45 半隐、单页签全隐、悬停 / 拖拽完整显影。
   2026-12-01 快进慢出；**2026-12-10 方案二换成三层微错峰 + 拖尾呼吸**：
     · 三支时长分开挂（--tabs-fade 460/210、--tabs-rest-fade 520/240、
       --tabs-seam-fade 360/250），不再是一组时长跑到底；
     · 回退侧带 45ms 滞回（--tabs-delay），指针扫过时点亮不被切断；
     · 曲线换 --ease-light-in / --ease-light-out（见 base.css，全局两条曲线未动）；
     · **新增 transform: scaleX(--tabs-rest-scale)**：拖尾除了淡，还会「收 / 漫」——
       静置 0.78 收拢、悬停 1 舒展、触屏 0.86，锚点 0 50% 钉死在条带交界，
       所以缩放永不撕开接缝。这条是方案二与旧版最本质的差别：旧版只有明度在动，
       看起来像「一张蒙版在淡入淡出」，新版读起来是光在横向延伸。
   ⚠️ transform 会提升合成层：rest 是每实例一份、面积只有百来像素，代价可接受；
      但别再给伪元素加 filter / backdrop-filter，那会让这一层每次悬停都重绘整条栏。
   2026-11-30 补 ::after 暗缝线：条带底部那条实缝（--tab-seam-vis）在 rest 这边
   接力 —— 前 8px 保持实缝（对齐条带尾垫，托住末位签右脚那段的读感），随后更早
   于亮槽化完（34px），避免「条带右端缝线戛然而止」与尾端灰暗拖泥。 */
.editor-tabs__rest {
  flex: 1 1 0;
  min-width: 24px;
  position: relative;
  pointer-events: none;
}

.editor-tabs__rest::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  /* 弹性带宽（2026-12-02）：宽屏最多 156px，平板竖屏约 110~130px；rest 剩余宽
     不足 104px 时由 max-width 收回到可见区，渐变按百分比随带宽同步压缩。
     宽度只影响背景层的背景定位区，不参与 flex 计算。 */
  width: clamp(104px, 24%, 156px);
  max-width: 100%;
  pointer-events: none;
  /* 拖尾颜色由状态选择：触屏走与槽底同一个 100% 实色的 touch 图，
     桌面 / 悬停 / 拖拽回到原 full 图；opacity 也单独一支，触屏拉到 1，
     避免再乘一次 --tabs-vis 把渐变起点压暗。 */
  background-image: var(--tabs-rest-image-active, var(--tabs-rest-image, none));
  opacity: var(--tabs-rest-vis, var(--tabs-vis, 1));
  /* 拖尾呼吸（2026-12-10 方案二）：横向缩放而非改 width ——
     · width 会参与布局（rest 是 flex 子项，改宽要重排，动画期间 jank）；
     · transform 走合成层，且 transform-origin 锚在 0 50%（= 条带右缘），缩放时
       左端纹丝不动，与条带的槽底严丝合缝，不会在接缝处撕开一条缝。
     静置 0.78 收拢、悬停 1 舒展、触屏 0.86。渐变随 transform 一起被缩放，
     所以「漫开」读起来是光在延伸，而不是一张图在原地变亮 —— 这是方案二的核心。
     ⚠️ transform-origin 必须写 `0 50%` 而不是默认的 `50% 50%`：居中缩放会让左右
     两头同时收缩，左端立刻离开条带边缘，露出一道阶梯。 */
  transform: scaleX(var(--tabs-rest-scale, 1));
  transform-origin: 0 50%;
  /* 两层微错峰：opacity 走 --tabs-fade（460/210），transform 走 --tabs-rest-fade
     （520/240）—— 缩放比显隐慢 60ms / 30ms，所以回退时是「先淡、再收」，
     进入时是「先亮、再漫」，两层不同步才有呼吸感；同值就退化成一次性的淡入淡出。 */
  transition:
    opacity var(--tabs-fade, 460ms) var(--tabs-ease, var(--ease-light-out))
      var(--tabs-delay, 0ms),
    transform var(--tabs-rest-fade, 520ms) var(--tabs-ease, var(--ease-light-out))
      var(--tabs-delay, 0ms);
}

.editor-tabs__rest::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  pointer-events: none;
  background: var(--tabs-rest-seam-active, var(--tabs-rest-seam, none));
  opacity: var(--tabs-rest-seam-vis, var(--tabs-vis, 1));
  /* 暗缝与拖尾同尺度（2026-12-10 方案二）：这里跟着 scaleX 一起缩放，只是为了让
     「缝的可见长度」与「亮槽的可见长度」保持同一个比例 —— 否则槽缩到 0.78、缝还满幅，
     拖尾右端会露出一截没有底座的孤立灰线。
     时序走 --tabs-seam-fade（360/250）：比拖尾的 520/240 早收、比它晚亮，
     正是「细线不抢戏」的那条口径；transform 与 opacity 用同一时长，不再二次错峰
     —— 缝已经够细了，再错峰就成了抽搐。 */
  transform: scaleX(var(--tabs-rest-scale, 1));
  transform-origin: 0 50%;
  transition:
    opacity var(--tabs-seam-fade, 360ms) var(--tabs-ease, var(--ease-light-out))
      var(--tabs-delay, 0ms),
    transform var(--tabs-seam-fade, 360ms) var(--tabs-ease, var(--ease-light-out))
      var(--tabs-delay, 0ms);
}

/* 内容包裹层（2026-12-01）：关闭 / 折叠时盒宽会收到 0，由这一层裁掉溢出的图标与文字。
   页签盒子本身**不能** overflow: hidden —— 激活签的 8px 反圆角脚画在盒子外面（left/right:
   -8px），盒子一裁，关闭途中那两只脚会被整段切掉。间距（gap 4px）也归这一层：
   宽度缩到 0 时文字不会重排，只在包裹层里被裁平。 */
.editor-tabs__content {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  white-space: nowrap;
}

/* 裁切只在宽度动画期间生效（关 / 开 / 分组折叠与展开）。
   ⚠️ 不能常开：触屏激活签的 × 有一圈 32×32 的透明热区（见文件末尾 @media (pointer: coarse)），
   常开 overflow: hidden 会把它裁成 16px 见方。 */
.editor-tabs__item.is-leaving .editor-tabs__content,
.editor-tabs__item.is-entering .editor-tabs__content,
.editor-tabs__item.is-collapsing .editor-tabs__content,
.editor-tabs__item.is-expanding .editor-tabs__content {
  overflow: hidden;
}

.editor-tabs__item {
  display: inline-flex;
  align-items: center;
  position: relative;
  /* 自成层叠上下文（2026-10-20 加）：悬停高光已从「整盒底色」改成挂在 ::before 上的一块
     （见下面 :hover 那段），它用 `z-index: -1` 降到内容之下 —— 没有这一行，负层会继续往
     最近的外层叠上下文里降、跑到页签底色甚至条带底色下面去（高光就整块不见了）。
     只做隔离、不动 z-index：条带里的组包络线 SVG 是**后续兄弟**，按源序仍盖在页签之上。 */
  isolation: isolate;
  /* 页签高度（2026-10-20 用户口径「缩小这个高亮的区域」—— 高度与宽度都要收）：
     条带本身仍是 35px（布局与拖拽的几何都以它为基准，不动），页签从 35 缩到 30；靠底部
     的那 5px 由条带的 align-items: flex-end 让出来（不写 margin-top —— 对齐已经把它压到
     底缘了，再叠一层外边距只会在别处复用时把页签顶下去）。底边必须留在条带底缘 ——
     选中页签要与下面的编辑区连成一片（见下面 ::before / ::after 那两只脚）。 */
  height: 30px;
  /* 过渡只剩两支：文字色（选中 / 悬停的柔和切换）与 scale（触屏拖拽「抓起」放大，
     松手时 --dragging 一摘不至于「啪」地缩回原尺寸）。
     ⚠️ **background-color / box-shadow 刻意不在这里过渡**（2026-12-01 拔掉，曾是 150ms）：
     选中签的两只 8px 反圆角脚是 `radial-gradient(...)` 画的**背景图**，CSS 无法对
     background-image 做颜色插值 —— 它们会在切换的第 0 帧就以最终色实心出现（失活时
     第 0 帧就消失），而盒身底色 / 上檐那条 shadow 还在 150ms 里慢慢淡入淡出，于是
     前 150ms 底部两角会突兀地多出两块深色小三角、失活时反过来「身子还亮着脚先没了」。
     原生 Chrome 切签是 0ms 瞬间亮起，不做底色淡入 —— 这里对齐它，底色与两只脚同帧
     生效，切签手感更脆，也顺带消掉「悬停签点成激活时天幕一闪即逝」的落差感
     （天幕与激活左脚复用的是同一个 ::before，切换当帧必然换形）。
     长按进度条那段底色渐变不受影响：--pressing 有自己的一条 transition（200ms linear）。
     ⚠️ **不在这里过渡 border-radius**（2026-12-01）：普通态 ↔ 激活态的圆角若自己插值，
     中途会与静态的 8px 反圆角脚伪元素脱节，露出一瞬尖角缝。要跳就让它当帧跳。 */
  transition:
    color 150ms var(--ease-fade),
    scale 140ms var(--ease-motion);
  /* 图标 / 标签 / × 之间的 4px 间距已移到 .editor-tabs__content（内容包裹层）：
     关闭与折叠时由那一层负责裁切，页签盒子本身保持 overflow: visible，反圆角脚不被裁。 */
  flex: 0 0 auto;
  /* 左 10px、右 7px（2026-10-01 收窄，真机反馈「页签右侧空白比较大」）。
     不对称是有原因的：右端那颗 × 的墨迹只占 15px 框里的 7px（图标是 24 viewBox 里
     6→18 的线段，四周本来就留了 25% 空），左端那颗代码图标的墨迹要满得多，
     所以左右各给 10px 时右边看着空出去一大截。右内边距收到 7px 后，
     「× 墨迹 → 页签右缘」与「代码图标墨迹 → 页签左缘」的留白基本齐平。
     2026-10-20 随「缩小高亮区域」左右各再收 1px（10/7 → 9/6），保持那条不对称口径。
     下内边距 5px：页签自己只有 30px、还贴着条带底缘，内容若在**页签盒内**居中就会整体
     偏下 2.5px（看着像文字坠在栏底）。补上这 5px，内容盒变成 12→37、中心正好落在
     35px 条带的中心（24.5）—— 文字与图标相对**标签页栏**上下居中，而底色 / 两只脚
     仍铺满整个 30px 的盒（背景覆盖 padding box、脚锚 `bottom: 0`）。 */
  padding: 0 6px 5px 9px;
  background: transparent;
  /* 透明的零偏移投影（2026-10-20）：只是给上面那条 box-shadow 过渡一个起点 —— 选中态的
     上缘靠它往上多铺 2.5px（见 --active），从「无」插值到「有一块」时浏览器按列表逐项过渡，
     起点必须是等长的影子列表而不是 `none`（`none` 不参与插值，会硬跳）。本身不画任何东西。 */
  box-shadow: 0 0 0 0 transparent;
  /* ---------------------------------------------------------- Chrome 风格的页签外形
     （2026-10-19 改）上圆角 8px、下沿齐平：选中的那张与下面的编辑区连成一片（底色的来由见
     「选中页签与编辑区连成一片」那块），底角再向外摊出一段凹弧 —— 就是浏览器里那张
     「从工具栏长出来」的标签，两只脚由下面 ::before / ::after 补（md 模式也画 —— 那边工具栏
     的底色同日改成了 --bg-editor-pane，与页签同色）。
     ⚠️ 不要改成四角全圆：页签是贴着编辑区上沿的，下圆角会在它与内容之间露出一条缝。
     唯一例外是**悬停高光那一层底色**（见下面的 :hover）：它是一块临时的高光、不是页签本身的
     面，刻意画成上下都带圆角的矩形（2026-10-20 用户口径），并不影响这里的齐平口径。 */
  border-radius: 8px 8px 0 0;
  /* 页签之间那条 1px 竖线（原 border-right: 1px solid var(--border-soft)）2026-10-10 去掉：
     相邻页签不再互相描边，三种态全靠底色与文字色区分 —— 静止「透明底 + --text-dim 文字」、
     悬停 --bg-tab-hover、选中 --bg-tab-active（2026-10-19 改圆角时一并保留这条口径，**没有**
     再加回分隔线）。
     注意 border: none 必须留着 —— 全局 button 样式带着边框，去掉会露出系统描边。 */
  border: none;
  color: var(--text-dim);
  font-size: var(--font-size-caption);
  cursor: pointer;
  /* --------------------------------------------------------- 触屏（2026-10-10 补）
     拖动排序在鼠标下能用、到真机上「长按半天没反应」，差的就是这三条 ——
     它们与文件树行 `.tree-item__row` 的 `touch-action: pan-y` 是同一套判据、方向相反。
     ⚠️ 无头探针里的合成触摸事件**不跑浏览器的手势识别器**，所以这三条在探针里全测不出来，
     只有真机能暴露；改页签拖拽时别把它们删了。
     · touch-action: pan-x —— 把「横向滑动」明确留给浏览器去滚页签条（**不能写 none**：
       条带是横向滚动容器，写 none 之后手指在页签上再也滚不动了）。顺带关掉这一块上的
       双指缩放 / 双击缩放：拖动中途若有第二根手指落下来，会立刻触发 pointercancel 把那一帧打断。
       触屏「长按起手后不让它滚」靠的是 useTabDrag 的非被动 touchmove 拦，不是靠这一条。
     · user-select / -webkit-user-select: none —— 长按起手那 450ms 里不许选中标签文字。
       iOS 一旦进入选词就会连 callout（放大镜 + 菜单）一起弹出来，拖拽当场变成选词；
       `-webkit-` 那条是给老 WebKit 的，只写标准属性在 iOS 上不生效。
     · -webkit-touch-callout: none —— 同上，iOS 专属：长按不许弹那个 callout。
       系统长按菜单（contextmenu）另外由 useTabDrag 从按下那一刻 preventDefault 掉。 */
  touch-action: pan-x;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

/* 悬停（2026-10-10 改；2026-10-20 两次改外形与位置；2026-11-12 定稿「上实下隐」；
   2026-11-30 上午曾重写成「页签内部的内缩圆角块」，同日按用户口径**改回本版形状** ——
   内缩块虽然与激活签拉开了形态，但也丢了「点击悬停签切成选中签是原地换色」的 1:1 手感。
   ⚠️ 上轮的前景收口保留：高光面用 --tab-hover-face 平涂档（不再回到亮灰渐变提亮）、
   文字落 --tab-text-hover（--text 与 --text-dim 的 6:4 实色混合，深色下 ≈ 74% 白，
   夹在未选中的 61% 与激活的 83% 之间）—— 形状回旧版、亮度不回，激活签仍是整条顶栏
   最清晰的一格。）
   形状与选中签**1:1 重合**：`inset: -2.5px 0 0 0` + `border-radius: 8px 8px 0 0` ——
   顶边越过页签盒 2.5px（正好追平选中签那道 2.5px 的上檐）、左右与盒同宽、顶部 8px
   圆角同径同圆心。为什么要 1:1：点击悬停签把它切成选中签时，人眼最敏感的是「上檐位置、
   宽度、顶弧」这三样，对齐之后那一瞬是原地换色，没有任何大小跳变。
   底部**不画底角**：用纵向渐变把那 ~8px（正好是外扩脚的高度）化到 transparent。于是
   —— 没有凸圆角去和外扩脚的凹弧反向相撞，没有直角去硬撞底下的编辑区，也没有一条灰缝：
   高光化开之后露出来的就是条带自己的底色（方案一后为 --tab-slot-vis 槽底，隐退档下
   即外层暗底），与「条带上没有页签」处的观感一致。
   （2026-11-12 试过、均放弃的两版：
   ① 「四面等距 2.5px + 圆角 5.5px 的同心胶囊」—— 四个圆心确实重合，但底部留下一条 2.5px
      的灰槽，深色主题里就是一条灰线；
   ② 「贴底直角 + 选中签 z-index 当模具」—— 底角确实零缝了，但高光在底部直挺挺撞上编辑区，
      和左侧选中签的凹脚并排看仍是两块面，且底边那条硬边在浅色主题里更扎眼。）
   三条注意：
   - 触屏上这层高光会**粘住**（点完之后指针已经离开，高光留在原地），统一走
     html.is-hoverable（services/hoverCapability.js）闸门挡掉。
   - **激活签必须显式排除**（见选择器里的 `:not(--active)`）：这条规则的三项声明
     （透明底 / 暗文字 / 圆角归零）对选中签全是破坏。⚠️ 特异性军备竞赛的教训
     （2026-12-01 用户报「悬停时选中的标签页也浮现高光」）：本条最初靠「写在
     `--active` 组之前 + `--active:hover` 同特异性 (0,2,0) 写回」对冲；当天为修
     「拖拽页签圆角消失」加上 `:not(--dragging)`，本条悄然涨到 (0,3,0)，把对冲分支
     整个压掉 —— 悬停激活签时底色算出 transparent，身后更亮的槽底透出来，选中的
     页签看起来自己「发了光」。对冲靠特异性比较，太脆；现在直接在源头排除，
     `--active` 那组不再需要任何 :hover 分支。
   - 高光块 2026-12-01 起左右各内缩 2px、圆角 7px（见下一条），不再与选中签等宽同构。
     盒自身**不需要**再把 border-radius 归零（2026-12-01 删掉那行）：页签盒 overflow 是
     visible、自身底色又恒透明，圆角只影响它自己的背景绘制，与 ::before 的 7px 互不干涉；
     留着反而是一条会与静态脚错拍的无效声明（border-radius 早已不在过渡列表里）。
   - **拖动态 / 就绪态排除**（2026-12-01）：被拖页签一直跟着指针、天然 :hover，
     拖动态不画悬停高光，这条整体不该生效；--armed 同理（触屏长按就绪是整盒底色态，
     排除项与下面天幕那条保持逐项一致，免得两条规则将来各自漂移）。 */
:where(html.is-hoverable) .editor-tabs__item:hover:not(.editor-tabs__item--active):not(.editor-tabs__item--pressing):not(.editor-tabs__item--armed):not(.editor-tabs__item--dragging):not(.is-leaving) {
  /* 底色交给下一条的 ::before；自身透明，否则整盒又铺一层实色、把底部那段渐变盖死。 */
  background: transparent;
  /* 文字不提到 --text（≈激活纯白）—— 落未选中与激活之间（2026-11-30 前景收口）。 */
  color: var(--tab-text-hover);
}

.editor-tabs__item:not(.editor-tabs__item--active):not(.editor-tabs__item--dragging):active {
  color: var(--text);
}

/* 悬停天幕（2026-10-20 加；2026-11-12 改成「上实下隐」；2026-12-01 去平台期重做）：
   顶边追平选中签上檐（整数 -2px，避免 1x 屏上半像素取整抖动），左右各内缩 2px、
   圆角同步收到 7px —— 与激活签的反圆角、相邻页签之间都留出呼吸缝，不互相刮擦。
   曲线由「0–50% 平涂 → 80% 折 45% → 100% 归零」改成 **6 段连续余弦衰减**：
   0% / 18% / 40% / 62% / 82% / 100% 对应 100% / 92% / 68% / 38% / 14% / 0。
   旧版在文字正中央（50%）有一道斜率突变的水平折痕；新版一路丝滑到底，像天幕漫射。
   峰值 --tab-hover-face 从 4.5% 补到 5.8%（浅色 6.2%）：连续衰减的积分面积只有
   旧版约 53%，补高后总视觉重量仍是 ~0.031，顶部更透、脚部更轻。
   进出时序（2026-12-01）：进 110ms 零延迟跟手、出 200ms 柔散 —— 横扫一排页签时
   有流光跟随感，而不是生硬切换。靠 opacity 过渡实现，所以伪元素必须常驻、默认
   opacity: 0，不能再只在 :hover 里创建。
   排除三种状态：
   - `--active`：选中页签有自己的底色（贴底、连编辑区），悬停不该再叠一块；
     ⚠️ 必须排除还因为激活签的 ::before 是它的左脚（见下面选中段）—— 内容式
     `content: ''` 一旦落上去就把脚顶掉了；
   - `--pressing` / `--armed`：长按进度要**整盒**（进度从整块底色走到 --bg-tab-hover，
     见下面那条）。两条都要排，和历史原因无关 —— 纯触屏上 is-hoverable 可能是开着的
     （触屏本插鼠标），两条规则必须逐项对齐才不会在那种设备上互相漏；
   - `--dragging`：拖动中页签已浮起，整盒底色才像「被拎起来的那一张」。
   `z-index: -1` 落在内容之下 —— 由页签自己的 `isolation: isolate` 兜住，不外泄到条带。 */
:where(html.is-hoverable) .editor-tabs__item:not(.editor-tabs__item--active):not(.editor-tabs__item--pressing):not(.editor-tabs__item--armed):not(.editor-tabs__item--dragging):not(.is-leaving)::before {
  content: '';
  position: absolute;
  /* 顶 -2：整数追平上檐；左右 2 = 呼吸缝；底 0 = 铺到底，靠渐变消隐而不是靠收边 */
  inset: -2px 2px 0 2px;
  background: linear-gradient(
    180deg,
    var(--tab-hover-face) 0%,
    color-mix(in srgb, var(--tab-hover-face) 92%, transparent) 18%,
    color-mix(in srgb, var(--tab-hover-face) 68%, transparent) 40%,
    color-mix(in srgb, var(--tab-hover-face) 38%, transparent) 62%,
    color-mix(in srgb, var(--tab-hover-face) 14%, transparent) 82%,
    transparent 100%
  );
  /* 上圆下平，与页签本体同构；下两角是直角但已经化到透明，看不出角 */
  border-radius: 7px 7px 0 0;
  /* 常驻但透明：opacity 过渡才有「进入 / 离开」两段可插值的过程 */
  opacity: 0;
  z-index: -1;
  pointer-events: none;
  /* 离开时 200ms 柔散；进入的 110ms 写在下面 :hover 里（过渡取变化后的值） */
  transition: opacity 200ms var(--ease-fade);
}

:where(html.is-hoverable) .editor-tabs__item:hover:not(.editor-tabs__item--active):not(.editor-tabs__item--pressing):not(.editor-tabs__item--armed):not(.editor-tabs__item--dragging):not(.is-leaving)::before {
  opacity: 1;
  transition-duration: 110ms;
  transition-timing-function: var(--ease-fade);
}

/* 选中：**只有底色**（2026-10-10 起不再有顶部高亮条）。点选页签看见的动画就是
   底色从页签栏底色淡入到 --bg-tab-active（顺带文字转亮），过渡写在上面基类那两行。
   这里**不需要** `:hover` 对冲分支（2026-12-01 起删）：盒级悬停规则已在源头排除
   `--active`，悬停当前页签时底色 / 文字 / 圆角根本不会被碰。
   ⚠️ 历史教训（别再把对冲加回来）：2026-10-10 起的对冲方案是「盒级 :hover 写在
   前面 + 这里挂一个同特异性的 `--active:hover` 靠源序取胜」—— 一旦盒级规则日后
   添了 `:not()`（2026-12-01 加 `:not(--dragging)` 修拖拽圆角），特异性悄悄涨到
   (0,3,0)，对冲 (0,2,0) 被整个压掉：悬停激活签底色变 transparent、被身后的槽底
   照成一块「高光」。所以激活签的排除要么在源头 `:not(--active)` 做（现状），
   要么对冲分支的特异性必须**同步**跟着盒级规则涨 —— 二选一，别裸靠源序。 */
.editor-tabs__item--active {
  /* z-index: 1（2026-11-12 加）：选中签连同它那两只**画在盒子外面**的外扩脚，必须盖住
     邻签的悬停块。缺了它，邻签的 ::before 按 DOM 序压在右脚之上，脚底那 8×8 的凹弧会被
     悬停块（哪怕已经渐隐到半透明）糊上一层 —— 而左脚因为在文档序里排在邻签之前，反而
     没被遮，于是「悬停当前页签右边」与「悬停左边」两种情形长得不一样。
     只抬到 1：包络线图层是 101、被拖页签 100 与长按就绪 2 都在它之上，层级不受影响。 */
  z-index: 1;
  background: var(--bg-tab-active);
  color: var(--text);
  /* 选中签再加半档字重（2026-11-30 用户口径）：密集 6–8 个页签时，余光扫过整条顶栏
     靠「最亮 + 略粗」两层信号定位当前文件，比只靠亮度更快。这半档是**唯一**的额外
     提清晰度手段 —— 槽底与编辑区的柔和明度差刻意保住，别再为这件事把槽底调亮回去
     （用户明确要求）。 */
  font-weight: 500;
  border-radius: 8px 8px 0 0;
  /* 选中块的上缘**上抬 2.5px**，与悬停高光的上缘齐平（2026-10-20 用户口径「被选中的样式
     高度应该和高亮的区域高度对齐」）。做法不是撑高盒子（那会把页签顶掉、内容跟着偏），
     而是往正上方多铺一块同样形状、同色、零模糊的影子：影子是整块盒子形状上移 2.5px，
     落在盒子之外的部分只有顶边那一条 2.5px 的带子，两侧与下缘全被盒子自己的底色盖住 ——
     净效果就是上缘抬了 2.5px、下缘一个像素没动（仍铺到条带底缘、与编辑区连成一片，
     两只脚照旧接得上）。
     圆角不用另给：影子继承 border-radius，抬起后露出的那段弧仍是 8px，与盒子自己的顶角同心。
     ⚠️ 两处同值 2.5：这里、脚本的 TAB_RAISE（包络线顶边靠它算）。悬停天幕 2026-12-01
     起用整数 -2px 上檐（半像素在 1x 屏会抖），与这里差 0.5px —— 刻意接受，换整数取整。 */
  box-shadow: 0 -2.5px 0 0 var(--bg-tab-active);
}

/* ------------------------------------------------------ 选中页签底下那两只「脚」
   （2026-10-19 加，Chrome 风格）选中页签与编辑区同色，若底角是直角，看着就是一块贴在
   页签条上的方片；Chrome 的做法是让底角先向外摊开、再拐下去接住工具栏，于是那张标签像
   「从内容区里长出来的」。做法：8×8 的方块里抠掉一个半径 8px 的四分之一圆 —— 剩下的正是
   凹弧**外面**那块面（左脚的填充靠近方块的右下角，右脚的靠近左下角），拼上去就是那道弧。
   - 位置在页签盒子**外面**（left/right: -8px），所以只能是伪元素；条带的横向溢出只在它自己的
     边缘处裁，相邻页签之间照样露得出来。
   - 指针穿透：它压在邻签的底角上，不关掉会白白吃掉邻签 8px 的点击区。
   - **它压在邻签悬停块之上**（2026-11-12，靠选中签的 z-index: 1）：悬停块底部本来就渐隐到
     透明，脚盖上来时凹弧不会被那层半透明的 --bg-tab-hover 糊花 —— 否则「悬停右边」和
     「悬停左边」两道弧的清晰度会不一样。
   - md 模式同样适用（2026-10-19 晚：`.editor-pane__bar` 改成与编辑区同色，脚接得住；
     原先那条 `.is-md` 下 `display: none` 的例外已删除）。 */
.editor-tabs__item--active::before,
.editor-tabs__item--active::after {
  content: '';
  position: absolute;
  bottom: 0;
  /* 9px 宽、仍锚在 ±8px（2026-12-01）：多出来的那 1px 压在页签盒**里面**，与盒身同色
     完全看不见；作用是把「脚 → 盒身」那条竖接缝盖住 —— Windows 125% / 150% 这类
     分数缩放下，8px 盒边与脚的栅格常常对不齐，会漏出一条 1px 的浅缝。 */
  width: 9px;
  height: 8px;
  pointer-events: none;
}

.editor-tabs__item--active::before {
  left: -8px;
  /* 硬截断 8px → 8px 在分数缩放下是刀切一样的锯齿边；给 0.35px 的过渡带当抗锯齿，
     弧看起来一样锐，但边缘是柔的（色值不变，只是那条边界不再是一刀切）。 */
  background: radial-gradient(circle at 0 0, transparent 7.75px, var(--bg-tab-active) 8.1px);
}

.editor-tabs__item--active::after {
  right: -8px;
  background: radial-gradient(circle at 100% 0, transparent 7.75px, var(--bg-tab-active) 8.1px);
}

/* 贴着条带**左端**的激活页签不画朝左那只脚（十八改）：条带不再预留端缘内边距，这只脚
   x<0 早被滚动容器裁掉、本来就看不见，显式关掉只是别让它白白参与溢出计算。
   ⚠️ 右端那只**不要关**（2026-10-20 用户口径，附参考图）：选中态的条带末位页签要和左边
   那只对称地摊出去、再落进编辑区；关掉之后右下角只剩一个方角或一个向内收的圆角，看着
   都像「一块浮在条带上的方片」，接不住下面的内容区。
   代价是它给条带垫出 8px 假滚动行程（::after 是 abspos，溢出算进 scrollWidth；**换成
   `transform: translateX(8px)` 也躲不掉**，实测 scrollWidth 1164 → 1172 一样多）。条带
   滚到最右时多出的这 8px 空白，正好就是这只脚落地的地方，所以留着不管。 */
.editor-tabs__item--active.is-strip-first::before {
  display: none;
}

/* ------------------------------------------------- 相邻未选中页签的极淡短竖线
   （2026-11-30 用户口径，可选微调采纳）：1px × 11px、纵向对齐文字轴线，rgba 白 6%
   （浅色掺黑 8%）—— 多页签排满时给一条物理节奏线，像原生 Chrome。
   画在**非激活签**的 ::after 上（激活签的 ::after 被右脚占着）—— 副产物是激活签
   左侧那道线天然不存在（左邻的右缘线被下面「右邻是激活签」的规则关掉），激活签
   周围永远干净。

   高度与纵向落点（2026-12-01 用户三轮报「高度有问题、没与文字居中对齐」→「还有些
   偏高」，两轮实测重定，第三轮查清归因）：
   第一层错：原先竖线写 `top: 50%`，压在**页签盒**的几何中线 15 上，占 8–22。可是这段
   文字的墨迹只到 18（降部底）、14px 又全挂在轴下方，于是看着既坠到基线以下、又比字
   高一截。
   第二层错（只改到 6–18 后仍被报「偏高」）：第一轮按 **cap 顶** 定轴，但这个栏里的页签
   文字几乎全是小写文件名（main.cpp / aaa.cpp / index.js）—— 大写与升部只剩「i」上那颗
   点这种零星星点，**视觉重量压在 x 字高那一带**（x 字高顶 9.11 → p 的降部底 18.0，
   中心 **13.55**）。按 cap 顶对齐，线就整体浮在字上面。
   现在 `top: 8px` + `height: 11px`：竖线占 **8–19**。上端比小写字母顶（9.11）高 1.1px、
   下端比降部底（18.0）低 1.0px —— 两端留白几乎相等，这才对应「与文字居中对齐」的观感。
   带大写的名字（README.cpp，墨迹 6.61–18）上留 1.4 / 下留 1.0，同样成立。
   ⚠️ **别再拿「文字在 30px 盒里偏上」当 bug 去修内容**（2026-12-01 第三轮查清）：页签盒
   30px 只是**贴着条带底缘**坐着，条带本身 35px、顶上让出 5px（见 .editor-tabs__item 的
   height 与 .editor-tabs__strip 的 align-items: flex-end）。`padding: 0 6px 5px 9px` 那
   5px 下内边距正是为了把**文字行盒**从「页签盒中心」抬到「条带中心」—— 实测内容盒在
   条带里占 5–30、中心 **17.5**，与条带中心 17.5、组芯片中心 17.5 三者重合（芯片是
   `align-self: center`）。它是 2026-10-20 用户口径「内容在页签盒内居中会整体偏下 2.5px，
   看着像文字坠在栏底」的修法，不是随手加的不对称内边距。若把内容再下移 2px，文字会掉
   到条带中线以下 2px、并与芯片中线错开 —— 那是把已经修好的观感重新弄坏。
   ⚠️ **CJK 页签（设置 / 题目）会显得线略低**：中文墨迹在 em 框里偏上（设置 = 5.83–17.09，
   中心 11.45），与拉丁小写的 13.55 天然差 2px。一条 1px 线没法同时压中两种字形的重心，
   这里按**多数**（拉丁文件名）定轴 —— 别为了中文再往上挪，挪了英文就回到「偏高」。
   ⚠️ **两端必须落在整数像素上**：半像素落点（如 7.5 / 19.5）在 DSF 1 会渲染成上下两行
   各 50% 的灰影，1px 线糊成 2px。所以这里写 `top: 8px; height: 11px` 这组**绝对整数**
   （8 / 19），而不是 `top: calc(50% - 1.5px) + translateY(-50%)` —— 后者虽然算出来也是
   13.5 轴，但 11px 的 −50% 是 −5.5px，Chrome 先把未变换的盒子吸附到设备像素
   （26.5 → 27）再位移，1x 屏上落到 21.5–32.5，照样各糊一行（实测边缘行 rgb(33,33,33)）。
   ⚠️ 若将来页签高度或下内边距变了：轴 = 文字行盒中心 + 1（视觉补偿，见上），即
   （30 − 5）/ 2 + 1 = 13.5；线占 **轴 ± 5.5 → 8 / 19**，直接用这两个绝对整数，别再绕回
   `50%` 表达式。**改完记得同步**折叠芯片那条竖线（它按「芯片中线 +1、高 11」对齐到同一
   段绝对区间，见 .editor-tabs__chip--collapsed::after 那段）。
   ⚠️ 别回到 14px：即便把轴对好，14px 也比文字墨迹（11.5）高出 2.5px，两端各多出 1.2px，
   在 30px 的页签里就是一根「过长」的线 —— 用户第一次报的「高度有问题」指的就是它。 */
.editor-tabs__item:not(.editor-tabs__item--active)::after {
  content: '';
  position: absolute;
  right: 0;
  /* 8px / 11px：两端 8 与 19 都是整数（8 = 13.5 − 5.5），对齐小写文字的墨迹带，
     理由见上面那段。
     ⚠️ **这里刻意不用 `top: 50% + translateY(-50%)`**（2026-12-01 实测）：11px 高的
     translate 是 −5.5px，Chrome 会**先把未变换的盒子吸附到设备像素**（26.5 → 27）、
     再做位移，1x 屏上结果落在 21.5–32.5，两端各渲染出一行 50% 的灰影（逐像素实测
     边缘行是 rgb(33,33,33) 而不是线色 rgb(40,40,40)）。只有偶数高度整轴时那条路子
     才恰好落整；这里要的是 13.5 轴，就干脆用绝对整数 top。 */
  top: 8px;
  width: 1px;
  height: 11px;
  background: var(--tab-divider);
  pointer-events: none;
  /* 隐没走 opacity 而不是 display（2026-12-01）：悬停天幕是 200ms 缓缓散开的，竖线若
     用 display:none 就在第 0 帧硬闪 —— 一根实线直接劈在半透明的天幕上。改成 120ms
     淡出，进出与天幕同频。 */
  transition: opacity 120ms var(--ease-fade);
}

/* 竖线的隐没规则（2026-11-30 起；2026-12-01 按用户代码审查补三类漏网 + 收紧 :has）：
   激活签 / 条带末位 / 关闭中不画；悬停（自身或右邻）不画 —— 旁边多一条线会破坏悬停
   高光的柔和轮廓；右邻是「按下 / 就绪 / 拖动」的整盒态也不画。
   ⚠️ 组芯片左邻**不再隐没**（2026-11-30 晚，用户口径「展开之后标签页组左侧也要有竖线」）：
   1px 竖线直接画在前一张页签的右缘，展开 / 折叠两种状态都保留。
   ⚠️ 悬停分支不能写成裸 `:has(+ :hover)`（2026-12-01 修）：那样会把**组芯片**也算进去，
   悬停芯片时它左边那道线就灭了，正好违背上面那条「组左侧始终有竖线」的口径。写成
   `:has(+ :not(.editor-tabs__chip):hover)` 即可（条带里能 :hover 的兄弟只有页签和芯片；
   关闭中的页签 pointer-events: none，天然进不来）。⚠️ 别写成 `:has(+ .editor-tabs__item:…:hover)`：
   一行里同一个类名出现两次会被 lint 的 selector-repeated-class 判成「规则粘连」。
   ⚠️ 关闭中的页签还占着宽度的那 180ms 里（A → B.is-leaving → C.active），A 的右邻既不是
   active 也不是 hover，不加 `:has(+ .is-leaving + .editor-tabs__item--active)` 的话线会一直
   亮到 B 卸载、C 滑过来撞上激活签左脚的那一帧。
   ⚠️ **激活签逐条排除**（2026-11-30 修）：激活签的 ::after 是它的**右脚**（反圆角凹弧），
   这些规则一旦命中就把脚藏掉 —— 圆角脚当场变直角（用户实拍抓到的正是「鼠标放到激活签上
   → 右脚消失」）；is-strip-last 那条还连带违反 2026-10-20 口径「选中态条带末位页签的右脚
   不要关」。所以每一条都带 :not(--active)，把「竖线规则」与「激活脚规则」彻底物理隔离。
   按压 / 就绪两条同样带排除（2026-12-01）：它们只该关**竖线**；激活签那两只脚的隐藏由
   下面按压段那条 `--pressing::before, --pressing::after, …` 成对负责，不由这里兼职。
   ⚠️ 只有「右邻是激活签」那两条**没带** :not(--active)，是刻意取舍：同一条选择器里再写
   一次 `.editor-tabs__item--active` 同样触发 selector-repeated-class。语义上也不需要 ——
   全局只有一张激活签，它的右邻不可能是激活签。**若将来支持多选 / 预览签，这两条要补回
   守卫**（届时给 lint 加按行放行），别继续靠这个结构前提。 */
.editor-tabs__item:not(.editor-tabs__item--active).is-strip-last::after,
.editor-tabs__item:not(.editor-tabs__item--active).is-leaving::after,
.editor-tabs__item:has(+ .editor-tabs__item--active)::after,
.editor-tabs__item:has(+ .is-leaving + .editor-tabs__item--active)::after,
.editor-tabs__item:not(.editor-tabs__item--active):has(+ .editor-tabs__item--pressing)::after,
.editor-tabs__item:not(.editor-tabs__item--active):has(+ .editor-tabs__item--armed)::after,
.editor-tabs__item:not(.editor-tabs__item--active):has(+ .editor-tabs__item--dragging)::after,
:where(html.is-hoverable) .editor-tabs__item:hover:not(.editor-tabs__item--active)::after,
:where(html.is-hoverable) .editor-tabs__item:not(.editor-tabs__item--active):has(+ :not(.editor-tabs__chip):hover)::after,
.editor-tabs__item--pressing:not(.editor-tabs__item--active)::after,
.editor-tabs__item--armed:not(.editor-tabs__item--active)::after,
.editor-tabs__item--dragging:not(.editor-tabs__item--active)::after {
  opacity: 0;
}

/* 切换页签时的闪烁（2026-12-11 修）：旧激活签的左邻线要「亮回来」、新激活签的左邻线要「灭掉」，
   两根线若都走 120ms 淡入淡出，同一帧里一根在升一根在降，读起来就是分隔线在闪。
   「右邻是激活签 / 关闭中」这类结构性隐没没有天幕要对拍，直接硬切（transition: none 取变化后的值，
   所以只管「灭」这一向）；悬停 / 按压那几条仍保留 120ms 淡出，与天幕同频。
   特异性与上面的基础规则同档，靠源码顺序压住它。 */
.editor-tabs__item:has(+ .editor-tabs__item--active)::after,
.editor-tabs__item:has(+ .is-leaving + .editor-tabs__item--active)::after {
  transition: none;
}

/* -------------------------------------------------------- 页签分组（SVG 连续包络线）
   （2026-10-19 加下划线版；2026-10-20 深夜十改按用户口径整体重写：「不要零散的 CSS
   border——那会让左下 / 右下角断裂、向内弯曲；用一个绝对定位、pointer-events:none 的
   SVG 图层统一绘制分组线条与激活标签背景」，Chrome 原生 Tab Group 的连续包络线效果。）
   七改 / 八改那套「成员各画一段 inset 下划线 + 选中成员背景渐变描边 + 两只 radial-gradient
   圆环脚伪元素 + 挖缺」已整段删除 —— 成员页签回到与普通页签完全相同的规则。
   画法（路径由 script 的 measureGroupLines 生成，模板见 .editor-tabs__gline）：
   · **无激活成员**：一条 path 只画底部水平线 `M 0 H-1 L W H-1`（x0 = 胶囊左缘，
     x1 = 组尾成员右缘，H = 条带高 35）。**右端为直线时 x1 一律内收 r（8px）**，不看右邻
     是谁、有没有（2026-10-20 二十六改，前两版分别只收「右邻选中」与「右邻是页签」）：那格
     是右邻选中时左下外扩脚占的位置，收了才露得出圆角；无条件收也让线尾只由组尾自己决定，
     右邻切换选中、换成另一组芯片、或干脆没有都不再让它跳。判据见 measureGroupLines 里的
     `straightTail` 与那一段注释。
   · **有激活成员**：一条连续 path —— 从 (x0, H-1) 水平画到 (left-r, H-1)，`A r r 0 0 0`
     上挑成左下外扩脚（圆心在 (left-r, H-1-r)，弧腹朝向页签），竖边到 (left, top+r)，
     `A r r 0 0 1` 拐右上成左上圆角（圆心 (left+r, top+r)，与页签自己的 8px border-radius
     同心同径，描边正好贴住页签顶角），顶边到 (right-r, top)，`A r r 0 0 1` 拐右下圆角，
     竖边到 (right, H-1-r)，`A r r 0 0 0` 落成右下外扩脚，再水平画到 (x1, H-1)
     （激活成员就是组尾时右脚落地即终点，不再回画）。r = 8，线宽 2px，色 = 组色。
     `top` 取激活页签的**实测上缘 + 1**（2026-10-20 起页签矮了 5px、不顶到条带顶上，
     原先写死的 1 会把让出来的那一截又圈进高亮里）。
   · **激活背景**：两只脚的楔形区域（外扩圆角内部，页签盒子外面那 8px）另用一条 path
     填 --bg-tab-active；页签矩形自己的底色仍由页签元素的 background-color 画。
   · 几何现场量：成员 offsetLeft / offsetWidth 以条带（定位祖先）为基准，正好是 SVG 的
     内容坐标；SVG 随条带滚动，滚动中不必重算。重算时机见 script 的调度口
     （MutationObserver 汇总 DOM 变动 + 动画期间 rAF 逐帧 + resize）。
   · **只在展开时才画**：折叠组在 measure 里直接跳过（用户口径「展开之后才有下划线」）。
   · is-group-first / is-group-last 两个类仍打在模板上（组首组尾的结构信息，折叠替身
     矩形与拖拽判据都建立在「成员仍在 DOM 里」上，别顺手删；包络线本身不再消费它们，
     组尾的右下脚照画、包络自然收在组尾右缘）。 */
.editor-tabs__gline {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  /* 宽度由测量给（要盖到最右那只外扩脚；取的是元素几何的右缘，见 measureGroupLines
     —— 千万不能拿 scrollWidth 当底，SVG 自己就会把自己垫宽，见那边的注释） */
  pointer-events: none;
  /* 盖在成员之上：线要压住悬停底色、脚的楔形要盖住邻签的底 —— SVG 排在模板最后，
     DOM 序天然在成员之上。但 DOM 序只压得过**不抬层**的成员：被拖页签 z-index: 100
     （见 --dragging）、长按就绪页签 z-index: 2（见 --armed），都会把画在自己身上的
     线段盖掉 —— 拖着组内激活页签时，顶边与两段竖边正画在它身上，不抬层就成了
     「一拖起来包络线消失」（2026-10-20 用户报）。这里抬到 101，连被拖页签也盖住；
     图层本身 pointer-events: none，盖住谁都不挡命中。 */
  z-index: 101;
}

.editor-tabs__gline-fill {
  fill: var(--bg-tab-active);
}

.editor-tabs__gline-stroke {
  fill: none;
  stroke: var(--group-c);
  stroke-width: 2;
}

/* 折叠组的成员：留在 DOM 里、不占位置（摘出去会让拖动排序的下标与 stripOrder 错位，
   理由见 services/tabGroups.js 与 composables/useTabDrag.js 的文件头）。
   display: none 也让它们天然不参与命中测试 —— 藏起来的页签点不到、拖不到。 */
.editor-tabs__item.is-group-hidden {
  display: none;
}

/* ---------------------------------------------------------------- 触屏长按的两段反馈
   （2026-10-10 加，与文件树那套 FileTreeItem 的 --pressing / --armed 逐条对应）
   触屏借不到 hover，而从按住到「能拖」中间隔着 450ms 的等待 —— 这一段不给反馈，手感就是
   「按了没反应」。所以拆成两段（两个 id 只在 pointerType !== 'mouse' 时置位，鼠标路径不受影响）：
   - `--pressing`「还在等」：整块底色当进度条，从当前底色线性走到 --bg-hover，到点那一刻刚好走完
     （时长必须与 useTabDrag.js 的 LONG_PRESS_MS 一致，改一边就得改另一边）。
   - `--armed`「已经就绪」：弹一下，底色停在 --bg-hover 上，一直留到松手或真的开始拖。
     弹一下本身就是「长按成功了」的信号，不再叠一层别的色 —— 换成选中色（--bg-tab-active）
     会被读成「这个页签被选中了」，而此刻它其实只是「可以被拖」。
   为什么用 `--bg-hover` 而不是页签自己的 `--bg-tab-hover`（2026-10-10 实拍量出来的）：
   那一档只比栏底亮 / 深 6 阶（深色 #222225 → #28282b），进度走到一半实测只有 **3 阶**差别，
   等于没有反馈；而 `--bg-hover`（#323539 / #e8e8e8）与文件树那套按压进度是同一档，隔着 16 阶。
   另外它也必须**不等于** `--bg-tab-hover`：触屏浏览器在按下那一刻会补一个 :hover 把页签先染成
   悬停色，如果进度终点就是悬停色，那 450ms 里底色一点不动 —— 这正是下面双类选择器要防的同一件事。
   也不能用 `--bg-tab-active`：深色下它比栏底更暗（方向相反、看着像「凹进去」），还会被读成选中。
   两条都写成「元素 + 类」的双类 (0,2,0)：单类是 (0,1,0)，压不过上面 :hover / --active:hover；
   而触屏浏览器常常在按下那一刻就补一个 :hover，写成单类的话进度条一上来就被悬停色顶掉、根本
   出不来。还要**排在上面 --active 之后**：同为 (0,2,0) 靠源序取胜 —— 长按「当前选中那一张」时
   也得有反馈（少了它，`--active:hover` 会把进度色整个顶掉，选中的页签按下去一点动静都没有）。
   进度的起点就是它当时的底色，所以从 --bg-tab-active 走到 --bg-tab-hover 也是一条看得见的进度。
   刻意**不加投影**（文件树那一行有）：页签在 35px 的条里与左右邻签紧贴，往下打的投影会被
   `.editor-tabs` 的 overflow: hidden 从下沿切掉，只剩一圈脏边。 */
.editor-tabs__item.editor-tabs__item--pressing {
  background: var(--bg-hover);
  /* 线性（不加缓动）：进度条要走得均匀，到头才是「正好可以松手」的那一瞬。
     时长必须与 useTabDrag.js 的 LONG_PRESS_MS（200ms）一致。
     减弱动效时会被 base.css 的 prefers-reduced-motion 压成 0.01ms —— 那就只剩到点时的弹一下。
     box-shadow 跟着一起写：这条 transition 会把基类那条整个顶掉，漏了它，选中页签长按时
     顶上那 2.5px 的檐会硬切色、进度条却在慢慢走。 */
  transition:
    background-color 200ms linear,
    box-shadow 200ms linear;
}

.editor-tabs__item.editor-tabs__item--armed {
  /* 弹起来的页签要盖住左右邻签：它是 position: relative，靠 z-index 提到同层兄弟之上 */
  z-index: 2;
  background: var(--bg-hover);
  /* 就绪反馈去掉 scale（2026-12-01）：1x 屏上 1.02 的等比缩放会让文字亚像素发糊，
     激活签的 8px 反圆角脚也会跟着缩放、与盒边错开半像素接缝。
     改成一次性的「上浮 1px + 微提亮」脉冲：只动 transform / filter，盒子尺寸不变，
     播完回到原样；用 animation 而不是 transition，保证只播这一次，之后停在就绪底色上。 */
  animation: tab-press-pop 220ms var(--ease-motion);
}

/* 芯片的按压 / 就绪（十九改：芯片也是拖把柄，触屏同样得有这两段反馈）。
   芯片本身是**组色块**，不能拿底色当进度条（会把组色抹掉），改走亮度 —— 与它的
   hover（brightness 1.12）同一条路子，只是分两档。⚠️ 双类选择器是为了压过
   `.editor-tabs__chip:hover`（触屏浏览器按下就补一个 :hover，单类会被它顶掉）。 */
.editor-tabs .editor-tabs__chip.editor-tabs__chip--pressing {
  filter: brightness(1.08);
  transition: filter 200ms linear;
}

.editor-tabs .editor-tabs__chip.editor-tabs__chip--armed {
  z-index: 2;
  /* 芯片同样不再用 scale（等比放大会把 12px 的文字糊掉）；提亮交给 filter，
     上浮脉冲交给 chip-press-pop，末帧落在 1.18，与上面这条的静止值无缝接上。 */
  filter: brightness(1.18);
  animation: chip-press-pop 220ms var(--ease-motion);
}

/* 长按的两段反馈期间（触屏）把那两只脚藏起来：此刻整块底色已经换成 --bg-hover，
   脚还留着选中色，就成了两块挂在页签下面的补丁。 */
.editor-tabs__item--pressing::before,
.editor-tabs__item--pressing::after,
.editor-tabs__item--armed::before,
.editor-tabs__item--armed::after {
  display: none;
}

/* 同一件事的另一半（2026-10-20）：选中块顶上那 2.5px 是靠 box-shadow 铺出来的，两段按压
   反馈把整块底色换成 --bg-hover 之后，檐还得跟着换色 —— 不然选中的页签一长按，顶上就
   留一条选中色的小檐，比那两只脚还显眼。非选中的页签本来就没有这条影子，不受影响。 */
.editor-tabs__item--active.editor-tabs__item--pressing,
.editor-tabs__item--active.editor-tabs__item--armed {
  box-shadow: 0 -2.5px 0 0 var(--bg-hover);
}

/* 就绪脉冲：上浮 1px + 微提亮，**不回缩放**（见 --armed 的说明）。
   transform 只碰 Y 轴 1px，不改变盒子宽度，邻签不会被推。 */
@keyframes tab-press-pop {
  0% {
    transform: translateY(0);
    filter: brightness(1);
  }
  40% {
    transform: translateY(-1px);
    filter: brightness(1.06);
  }
  100% {
    transform: translateY(0);
    filter: brightness(1);
  }
}

/* 芯片就绪脉冲：末帧停在 filter: brightness(1.18)，与 --armed 的静止值一致，
   动画摘掉时不会突然跳亮。 */
@keyframes chip-press-pop {
  0% {
    transform: translateY(0);
    filter: brightness(1.08);
  }
  40% {
    transform: translateY(-1px);
    filter: brightness(1.18);
  }
  100% {
    transform: translateY(0);
    filter: brightness(1.18);
  }
}

/* 被拖动的页签（2026-10-10 加；2026-10-20 十一改改实时让位）：不再是「留在原位压暗」，
   而是浮起来跟手 —— transform 由 useTabDrag 逐帧写（translate3d 锁 X 轴、钳在条带内容
   范围内），这里只负责抬层（盖过让位滑动的邻居）并**关掉一切过渡**：跟手优先级最高，
   任何 transform 过渡都会变成拖拽的手感延迟；底色过渡一并关（拖拽中悬停反馈本来就被
   下面的规则压掉）。z-index 100 只盖同层页签 —— 包络线图层比它更高（gline 的 101），
   画在被拖页签身上的顶边 / 竖边始终可见。 */
.editor-tabs__item--dragging {
  z-index: 100;
  cursor: grabbing;
  /* 跟手优先：transform 必须**零延迟**（每帧直写）；scale / 投影另给一小段过渡，
     抓起来与松手那一下才不是硬跳。不能像以前那样一句 `transition: none` ——
     那会把「抓起放大」也一起变成瞬变。 */
  transition:
    transform 0s linear,
    scale 140ms var(--ease-motion),
    box-shadow 140ms var(--ease-motion);
  will-change: transform;
}

/* 触屏拖拽的「抓起」态（十九改）：放大一档 + 一圈投影。**只给触屏** —— 鼠标要的是
   页签严丝合缝跟着指针，放大 4% 会让它相对指针变大一圈，反而不准。
   投影用 box-shadow 而不是 filter：被拖页签 z-index 100，落在邻签身上照样看得见；
   条带下沿那部分会被 .editor-tabs 的 overflow 裁掉，这是既有布局的必然，接受。 */
.editor-tabs.is-touch-drag .editor-tabs__item--dragging,
.editor-tabs.is-touch-drag .editor-tabs__chip--dragging {
  scale: 1.04;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
}

/* 触屏拖的若是**当前选中那一张**，上面那条 (0,3,0) 会把选中块顶上那 2.5px 的檐一起顶掉 ——
   抓起来的瞬间页签的上缘会自己往下掉一截。这里把两条影子叠在一起：投影管「浮起来」，
   檐管「仍是选中态」。偏移不同、不冲突。 */
.editor-tabs.is-touch-drag .editor-tabs__item--active.editor-tabs__item--dragging {
  box-shadow:
    0 6px 18px rgba(0, 0, 0, 0.45),
    0 -2.5px 0 0 var(--bg-tab-active);
}

/* 拖动中：整条栏换成抓取光标；指针划过沿途页签时不再给悬停反馈（注意力留给实时让位）。
   这里的 user-select 现在是**兜底**了 —— 每条页签自己已经常开 `user-select: none`（见基类里
   那组触屏声明），留着是防「拖拽时把标签文字拖出一片选区」在别的子元素上再冒出来。 */
.editor-tabs.is-dragging {
  cursor: grabbing;
  user-select: none;
}

/* 拖动中压掉沿途页签的悬停底色（注意力留给实时让位）。**必须排除当前选中那颗**：
   这一条的特异性是 (0,5,0)，高过 .editor-tabs__item--active:hover 的 (0,2,0)，
   不排除的话拖动期间当前页签会连选中底色一起被抹成透明。
   （2026-10-10 从同形态的 `:hover::after { scaleX(0) }` 版本改来 —— 那时它压的是悬停细线，
   而选中线画在另一个伪元素上，所以不排除也不会露馅；改成底色之后必须补这个 :not。） */
:where(html.is-hoverable) .editor-tabs.is-dragging .editor-tabs__item:not(.editor-tabs__item--active):hover {
  background: transparent;
}

/* 让位滑动（2026-10-20 十一改）：拖拽期间其余页签 / 芯片滑向自己在新虚拟序列里的槽位，
   过渡只挂 transform —— 时长 200ms、缓动 --ease-motion（与 useTabDrag 文件头的
   描述互为镜像，改一边记得改另一边）。被拖那一张用 :not 排除
   （它 transition: none，跟手优先），芯片没有拖拽态、不用排。 */
.editor-tabs.is-dragging .editor-tabs__item:not(.editor-tabs__item--dragging),
.editor-tabs.is-dragging .editor-tabs__chip {
  transition: transform 200ms var(--ease-motion);
}

/* 被拖的芯片（十八改）：整组跟手的锚，逐帧直写 transform，与页签的 --dragging 同一套
   关过渡 + 抬层 —— 不关的话 200ms 让位过渡会拖着它晚半拍，块内组员（挂着 --dragging）
   却即时跟手，整组肉眼可见地拉开。
   十九改：与页签那条一样，只有 transform 归零延迟，scale / 投影留过渡。 */
.editor-tabs.is-dragging .editor-tabs__chip--dragging {
  transition:
    transform 0s linear,
    scale 140ms var(--ease-motion),
    box-shadow 140ms var(--ease-motion);
  z-index: 100;
}

/* 松手之后、归位补间还在跑的这 150ms 里，被拖的**组**继续保持抬层（2026-11-16 用户口径：
   「如果被拖动的是标签页组，松手之后，移位动画的过程中，总是显示在上方的」）。
   `--dragging` 与 `.is-dragging` 在松手那一拍就摘了，而补间里芯片正横穿其它页签；页签是
   `isolation: isolate` 的独立层叠上下文，没有这一层就纯按源码顺序叠 —— 落在右边的页签会把
   芯片盖住，落在左边的则反过来，正是用户看到的一左一右两种样子。
   层级沿用拖拽期的 100（仍低于包络线的 101，线照旧从它上面过）；组员一起抬，整块才不会
   在归位途中被沿途页签切开。状态本身由 useTabDrag 的 settlingGid 管（SETTLE_MS 后自动清）。 */
.editor-tabs__chip--settling,
.editor-tabs__item--settling {
  z-index: 100;
}

/* -------------------------------------------------------- 分组芯片
   （2026-10-19 加，模仿 Chrome；2026-10-20 按用户截图改形）组前那枚独立小胶囊：高 20px
   （约条高的六成，与截图里那枚「123」胶囊在页签条里的占比一致）、**圆角 6px 的矩形**
   （同日从「两端全圆」改到 6px），文字在胶囊里水平 + 垂直都居中（inline-flex 双向 center +
   名字 span 的 text-align），不是页签 —— 不参与拖拽与激活。**左键 = 展开 / 折叠，右键 =
   分组卡片**（同日按用户口径改）。没名字时 min-width 撑成 20×20 的圆角方块（同日从正圆改）；
   九改起有无名字都吃组色底（用户口径「线和胶囊的颜色没有遵循选中的颜色」），深字
   --tab-group-text 不变。 */
.editor-tabs__chip {
  flex: 0 0 auto;
  align-self: center;
  box-sizing: border-box;
  height: 20px;
  min-width: 20px;
  /* 左右各 6px **对称**：芯片要居中于左右两格之间的空隙（2026-10-20 用户口径
     「与左边标签和右边标签的间距不同」—— 原先是左 8 / 右 4，看着整体偏左）。 */
  margin: 0 6px;
  padding: 0;
  border: none;
  /* 圆角方块 6px（2026-10-20 用户口径：未命名的芯片也改成「带圆角的矩形」）：
     6px 是项目里出现最多的小圆角（base.css 与各组件按钮 / 弹层同值），与命名胶囊同一套
     语言。原先这里是**无名字专用的全圆 999px**，改完之后条带上不再有正圆的芯片，
     所以 999px 从这组规则里彻底消失，别再往 --chip--named 上挂一份覆盖。 */
  border-radius: 6px;
  /* 九改（2026-10-20 用户口径「线和胶囊的颜色没有遵循选中的颜色」）：底色改回组色
     --group-c —— 五改时按参考图给命名胶囊配的中性浅底 --group-chip-bg 作废。 */
  background: color-mix(in oklab, var(--group-c) 22%, var(--bg-editor-pane));
  color: color-mix(in oklab, var(--group-c) 76%, var(--text));
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 34%, transparent);
  font-family: var(--ui-font);
  font-weight: 500;
  font-size: 12px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不能写 overflow: hidden —— 底下那条「把下划线接到胶囊左缘」的 ::before 画在盒子外面，
     会被裁掉。文字截断由 .editor-tabs__chip-name 自己管（它带着 overflow + ellipsis）。 */
  position: relative;
  cursor: pointer;
  transition:
    filter 120ms var(--ease-fade),
    scale 140ms var(--ease-motion);
  /* 触屏（十九改）：芯片也是拖把柄，三件套与页签同源 —— 横向滑动留给条带去滚，
     长按不许选字 / 弹 callout（系统菜单由 useTabDrag 从按下那一刻拦掉）。 */
  touch-action: pan-x;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

:root[data-scheme='light'] .editor-tabs__chip {
  background: color-mix(in oklab, var(--group-c) 24%, var(--bg-panel-head));
  color: color-mix(in oklab, var(--group-c) 52%, var(--text));
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 42%, transparent);
}

/* 线不再由胶囊补（2026-10-20 十改）：五改时那道「跨过 6px 缝、把下划线接到胶囊左缘」
   的 ::before 已删 —— 包络线改由条带上的 SVG 图层统一画（x0 就取胶囊左缘），
   胶囊左缘到组尾右缘整条线一次画完，不再有成员 / 胶囊各画一段的接缝。
   折叠时 SVG 的 measure 直接跳过折叠组，「展开之后才有下划线」照旧成立。 */

:where(html.is-hoverable) .editor-tabs__chip:hover {
  filter: brightness(1.12);
}

/* 不可悬停设备：20×20 的芯片对指腹太小，用透明 ::after 把热区扩到 32×32 */
:where(html:not(.is-hoverable)) .editor-tabs__chip {
  position: relative;
}
:where(html:not(.is-hoverable)) .editor-tabs__chip::after {
  content: '';
  position: absolute;
  inset: -6px;
}

/* 未命名的组没有文字，颜色就是它唯一的身份 —— 保留组色小方块（20×20 / r 6px；2026-10-20
   起由基础规则给角，原先这里还是一颗正圆）。
   有名字的胶囊九改起同样吃组色底（基础规则已改 --group-c，这里的覆盖只剩深字，
   过渡期中性底的说明已删）。 */
.editor-tabs__chip:not(.editor-tabs__chip--named) {
  background: color-mix(in oklab, var(--group-c) 44%, var(--bg-editor-pane));
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 55%, transparent);
}

:root[data-scheme='light'] .editor-tabs__chip:not(.editor-tabs__chip--named) {
  background: color-mix(in oklab, var(--group-c) 46%, var(--bg-panel-head));
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 58%, transparent);
}

:root[data-theme='contrast'] .editor-tabs__chip,
:root[data-theme='contrast'] .editor-tabs__chip:not(.editor-tabs__chip--named) {
  background: var(--group-c);
  color: var(--tab-group-text);
  box-shadow: none;
}

.editor-tabs__chip--named {
  padding: 0 9px;
  max-width: 140px;
  /* 圆角由基础规则统一给（2026-10-20 晚些时候无名芯片也改成圆角方块，这里那份
     `border-radius: 6px` 的覆盖随之删掉）—— 两态同角，折叠 / 展开不会换形状。 */
}

/* 折叠芯片右侧的竖线（2026-11-30 晚）：折叠后组只剩一枚实心色块，右邻页签只画自己的
   右缘线，色块右边就空了。在芯片右缘外 4px（6px 空隙内）补一条 1px 竖线；芯片是可见
   单元末位时不画（右端没有页签可分隔）。
   ⚠️ 与页签那条**同高同轴**（2026-12-01 二次收口，用户口径「芯片竖线一起同步」）：
   两条线必须落在**同一段绝对纵向区间**，否则同一条顶栏里一半长一半短、轴线还差 1px。
   实测（1400×980、条带顶 8）：页签盒 13–43，页签线 **21–32**（= 盒内 8–19）；
   芯片盒 15.5–35.5（`align-self: center`，35px 条带里塞 20px 芯片 → 必然落在半像素上），
   旧版 `top: 50% + translateY(-50%)` 给的是 **18.5–32.5** —— 两端全在半像素、还长 3px。
   现在 `top: calc(50% - 4.5px)`（芯片中线 25.5 往下 1px → 轴 26.5）+ `height: 11px`，
   落 **21–32**，与页签线逐像素对齐（芯片盒顶是 .5，减 4.5 得整数 5.5 → 绝对端仍是整数）。
   ⚠️ 这里**不能**写 `top: 5.5px`（虽然算出来一样）：芯片的 20px 在 35px 条带里居中，
   盒顶那个 .5 是条带高度与芯片高度**奇偶不同**的副产物，写死 5.5 就把这条线的正确性
   挂在「条带 35 / 芯片 20」上；用 `50% − 4.5px` 跟的是芯片自己的中线，芯片高度变了
   也只差半档。⚠️ 若条带或芯片高度改了奇偶，两端会一起偏半像素，届时按「轴 = 芯片中线
   +1、高 11」重算，并跑一遍 DSF 1 逐像素确认没有过渡行。
   伪元素画在盒子外，芯片本身没有 overflow: hidden（见上方注释），不会被裁掉。
   **右邻是激活签时也不画**（2026-12-01 用户实拍：蓝块右侧、激活签左弧肩旁多出一根
   淡灰线）—— 与「普通页签紧邻激活签时隐没」同一条口径。折叠组的隐藏组员还占着 DOM，
   CSS `:has(+ .active)` 够不到真正的可见右邻，所以由脚本侧的 chipsBeforeActive
   跳过 hidden 项后挂 `--before-active`。 */
.editor-tabs__chip--collapsed:not(.editor-tabs__chip--tail)::after {
  content: '';
  position: absolute;
  right: -4px;
  /* 轴 = 芯片中线（条带中心）+1、高 11 → 与页签线同为 21–32（见上面那条注释）。
     ⚠️ 不要再加 translateY(-50%)：芯片盒顶本身在 .5 上，位移会把两端推回半像素。 */
  top: calc(50% - 4.5px);
  width: 1px;
  height: 11px;
  background: var(--tab-divider);
  pointer-events: none;
  transition: opacity 120ms var(--ease-fade);
}

.editor-tabs__chip--collapsed.editor-tabs__chip--before-active::after {
  opacity: 0;
}

.editor-tabs__chip-name {
  max-width: 122px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  /* 胶囊里的文字水平居中（flex 的 justify-content 管整颗芯片，这条管截断后的文字块） */
  text-align: center;
}

.editor-tabs__icon {
  color: var(--icon-code, currentColor);
}

/* 语言标志沿用 VS Code（Seti）配色，与文件树行、设置里的「本地运行环境」同一套变量。
   头文件与通用文件不着色（跟文件树一致：它们不参与「这是哪种语言」的表达），
   于是落在上面那条 --icon-code 上。 */
.editor-tabs__icon.is-cpp {
  color: var(--icon-cpp);
}

.editor-tabs__icon.is-python {
  color: var(--icon-python);
}

.editor-tabs__icon.is-markdown {
  color: var(--icon-markdown);
}

.editor-tabs__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-dim);
}

/* 「磁盘已变更」：与未保存圆点同一个槽（stale 必然也是 dirty，所以它优先显示），
   靠琥珀色与灰色圆点区分。悬停 title 说明缘由，保存一次即消失。 */
.editor-tabs__stale {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--warn);
}

.editor-tabs__label {
  /* 160 → 128（2026-10-20 用户口径「缩小这个高亮的区域」，宽度一并收）：页签宽度是
     内容撑起来的，标签上限就是那张页签（连同它的选中高亮框）最宽能到哪儿 —— 收上限
     才收得住宽页签，单收内边距只省得下 3px。长名字更早出省略号。 */
  max-width: 128px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 已通过的勾（2026-11-08）：与文件树、抽题结果区同一份判据。
   只出现在通过的题上，所以页签宽度只会为它多 14px，且它排在 × 左边、
   不参与标签的省略号（label 有自己的 max-width）。 */
.editor-tabs__solved {
  flex: 0 0 auto;
  margin-left: 4px;
  color: var(--ok);
}

/* 预览页签：斜体是唯一的视觉信号（VS Code 同款）。只动标签文字，
   不动图标/宽度 —— 页签栏那套宽度实测（HANDOFF 第 3 节）里的「strip 宽」是容器宽，
   与单张页签差几像素无关，照旧成立。 */
.editor-tabs__item--preview .editor-tabs__label {
  font-style: italic;
  /* 斜体末字的墨迹会往右悬垂一点点，而标签盒正好等于文字宽度、外面还盖着 overflow: hidden，
     不补出这点余量就会被裁掉一丝（真机反馈「斜体时被右边的 × 遮挡了一点」）。
     1–2px 不会被 pxtorem 转换（minPixelValue: 3），这里要的就是不随 UI 缩放的物理细余量。 */
  padding-right: 2px;
}

.editor-tabs__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 触屏那圈 32px 的透明热区挂在它的伪元素上（见下面 @media (pointer: coarse)），
     所以这里得是定位祖先 */
  position: relative;
  /* 16px：原来是 18px（真机反馈「关闭按钮比较大」），一度收到 15px。15px 的盒子
     **几何上是居中的**（12px 图标 + 左右各 1.5px，getBoundingClientRect 四边都精确
     1.5），但 1.5 落在半个设备像素上：光栅化时左侧 4.5 个设备像素、右侧 3.5 个
     （DSF3 下实测），放大看 × 就像偏左了 0.5px —— 2026-11-12 用户放大截图指出的
     就是这半像素。改成 16px 后边距是整数 2px，同一套偏移在两侧取整结果完全一致，
     亚像素位置再怎么抖也不再偏心（实测 dCx / dCy 归零）。
     图标尺寸不动（全应用的 AppIcon 尺寸都是不随 UI 缩放的裸 px，只改这一处会跟
     旁边的代码图标对不齐）。 */
  width: 16px;
  height: 16px;
  border-radius: 3px;
  opacity: 0;
  /* × 的亮度单独定档（2026-11-30 三档前景）：默认 50% 白，指针压到 × 上再提到 80%
     （见下面 :hover 那条）。不再靠 opacity 调暗 —— 从页签继承的 color 各态不同，
     同一支 opacity 在选中签 / 悬停签上会得到两种亮度。 */
  color: var(--tab-close);
  /* 藏着的时候也必须不许点：opacity: 0 的元素照样参与命中测试，而 × 正好长在页签
     最右端（15px 框 + 7px 右内边距），触屏上指腹一压就落在这里 —— 页签看着没变、
     却直接关掉了。露出来时才把指针收回来（见下面两条）。 */
  pointer-events: none;
}

/* 「悬停即露出」只给**此刻真能悬停**的指针（判据在 services/hoverCapability.js：
   手指按下就关、鼠标 / 触控笔一动就开）。触屏的 :hover 是在 touchstart 那一刻就套上的：
   手指刚碰到页签、× 就现身并抢走这次点击，于是「点页签切换」变成「点 × 关页签」。
   触屏改走下面那条 —— 先点亮页签（选中态）再露出 ×，即「第一次只打开标签并显示关闭按钮，
   再点关闭才关闭」。
   ⚠️ 别退回 `@media (hover: hover)`：有些安卓浏览器同时报 hover: hover，那条挡不住
   （见文件末尾「触屏上的 ×」那段的第 ① 条），而这里一旦漏了，症状是**误关页签**。
   （2026-11-30：露出后不再压 opacity —— 50% 白的档位由 --tab-close 自己的 alpha 给，
   选中签与悬停签因此逐像素同档；鼠标的 :hover 粘滞仍由 html.is-hoverable 挡。） */
:where(html.is-hoverable) .editor-tabs__item:hover .editor-tabs__close {
  opacity: 1;
  pointer-events: auto;
}

.editor-tabs__item--active .editor-tabs__close {
  opacity: 1;
  pointer-events: auto;
}

/* × 自己悬停：图标提亮到 --tab-close-hover（80% 白）+ 一块圆角底。
   ⚠️ 第一条 `...:hover .editor-tabs__close:hover` 不是冗余（2026-11-12 修）：裸的
   `:where(html.is-hoverable) .editor-tabs__close:hover` 是 (0,2,0)，会被上面「页签悬停
   露出 ×」那条 (0,3,0) 压住 —— 历史上一度连提亮都不生效。现在两条 opacity 已同为 1，
   但提亮档 / 底色仍靠这个 (0,4,0) 的复合选择器压过页签级任何同属性声明；裸的那条留着
   兜底（例如 × 不在页签里）。
   触屏「非激活页签一律不露 ×」那条是 (0,3,0)，仍靠 html.is-hoverable 闸门挡着，不靠权重。 */
:where(html.is-hoverable) .editor-tabs__item:hover .editor-tabs__close:hover,
:where(html.is-hoverable) .editor-tabs__close:hover {
  opacity: 1;
  color: var(--tab-close-hover);
  background: var(--bg-control-hover);
}

/* 浅色方案专用（2026-11-12 加）：上面那条 × 的悬停底色取 --bg-control-hover，浅色下是
   #e0e0e0，而此刻它正压在页签的悬停高光（#e3e3e3）上 —— 只差 3 阶，眼睛读成
   「高亮把 × 的高亮盖掉了」，其实是**同色看不见**（实测按钮内 #e1e1e1、旁边高光 #e7e7e7）。
   深色主题不存在这一步：#3d3d3e 压在 #2d2d30 上差 12 阶，边界清楚，所以不受影响。
   只给 light scheme 补一档：掺 7% 黑 → #d0d0d0，与高光面差约 19 阶（≈ 深色那 12 阶的量级）。
   （× 悬停时 opacity 已是 1，不再有 0.75 的稀释，所以这个 7% 是净效果，别按老注释里的 10% 算。）
   掺黑而不是写死灰度：paper / leaf / mist 同走 light scheme，各有暖 / 绿 / 蓝底，掺黑保色相。
   只作用于**非激活**页签（悬停高光只出现在它们身上）；选中页签的 × 压在纯白底上，原色就够清楚。 */
:root[data-scheme='light']:where(html.is-hoverable) .editor-tabs__item:not(.editor-tabs__item--active):hover .editor-tabs__close:hover {
  background: color-mix(in srgb, var(--bg-control-hover) 93%, black);
}

/* ------------------------------------------------------------ 触屏上的 ×（十九改）
   两条口径，都只在粗指针设备上生效：
   ① **非激活页签一律不露 ×**。上面那两条规则其实已经做到了（默认 opacity 0 +
      pointer-events: none，:hover 那条被 html.is-hoverable 挡在手指之外），但有些安卓
      浏览器会同时报 `hover: hover` —— 手指一按下就补 :hover，× 抢在激活之前冒出来，
      于是「点页签切换」变成「点 × 关文件」。这里用一条特异性更高的
      `:not(--active)`（0,4,0）把它钉死，与浏览器怎么报 hover 无关。
   ② **激活页签的 × 热区扩到 32×32**。墨迹仍是 15px 的框，多出来的是一块透明命中区：
      伪元素挂在 × 自己身上，点它等于点 ×。右缘与页签右缘齐平（-7px = 页签的右内边距），
      所以一条边都不越到邻签上去；多出来的宽度全落在本页签内部。
      只在粗指针设备上给 —— 鼠标的 15px 框够用，32px 会把「点页签右半边」变成「关页签」。 */
@media (pointer: coarse), (any-pointer: coarse) {
  .editor-tabs__item:not(.editor-tabs__item--active) .editor-tabs__close {
    opacity: 0;
    pointer-events: none;
  }

  /* 不可悬停设备（触屏 / 混合设备）上把激活页签 × 的热区扩到 26×28 */
  :where(html:not(.is-hoverable)) .editor-tabs__item--active .editor-tabs__close::after {
    content: '';
    position: absolute;
    right: -6px;
    top: 50%;
    width: 26px;
    height: 28px;
    transform: translateY(-50%);
  }
}

/* --------------------------------------------- 选中页签与编辑区连成一片（不再需要额外处理）
   2026-10-19：页签栏底下那根 1px 的 --border-soft 已整条删掉（Chrome 的页签条没有分隔线），
   原先「把线从容器挪到条带自身、让不透明的选中页签盖住它」那套（含 .editor-pane:not(.is-md)
   上的两条规则）随之作废。现在选中页签的底色与编辑区内芯同值，底下又没有线，天然接得上。

   **md 模式也不再是例外**（同日稍晚）：`.editor-pane__bar` 的底色已改成 --bg-editor-pane，
   与选中页签同色，那两只「脚」在 md 页签上同样接得住，原先那条
   `.editor-pane.is-md .editor-tabs__item--active::before/::after { display: none }` 已删除。 */

/* ------------------------------------------------------------ 页签进出场
   2026-12-01 起三组动画全部改由脚本的 WAAPI 驱动（文档流内宽度坍缩 / 撑开）：
   `.tab-enter-active` / `.tab-leave-active` / `.tab-enter-from` / `.tab-leave-to`
   与 `.tab-move`（FLIP）已全部删除。Vue 仍会挂这些类名，但没有对应规则即无副作用；
   脚本的 isLeaving() 依旧靠 `tab-leave-active` 识别退场节点。
   这里只留状态样式 —— 都不能写成 overflow: hidden（会裁掉激活签的反圆角脚）。 */
.tab-instant-enter-active,
.tab-instant-leave-active {
  transition: none;
}

.tab-instant-leave-active {
  opacity: 0;
  /* 预览顶替是「这一格换了个人」：旧节点当帧让开，别继续参与命中测试 */
  display: none;
}

/* 关闭中的页签：立刻退出命中与悬停，宽度由 onTabLeave 的 WAAPI 收到 0 */
.editor-tabs__item.is-leaving {
  pointer-events: none;
}

/* 内容在前 75ms 快速淡出：宽度坍缩到 0 之前文字已经退场，不会重排抖动或与邻签穿模 */
.editor-tabs__item.is-leaving .editor-tabs__content {
  opacity: 0;
  transition: opacity 75ms var(--ease-fade);
}

/* 8px 反圆角脚提前 60ms 淡出：宽度 < 16px 时左右两只脚会互相顶穿。
   .is-collapsing 给分组折叠用，语义相同。 */
.editor-tabs__item.is-leaving.editor-tabs__item--active::before,
.editor-tabs__item.is-leaving.editor-tabs__item--active::after,
.editor-tabs__item.is-collapsing::before,
.editor-tabs__item.is-collapsing::after {
  opacity: 0;
  transition: opacity 60ms var(--ease-fade);
}

/* 关闭中的非激活页签的右缘分隔竖线不再单独 display:none（2026-12-01）：并入上面
   竖线的隐没列表（`.is-leaving::after` 走 opacity 120ms 淡出），免得它比天幕更早
   「啪」地消失、与坍缩动画错拍。激活签的 ::after 是右脚，交给上一条淡出。 */

/* ========================================================================
   未选中页签的 logo 降档（2026-11-29，用户口径）
   ------------------------------------------------------------------------
   文字有 --text-dim 那一档在压着，但语言图标是满彩的：`main.py` 那只 Python 蓝
   在一排页签里几乎和激活签平分注意力，当前文件的辨识度反而被它拖住。
   压暗用 opacity + saturate 而不是换色：图标色走 --icon-python / --icon-cpp 那套
   Seti 变量，在页签、文件树、设置三处共用，不能为了页签单独改值。
   ⚠️ 悬停必须恢复成 1 —— 降档之后要带 :where(html.is-hoverable) 的恢复分支
   （lint-css 的 hover-without-gate 是硬约束），和文字降档是同一把闸门。
   ======================================================================== */

/* 页签里的语言 logo 统一成一支蓝（--icon-tab，base.css 按深浅各定一支）：
   12px 的小图装不下三种官方蓝 —— C++ #659ad2 / Python #4b8bbe / Markdown #519aba
   挤在一排页签里读不出「三种语言」，只剩三种相近又不相等的蓝互相打架。
   语言的身份交给文件名与文件树（那两处仍按语言各自着色），页签内一律走这一支。
   写在一起覆盖：is-* 那三条 (0,2,0) 要靠这里的源序取胜，通用图标那条 (0,1,0)
   则要压过上面的 `color: var(--icon-code, currentColor)`。 */
.editor-tabs__icon,
.editor-tabs__icon.is-cpp,
.editor-tabs__icon.is-python,
.editor-tabs__icon.is-markdown {
  color: var(--icon-tab);
}

.editor-tabs__icon {
  transition:
    opacity 150ms var(--ease-fade),
    filter 150ms var(--ease-fade);
}

.editor-tabs__item:not(.editor-tabs__item--active) .editor-tabs__icon {
  opacity: 0.45;
  /* 顺带收一点饱和度：亮槽底上「暗而不闷」才像退后的一层，
     只压 opacity 会剩下一块发闷的高饱和色（Python 蓝尤其明显）。 */
  filter: saturate(0.7);
}

/* 悬停恢复（2026-11-30 收口）：饱和度照旧恢复（发闷的降饱和是静止态专属），
   亮度只回到 0.75 —— 旧版回到 1（满彩）会把悬停签的图标抬到与激活签平级，
   悬停不能抢激活签的主次（同日文字档 --tab-text-hover 的同一口径）。 */
:where(html.is-hoverable) .editor-tabs__item:hover:not(.editor-tabs__item--active) .editor-tabs__icon {
  opacity: 0.75;
  filter: none;
}
</style>
