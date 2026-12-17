<script setup>
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { isHoverable } from '../services/hoverCapability.js'
import { appViewportBox } from '../composables/useMobileKeyboard.js'

/**
 * 轻量提示框：包住触发元素，悬停 / 键盘聚焦后在它正上方弹一枚无边框的深色气泡。
 *
 * 为什么不用原生 title（2026-10-24 晚，用户要求）：原生提示框带一圈灰色实体边框、
 * 底色跟着系统走，在深色界面里像一块贴上去的系统控件；而且位置由浏览器决定，
 * 经常偏到触发元素左侧。这里自己画：与右键菜单同族的玻璃浮层 + 水平居中于触发元素
 * （2026-11-21 用户要求「参考右键菜单的样式」后，材质改为 --menu-* 那套）。
 *
 * 为什么 Teleport 到 body：评测样例面板 .cases 是 overflow-y: auto，气泡留在卡片里
 * 会被滚动容器裁掉；挂到 body 才能真浮起来。
 *
 * 定位匣取 `appViewportBox()`（与 usePopoverLayer / 应用层同一口径，理由见那里）：软键盘弹起时
 * window.innerHeight 不变，拿它当匣会让气泡停到键盘底下。默认在上方，上方放不下就翻到下方，
 * 左右夹进视口。要换方向的场合传 `placement`：'bottom'（气泡该往下弹）、'left' / 'right'
 * （贴边的竖排工具条，气泡朝远离那条边的方向展开），见那个 prop 的注释。
 *
 * 【触屏不弹】（2026-11-09，用户报「触屏点击运行单个样例的按钮之后，会出现一个悬浮的提示」）
 * 手指抬起之后浏览器会补一串**兼容鼠标事件**，mouseover / mouseenter 都在其中 —— 于是轻点
 * 一下 ▶ 就被当成「悬停」，排出 300ms 后的气泡，而它要一直挂到下一次按下别处才被
 * pointerdown 收掉。触屏上压根没有「悬停」这个动作，这枚气泡永远不是用户要的。
 * 判据是 services/hoverCapability.js 的 `isHoverable()` —— 与 `<html>` 上的 `is-hoverable`
 * 同一个值：手指按下当刻为假、真鼠标划过又回真。
 * ⚠️ 别换成 `matchMedia('(hover: hover)')`：设备级判据挡不住「触屏本 / 手机开桌面版」
 * 上补出来的那串鼠标事件，理由见那个文件头。也**别把键盘那条一起挡掉**：它由
 * `:focus-visible` 把关（触屏轻点不会命中），是纯粹的无障碍通路。
 * 【排定之后再确认一次】（2026-11-10，用户要求「触屏手势点击之后不要出现 hover 悬浮残留」）
 * 定时器排下去之后，能撤掉它的只有 `hide()` —— 而 `hide()` 只在两种时候被调到：手指落在
 * **触发体自己**身上（模板上那条 pointerdown），或者气泡已经显示着（window 那条捕获监听
 * 才挂着）。所以「鼠标停在按钮上、手指点在别处」理论上能把定时器留到点：300ms 后气泡照样
 * 从这只按钮上方冒出来，看上去就是「刚点完屏幕就多了一枚悬停提示」。
 * 实测（Chrome，混合设备模拟）这条路目前走不通 —— 手指按下后浏览器会把虚拟鼠标挪到触点，
 * 顺带在触发体上补一发 mouseleave、把定时器清了。但那是浏览器的情分，不是我们的约定
 * （Safari / 安卓补不补那串 compat 事件向来说不准）。所以回调里自己再读一次
 * `isHoverable()`，成本为零。键盘那条直接调 `show()`，不经过这个定时器，不受影响。
 * 【配色跟菜单走】底色 / 字色 / 投影 / 毛玻璃全由 --tooltip-* 令牌给（styles/base.css 里
 * 已别名到 --menu-*）：深浅两色与右键菜单同一族，玻璃面 + 多层影 + 无描边。
 * 别在组件里写死颜色，也别单独给提示框调一套色值 —— 这个组件同时被评测面板、
 * 样例卡片、编辑器页签等好几处用。
 */
const props = defineProps({
  text: { type: String, default: '' },
  /** 悬停多久才弹（毫秒）。键盘聚焦立即弹，不受它影响 */
  delay: { type: Number, default: 300 },
  /** 与触发元素、视口边缘的间隙 */
  gap: { type: Number, default: 8 },
  /**
   * 优先弹在哪一侧：'top'（默认）、'bottom'、'left'、'right'。放不下时才翻到对侧。
   * 纵向空间要留给下方内容时用 bottom（分项标签轨末尾的「+」）；贴边的竖排工具条
   * （如折叠评测岛）用 left / right，让气泡朝编辑区那一侧展开，不压住岛自己的内容。
   */
  placement: {
    type: String,
    default: 'top',
    validator: (v) => ['top', 'bottom', 'left', 'right'].includes(v),
  },
  /**
   * 内容是「一段输入 / 代码」而不是一句说明：等宽、左对齐、保留换行、放宽到 320px。
   * 走这条就不要塞整句话进去了 —— `.app-tip` 的居中排版对多行文本很难看。
   * 多行时行数别超过 6：气泡是浮层，太高会盖住底下正在看的东西。
   */
  code: { type: Boolean, default: false },
})

const trigger = ref(null)
const bubble = ref(null)
const visible = ref(false)
// 量到尺寸之前不显形，否则会先在左上角闪一下再跳到触发元素上方
const ready = ref(false)
const position = ref({ left: '0px', top: '0px' })
const supportsPopover =
  typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover')

let timer = null
let listening = false

function clearTimer() {
  if (timer === null) return
  window.clearTimeout(timer)
  timer = null
}

async function place() {
  await nextTick()
  const el = bubble.value
  const anchor = trigger.value
  if (!el || !anchor) return
  // 使用原生 Top Layer Popover（manual）：既能永远浮在原生 <dialog> Top Layer 之上，
  // 又不会误关已打开的 auto popover 或菜单；不支持的浏览器自动退回 fixed + z-index。
  if (supportsPopover && typeof el.showPopover === 'function') {
    try {
      if (!el.matches(':popover-open')) el.showPopover()
    } catch {
      /* 节点尚未连入文档时忽略，退回 fixed 层叠 */
    }
  }
  const a = anchor.getBoundingClientRect()
  const b = el.getBoundingClientRect()
  const box = appViewportBox()
  let left
  let top
  if (props.placement === 'left' || props.placement === 'right') {
    // 侧向：垂直居中于触发元素；朝该侧放不下时翻到另一侧，再夹进视口
    top = a.top + a.height / 2 - b.height / 2
    if (props.placement === 'left') {
      left = a.left - b.width - props.gap
      if (left < box.left + props.gap) left = a.right + props.gap
    } else {
      left = a.right + props.gap
      if (left + b.width > box.right - props.gap) left = a.left - b.width - props.gap
    }
    left = Math.max(box.left + props.gap, Math.min(left, box.right - b.width - props.gap))
  } else {
    left = Math.max(
      box.left + props.gap,
      Math.min(a.left + a.width / 2 - b.width / 2, box.right - b.width - props.gap),
    )
    if (props.placement === 'bottom') {
      // 优先下方：越过触发元素下沿一个 gap
      top = a.bottom + props.gap
      // 下方装不下（贴着页脚 / 视口底）再翻上去
      if (top + b.height > box.bottom - props.gap) top = a.top - b.height - props.gap
    } else {
      top = a.top - b.height - props.gap
      if (top < box.top + props.gap) top = a.bottom + props.gap
    }
  }
  top = Math.max(box.top + props.gap, Math.min(top, box.bottom - b.height - props.gap))
  position.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` }
  ready.value = true
}

function onKeyDown(event) {
  // WCAG 1.4.13（Dismissible）：悬停或聚焦触发的提示必须允许按 Esc 立即关闭而不移动焦点
  if (event.key === 'Escape') hide()
}

function attachWindowListeners() {
  if (listening) return
  listening = true
  // 滚动用捕获：内部滚动容器（.cases / 编辑器）滚动时也要收，scroll 不冒泡
  window.addEventListener('scroll', hide, true)
  window.addEventListener('resize', hide)
  window.addEventListener('blur', hide)
  window.addEventListener('pointerdown', hide, true)
  window.addEventListener('keydown', onKeyDown, true)
}

function detachWindowListeners() {
  if (!listening) return
  listening = false
  window.removeEventListener('scroll', hide, true)
  window.removeEventListener('resize', hide)
  window.removeEventListener('blur', hide)
  window.removeEventListener('pointerdown', hide, true)
  window.removeEventListener('keydown', onKeyDown, true)
}

function show() {
  if (!props.text || visible.value) return
  clearTimer()
  visible.value = true
  ready.value = false
  attachWindowListeners()
  place()
}

function scheduleShow() {
  if (!props.text || visible.value) return
  // 悬停这条路要「此刻真的能悬停」：触屏轻点补出来的 mouseenter 不算（见文件头那条）
  if (!isHoverable()) return
  clearTimer()
  timer = window.setTimeout(() => {
    timer = null
    // 到点前这 300ms 里手指可能刚按过：那一刻悬停能力已关，此时再弹就是「点完冒出提示」。
    // 与进 scheduleShow 那条同源，只是把判据挪到真正要显形的一刻（见文件头那段）。
    if (!isHoverable()) return
    show()
  }, props.delay)
}

function hide() {
  clearTimer()
  if (!visible.value) return
  const el = bubble.value
  if (supportsPopover && el && typeof el.hidePopover === 'function') {
    try {
      if (el.matches(':popover-open')) el.hidePopover()
    } catch {
      /* 已关闭或已卸载时忽略 */
    }
  }
  visible.value = false
  ready.value = false
  detachWindowListeners()
}

function onFocusIn(event) {
  // 只认键盘聚焦：鼠标点进来也会触发 focusin，但那一下通常紧接着要执行动作，
  // 弹提示反而碍事。:focus-visible 只在键盘（或程序化）聚焦时为真。
  if (event.target instanceof Element && event.target.matches(':focus-visible')) show()
}

onBeforeUnmount(() => {
  clearTimer()
  detachWindowListeners()
})
</script>

<template>
  <span
    ref="trigger"
    class="app-tip__trigger"
    @mouseenter="scheduleShow"
    @mouseleave="hide"
    @focusin="onFocusIn"
    @focusout="hide"
    @pointerdown="hide"
  >
    <slot />
    <Teleport to="body">
      <div
        v-if="visible"
        ref="bubble"
        popover="manual"
        class="app-tip"
        :class="{ 'is-ready': ready, 'app-tip--code': code }"
        :style="position"
        role="tooltip"
      >
        {{ text }}
      </div>
    </Teleport>
  </span>
</template>

<style scoped>
.app-tip__trigger {
  display: inline-flex;
}

.app-tip {
  position: fixed;
  inset: auto;
  margin: 0;
  border: none;
  z-index: 160;
  /* 气泡只是说明书，不该挡住底下的任何点击（尤其是触发元素自己） */
  pointer-events: none;
  max-width: min(260px, calc(100vw - 16px));
  /* 形状与字号跟右键菜单走同一把尺（--menu-scale），读起来是同一族浮层 */
  padding: 5px 9px;
  border-radius: calc(6px * var(--menu-scale));
  font-size: 12px;
  line-height: 1.4;
  letter-spacing: 0.01em;
  text-align: center;
  color: var(--tooltip-text);
  background: var(--tooltip-bg);
  box-shadow: var(--tooltip-shadow);
  backdrop-filter: var(--tooltip-backdrop);
  opacity: 0;
  transition: opacity 130ms var(--ease-fade);
  overflow-wrap: break-word;
}

@media (prefers-reduced-motion: no-preference) {
  .app-tip {
    transform: translateY(2px);
    transition: opacity 130ms var(--ease-fade), transform 140ms var(--ease-motion);
  }
}

.app-tip.is-ready {
  opacity: 1;
  transform: translateY(0);
}

/* 代码 / 输入预览（`code` prop）：等宽、左对齐、吃换行，横向放宽到 320。
   行宽与行数由调用方（caseSummary 的 caseInputPreview）先截断，这里只兜住「万一还是太宽」
   —— `overflow-wrap: anywhere` 让超长无空格串就地折行，而不是把气泡撑出屏幕。 */
.app-tip--code {
  max-width: min(320px, calc(100vw - 16px));
  padding: 6px 10px;
  font-family: var(--mono-font);
  font-size: 11px;
  line-height: 1.5;
  letter-spacing: 0;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
