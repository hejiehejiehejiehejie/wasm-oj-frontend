import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { inputMode } from '../services/shellSettings.js'

// 触摸屏默认开启（鼠标设备上不生效）：键盘弹起之后只做三件事——
//   1. 改变窗口大小：把整块应用收缩到键盘上方（visualViewport 的 height / offsetTop
//      写成 --vvh / --vv-top，见 App.vue 的 .app.is-keyboard）；
//   2. 焦点不要改变：点非可编辑元素时拦掉默认行为（键盘收起是因为焦点被移走）；
//      滑动（滚动）时若焦点跑到了可编辑元素上，再把它还回去；
//   3. 视口矮了要知会外面：可视高度小于 SHORT_VIEWPORT 时把 shortViewport 置真
//      （App.vue 挂 .app.is-short，用来收掉编辑器状态栏，见 EditorPane.vue）。
//
// 【上面第 1 件不能只挂在事件上】（2026-11-07 修，用户报「窄屏唤出键盘，在设置菜单的同步设置
// 输入框里打字，收起键盘之后显示错位」）：收键盘这条路，有的引擎**一件事都不派发** —— 安卓
// Firefox 不改 innerHeight、也不发 visualViewport 的 resize / scroll，`--vvh` / `--vv-top`
// 就此冻在键盘弹着那一刻（实测：可见高 461、offsetTop 398 留着不动，于是整块应用被压到下半屏、
// 顶上留一条空底）。所以量视口这件事有三条兜底：① 每个信号之后再补几拍（SETTLE_DELAYS ——
// 键盘是动画收放的，最后一帧常常晚于最后一发事件）；② 键盘据测还弹着时开一条看门狗
// （WATCHDOG_MS）定频实测，读数一不成立就当场纠正；③ 归一化（`scale === 1` 且没测到键盘收缩
// ⇒ 可视视口就是布局视口，`--vv-top` 只能是 0）。
// 几何真的变了还要通知 onViewportChange 的订阅者：Teleport 到 body 的浮层不在这块盒子里，
// 应用层一挪，它们就得重新匣一次、菜单还得把锚点重量一遍。
//
// 另有一个 keyboardUp（键盘**真的**弹着没有，按 visualViewport 是否收缩实测）也一并导出：
// 它与 active（= 触摸设备，挂 .app.is-keyboard）不是一回事 —— 那个在整台设备上恒真，这个
// 只在键盘弹起时为真。App.vue 拿它做「打字时把贴底的图标栏收掉」（见 .app.is-typing）。
//
// 唤出键盘的时机仍是浏览器默认的（焦点落进可输入文字的框里就弹），这里只是不让
// 「滑动」也算唤出——用户口径：**滑动只滚动，轻点才聚焦**。
// 反过来，**键盘一旦弹着，就只有键盘自己的返回键能把它收掉**，滑动不许收。所以「滑动
// 时清焦点」这条只在键盘**没**弹着时执行（见 keyboardUpAtTouchStart 那道闸）。
// 别加顶栏开关（点按钮自己会抢焦点，反而把已经弹着的键盘弄收，撤过一版）。
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
// 判「焦点是不是落进了能输入文字的地方」时要把 Monaco 的输入面也算上：Chrome 里它是
// EditContext 的 .native-edit-context（**不是** contenteditable，上面那个选择器认不出来），
// 其他浏览器走隐藏的 textarea.inputarea。漏了它，滑动时焦点被抢走就判不出来。
const FOCUSABLE_SURFACE = `${EDITABLE}, .monaco-editor .native-edit-context, .monaco-editor textarea.inputarea`
// Monaco 手势识别里的 Tap 事件名（vs/base/browser/touch.js 的 EventType.Tap）。
// 它把「位移不到 30px 的拖动」也算成 Tap，Tap 里会 focusTextArea()，键盘就是这么弹出来的；
// 事件派发在 .view-lines 上（bubbles=false、cancelable=true），所以捕获阶段能先截住。
const MONACO_GESTURE_TAP = '-monaco-gesturetap'
// 手指位移超过这个距离就算滑动，这次触摸不再允许改变焦点。
// 取值夹在两个阈值中间：平台自己的点按 slop（约 8px，决定浏览器会不会补一个 mousedown）
// 与 Monaco 手势识别的 30px。比平台 slop 略大，免得把手抖的轻点误判成滑动；
// 又远小于 30px，才能盖住 Monaco 把小幅拖动当点击的那一段。
const PAN_SLOP = 10
// 判「键盘现在弹着没有」用的最小收缩量。iOS 上键盘只缩「可视视口」（visualViewport），
// 布局视口（window.innerHeight）不动；Android Chrome 默认 resizes-content，两个一起缩。
// 所以两头都要看，取或。100px 是为了滤掉地址栏收放、旋转动画带出来的几十像素抖动。
const KEYBOARD_MIN = 100
// 可视高度小于它就认为视口「矮」，把编辑器状态栏收掉（口径 480px，见 EditorPane.vue）。
// 必须按 visualViewport 量：iOS 上键盘弹起时布局视口不缩，@media (max-height) 看不见它。
const SHORT_VIEWPORT = 480
// 键盘弹起 / 收起之后补测的几拍。软键盘是**动画**收放的：最后一帧的几何常常晚于最后一发
// resize / scroll 事件，只在事件里量会停在「动画中途」那一份上。
const SETTLE_DELAYS = [60, 180, 420]
// 看门狗间隔：键盘（据测）还弹着时按这个节奏实测一次，读数一不成立就自己纠回来。
// 250ms 是「读三个数」的成本，与 Monaco 自己的重绘比可以忽略。
const WATCHDOG_MS = 250
// 连续这么多拍读数都没变、键盘也不在、焦点也不在输入框上，就把看门狗停掉（别让空转的定时器常驻）
const WATCHDOG_QUIET_TICKS = 8

const isEditable = (node) => node instanceof Element && Boolean(node.closest(FOCUSABLE_SURFACE))
// 普通输入框。刻意**不含 textarea**：测试样例的 `.ta` 走既有口径「轻点别处 → 焦点不动」
// （见 HANDOFF 触摸屏那节），只有 `input` 这一层在落手时清焦点。
const isInputBox = (node) => node instanceof Element && Boolean(node.closest('input'))
// 滑动时**不**替它清焦点的输入框：它的 blur 有副作用 —— 重命名框一失焦就提交改名
// （见 FileTreeItem 的 @blur）。替它 blur 会把「拖选一段文字」直接变成「提交改名」，
// 连选区也一起弄丢。凡是有这类失焦副作用的输入框，自己标上这个属性。
const PAN_KEEP_FOCUS = '[data-keep-focus-on-pan]'
const keepsFocusOnPan = (node) => node instanceof Element && node.matches(PAN_KEEP_FOCUS)
// 整片不参与保焦、完全走浏览器原生焦点的区域：由它自己标上这个属性。
// 保焦那套（拦 mousedown 拦住焦点转移）是为了「点按钮、点输出区都不收键盘」，
// 但 CF 抽题面板要的正好相反——点面板里的按钮（抽取 / 常用区间 / ON-OFF）就该收键盘。
const NATIVE_FOCUS = '[data-native-focus]'
const inNativeFocus = (node) => node instanceof Element && Boolean(node.closest(NATIVE_FOCUS))
// 这次触摸的落点是不是就在这个元素上（它本身 / 它的子节点 / 包着它的 <label>）——
// 是的话用户是想点它，别把焦点扔掉（重命名框还挂着 @blur 提交，更不能被抢跑）。
const isTouchOn = (event, el) => {
  const target = event.target
  if (!(el instanceof Element) || !(target instanceof Element)) return false
  if (target === el || el.contains(target)) return true
  // Monaco 的焦点落在隐藏输入面上，手指点的是同编辑器的 .view-lines 等兄弟节点：
  // 同一块 .monaco-editor 内视为点在自身上，避免悬浮键盘下换光标时先 blur 再延迟重聚焦导致快捷栏闪烁；
  // 若随后转为滑动，onTouchMove 的 undoFocusChangeFromPan 仍会正常 blur。
  const editorRoot = el.closest('.monaco-editor')
  if (editorRoot && editorRoot.contains(target)) return true
  const label = target.closest('label')
  return Boolean(label && label.control === el)
}

// 触屏判定。与 shellSettings.js 的 inputMode 共用同一真相源（LAYOUT_SPEC §1.2 / §5.2）：
// 单独导出一份，给「不许程序化抢焦点」那类调用点（EditorPane）复用同一口径，
// 那里不能整体调 useMobileKeyboard()，否则 onMounted 会把下面一整套 document 监听再挂一遍。
export const isTouchPointer = () => inputMode.value === 'coarse'

// 键盘此刻弹着没有的**模块级读数**（与唯一实例的 keyboardUp 同源，由 syncViewport 每次实测后写入）。
// 给同样不能整体调 useMobileKeyboard() 的调用点（useEditorMenu 的单击防抖）用：那边要判的是
// 「键盘弹着没有」，而不是「编辑器有没有焦点」—— 本站刻意保焦，键盘被返回键收掉之后焦点
// 还留在 Monaco 的输入面上（见上面 onTouchStart 那段），两者并不等价。
let keyboardShown = false
export const isKeyboardShown = () => keyboardShown

// ------------------------------------------------------------------ 吞点（关浮层专用）
/**
 * 「关浮层那一发手势的收尾」整段吞掉的登记（见 `swallowGestureTail`）。
 * 监听句柄本身就是状态：null = 没在吞。
 */
let tailSwallow = null
// 兜底有效期：收尾事件（compat click）正常在抬手后几十毫秒内落地，800ms 还没来
// 就是压根不会有 click（滚走了 / 系统取消），自己过期，别挡着后面的正常操作。
const TAIL_SWALLOW_MS = 800

/**
 * 登记「这一发手势是用来关浮层的，收尾整段都别落到下面的元素上」。
 *
 * 【为什么需要】菜单那张遮罩在 `pointerdown` 里就跟着浮层一起卸载（`usePopoverLayer`
 * 的 dismiss），而浏览器对**同一发手势**的后续事件是逐个重新命中测试的：遮罩没了，
 * `pointerup` / 兼容鼠标 `mousedown` / `mouseup` / `click` 就全打到手指/光标底下的元素上
 * （2026-11-18 探针实测：`mousedown@编辑器` = 光标落进去 + 抢焦点，真机上软键盘跟着弹起来；
 * `click@页签` = 切页签；`click@文件` = 打开文件）。早先只拦 Monaco Tap 的 `swallowNextTap`
 * （已拆）拦不住这串 —— 实测那串里根本没有 Tap，走的是兼容鼠标这条路。
 *
 * 【吞什么】`pointerup` / `pointercancel` / `mousedown` / `mouseup` / `click` / `touchend`
 * / Monaco 的 Tap —— 一律 `stopPropagation` + `preventDefault`（window 捕获，谁都收不到）。
 * **不吞 `pointerdown` / `touchstart` / `contextmenu`**：那一发 `pointerdown` 已经过去
 * （本函数就是在它的派发途中登记的，同一次事件不会进新挂的监听）；`contextmenu` 不吞，
 * 右键别处换一个菜单是 VS Code 的口径，用户的口径只说「点击或触摸」外部只关菜单。
 *
 * 【何时失效】收尾的第一个 `click` / `pointercancel`、新手势的 `pointerdown` / `touchstart`、
 * 或 800ms 兜底，取先到者。所以「关掉菜单后马上再点一下」绝不会被吃掉。
 * 新手势的判定带一道 `tailDown` 闸：有的引擎把同一发的 `touchstart` 排在 `pointerdown`
 * 之后（甚至重新命中到 body 冒上来），不能把它误认成新手势 —— 只有**抬手之后**再来
 * 的 `pointerdown` / `touchstart` 才算新的一发。
 * 若调用方本身就在 `pointerup` 阶段卸载自己（例如快捷栏的收起键盘按钮），可传
 * `{ alreadyLifted: true }`：本发已经抬手，允许随后的 `touchend` / 兼容鼠标事件被整段
 * 吞掉，同时用户紧接着发起的下一发 `pointerdown` / `touchstart` 立刻放行，绝不吃下一次点击。
 */
export function swallowGestureTail({ alreadyLifted = false } = {}) {
  clearGestureTail()
  let tailDown = Boolean(alreadyLifted)
  const stop = (event) => {
    // 抬手 / 取消这两个收尾**不能 stopPropagation**：文档上的 Monaco Gesture 与
    // useTabDrag / useTreeDrag 的 window 抬手清理都要收到它，吞掉会让惯性滚动与拖拽收尾
    // 永久卡死。这里只 preventDefault 掐掉合成鼠标事件。
    if (event.type === 'pointercancel') {
      clearGestureTail()
      event.preventDefault()
      return
    }
    if (event.type === 'pointerup' || event.type === 'touchend') {
      tailDown = true
      event.preventDefault()
      return
    }
    if (event.type === 'click') clearGestureTail()
    event.stopPropagation()
    event.preventDefault()
  }
  const onNewGesture = () => {
    if (tailDown) clearGestureTail()
  }
  const events = [
    'pointerup',
    'pointercancel',
    'mousedown',
    'mouseup',
    'click',
    'touchend',
    MONACO_GESTURE_TAP,
  ]
  for (const name of events) window.addEventListener(name, stop, { capture: true, passive: false })
  window.addEventListener('pointerdown', onNewGesture, true)
  window.addEventListener('touchstart', onNewGesture, true)
  const timer = window.setTimeout(clearGestureTail, TAIL_SWALLOW_MS)
  tailSwallow = { stop, onNewGesture, events, timer }
}

function clearGestureTail() {
  if (!tailSwallow) return
  const { stop, onNewGesture, events, timer } = tailSwallow
  tailSwallow = null
  window.clearTimeout(timer)
  for (const name of events) window.removeEventListener(name, stop, true)
  window.removeEventListener('pointerdown', onNewGesture, true)
  window.removeEventListener('touchstart', onNewGesture, true)
}

/**
 * 可视视口几何（`--vvh` / `--vv-top`）**真的变了**时的订阅。
 *
 * 为什么要这一条：应用层（`.app.is-keyboard`）是按这两个数摆的，而 Teleport 到 body 的浮层
 * 与「浮层的锚点」不在这块盒子里 —— 应用层一挪，菜单就指着一个已经搬走的按钮（2026-11-07
 * 用户报：窄屏唤出键盘、在这个同步设置输入框里打字，收起键盘之后整屏错位）。
 * 订阅者各自做一件事：浮层重匣一次、菜单把那颗按钮的 rect 重新量一遍。
 *
 * 只在**实测值变化**时通知（见 syncViewport），所以挂在这里不会因为看门狗而变成定频广播。
 * @param {() => void} fn
 * @returns {() => void} 注销函数
 */
const viewportSubs = new Set()
export function onViewportChange(fn) {
  viewportSubs.add(fn)
  return () => viewportSubs.delete(fn)
}

/**
 * 「浮层能待在哪儿」的那个匣 —— 与应用层 `.app.is-keyboard` **同一份**几何
 * （`<html>` 上的 `--vvh` / `--vv-top`），不是直接读 `visualViewport`。
 *
 * 【为什么不直接读 `visualViewport.offsetTop`】应用层是按 syncViewport **归一化之后**的
 * 那两个数摆的（见那里的 `idle`），而原始读数可能是上一相的残值：收键盘时有的引擎只把
 * height 还回去、offsetTop 一直挂着键盘弹着那一刻的偏移。应用层当场纠正了，浮层若还按
 * 原始读数算匣，就会夹进一个整体下移了的假视口 —— 2026-11-13 用户报的「窗口矮、在同步设置
 * 的输入框里唤出键盘、收起后设置菜单跑到屏幕外」正是这个（实测：收键盘后 `--vv-top` 0 /
 * 实测 offsetTop 232，440 高的窗口里菜单被夹到 240 起、底边 585）。
 *
 * 横向仍用实测的可视视口：归一化只在 `scale === 1` 时生效，那时它与布局视口同宽同左缘；
 * 真放大时照旧按可视视口夹，才不会把浮层夹到缩放不可见的那一段去。
 *
 * 没写过这两个数（非触屏：useMobileKeyboard 没跑）或没有 `visualViewport` 的老浏览器，
 * 退回实测可视视口 / 布局视口 —— 与引入这条之前的读法一致。
 *
 * 返回的是**布局视口坐标系**里的矩形（`fixed` 定位用的就是这个坐标系）。
 */
export function appViewportBox() {
  const vv = window.visualViewport
  const style = document.documentElement.style
  const left = vv?.offsetLeft ?? 0
  const width = vv?.width ?? window.innerWidth
  const height = Number.parseFloat(style.getPropertyValue('--vvh'))
  const top = Number.parseFloat(style.getPropertyValue('--vv-top'))
  if (Number.isFinite(height) && Number.isFinite(top)) {
    return { left, top, right: left + width, bottom: top + height }
  }
  if (!vv) return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  return { left, top: vv.offsetTop, right: left + width, bottom: vv.offsetTop + vv.height }
}

export function useMobileKeyboard() {
  // 严格隔离（LAYOUT_SPEC §5.2）：仅在 inputMode === 'coarse' 时激活，
  // 确保 desktop-narrow（inputMode === 'fine'）永不挂载 .app.is-keyboard / .app.is-typing。
  const active = computed(() => inputMode.value === 'coarse')
  // 可视高度矮于 SHORT_VIEWPORT（含键盘弹起的压缩）时为 true，App.vue 拿它挂 .app.is-short
  const shortViewport = ref(false)
  // 键盘此刻弹着没有（见 isKeyboardUp）。App.vue 拿它挂 .app.is-typing。
  const keyboardUp = ref(false)
  // 实测可视高度（px）：App.vue 拿它区分手机横屏与竖屏/平板（决定编码快捷栏横排还是右侧竖排）
  const viewportHeight = ref(window.innerHeight)

  let listening = false
  // 本次触摸的状态：起点、是否已判为滑动、滑动前焦点在哪、开始那刻键盘弹没弹
  let startX = 0
  let startY = 0
  let panning = false
  let touchInAccessory = false
  let focusBeforeTouch = null
  let keyboardUpAtTouchStart = false

  let baselineHeight = window.innerHeight
  let lastWidth = window.innerWidth

  function isKeyboardUp() {
    const viewport = window.visualViewport
    // 放大（双指缩放）时 visualViewport.height 变矮是缩放造成的，不是键盘：
    // 只在未缩放时启用这条判据，否则捏合缩放会被误判成键盘弹起。
    const unzoomed = !viewport || Math.abs(viewport.scale - 1) < 0.05
    return (
      baselineHeight - window.innerHeight > KEYBOARD_MIN ||
      (viewport && unzoomed ? window.innerHeight - viewport.height > KEYBOARD_MIN : false)
    )
  }

  // 滑动不该改变焦点：编辑器里的焦点直接清掉（理由见下），其余情况把焦点还回滑动前那个；
  // 本来就没有焦点就别聚焦（键盘不弹）。
  // 两种时机都会调到这里——判定为滑动的那一刻（iOS 在 touchstart 就把焦点给了输入框，
  // 那时还没滑，得在滑动成立时补一次），以及滑动过程中焦点又被移走时（focusin）。
  function undoFocusChangeFromPan() {
    // 键盘本来就弹着，或这次滑动发生在编码快捷栏（悬浮键盘下 keyboardUp 为 false）：都不碰焦点
    if (keyboardUpAtTouchStart || touchInAccessory) return
    const current = document.activeElement
    if (!isEditable(current)) return
    // 编辑器里还留着焦点：直接清掉，别「还回去」。
    // Android Chrome 上，一个已经聚焦的输入框会在手势结束时被系统重新弹起键盘
    // （这一步连 focusin 都不派发，所以下面 over-mousedown / 手势 Tap 两道闸都看不见它），
    // 只有把焦点清掉才能断掉这个前提。真机反馈正是「滑之前点过编辑器、抬手后才弹」。
    if (current.closest('.monaco-editor')) {
      current.blur()
      return
    }
    if (current === focusBeforeTouch) {
      // 落手就在这个输入框里（touchstart 那道闸见 isTouchOn 放过了它）、接着又滑起来：
      // 用户是在滚动，不是想打字。落手那一刻判不出是点还是滑，只能在这里补一刀 ——
      // 不清掉的话，手势结束时系统照样会把「已经聚焦的输入框」重新弹起键盘。
      // 失焦有副作用的框（重命名框）除外：那种拖动多半是在拖选文字，动它就等于改数据。
      if (isInputBox(current) && !keepsFocusOnPan(current)) current.blur()
      return
    }
    if (isEditable(focusBeforeTouch) && focusBeforeTouch.isConnected) focusBeforeTouch.focus({ preventScroll: true })
    else if (current instanceof HTMLElement) current.blur()
  }

  function onTouchStart(event) {
    const touch = event.touches[0]
    startX = touch ? touch.clientX : 0
    startY = touch ? touch.clientY : 0
    panning = false
    touchInAccessory =
      event.target instanceof Element &&
      Boolean(event.target.closest('.touch-accessory-bar, .touch-accessory-recall'))
    keyboardUpAtTouchStart = keyboardUp.value
    const current = document.activeElement
    focusBeforeTouch = current instanceof HTMLElement && current !== document.body ? current : null
    // 「用户在键盘上按返回键把键盘收掉了，但焦点还留在可编辑节点里」这一种，和下面
    // 滑动那条是同一个成因（已聚焦的输入框会被系统在手势结束时重新弹起键盘），只是
    // 轻点也会触发、而且拦 mousedown 来不及（合成 mousedown 在 touchend 之后才来）。
    // 用户口径：键盘收掉之后点哪儿都不该再把它捞回来。所以在 touchstart 就把这个前提
    // 断掉——键盘没弹着还残留着焦点，先 blur。点编辑器文本时的重新聚焦不用管，
    // 那是 Monaco 自己的 Tap 干的（焦点本来就是这个入口给的）；点别处则不再弹键盘。
    // 键盘弹着时不能这样做：那时正确行为是保焦（点按钮、点输出区都不收键盘）。
    // 判据用整片 FOCUSABLE_SURFACE，不能只认 <input>：**测试用例的 `.ta` 是 <textarea>**，
    // 设置/弹窗里的输入框虽然都是 <input>、但同一套机制对 textarea 一样成立 —— 只认
    // <input> 时，收键盘后焦点留在 `.ta` 上，点哪都被系统把键盘重新捞起来（2026-10-09
    // 真机复现：kbd=0 已判对，el=textarea.ta，点空白处 kbd 立刻回 1）。
    // 落点就在这个节点里时不动它——用户是想点回来接着打字（重命名框的 @blur 还会提交，
    // 更不能被抢跑）。唯一不看「键盘弹没弹着」这道闸的是 CF 抽题面板（data-native-focus）：
    // 它整片走浏览器原生焦点，键盘自己的开关键把它收掉、keyboardUp 还没跟上来的那一瞬，
    // 落手也得清焦点，否则手势结束时系统照样会把「还聚焦着的输入框」重新弹起。
    // 面板内点按钮收键盘那半边由 onMouseDown 放行负责。
    if (
      isEditable(current) &&
      !isTouchOn(event, current) &&
      // 选区手柄、编码快捷栏及其唤起钮上的按下不是「点别处」：别把编辑器 blur 掉（悬浮键盘下尤其如此）
      !(
        event.target instanceof Element &&
        event.target.closest('.selection-handle, .touch-accessory-bar, .touch-accessory-recall')
      ) &&
      (!keyboardUpAtTouchStart || inNativeFocus(current))
    ) {
      current.blur()
      focusBeforeTouch = null
    }
  }

  function onTouchMove(event) {
    if (panning) return
    const touch = event.touches[0]
    if (!touch) return
    if (Math.abs(touch.clientX - startX) > PAN_SLOP || Math.abs(touch.clientY - startY) > PAN_SLOP) {
      panning = true
      undoFocusChangeFromPan()
    }
  }

  function onFocusIn() {
    if (panning) undoFocusChangeFromPan()
  }

  // Monaco 在触摸设备上不用 mousedown（pointerHandler.js 对 pointerType === 'touch' 直接 return），
  // 它是靠上面那套手势识别：touchend 时只要位移 < 30px 就派一个 Tap，Tap 里 focusTextArea()。
  // 于是在编辑器上小幅滑动（10–30px）也会聚焦、弹键盘。这里按我们自己的阈值先截下来：
  // 判定为滑动就掐掉这次 Tap，Monaco 压根收不到，也就不会聚焦（不会有「闪一下又收」）。
  function onMonacoGestureTap(event) {
    // 「点空白关浮层」那一下的 Tap 由 `swallowGestureTail()` 在 window 捕获整段吞掉
    // （含 MONACO_GESTURE_TAP），到不了这里 —— 这里只剩下面滑动那道闸。
    if (!panning) return
    event.stopPropagation()
    event.preventDefault()
  }

  // 只拦默认行为，不抢焦点：对着非可编辑元素 preventDefault 一下，焦点原地不动、键盘不落。
  // 只挡 mousedown、不挡 pointerdown：挡 pointerdown 会把兼容的 click 一起吞掉，
  // 「运行全部」「添加样例」这些按钮就点不动了；挡 mousedown 只阻止焦点转移，click 照常。
  // 可编辑元素一律放行，Monaco 的 focus() 是它自己在 mousedown 里调的、不受影响。
  function onMouseDown(event) {
    const node = event.target
    if (!(node instanceof Element) || node.closest(EDITABLE)) return
    // CF 抽题面板（data-native-focus）不参与保焦：放行这次 mousedown，焦点照常跟到按钮上，
    // 键盘也就跟着收掉——用户口径是「面板里点按钮时要收键盘」（抽取 / 常用区间 / ON-OFF）。
    if (inNativeFocus(node)) return
    // 刚滑动过：这次 mousedown 是滑动收尾补上的，别让它把焦点改掉
    if (panning) event.stopPropagation()
    event.preventDefault()
  }

  // -------------------------------------------------- 可视高度（键盘剩余空间）
  /** 上一次真正写进 `<html>` 的那两个数（只在变化时写 / 通知，见下面 syncViewport） */
  let lastVvh = -1
  let lastVvTop = -1
  /** 补测那几拍的定时器（连发信号时会被后一发顶掉，只留最后一串） */
  let settleTimers = []
  /** 看门狗：键盘（据测）弹着时定频实测，见 startWatchdog */
  let watchdog = 0
  let quietTicks = 0

  /**
   * 量一次「现在能看见多大、被顶上去多少」，写进 `--vvh` / `--vv-top`。
   *
   * **幂等**：随时可以重跑、跑多少次结果都一样 —— 下面那几条兜底（补拍 / 看门狗）全靠这一点。
   */
  function syncViewport() {
    // 宽度变了（旋转、桌面拖窗）就把基线重取：否则横屏时基线还留着竖屏那个高，
    // 会被误判成「键盘弹着」，滑动就再也不清焦点了。键盘弹出只缩高度、不改宽度，
    // 所以不会误触发重取。
    if (window.innerWidth !== lastWidth) {
      lastWidth = window.innerWidth
      baselineHeight = window.innerHeight
    }
    baselineHeight = Math.max(baselineHeight, window.innerHeight)
    keyboardUp.value = isKeyboardUp()
    keyboardShown = keyboardUp.value

    const viewport = window.visualViewport
    /**
     * 归一化：**没缩放**（`scale === 1` 意味着可视视口与布局视口同宽同高）**且**没测到
     * 键盘收缩时，可视视口就是整个布局视口 —— 这时量到的 `offsetTop` 只可能是上一相的残值。
     *
     * 安卓 Firefox 收键盘时会把它留着不归零（既不动 `innerHeight`，也不再派发任何事件），
     * 于是 `--vv-top` 停在键盘弹着那一刻的偏移上：整块应用被压到下半屏、顶上留一条空底，
     * 浮层与它的锚点也跟着对不上（2026-11-07 用户报「关掉键盘后显示错位」）。
     * 这条不成立时（真弹着键盘、或者用户双指放大了）照旧按实测值摆。
     */
    const unzoomed = Math.abs((viewport?.scale ?? 1) - 1) < 0.01
    const idle = unzoomed && !keyboardUp.value
    const top = idle ? 0 : Math.max(0, Math.round(viewport?.offsetTop ?? 0))
    // 软键盘弹起时向下取整并夹进布局视口余量：避免高 DPR 下小数进位或部分安卓内核
    // visualViewport.height 略大于 window.innerHeight 导致底部快捷栏被压进键盘边缘。
    const rawHeight = viewport
      ? unzoomed
        ? Math.min(viewport.height, Math.max(0, window.innerHeight - top))
        : viewport.height
      : window.innerHeight
    const height = idle ? window.innerHeight : Math.floor(rawHeight)

    shortViewport.value = height < SHORT_VIEWPORT
    viewportHeight.value = height
    // 只在变化时写：`--vvh` / `--vv-top` 是 `<html>` 上的自定义属性，每次写都会让整棵树重算样式，
    // 而看门狗每 250ms 就可能跑一次。通知同理 —— 订阅方要的是「挪了」，不是「又量了一次」。
    if (height !== lastVvh || top !== lastVvTop) {
      lastVvh = height
      lastVvTop = top
      const style = document.documentElement.style
      style.setProperty('--vvh', `${height}px`)
      style.setProperty('--vv-top', `${top}px`)
      for (const fn of [...viewportSubs]) fn()
      quietTicks = 0
    } else {
      quietTicks += 1
    }
    // 键盘（据测）还弹着 → 让看门狗盯着：它可能**再也没有任何事件**来告诉我们它收起了。
    if (keyboardUp.value) startWatchdog()
  }

  /**
   * 事件之后再补测几拍（键盘有动画，最后一帧常常晚于最后一发事件）。
   * 连发信号时重排这一串，不叠着跑。
   */
  function scheduleSettle() {
    for (const timer of settleTimers) window.clearTimeout(timer)
    settleTimers = SETTLE_DELAYS.map((delay) => window.setTimeout(syncViewport, delay))
  }

  /** 视口信号：当场量一次，再补几拍 */
  function onViewportSignal() {
    syncViewport()
    scheduleSettle()
  }

  /**
   * 看门狗：键盘弹着（或刚弹过）时按 WATCHDOG_MS 实测一次。
   *
   * 【为什么必须有它】收键盘这条路，有的引擎**一件事都不派发**：安卓 Firefox 既不 resize
   * 窗口、也不发 `visualViewport` 的 resize / scroll（实测复现：可见高度 461、offsetTop 398
   * 一直留着不动，`--vvh` / `--vv-top` 就此冻在键盘弹着那一刻）。没有轮询就没有任何机会知道
   * 「现在其实已经全屏了」。读数一旦不成立，这里跑的那次 syncViewport 会当场纠正。
   *
   * 退出条件：键盘测不到了、焦点也不在输入框里、且连续几拍读数都没动 —— 三条同时成立才停，
   * 免得留一个空转的定时器；下一次信号（或 focusin）会重新拉起。
   */
  function startWatchdog() {
    if (watchdog) return
    quietTicks = 0
    watchdog = window.setInterval(() => {
      syncViewport()
      if (!keyboardUp.value && !isEditable(document.activeElement) && quietTicks >= WATCHDOG_QUIET_TICKS) {
        stopWatchdog()
      }
    }, WATCHDOG_MS)
  }

  function stopWatchdog() {
    if (!watchdog) return
    window.clearInterval(watchdog)
    watchdog = 0
    quietTicks = 0
  }

  /**
   * 焦点进出输入框：键盘多半要跟着开 / 收。这里也补几拍 —— 有些引擎在这一下里同样不派发
   * 任何视口事件，只能靠「焦点动了」这个必然会来的信号先量一遍。
   */
  function onEditableFocusChange(event) {
    if (!isEditable(event.target)) return
    if (event.type === 'focusin') startWatchdog()
    scheduleSettle()
  }

  function start() {
    if (listening) return
    listening = true
    document.addEventListener('touchstart', onTouchStart, true)
    document.addEventListener('touchmove', onTouchMove, true)
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    // 必须在捕获阶段：Monaco 的监听挂在 .view-lines 自己身上，冒泡阶段就晚了
    document.addEventListener(MONACO_GESTURE_TAP, onMonacoGestureTap, true)
    document.addEventListener('focusin', onEditableFocusChange, true)
    document.addEventListener('focusout', onEditableFocusChange, true)
    window.addEventListener('resize', onViewportSignal)
    window.addEventListener('orientationchange', onViewportSignal)
    window.visualViewport?.addEventListener('resize', onViewportSignal)
    window.visualViewport?.addEventListener('scroll', onViewportSignal)
    syncViewport()
  }

  function stop() {
    if (!listening) return
    listening = false
    document.removeEventListener('touchstart', onTouchStart, true)
    document.removeEventListener('touchmove', onTouchMove, true)
    document.removeEventListener('mousedown', onMouseDown, true)
    document.removeEventListener('focusin', onFocusIn, true)
    document.removeEventListener(MONACO_GESTURE_TAP, onMonacoGestureTap, true)
    document.removeEventListener('focusin', onEditableFocusChange, true)
    document.removeEventListener('focusout', onEditableFocusChange, true)
    window.removeEventListener('resize', onViewportSignal)
    window.removeEventListener('orientationchange', onViewportSignal)
    window.visualViewport?.removeEventListener('resize', onViewportSignal)
    window.visualViewport?.removeEventListener('scroll', onViewportSignal)
    for (const timer of settleTimers) window.clearTimeout(timer)
    settleTimers = []
    stopWatchdog()
    // 切回精确指针（fine）时彻底复位，防止残留 --vvh / --vv-top 或打字态污染桌面端
    keyboardUp.value = false
    keyboardShown = false
    shortViewport.value = false
    lastVvh = -1
    lastVvTop = -1
    const style = document.documentElement.style
    style.removeProperty('--vvh')
    style.removeProperty('--vv-top')
  }

  let stopInputWatch = null
  onMounted(() => {
    // 混合设备（触屏笔记本 / 平板插拔外接键鼠）：跟随 shellSettings.js 的 inputMode 实时启停
    stopInputWatch = watch(
      active,
      (isCoarse) => {
        if (isCoarse) start()
        else stop()
      },
      { immediate: true },
    )
  })
  onBeforeUnmount(() => {
    stopInputWatch?.()
    stopInputWatch = null
    stop()
  })

  return { active, shortViewport, keyboardUp, viewportHeight }
}