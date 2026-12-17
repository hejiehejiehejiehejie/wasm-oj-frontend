<script setup>
/**
 * 一条样例的正文（分项标签 / 评测岛专用）：input / Expected 两个框 + Actual 输出块。
 *
 * 【为什么与卡片流分成两份】2026-11-20 用户要求卡片流保持原来的外观，而分项视图
 * 这一轮改成了「无壳代码面 + 行号槽 + 中文列头」；两者的排版语言已经不同（列头、内边距、
 * 行号、占位提示），再塞进一个组件的 v-if 分支只会到处都是条件。于是就地分家：
 *   · 卡片流 → TestCaseBody.vue（原版，逐像素未动）
 *   · 分项标签 / 评测岛 → 本文件（2026-11-20 的新版面）
 * 差异染色、超长截断、高度自适应这些逻辑两边仍各自继承同一份 services / composables，
 * 行为不会分叉；改「怎么算」请改 services，改「怎么长」才分别动这两个组件。
 *
 * 【它自己不知道的事】判定色（AC 绿 / WA 红）以前由卡片根节点的 `[data-status]` 兜下来，
 * 拆开之后卡片管不到里面了，于是把状态挂在本组件根节点上（`.card__body[data-status]`），
 * 让 `.out` 的那三条配色规则跟着正文走 —— 而不是在卡片里用 `:deep(.out)` 远程改别人的字色。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ContextMenu from './ContextMenu.vue'
import { locale, t } from '../i18n/index.js'
import { useOverlayScrollbar } from '../composables/useOverlayScrollbar.js'
import { px, uiScale } from '../composables/useUiScale.js'
import { DEFAULT_CHECKER_ID } from '../services/checkers.js'
import { editorSettings } from '../services/editorSettings.js'
import { caseStampCode, caseStampTone, caseTimingText } from '../services/caseSummary.js'
import { notify } from '../services/notifications.js'
import { diffOutput, markSegments } from '../services/outputDiff.js'

const props = defineProps({
  testCase: { type: Object, required: true },
  /**
   * 正在运行：整块正文锁定（两个框不可编辑、Actual 上那两颗动作钮按下不响）。
   * 名字与卡片头栏那个 locked 同源，由外壳透传。
   */
  locked: Boolean,
  /**
   * 宽松档（2026-11-19，分项视图用）：代码面的高度上限从 320 放宽到 480。
   *
   * 卡片流里每张卡都要给下一条留位置，320 是「一屏能扫过好几条」的取舍；分项视图同一时刻
   * 只有一份正文、纵向空间全归它，再卡 320 就白白浪费半屏、还要在框里滚。
   * 上限本身仍是必须的：样例动辄几万字符，不封顶会把「运行全部」挤出可视区。
   * 只放宽上限、**不改 min-height**：短样例在两种布局里仍然是同一个 76px 的起跳高度。
   */
  roomy: Boolean,
  /**
   * 工作台档（2026-11-20 方案一，底部横跨的评测岛）：三列并排、满高、贴边，
   * 不再有固定高度的小框。字号 / 标签语言 / ACTUAL 的显隐都跟着这一档走。
   */
  workbench: Boolean,
  /**
   * 栈式工作台（2026-12-06）：工作台还在，但岛宽不够三列并排（约 720px 以下）——
   * 输入 / 期望 / 实际改上下排布，每块保底 10rem（160px）高，岛矮时整块正文自己滚。
   * 与 `workbench` 同时为真时才生效；三列竖缝在栈式里没有意义，整块摘掉。
   */
  stacked: Boolean,
  /**
   * 纵向停靠档（2026-11-20 方案二，左右停靠的评测岛）：上「输入」全宽 45%、
   * 下「期望 | 实际」并排 55%，每个字段满铺剩余高度、自己滚动。
   * 它和工作台共用「无圆角、无固定高度、1px 细线分栏」这套语汇，但网格方向相反 ——
   * 一个横着切三列，一个竖着切两段。窄到 340px 以下回退三行叠放（见样式里的容器查询）。
   */
  vertical: Boolean,
  /**
   * Bento 内胆（2026-11-20 用户要求）：侧栏的分项标签视图沿用纵向岛的正文布局 ——
   * 输入全宽在上、「期望 | 实际」并排在下的三个圆角槽位，满高、各自滚动。
   * 与 `vertical` 的样式完全共用（同一个 is-vertical 类）；区别只在壳 ——
   * 侧栏不再有 36px 状态行，单条结论改由 ACTUAL 列头承担（见下面的 v-if）。
   */
  bento: Boolean,
  /**
   * 电脑窄屏底部面板横向 2~3 列排布（LAYOUT_SPEC §3.3）：
   * 输入 / 你的输出 / 预期输出并排；无预期输出时自动降级为 2 列（并提供快捷入口展开预期列），
   * 极窄容器通过 @container 自动降级为 2 列或纵向单列防挤压。
   */
  narrowHorizontal: Boolean,
})

// 正文直接改用例对象本身：用例记录活在 App 的 `testCases` 里，
// 每个字段一条双向绑定就够了，不需要 emit 回写。
function field(name) {
  return computed({
    get: () => props.testCase[name],
    set: (value) => {
      props.testCase[name] = value
      if (props.testCase.status !== 'idle' && props.testCase.status !== 'running') {
        props.testCase.stale = true
      }
    },
  })
}

const input = field('input')
const expectedOutput = field('expectedOutput')

// ---------- 超长样例：截断显示 ----------
// 超长样例有两重问题：① 用户根本看不过来；② 每敲一个字符都要让整段文本重新排版
// （实测 10 万 3.5ms / 100 万 37ms / 200 万 75ms）。
// 所以超过阈值就把**显示**切成「开头一段 + 省略行」，真值一个字节都不动。
// 框里仍然可以编辑，但只能改省略行之前的那一段；省略行本身是省略段的化身 ——
// 它在，省略段就原样拼回真值；它被删掉（含整段全选粘贴覆盖），省略段跟着一起走。
// 复制不受影响：选区里带上省略行（Ctrl+A 就会带上）就等于连省略段一起选中，直接给完整内容。
const IO_PREVIEW_TRIGGER = 6000
const IO_PREVIEW_CHARS = 4000
// 省略行的**全部内容就是一个省略号**（2026-09-29 改）：具体省略了多少由框下面那行说明，
// 框内再重复一遍数字是噪音，而且这行在框里本来就要滚动才看得见。
// 两个常量都依赖固定字面量，所以不能进消息表（见 messages/tests.js 的文件头）：
//   SEED —— commitEdit 靠 indexOf 定位省略行在哪；KEY —— onLongCopy 判定「选区里有没有它」。
// ⚠️ 代价要知道：形如「空行 + ……」的样例内容会被误判成省略行（旧文案 `…… 以下省略 ` 更长、更不易撞）。
// 竞程题目的输入里出现这种组合的概率极低，但**改这两个字面量前先把 commitEdit 的三个分支再读一遍**。
const MARKER_SEED = '\n\n……'
const MARKER_KEY = '……'

const inputId = computed(() => `case-${props.testCase.id}-input`)
const expectedId = computed(() => `case-${props.testCase.id}-expected`)

const isLong = (value) => typeof value === 'string' && value.length > IO_PREVIEW_TRIGGER

const fmt = (n) => n.toLocaleString(locale.value)

// 预览保留的那一段：在 IO_PREVIEW_CHARS 处退到最后一个换行 —— 否则样例里最后一个数会被
// 截成半截，看着像数据本身就是错的。整份样例只有一行时退无可退（lastIndexOf 为 -1），硬切。
function previewBody(value) {
  const head = value.slice(0, IO_PREVIEW_CHARS)
  const cut = head.lastIndexOf('\n')
  return cut > 0 ? head.slice(0, cut) : head
}

const inputLong = computed(() => isLong(props.testCase.input))
const expectedLong = computed(() => isLong(props.testCase.expectedOutput))

// 省略段的长度。**在「进入长文本」那一刻定下来就冻结**，不随后续编辑重算。
// 预览段是按「4000 字符内最后一个换行」收尾的，边界要是每敲一下都重算，收尾位置就跟着挪，
// 用户会看到文字随着自己打字凭空消失或冒出来。
// 但**掉出长文本时必须归零**：用户把可编辑段删光后真值只剩原来那截尾巴（4505 字符，不算长），
// 冻结值留着的话，界面会摆着一句「还有 4,505 个字符未显示」而其实一个字符都没少。
//
// ⚠️ 分项视图（同一份 DOM 换 :test-case）把「用例对象只造一次」这个前提打破了：
// 长 → 长地换成另一条用例时，下面那两个 watch 判据（inputLong / expectedLong）全程为 true、
// 一次都不会触发，冻结值就会是上一条用例的。所以换对象时由 syncCaseState 强制重算一遍。
const inputHidden = ref(0)
const expectedHidden = ref(0)

const hiddenOf = (value) => (isLong(value) ? value.length - previewBody(value).length : 0)

// 只在「长 ↔ 不长」的那一次跳变上重算；长文本内部的打字不触发，收尾位置因此不会漂。
watch(
  inputLong,
  (long) => {
    inputHidden.value = long ? hiddenOf(props.testCase.input) : 0
  },
  { immediate: true },
)
watch(
  expectedLong,
  (long) => {
    expectedHidden.value = long ? hiddenOf(props.testCase.expectedOutput) : 0
  },
  { immediate: true },
)

// 框里显示的那一份：长文本 = 可编辑段 + 省略行；否则就是完整内容。
function displayOf(fullRef, longRef, hiddenRef) {
  return computed(() => {
    const value = fullRef.value
    const hidden = hiddenRef.value
    // hidden 比真值还长只可能出现在「刚被整段换掉、冻结值还没跟上」的那一帧，此时宁可显示全文
    if (!longRef.value || hidden <= 0 || value.length < hidden) return value
    return value.slice(0, value.length - hidden) + MARKER_SEED
  })
}

const inputDisplay = displayOf(input, inputLong, inputHidden)
const expectedDisplay = displayOf(expectedOutput, expectedLong, expectedHidden)

// 把框里的文本还原成真值。
// **省略行是省略段的化身**：它在，省略段就原样接回；它不在了，省略段跟着一起走。
// 后者不是洁癖 —— 按「取省略行之前的部分 + 原尾部」写的话，用户全选粘一份新样例进来时
// （选区含省略行，被一起覆盖），旧的几千个字符会被悄悄缀在新内容后面（实测粘 12 个字符
// 得到 4517 个字符），而且框里看不出来。反过来，用户只删掉省略行里的一两个字时也会连
// 省略段一起丢，这是刻意选的：与「选中省略号就等于选中被省略的那段内容」是同一个心智模型。
function commitEdit(fullRef, hiddenRef, raw) {
  const hidden = hiddenRef.value
  if (hidden <= 0) {
    fullRef.value = raw
    return
  }
  const at = raw.indexOf(MARKER_SEED)
  if (at < 0) {
    fullRef.value = raw
    // 内容整段换了，省略量得按新内容重算：继续用旧数字切会切出一份新旧参半的显示文本。
    // （inputLong 由 true 到 true 不触发上面那个 watch，只能在这儿补一脚。）
    hiddenRef.value = hiddenOf(raw)
    return
  }
  fullRef.value = raw.slice(0, at) + fullRef.value.slice(fullRef.value.length - hidden)
}

const inputModel = computed({
  get: () => inputDisplay.value,
  set: (raw) => commitEdit(input, inputHidden, raw),
})
const expectedModel = computed({
  get: () => expectedDisplay.value,
  set: (raw) => commitEdit(expectedOutput, expectedHidden, raw),
})

// 输入 / 期望输出框的高度随内容自适应：最多长到 MAX_IO_HEIGHT，超出后框内滚动。
// MAX_IO_HEIGHT 是「设计 px」：scrollHeight 是真实 px（吃根字号），所以上限必须用 px()
// 乘上缩放比例，否则 125% 下会在内容还没占满时就提前出滚动条。
const MAX_IO_HEIGHT = 320
// 分项视图的上限（见 props.roomy）。三处共用这一个 computed：高度自适应、期望侧只读视图的
// 内联 max-height、以及下面那条 CSS 里 .out 的上限（走根节点的 data-roomy）。
const maxIOHeight = computed(() => (props.roomy ? 480 : MAX_IO_HEIGHT))
const inputEl = ref(null)
const expectedEl = ref(null)

// 「框里装不下」有两种成因，但**只有 ① 才算「真少了东西」、才配得上任何标记**：
//   ① 被截断（> IO_PREVIEW_TRIGGER）—— 框里根本没有这部分字符（`xxxHidden > 0`），
//      底边换虚线 + 一行「还有 N 个字符未显示 + 复制全部」，两样都是能操作的信息；
//   ② 只是超出框高 —— 字符一个不少、拖滚动条就能看到全部。这一步是浏览器本来的行为，
//      再画什么都是噪音：提示行 2026-09-29 第四次拍板删掉（原话「这不是废话吗？纯溢出态
//      就是没显示全，但是滚动就可以看到所有的」），底边虚线同日第五次拍板删掉。
// 所以 ② 现在**没有任何视觉标记**，只剩 `overflowY: auto` 自带的那根滚动条 —— 那根是浏览器的，
// 不是我们加的。下面这个函数因此不再向 Vue 报告溢出状态，纯粹摆盒子。
function autoGrow(el) {
  if (!el) return
  // 栈式工作台（2026-12-06 四报「滚动条为什么在输入框之内、不在岛上」）：这里反过来 ——
  // 卡片跟着内容长，整块正文才滚。只给框设 `min-height`（内容高，封顶 maxIOHeight），
  // 不留内联 height：岛富余时 flex 还能把它拉高；超过封顶才回到框内滚。
  // 好处是典型样例（几行到二十几行）根本不会长出框内滚动条，轮子压在输入框上滚的
  // 也就是岛本身 —— 一个滚动轴，条在岛右缘。
  if (props.workbench && props.stacked) {
    el.style.height = ''
    el.style.minHeight = ''
    if (!el.scrollHeight) return
    const cs = getComputedStyle(el)
    const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
    const full = el.scrollHeight + border
    const cap = px(maxIOHeight.value)
    if (full > cap) {
      // 封顶之后换成定高 + 框内滚：光设 min-height 是封不住的 —— 交叉轴上它会被
      // 拉得和缓冲区一样高（实测 60 行输入把卡片撑到 1124px）
      el.style.height = `${cap}px`
      el.style.overflowY = 'auto'
    } else {
      el.style.minHeight = `${full}px`
      el.style.overflowY = 'hidden'
    }
    return
  }
  // 工作台档的高度由三列分栏接管（height: 100%），框内自己滚动。
  // 纵向停靠档同理：两块上半 / 下半分栏各自定高，内联高度必须清掉，
  // 否则切回卡片流时那个值会留在元素上，把自适应高度锁死。
  if (props.workbench || props.vertical || props.bento || props.narrowHorizontal) {
    el.style.height = ''
    el.style.minHeight = ''
    el.style.overflowY = ''
    return
  }
  // 面板所在页签没打开时（display: none）scrollHeight 为 0，此时不动高度，
  // 切到该页签时由下面的 ResizeObserver 重算。
  // （折叠不再是 display: none 了 —— 2026-10-06 起走 .card__fold 的行高动画，
  //   折叠态只是被裁到 0 高，元素仍在布局里，scrollHeight 照旧量得到。）
  if (!el.scrollHeight) return
  const cs = getComputedStyle(el)
  const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
  el.style.minHeight = ''
  el.style.height = 'auto'
  const full = el.scrollHeight + border
  const cap = px(maxIOHeight.value)
  el.style.height = `${Math.min(full, cap)}px`
  el.style.overflowY = full > cap ? 'auto' : 'hidden'
}

/**
 * 把两个框的高度重新量一遍。**所有触发点都走这一条**（外壳通过 ref 调的也是它）。
 *
 * 2026-11-19：触发方式从「watch 里 nextTick(growAll)」统一改成 `{ flush: 'post' }`。
 * 分项视图切 Tab 时同一份 DOM 换 `testCase`，元素上留着的内联 height 还是上一条用例的 ——
 * 若等到下一个 tick 才量，浏览器已经拿旧高度画过一帧（短样例从 76px 起跳的那种闪），
 * post 队列在 patch 之后、绘制之前跑完，就不会有这一帧。
 */
function syncHeight() {
  autoGrow(inputEl.value)
  autoGrow(expectedEl.value)
}

// 监听的是「渲染出来的那一份」：内容越过阈值时显示文本会从完整内容整段换成截断预览
// （再退回来也一样），高度必须跟着重算 —— 光看 testCase 上的字段是接不到这次变化的。
watch([inputModel, expectedModel], syncHeight, { flush: 'post' })
// 全局缩放变化：字号与上限一起变，已经写死的高度要重算一遍
watch(uiScale, syncHeight, { flush: 'post' })
// 换档（三列 ⇄ 栈式）会换一套高度口径：一边是框内滚、一边是卡片跟内容长再让岛滚，
// 内联 height / min-height 必须重算，否则切过去会留着上一档的值
watch(() => props.stacked, syncHeight, { flush: 'post' })

// 正文所在的面板（统一侧边栏的「评测样例」页签）默认是 display: none，
// onMounted 那一刻 scrollHeight 为 0，autoGrow 会直接跳过；之后切到该页签时
// 没有任何重算时机，输入框就会一直塌成一行。ResizeObserver 能接住「从不可见变为可见」
// （宽度 0 → 有值）以及面板宽度变化，只在宽度变大时重算 —— 宽度不受我们自己设的
// height 影响，不会形成回调环。
let growObserver = null
let lastGrownWidth = 0
onMounted(() => {
  syncHeight()
  growObserver = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width ?? 0
    if (width === lastGrownWidth) return
    lastGrownWidth = width
    if (width > 0) syncHeight()
  })
  if (inputEl.value) growObserver.observe(inputEl.value)
})
onBeforeUnmount(() => growObserver?.disconnect())

/**
 * 系统说明（detail）：评测补的，不是程序自己打的输出 —— CE / TLE / MLE / RE / ERR 都算。
 * 它不占行号槽，统一 12px / 1.5，颜色跟判定结果走（见 CSS 的 data-tone）；
 * 没有对应判定时（运行中 / 空闲 / 结论过期）与「输出为空」同灰（--io-empty）。
 */
const systemDetail = computed(() => String(props.testCase.detail ?? '').trim())

/** 说明行的语义档：直接沿用徽标 / 状态点的那一套，不另造色 */
const detailTone = computed(() =>
  props.testCase.status === 'running' ? '' : caseStampTone(props.testCase),
)

/** 框里渲染的正文只有 stdout，决定行号与截断 */
const outputText = computed(() => {
  const { actualOutput } = props.testCase
  return [actualOutput].filter((part) => part && part.trim()).join('\n')
})

/** 「复制输出」仍带上系统说明：用户复制的是框里看到的全部内容 */
const fullOutputText = computed(() => {
  const { actualOutput, detail } = props.testCase
  return [actualOutput, detail].filter((part) => part && part.trim()).join('\n')
})

/** 有可显示的内容（正文或系统说明）：占位提示只在两者都空时出现 */
const hasOutput = computed(() => Boolean(outputText.value || systemDetail.value))

// 「没跑过」与「跑了但没输出」必须是两种长相：前者整块 ACTUAL 不渲染（空框里写
// 「尚未运行」既像输出为空、又白占一块地方）；后者在框里明说「输出为空」。
// 运行中即使还没有本轮输出也留着框 —— 收掉会让卡片在点运行的一瞬间塌一截，
// 正是 App.vue 的 resetCase 里那条「不清上一轮输出」修掉的闪烁。
//
// 工作台档例外（2026-11-20 方案一）：三列必须**恒定**并排，否则没跑时只剩两列、
// 一开跑又变成三列，正文宽度会横跳。所以 idle 也渲染第三列，只是框里写一句
// 「运行后在此显示输出」。
const showActual = computed(
  () => props.workbench || props.narrowHorizontal || props.testCase.status !== 'idle',
)
const actualPlaceholder = computed(() => {
  if (props.testCase.status === 'running') return t('tests.card.running')
  if ((props.workbench || props.narrowHorizontal) && props.testCase.status === 'idle') {
    return t('tests.card.outputIdle')
  }
  return t('tests.card.emptyOutput')
})

/**
 * ACTUAL 列头左侧的运行耗时（`0.4 ms`）。
 * 2026-11-21 用户要求：判定码（AC / WA / 待运行）从这里去掉，只留运行时间；
 * 没跑过时没有耗时，整格不渲染。
 */
const timingText = computed(() => caseTimingText(props.testCase))

/**
 * 工作台「实际输出」槽位的语义档（2026-11-21）：只有 WA / TLE / MLE / CE / RE / ERR
 * 这几档会把槽位描边轻染成语义色，AC 与未运行保持中性灰 —— 出错时目光能立刻落到
 * 第三块槽位上，又不至于让通过态也花花绿绿。
 */
const actualTone = computed(() => caseStampTone(props.testCase))

// 实际输出也是同一套：超长就只显示开头一段 + 省略行。它天生只读（是个 <pre>），
// 所以不用像上面两个输入框那样维护「可编辑段」的边界，现算就行。
const outputView = computed(() => {
  const text = outputText.value
  if (!isLong(text)) return { long: false, text, hidden: '' }
  const body = previewBody(text)
  return { long: true, text: `${body}${MARKER_SEED}`, hidden: fmt(text.length - body.length) }
})

// ---------- 差异染色（2026-11-09 加；当晚改版：只改字色、两侧各标各的）----------
// 判定口径在 services/checkers.js，差异本身在 services/outputDiff.js，这里只负责显示。
// `checker` 跟着**这一轮结果**走（runner 的 evaluateCase 写在补丁里）：用户在跑完之后去设置里
// 换了档，不能把上一轮 WA 的差异改写成另一种口径 —— 那会让人以为「刚才其实是这里错了」。
const checkerId = computed(() => props.testCase.checker || DEFAULT_CHECKER_ID)

/**
 * WA 时算一次差异；AC / 运行中 / 没跑过都不算。
 * 返回 `{ got, want }`：`got` 落在 ACTUAL 原文上，`want` 落在 EXPECTED 原文上。
 * 两侧各有各的颜色，所以「实际少了内容」不再需要往实际侧硬塞一个标记 ——
 * 它落在期望侧那一段上，而那里本来就有字可染色。
 *
 * **总开关**（设置 › 评测 › 差异高亮，`cp.editorSettings.diffHighlights`，2026-11-09 加）：
 * 关掉就在第一行返回 null —— 不是算完再丢掉标记，`outputDiff` 根本不进，两个框里一个字都不染，
 * 期望那一格也照旧是可编辑的 `<textarea>`（它切成只读视图的前提就是「期望侧有要标的东西」）。
 * 它关的只是**显示**：判定口径与 verdict 都不受影响。
 */
const diffMarks = computed(() => {
  const record = props.testCase
  if (record.status !== 'failed') return null
  if (!editorSettings.value.diffHighlights) return null
  return diffOutput(record.actualOutput ?? '', record.expectedOutput ?? '', checkerId.value)
})

/**
 * 框里最多能染到第几个字符。
 *
 * 截断态（超长样例只显示开头一段 + 省略行）里，框里渲染的是「前缀 + 省略号」，
 * 而标记是按完整原文算的 —— 前缀部分的偏移仍然成立，越过前缀的那些必须丢掉，
 * 否则会标到省略号上。只截标记、不整段放弃：大输出的第一处差异常常就在开头。
 */
function shownLength(text, truncated) {
  return truncated ? Math.max(0, text.length - MARKER_SEED.length) : text.length
}

/** ACTUAL 框的片段；没有能画出来的标记时返回 null（`markSegments` 会这样答），模板退回纯文本 */
const actualSegments = computed(() => {
  const marks = diffMarks.value?.got
  if (!marks?.length) return null
  const view = outputView.value
  return markSegments(view.text, marks, shownLength(view.text, view.long))
})

/**
 * 期望输出的片段。只要**期望侧有标记**就存在 —— 包括 `replace` 那一份只在悬停时着色的
 * quiet 标记（见 outputDiff.js）：WA 时能先把「期望这里应该是什么」看清楚的锚点。
 */
const expectedSegments = computed(() => {
  const marks = diffMarks.value?.want
  if (!marks?.length) return null
  const text = expectedDisplay.value
  return markSegments(text, marks, shownLength(text, expectedHidden.value > 0))
})

/**
 * 鼠标停在哪一处差异上（`pair` 编号，-1 = 没停在任何一处）。
 *
 * 一处差异在两侧各有一段标记（`replace`），或只在一侧（`extra` / `missing`），它们共用
 * 一个 `pair` —— 所以停到任意一段上，同号的那一段都会跟着亮，两个框之间的「对应位置」
 * 因此不用靠数行号去猜。`mouseover` / `mouseleave` 挂在外层 `<pre>` 上做事件委托：
 * 标记最多 120 段 × 两侧，逐个挂监听不值当。
 */
const hoverPair = ref(-1)

function onMarkOver(event) {
  const hit = event.target instanceof Element ? event.target.closest('[data-pair]') : null
  hoverPair.value = hit ? Number(hit.getAttribute('data-pair')) : -1
}

/** 段上的类：`mk` + kind 色，quiet 是「平时不着色、悬停才亮」，is-lit 是本轮悬停命中 */
function markClass(seg) {
  if (!seg.kind) return null
  return ['mk', `mk--${seg.kind}`, { 'mk--quiet': seg.quiet, 'is-lit': seg.pair === hoverPair.value }]
}

/**
 * 期望输出平时是可编辑的 `<textarea>`，而 textarea 由浏览器画字，没法只给其中几个字符染色。
 * 所以「期望侧有要标的内容」时切成只读的 `<pre>`（结构与 ACTUAL 那个一致），点一下换回输入框
 * —— 改期望输出仍然是一步，不是另一种模式。
 *
 * 2026-11-09 深夜起，WA 的 `replace` 也会让期望侧带一份 quiet 标记（悬停才着色），所以
 * **WA 卡片上这一格基本都是只读视图**：先看清差在哪、要改再点一下，比反过来顺手。
 */
const editingExpected = ref(false)

function openExpectedEditor() {
  if (props.locked) return
  editingExpected.value = true
  nextTick(() => {
    autoGrow(expectedEl.value)
    const el = expectedEl.value
    if (!el) return
    el.focus()
    // 光标放末尾：点开多半是为了补一段，放开头会让下一个字符插到最前面去
    el.setSelectionRange(el.value.length, el.value.length)
  })
}

/**
 * 期望侧当前渲染的是不是只读视图（`<pre>`）。
 *
 * 这只读视图与下面的 `<textarea>` 是 v-if / v-else 两个分支，**换边就是一次元素重建**：
 * `autoGrow` 把高度写在元素自己的 style 上，切到只读视图时那个高度跟着 textarea 一起销毁，
 * 切回来则是个新建的空壳 —— 只剩 CSS 的 `min-height`（三行出头），而 `.ta` 的 `overflow-y`
 * 是 hidden，后面几行既露不出来、也拖不出滚动条（用户 2026-11-10 报的就是这个）。
 *
 * 点进编辑那条路不用管（`openExpectedEditor` 里自带一次 autoGrow）；这里接的是
 * **没人碰过期望框**的那一路：WA 之后改代码重跑、判定转成 AC，差异标记归零，
 * 只读视图自动退回输入框 —— 高度没有任何人重算过。
 *
 * 盯「渲染成哪个分支」而不是盯 `expectedSegments`：编辑态下标记仍在，但渲染的已经是
 * textarea，那一次不需要也不该多算一遍。
 */
const expectedInView = computed(() => Boolean(expectedSegments.value) && !editingExpected.value)

watch(expectedInView, syncHeight, { flush: 'post' })

// ---------- 顶条工具 / 行号槽 / 行级 WA 高亮（2026-11-30 升级版方案三）----------

/** 顶条判定胶囊的码（AC / WA / TLE / RE…）；只在纵向档顶条出现 */
const verdictCode = computed(() => caseStampCode(props.testCase))
const verdictTone = computed(() => actualTone.value)

/** 「迷你编辑器」语言适用的三档：侧栏纵向岛、纵向停靠岛、底部横跨工作台 */
const mini = computed(() => Boolean(props.vertical || props.bento || props.workbench || props.narrowHorizontal))

/** 窄屏横向模式：无预期输出时默认降级为 2 列，点「+ 预期」可展开编辑第 3 列 */
const revealEmptyExpected = ref(false)
watch(
  () => props.testCase.id,
  () => {
    revealEmptyExpected.value = false
  },
)
const hasExpectedColumn = computed(
  () =>
    !props.narrowHorizontal ||
    Boolean(props.testCase.expectedOutput) ||
    revealEmptyExpected.value ||
    editingExpected.value,
)
function openExpectedColumn() {
  revealEmptyExpected.value = true
  nextTick(() => expectedEl.value?.focus())
}

function lineCountOf(text) {
  return String(text ?? '').split('\n').length
}

const inputLineCount = computed(() => lineCountOf(inputDisplay.value))
const expectedLineCount = computed(() => lineCountOf(expectedDisplay.value))
const inputGutterLines = computed(() =>
  Array.from({ length: inputLineCount.value }, (_, i) => i + 1),
)
const expectedGutterLines = computed(() =>
  Array.from({ length: expectedLineCount.value }, (_, i) => i + 1),
)

const inputGutterEl = ref(null)
const expectedGutterEl = ref(null)
const expectedViewEl = ref(null)

/** 行号槽与正文各滚各的：把正文的 scrollTop 同步过去，空态永远停在第一行 */
function syncGutter(event, which) {
  const el = which === 'input' ? inputGutterEl.value : expectedGutterEl.value
  if (el) el.scrollTop = event.target.scrollTop
}

/**
 * ACTUAL 的行视图：逐逻辑行渲染，行号与正文共用一行。
 * WA 时把 `diffMarks.got` 落到相交的行上 —— 整行铺浅红底 + 行首 2px 指示条，
 * 正文保持代码区白字，不再把整段实际输出染成橙红（用户 2026-11-30 的口径）。
 */
const actualLines = computed(() => {
  const view = outputView.value
  if (!view.text) return []
  const cap = shownLength(view.text, view.long)
  const marks = (diffMarks.value?.got ?? []).filter((m) => m.from < cap)
  // 行内仍按差异段切（2026-11-30 恢复）：悬停某一处时两侧同 `pair` 的段一起亮。
  // 整行 WA 底色在模板外层，这两件事互不干涉。
  const segments = actualSegments.value ?? [{ text: view.text }]
  const rows = []
  let row = { no: 1, text: '', segments: [] }
  for (const seg of segments) {
    String(seg.text)
      .split('\n')
      .forEach((part, i) => {
        if (i > 0) {
          rows.push(row)
          row = { no: rows.length + 1, text: '', segments: [] }
        }
        if (!part) return
        row.text += part
        row.segments.push({ text: part, kind: seg.kind, pair: seg.pair, quiet: seg.quiet })
      })
  }
  rows.push(row)
  let offset = 0
  return rows.map((line) => {
    const start = offset
    const end = start + line.text.length
    offset = end + 1
    const mismatch = marks.some((m) => m.from < (line.text.length ? end : end + 1) && m.to > start)
    return { ...line, mismatch }
  })
})

/** 顶条粘贴：插到当前光标 / 选区处（与右键菜单「无选区即替换全部」不同，这是按钮语义） */
async function pasteIntoField(which) {
  if (props.locked) return
  if (which === 'expected' && expectedInView.value) {
    openExpectedEditor()
    await nextTick()
  }
  const el = which === 'input' ? inputEl.value : expectedEl.value
  if (!el) return
  const text = await readClipboardText()
  if (!text) {
    // 与 pasteIntoBox 同一套文案：notify() 只收对象，传字符串会解构成一条全空的通知
    notify({
      type: 'warning',
      title: t('app.editorMenu.pasteBlockedTitle'),
      message: t('app.editorMenu.pasteBlockedBody'),
      duration: 4000,
    })
    return
  }
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? el.value.length
  applyPaste(el, text, { start, end })
}

/** 顶条清空：整段置空，并把截断态一起复位 */
function clearField(which) {
  if (props.locked) return
  if (which === 'input') {
    input.value = ''
    inputHidden.value = 0
  } else {
    expectedOutput.value = ''
    expectedHidden.value = 0
    editingExpected.value = false
  }
  nextTick(syncHeight)
}

// ---------- 输入 / 输出之间的可拖拽横缝 ----------
const splitTop = ref(45)
/** 用户是否亲手拖过横缝：拖过就尊重手动比例，窄栏堆叠时不再自动上让 */
const splitTouched = ref(false)
/** 横缝正在被拖：把手常亮 + 光标锁定（见 startSplit 里的注释） */
const splitDragging = ref(false)
const cardBodyEl = ref(null)

/**
 * 栈式工作台（2026-12-06）：三块卡片上下排、保底 10rem 高，装不下时**这一层**滚动
 * （不是某一字段里滚）。原生条占位 11px，会把三块卡片挤窄、滚回去又跳回来 ——
 * 按全站口径改覆盖式滑块（样式在 base.css，隐藏原生条的两条声明见样式表）。
 * 其它档（三列 / 纵向）里这个元素不滚，`measure()` 返回 null，滑块自然不出现。
 *
 * 两处调过（2026-12-06 当天三报）：
 *   · `revealOnHover` —— 默认那套「滚动才淡入」意味着：第三块卡片天生在视野外，
 *     用户既看不见条、也想不起去滚。指针一进岛就亮出来，才算「看得见能滚」。
 *     （中间试过更重的「常显」，被否了：压在岛右缘太扎眼。）
 *   · `insetY: px(16)` —— 岛外框圆角是 `calc(--island-radius + --pane-gap/2)` = 13px，
 *     而滑块是 `fixed` 定位、不受任何 overflow 裁剪：上下留白不放到圆角半径之上，
 *     滑块两端就会浮到圆角弧线外面（用户原话「都超出了外包元素的圆角之外」）。
 *     16 给 13 的圆角留 3px 余量 —— 滚到底时滑块下端才不会贴着弧线端头。
 *   · `restOpacity: 0.4`（2026-12-06 三报「没有出现滚动条」）—— 只靠悬停太隐：用户
 *     打开岛就停在「看不见条」的状态。压到 40% 的淡条常驻，既不扎眼（这点强度在
 *     --scrollbar-thumb 上只算一层灰影），又能一眼看出「右边还有内容」；指针一进岛
 *     就提到全亮，滚完 800ms 再退回去。
 */
useOverlayScrollbar(cardBodyEl, { revealOnHover: true, insetY: px(16), restOpacity: 0.4 })

/** 双击横缝 = 回到默认高度（并列 45/55；窄栏堆叠时清掉手动标记，回到容器查询的 30/70） */
function resetSplit() {
  splitTop.value = 45
  splitTouched.value = false
}

/* 双击判定自己来（2026-11-30）：startSplit 里 pointerdown 调了 preventDefault，
   浏览器可能不再补发兼容的 dblclick；这里用两次「没拖动过的按下」的时间差兜底。 */
let lastSplitDown = 0
let splitMoved = false

function startSplit(event) {
  if (props.locked) return
  if (event.button !== undefined && event.button !== 0) return
  const now = event.timeStamp
  if (now - lastSplitDown < 500 && !splitMoved) {
    lastSplitDown = 0
    event.preventDefault()
    resetSplit()
    return
  }
  lastSplitDown = now
  splitMoved = false
  const splitter = event.currentTarget
  const io = splitter?.parentElement
  if (!io) return
  event.preventDefault()

  /* ⚠️ 分母必须是「缝以外可伸缩的那一段」，不能拿 body 高度：
     缝自己占 9px，按 body 高度换算会让缝永远落在指针上方 9×Y/H 像素处；
     拖过中线后指针滑出 9px 热区，把手的 :hover 一亮一灭 —— 看着就是闪烁。
     同理 body 的内边距也不属于分母（is-vertical 里 padding 是 0，但别依赖它）。 */
  const ioRect = io.getBoundingClientRect()
  const splitterRect = splitter.getBoundingClientRect()
  const splitterH = splitterRect.height
  const flexible = ioRect.height - splitterH
  if (!ioRect.height || flexible <= 0) return
  // 按在热区的哪一截就从哪一截拖：不记这个偏移，第一帧会把缝的「顶边」对到指针上，
  // 等于凭空往下跳半个热区（4–5px）。
  const grabOffset = event.clientY - splitterRect.top

  /* 两侧的 min-height 会真实地卡住 seam：把比例限制在「能到达的范围」，
     否则撞到下限后继续拖，指针与缝脱离，回拖时还要先补完那段死区。 */
  const inputField = io.querySelector('.field--input')
  const compare = io.querySelector('.compare')
  const minTop = parseFloat(getComputedStyle(inputField).minHeight) || 0
  const minBottom = parseFloat(getComputedStyle(compare).minHeight) || 0
  const lo = Math.max(25, (minTop / flexible) * 100)
  const hi = Math.min(75, 100 - (minBottom / flexible) * 100)

  const move = (e) => {
    splitMoved = true
    splitTouched.value = true
    const ratio = ((e.clientY - grabOffset - ioRect.top) / flexible) * 100
    // 保留两位小数：整数百分比在 800px 高的面板上是 8px 一跳，慢拖会一顿一顿
    splitTop.value = Math.min(hi, Math.max(lo, Math.round(ratio * 100) / 100))
  }
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') finish()
  }
  const finish = () => {
    if (!splitDragging.value) return
    splitDragging.value = false
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    window.removeEventListener('blur', finish)
    document.removeEventListener('visibilitychange', onVisibility)
  }

  /* 拖动期间把光标 / 选择锁在 body 上（与 EditorPaneGrid 的主分隔条同一口径）：
     指针即使滑出 9px 热区，光标也不会闪成 I-beam，更不会随手划出文本选区。 */
  splitDragging.value = true
  document.body.style.cursor = 'row-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
  window.addEventListener('blur', finish)
  document.addEventListener('visibilitychange', onVisibility)
}

// ---------- 工作台三列之间的可拖拽竖缝 ----------
// 横跨岛默认三等分（CSS 回落 1fr ×3）：两枚竖缝只负责**调整相邻两列**，
// 宽度以 fr 存、三个值恒和为 3，面板变宽变窄时按比例伸缩，不会把某一列挤没。
// 默认不写内联变量，让容器查询 / 样式表里的 1fr 兜底；拖过才接管。
const wbCols = ref([1, 1, 1])
const wbTouched = ref(false)
const wbStyle = computed(() =>
  props.workbench && wbTouched.value
    ? {
        '--wb-col-a': `${wbCols.value[0].toFixed(3)}fr`,
        '--wb-col-b': `${wbCols.value[1].toFixed(3)}fr`,
        '--wb-col-c': `${wbCols.value[2].toFixed(3)}fr`,
      }
    : null,
)

/** 双击竖缝 = 回到三等分 */
function resetWbSplit() {
  wbCols.value = [1, 1, 1]
  wbTouched.value = false
}

let wbDrag = null
let lastWbDown = 0
let wbMoved = false
/** 正在拖第几枚竖缝（-1 = 没在拖）：与横缝同一套「拖动期间把手常亮 + 光标锁定」 */
const wbDragging = ref(-1)
const WB_MIN = 96

/* 双击同样手动判定：pointerdown 里 preventDefault 后，兼容的 dblclick 不一定会补发
   （与上面横缝同一处坑）。但不能在按下那一下就复位 —— 双击后的 500ms 内如果马上拖，
   会被误判成第二下双击而拖不动。改为「按下时只记时间，抬起时没拖动才算双击」：
   第二下只要发生位移，就当拖拽处理（drag 优先于 reset）。 */
function startWbSplit(event, index) {
  if (event.button !== undefined && event.button !== 0) return
  const body = cardBodyEl.value
  if (!body) return
  const els = ['.field--input', '.field--expected', '.field--actual'].map((sel) =>
    body.querySelector(sel),
  )
  if (els.some((el) => !el)) return
  event.preventDefault()
  const now = event.timeStamp
  const maybeDouble = now - lastWbDown < 500 && !wbMoved
  lastWbDown = now
  wbMoved = false
  const widths = els.map((el) => el.getBoundingClientRect().width)
  wbDrag = { index, startX: event.clientX, widths }
  const move = (e) => {
    const dx = e.clientX - wbDrag.startX
    if (!wbMoved && Math.abs(dx) < 2) return
    wbMoved = true
    wbTouched.value = true
    const next = [...wbDrag.widths]
    let a = wbDrag.widths[wbDrag.index] + dx
    let b = wbDrag.widths[wbDrag.index + 1] - dx
    // 两侧都留出最小可读宽度；先撞到下限的一方把差额推回另一边
    if (a < WB_MIN) {
      b -= WB_MIN - a
      a = WB_MIN
    }
    if (b < WB_MIN) {
      a -= WB_MIN - b
      b = WB_MIN
    }
    next[wbDrag.index] = a
    next[wbDrag.index + 1] = b
    const sum = next[0] + next[1] + next[2]
    wbCols.value = next.map((w) => (w / sum) * 3)
  }
  const end = () => {
    if (!wbDrag) return
    wbDrag = null
    wbDragging.value = -1
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    window.removeEventListener('blur', end)
    document.removeEventListener('visibilitychange', onVisibility)
    // 第二下按下且全程没拖动 = 双击 → 回到三等分
    if (!wbMoved && maybeDouble) resetWbSplit()
  }
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') end()
  }
  wbDragging.value = index
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
  window.addEventListener('blur', end)
  document.addEventListener('visibilitychange', onVisibility)
}

function editExpected(event) {
  // 单击（没选中任何文字）才进编辑：拖选是在挑要复制的片段，别把选择打断
  const picked = String(window.getSelection() ?? '').trim()
  if (picked) return
  // `<pre>` 自己带 tabindex，不拦掉默认动作的话，浏览器会在下一帧把焦点放回那个即将被
  // 换掉的角色上 —— 输入框明明挂上了，光标却不在里面（探针实测 focused=false）。
  // 这一步挡的是 mousedown 已经把焦点交给 `<pre>` 之后的那次回落，和下面 nextTick 里的
  // `focus()` 是两件事，缺一都不稳。
  event?.preventDefault()
  openExpectedEditor()
}

/**
 * 键盘入口（2026-11-09 深夜加）：`<pre tabindex="0">` 能被 Tab 聚焦，但原来只绑了 click，
 * 键盘用户停在这儿按什么都没反应 —— 一个能聚焦、却不能操作的控件比不可聚焦更糟。
 * 这里**不走拖选判断**：键盘上不存在「正在挑要复制的片段」这回事。
 */
function editExpectedByKey(event) {
  event?.preventDefault()
  openExpectedEditor()
}

/**
 * 复制一段文本。两层，缺一不可（2026-10-14 补第 ② 层）：
 *
 *   ① `navigator.clipboard.writeText` —— 只在**安全上下文**存在（https / localhost）。
 *      走这条时不碰 DOM、不动焦点。
 *   ② 临时 textarea + `document.execCommand('copy')` —— 它走的是浏览器原生的 copy 事件，
 *      与页面是不是安全上下文无关。
 *
 * 【为什么必须补 ②】`http`（非 localhost，比如内网直接开 IP）下 `navigator.clipboard`
 * 整个是 `undefined`，① 那行抛的是 `TypeError: Cannot read properties of undefined`；
 * 安全上下文里没授权 / 文档失焦则抛 `NotAllowedError`。原先只有一个空 `catch {}`，
 * 两种都被吞掉，而这几颗按钮**本来就没有成功反馈**（@click 直调，没有「已复制」态、
 * 也没有 toast）—— 于是点下去成功与失败在界面上长得一模一样，用户只觉得「点了没反应」。
 *
 * 两条容易漏的细节，别省：
 *   - `readOnly`：不写的话 `focus()` 会在真机上把软键盘弹起来再收回去（`useMobileKeyboard`
 *     的 `.app.is-typing` 会跟着闪，贴底的图标栏也收一下）；只读框照样能选中、能复制。
 *   - `setSelectionRange` 而不是 `select()`：iOS Safari 上 `select()` 对文本长的框选不全。
 *
 * 摘掉临时框之后要把焦点还回去（`previous`）。临时框是聚焦着的，直接摘会让焦点掉到 `body`：
 * 触摸设备上「点按钮、点输出区都不收键盘」这条口径（`useMobileKeyboard` 的保焦）靠的正是
 * 焦点别跑，丢给 `body` 会连带把键盘收掉 —— 与「别加顶栏开关，点按钮自己会抢焦点、反而把
 * 已经弹着的键盘弄收」（那处已撤过一版）是同一个坑。
 * 而「用户已按返回键收掉键盘、焦点还残留在框里」那一种不必在这里兜：同一次手势的
 * `touchstart` 已经把那个残留焦点清掉了（见 `onTouchStart` 里那道 `!keyboardUpAtTouchStart` 闸），
 * 所以这里读到的 `previous` 要么是那颗按钮、要么本来就是 `body`，还回去不会把键盘重新捞起来。
 */
async function copyText(text) {
  if (!text) return
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      /* 没授权 / 文档失焦：落到下面那条老路再试一次 */
    }
  }
  const previous = document.activeElement
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.readOnly = true
  // fixed + 透明 + 不吃指针：不在屏幕上闪一下，也不把页面挤动
  textarea.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;'
  document.body.appendChild(textarea)
  try {
    textarea.focus()
    textarea.setSelectionRange(0, text.length)
    document.execCommand('copy')
  } catch {
    /* 到这一步已经没有别的路可走了 */
  } finally {
    textarea.remove()
    // preventScroll：别为了还焦点把页面挪一下（站内其它还焦点处同款）
    if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body) {
      previous.focus({ preventScroll: true })
    }
  }
}

const copyOutput = () => copyText(fullOutputText.value)

// ------------------------------------------------------------ 输入 / 期望框的右键菜单（2026-11-19 加）
/**
 * 右键菜单里的「复制 / 粘贴」（用户口径：没选中任何内容时，两个动作都默认作用于**全部内容**）。
 *
 * 选区在**打开菜单那一刻**就取下来存进 `boxMenu`：菜单按钮在 body 上，按下时会把 `<pre>` 的
 * 文档选区清掉（textarea 的 selectionStart/End 倒是不丢），事后再读会一律变成「没选中」。
 * 存的是**显示文本里的偏移** —— 截断态下框里渲染的是「前缀 + 省略行」，看不清这一点就会把
 * 省略段算丢。复制时选区里带上省略行（全选就会带上）仍按框上 `copy` 事件那条老口径给全文。
 *
 * 粘贴**不能直接写 `el.value`**：脚本赋值会把 textarea 的原生撤销栈整条清掉，之后 ⌘Z / Ctrl+Z
 * 什么也撤不回来（2026-11-19 用户报的「input 里 ⌘Z 没反应」）。所以先选好要替换的范围，
 * 再走 `document.execCommand('insertText')` —— 它是浏览器眼里的「一次真实输入」，撤销栈照常
 * 记一步，`input` 事件也由浏览器自己派发，`commitEdit` 收到的仍是与手敲 / 原生粘贴一致的原始文本。
 * 只有 execCommand 不被支持时，才退回脚本赋值 + 手动派发 `input`（这一步会丢撤销栈，但至少能粘进去）。
 */
const boxMenu = ref(null)

/** textarea 里选中的一段；没选中返回 null（= 全选口径） */
function textareaSelection(el) {
  if (!el || el.selectionStart === el.selectionEnd) return null
  return { start: el.selectionStart, end: el.selectionEnd }
}

/** `<pre>` 只读视图里选中的一段（换算成相对根节点的文本偏移，与 textarea 的坐标同一套） */
function preSelection(el) {
  const sel = window.getSelection()
  if (!el || !sel || !sel.rangeCount || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null
  const head = document.createRange()
  head.selectNodeContents(el)
  head.setEnd(range.startContainer, range.startOffset)
  const start = head.toString().length
  return { start, end: start + range.toString().length }
}

function onBoxContextMenu(event, target) {
  event.preventDefault()
  const el = event.currentTarget
  boxMenu.value = {
    x: event.clientX,
    y: event.clientY,
    target,
    // 期望侧吃差异染色时渲染的是 `<pre>`，选区得从文档选区换算
    selection:
      target === 'expected' && expectedInView.value ? preSelection(el) : textareaSelection(el),
    display: target === 'input' ? inputDisplay.value : expectedDisplay.value,
    full: (target === 'input' ? props.testCase.input : props.testCase.expectedOutput) ?? '',
  }
}

const boxMenuItems = computed(() => {
  const m = boxMenu.value
  if (!m) return []
  const picked = m.selection ? m.display.slice(m.selection.start, m.selection.end) : ''
  return [
    { id: 'copy', label: t('tests.card.copy'), disabled: !picked && !m.full },
    { id: 'paste', label: t('tests.card.paste'), disabled: props.locked },
  ]
})

function copyFromBox(m) {
  const picked = m.selection ? m.display.slice(m.selection.start, m.selection.end) : ''
  // 与框上的 copy 事件同一口径：选区带上了省略行 = 连被省略的整段一起给
  copyText(!picked || picked.includes(MARKER_KEY) ? m.full : picked)
}

/** 读剪贴板：权限被拒 / 非安全上下文一律返回空串，由调用方给提示（与编辑区右键菜单同一口径） */
async function readClipboardText() {
  try {
    const text = await navigator.clipboard?.readText?.()
    return typeof text === 'string' ? text : ''
  } catch {
    return ''
  }
}

/** 把文本粘进框里：有选区就替换选区，没选区就替换全部（用户口径） */
function applyPaste(el, text, selection) {
  if (!el) return
  const value = el.value
  const start = selection ? selection.start : 0
  const end = selection ? selection.end : value.length
  const caret = start + text.length
  el.focus({ preventScroll: true })
  el.setSelectionRange(start, end)
  // 走浏览器自己的插入通道：撤销栈记一步、input 事件由浏览器派发，
  // v-model 的 setter（commitEdit）依旧拿得到原始文本，截断态的省略段照原规则接回 / 丢弃。
  let inserted = false
  try {
    inserted = document.execCommand('insertText', false, text)
  } catch {
    inserted = false
  }
  if (!inserted) {
    el.value = value.slice(0, start) + text + value.slice(end)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  nextTick(() => {
    el.focus({ preventScroll: true })
    el.setSelectionRange(caret, caret)
  })
}

async function pasteIntoBox(m) {
  if (props.locked) return
  const text = await readClipboardText()
  if (!text) {
    notify({
      type: 'warning',
      title: t('app.editorMenu.pasteBlockedTitle'),
      message: t('app.editorMenu.pasteBlockedBody'),
      duration: 4000,
    })
    return
  }
  if (m.target === 'input') {
    applyPaste(inputEl.value, text, m.selection)
    return
  }
  // 期望侧是只读视图时先切回输入框（openExpectedEditor 自己会 nextTick 聚焦，这里排在它后面）
  if (expectedInView.value) {
    openExpectedEditor()
    await nextTick()
  }
  applyPaste(expectedEl.value, text, m.selection)
}

function onBoxMenuSelect(id) {
  const m = boxMenu.value
  boxMenu.value = null
  if (id === 'copy') copyFromBox(m)
  else if (id === 'paste') void pasteIntoBox(m)
}

/**
 * 把这一次跑出来的 stdout 原样写成期望输出 —— 手调样例时最常用的一步「就按它算对」。
 *
 * 取的是 `actualOutput`（纯 stdout），**不是**卡片上显示的那份「实际输出」
 * （= actualOutput + detail）：期望输出只跟 stdout 比对，编译错误 / 运行诊断
 * 一起誊进去就不是样例了。
 *
 * 写入走 `expectedOutput` 那个 field setter，与用户手敲进框里是同一条路 ——
 * 「结论已过期」的 stale 标记也因此自动带上，不需要在这里另写一遍。
 * 跑动中不给点（locked）：这一轮的判定还在路上，此刻改写期望输出没有意义。
 */
/** 「誊进期望」这一步的撤销快照（2026-11-30）：直接改 v-model 不会进 textarea 的原生
 *  撤销栈，Cmd/Ctrl+Z 撤不回来。这里存一份替换前的真值与截断量，等用户在期望框里按
 *  Cmd/Ctrl+Z 时原样还回去；一旦用户自己敲字，快照立即作废，交还给原生撤销。 */
const expectedUndo = ref(null)

function useActualAsExpected() {
  const text = props.testCase.actualOutput ?? ''
  if (!text) return
  // 连点两次 / 内容本来就一样：别用「复制后的内容」覆盖掉真正的撤销快照
  if ((props.testCase.expectedOutput ?? '') === text) {
    nextTick(() => expectedEl.value?.focus({ preventScroll: true }))
    return
  }
  const snapshot = {
    value: props.testCase.expectedOutput ?? '',
    hidden: expectedHidden.value,
  }
  expectedOutput.value = text
  // 整段替换（可能一下从短变长），省略量得按新内容重算 —— 手敲那条路是 commitEdit 补的
  // 这一脚，这里绕过了它，不补的话框里会按旧边界显示、凭空少一截。
  expectedHidden.value = hiddenOf(text)
  expectedUndo.value = snapshot
  nextTick(() => {
    syncHeight()
    // 焦点跟着落到期望框：紧接着按 Cmd/Ctrl+Z 就能撤回，不用再点一下
    const el = expectedEl.value
    if (!el) return
    el.focus({ preventScroll: true })
    const caret = el.value.length
    try {
      el.setSelectionRange(caret, caret)
    } catch {
      /* 只读态 / 类型不支持时忽略 */
    }
  })
}

/** 期望框里的 Cmd/Ctrl+Z：优先消化「誊进期望」这一笔，其余交还浏览器原生撤销 */
function onExpectedKeydown(event) {
  if (!expectedUndo.value) return
  const mod = event.metaKey || event.ctrlKey
  if (!mod || event.shiftKey || event.altKey || String(event.key).toLowerCase() !== 'z') return
  event.preventDefault()
  const snapshot = expectedUndo.value
  expectedUndo.value = null
  expectedOutput.value = snapshot.value
  expectedHidden.value = snapshot.hidden
  nextTick(() => {
    syncHeight()
    // 撤销后若期望侧又回到只读差异视图（比如撤回到 9），焦点落在那一格上，
    // 不要掉回 body —— 否则紧接着的第二次 Cmd/Ctrl+Z 会没有落点。
    const el = expectedEl.value || expectedViewEl.value
    if (!el) return
    el.focus({ preventScroll: true })
    if (el.selectionStart !== undefined) {
      const caret = el.value.length
      try {
        el.setSelectionRange(caret, caret)
      } catch {
        /* 忽略 */
      }
    }
  })
}

// 切到别的样例时，上一份快照已经不对应当前内容
watch(
  () => props.testCase?.id,
  () => {
    expectedUndo.value = null
  },
)

// 省略行是「被省略内容的把手」：选区里带上它，就等于把省略段也圈进来了，直接给完整内容。
// 三个框共用这一条 —— textarea 走 selectionStart/End，<pre> 走 window.getSelection()。
// 只选了一段、没碰到省略行时一律不接管：那时浏览器给的本来就是准确的那一段，
// 替换成全文会让「复制我选的这几个字」变成复制 100 万字符。
function onLongCopy(event, full) {
  const el = event.currentTarget
  const picked =
    typeof el?.selectionStart === 'number' && el.selectionStart !== el.selectionEnd
      ? el.value.slice(el.selectionStart, el.selectionEnd)
      : String(window.getSelection() ?? '')
  if (!picked.includes(MARKER_KEY)) return
  if (!event.clipboardData) return
  event.clipboardData.setData('text/plain', full)
  event.preventDefault()
}

/**
 * 换了一条用例（分项视图切 Tab）：同一份 DOM 原地复用，`testCase` 换人。
 *
 * 两件事必须分开跑，且**不能合成一个 watch**：
 *   ① 省略量的重算要赶在渲染之前（默认的 pre 队列）—— 它决定框里渲染哪段文本，
 *      晚一步就会先拿上一条用例的边界画一帧；
 *   ② 高度的重算要赶在绘制之前、patch 之后（post 队列）—— 见 syncHeight 的注释。
 *
 * 另外两件小事顺手在这里归位：`editingExpected`（上一条用例里点开过的期望框）与
 * `hoverPair`（上一条用例里悬停的差异）。不归位的话，切过去会是一格「还没点就已经在编辑」
 * 的期望框，以及一处没被鼠标指着却亮着下划线的差异。
 */
function syncCaseState() {
  inputHidden.value = hiddenOf(props.testCase.input)
  expectedHidden.value = hiddenOf(props.testCase.expectedOutput)
  editingExpected.value = false
  hoverPair.value = -1
}
watch(() => props.testCase, syncCaseState)
watch(() => props.testCase, syncHeight, { flush: 'post' })

// 外壳（卡片）展开时需要重算：折叠态那一行被压到 0fr，元素自己的内联高度没人动过，
// 但 ResizeObserver 盯的是宽度，接不住这次变化 —— 由外壳在展开后调一下这里。
defineExpose({ syncHeight })
</script>

<template>
  <div
    ref="cardBodyEl"
    class="card__body"
    :class="{
      'is-workbench': workbench,
      'is-stacked': workbench && stacked,
      'is-vertical': vertical || bento,
      'is-narrow-horizontal': narrowHorizontal,
      'is-two-col': narrowHorizontal && !hasExpectedColumn,
      'is-mini': mini,
      'is-split-custom': splitTouched,
    }"
    :data-status="testCase.status"
    :data-roomy="roomy ? '' : null"
    :style="[{ '--io-top': splitTop }, wbStyle]"
  >
    <!-- 三个字段的小标题统一走消息表（2026-11-20 用户要求）：工作台与卡片流都写
         「输入 / 期望输出 / 实际输出」，不再出现 input / Expected / Actual 的英文标识。
         框内的占位提示同日全部移除 —— 加载完成后应当是空白框，标题已经说明了这里是什么。 -->
    <div class="io">
      <div class="field field--input">
        <div class="field__label">
          <label class="field__name" :for="inputId">{{ t('tests.card.field.input') }}</label>
          <!-- 顶条右侧工具（2026-11-30 升级版方案三）：纵向档才铺 —— 侧栏空间紧，
               工作台三列各有自己的底栏入口，不在这里重复。默认极淡，悬停卡片才清晰。 -->
          <span v-if="mini" class="field__head-right">
            <span v-if="inputDisplay" class="field__count">{{ t('tests.card.lines', { n: inputLineCount }) }}</span>
            <span class="field__actions">
              <button
                type="button"
                class="icon-btn"
                :title="t('tests.card.copy')"
                :disabled="!testCase.input"
                @click="copyText(testCase.input)"
              >
                <AppIcon name="copy" :size="12" />
              </button>
              <button
                type="button"
                class="icon-btn"
                :title="t('tests.card.paste')"
                :disabled="locked"
                @click="pasteIntoField('input')"
              >
                <AppIcon name="clipboard" :size="12" />
              </button>
              <button
                type="button"
                class="icon-btn"
                :title="t('tests.card.clear')"
                :disabled="locked || !testCase.input"
                @click="clearField('input')"
              >
                <AppIcon name="trash" :size="12" />
              </button>
            </span>
          </span>
        </div>
        <div class="buffer">
          <div
            v-if="mini"
            ref="inputGutterEl"
            class="gutter"
            :class="{ 'is-empty': !inputDisplay }"
            aria-hidden="true"
          >
            <span v-for="n in inputGutterLines" :key="n">{{ n }}</span>
          </div>
          <textarea
            :id="inputId"
            ref="inputEl"
            v-model="inputModel"
            class="ta"
            :class="{ 'ta--truncated': inputHidden > 0 }"
            spellcheck="false"
            wrap="soft"
            :disabled="locked"
            @copy="onLongCopy($event, testCase.input)"
            @contextmenu="onBoxContextMenu($event, 'input')"
            @scroll="syncGutter($event, 'input')"
          ></textarea>
        </div>
        <div v-if="inputHidden > 0" class="ionote">
          <span class="ionote__text">
            {{ t('tests.card.omitted', { n: fmt(inputHidden) }) }}
          </span>
          <button
            type="button"
            class="ionote__btn"
            :title="t('tests.card.copyFull')"
            @click="copyText(testCase.input)"
          >
            {{ t('tests.card.copyFullShort') }}
          </button>
        </div>
      </div>
      <!-- 输入 ↔ 期望之间的可拖拽竖缝（2026-11-30）：只在横跨工作台渲染，
           8px 热区就是原本的列间距，拖动时改相邻两列的比例、双击回到三等分。 -->
      <div
        v-if="workbench"
        class="wb-splitter"
        :class="{ 'is-active': wbDragging === 0 }"
        role="separator"
        aria-orientation="vertical"
        @pointerdown="startWbSplit($event, 0)"
        @dblclick="resetWbSplit"
      ></div>
      <!-- 输入 ↔ 输出对比：可拖拽横缝（2026-11-30 升级版方案三）。拖它调整上下占比，
           长输入就把输入拉高、长输出就把输出拉高；只有纵向档需要。 -->
      <div
        v-if="vertical || bento"
        class="io-splitter"
        :class="{ 'is-active': splitDragging }"
        role="separator"
        aria-orientation="horizontal"
        @pointerdown="startSplit"
        @dblclick="resetSplit"
      ></div>

      <!-- 输出对比卡（2026-11-30）：期望与实际共用一个外框 / 圆角，中间只留 1px 竖线；
           窄栏由容器查询切上下堆叠。非纵向档退成 display:contents，不影响工作台三列网格。 -->
      <div class="compare">
        <div v-if="hasExpectedColumn" class="field field--expected">
          <div class="field__label">
            <label class="field__name" :for="expectedId">{{
              t('tests.card.field.expected')
            }}</label>
            <span v-if="mini" class="field__head-right">
              <span v-if="expectedDisplay" class="field__count">{{
                t('tests.card.lines', { n: expectedLineCount })
              }}</span>
              <span class="field__actions">
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.copy')"
                  :disabled="!testCase.expectedOutput"
                  @click="copyText(testCase.expectedOutput)"
                >
                  <AppIcon name="copy" :size="12" />
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.paste')"
                  :disabled="locked"
                  @click="pasteIntoField('expected')"
                >
                  <AppIcon name="clipboard" :size="12" />
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  :title="t('tests.card.clear')"
                  :disabled="locked || !testCase.expectedOutput"
                  @click="clearField('expected')"
                >
                  <AppIcon name="trash" :size="12" />
                </button>
              </span>
            </span>
          </div>
        <!-- 期望侧「有内容没被打出来」时，这一格换成只读视图：textarea 由浏览器画字，
             没法只给其中几个字符染色。点一下换回输入框（见脚本里的 editExpected）。
             ⚠️ 这一整段必须写在**同一行**里：`<pre>` 内的空白是内容，缩进会变成输出里的空格。 -->
        <div class="buffer">
          <div
            v-if="mini"
            ref="expectedGutterEl"
            class="gutter"
            :class="{ 'is-empty': !expectedDisplay }"
            aria-hidden="true"
          >
            <span v-for="n in expectedGutterLines" :key="n">{{ n }}</span>
          </div>
          <pre
            v-if="expectedSegments && !editingExpected"
            :id="expectedId"
            ref="expectedViewEl"
            class="ta ta--view"
            :class="{ 'ta--truncated': expectedHidden > 0 }"
            :style="workbench || vertical || bento ? null : { maxHeight: `${px(maxIOHeight)}px` }"
            tabindex="0"
            @click="editExpected"
            @keydown.enter="editExpectedByKey"
            @copy="onLongCopy($event, testCase.expectedOutput)"
            @contextmenu="onBoxContextMenu($event, 'expected')"
            @mouseover="onMarkOver"
            @mouseleave="hoverPair = -1"
            @scroll="syncGutter($event, 'expected')"
            ><span v-for="(seg, i) in expectedSegments" :key="i" :class="markClass(seg)" :data-pair="seg.pair">{{ seg.text }}</span></pre
          >
          <textarea
            v-else
            :id="expectedId"
            ref="expectedEl"
            v-model="expectedModel"
            class="ta"
            :class="{ 'ta--truncated': expectedHidden > 0 }"
            spellcheck="false"
            wrap="soft"
            :disabled="locked"
            @copy="onLongCopy($event, testCase.expectedOutput)"
            @contextmenu="onBoxContextMenu($event, 'expected')"
            @blur="editingExpected = false"
            @keydown="onExpectedKeydown"
            @input="expectedUndo = null"
            @scroll="syncGutter($event, 'expected')"
          ></textarea>
        </div>
        <div v-if="expectedHidden > 0" class="ionote">
          <span class="ionote__text">
            {{ t('tests.card.omitted', { n: fmt(expectedHidden) }) }}
          </span>
          <button
            type="button"
            class="ionote__btn"
            :title="t('tests.card.copyFull')"
            @click="copyText(testCase.expectedOutput)"
          >
            {{ t('tests.card.copyFullShort') }}
          </button>
        </div>
      </div>

      <!-- 期望 ↔ 实际之间的可拖拽竖缝：与输入那一枚同款，只调整这两列 -->
      <div
        v-if="workbench"
        class="wb-splitter"
        :class="{ 'is-active': wbDragging === 1 }"
        role="separator"
        aria-orientation="vertical"
        @pointerdown="startWbSplit($event, 1)"
        @dblclick="resetWbSplit"
      ></div>

      <div
        v-if="showActual"
        class="field field--actual"
      >
      <span class="field__label field__label--row">
        <!-- 判定胶囊 + 中性耗时在纵向岛、纵向停靠、底部横跨三档统一 -->
        <span v-if="mini && (verdictCode || timingText)" class="field__head-left">
          <span
            v-if="verdictCode"
            class="field__verdict"
            :data-tone="verdictTone || null"
            :title="t('tests.card.timingTitle')"
            >{{ verdictCode }}</span
          >
          <span v-if="timingText" class="field__time">{{ timingText }}</span>
        </span>
        <span class="field__name">{{ t('tests.card.field.actual') }}</span>
        <span class="field__head-right">
          <button
            v-if="narrowHorizontal && !hasExpectedColumn && !locked"
            type="button"
            class="field__add-expected"
            :title="t('tests.pane.addExpected')"
            @click="openExpectedColumn"
          >
            <AppIcon name="plus" :size="11" />
            <span>{{ t('tests.card.field.expected') }}</span>
          </button>
          <!-- 两个动作包一层：这一行是三段网格，动作固定落在右端 -->
          <span class="field__actions">
            <!-- 把这次跑出来的实际输出誊进期望输出框（WA 之后最常用的一步）。
                 2026-11-30：期望与实际并排后箭头改成 ←（目标就在左列），比朝上的箭头更符合方向。
                 尺寸给 14：arrow-left 的墨迹与邻居 copy 视觉等重。 -->
            <button
              class="icon-btn"
              :title="t('tests.card.useActual')"
              :disabled="locked || !testCase.actualOutput"
              @click="useActualAsExpected"
            >
              <AppIcon name="arrow-left" :size="14" class="io-arrow" />
            </button>
            <button
              class="icon-btn"
              :title="t('tests.card.copyOutput')"
              :disabled="locked || !fullOutputText"
              @click="copyOutput"
            >
              <AppIcon name="copy" :size="12" />
            </button>
          </span>
        </span>
      </span>
      <!-- 外框（2026-10-26 晚）：系统提示要压在框内第一行，所以背景 / 描边 / 圆角 /
           截断虚线统一交给这一层，<pre> 退成「只剩内边距与滚动」的内容区。 -->
      <div class="out-box" :class="{ 'is-truncated': outputView.long }">
        <!-- 编译期诊断（2026-10-26 加，目前只有「编译期确定的除以零」）。**不参与判定**：
             -O2 把 `a / 0` 折成常量，程序照样退出 0，那个 0 本身没有意义，只是看起来像 AC。
             它不进 outputText（否则「复制输出」会把提示一起递出去），只占框内顶部一行。 -->
        <p v-if="testCase.note" class="out-box__note">{{ testCase.note }}</p>
        <!-- 行级对比（2026-11-30 升级版方案三）：正文保持代码区白字，只给与期望不符的
             逻辑行铺浅红底 + 行首 2px 指示条；行号与右侧编辑器同源，长数组错位一眼可见。
             ⚠️ 这一整段必须写在**同一行**里：`<pre>` 内的空白是内容，缩进会变成输出里的空格。 -->
        <div class="buffer">
          <pre
            class="out"
            :class="{
              'is-empty': !hasOutput,
              'is-hint': !hasOutput && testCase.status !== 'running',
              'code-lines': Boolean(outputView.text),
            }"
            tabindex="0"
            @copy="onLongCopy($event, fullOutputText)"
            @mouseover="onMarkOver"
            @mouseleave="hoverPair = -1"
            ><template v-if="outputView.text"><span v-for="line in actualLines" :key="line.no" class="code-line" :class="{ 'is-mismatch': line.mismatch }"><span class="code-line__no">{{ line.no }}</span><span class="code-line__text"><span v-for="(seg, i) in line.segments" :key="i" :class="markClass(seg)" :data-pair="seg.pair ?? undefined">{{ seg.text }}</span></span></span></template><template v-else-if="!systemDetail">{{ actualPlaceholder }}</template><span v-if="systemDetail" class="out-detail" :data-tone="detailTone || null">{{ systemDetail }}</span></pre
          >
        </div>
        <div v-if="outputView.long" class="ionote">
          <span class="ionote__text">
            {{ t('tests.card.omitted', { n: outputView.hidden }) }}
          </span>
        </div>
      </div>
      </div>
      </div>
    </div>

    <!-- 输入 / 期望框的右键菜单：只有复制、粘贴两项（通用件，Teleport 到 body） -->
    <ContextMenu
      v-if="boxMenu"
      :x="boxMenu.x"
      :y="boxMenu.y"
      :items="boxMenuItems"
      @select="onBoxMenuSelect"
      @close="boxMenu = null"
    />
  </div>
</template>

<style scoped>
.card__body {
  /* 缓冲区专用行高（2026-11-20）：**必须是整数 px**。
     小数行高在 textarea 里可能被浏览器按整数取整，而行号只是普通 <pre> 文本，
     两者按不同精度落行，就会出现「越往下偏得越多」的累积错位。
     18px ≈ 14.5px × 1.24，与原先的 17.4px 在视觉密度上几乎无差。 */
  --case-line-h: 18px;
  /* 2026-11-20 质感升级：左右内边距统一为 --pane-px（原右侧 6px 的 fallback 不对称），
     上 2px / 下 12px 让标签与卡片头之间不再顶死。 */
  padding: 2px var(--pane-px, 12px) 12px;
  display: grid;
  gap: 10px;
}

.io {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}

/* 输出对比卡默认退成透明壳（2026-11-30）：工作台的三列网格仍直接看见期望 / 实际两个字段；
   只有纵向档（下面 .is-vertical）才真正把它变成一张共框卡片。 */
.compare {
  display: contents;
}

/* 断点一律写成 rem：全局缩放时卡片内容会一起变大，阈值必须同步上移。
   postcss-pxtorem 不处理 at-rule 参数（见 vite.config.js），写成 px 就会脱节。 */
@container (min-width: 35rem) {
  .io {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* 宽容器（底部横跨的评测岛约 980px）：input / Expected / Actual 三块并排。
   判据只看容器宽度，不看停靠侧 —— 右侧岛被拖到同样宽时同样成立，与方案里
   「用 @container 而不是 JS 判 testsPaneSide()」的口径一致。
   做法：`.io` 退成 display: contents，它的两块字段直接成为 `.card__body` 网格项，
   与 Actual 那一块同处一行；窄容器完全不受影响（这条规则只在 ≥56rem 生效）。
   两列 / 三列由「实际输出有没有渲染」决定：没跑过时 Actual 不存在
   （`v-if="showActual"`），剩两块各占一半，不把输入框无谓压窄。 */
@container (min-width: 56rem) {
  .card__body {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 12px;
  }

  .card__body:has(.field--actual) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .io {
    display: contents;
  }
}

.field {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* Buffer 列头（2026-11-20 方案一）：26px、下沿一条 1px 细线，右边挂行数元信息。
   去掉了 10px uppercase / 字距 / 各种上下 margin —— 标题不再像网页表单，而是代码面板的栏头。 */
.field__label,
.field__label--row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 0 0 26px;
  height: 26px;
  min-height: 26px;
  margin: 0;
  padding: 0 10px;
  border-bottom: 1px solid var(--border-soft);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--text-dim);
}

/* 列名不参与收缩（2026-11-20）：窄岛里先让右侧结论走省略号，绝不把「实际输出」
   折成两行撑破 26px 列头。 */
.field__name {
  flex: 0 0 auto;
  white-space: nowrap;
}

/* 实际输出列头（2026-11-20 用户要求）：耗时在左、标题居中、动作在右。
   两侧各一条 1fr 对称列，标题才落在列宽的正中，而不是被右侧动作挤偏。 */
.field__label--row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  justify-content: normal;
}

.field__label--row > .field__status {
  grid-column: 1;
  justify-self: start;
  max-width: 100%;
}

.field__label--row > .field__name {
  grid-column: 2;
  justify-self: center;
}

.field__label--row > .field__head-right {
  grid-column: 3;
  justify-self: end;
}

/* 焦点只提亮栏头文字（2026-11-20 方案一）：不画框、不发光、不做背景变化 */
.card__body .field:focus-within > .field__label,
.card__body .field:focus-within > .field__label--row {
  color: var(--text);
}

.field__actions {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
  margin-right: -2px;
}

/* ---------- 迷你 Buffer：无壳内容区（2026-11-20 行号槽全部移除） ----------
   2026-12-01：正文走字段面 --bg-field（深色默认为纯黑 26% 半透明暗槽），
   叠加一道顶部内阴影，让内容区像嵌进岛面里；侧栏微透时也只会压暗底光。
   2026-12-02：内阴影收进 --io-field-top-shade，浅色主题另给 4% 浓度 ——
   原先写死的 28% 黑在白底上就是顶条下方那条过深的线。 */
.buffer {
  position: relative;
  min-height: 0;
  background: var(--io-field-bg);
  box-shadow: var(--io-field-top-shade);
}

/* 停靠 / 悬浮两态的凹槽底由字段容器统一铺一次；buffer 若再叠同一层透明黑
   会二次叠加成「两道黑」，所以结构化布局里让 buffer 透明。 */
.card__body.is-workbench .buffer,
.card__body.is-vertical .buffer {
  background: transparent;
}

/* 2026-11-20 收尾：输入 / 期望 / 实际输出三块的行号槽全部删掉 —— 这块面板里每个框
   都只有几行，左侧那一列既占宽度又和输出首行抢位置（截图里出现过行号压在内容上）。
   行高仍走 --case-line-h，差异染色 / 截断逻辑不受影响。 */

/* 正文里这两颗是 22×22 的小格（头栏那两颗是 24×24）——
   组件拆开后 .icon-btn 的底座仍留在 TestCaseCard 上，这里必须自带一份，
   否则正文里的按钮会退回 <button> 的 UA 默认样式（渐变底 + 边框）。
   2026-12-02：静止态提到 0.85，让复制 / 粘贴 / 清空与标题文字同属一档柔和亮灰；
   字段悬停 0.95，按钮悬停 / 按下才到全亮，层级仍清楚。 */
.icon-btn {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 4px;
  color: var(--text-dim);
  opacity: 0.85;
  transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}

/* 字段悬停只抬到 0.95；用 :where 包住 .field:hover，保证按钮自身的 hover / active
   规则能凭同等或更高优先级把透明度落到 1。 */
:where(html.is-hoverable) :where(.field:hover) .icon-btn:not(:disabled) {
  opacity: 0.95;
}

:where(html.is-hoverable) .icon-btn:hover:not(:disabled) {
  opacity: 1;
  background: var(--bg-hover);
  color: var(--text);
}

/* 按下态：比悬停再压一档底色，同时保持前景全亮 */
:where(html.is-hoverable) .icon-btn:active:not(:disabled) {
  opacity: 1;
  background: var(--bg-control);
  color: var(--text);
}

/* 触屏没有悬停：静止态就与标题文字同档，别把动作入口压暗 */
:where(html:not(.is-hoverable)) .icon-btn:not(:disabled) {
  opacity: 1;
}

.icon-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

/* 输入 / 期望缓冲（2026-11-20 方案一）：
   无边框、无圆角、无阴影、无焦点光晕、无 hover —— 与旁边的 Monaco 一样，只是一块写字的平面。
   2026-11-20 按用户要求删掉输入 / 期望的行号槽之后，正文直接从 10px 起（左内边距 = 列头内边距，
   两者落在同一条竖线上）；行高仍与 ACTUAL 共用 --case-line-h。 */
.ta {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 76px;
  padding: 6px 10px;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  font-variant-ligatures: none;
  tab-size: 2;
  /* 与 wrap="soft" 同步：长行自动软换行，框内不出现横向滚动条 */
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text);
  caret-color: var(--focus);
  resize: none;
  overflow-y: hidden;
}

.ta:focus {
  outline: none;
}

/* 「框里装不下」的标记（见脚本里的 IO_PREVIEW_TRIGGER 与 overflow 那段）。
   **只给真被截断的情形**（`xxxHidden > 0`）：那种状态下框里确实少了一截正文，底边这条虚线
   是「下面还有东西不在这个框里」的分隔提示；只是超出框高要滚动的那种（字符一个没少）不给
   —— 拖滚动条就能看到全部，浏览器那根滚动条已经把话说完了，再画虚线是噪音（见脚本里的注释）。
   框本身仍然可以打字，所以不能再整框画虚线 —— 那会被读成「这里不能编辑」。
   改成只把底边换成虚线，边框色必须从 --border-soft 提到 --border：前者在浅色主题下几乎看不见，
   1px 的虚线一旦没有对比度就完全白做。
   Actual 那块的虚线画在 `.out-box` 上：描边是外框的属性，`<pre>` 只是内容区。 */
/* 超长截断指示（2026-11-20）：不再用会沿圆角拐弯的 dashed 底边，
   改成框内底部一条极细的渐变虚线 —— 圆角与无边框的纵向模式都能干净呈现。 */
.ta--truncated,
.out-box.is-truncated {
  background-image: repeating-linear-gradient(
    to right,
    color-mix(in srgb, var(--text-faint) 42%, transparent) 0 4px,
    transparent 4px 8px
  );
  background-size: calc(100% - 20px) 1px;
  background-position: center bottom 2px;
  background-repeat: no-repeat;
}

/* 提示行：左边一句说明，右边「复制全部」。**只有截断态才有这一行** —— 那一行既是说明、
   也带着唯一的补救动作；纯溢出态既没有这一行、也没有虚线底边（见脚本里 overflow 那段的注释）。
   用 --text-dim 而不是 --text-faint：这一行说的是「上面那段在框里显示不完」，属于必须看见的信息。 */
.ionote {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  font-size: 10.5px;
  color: var(--text-dim);
}

.ionote__text {
  /* 与卡片头部的 .stale 同款：唯一能缩的一格，窄下来自己截断 */
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 输出外框只负责把「诊断提示 + 缓冲区」放在一起：没有底色 / 描边 / 圆角 */
.out-box {
  position: relative;
  min-height: 0;
}

/* 框内顶部的系统提示（目前只有编译期诊断：「源码含除以零…输出结果不可预期」）。
   - 颜色是**专用的一支鹅黄**（`--hint-goose`），不是 `--warn`：2026-10-26 晚用户指定「鹅黄，
     不要绿」，而 `--warn` 深色是偏褐的金、浅色是偏橄榄的黄褐，压在这里会被读成灰绿。
     它只服务这一处，也就不跟页签未保存点、通知那批警告色联动。
   - 字号比正文（14.5px）小一号，且用正文字体而不是等宽：它是「关于这次输出的一句话」，
     不是输出本身，等宽会读成「这也是程序打印的」。
   - 必须读完，所以不截断，窄面板下折行。 */
.out-box__note {
  margin: 0;
  padding: 7px 9px 0;
  /* 编译期警告不对应判定结果：与「输出为空」同灰（2026-12-06） */
  color: var(--io-empty);
  font-size: 12px;
  line-height: 1.5;
}

.ionote__btn {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 4px;
  /* 同 .ta--truncated：浅色主题下 --border-soft 淡到只剩文字，按钮会读不出是按钮 */
  border: 1px solid var(--border);
  background: var(--bg-control);
  color: var(--text-dim);
  font-size: 10.5px;
  white-space: nowrap;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

:where(html.is-hoverable) .ionote__btn:hover {
  background: var(--bg-control-hover);
  border-color: var(--border);
  color: var(--text);
}

/* 分项视图（props.roomy）的 ACTUAL：**放开上限**，高度交给内容（2026-11-19 审查后改）。
   原来三面一律 480，是因为「同一屏里两块字要对齐」；但 .case-viewport 本身已经是唯一
   纵向滚动区，480 的封顶等于在里面又套一层小滚动条 —— 长输出时滚轮要么卡在内层，
   要么一路串到底，手感是飘的。
   ⚠️ 只放开只读的 ACTUAL：input / Expected 是可编辑框，无限长会把另一块挤出屏幕
   （脚本里的 maxIOHeight 仍是 480），这一条不对称是刻意的。 */
.card__body[data-roomy] .out {
  max-height: none;
}

.out {
  margin: 0;
  min-height: 76px;
  max-height: 360px;
  overflow: auto;
  padding: 6px 10px;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  font-variant-ligatures: none;
  tab-size: 2;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text);
  cursor: text;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--text-faint) 30%, transparent) transparent;
}

/* 岛内两块数据面（输入框 / 输出面）的滚动条退回**标准条**（2026-12-06 用户报）。
   原来这两处写的是 `scrollbar-width: thin` + 30% 淡色：那是全站「安静」口径，代价是
   macOS 默认的覆盖式滚动条**静止时一根线都不出现**，滚起来才发现内容被裁掉了 ——
   用户的话是「没有出现滚动条，无法上下滑动来看看内容」。
   这里把两样写回 auto（`scrollbar-width` 一旦非 auto，Chromium 就忽略 ::-webkit-scrollbar
   那套样式），宽度按岛内的尺度收到 8px。
   ⚠️ 平台差异：Windows / 系统设了「始终显示滚动条」的 macOS 上，这就是一根常显的 8px 条；
   默认的 macOS 覆盖式滚动条仍由系统决定何时画（CSS 管不着）—— 所以**岛这一层**的常显
   不靠它，靠上面 `useOverlayScrollbar(..., { persist: true })` 那根自绘滑块。 */
.card__body .ta,
.card__body .out {
  scrollbar-width: auto;
  scrollbar-color: auto;
}

.card__body .ta::-webkit-scrollbar,
.card__body .out::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

/* 全局那条是「11px 条 + 3px 透明边」（实心 5px）；8px 的条里留 4px 实心才抓得住 */
.card__body .ta::-webkit-scrollbar-thumb,
.card__body .out::-webkit-scrollbar-thumb {
  border-width: 2px;
}

/* 系统说明行（2026-12-06）：评测补的那句不是程序输出 —— 不占行号槽，
   字号 / 行高与编译期警告（.out-box__note）同一档；颜色跟判定结果走，
   没有对应判定时与「输出为空」同灰。 */
.out-detail {
  display: block;
  color: var(--io-empty);
  font-size: 12px;
  line-height: 1.5;
}

.out-detail[data-tone='ok'] {
  color: var(--ok);
}

.out-detail[data-tone='err'] {
  color: var(--fail);
}

.out-detail[data-tone='warn'] {
  color: var(--warn);
}

.out-detail[data-tone='re'] {
  color: var(--err);
}

.out-detail[data-tone='info'] {
  color: var(--info);
}

.out.code-lines .out-detail {
  padding: 0 10px 0 30px;
}

/* 外框的 `overflow: hidden` 会把浏览器画在 `<pre>` 外面的默认 outline 裁掉，
   于是 Tab 到这里就看不出焦点（改动前 `.out` 自己就是框，outline 还在外面看得见）。
   焦点态改为给外框描边上色，判据与 `.ta:focus` 同一条：用户看到的都是「这块框亮了」。 */
.out:focus {
  outline: none;
}

/* ---------- 判定态（2026-11-20）：轻语义底色 + 轻边框，文字克制不刺眼 ---------- */
/* 判定色只落在文字上（2026-11-20 方案一）：绝不把整块缓冲区铺成淡绿 / 淡红 */
.card__body[data-status='passed'] .out {
  color: var(--ok-soft);
}

.card__body[data-status='failed'] .out,
.card__body[data-status='error'] .out {
  color: var(--fail-soft);
}

.card__body[data-status='failed'] .out.is-diffed {
  color: var(--text);
}

/* 空输出提示：用 UI 字体，与真实等宽数据划清界线；2026-11-30 再压一档 ——
   12px + 25% 前景，避免和「程序真的打印了这几个字」混淆。 */
.out.is-empty {
  font-family: var(--ui-font);
  font-size: 12px;
  color: var(--io-empty);
  opacity: 1;
}

.out.is-empty.is-hint {
  color: var(--io-empty);
  opacity: 1;
}

/* ---------- 差异染色（2026-11-09 加；当晚由「铺底色」改成「只换字色」）----------
   `.mk` 只出现在 ACTUAL / EXPECTED 两个框的行内片段上，三种 kind 一一对应：

     replace  与期望不同的那一段               → WA 红（--fail）
     extra    实际输出多出来的那一段            → RE 黄（--err）
     missing  期望里有、实际没打出来的那一段     → RE 黄（--err）

   不铺底、不加描边、不改字重：一段 60 列的输出里，几个字换色比刷一片底色更容易一眼找到，
   也不会在折行时被切成两截色块。⚠️ 纯空白的差异段在 outputDiff.js 里已经换成
   `·` / `⇥` / `↵` —— 空格染红了还是空格，只能靠字形把它显出来。 */
.mk--replace {
  color: var(--fail);
}

.mk--extra,
.mk--missing {
  color: var(--err);
}

/* 悬停某一处差异时，两侧同一个 pair 的标记一起亮（2026-11-09 深夜）。
   不能用底色、也不能改字重：底色就是刚撤掉的那种「高亮框」，字重会改变字符宽度 ——
   在 <pre> 里那就是整行跟着错位。所以只留下划线，它只参与绘制、不参与排版。 */
.mk.is-lit {
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 2px;
}

/* 期望侧「对应着不同」的那一段（quiet）：平时完全不着色，只在悬停实际侧那一处时亮起来。
   必须排在 .mk--replace 之后 —— 同为单类选择器，靠顺序才盖得掉那份红色。 */
.mk--quiet {
  color: inherit;
}

.mk--quiet.is-lit {
  color: var(--fail);
}

/* 期望输出在「有内容没打出来」时换成只读视图（textarea 由浏览器画字，没法只染几个字符）。
   除了 pre 必须自己声明的空白处理，尺寸全部沿用 .ta —— 两个形态要看得出是同一个框。 */
.ta--view {
  margin: 0;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  cursor: text;
}

/* ---------- 窄容器下的降级 ----------
   容器是 TestPanel 里 .cases 的 inline-size（约等于面板宽度 − 16px 内边距 − 滚动条）。
   正文这一侧只在两档上让步，头栏那两档（gap / 「结果待重测」）留在 TestCaseCard 里。 */
@container (max-width: 22.5rem) {
  /* 正文：左内边距跟 --pane-px 走（侧栏回落 12px）—— 左轨不能因为面板变窄就断掉；
     省宽度从右侧出。纵向与基础值一致（上 0 / 下 10），标题与 INPUT 的间隔不因窄屏变大。
     gap 4px 配 .io 的 8px：Actual 那行标签行高定死在 1.4em = 14px、文字白留 1px，
     另有 margin-top 4px（见 .field__label--row 的注释），
     所以 4 + 4 + 1 = 9px，与 input → Expected 那处的 8 + 1 = 9px 齐平。 */
  .card__body {
    padding: 0 var(--pane-px, 6px) 10px var(--pane-px, 12px);
    gap: 4px;
  }

  .io {
    gap: 8px;
  }

  /* 横向 9px 不能跟着收：代码文字要停在 12 + 1 + 9 = 22px 的左轨上 */
  .ta,
  .out {
    padding: 7px 9px;
  }
}

/* 再挤一档：提示行把说明文字让位给「复制全部」那颗按钮 —— 它才是能点的东西。
   只对**带按钮的那种提示行**（两个输入框底下的截断态）让位；输出块底下那行没有按钮，
   藏掉就剩一条空行，所以用 :has 把它们区分开。 */
@container (max-width: 15.625rem) {
  .ionote:has(.ionote__btn) .ionote__text {
    display: none;
  }
}

/* ------------------------------------------------------------ 工作台档（方案一） */
/* 2026-11-21 Bento 重构：左侧样例轨彻底裸化（无通栏竖线），右侧三列改成三张独立
   圆角槽位 —— 与纵向岛同一套「外 10 / 槽 6 / 控件 6」的同心圆角秩序。槽与槽之间
   靠 8px 间隙分界，不再画任何横平竖直的通栏线。 */
.card__body.is-workbench {
  display: grid;
  /* 三列 + 两枚 8px 竖缝（2026-11-30）：默认各 1fr 严格三等分；
     拖过竖缝后由根节点的 --wb-col-* 接管（三个 fr 恒和为 3），列距交给缝本身。 */
  grid-template-columns:
    minmax(0, var(--wb-col-a, 1fr))
    var(--wb-split, 8px)
    minmax(0, var(--wb-col-b, 1fr))
    var(--wb-split, 8px)
    minmax(0, var(--wb-col-c, 1fr));
  column-gap: 0;
  row-gap: 8px;
  height: 100%;
  min-height: 0;
  /* 左 2px：紧贴裸轨、把剩余呼吸让给槽与槽之间；上 / 下 8px 与轨底动作区同档 */
  padding: 8px 8px 8px 2px;
  box-sizing: border-box;
}

/* 三列之间的可拖拽竖缝：8px 热区原本就是列间距；中央 2×28 的抓手只在
   悬停时亮起，不画通栏线（与纵向岛的横缝同一套语汇）。 */
.card__body.is-workbench .wb-splitter {
  position: relative;
  min-width: 0;
  cursor: col-resize;
  touch-action: none;
}

.card__body.is-workbench .wb-splitter::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 2px;
  height: 28px;
  border-radius: 4px;
  background: transparent;
  transform: translate(-50%, -50%);
  transition: background-color 0.14s ease;
}

/* 拖动期间不靠 :hover 判据：指针可能滑出 8px 热区（触屏更是没有 hover），
   但被捏住的那一枚必须一直是亮的，否则会一亮一灭地闪。 */
.card__body.is-workbench .wb-splitter.is-active::after,
:where(html.is-hoverable) .card__body.is-workbench .wb-splitter:hover::after {
  background: var(--text-faint);
}

/* `.io` 原来只是两列输入框的容器；工作台里它退成透明，让三块字段直接成为网格项 */
.card__body.is-workbench .io {
  display: contents;
}

/* 独立圆角槽：1px 极淡描边 + 微底色，替掉原有的两条通栏竖线与一列表头横线 */
.card__body.is-workbench .field {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border-soft) 72%, transparent);
  border-radius: 6px;
  /* 2026-12-01：评测卡片改走相对暗槽 --bg-field（纯黑 26%），
     在停靠 / 悬浮两种岛面上都稳定下陷。 */
  background: var(--io-field-bg);
  overflow: hidden;
  transition: border-color 0.14s ease;
}

/* 三档统一迷你编辑器后（2026-11-30）：工作台不再单独染失败描边，判定交给顶条胶囊；
   聚焦也只提亮标题，不再换整圈描边（与纵向岛一致）。 */

/* 列头（2026-11-21）：28px、11px、全部靠左；不再画下边线，靠字号与颜色区分标题 / 正文。 */
.card__body.is-workbench .field__label,
.card__body.is-workbench .field__label--row {
  flex: 0 0 28px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  height: 28px;
  min-height: 28px;
  margin: 0;
  padding: 0 10px;
  border-bottom: 0;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
  color: var(--text-dim);
}

/* 实际输出列头：标题在前、耗时紧跟（`实际输出 · 0.0 ms`），工具安静贴右。
   模板顺序是「耗时 → 标题 → 工具」，这里用 order 调成阅读顺序；
   纵向岛的三段网格不读这几条，排布一个字都不动。 */
.card__body.is-workbench .field__label--row {
  gap: 6px;
}

.card__body.is-workbench .field__label--row > .field__name {
  order: 1;
}

.card__body.is-workbench .field__label--row > .field__head-right {
  order: 3;
  margin-left: auto;
}

.card__body.is-workbench .field__head-right {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}

/* 旧的「实际输出 · 0.0 ms」状态位已由迷你顶条的「胶囊 + 中性耗时」取代（2026-11-30） */

.card__body.is-workbench .field__actions {
  margin-right: 0;
  clip-path: none;
}

/* 三个数据面：撑满槽位剩余高度。槽内不再叠第二层底，正文从列头那条 10px 竖线起。 */
.card__body.is-workbench .buffer {
  flex: 1 1 auto;
  display: flex;
  min-height: 0;
  background: transparent;
  margin: 0;
}

.card__body.is-workbench .buffer > .ta,
.card__body.is-workbench .buffer > .out {
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
}

.card__body.is-workbench .ta {
  height: auto;
  padding: 6px 10px 8px;
  overflow: auto;
}

/* 输出外框在槽内退成纯内容面：底色 / 描边 / 圆角全部上交给槽位，避免双层材质 */
.card__body.is-workbench .out-box {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  overflow: hidden;
}

.card__body.is-workbench .out {
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
  max-height: none;
  padding: 6px 10px 8px;
  overflow: auto;
}

/* 「运行后在此显示输出」是引导语，不是系统结论 —— 不用鹅黄，退到空态最淡一档 */
.card__body.is-workbench[data-status='idle'] .out.is-empty.is-hint {
  color: var(--io-empty);
}

.card__body.is-workbench .ionote {
  margin: 0 10px 8px;
}

/* ------------------------------------------------- 栈式工作台（2026-12-06 加） */
/* 岛宽不到「三列并排」的下限（约 720px，判据在 TestsPane 的 dockStage）时，
   右侧三块改成上下排布：每块占满整宽、保底 10rem 高，岛矮时整块正文自己滚
   —— 用户原话「可以有滚动条」。三列各剩 70–120px、列头与正文挤成一团的那一档
   从此不再出现；再窄就整座岛退回侧栏评测栏（那边连样例轨一起让位）。 */
.card__body.is-workbench.is-stacked {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 工作台那套是「左 2px 贴轨」，栈式里左右都收进 8px：下面三块是独立卡片，
     与轨之间要留出和「卡片与卡片」同样的呼吸。 */
  padding: 8px;
  overflow-x: hidden;
  overflow-y: auto;
  /* 滚到底不再把滚轮往外抛（岛下面就是编辑区 / 页面） */
  overscroll-behavior: contain;
  /* 原生条藏掉，改全站那套覆盖式滑块（见脚本里的 useOverlayScrollbar(cardBodyEl)，
     样式在 base.css）：原生条是占位的，出现时把三块卡片挤窄 11px、滚回去又跳回来。 */
  scrollbar-width: none;
}

/* 栈式这一档的滚动条走全站那套覆盖式滑块（挂在 body 上、不占宽、滚动时淡入）：
   这里只把原生条彻底藏掉（`scrollbar-width: none` 管新版内核，这条管 WebKit 老路径），
   滑块本体的几何与显隐见 useOverlayScrollbar 文件头。 */
.card__body.is-workbench.is-stacked::-webkit-scrollbar {
  width: 0;
  height: 0;
}

/* 三块各占一整行：`.io` / `.compare` 在工作台档已经是 display: contents，
   这里只需把「网格项」换成「纵向 flex 项」。
   高度口径（2026-12-06 四报「滚动条为什么在输入框之内、不在岛上」）：
   **卡片跟着内容长，滚的是正文这一层** —— flex-basis auto = 内容高（输入 / 期望的
   min-height 由脚本按内容写、封顶 480，实际输出按 pre 的自然高），min-height 12rem 是空
   样例的兜底；`flex-shrink: 0` 保证岛矮时也不把卡片压到内容以下（那会逼出框内滚动条、
   两条轴）。岛富余时 flex-grow 仍把它们拉开铺满。 */
.card__body.is-workbench.is-stacked .field {
  flex: 1 0 auto;
  min-height: 12rem;
}

/* ⚠️ 下面两条必须写到 5 个类：`.card__body.is-mini .buffer`（4 个类）把 basis 钉成 0，
   而且在文件里更靠后 —— 用 4 个类的栈式规则会被它压死（第一版就是这样：卡片仍是
   12rem，输入框却已经长到 448，直接从卡里溢出去）。
   `flex: 1 0 auto` = basis 走内容（输入框的 min-height / pre 的自然高），富余空间再拉高。 */
.card__body.is-workbench.is-stacked .field .buffer,
.card__body.is-workbench.is-stacked .field .out-box {
  flex: 1 0 auto;
  /* 封顶也得压在这一层：textarea 的 max-content 高就是它整段内容（实测 60 行 = 1096px），
     buffer 的 basis 是 auto，不封住它，卡片会跟着长到 1124px —— 框内那根条就白设了。 */
  max-height: 480px;
}

/* 实际输出也要按内容长（pre 的自然高），封顶 480px 之后再回框内滚 ——
   一份几千行的输出不该把卡片撑成几屏。 */
.card__body.is-workbench.is-stacked .field .out {
  flex: 1 0 auto;
  max-height: 480px;
}

/* 两枚竖缝调的是列宽，栈式里没有列可调 —— 整块摘掉，字段之间只留 8px 间隙。
   （想调上下占比得另做一套横向拖动数学，这一档的诉求是「能操作」而不是「可微调」。） */
.card__body.is-workbench.is-stacked .wb-splitter {
  display: none;
}

/* ---------------------------------------------------------- 电脑窄屏底部面板横向 2~3 列（LAYOUT_SPEC §3.3） */
.card__body.is-narrow-horizontal {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  height: 100%;
  min-height: 0;
  padding: 6px 8px 8px;
  box-sizing: border-box;
}

.card__body.is-narrow-horizontal.is-two-col {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.card__body.is-narrow-horizontal .io,
.card__body.is-narrow-horizontal .compare {
  display: contents;
}

.card__body.is-narrow-horizontal .field {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border-soft) 72%, transparent);
  border-radius: 6px;
  background: var(--bg-field);
  overflow: hidden;
}

.card__body.is-narrow-horizontal .field--input {
  order: 1;
}

.card__body.is-narrow-horizontal .field--actual {
  order: 2;
}

.card__body.is-narrow-horizontal .field--expected {
  order: 3;
}

.card__body.is-narrow-horizontal .field__label,
.card__body.is-narrow-horizontal .field__label--row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 26px;
  padding: 0 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--border-soft) 55%, transparent);
  background: transparent;
}

.card__body.is-narrow-horizontal .buffer,
.card__body.is-narrow-horizontal .out-box {
  flex: 1 1 0;
  min-height: 0;
  border: none;
  border-radius: 0;
  background: transparent;
}

.card__body.is-narrow-horizontal .ta,
.card__body.is-narrow-horizontal .out {
  height: 100%;
  min-height: 0;
  overflow: auto;
}

.field__add-expected {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 6px;
  border: 1px solid color-mix(in srgb, var(--border-soft) 80%, transparent);
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  font-family: var(--ui-font);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
}

:where(html.is-hoverable) .field__add-expected:hover {
  color: var(--text);
  background: var(--bg-hover);
}

/* 容器宽度较窄时自动降级为 2 列（预期输出换行铺满）或单列纵向防挤压 */
@container tc-pane (max-width: 520px) {
  .card__body.is-narrow-horizontal {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-rows: minmax(110px, 1fr);
    height: auto;
    min-height: 100%;
  }

  .card__body.is-narrow-horizontal:not(.is-two-col) .field--expected {
    grid-column: 1 / -1;
  }
}

@container tc-pane (max-width: 360px) {
  .card__body.is-narrow-horizontal,
  .card__body.is-narrow-horizontal.is-two-col {
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: minmax(110px, auto);
    height: auto;
    min-height: 100%;
  }
}

/* ---------------------------------------------------------- 纵向停靠档（升级版方案三） */
/* 侧栏 / 停靠岛（2026-11-30 升级版方案三）：
   · 上方「输入」独立迷你编辑器卡片；
   · 中间一条可拖拽横缝（长输入拉高输入、长输出拉高输出）；
   · 下方「输出对比」一张卡：期望 | 实际共用外框，内部只一条 1px 竖线；
     窄于 360px 自动上下堆叠，长数组折行不再挤成两窄列。 */
.card__body.is-vertical {
  display: flex;
  flex-direction: column;
  gap: 0;
  height: 100%;
  min-height: 0;
  padding: 0;
  /* 2026-12-06 用户报「上下三个评测栏时没有兜底高度、也没有滚动条、内容挤成一团」：
     岛矮到装不下两块的下限时，原来正文只会往下溢出，被 `.pane` 的 overflow:hidden
     整块裁掉 —— 既没有条、也滚不动。这里让**正文这一层**自己滚（与栈式同一套口径）：
     原生条藏掉，滑块交给脚本里那根 useOverlayScrollbar(cardBodyEl)。 */
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.card__body.is-vertical::-webkit-scrollbar {
  width: 0;
  height: 0;
}

.card__body.is-vertical .io {
  display: flex;
  /* 装得下时铺满（flex-grow 1、basis 0）；装不下时**不许被压扁** —— 下限由两块各自的
     min-height + 9px 横缝撑出来，否则 io 先缩到 0，两块直接从框里溢出去，滚的就不是
     正文这一层了。 */
  flex: 1 1 0;
  flex-direction: column;
  min-height: max-content;
  gap: 0;
}

/* 上下占比由根节点上的 --io-top（25–75，默认 45）控制。
   下限（2026-12-06）：输入 96px ≈ 顶条 26 + 三行多；对比卡并排时 96px 仍是两列各三行。
   岛高不够就用正文这一层的滚动兜底，而不是把两块压到只剩顶条。 */
.card__body.is-vertical .io > .field--input {
  flex: var(--io-top, 45) 1 0;
  min-height: 96px;
}

.card__body.is-vertical .io > .compare {
  flex: calc(100 - var(--io-top, 45)) 1 0;
  min-height: 96px;
}

/* 拖拽横缝：9px 热区里藏一枚 32×3 的抓手，悬停提亮；不画通栏线 */
.card__body.is-vertical .io-splitter {
  position: relative;
  flex: 0 0 9px;
  cursor: row-resize;
  touch-action: none;
}

.card__body.is-vertical .io-splitter::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 32px;
  height: 3px;
  border-radius: 4px;
  background: var(--io-card-line);
  transform: translate(-50%, -50%);
  transition: background-color 0.14s ease;
}

/* 与竖缝同一条纪律：拖动期间把手常亮，不跟 :hover 走（见上面 wb-splitter 的注释）。 */
.card__body.is-vertical .io-splitter.is-active::after,
:where(html.is-hoverable) .card__body.is-vertical .io-splitter:hover::after {
  background: var(--text-faint);
}

/* 迷你编辑器（2026-12-01 Z 轴统一）：卡片正文走相对暗槽 --bg-field，
   6px 同心圆角，边界只压 4.5% 白微缝；顶部 26px 顶条保持 --io-head-bg 的微亮唇边，
   内容区由内阴影压暗 —— 停在 #111113 或 #151518 上都读成同一只凹槽。 */
.card__body.is-mini .field {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--io-card-line);
  /* 圆角取 6px 而不是原型建议的 8px：仓库圆角只有 10 / 6 / 4 三档（HANDOFF §1.A），
     这是嵌在 10px 岛里的子卡片，6px 正好是「外框减内距」的同心档。 */
  border-radius: 6px;
  /* 2026-12-01：迷你编辑器卡片走相对暗槽，不再写死 #11151e。 */
  background: var(--io-field-bg);
  overflow: hidden;
}

/* 输出对比卡（2026-11-30）：期望 / 实际共用一个外框与圆角，内部只一条 1px 竖线 ——
   不再摆两张独立卡片、不再有中间的双重竖边与圆角碎片。 */
.card__body.is-vertical .compare {
  display: grid;
  grid-auto-rows: minmax(0, 1fr);
  grid-template-columns: repeat(2, minmax(0, 1fr));
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--io-card-line);
  border-radius: 6px;
  /* 输出对比卡同样用相对暗槽，保证期望 / 实际文本对比度。 */
  background: var(--io-field-bg);
  overflow: hidden;
}

.card__body.is-vertical .compare > .field {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.card__body.is-vertical .compare > .field + .field {
  border-left: 1px solid var(--io-card-line);
}

/* 尚未运行时只有期望一侧：独占整张对比卡 */
.card__body.is-vertical .compare > .field--expected:only-child {
  grid-column: 1 / -1;
}

/* Buffer 原本铺 --bg-panel（与岛面同色），会盖掉卡片正文的编辑区色 —— 在纵向档里让位 */
.card__body.is-mini .buffer {
  background: transparent;
}

/* 顶条 26px：相对代码岛面亮 2.4%（--io-head-bg），在暗槽上方形成微亮唇边；
   底部 4.5% 微缝收口；标题左对齐、11px、低对比，聚焦时由全局规则提亮到 --text。 */
.card__body.is-mini .field__label,
.card__body.is-mini .field__label--row {
  flex: 0 0 26px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  height: 26px;
  min-height: 26px;
  margin: 0;
  padding: 0 10px;
  border-bottom: 1px solid var(--io-card-line);
  background: var(--io-head-bg);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
}

/* 顶条右侧：行数角标 + 工具。工具默认 45% 淡出，悬停卡片 / 聚焦时清晰 */
.card__body.is-mini .field__head-right {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  margin-left: auto;
}

.card__body.is-mini .field__count {
  flex: 0 0 auto;
  font-size: 10px;
  color: var(--text-faint);
  opacity: 0.7;
  white-space: nowrap;
}

/* 2026-12-02：容器不再额外压一层 0.45 —— 那会和 .icon-btn 的透明度相乘，
   把标题栏右侧工具压到几乎看不见；现在只由按钮自己的 0.6 / 0.85 / 1 三档控制。 */
.card__body.is-mini .field__actions {
  margin-right: -4px;
}

/* ACTUAL 顶条：标题 → 状态胶囊 → 中性耗时 → 工具贴右 */
.card__body.is-mini .field__label--row > .field__name {
  order: 1;
}

.card__body.is-mini .field__label--row > .field__head-left {
  order: 2;
}

.card__body.is-mini .field__label--row > .field__head-right {
  order: 3;
  margin-left: auto;
}

.card__body.is-mini .field__head-left {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

/* 微状态胶囊：柔和语义底 + 同色字，只占 10px 高；耗时退回中性灰，不抢状态色 */
.card__body.is-mini .field__verdict {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--verdict-tone, var(--text-dim));
  background: color-mix(in srgb, var(--verdict-tone, var(--text-dim)) 15%, transparent);
}

.card__body.is-mini .field__verdict[data-tone='ok'] {
  --verdict-tone: var(--ok);
}

.card__body.is-mini .field__verdict[data-tone='warn'] {
  --verdict-tone: var(--warn);
}

.card__body.is-mini .field__verdict[data-tone='err'],
.card__body.is-mini .field__verdict[data-tone='re'] {
  --verdict-tone: var(--fail);
}

.card__body.is-mini .field__verdict[data-tone='info'],
.card__body.is-mini .field__verdict[data-tone='running'] {
  --verdict-tone: var(--info);
}

.card__body.is-mini .field__time {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 满铺态：缓冲区直接铺满分栏，没有壳子装饰 */
.card__body.is-mini .buffer {
  flex: 1 1 0;
  display: flex;
  min-height: 0;
}

.card__body.is-mini .buffer > .ta,
.card__body.is-mini .buffer > .out {
  flex: 1 1 0;
  width: 100%;
  min-height: 0;
}

.card__body.is-mini .ta {
  height: auto;
  /* 左右统一 10px：与同屏的期望 / 实际输出（.out）同一条内边距轮廓。 */
  padding: 6px 10px 10px;
  overflow: auto;
  /* 滚动条不在这里定：2026-12-06 起岛内两处数据面统一走上面那条
     `.card__body .ta, .card__body .out` 的可见标准条（8px）。
     原来这里写的 `scrollbar-width: thin` 优先级更高，会把那条整段压掉。 */
}

.card__body.is-mini .out-box {
  display: flex;
  flex: 1 1 0; /* 关键：满高分栏里它必须吃掉字段剩余高度，否则 buffer 高度为 0、输出被裁空 */
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.card__body.is-mini .out {
  flex: 1 1 0;
  height: auto;
  min-height: 0;
  max-height: none;
  padding: 6px 10px 10px;
  overflow: auto;
}

/* 行号槽（2026-11-30 升级版方案三）：24px、20% 白、等宽，与右侧编辑器的行号列镜像；
   空态也保留一个淡淡的 1，不再是黑洞。 */
/* 「誊进期望」的箭头随布局转向（见窄栏容器查询），给一个短过渡 */
.card__body.is-mini .io-arrow {
  transition: transform 160ms ease;
}

.card__body.is-mini .gutter {
  flex: 0 0 24px;
  display: flex;
  flex-direction: column;
  padding: 6px 6px 10px 4px;
  overflow: hidden;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  text-align: right;
  color: var(--io-gutter);
  user-select: none;
  pointer-events: none;
}

.card__body.is-mini .gutter span {
  flex: 0 0 var(--case-line-h);
  height: var(--case-line-h);
}

/* 空态只留一个更轻的「1」（2026-11-30）：14.5px 与顶栏同重，空白时反而抢眼 */
.card__body.is-mini .gutter.is-empty {
  font-size: 12px;
}

/* ACTUAL 行视图：行号 + 文本逐行；WA 只给不一致的逻辑行铺浅红底 + 2px 指示条 */
.card__body.is-mini .out.code-lines {
  padding: 6px 0 10px;
}

.card__body.is-mini .code-line {
  display: flex;
  align-items: flex-start;
  min-height: var(--case-line-h);
}

.card__body.is-mini .code-line__no {
  flex: 0 0 24px;
  padding: 0 6px 0 4px;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  color: var(--io-gutter);
  text-align: right;
  user-select: none;
}

.card__body.is-mini .code-line__text {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 10px 0 6px;
  font-family: var(--mono-font);
  font-size: 14.5px;
  line-height: var(--case-line-h);
  color: var(--text);
  white-space: pre-wrap;
  word-break: break-word;
}

.card__body.is-mini .code-line.is-mismatch {
  background: var(--diff-line-bg);
  box-shadow: inset 2px 0 0 var(--diff-line-bar);
}

/* 行级红底已经指认了位置，行内差异段不再重复染字色（2026-11-30）：
   保留 `.mk` 只为「悬停某一处 → 两侧同 pair 一起画下划线」这套联动。 */
.card__body.is-mini .code-line__text .mk {
  color: inherit;
}

/* 判定失败也不再整段染字色（2026-11-30）：由上面的行级底色指认错在哪一行 */
.card__body.is-mini .field--actual .out {
  color: var(--text);
}

/* 空态提示不受「正文恒 --text」影响（2026-11-30）：25% 前景 + 12px，
   和真实等宽输出明显分层，不再像程序真的打印了这几个字。 */
.card__body.is-mini .field--actual .out.is-empty,
.card__body.is-mini .field--actual .out.is-empty.is-hint {
  color: var(--io-empty);
  opacity: 1;
}

.card__body.is-mini .ionote {
  margin: 0 10px 8px;
  padding: 0;
}

/* 窄栏（<360px）自动堆叠（2026-11-30）：期望在上、实际在下，共用一个外框；
   长数组不再被 50/50 劈成两窄列、一折行就难比对。
   ⚠️ 堆叠后同一块高度要装下两行，把手必须默认上移（30/70），否则每一行只剩半高；
   用户亲手拖过横缝则不覆盖（is-split-custom），手动比例优先。 */
@container (max-width: 22.5rem) {
  /* ⚠️ 选择器必须写到 `.io >`（与上面那条 flex 规则同特异性，靠「后到者胜」压住它；
     只写 `.card__body.is-vertical .compare` 是 3 个类，会被 4 个类的 flex 规则压死 ——
     第一版就是这样，堆叠后两行各只剩 55px，等于没兜底）。 */
  .card__body.is-vertical .io > .compare {
    grid-template-columns: minmax(0, 1fr);
    /* 堆叠后一张卡里要装两行：下限跟着翻倍（并排时 96px 是「两列各 96」，
       上下排之后 96 就变成「两行各 48」—— 顶条 26 + 20px 正文，一行都读不全）。
       岛高不够由正文这一层滚动兜底（见 .card__body.is-vertical 的 overflow）。 */
    min-height: 176px;
  }

  .card__body.is-vertical .compare > .field + .field {
    border-left: 0;
    border-top: 1px solid var(--io-card-line);
  }

  .card__body.is-vertical:not(.is-split-custom) .io > .field--input {
    flex: 30 1 0;
  }

  .card__body.is-vertical:not(.is-split-custom) .io > .compare {
    flex: 70 1 0;
  }

  /* 堆叠后期望在上、实际在下：「誊进期望」的 ← 转 90° 朝上；并排（含工作台三列）不转 */
  .card__body.is-vertical .io-arrow {
    transform: rotate(90deg);
  }
}
</style>
