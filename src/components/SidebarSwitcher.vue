<script setup>
/**
 * SidebarSwitcher —— 侧栏页头里的两组入口：面板胶囊开关 + 设置。
 *
 * 渲染在 Sidebar 的页头里、全站只有一份（2026-10-11 上提；此前两个面板各渲染一份、
 * 靠 v-show 藏一个）。状态与持久化都在外层 Sidebar，经 provide 下发，
 * 本组件只负责渲染与派发。
 *
 * 面板那枚胶囊的形态（交互模型 2026-09-28 定稿、别再走回头路；指示块 2026-10-11 重做）：
 * - **整枚胶囊是一颗 toggle 按钮**：点轨道上任意位置（含 2px 内边距、圆角、以及当前
 *   所在的那一段本身）都翻到另一个面板。所以它是 `<button>`，两段是纯视觉的 `<span>`。
 * - 两段的作用是**把「有两个面板可选」和「我正停在哪一个」同时画出来**：并排住在一个
 *   圆角轨道里，当前段底下压着实心蓝的指示块。只画「将要去的那一个」看不出可切换
 *   （第一轮被否），两段各自接点击又会在胶囊内留 2px 死区、点边缘没反应（第二轮被否）。
 * - 文案写**将要去的那一个**（`title` / `aria-label` 都是「切换到评测样例」这种祈使句）：
 *   整枚是一个动作按钮，得让人预判点下去会去哪。
 * - **外置态**（2026-11-20）：评测岛拖到编辑区后，胶囊不收起、仍画两段，
 *   评测那段标 `.is-detached`（颜色降档 + 降透明度）。整枚点下去只有一个动作
 *   「把评测收回来」—— 文案换成 Sidebar 下发的 `pillTitle`，不再说「切换到评测」。
 *   这也是页头左侧的视觉锚点：收起胶囊会让宽度骤降、只剩两颗工具钮孤零零。
 * - 段位是「图标 + 短标签」；收不收标签有两个口径（见 `iconOnly`）：
 *   宽屏听 Sidebar 的 `compact`（带标签时页头放不下才收，见那边的 headFitWithLabels），
 *   窄屏听实测的 85% —— 底栏那一排独占整个抽屉宽，整排塞进 85% 就带标签
 *   （2026-11-14 用户要求：窄屏下尽量留大按钮，别一窄就退成小图标）。
 * - 单实例之后滑动是**真的**：指示块是 pill 里一个绝对定位元素，active 变化只改它的
 *   transform，transition 自己补间。不再需要旧版那套「两份胶囊互换 + keyframes 假装
 *   滑动 + data-switched 防首屏误播 + nth-child 猜方向」的 Hack。
 *
 * 设置那颗在胶囊之外、自带点击：它弹出 Quick Settings 下拉菜单（SettingsMenu），
 * 常见项在菜单里当场改完，末尾两项才打开编辑区里的设置页签。
 * 菜单悬着时不改变齿轮的 is-active（那只跟着设置页签走）。
 *
 * 「组件」那颗（2026-10-20 改名，原 Codeforces 那颗）排在设置齿轮**左边**，视觉语言与齿轮
 * 完全一致（同一颗圆形图标钮、开着任一组件时填亮）。点它弹出组件菜单（ComponentsMenu），
 * 里面按类分组：Codeforces（随机抽题 / 比赛）与工具（倒计时）。
 * 2026-10-20 之前它只在 Codeforces 模块就绪时渲染（「没下载就不该多一颗按不动的按钮」）；
 * 现在菜单里多了与模块无关的「工具」类，按钮因此改为常驻 —— 卸载 Codeforces 之后，
 * 倒计时的入口不能跟着消失。顺序仍刻意是「组件 → 设置」：齿轮是常驻的那个，排在右端。
 */
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ComponentsMenu from './ComponentsMenu.vue'
import SettingsMenu from './SettingsMenu.vue'
import { t } from '../i18n/index.js'
import { onViewportChange } from '../composables/useMobileKeyboard.js'
import { useGearSpin } from '../composables/useGearSpin.js'
import { isNarrowLayout, panelPosition } from '../services/shellSettings.js'
import { beginTestsPaneDrag, consumeTestsPaneDragClick } from '../services/testsPaneDrag.js'

const {
  panels,
  pillTitle,
  testsDocked,
  togglePanel,
  settings,
  toggleSettings,
  components,
  collapse,
  compact,
} = inject('sidebarTabs')

// 齿轮点一下转 120°（2026-11-12 用户要求，时长与曲线见 useGearSpin 头注释）。
// 绑在图标上而不是按钮上：按钮还有「填亮＝设置页签开着」的蓝底，别跟着转。
const { spin: spinGear, style: gearSpinStyle } = useGearSpin()

// 指示块的位置信号：当前面板的 id 直接写在 pill 的 data-active 上，
// CSS 按它给指示块写 translateX（见样式表）。无头回归另读段上的 data-current。
const activePanelId = computed(() => panels.value.find((panel) => panel.active)?.id ?? '')

/**
 * 「评测」那一半是拖出口（2026-11-19 用户口径：不再有「在编辑区打开」按钮，
 * 直接拖这颗进编辑区就变成岛）。点按仍然是切换面板，拖动后的 click 由服务吞掉。
 *
 * 外置态（评测岛已经在编辑区）没有「从侧栏拖出去」这回事：不开始拖，
 * 否则会走一遍「openTestsPane 发现已经开着 → 把侧栏翻回资源管理器」的空动作。
 */
function onPillPointerDown(event) {
  const seg = event.target?.closest?.('.sidebar-switcher__seg')
  if (seg?.dataset?.panel === 'tests' && !testsDocked.value) {
    beginTestsPaneDrag(event, 'sidebar')
  }
}

function onPillClick() {
  if (consumeTestsPaneDragClick()) return
  togglePanel()
}

// ------------------------------------------------------------ 设置下拉菜单
// 点齿轮不再直接开设置页，而是在齿轮位置弹一个 Quick Settings 菜单（SettingsMenu）：
// 主题 / 缩放 / 字号这类常用项在菜单里当场改完（内联开关 / 步进器 / 二级子菜单），
// 末尾两项才打开编辑区里那个设置页签。
// 菜单悬着时不改变齿轮的 is-active（那只跟着设置页签走）。

// ------------------------------------------------------------ 两颗菜单按钮的公共机制
// 齿轮（SettingsMenu）与组件那颗（ComponentsMenu）各有一份 anchor，但「点按钮收菜单
 // 会被捕获阶段的 pointerdown 抢先」是同一个坑：那一层先收掉菜单、按钮的 click 又进来，
 // 只看 anchor 有没有值就会永远关不掉。所以在更早的一拍记下「这发 pointerdown 是不是
 // 点在某一颗按钮上」，各自的 toggle 拦掉这一次重开。
const menuAnchor = ref(null)
const menuButton = ref(null)
const compMenuAnchor = ref(null)
const compMenuButton = ref(null)

let suppressOpen = false
let suppressCompOpen = false

function onGlobalPointerDown(event) {
  suppressOpen = Boolean(menuAnchor.value && menuButton.value?.contains(event.target))
  suppressCompOpen = Boolean(compMenuAnchor.value && compMenuButton.value?.contains(event.target))
}

function toggleMenu() {
  if (suppressOpen) {
    suppressOpen = false
    return
  }
  // 转一格：开、关都转。拦掉的那一发不算（什么都没变，见 useGearSpin 头注释）
  spinGear()
  // 窄屏（2026-12-10）：齿轮直达编辑区里的设置页签，不再弹 Quick Settings 浮层。
  // 抽屉盖着编辑区，所以「开设置」这一步同时要把抽屉收起来 —— 否则用户点完还是只看见抽屉。
  // 再点一次＝收掉设置页签、回到刚才那个文件（与旧行为一致），此时不动抽屉。
  if (isNarrowLayout()) {
    // ⚠️ 脚本里这几个是 computed（provide 下发的原样是 ref），必须 .value 取；
    // 而「开关」是 Sidebar 单独下发的一个函数（toggleSettings），不在 settings 对象里
    const opening = !settings.value.active
    toggleSettings()
    if (opening) collapse.value.toggle()
    return
  }
  if (menuAnchor.value) {
    closeMenu()
    return
  }
  // 菜单挂在齿轮下方、右缘与齿轮对齐（SettingsMenu 内部还会做视口收敛，贴边会自己缩回来）
  const rect = menuButton.value?.getBoundingClientRect()
  if (rect) menuAnchor.value = rect
}

function closeMenu() {
  menuAnchor.value = null
}

function toggleCompMenu() {
  if (suppressCompOpen) {
    suppressCompOpen = false
    return
  }
  if (compMenuAnchor.value) {
    closeCompMenu()
    return
  }
  // 菜单挂在按钮下方、右缘与按钮对齐（ComponentsMenu 内部做视口收敛）
  const rect = compMenuButton.value?.getBoundingClientRect()
  if (rect) compMenuAnchor.value = rect
}

function closeCompMenu() {
  compMenuAnchor.value = null
}

// 组件那颗的图标：菜单弹出时换成「掀盖的箱子」（Lucide `package-open`），收起时是
// 封好的箱子（`package`，见 Sidebar 的 componentsEntry）。判据就是 compMenuAnchor ——
// 与 aria-expanded 同源，不会出现「图标开着、菜单已关」。
// 注意 `components` 是从 inject 拿到的 computed ref，在 script 里要写 `.value`
// （模板里才自动解包）。
const compIcon = computed(() => (compMenuAnchor.value ? 'grid-open' : components.value.icon))

onMounted(() => {
  window.addEventListener('pointerdown', onGlobalPointerDown, true)
  measureRow()
  // 侧栏宽度变了（抽屉改宽、旋屏、折叠 / 展开）要重判一次；再盯一眼整排自身，
  // 覆盖「侧栏宽度没变、但按钮随全局缩放变宽了」那一档（见 measureRow 的注释）
  rowObserver = new ResizeObserver(measureRow)
  const host = navEl.value?.parentElement
  if (host) rowObserver.observe(host)
  if (navEl.value) rowObserver.observe(navEl.value)
  // 宽窄屏是 <html> 上的类，切形态时宽度不一定变（如插上鼠标），另听一次 resize 兜住
  window.addEventListener('resize', measureRow)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
  window.removeEventListener('resize', measureRow)
  rowObserver?.disconnect()
  rowObserver = null
})

/**
 * 换边后齿轮 / 组件钮整颗挪到另一侧，菜单却还钉在打开时量下的那个 rect 上。
 * 这里把新位置写回锚点，`usePopoverLayer` 会跟着重新匣一次（菜单不关、跟着按钮走）。
 *
 * 必须是 post：量位置要等 `order` 换完、新一帧的布局落地之后。
 */
/**
 * 把两颗按钮的新位置写回锚点（菜单跟着按钮走，见下面两处调用点）。
 *
 * 两条纪律：
 * - **量不到尺寸就不写**：按钮此刻若正被收起来（`display: none`，`getBoundingClientRect()`
 *   全 0），写回去等于把菜单锚到视口左上角 —— 收键盘时窄屏贴底那一簇先是 `is-typing`
 *   收掉、再恢复，通知恰好落在「已收起」那一帧上（2026-11-09 与「点导入后菜单被收掉」
 *   一并暴露）。保留旧锚点，等下一帧恢复后重量。
 * - 因此由 `onViewportChange` 那一路**延后一帧**调用：那条通知是同步发出来的，而键盘态
 *   落到类名、再落到布局要等 Vue 渲染完。
 */
function reanchorMenus() {
  const write = (anchor, button) => {
    if (!anchor.value) return
    const rect = button.value?.getBoundingClientRect()
    if (!rect || (!rect.width && !rect.height)) return
    anchor.value = rect
  }
  write(menuAnchor, menuButton)
  write(compMenuAnchor, compMenuButton)
}

watch(panelPosition, reanchorMenus, { flush: 'post' })

/**
 * 同一个「跟着按钮走」，还差软键盘那一条：窄屏唤出 / 收起键盘时，`.app` 按 `--vvh` /
 * `--vv-top` 整块重排（见 useMobileKeyboard），齿轮跟着挪了几百像素，而菜单是 Teleport 到
 * body 的 fixed 浮层 —— 它只认打开那一刻量下的 rect。于是「收起键盘 → 齿轮回到顶上、菜单
 * 留在半屏」，用户看到的就是整屏错位（2026-11-07 报）。
 *
 * 与上面那条完全同源，只是触发源换成「实测的视口几何变了」：重新量一次按钮就好。
 */
onBeforeUnmount(
  onViewportChange(() => {
    // 延后一帧：此刻布局可能还没跟上键盘态（见 `reanchorMenus` 上面那两条纪律）
    requestAnimationFrame(reanchorMenus)
  }),
)

// ------------------------------------------------------------ 窄屏底栏要不要文字标签
/**
 * 宽屏用 Sidebar 下发的 `compact`（带标签那一排 + 页头里的上下文动作真放不下时才收，
 * 判据是实测而不是固定阈值）。**窄屏不再用它**：底栏那一排沉到侧栏底部、独占整个抽屉宽
 * （`min(86%, 420px)`），能放下的东西与页头无关，拿页头的判据决定它就偏保守 —— 实测 430 宽、
 * 全局缩放 110% 时抽屉有 370px，带标签那排只要 261px，本来完全放得下，却因为页头那条
 * 385 的阈值退成了纯图标（2026-11-14 用户报「窄屏下文件和评测收缩得太小」）。
 *
 * 用户口径（2026-11-14）：**整排按钮的宽度不超过侧栏宽的 85%，就带「文件 / 评测」标签**；
 * 超过则退回纯图标。85% 是「一排控件别贴边撑满」的余量，剩下的留给手指与视觉呼吸。
 * （这条线是按真机数据定的：Galaxy S22 + Firefox，CSS 视口 360×753、用户全局缩放 110%，
 * 抽屉 310px、带标签 261px → 84.2%。先前 80% 把它挡在外面（真机上就是纯图标），
 * 强制摘下 `is-compact` 看过一眼：261 宽的一排在 310 的抽屉里并不挤，齿轮与收起箭头都还在，
 * 于是按用户口径抬到 85%，让「360 + 110%」这一档也能带标签。
 * 更早按 70% 做过一轮：临界点落在视口 396px，390 这种常见宽度差 1% 落空。）
 *
 * 阈值换算：带标签整排 238px（100%）/ 261px（110%）。85% 对应的侧栏下限是 280 / 307，
 * 也就是视口约 326（100%）与 358（110%）起带标签 —— 常见手机宽度基本都进得来。
 *
 * 判据用**实测**而不是拿几个常量相加：那一排的宽度受译名、字号、全局缩放共同影响，
 * 写死的算式迟早对不上。量法是在 `is-compact` 下临时摘掉这个类量一次再放回去 ——
 * 同步完成，浏览器不会画出中间那一帧，所以量到的永远是「带标签」的那一份。
 * ⚠️ 因此标签必须**常驻 DOM**（样式里用 `display: none` 收起来，不能写成 v-if）：
 * v-if 一收，摘类也长不出标签，量到的是纯图标那一份，判据就永远成立不了。
 * ⚠️ 别把 85% 换成「页面里还剩多少空隙」那种算式：抽屉是浮层，它旁边压着编辑器，
 * 那部分宽度与底栏无关。
 */
const BOTTOM_LABEL_RATIO = 0.85
const navEl = ref(null)
/** 当前是不是窄屏形态（读 `<html>` 上那个类，判据仍只有 shellSettings 一份） */
const narrowRow = ref(false)
/** 窄屏下，带标签那一排塞进 85% 了吗 */
const rowRoomy = ref(false)
let rowObserver = null

/**
 * 「带标签」时整排按钮的真实总宽（px，已是缩放后的真实值）。
 *
 * 不能靠「临时摘掉 `.is-compact` 量一次 offsetWidth 再装回去」：
 * 段位现在带 CSS 宽度过渡，摘类那一拍读到的只是 t=0 的旧宽，而且会直接掐断
 * 正在播放的收展动画。改为「当前总宽 − 当前胶囊宽 + 展开态胶囊理论宽」——
 * 胶囊外的图标钮与间距不随 compact 变化，胶囊展开宽直接读 `--seg-w-full`，
 * 无论处于展开态、紧凑态还是动画中途，结果恒定且不打断过渡。
 */
function labeledRowWidth() {
  const nav = navEl.value
  if (!nav) return 0
  const navW = nav.getBoundingClientRect().width
  if (navW <= 0) return 0
  const pill = nav.querySelector('.sidebar-switcher__pill')
  if (!pill) return navW
  const segCount = pill.querySelectorAll('.sidebar-switcher__seg').length
  if (segCount === 0) return navW

  const rawSegFull = getComputedStyle(nav).getPropertyValue('--seg-w-full').trim()
  const segFullVal = Number.parseFloat(rawSegFull)
  if (!Number.isFinite(segFullVal) || segFullVal <= 0) return navW
  const rootPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const segFullPx = rawSegFull.endsWith('rem') ? segFullVal * rootPx : segFullVal

  const pillStyle = getComputedStyle(pill)
  const pillPad =
    (Number.parseFloat(pillStyle.paddingLeft) || 0) +
    (Number.parseFloat(pillStyle.paddingRight) || 0)
  const pillW = pill.getBoundingClientRect().width
  return navW - pillW + pillPad + segCount * segFullPx
}

defineExpose({ labeledWidth: labeledRowWidth })

/**
 * 重判一次「底栏带不带标签」。由三处触发：挂载、`ResizeObserver`（侧栏宽 / 整排自身宽）、
 * `resize`（宽窄屏形态切换）。
 *
 * 宽屏下 `rowRoomy` 恒为 false —— 那一档仍旧只听 `compact`（见 `iconOnly`）。
 * 侧栏收成 1px（窄屏折叠态）时量到的宽度是 0，判据自己落到「不放」，
 * 重新展开会由 ResizeObserver 再量一次，不需要额外状态。
 */
function measureRow() {
  const nav = navEl.value
  const shell = nav?.closest('.sidebar')
  if (!nav || !shell) return
  narrowRow.value = document.documentElement.classList.contains('is-narrow')
  if (!narrowRow.value) {
    rowRoomy.value = false
    return
  }
  const sidebarWidth = shell.getBoundingClientRect().width
  const labeled = labeledRowWidth()
  rowRoomy.value = sidebarWidth > 0 && labeled > 0 && labeled <= sidebarWidth * BOTTOM_LABEL_RATIO
}

/**
 * 到底收不收标签。窄屏看实测的那条 85%，宽屏照旧看页头的 `compact` ——
 * 两个口径不能合并：页头那一排旁边还有上下文动作，底栏这一排旁边什么都没有。
 */
const iconOnly = computed(() => (narrowRow.value ? !rowRoomy.value : compact.value))

/**
 * 整枚胶囊能不能按（窄屏 + 非代码文件时不能，见 Sidebar 的 testsBlocked）。
 *
 * 胶囊是**一颗 toggle**，它唯一的动作就是「翻到另一段」；另一段被禁用时这一发必然落空
 * （Sidebar.togglePanel 里 `next` 找不到就 return）。与其让用户点了一下什么都没发生，
 * 不如把它标成禁用 —— 文案此时也换成了原因（见 Sidebar 的 pillTitle）。
 * 宽屏 / 代码文件下 blocked 恒为空，这一档不会出现。
 */
const pillBlocked = computed(() => panels.value.some((panel) => panel.blocked))

// ------------------------------------------------------------ 页头图标尺寸
// 两颗独立钮（组件 / 设置）**同一个 size** 就好。
//
// 换库前这里有一段「墨迹补偿」：那套手绘字形里 gear 的外框是 22/24、grid 只有 16/24，
// 同一画布下组件那颗看着小一圈，于是把 grid 的 size 从 16 反解到 22、描边再按比例回补。
// 换成 Lucide 之后 `layout-grid` 与 `settings` 的外框都是 18 上下（实测 18.00 / 18.49），
// 天生齐平 —— 补偿整段删掉，两颗钮回到同一个 size。
//
// 19 而不是段位用的 16：Lucide 的墨迹约占 20/24，19px 下是 15px 左右，与旧字形 16px 时的
// 14.7px 同档（旧字形外框更满，gear 就到 22/24）。页头这两颗独立钮本来就比段位里的图标
// 大一号，别按段位的 16 对齐。
const HEAD_ICON_SIZE = 19
</script>

<template>
  <nav
    ref="navEl"
    class="sidebar-switcher"
    :class="{ 'is-compact': iconOnly }"
    :data-side="collapse.side"
    :aria-label="t('app.sidebar.switcherLabel')"
  >
    <!-- 收起侧栏：**只在窄屏出现**（基础 display: none，由 Sidebar 的窄屏块打开），
         箭头指向侧栏收走的方向，位置也贴那一侧的外端（order 见样式表）——
         箭头指哪、按钮就在哪、点下去就往哪收。折叠是 App 的 togglePanel，
         这里只派发，与拖分隔条到边界是同一条路。 -->
    <button
      type="button"
      class="sidebar-switcher__tab sidebar-switcher__collapse"
      :title="collapse.label"
      :aria-label="collapse.label"
      @click="collapse.toggle"
    >
      <AppIcon :name="collapse.icon" size="16" />
    </button>

    <!-- 整枚胶囊＝一颗按钮。两段是 span（纯指示），不接点击，
         也不带 tabindex —— 键盘用户按一次空格/回车就翻过去，不需要在胶囊里再 Tab 一轮。
         评测岛在编辑区时**不收起**（2026-11-20 用户口径）：胶囊保持原尺寸，评测那段
         标 `detached`（颜色降档 + 降透明度），整枚点下去只有一个动作「把评测收回来」。
         收起会同时丢掉页头左侧的视觉锚点、并把页头宽度骤降一整枚（两颗工具钮孤零零）。 -->
    <button
      v-if="panels.length > 1"
      type="button"
      class="sidebar-switcher__pill"
      :data-active="activePanelId"
      :title="pillTitle"
      :aria-label="pillTitle"
      :disabled="pillBlocked || undefined"
      @pointerdown="onPillPointerDown"
      @click="onPillClick"
    >
      <!-- 蓝色指示块：一枚铺满当前段的小胶囊，active 变化时 transform 滑过去。
           它是「我在哪一个面板」唯一的主信号，别退成只换图标色的弱提示 -->
      <span class="sidebar-switcher__indicator" aria-hidden="true"></span>
      <span
        v-for="panel in panels"
        :key="panel.id"
        class="sidebar-switcher__seg"
        :class="{ 'is-active': panel.active, 'is-detached': panel.detached, 'is-blocked': panel.blocked }"
        :data-panel="panel.id"
        :data-current="panel.active ? 'true' : null"
        :data-detached="panel.detached ? 'true' : null"
        :data-blocked="panel.blocked ? 'true' : null"
      >
        <!-- 图标跟着「这一段是不是当前面板」走：资源管理器开着时是掀盖的文件夹
             （`folder-open`），收起时是合着的 `folder`（2026-11-12 用户要求）。
             折叠态那条图标栏不这样切，理由见 Sidebar 的 PANEL_TABS 注释 -->
        <AppIcon :name="panel.active ? panel.iconActive : panel.icon" size="16" />
        <!-- 标签常驻 DOM、由 `is-compact` 用 grid 0fr + opacity 收起（不是 v-if / display: none）：
             文字连续收窄淡出，且不触发重排跳变 -->
        <span class="sidebar-switcher__label">
          <span class="sidebar-switcher__text">{{ panel.shortLabel }}</span>
        </span>
      </span>
    </button>

    <!-- 组件菜单（常驻）：点它弹 ComponentsMenu，与齿轮弹 SettingsMenu 同一套机制。
         放在齿轮左边 —— 齿轮是独立于组件的设置入口，排在右端。
         按钮本身不再按 cfReady 显隐：菜单里的「工具」类与 Codeforces 装没装无关。 -->
    <button
      ref="compMenuButton"
      type="button"
      class="sidebar-switcher__tab"
      :class="{ 'is-active': components.active }"
      :title="components.label"
      :aria-label="components.label"
      aria-haspopup="menu"
      :aria-expanded="Boolean(compMenuAnchor)"
      @click="toggleCompMenu"
    >
      <AppIcon :name="compIcon" :size="HEAD_ICON_SIZE" />
    </button>

    <button
      ref="menuButton"
      type="button"
      class="sidebar-switcher__tab"
      :class="{ 'is-active': settings.active }"
      :title="settings.label"
      :aria-label="settings.label"
      aria-haspopup="menu"
      :aria-expanded="Boolean(menuAnchor)"
      @click="toggleMenu"
    >
      <AppIcon :name="settings.icon" :size="HEAD_ICON_SIZE" :style="gearSpinStyle" />
    </button>

    <SettingsMenu v-if="menuAnchor" :anchor="menuAnchor" placement="below-end" @close="closeMenu" />
    <ComponentsMenu v-if="compMenuAnchor" :anchor="compMenuAnchor" placement="below-end" @close="closeCompMenu" />
  </nav>
</template>

<style scoped>
.sidebar-switcher {
  display: inline-flex;
  align-items: center;
  /* 带标签时轨道 148px + 间距 4px + 设置钮 26px = 178px；紧凑（纯图标）时轨道 64px，
     合计 94px（与重构前一致）。组件那颗是常驻的：再 +30px。
     页头得容得下这个浮动宽度 —— 它只影响侧栏页头，不会挤到编辑器。 */
  gap: 4px;
  /* 26px 高 + 页头上下各 4px 内边距 + 1px 下边框 = 35px，与面板头同高。
     高度不能再长：面板头就是 35px，长一寸「与面板头同高」这条就破了 */
  height: 26px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  /* 一段的尺寸：展开态与紧凑态宽在此统一声明（labeledRowWidth 直接读 --seg-w-full）。
     带标签 72px 的来历：图标 16 + 间距 5 + 文字（英文 Files/Tests 约 32px）+
     左右各 8px 内边距，中文（2 字）更宽松。紧凑模式回到重构前的 30px 纯图标格 */
  --seg-w-full: 72px;
  --seg-w-compact: 30px;
  --seg-w: var(--seg-w-full);
  --seg-h: 22px;
}

.sidebar-switcher.is-compact {
  --seg-w: var(--seg-w-compact);
}

/* 胶囊轨道，同时也是那颗 toggle 按钮本体：圆角 10px，与编辑区那张卡（App.vue 的 .pane，
   同样 10px）同值 —— 2026-10-14 由 13px（= 高度的一半，两端收成半圆）改过来，
   用户口径是「和编辑区的圆角一样」。高度仍是 26px，所以现在是圆角矩形、不是胶囊形；
   内部两处（指示块 / 段位）的圆角按「外圆角 − 内边距 2px」跟着写成 8px，保持同心，
   别只改这一处 —— 内层留 11px 会比外圈更圆，两端圆弧对不上。
   带标签时内边距 2px + 两段各 72px = 148px（紧凑时 64px）。
   整块都要可点，所以别把点击处理下放到某一段 */
.sidebar-switcher__pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 1 auto;
  min-width: 0;
  /* 两段紧挨（间隔 0），胶囊内部不留缝：段之间那道缝即便为零也不构成分隔，
     指示块滑过去就是「同一枚高亮换了位置」 */
  gap: 0;
  box-sizing: border-box;
  height: 26px;
  padding: 2px;
  border: none;
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-control) 80%, var(--bg-panel));
  cursor: pointer;
  overflow: hidden;
  transition: background-color 0.16s ease;
}

/* hover 提亮整条轨道（而不是只提亮某一段）：这是「整枚都可以按」的反馈。
   指示块压在轨道上面，所以轨道 hover 变亮时当前段仍是实心蓝 */
:where(html.is-hoverable) .sidebar-switcher__pill:hover {
  background: color-mix(in srgb, var(--bg-control-hover) 80%, var(--bg-panel));
}

/* 浅色方案专用（2026-11-16 第三轮定，2026-11-18 晚多轮反复后落定）：轨道底**锚 --bg-panel**，
   控件实际所在的那张岛面。口径沿革：
   - 11-16 用户报「侧边栏颜色改浅之后，文件和评测按钮的底色显得有些深了」→ 定锚地面掺 3% 黑，
     当时侧栏铺的就是地面，锚 ground 是对的；
   - 11-18 悬浮岛改版把浅色地面压到 #e3e5e8（227）、侧栏改铺岛面 --bg-panel（#fcfcfd，253），
     这条规则没跟上——地面掺 3% 黑 ≈220，坐在 253 岛头上差 33 阶，灰砖感比 11-16 报的还重；
   - 11-18 晚我一度换锚 panel 2%/4%，用户当时报「有点太浅」→ 收到 3%/5%；随后用户拍板回滚
     初始值（认为观感问题是文件树行高亮的锚点 bug 造成，树修好后地面锚也该正常）——
     回滚后又连续两轮「调低一档」「再改浅一档」仍不对味，最终澄清：**锚应该在岛上**，
     在岛面锚上多轮试参（2%/4%、回调等），用户最终拍板：掺黑 **3%**（253 → 245，−8 阶）、
     悬停 **6%**（→ 238，比静止深 7 阶）——与 11-16 认可过的 3%/6% 同数、锚在岛上。
   深色那边的「一档」落在基础规则里：--bg-control 向 --bg-panel 掺 20%（见上面）。
   color-mix 保色相，paper / leaf / mist 也各自跟着自己的岛面走。
   ⚠️ `:root[data-scheme='light']:where(html.is-hoverable)` 中间不能有空格（见 FileTreeItem
   同款告警）：第一个复合选择器必须仍是 html 自己，否则 `:where()` 成了 :root 的后代、
   整条规则永不命中。 */
:root[data-scheme='light'] .sidebar-switcher__pill {
  background: color-mix(in srgb, var(--bg-panel) 97%, black);
}

:root[data-scheme='light']:where(html.is-hoverable) .sidebar-switcher__pill:hover {
  background: color-mix(in srgb, var(--bg-panel) 94%, black);
}

/* 蓝色指示块：单实例后它是 pill 里的一个真实元素，active 变化只改 transform，
   由 transition 补间。width 用 calc(50% - 2px)、位移用 translateX(100%)：
   两段在展开 ↔ 紧凑过渡时逐帧缩放，指示块按百分比实时贴合当前段宽，
   不另挂 width 过渡，杜绝「轨道已收、蓝块探头」的错拍。 */
.sidebar-switcher__indicator {
  position: absolute;
  left: 2px;
  top: 2px;
  width: calc(50% - 2px);
  height: var(--seg-h);
  /* 与轨道同心：外圆角 10 − 内边距 2（改轨道圆角时这里要跟着算） */
  border-radius: 8px;
  background: var(--accent);
  pointer-events: none;
  transition: transform 240ms var(--ease-motion);
}

.sidebar-switcher__pill[data-active='tests'] .sidebar-switcher__indicator {
  transform: translateX(100%);
}

/* 胶囊里的一段：纯视觉指示，没有自己的点击处理与 tabindex。
   z-index 把图标与文字抬到指示块之上；颜色切换压一点延迟 ——
   指示块先滑到位，图标与文字随后点亮，就是 iOS 分段控件那个观感。
   width 与 column-gap 走 --ease-motion：切紧凑 / 展开时整枚轨道连续缩放，
   右侧的组件与设置钮跟着平滑滑行，不再跳变。 */
.sidebar-switcher__seg {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 1 auto;
  column-gap: 5px;
  min-width: var(--seg-w-compact);
  width: var(--seg-w);
  height: var(--seg-h);
  /* 段位没有自己的背景，这圈圆角与指示块（8px）同值只为语义一致 */
  border-radius: 8px;
  overflow: hidden;
  color: var(--text-dim);
  transition:
    color 0.12s ease,
    width 200ms var(--ease-motion),
    column-gap 200ms var(--ease-motion);
}

.sidebar-switcher__seg > svg {
  flex: 0 0 auto;
}

.sidebar-switcher__seg.is-active {
  color: var(--text-on-accent);
  transition:
    color 0.16s ease 0.06s,
    width 200ms var(--ease-motion),
    column-gap 200ms var(--ease-motion);
}

/* 外置段（2026-11-20）：评测岛在编辑区里，这一段读作「它现在在哪」，不是「另一个待选面板」。
   只靠两档信号（2026-11-20 用户要求去掉虚线描边）：
   - 颜色降一档（--text-faint，与折叠态图标栏闲置档同源）+ 透明度 0.72 —— 它不是当前面板；
   - 悬停整枚胶囊时恢复常亮：这时它表达的是「点下去会收回评测」，不是禁用。
   纯图标档（is-compact）同样靠这两档，不会与左边带蓝色指示块的段混淆。 */
.sidebar-switcher__seg.is-detached {
  color: var(--text-faint);
  opacity: 0.72;
  transition:
    color 0.12s ease,
    opacity 0.16s ease,
    width 200ms var(--ease-motion),
    column-gap 200ms var(--ease-motion);
}

:where(html.is-hoverable) .sidebar-switcher__pill:hover .sidebar-switcher__seg.is-detached {
  opacity: 1;
}

/* 「评测」段还是侧栏里的一段时，它是**拖出口**（拖进编辑区就变成评测岛）。
   鼠标悬到这一段上，右上角浮出一枚 2×3 的六点把手 —— 与评测岛页头那颗 grip
   同一套语言，表达「这一段可以拖走」，而不是点了只能切面板。
   - 把手用 radial-gradient 平铺六个点：不额外塞 DOM、不吃宽度（absolute + pointer-events: none）；
   - 常时透明，只在可 hover 的设备上悬停这一段才出现，透明度 0.42（浅浅一层，
     不抢图标与文字的阅读）；
   - 外置态（:.is-detached）没有可拖的东西，不画；纯图标档（30px 段）位置太挤，
     也不画，那里靠 grab 光标提示。
   光标本身也换成 grab / grabbing，拖拽手势与评测岛页头保持一致。 */
.sidebar-switcher__seg[data-panel='tests']:not(.is-detached) {
  cursor: grab;
  /* 触屏上这一格是拖出口：交给拖拽手势，别让浏览器把它当滚动 / 双击缩放 */
  touch-action: none;
}

.sidebar-switcher__seg[data-panel='tests']:not(.is-detached):active {
  cursor: grabbing;
}

.sidebar-switcher__seg[data-panel='tests']:not(.is-detached)::after {
  content: '';
  position: absolute;
  top: 3px;
  right: 2px;
  width: 6px;
  height: 10px;
  background-image: radial-gradient(circle, currentColor 0.9px, transparent 1px);
  background-size: 3.5px 4px;
  opacity: 0;
  transition: opacity 0.15s ease;
  pointer-events: none;
}

:where(html.is-hoverable) .sidebar-switcher__seg[data-panel='tests']:not(.is-detached):hover::after {
  opacity: 0.42;
}

.sidebar-switcher.is-compact .sidebar-switcher__seg[data-panel='tests']::after {
  opacity: 0;
}

/* 禁用段（窄屏 + 非代码文件，见 Sidebar 的 testsBlocked）：视觉与 is-detached 同一档，
   但不画拖出口的六点把手、光标也不是 grab —— 这一段此刻既不能点也不能拖。
   选择器写到 (0,3,0) 是为了压住上面那条 `[data-panel='tests']:not(.is-detached)` 的 grab 光标
   （同为 (0,3,0)，靠源码顺序在后取胜）。 */
.sidebar-switcher__seg[data-panel='tests'].is-blocked {
  color: var(--text-faint);
  opacity: 0.56;
  cursor: default;
  touch-action: auto;
}

.sidebar-switcher__seg[data-panel='tests'].is-blocked::after {
  content: none;
}

/* 胶囊整枚禁用时也不该给出「可按」的光标 */
.sidebar-switcher__pill:disabled {
  cursor: default;
}

/* 「文件」段的文件夹：Lucide 的 folder 墨迹在 24 viewBox 里是 y 3→20，重心只比网格中心
   高 0.5 个单位（16px 下 0.3px），居中即可。旧字形自己画到 4.5~22 才需要补 -1px，
   换库后那条 transform 已删 —— 图标不做任何移位。
   打开态那枚 `folder-open` 的墨迹是 x 2→21.94、y 3→19.5（重心 y 11.25，比 folder 低
   0.25 个单位）：与合着的 folder 同一档大小，切换时不会忽大忽小，同样不需要补偿。 */

.sidebar-switcher__label {
  display: grid;
  grid-template-columns: 1fr;
  min-width: 0;
  font-size: 12px;
  line-height: 1;
  transition: grid-template-columns 200ms var(--ease-motion);
}

.sidebar-switcher__text {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  opacity: 1;
  transition: opacity 180ms var(--ease-fade);
}

/* 纯图标档：标签以 grid 0fr + opacity 连续收起，段位间距同步归零，
   图标平缓回到 30px 方格正中。 */
.sidebar-switcher.is-compact .sidebar-switcher__seg {
  column-gap: 0;
}

.sidebar-switcher.is-compact .sidebar-switcher__label {
  grid-template-columns: 0fr;
}

.sidebar-switcher.is-compact .sidebar-switcher__text {
  opacity: 0;
}

/* 胶囊外的独立图标钮（抽题 / 设置，窄屏另有「收起侧栏」复用同一套）：
   与轨道同高，圆角 10px —— 2026-10-14 由 50%（正圆）改成圆角方形，
   与胶囊轨道同值，一排控件形状统一。两处要一起改，别只动一个。 */
.sidebar-switcher__tab {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  transition:
    color 0.16s ease,
    background-color 0.16s ease;
}

:where(html.is-hoverable) .sidebar-switcher__tab:hover {
  color: var(--text);
  background: var(--bg-hover);
}

/* 设置页签开着时填亮，与胶囊里选中段同一套「填亮＝开着」的语言。
   别退回 --bg-hover：那色（#3a3d41）和隔壁胶囊轨道（--bg-control #343434）几乎同色，
   实测两个控件会糊成一块，看不出齿轮是开着的。
   2026-10-14 起它与胶囊段位同为圆角方形（原先靠「圆形」区分），所以「不被误读成第三个
   分段」的判据换成另外两条：它在轨道**之外**（没有轨道底色，只有自己填的那块），
   且与胶囊之间有 4px 间隙 —— 这两条别顺手去掉（比如给整排套一个共同底色）。 */
.sidebar-switcher__tab.is-active,
:where(html.is-hoverable) .sidebar-switcher__tab.is-active:hover {
  color: var(--text-on-accent);
  background: var(--accent);
}

/* 「收起侧栏」那颗（2026-10-13 加）：**只在窄屏出现** —— 这里写死 display: none，
   由 Sidebar.vue 的窄屏块带着 .sidebar__switcher 祖先把它打开（那边特异性 (0,3,0)）。
   宽屏不给它位置：那边有分隔条可拖、也有快捷键，多一颗入口是重复。
   外观整套复用 __tab（同一颗圆角方形图标钮、同尺寸同 hover），不另抄一份。
   它在 DOM 里排在最前，靠 order 挪到末尾 —— 侧栏停在**右**时箭头朝右，位置也贴右端；
   停在左时它本来就在最前、箭头朝左，于是「箭头指哪、按钮在哪、点下去往哪收」三者一致。 */
.sidebar-switcher__collapse {
  display: none;
}

.sidebar-switcher[data-side='right'] .sidebar-switcher__collapse {
  order: 1;
}
</style>
