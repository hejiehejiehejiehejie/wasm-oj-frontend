/**
 * blindIme/virtualCursorOverlay —— 虚拟光标与内联组字预览层（阶段 2）。
 *
 * 【为什么需要它】盲写模式把输入宿主换回单 `textarea.inputarea` 之后，代理框是真 DOM
 * 焦点，Monaco 自绘的光标层与选区都会按「失焦」降级；而搜狗在组字期间根本不往
 * model 里写，光标停在原地不动、预览串无处可显。这一层只做一件事：把「此刻该不该
 * 有光标、光标在哪、组字串是什么」画成纯视觉的绝对定位元素，**不碰 model、
 * 不碰 selection、不拦截任何事件**（整层 pointer-events: none）。
 *
 * 【两级拆分】
 *   1. `computeVirtualCursorLayout()` —— 零 DOM、零 Monaco 的纯几何函数。所有判定
 *      （是否激活、有没有 model、选没选空、在不在视口内、画光标还是画 ghost）都在
 *      这里，单测直接喂对象即可，不需要 jsdom。
 *   2. `createVirtualCursorOverlay()` —— 只负责「把上一步的结果写进 DOM」＋事件合批。
 *      状态全部闭包内，不导出可变引用；对外只有 setActive / setComposingText /
 *      refresh / dispose 四个方法。
 *
 * 【合批】六个 Monaco 事件全部只做 `schedule()`：一帧一次 render。光标每次移动都
 * 同步算 DOM 会让「按住摇杆连续移动」变成每事件一次回流；组字期间 input 事件更是
 * 几十毫秒一串。rAF 注入是为了单测能手动推进（`raf`/`cancelRaf`）。
 *
 * 【闪烁】不写 `animation: none` + 强制回流那套（会打断当前渲染批次、也可能被浏览器
 * 合并掉）。改为两套等价 keyframes 交替挂类名（`--blink-a` / `--blink-b`）：换类名 =
 * 动画重新从 0% 起播 = 立刻回到不透明。于是「移动/打字时立刻常亮」是 CSS 动画的
 * 副作用，JS 只负责切类。
 *
 * 【坐标口径】`getScrolledVisiblePosition()` 给的是相对**内容区左上角**的坐标（已含滚动
 * 偏移），`getLayoutInfo().contentLeft` 是行号槽右缘。两者相减得到 clip 内的 x，
 * 所以 caret/ghost 都是 `.blind-ime-clip` 的子元素（clip 自身 left = contentLeft）。
 */

import './virtualCursorOverlay.css'

const CARET_BLINK_A = 'blind-ime-caret--blink-a'
const CARET_BLINK_B = 'blind-ime-caret--blink-b'

/** @param {unknown} value @param {number} fallback */
function toNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * 纯几何计算：决定光标/ghost 的显隐与位置。不读 DOM、不读 Monaco。
 *
 * @param {{
 *   active?: boolean,
 *   hasModel?: boolean,
 *   selectionEmpty?: boolean,
 *   composingText?: string,
 *   layout?: { contentLeft?: number, contentWidth?: number, height?: number },
 *   visiblePos?: { left: number, top: number, height: number } | null,
 * }} input
 * @returns {{
 *   visible: boolean,
 *   showCaret: boolean,
 *   showGhost: boolean,
 *   ghostText: string,
 *   clip: { left: number, width: number, height: number },
 *   x: number,
 *   y: number,
 *   height: number,
 * }}
 */
export function computeVirtualCursorLayout(input = {}) {
  const {
    active = false,
    hasModel = false,
    selectionEmpty = true,
    composingText = '',
    layout = {},
    visiblePos = null,
  } = input || {}

  const contentLeft = toNumber(layout?.contentLeft, 0)
  const contentWidth = toNumber(layout?.contentWidth, 0)
  const layoutHeight = toNumber(layout?.height, 0)

  const clip = {
    left: contentLeft,
    width: Math.max(0, contentWidth),
    height: Math.max(0, layoutHeight),
  }

  /** 一切「不画」的出口都走这里，字段齐全，调用方不用做 undefined 判断 */
  const hidden = {
    visible: false,
    showCaret: false,
    showGhost: false,
    ghostText: '',
    clip,
    x: 0,
    y: 0,
    height: 0,
  }

  if (!active || !hasModel || !visiblePos) return hidden

  const posLeft = toNumber(visiblePos.left, Number.NaN)
  const posTop = toNumber(visiblePos.top, Number.NaN)
  const posHeight = toNumber(visiblePos.height, 0)
  if (!Number.isFinite(posLeft) || !Number.isFinite(posTop)) return hidden

  const x = posLeft - contentLeft
  const y = posTop

  // 视口判定：纵向要求这一行与内容区有交集（top+height>0 且 top<高度），横向要求左缘
  // 落在 [contentLeft, contentLeft+contentWidth] 内 —— 落在行号槽左侧的端点（横向滚出）
  // 不该在槽上画一颗孤零零的竖线。
  const inVertical = posTop + posHeight > 0 && posTop < layoutHeight
  const inHorizontal = posLeft >= contentLeft && posLeft <= contentLeft + contentWidth
  if (!inVertical || !inHorizontal) {
    return { visible: false, showCaret: false, showGhost: false, ghostText: '', clip, x, y, height: posHeight }
  }

  const ghostText = typeof composingText === 'string' ? composingText : String(composingText ?? '')

  // 组字优先：ghost 自带末尾竖线，再叠一颗独立 caret 就成了双光标。
  if (ghostText.length > 0) {
    return { visible: true, showCaret: false, showGhost: true, ghostText, clip, x, y, height: posHeight }
  }

  // 空选区 = 普通插入点，画细竖线；非空选区只让原生选区着色，不画光标（否则选区两端
  // 各有一颗，看着像两只指针）。
  if (selectionEmpty) {
    return { visible: true, showCaret: true, showGhost: false, ghostText: '', clip, x, y, height: posHeight }
  }

  return { visible: true, showCaret: false, showGhost: false, ghostText: '', clip, x, y, height: posHeight }
}

/** @param {(cb: (time: number) => void) => unknown} cb */
function defaultRaf(cb) {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(cb)
  }
  return setTimeout(() => cb(Date.now()), 16)
}

/** @param {unknown} handle */
function defaultCancelRaf(handle) {
  if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    return window.cancelAnimationFrame(/** @type {number} */ (handle))
  }
  return clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (handle))
}

/**
 * 把覆盖层挂到编辑器上。返回句柄，务必在组件卸载时 dispose（否则 Monaco 的监听与
 * DOM 节点会跟着实例一起泄漏，切文件时还会残留一颗光标）。
 *
 * @param {any} editor monaco.editor.IStandaloneCodeEditor
 * @param {{
 *   monacoApi?: any,
 *   domNode?: HTMLElement | null,
 *   raf?: (cb: (time: number) => void) => unknown,
 *   cancelRaf?: (handle: unknown) => void,
 * }} [options]
 */
export function createVirtualCursorOverlay(editor, options = {}) {
  if (!editor || typeof editor.getDomNode !== 'function') {
    throw new TypeError('createVirtualCursorOverlay requires a monaco editor instance')
  }

  // Monaco 的 view 是延迟创建的：`create({ model: null })` 之后、挂上第一个 model 之前，
  // `getDomNode()` 返回 null。调用方（blindDomAdapter）此时已经用 host 兜底建好了代理框，
  // 所以这里也允许显式传入容器；真正的 .monaco-editor 出现后再由 ensureContainer() 搬过去。
  const fallbackNode = options.domNode || null
  const resolveDomNode = () => {
    const node = typeof editor.getDomNode === 'function' ? editor.getDomNode() : null
    return node || fallbackNode
  }

  let editorDomNode = resolveDomNode()
  if (!editorDomNode || typeof editorDomNode.appendChild !== 'function') {
    throw new TypeError('createVirtualCursorOverlay requires editor.getDomNode() to return an element')
  }

  const monacoApi = options.monacoApi ?? null
  const raf = typeof options.raf === 'function' ? options.raf : defaultRaf
  const cancelRaf = typeof options.cancelRaf === 'function' ? options.cancelRaf : defaultCancelRaf

  const doc = editorDomNode.ownerDocument ?? (typeof document === 'undefined' ? null : document)
  if (!doc) throw new TypeError('createVirtualCursorOverlay requires a document')

  const overlayEl = doc.createElement('div')
  overlayEl.className = 'blind-ime-overlay'
  overlayEl.style.display = 'none'

  const clipEl = doc.createElement('div')
  clipEl.className = 'blind-ime-clip'

  const caretEl = doc.createElement('div')
  caretEl.className = 'blind-ime-caret'
  caretEl.style.display = 'none'

  const ghostEl = doc.createElement('div')
  ghostEl.className = 'blind-ime-ghost'
  ghostEl.style.display = 'none'

  clipEl.appendChild(caretEl)
  clipEl.appendChild(ghostEl)
  overlayEl.appendChild(clipEl)
  editorDomNode.appendChild(overlayEl)
  editorDomNode.classList.add('blind-ime-active')

  /** @type {boolean} */
  let active = false
  /** @type {string} */
  let composingText = ''
  /** 当前挂的是哪一支闪烁动画；切类名即重启动画 */
  let caretBlinkOnA = true
  /** 上一帧的光标坐标，用于判定「移动了」并重置闪烁 */
  let lastX = null
  let lastY = null
  let pending = false
  /** @type {unknown} */
  let pendingHandle = null
  let disposed = false

  /** @type {Array<{ dispose?: () => void }>} */
  const subs = []

  /**
   * 容器晚到时的搬家。覆盖层的坐标是相对编辑器 DOM 左上角的（`getScrolledVisiblePosition`
   * 的口径），所以第一次挂上 model、Monaco 真的建出 `.monaco-editor` 之后，必须把节点和
   * 两个状态类一起挪过去，否则光标会整体偏一个宿主容器的偏移量。
   */
  function ensureContainer() {
    if (disposed) return
    const node = resolveDomNode()
    if (!node || node === editorDomNode) return
    if (overlayEl.parentNode === editorDomNode) {
      editorDomNode.classList.remove('blind-ime-active', 'blind-ime-focused')
      editorDomNode = node
      editorDomNode.appendChild(overlayEl)
      editorDomNode.classList.add('blind-ime-active')
      if (active) editorDomNode.classList.add('blind-ime-focused')
      // 换了容器，旧坐标基线作废
      lastX = null
      lastY = null
    } else {
      editorDomNode = node
    }
  }

  function readLayout() {
    let info = null
    try {
      info = typeof editor.getLayoutInfo === 'function' ? editor.getLayoutInfo() : null
    } catch {
      info = null
    }
    return {
      contentLeft: toNumber(info?.contentLeft, 0),
      contentWidth: toNumber(info?.contentWidth, 0),
      height: toNumber(info?.height, 0),
    }
  }

  function readModel() {
    try {
      return typeof editor.getModel === 'function' ? editor.getModel() : null
    } catch {
      return null
    }
  }

  function readSelection() {
    try {
      return typeof editor.getSelection === 'function' ? editor.getSelection() : null
    } catch {
      return null
    }
  }

  /** @param {any} selection */
  function isSelectionEmpty(selection) {
    if (!selection) return true
    return typeof selection.isEmpty === 'function' ? !!selection.isEmpty() : true
  }

  /**
   * @param {any} selection
   * @returns {{ left: number, top: number, height: number } | null}
   */
  function readVisiblePos(selection) {
    if (typeof editor.getScrolledVisiblePosition !== 'function') return null
    const position =
      selection && typeof selection.getStartPosition === 'function'
        ? selection.getStartPosition()
        : typeof editor.getPosition === 'function'
          ? editor.getPosition()
          : null
    if (!position) return null
    try {
      const pos = editor.getScrolledVisiblePosition(position)
      if (!pos) return null
      return { left: pos.left, top: pos.top, height: pos.height }
    } catch {
      return null
    }
  }

  function resetBlink() {
    caretEl.classList.remove(CARET_BLINK_A, CARET_BLINK_B)
    caretEl.classList.add(caretBlinkOnA ? CARET_BLINK_A : CARET_BLINK_B)
  }

  function toggleBlink() {
    caretBlinkOnA = !caretBlinkOnA
    resetBlink()
  }

  /** 把几何结果写进 DOM；visible=false 时整层 display:none，子元素位置不必清理 */
  function applyLayout(layout) {
    if (!layout.visible) {
      overlayEl.style.display = 'none'
      lastX = layout.x
      lastY = layout.y
      return
    }

    overlayEl.style.display = 'block'
    clipEl.style.left = `${layout.clip.left}px`
    clipEl.style.width = `${layout.clip.width}px`
    clipEl.style.height = `${layout.clip.height}px`

    if (layout.showCaret) {
      if (lastX !== layout.x || lastY !== layout.y) toggleBlink()
      caretEl.style.display = 'block'
      caretEl.style.left = `${layout.x}px`
      caretEl.style.top = `${layout.y}px`
      caretEl.style.height = `${layout.height}px`
    } else {
      caretEl.style.display = 'none'
    }

    if (layout.showGhost) {
      ghostEl.style.display = 'block'
      ghostEl.style.left = `${layout.x}px`
      ghostEl.style.top = `${layout.y}px`
      ghostEl.style.minHeight = `${layout.height}px`
      ghostEl.textContent = layout.ghostText
    } else {
      ghostEl.style.display = 'none'
      ghostEl.textContent = ''
    }

    lastX = layout.x
    lastY = layout.y
  }

  /** 单帧计算 + 落 DOM；返回这次的 layout，方便单测直接断言判定结果 */
  function render() {
    if (disposed) return null
    ensureContainer()
    const selection = readSelection()
    const layout = computeVirtualCursorLayout({
      active,
      hasModel: !!readModel(),
      selectionEmpty: isSelectionEmpty(selection),
      composingText,
      layout: readLayout(),
      visiblePos: readVisiblePos(selection),
    })
    applyLayout(layout)
    return layout
  }

  function cancelPending() {
    if (!pending) return
    pending = false
    const handle = pendingHandle
    pendingHandle = null
    if (handle !== null && handle !== undefined) cancelRaf(handle)
  }

  function schedule() {
    if (disposed || pending) return
    pending = true
    pendingHandle = raf(() => {
      pending = false
      pendingHandle = null
      if (!disposed) render()
    })
  }

  /**
   * 把 Monaco 的 fontInfo 抄到 ghost 上。**不能**靠 `var(--vscode-editor-font-*)`：
   * 这一版 monaco 不输出那几个变量（useSelectionHandles.js 里实测过六个全空）。
   */
  function syncFont() {
    if (!monacoApi || typeof editor.getOption !== 'function') return
    const fontInfoOption = monacoApi.editor && monacoApi.editor.EditorOption
      ? monacoApi.editor.EditorOption.fontInfo
      : undefined
    if (fontInfoOption === undefined) return
    let info = null
    try {
      info = editor.getOption(fontInfoOption)
    } catch {
      info = null
    }
    if (!info) return

    if (typeof info.fontFamily === 'string' && info.fontFamily) ghostEl.style.fontFamily = info.fontFamily
    const fontSize = toNumber(info.fontSize, 0)
    if (fontSize > 0) ghostEl.style.fontSize = `${fontSize}px`
    const lineHeight = toNumber(info.lineHeight, 0)
    if (lineHeight > 0) ghostEl.style.lineHeight = `${lineHeight}px`
    const letterSpacing = toNumber(info.letterSpacing, 0)
    ghostEl.style.letterSpacing = `${letterSpacing}px`
    if (typeof info.fontWeight === 'string' && info.fontWeight) ghostEl.style.fontWeight = info.fontWeight
  }

  /**
   * @param {string} name
   * @param {(...args: any[]) => void} handler
   */
  function listen(name, handler) {
    if (typeof editor[name] !== 'function') return
    try {
      const sub = editor[name](handler)
      if (sub && typeof sub.dispose === 'function') subs.push(sub)
    } catch {
      // 订阅失败不该把编辑器带塌，覆盖层退化成手动 refresh 也能用
    }
  }

  listen('onDidChangeCursorPosition', schedule)
  listen('onDidChangeCursorSelection', schedule)
  listen('onDidScrollChange', schedule)
  listen('onDidLayoutChange', schedule)
  listen('onDidChangeModel', schedule)
  listen('onDidChangeConfiguration', () => {
    syncFont()
    schedule()
  })

  /**
   * @param {boolean} nextActive
   * @returns {ReturnType<typeof computeVirtualCursorLayout> | null}
   */
  function setActive(nextActive) {
    if (disposed) return null
    ensureContainer()
    const next = !!nextActive
    const wasActive = active
    active = next
    editorDomNode.classList.toggle('blind-ime-focused', next)

    if (next && !wasActive) {
      // 重新进场时坐标基线作废，保证第一帧一定走一次闪烁重置（立刻常亮）。
      lastX = null
      lastY = null
      resetBlink()
    }

    cancelPending()
    return render()
  }

  /** @param {unknown} text */
  function setComposingText(text) {
    if (disposed) return
    composingText = text === null || text === undefined ? '' : String(text)
    schedule()
  }

  /** 立即同步渲染（关键时机、可见性切换、单测用），并丢掉已排队的那一帧 */
  function refresh() {
    if (disposed) return null
    cancelPending()
    return render()
  }

  function dispose() {
    if (disposed) return
    disposed = true
    cancelPending()
    for (const sub of subs.splice(0)) {
      try {
        sub.dispose?.()
      } catch {
        // 释放失败不该阻断后面的清理
      }
    }
    if (overlayEl.parentNode) overlayEl.parentNode.removeChild(overlayEl)
    editorDomNode.classList.remove('blind-ime-active', 'blind-ime-focused')
  }

  syncFont()

  return {
    setActive,
    setComposingText,
    refresh,
    dispose,
    /** 只读句柄，调试与单测取 DOM 用；生产代码不要直接改它 */
    element: overlayEl,
  }
}
