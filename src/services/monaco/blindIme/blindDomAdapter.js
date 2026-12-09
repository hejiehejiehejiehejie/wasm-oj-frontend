/**
 * blindIme/blindDomAdapter —— 盲写模式的焦点路由与 DOM 适配器（阶段 3 / 5）。
 *
 * 【它替代了什么】`textareaCompat/domAdapter.js` 那套是在 Monaco 既有的
 * `textarea.inputarea` 上打补丁（拦截 beforeinput / 监视 .ime-input / 组字后补发），
 * 补丁与实际宿主是同一个节点，互相抢事件，Chrome 走 EditContext 时更是整套旁路。
 * 这里换一条路：**我们自带输入宿主**。`inputarea` 的 `inputmode` 被钉成 `none`
 * （软键盘不再认它），焦点一律路由到离屏的 `.blind-ime-proxy`，屏幕上的一切文字
 * 都由 `sentinelEngine` 的决策 + `editor.trigger` 写进 Model。
 *
 * 【为什么代理里恒留哨兵】输入法需要一个「光标前的可删字符」才能正常组字/退格；
 * 代理框的内容永远是那两个下划线（`'__'`，见 sentinelEngine.js），用户在 Model 里看到的
 * 文字与这个框再无关系，
 * 于是搜狗那条「英文预测把旧词重组合回去」的路径被彻底切断（详见 sentinelEngine.js）。
 *
 * 【双代理乒乓（2026-12 真机修复）】只有一个代理框时，收尾必须靠「失焦 → 回焦」把旧
 * `InputConnection` 逼死。安卓会把这两步合并成一次焦点变更（同一个 view 只算一次），
 * 搜狗那边旧的输入连接根本没断，于是：
 *   - 正在输入的英文预测词会跟着光标跑；
 *   - 输入符号之后旧字母又被重组合上来。
 * 现在改成两个完全对等的代理框轮换：结账时把文本同步落到**旧光标**，然后把焦点
 * **单向**交给另一只干净的框（绝不回弹）。旧框退役期间输入法补发的 compositionend /
 * input 全部由 `event.target !== 活跃框` 的门卫丢掉，绝不二次写进 Model。
 *
 * 【四条不变量】
 *   1. `syncingProxy` 期间的一切输入事件都必须丢弃 —— 我们自己在写 `proxy.value`，
 *      浏览器/输入法可能因此补发 input，不挡就会自己喂自己。
 *   2. 组字期间**只画 ghost，不写 Model**；唯一写入口是 `commit` 决策。
 *   3. 每次 `resetProxy === true` 的决策执行完必须立刻把代理恢复成纯哨兵，否则
 *      下一拍会在「上一拍的正文」上继续算，重字就是这么来的。
 *   4. 任何「光标要动了」的信号（pointerdown 捕获、外部 cursor 变化）都必须先把组字
 *      结清并切到干净框，绝不把未提交的预览挂在移动后的光标上。
 *
 * 【两道补丁（2026-12 真机复测）】
 *   - **组字锚点**：`onDidChangeCursorPosition` 触发时，光标**已经**在新位置了。这时若用
 *     `type` 结账，旧词就被写到新光标处。所以组字一开始就快照 `{ lineNumber, column,
 *     model }`，光标被外部挪走时改走 `insertTextAtAnchor`：在锚点插一段、
 *     再把用户的新光标按插入长度修正回来（见 `insertTextAtAnchor`）。
 *   - **切框回声盾**：换框后 15–150ms 内，安卓搜狗会把旧 `InputConnection` 的缓存**回吐
 *     进新活跃框**。那发事件的 target 正是新代理框，门卫拦不住。落盘时记下
 *     `{ text, at }`，180ms 内内容与它一模一样（或带它做前缀）的事件按回声处理。
 *
 * 【与既有 domAdapter 的关系】粘贴/多行插入完全照抄那边 `executeVerbatimInsert`
 * 的姿势（两次 pushUndoStop 包一次 executeEdits、显式给 cursorState），因为那套是
 * 在真机上验证过「不触发自动缩进阶梯」「一次粘贴一条 undo」的写法。差异只有编辑源
 * 标识从 `ime-compat-paste` 换成 `blind-ime-verbatim`。
 */

import './blindDomAdapter.css'
import { DEFAULT_SENTINEL, createBlindSentinelEngine, stripSentinel } from './sentinelEngine.js'
import { createVirtualCursorOverlay } from './virtualCursorOverlay.js'

/**
 * 换框回声窗口。安卓搜狗实测在切焦后 15–150ms 内回吐旧 `InputConnection` 的缓存，
 * 取 180ms 盖住上沿，又远小于一个真实按键的间隔。
 */
const SWAP_ECHO_WINDOW_MS = 180

/**
 * 「纯 ASCII 组字」判据（空格到 `~`）。
 *
 * 搜狗的英文预测词走的是**组字通道**：它给 `compositionupdate`，但不给 `compositionend`，
 * 于是状态机会一直停在 `preview`，屏幕上只有覆盖层的 ghost 字，Model 里一个字都没有。
 * 中文组字同样停在这里 —— 那是正确行为（等用户选词）。可一旦预览串全是 ASCII，就说明
 * 这一拍不是中文输入，而是被拦截失败的英文 / 符号，必须立刻落盘并切框（漏网即杀）。
 *
 * 反过来说，**含任何非 ASCII 字符就不许动**：`\u4f60`（你）这类中文候选绝不能在半途
 * 被我们抢先提交，否则选词逻辑会被打散。
 */
const ASCII_PREVIEW_RE = /^[ -~]+$/

/**
 * 不给抢焦的输入区：查找框、重命名框、任何 monaco 自带输入盒。这些控件自己需要
 * 真焦点，一旦被 proxy 抢走，用户打字会落到 Model 里 —— 比不修还糟。
 */
const PASSTHROUGH_SELECTOR = '.find-widget, .rename-box, .monaco-inputbox, .reference-zone-widget'

/** 方向 / 定位键 → Monaco 命令（带 shiftKey 时取后者） */
const CURSOR_COMMANDS = {
  ArrowLeft: ['cursorLeft', 'cursorLeftSelect'],
  ArrowRight: ['cursorRight', 'cursorRightSelect'],
  ArrowUp: ['cursorUp', 'cursorUpSelect'],
  ArrowDown: ['cursorDown', 'cursorDownSelect'],
  Home: ['cursorHome', 'cursorHomeSelect'],
  End: ['cursorEnd', 'cursorEndSelect'],
  PageUp: ['cursorPageUp', 'cursorPageUpSelect'],
  PageDown: ['cursorPageDown', 'cursorPageDownSelect'],
}

/** 严禁拦截的键：安卓软键盘会先发 keydown 再发 input，拦了就是双删/双换行 */
const NEVER_BLOCK = new Set(['Backspace', 'Enter', 'NumpadEnter'])

/**
 * @param {{ startLineNumber: number, startColumn: number, getStartPosition?: () => { lineNumber: number, column: number } }} selection
 * @param {string} text
 */
function endPositionOf(selection, text) {
  const start =
    typeof selection.getStartPosition === 'function'
      ? selection.getStartPosition()
      : { lineNumber: selection.startLineNumber, column: selection.startColumn }
  const lines = text.split('\n')
  const column = lines.length === 1 ? start.column + text.length : lines[lines.length - 1].length + 1
  return { lineNumber: start.lineNumber + lines.length - 1, column }
}

/**
 * 原样插入（粘贴 / 多行提交）。不经过 `type` 命令，因此不会触发自动缩进、
 * 不会触发括号自动补全，也不会把 `\n` 拆成两段 undo。
 *
 * @param {any} editor
 * @param {string} text
 * @param {{ Selection: any }} monacoApi
 */
function executeVerbatimInsert(editor, text, monacoApi) {
  const model = typeof editor.getModel === 'function' ? editor.getModel() : null
  const selections = typeof editor.getSelections === 'function' ? editor.getSelections() : null
  if (!model || !selections || selections.length === 0) return

  const ends = selections.map((selection) => endPositionOf(selection, text))
  const cursorState = ends.map(
    (end) => new monacoApi.Selection(end.lineNumber, end.column, end.lineNumber, end.column),
  )

  editor.pushUndoStop()
  editor.executeEdits(
    'blind-ime-verbatim',
    selections.map((selection) => ({ range: selection, text, forceMoveMarkers: true })),
    cursorState,
  )
  editor.pushUndoStop()

  const lastEnd = ends[ends.length - 1]
  if (lastEnd && typeof editor.revealPosition === 'function') editor.revealPosition(lastEnd)
}

/**
 * @typedef {{
 *   dispose: () => void,
 *   isComposing: () => boolean,
 *   flushComposition: () => Promise<boolean>,
 *   getProxyElement: () => HTMLTextAreaElement,
 *   focusProxy: () => void,
 * }} BlindImeAdapterHandle
 */

/**
 * 把盲写适配器挂到编辑器上。返回的句柄形状与 `attachMonacoInputCompat` 对齐，
 * 方便上层先灰度替换、随时回退。
 *
 * @param {any} editor monaco.editor.IStandaloneCodeEditor
 * @param {HTMLElement} host 组件里的编辑器容器（`getDomNode()` 取不到时的兜底）
 * @param {{
 *   monacoApi?: any,
 *   now?: () => number,
 *   flushTimeoutMs?: number,
 *   overlayOptions?: { raf?: Function, cancelRaf?: Function },
 *   blackbox?: { record?: Function, setSurface?: Function, dispose?: Function } | null,
 *   ownsBlackbox?: boolean,
 * }} [deps]
 * @returns {BlindImeAdapterHandle}
 */
export function attachBlindImeAdapter(editor, host, deps = {}) {
  if (!editor) throw new TypeError('attachBlindImeAdapter requires a monaco editor instance')

  const monacoApi = deps.monacoApi
  if (!monacoApi) throw new TypeError('attachBlindImeAdapter requires deps.monacoApi')

  const now = typeof deps.now === 'function' ? deps.now : () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

  // 诊断黑匣子（`?paste-diag=1`）。不传就是 null，下面每个记录点都在第一行返回 ——
  // 生产路径零开销。传进来的即使是 `createDiagBlackbox({ enabled: false })` 的全 no-op
  // 对象，也只是多几次空函数调用，不会建 DOM、不会占数组。
  const blackbox = deps.blackbox || null
  // 所有权：index.js 自己 new 的黑匣子要由这里负责释放；调用方（宿主组件）传进来的
  // 则由调用方统一释放。默认 false，避免把别人的对象 dispose 掉。
  const ownsBlackbox = deps.ownsBlackbox === true

  // 哨兵只有一处出处（sentinelEngine.js）：代理框内容、剥离、退格判据全读同一个常量。
  const sentinel = DEFAULT_SENTINEL

  const editorDomNode =
    (typeof editor.getDomNode === 'function' ? editor.getDomNode() : null) || host
  if (!editorDomNode) throw new TypeError('attachBlindImeAdapter requires an editor DOM node or host')

  const doc = editorDomNode.ownerDocument || (typeof document === 'undefined' ? null : document)
  if (!doc) throw new TypeError('attachBlindImeAdapter requires a document')

  const engine = createBlindSentinelEngine({ sentinel })

  // ------------------------------------------------------------------ 1. DOM 挂载（双代理）

  /** @param {string} className */
  function createProxy(className) {
    const el = doc.createElement('textarea')
    el.className = className
    el.setAttribute('tabindex', '-1')
    el.setAttribute('aria-hidden', 'true')
    el.setAttribute('autocomplete', 'off')
    el.setAttribute('autocorrect', 'off')
    el.setAttribute('autocapitalize', 'off')
    el.setAttribute('spellcheck', 'false')
    return el
  }

  // 两个完全对等的代理框：轮换使用，谁拿着焦点谁活跃。
  /** @type {HTMLTextAreaElement[]} */
  const proxies = [createProxy('blind-ime-proxy'), createProxy('blind-ime-proxy')]

  /**
   * 焦点口径桥接：盲写把焦点搬到我们自己的代理框上之后，Monaco 的 `textarea` 永不持焦，
   * `editor.hasTextFocus()` 从此恒为 false。而宿主侧大量协作都拿它当「用户正在这一片窗格里
   * 打字」的门禁 —— EditorPane 的智能推荐重算（模型变更 / 光标变更 / 选区变更 / 切文件补刷
   * 四处）、键盘弹起后的重排、光标回中，全被这道门禁静默挡掉：快捷栏那 3 个推荐槽位会永远
   * 停在上一次算出来的键上，跟编辑器彻底脱钩。
   *
   * 这里的口径校正只做一件事：**焦点在任一代理框上，就等于这段文本编辑区持有文本焦点**。
   * 语义上这才是真话（用户的输入确实正在落进这个编辑器），并且让上面那串协作在盲写下自动
   * 复活，不必逐处去改宿主代码。
   */
  function installTextFocusBridge() {
    const original = typeof editor.hasTextFocus === 'function' ? editor.hasTextFocus : null
    if (!original) return

    const hadOwn = Object.prototype.hasOwnProperty.call(editor, 'hasTextFocus')
    /** @type {any} */
    const bridge = function hasTextFocus(...args) {
      if (original.apply(this, args) === true) return true
      const active = doc.activeElement
      return active !== null && proxies.some((el) => el === active)
    }

    editor.hasTextFocus = bridge
    teardown.push(() => {
      if (editor.hasTextFocus !== bridge) return
      // 原来是实例自有属性就还原值，否则删掉自有属性让原型方法重新生效
      if (hadOwn) editor.hasTextFocus = original
      else delete editor.hasTextFocus
    })
  }
  // 先挂在 `editor.getDomNode() || host`。真机上 `create({ model: null })` 之后 getDomNode() 还是
  // null，实际落到的是 `.editor-pane__host`（**在 `.monaco-editor` 之外**）—— 这一点很要命：
  // App.vue 判「焦点在不在编辑器里」用的是 `document.activeElement.closest('.monaco-editor')`，
  // 代理框落在 host 里就恒为 false，`editorFocused` 跟着一直是 false，触屏快捷栏（摇杆 / 符号键）
  // 与唤起钮全部不显示。等真节点出现后由 `ensureProxyHome()` 搬进去（见下）。
  for (const el of proxies) editorDomNode.appendChild(el)

  /** @type {0 | 1} */
  let activeIndex = 0

  /** 当前活跃（持有 / 即将持有焦点）的代理框 */
  function getActiveProxy() {
    return proxies[activeIndex]
  }

  /** 我们自己写 `proxy.value` 期间置真；此时到达的任何输入事件一律丢弃（见不变量 1） */
  let syncingProxy = false

  /**
   * @param {HTMLTextAreaElement} el
   * @param {string} text
   * @param {number} caret
   */
  function writeProxy(el, text, caret) {
    syncingProxy = true
    try {
      el.value = text
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(caret, caret)
    } finally {
      syncingProxy = false
    }
  }

  /**
   * 把某个代理框恢复成「只有哨兵、光标在哨兵之后」的干净态。
   * @param {HTMLTextAreaElement} el
   */
  function resetProxySentinel(el) {
    writeProxy(el, sentinel, sentinel.length)
  }

  /** 活跃代理框里的内容只允许是哨兵；若被用户/输入法写歪了就整体归位 */
  function ensureSentinelState(el = getActiveProxy()) {
    if (el.value !== sentinel) {
      resetProxySentinel(el)
      return
    }
    const caret = sentinel.length
    if (el.selectionStart !== caret || el.selectionEnd !== caret) {
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(caret, caret)
    }
  }

  for (const el of proxies) resetProxySentinel(el)

  /**
   * 记一条只含骨架的诊断事件：类型 / inputType / 代理框长度 / 决策与原因 / 光标位置 /
   * 代理框选区 / data 长度。铁律：**绝不把正文塞进 `data`** —— 黑匣子会把 data 截 64 字
   * 直接上屏，用户代码就跟着进了截图与导出 JSON。判断「这一拍带了多少字」只看 taLen /
   * dataLen 就够了。
   *
   * @param {{ type: string, inputType?: string, proxyLen?: number, dataLen?: number, decision?: string, reason?: string }} entry
   */
  function recordDiag(entry) {
    if (!blackbox || typeof blackbox.record !== 'function') return
    const proxy = getActiveProxy()
    let pos = null
    try {
      pos = typeof editor.getPosition === 'function' ? editor.getPosition() : null
    } catch {
      pos = null
    }
    blackbox.record({
      now: now(),
      channel: 'blind-ime-proxy',
      type: entry.type,
      inputType: entry.inputType ?? null,
      targetRole: 'blind-ime-proxy',
      taLen: typeof entry.proxyLen === 'number' ? entry.proxyLen : 0,
      decision: entry.decision || 'noop',
      reason: entry.reason || '',
      pos: pos ? [pos.lineNumber, pos.column] : null,
      taSel: [proxy.selectionStart, proxy.selectionEnd],
      dataLen: typeof entry.dataLen === 'number' ? entry.dataLen : 0,
    })
  }

  if (blackbox) {
    // surface 直接写成宿主的名字：导出的 JSON 里 env.surface 一眼能认出走的是盲写通道，
    // 而不是既有 textareaCompat 那套的 'textarea' / 'native-edit-context'。
    if (typeof blackbox.setSurface === 'function') blackbox.setSurface('blind-ime-proxy')
    recordDiag({
      type: 'ready',
      proxyLen: getActiveProxy().value.length,
      // 浮层行只在不显示 act 时才回退到 reason（见 diagBlackbox 的 formatSummaryLine），
      // 而这里的 ready 不是一次编辑动作，所以 decision 走 'noop' 让 reason 上屏 ——
      // 真机上看底部面板第一行就知道「走的确实是盲写通道、哨兵是几个字符」。
      decision: 'noop',
      reason: `surface=blind-ime-proxy sentinelLen=${sentinel.length}`,
    })
  }

  // inputarea 隔离：软键盘不再认它，焦点一律走 proxy。
  // **绝不能缓存节点引用**：Monaco 在 setModel / 布局重算时会把 textarea.inputarea 整个重建
  // （EditorPane 里「切文件 setModel 重建 textarea」那句就是这意思）。真机实测：挂载时缓存的
  // 那个节点在挂上 model 后就脱离文档了，钉 inputmode 打空、`target === inputarea` 恒 false，
  // 焦点于是又落回原生宿主，软键盘绕过代理框 —— 盲写当场破功。所有访问都改成实时查询。
  const queryInputarea = () => {
    const root = host || (typeof editor.getDomNode === 'function' ? editor.getDomNode() : null)
    return root && typeof root.querySelector === 'function'
      ? root.querySelector('textarea.inputarea')
      : null
  }

  const initialInputMode = (() => {
    const area = queryInputarea()
    return area ? area.getAttribute('inputmode') : null
  })()
  let syncingInputmode = false

  function pinInputareaMode() {
    const area = queryInputarea()
    if (!area) return
    syncingInputmode = true
    try {
      area.setAttribute('inputmode', 'none')
    } finally {
      syncingInputmode = false
    }
  }

  pinInputareaMode()

  let inputmodeObserver = null
  if (host && typeof MutationObserver === 'function') {
    // Monaco 在 setPosition / layout / focus 之后会重写 inputmode（它是跟着平台能力算的）。
    // 不守回来，软键盘会在下一次重算时重新落到原生 textarea 上，盲写当场破功。
    // childList + subtree 同时守「节点被换掉」：新节点一出生就没有 inputmode，也要钉回去。
    inputmodeObserver = new MutationObserver(() => {
      if (disposed || syncingInputmode) return
      const area = queryInputarea()
      if (area && area.getAttribute('inputmode') !== 'none') pinInputareaMode()
      // 真 `.monaco-editor` 建出来 / 被换成新节点时，代理框要跟着搬家（见 ensureProxyHome）
      ensureProxyHome()
    })
    inputmodeObserver.observe(host, {
      attributes: true,
      attributeFilter: ['inputmode'],
      childList: true,
      subtree: true,
    })
  }

  // ------------------------------------------------------------------ 2. 覆盖层

  const overlay = createVirtualCursorOverlay(editor, {
    monacoApi,
    // `create({ model: null })` 之后 getDomNode() 还是 null（Monaco 的 view 延迟创建），
    // 这里把已经算好的兜底容器一并给过去，否则覆盖层构造会直接抛错。
    domNode: editorDomNode,
    ...(deps.overlayOptions || {}),
  })

  // ------------------------------------------------------------------ 3. 状态

  let disposed = false
  /** 乒乓切焦进行中：期间旧框的 blur 不算失焦，覆盖层不许熄 */
  let swapping = false
  /** 正在把代理框搬进 `.monaco-editor`：搬动本身会挤出一发 blur，不能当成「用户离开编辑区」 */
  let rehoming = false
  /** 适配器自己正在写 Model：由此引发的 cursor 变化不算「用户移光标」 */
  let applyingEdit = false
  /**
   * 组字锚点：组字开始那一刻的光标快照。光标被外部挪走时，结账必须回到这里落盘 ——
   * 否则未提交的词会跟着光标跑到新位置（真机漏洞 1）。
   * @type {{ lineNumber: number, column: number, model: any } | null}
   */
  let composingAnchor = null
  /**
   * 最近一次乒乓切框真正落盘的文本与时刻。用来识别旧输入连接回吐的「回声」事件
   * （真机漏洞 2）。`at` 初值 -Infinity 保证第一拍永远不会命中窗口。
   * @type {{ text: string, at: number }}
   */
  let lastSwapFlush = { text: '', at: -Infinity }
  /**
   * 「纯 ASCII 组字漏网即杀」的重入锁。
   *
   * 兜底本身会调 `commitAndSwapProxy`，而切框会同步挤出一串焦点 / input 事件，那些事件
   * 有可能再次落到组字预览上 —— 没有这把锁就会出现「切框 → 事件 → 再切框」的递归，
   * 焦点在两只框之间连跳，输入法直接失去连接。锁只覆盖这一条兜底路径，不碰正常提交。
   */
  let leakFlushing = false
  /** @type {Array<() => void>} */
  const teardown = []

  // 焦点口径校正（见 installTextFocusBridge 的注释）。放在 teardown 声明之后调用，
  // 拆卸时要靠它把 `hasTextFocus` 还回原型。
  installTextFocusBridge()

  /**
   * @param {EventTarget | null} target
   * @param {string} type
   * @param {(event: any) => void} handler
   * @param {boolean | AddEventListenerOptions} [options]
   */
  function listen(target, type, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return
    target.addEventListener(type, handler, options)
    teardown.push(() => target.removeEventListener(type, handler, options))
  }

  /**
   * 门卫：只接受当前活跃代理框的事件。退役框迟到的 compositionend / input / blur
   * 一律丢弃（否则结完账的词会被旧框再写一遍）。
   * @param {Event} event
   */
  function fromActiveProxy(event) {
    const target = event && event.target
    return !!target && target === getActiveProxy()
  }

  // ------------------------------------------------------------------ 4. 编辑动作

  function revealPrimaryCursor() {
    const pos = typeof editor.getPosition === 'function' ? editor.getPosition() : null
    if (!pos) return
    if (typeof editor.revealPosition === 'function') editor.revealPosition(pos)
  }

  /**
   * @param {string} commandId
   * @param {any} payload
   */
  function runCommand(commandId, payload) {
    if (typeof editor.trigger !== 'function') return
    editor.trigger('keyboard', commandId, payload)
  }

  /**
   * 把一次写 Model 的动作包起来：期间的 cursor 变化是我们自己造成的，
   * 不能让 onDidChangeCursorPosition 的兜底再触发一次结账。
   * @template T
   * @param {() => T} fn
   * @returns {T}
   */
  function runEdit(fn) {
    applyingEdit = true
    try {
      return fn()
    } finally {
      applyingEdit = false
    }
  }

  /**
   * 组字开始那一刻记下光标。只在第一次进入组字时快照：后续 `compositionupdate`
   * 不该覆盖它（那时 Model 里的光标可能已经被别的装置挪走了）。
   */
  function captureComposingAnchor() {
    if (composingAnchor) return
    const position = typeof editor.getPosition === 'function' ? editor.getPosition() : null
    const model = typeof editor.getModel === 'function' ? editor.getModel() : null
    if (position && model) {
      composingAnchor = {
        lineNumber: position.lineNumber,
        column: position.column,
        model,
      }
    }
  }

  /**
   * 在组字锚点落盘（漏洞 1 的正面修复）。
   *
   * 为什么不能直接 `type`：`onDidChangeCursorPosition` 回调里，Monaco 已经把光标摆到
   * 新位置了，`type` 必然写错地方。这里改成一个零宽区间上的原样插入，再把**用户想要的
   * 新光标**按插入长度修正回来 —— 用户的移动意图保留，文本落在该落的地方。
   *
   * @param {string} text
   * @param {{ lineNumber: number, column: number, model: any } | null} anchor
   * @returns {boolean} 是否真的按锚点落盘（false 时调用方退回普通提交）
   */
  function insertTextAtAnchor(text, anchor) {
    if (!anchor || typeof text !== 'string' || text.length === 0) return false
    if (typeof monacoApi.Range !== 'function' || typeof monacoApi.Selection !== 'function') return false
    if (typeof editor.executeEdits !== 'function') return false
    const model = typeof editor.getModel === 'function' ? editor.getModel() : null
    // 换过 model（切文件）就不能再按旧坐标写：锚点的行号列号属于另一个文档。
    if (!model || model !== anchor.model) return false

    const newPos = typeof editor.getPosition === 'function' ? editor.getPosition() : null
    const lines = text.split('\n')

    /** 插入之后真实光标应该停在哪 */
    let shifted = null
    if (newPos) {
      shifted = { lineNumber: newPos.lineNumber, column: newPos.column }
      if (newPos.lineNumber === anchor.lineNumber) {
        if (newPos.column >= anchor.column) {
          if (lines.length === 1) {
            // 单行：整段插在锚点，光标右侧的内容被推后 text.length 列
            shifted.column = newPos.column + text.length
          } else {
            // 多行：锚点之后的那一段被挤到最后一行，列偏移要减去锚点列再加末行长度
            shifted.lineNumber = newPos.lineNumber + lines.length - 1
            shifted.column = lines[lines.length - 1].length + (newPos.column - anchor.column) + 1
          }
        }
      } else if (newPos.lineNumber > anchor.lineNumber && lines.length > 1) {
        // 光标本来就在锚点下方：只会被新增的行数继续往下推
        shifted.lineNumber = newPos.lineNumber + lines.length - 1
      }
    }

    runEdit(() => {
      const range = new monacoApi.Range(
        anchor.lineNumber,
        anchor.column,
        anchor.lineNumber,
        anchor.column,
      )
      editor.pushUndoStop()
      editor.executeEdits(
        'blind-ime-anchor-flush',
        [{ range, text, forceMoveMarkers: true }],
        shifted
          ? [
              new monacoApi.Selection(
                shifted.lineNumber,
                shifted.column,
                shifted.lineNumber,
                shifted.column,
              ),
            ]
          : undefined,
      )
      editor.pushUndoStop()
      revealPrimaryCursor()
    })
    return true
  }

  /**
   * 把状态机的决策落到 Monaco / 覆盖层。**这里是唯一改 Model 的地方。**
   *
   * @param {import('./sentinelEngine.js').SentinelDecision | null | undefined} decision
   * @param {Event | null} event
   */
  function applyDecision(decision, event) {
    if (!decision) return decision

    // 进入组字（含「非组字 → 组字 preview」这一跳，输入法不报 compositionstart 时只有它）：
    // 把此刻的光标钉成锚点，供光标被外部挪走时的结账回写。
    if (decision.action === 'preview') captureComposingAnchor()

    switch (decision.action) {
      case 'preview':
        overlay.setComposingText(decision.text)
        break

      case 'clearPreview':
        overlay.setComposingText('')
        break

      case 'commit': {
        overlay.setComposingText('')
        const text = decision.text
        runEdit(() => {
          if (text.includes('\n')) {
            // 多行提交不能走 type：`type` 会逐行套自动缩进，粘贴一段缩进好的代码会越贴越深。
            executeVerbatimInsert(editor, text, monacoApi)
          } else {
            runCommand('type', { text })
          }
          revealPrimaryCursor()
        })
        break
      }

      case 'newline':
        overlay.setComposingText('')
        runEdit(() => {
          runCommand('type', { text: '\n' })
          revealPrimaryCursor()
        })
        break

      case 'deleteLeft':
        overlay.setComposingText('')
        runEdit(() => {
          runCommand('deleteLeft', null)
          revealPrimaryCursor()
        })
        break

      case 'deleteRight':
        overlay.setComposingText('')
        runEdit(() => {
          runCommand('deleteRight', null)
          revealPrimaryCursor()
        })
        break

      case 'paste':
        // 粘贴整段接管：event 可能为 null（forceFlush 派生的决策不会走到这里）
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        overlay.setComposingText('')
        runEdit(() => {
          executeVerbatimInsert(editor, decision.text, monacoApi)
          revealPrimaryCursor()
        })
        break

      case 'noop':
      default:
        break
    }

    // 不变量 3：任何要求重置的决策执行完，代理必须回到纯哨兵态。
    if (decision.resetProxy === true) resetProxySentinel(getActiveProxy())

    // 纯 ASCII 组字「漏网即杀」（2026-12-09 真机：极快连击时拦截偶发失效，英文/符号
    // 被搜狗送进组字通道却不给 commit，字卡在 ghost 里）。
    //
    // 判据三条，缺一不可：
    // - `preview`：只在组字预览这一拍动手，commit / delete / newline 一概不碰；
    // - `text.length > 0`：空 `compositionstart` 必须原样放过 —— 否则每次起组字都白切一次框；
    // - 全 ASCII：含中文就退回正常预览态，等用户选词。
    //
    // 走标准 `commitAndSwapProxy`（不是裸切框），是为了保留 180ms 回声盾指纹：切框后搜狗
    // 异步回吐刚才那个漏网词时，`shieldSwapEcho` 能靠 `lastSwapFlush` 把它精确丢掉，
    // 否则同一串英文会落盘两次。
    if (
      !leakFlushing &&
      decision.action === 'preview' &&
      typeof decision.text === 'string' &&
      decision.text.length > 0 &&
      ASCII_PREVIEW_RE.test(decision.text)
    ) {
      leakFlushing = true
      try {
        commitAndSwapProxy('ascii-composition-leak')
      } finally {
        leakFlushing = false
      }
    }

    // 组字已经结束（commit / clearPreview / paste / 各种删除 / 去重 noop）：锚点作废。
    // 留着它只会让下一次「还没组字就收到 cursor-change」的兜底写错地方。
    if (decision.action !== 'preview') composingAnchor = null

    return decision
  }

  /**
   * 向引擎派发一次事件并执行决策。诊断记录放在**执行之前**：那时代理里的内容还是
   * 产生这条决策的那一份，taLen 才有意义（决策里 resetProxy 会立刻把它抹回哨兵）。
   *
   * @param {any} payload
   * @param {Event | null} event
   * @param {string} [diagType]
   */
  function dispatch(payload, event, diagType) {
    const proxy = getActiveProxy()
    const proxyLen = typeof proxy.value === 'string' ? proxy.value.length : 0
    const decision = engine.handle({ ...payload, now: now() })
    recordDiag({
      type: diagType || payload.type,
      inputType: payload.inputType,
      proxyLen,
      dataLen: typeof payload.data === 'string' ? payload.data.length : 0,
      decision: decision?.action,
      reason: decision?.reason,
    })
    return applyDecision(decision, event)
  }

  /**
   * 组字态下被迫收尾（失焦 / 切框）：用活跃代理框当前内容兜底提交到**当前光标**。
   *
   * 故意不走 dispatch()：forceFlush 不是用户输入事件，再记一条只会让黑匣子里多出
   * 一个规格外的类型。它的结果由紧邻的 flush-done / blur 那条事件承载。
   */
  function forceFlushActive() {
    const proxy = getActiveProxy()
    const value = typeof proxy.value === 'string' ? proxy.value : ''
    return applyDecision(engine.handle({ type: 'forceFlush', value, now: now() }), null)
  }

  // ------------------------------------------------------------------ 5. 焦点路由（乒乓）

  /**
   * 把两只代理框搬进**真正的** `.monaco-editor`。
   *
   * 为什么必须搬（真机复测暴露）：挂载那一刻 `editor.getDomNode()` 还是 null，代理框落进了
   * `.editor-pane__host`；而 App.vue 判焦点在不在编辑器内用的是 `closest('.monaco-editor')`。
   * 于是盲写一开，应用层永远认为「焦点不在编辑器里」→ `editorFocused = false` →
   * 触屏快捷栏 / 唤起钮整条都不渲染，连带 `accessoryRecallable`、`watch(keyboardUp)` 里
   * 的焦点同步一起跑偏。
   *
   * 安全性：`.blind-ime-proxy` 是 `position: fixed`（见 CSS 注释），搬动不改变几何；
   * 搬动会让聚焦元素失焦，所以先把「谁在焦点上」记下来，搬完再还回去。组字期间不搬
   * （搬动会打断输入法的 `InputConnection`），等这一拍结账后下一次调用再搬。
   */
  function ensureProxyHome() {
    if (disposed) return
    const root = typeof editor.getDomNode === 'function' ? editor.getDomNode() : null
    if (!root || typeof root.appendChild !== 'function') return
    if (proxies.every((el) => el.parentNode === root)) return
    if (engine.getState().composing) return

    const focused = proxies.find((el) => el === doc.activeElement)
    rehoming = true
    try {
      for (const el of proxies) {
        if (el.parentNode !== root) root.appendChild(el)
      }
    } finally {
      rehoming = false
    }
    if (focused && typeof focused.focus === 'function') focused.focus({ preventScroll: true })
  }

  function focusProxy() {
    if (disposed) return
    // 先把代理框搬进 `.monaco-editor`：App.vue 的 editorFocused 靠 closest('.monaco-editor') 判，
    // 焦点落在 host 里的话快捷栏永远不出现。
    ensureProxyHome()
    const proxy = getActiveProxy()
    ensureSentinelState(proxy)
    if (typeof proxy.focus === 'function') proxy.focus({ preventScroll: true })
  }

  /**
   * **乒乓的核心**：把当前组字结清，然后把焦点单向交给另一只干净的框。
   *
   * 为什么必须换框而不是「失焦再回焦」：安卓会把同一个 view 的 blur→focus 合并成一次
   * 焦点变更，搜狗压根不会重建 `InputConnection`，旧的预编辑缓存原样留着 —— 表现就是
   * 预测词跟着光标跑、符号后旧字母重组合。换一只真正的另一个 view 才是硬断连。
   *
   * @param {string} reason
   * @returns {boolean} 本次是否真的提交了内容
   */
  function commitAndSwapProxy(reason) {
    if (disposed) return false
    const oldIndex = activeIndex
    const oldProxy = proxies[oldIndex]
    let committed = false
    /** 本次真正落盘的非空文本；切框回声盾拿它当指纹 */
    let flushedText = ''

    // 1) 结账：词必须落在**组字开始时的光标**处，而不是切完之后的新光标
    if (engine.getState().composing) {
      const value = typeof oldProxy.value === 'string' ? oldProxy.value : ''
      const anchor = composingAnchor
      const decision = engine.handle({ type: 'forceFlush', value, now: now() })
      if (decision && decision.action === 'commit' && typeof decision.text === 'string') {
        flushedText = decision.text
      }

      // 漏洞 1：兜底回调触发时 Monaco 已经把光标摆到新位置了，`type` 会写错地方。
      // 只有「光标确实被挪走」的这条路径需要锚点，其余场景（pointerdown / flush 时光标
      // 还没动）仍走原逻辑 —— 那条路径在真机上已验证过，不轻易换。
      const landedAtAnchor =
        reason === 'cursor-change' &&
        flushedText.length > 0 &&
        insertTextAtAnchor(flushedText, anchor)

      if (!landedAtAnchor) applyDecision(decision, null)
      overlay.setComposingText('')
      committed = true
    }
    composingAnchor = null

    // 2) 备用框在失焦态先收拾干净（此刻它不持焦点，写 value 不会惊动输入法）
    const nextIndex = /** @type {0 | 1} */ (1 - oldIndex)
    const nextProxy = proxies[nextIndex]
    resetProxySentinel(nextProxy)

    // 3) 单向把焦点交出去，绝不回弹。
    // 先显式 blur 掉旧框：只靠 focus 新框，安卓会把「同一批焦点变更」合并，旧
    // InputConnection 不重建，缓存就还能往新框里回吐（漏洞 2）。
    activeIndex = nextIndex
    swapping = true
    try {
      if (typeof oldProxy.blur === 'function') oldProxy.blur()
      if (typeof nextProxy.focus === 'function') nextProxy.focus({ preventScroll: true })
    } finally {
      swapping = false
    }

    // 4) 旧框这时候已经不持焦点了，安全地抹回哨兵（迟到事件由门卫丢弃）
    resetProxySentinel(oldProxy)

    // 5) 记账：回声盾的指纹只在真落了字时才更新
    if (flushedText.length > 0) lastSwapFlush = { text: flushedText, at: now() }
    recordDiag({
      type: 'flush-done',
      proxyLen: nextProxy.value.length,
      decision: committed ? 'flushed' : 'swapped',
      reason: reason || '',
    })
    return committed
  }

  /**
   * @param {FocusEvent} event
   */
  function onEditorFocusIn(event) {
    if (disposed) return
    const target = /** @type {any} */ (event.target)
    if (!target) return

    // 代理自己拿焦点：交给 proxy 的 focus 处理，这边不重复做
    if (proxies.includes(target)) return

    if (target === queryInputarea()) {
      // 原生宿主被聚焦 = 用户点了编辑区。软键盘要落在 proxy 上，所以立刻转交；
      // 乒乓切焦期间不允许转交，否则会把刚交出去的焦点又抢回来。
      if (!swapping) {
        recordDiag({
          type: 'focus-redirect',
          proxyLen: getActiveProxy().value.length,
          decision: 'focus',
          reason: 'inputarea',
        })
        focusProxy()
      }
      return
    }

    // 白名单放行：查找框 / 重命名 / monaco 输入盒 / 任何别的输入元素，绝不抢焦。
    // 不是输入元素（按钮、拖拽手柄、快捷栏）也走这里：焦点已经离开编辑区，覆盖层该熄。
    const isPassthroughInput =
      typeof target.closest === 'function' && target.closest(PASSTHROUGH_SELECTOR)
    overlay.setActive(false)
    if (isPassthroughInput) return
  }

  /** @param {FocusEvent} event */
  function onProxyFocus(event) {
    if (disposed) return
    if (!fromActiveProxy(event)) return
    if (swapping) {
      // 刚交出去的这一帧：只保证覆盖层亮着，绝不重置代理内容（组字可能正在里面重排）
      overlay.setActive(true)
      return
    }
    ensureSentinelState()
    overlay.setActive(true)
  }

  /** @param {FocusEvent} event */
  function onProxyBlur(event) {
    if (disposed) return
    // 乒乓交接期间旧框的 blur 不是「用户离开编辑区」；退役框的迟到 blur 也一律不算。
    // 搬家（rehoming）挤出的那发 blur 同理：焦点马上会被还回去。
    if (swapping || rehoming) return
    if (!fromActiveProxy(event)) return

    if (engine.getState().composing) {
      // 用户主动收起键盘 / 点到别处：组字必须结账，否则那段预编辑串永远进不了 Model
      forceFlushActive()
      overlay.setComposingText('')
    }
    overlay.setActive(false)
  }

  /**
   * 捕获阶段的 pointerdown：**早于** Monaco 自己移动光标，所以能赶在它改选区之前结账。
   * 不结账的话未提交的预测词会跟着光标跑到新位置（真机上就是这么表现的）。
   * @param {PointerEvent} event
   */
  function onEditorPointerDown(event) {
    if (disposed || swapping) return
    if (!engine.getState().composing) return
    const target = /** @type {any} */ (event.target)
    if (target && typeof target.closest === 'function' && target.closest(PASSTHROUGH_SELECTOR)) return
    commitAndSwapProxy('pointerdown')
  }

  // 监听挂在 host 上而不是 editorDomNode：host 是持久容器（切文件、重建 view 都不动它），
  // 挂在它上面才能顺着捕获阶段吃到所有后代（含被 Monaco 换掉的新 textarea）的 focusin。
  const rootNode = host || editorDomNode
  listen(rootNode, 'focusin', onEditorFocusIn, true)
  listen(rootNode, 'pointerdown', onEditorPointerDown, true)

  // 兜底：外部（键盘快捷键、程序化 setPosition）改了光标，而组字还没结账
  if (typeof editor.onDidChangeCursorPosition === 'function') {
    const sub = editor.onDidChangeCursorPosition(() => {
      if (disposed || applyingEdit || swapping) return
      if (!engine.getState().composing) return
      commitAndSwapProxy('cursor-change')
    })
    if (sub && typeof sub.dispose === 'function') teardown.push(() => sub.dispose())
  }

  // ------------------------------------------------------------------ 6. 输入事件

  /**
   * 把「回声留下的伪组字态」清干净。回声串的 `compositionstart` 常常 data 为空、
   * 会被放行并让引擎进入组字；紧接着的整词回声又被盾丢弃，`composing` 就永远留在 true 上 ——
   * 之后真输入的每个字符都只走 preview，屏幕上只挂 ghost 不上屏，下一次 pointerdown 还会
   * 触发一次「空 flush + 切框」。
   *
   * 锚点也必须一起作废：那个锚点是回声 start 那一刻拍的，留着会让**下一次真实组字**
   * 沿用旧坐标落盘（`captureComposingAnchor` 只在 null 时才快照）。
   */
  function clearEchoEngineState() {
    engine.reset()
    composingAnchor = null
  }

  /**
   * 切框回声盾（漏洞 2）。
   *
   * 换框后 15–150ms 内，安卓搜狗可能把旧 `InputConnection` 的缓存回吐进**新活跃框**：
   * 那发事件的 target 就是新框，`fromActiveProxy` 门卫拦不住，于是旧词被再写一遍、
   * 或者「符号后跟旧字母」。指纹 `lastSwapFlush` 就是刚落盘的那段文本。
   *
   * 三种判据（顺序固定）：
   *   - 内容为空：**不解除盾**，原样放行。`compositionstart` 常常 data 为空，解除盾会
   *     让紧随其后的回声 compositionupdate 漏过去。
   *   - 整词回声（与指纹完全相同）：清 ghost、复位代理、记 `swap-echo-dropped/exact`、丢弃。
   *   - 黏连回声（`input` / `compositionend`，以指纹为前缀且更长）：剥掉前缀，只把新字符
   *     交给引擎，记 `swap-echo-dropped/prefix`。
   *   - 其余（超窗或内容全新）：解除盾，正常放行。
   *
   * 【回声一旦确认，引擎里的组字态一律是伪态】回声串常常以一个 data 为空的
   * `compositionstart` 开头（见上一条），那发会被放进去、把 `engine` 置成
   * `composing = true`；紧跟的整词回声却被这里丢弃 —— 引擎就卡在组字态里，
   * 后续真输入只预览不上屏，下一次 pointerdown 还会触发一次空 flush。黏连回声同理：
   * 剥完前缀交给引擎的字符会被 `composing` 拦成 preview。所以命中回声时必须
   * `engine.reset()`，并把组字锚点一起作废（真组字在 flush 时早就结清了）。
   *
   * @param {string} type 事件类型
   * @param {string} raw 本次事件里代表「当前文本」的那一份（data 优先，缺失时退回 proxy.value）
   * @returns {{ drop: boolean, value?: string, data?: string }}
   */
  function shieldSwapEcho(type, raw) {
    const proxy = getActiveProxy()
    const proxyLen = typeof proxy.value === 'string' ? proxy.value.length : 0
    const stripped = stripSentinel(typeof raw === 'string' ? raw : '', sentinel)

    if (lastSwapFlush.text === '' || now() - lastSwapFlush.at > SWAP_ECHO_WINDOW_MS) {
      lastSwapFlush.text = ''
      return { drop: false }
    }
    if (stripped.length === 0) return { drop: false }

    if (stripped === lastSwapFlush.text) {
      overlay.setComposingText('')
      resetProxySentinel(proxy)
      clearEchoEngineState()
      recordDiag({
        type: 'swap-echo-dropped',
        proxyLen,
        decision: 'noop',
        reason: 'exact',
      })
      return { drop: true }
    }

    if (
      (type === 'input' || type === 'compositionend') &&
      stripped.length > lastSwapFlush.text.length &&
      stripped.startsWith(lastSwapFlush.text)
    ) {
      const remainder = stripped.slice(lastSwapFlush.text.length)
      lastSwapFlush.text = ''
      clearEchoEngineState()
      recordDiag({
        type: 'swap-echo-dropped',
        proxyLen,
        decision: 'noop',
        reason: 'prefix',
      })
      // 只把新尾巴交给引擎：前缀已经进过 Model 了，再来一遍就是「符号后跟旧字母」。
      return { drop: false, value: remainder + sentinel, data: remainder }
    }

    lastSwapFlush.text = ''
    return { drop: false }
  }

  for (const proxy of proxies) {
    listen(proxy, 'focus', onProxyFocus)
    listen(proxy, 'blur', onProxyBlur)
  }

  /** @param {Event} event */
  function onProxyCompositionStart(event) {
    if (disposed || syncingProxy) return
    if (!fromActiveProxy(event)) return
    const typed = /** @type {any} */ (event)
    const data = typeof typed.data === 'string' ? typed.data : ''
    const shield = shieldSwapEcho('compositionstart', data || getActiveProxy().value)
    if (shield.drop) return
    dispatch(
      {
        type: 'compositionstart',
        value: shield.value ?? getActiveProxy().value,
        data: shield.data ?? typed.data,
      },
      event,
    )
  }

  /** @param {Event} event */
  function onProxyCompositionUpdate(event) {
    if (disposed || syncingProxy) return
    if (!fromActiveProxy(event)) return
    const typed = /** @type {any} */ (event)
    const data = typeof typed.data === 'string' ? typed.data : ''
    const shield = shieldSwapEcho('compositionupdate', data || getActiveProxy().value)
    if (shield.drop) return
    dispatch(
      {
        type: 'compositionupdate',
        value: shield.value ?? getActiveProxy().value,
        data: shield.data ?? typed.data,
      },
      event,
    )
  }

  /** @param {Event} event */
  function onProxyCompositionEnd(event) {
    if (disposed || syncingProxy) return
    if (!fromActiveProxy(event)) return
    const typed = /** @type {any} */ (event)
    const data = typeof typed.data === 'string' ? typed.data : ''
    const shield = shieldSwapEcho('compositionend', data || getActiveProxy().value)
    if (shield.drop) return
    dispatch(
      {
        type: 'compositionend',
        value: shield.value ?? getActiveProxy().value,
        data: shield.data ?? typed.data,
      },
      event,
    )
  }

  /** @param {Event} event */
  function onProxyInput(event) {
    if (disposed || syncingProxy) return
    if (!fromActiveProxy(event)) return
    const typed = /** @type {any} */ (event)
    const shield = shieldSwapEcho('input', getActiveProxy().value)
    if (shield.drop) return
    dispatch(
      {
        type: 'input',
        value: shield.value ?? getActiveProxy().value,
        data: shield.data ?? typed.data,
        inputType: typed.inputType,
        isComposing: typed.isComposing === true,
      },
      event,
    )
  }

  /** @param {Event} event */
  function onProxyPaste(event) {
    if (disposed || syncingProxy) return
    if (!fromActiveProxy(event)) return
    const typed = /** @type {any} */ (event)
    if (typeof event.preventDefault === 'function') event.preventDefault()
    const text = typed.clipboardData?.getData?.('text/plain') ?? ''
    dispatch({ type: 'paste', data: text }, event)
  }

  /** @param {Event} event */
  function onProxyKeydown(event) {
    if (disposed) return
    if (!fromActiveProxy(event)) return
    const typed = /** @type {any} */ (event)

    // 输入法自己正在组字：方向键是用来选候选词的，绝对不能抢
    if (typed.isComposing || typed.key === 'Process' || typed.keyCode === 229) return
    if (engine.getState().composing) return

    const key = typed.key
    if (typeof key !== 'string' || key === '') return

    // Backspace / Enter / 可打印字符一律交给 input 事件处理（安卓会两发都来）
    if (NEVER_BLOCK.has(key)) return

    const shift = typed.shiftKey === true
    const accel = (typed.ctrlKey === true || typed.metaKey === true) && typed.altKey !== true

    if (accel) {
      const lower = key.toLowerCase()
      let command = ''
      if (lower === 'z') command = shift ? 'redo' : 'undo'
      else if (lower === 'y') command = 'redo'
      else if (lower === 'a') command = 'editor.action.selectAll'

      if (command) {
        event.preventDefault()
        runCommand(command, null)
        return
      }

      if (lower === 'c' || lower === 'x') {
        const selected = readSelectedText()
        if (!selected) return // 没选区就放行，让浏览器按默认行为处理
        event.preventDefault()
        writeClipboard(selected)
        if (lower === 'x') {
          runEdit(() => {
            runCommand('deleteLeft', null)
            revealPrimaryCursor()
          })
        }
        return
      }
      return
    }

    if (key === 'Delete') {
      event.preventDefault()
      runEdit(() => {
        runCommand('deleteRight', null)
        revealPrimaryCursor()
      })
      return
    }

    if (key === 'Tab') {
      event.preventDefault()
      runEdit(() => {
        runCommand(shift ? 'outdent' : 'tab', null)
        revealPrimaryCursor()
      })
      return
    }

    if (key === 'Escape') {
      event.preventDefault()
      runCommand('cancelSelection', null)
      return
    }

    const cursorCommands = CURSOR_COMMANDS[key]
    if (cursorCommands) {
      event.preventDefault()
      runCommand(shift ? cursorCommands[1] : cursorCommands[0], null)
      revealPrimaryCursor()
    }
  }

  for (const proxy of proxies) {
    listen(proxy, 'compositionstart', onProxyCompositionStart)
    listen(proxy, 'compositionupdate', onProxyCompositionUpdate)
    listen(proxy, 'compositionend', onProxyCompositionEnd)
    listen(proxy, 'input', onProxyInput)
    listen(proxy, 'paste', onProxyPaste)
    listen(proxy, 'keydown', onProxyKeydown)
  }

  // ------------------------------------------------------------------ 7. 物理键盘辅助

  /** 当前选区里的文本；无选区 / 无 model 时返回 '' */
  function readSelectedText() {
    const selection = typeof editor.getSelection === 'function' ? editor.getSelection() : null
    const model = typeof editor.getModel === 'function' ? editor.getModel() : null
    if (!selection || !model) return ''
    if (typeof selection.isEmpty === 'function' && selection.isEmpty()) return ''
    if (typeof model.getValueInRange !== 'function') return ''
    try {
      return model.getValueInRange(selection)
    } catch {
      return ''
    }
  }

  /** @param {string} text */
  function writeClipboard(text) {
    if (!text) return
    try {
      const clipboard = typeof navigator === 'undefined' ? null : navigator.clipboard
      const write = clipboard && typeof clipboard.writeText === 'function' ? clipboard.writeText.bind(clipboard) : null
      if (!write) return
      const pending = write(text)
      if (pending && typeof pending.catch === 'function') pending.catch(() => {})
    } catch {
      // 剪贴板被拒（无权限 / 非安全上下文）不该影响编辑，静默吞掉
    }
  }

  // ------------------------------------------------------------------ 8. 组字强制提交

  /**
   * 摇杆 / 快捷栏在组字态下点击时先走这一条：同步结账并切到干净代理框。
   * 零延迟、单跳切焦 —— 不再有「等 60ms 看旧框会不会回 compositionend」的窗口，
   * 那个窗口正是「预测词跟着光标跑」的来源。
   *
   * @returns {Promise<boolean>}
   */
  function flushComposition() {
    if (disposed) return Promise.resolve(false)
    if (!engine.getState().composing) return Promise.resolve(false)

    recordDiag({
      type: 'flush-start',
      proxyLen: getActiveProxy().value.length,
      decision: 'flush',
      reason: 'composing',
    })
    commitAndSwapProxy('flush')
    return Promise.resolve(true)
  }

  // ------------------------------------------------------------------ 9. 句柄

  function isComposing() {
    if (disposed) return false
    return engine.getState().composing === true
  }

  function dispose() {
    if (disposed) return
    disposed = true

    if (inputmodeObserver) {
      inputmodeObserver.disconnect()
      inputmodeObserver = null
    }
    while (teardown.length > 0) {
      const off = teardown.pop()
      try {
        off()
      } catch {
        // 单个监听解绑失败不该阻断其余清理
      }
    }

    overlay.dispose()

    for (const proxy of proxies) {
      if (proxy.parentNode) proxy.parentNode.removeChild(proxy)
    }

    // 还原当前活着的那颗 textarea（挂载时那颗大概率已经被 Monaco 换掉了）
    const liveInputarea = queryInputarea()
    if (liveInputarea) {
      if (initialInputMode === null) liveInputarea.removeAttribute('inputmode')
      else liveInputarea.setAttribute('inputmode', initialInputMode)
    }

    // 只释放自己 new 的那个：调用方传进来的黑匣子可能被多个宿主共享，
    // 这里一 dispose 就会把别人的诊断浮层一起拔掉。
    if (ownsBlackbox && blackbox && typeof blackbox.dispose === 'function') {
      try {
        blackbox.dispose()
      } catch {
        // 黑匣子清理失败不该影响编辑器卸载
      }
    }
  }

  return {
    dispose,
    isComposing,
    flushComposition,
    getProxyElement: () => getActiveProxy(),
    focusProxy,
  }
}
