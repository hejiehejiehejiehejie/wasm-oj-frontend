/**
 * lineStartBackspaceGuard —— 软键盘在行首按退格删不掉上一行（换行）的修复。
 *
 * 【症状】Firefox 安卓 + 搜狗英文输入法：光标停在某行第 1 列，点软键盘退格，
 * 两行没有并成一行，看起来「退格完全没反应」。
 *
 * 【根因（2026-12-08 真机事件流，?paste-diag=1）】软退格不是键盘按键，而是输入法的一次编辑：
 * 1. `keydown key=Process code=229`（不是 Backspace，Monaco 的按键处理拿不到）；
 * 2. `beforeinput inputType=deleteContentBackward cancelable=true isComposing=true`；
 * 3. 浏览器改隐藏 textarea；
 * 4. `input inputType=deleteContentBackward`。
 * 而 Monaco 的 textarea 通道在组字期间（`_currentComposition` 非空）会**直接忽略 input**
 * （见 textAreaEditContextInput.js 的 onInput 早退）。搜狗提交候选词后并不总会补发
 * compositionend，于是组字标志一直挂着：第 4 步的删除被无声吞掉，textarea 少了字符、
 * model 没动 —— 表面就是「行首退格删不掉上一行」。
 *
 * 【做法】在 `textarea.inputarea` 上监听 beforeinput（精确绑输入面，不碰查找框等其它输入框）：
 * 当这一发是 `deleteContentBackward`、Monaco 选区为空、光标正好在某行第 1 列且不是首行、
 * 且输入法处于「组字开始后一直没收到 compositionend」的卡住状态时，`preventDefault()`
 * 掐掉原生删除，直接对 model 执行一次「删掉上一行行尾到本行行首」的 `executeEdits`，
 * 行与行即合并。
 * 之前试过只补发 `compositionend` 让 Monaco 自己走 input → deduceInput：真机上不可行——
 * Monaco 安卓 textarea 状态里保存的是「光标所在单词」且选区是 1 字符区间（如 59/60），
 * `deduceInput` 会把这发删除算成空输入（replacePrevCharCnt=0），删除依旧无声丢失。
 * 所以必须自己落 edit。补发 `compositionend` 仍保留，用于清掉 Monaco 卡住的组字标志，
 * 避免后续输入继续被吞。
 *
 * 【判据说明】
 * - 不用 `event.isComposing`：实测软退格这一发可能报 `isComposing=false`（本机 2026-12-08
 *   复测），拿它当门禁会漏判。改为自己在输入面上记 compositionstart / compositionend，
 *   「start 之后没等到 end」就是组字卡住——这正是 Monaco `_currentComposition` 非空的条件。
 * - 不用 `textarea.selectionStart === 0 && textarea.selectionEnd === 0`：textarea 里装的不是
 *   当前行，真机实测第 3 行行首的 selectionStart 是 46，不可能是 0。
 * 可靠判据是 Monaco 自己的 model 选区：空选区 + 第 1 列 + 非首行。
 *
 * 只挂 Firefox：Firefox 不支持 EditContext，编辑器一定走 textarea 通道；其余浏览器
 * 要么走 EditContext，要么没有这组「组字中吞 input」的分支，不需要也不该动。
 */
import { monaco } from '../../monaco-setup.js'

const IS_FIREFOX = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent)

/**
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {HTMLElement} host 编辑器容器（用来找 Monaco 的隐藏输入面 textarea.inputarea）
 * @returns {() => void} 注销函数
 */
export function installLineStartBackspaceGuard(editor, host) {
  if (!IS_FIREFOX) return () => {}
  /** @type {HTMLTextAreaElement | null} */
  let textarea = null
  /** 输入法是否处于「compositionstart 之后还没等到 compositionend」的卡住状态 */
  let composing = false
  let raf = 0
  let disposed = false

  const onCompositionStart = () => {
    composing = true
  }
  const onCompositionEnd = () => {
    composing = false
  }

  /** @param {InputEvent} event */
  const onBeforeInput = (event) => {
    if (event.inputType !== 'deleteContentBackward') return
    const model = editor.getModel()
    const selection = editor.getSelection()
    const position = editor.getPosition()
    if (!model || !selection || !selection.isEmpty() || !position) return
    if (editor.getSelections()?.length !== 1) return
    if (position.lineNumber <= 1 || position.column !== 1) return
    // 组字卡住时 Monaco 会吞掉随后的 input，必须自己接管；组字正常结束的退格走原生逻辑
    if (!composing) return
    event.preventDefault()
    // 清掉 Monaco 里卡住的组字标志，避免后续输入继续被吞
    textarea?.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, cancelable: false, data: '' }),
    )
    const prevLineNumber = position.lineNumber - 1
    editor.pushUndoStop()
    editor.executeEdits('line-start-backspace-guard', [
      {
        range: new monaco.Range(
          prevLineNumber,
          model.getLineMaxColumn(prevLineNumber),
          position.lineNumber,
          1,
        ),
        text: '',
      },
    ])
    editor.pushUndoStop()
  }

  // 输入面是首帧渲染时才挂进 DOM 的，安装这一刻还查不到，逐帧重试到出现为止
  const bind = () => {
    if (disposed) return
    const found = host.querySelector('textarea.inputarea')
    if (found instanceof HTMLTextAreaElement) {
      textarea = found
      textarea.addEventListener('beforeinput', onBeforeInput)
      found.addEventListener('compositionstart', onCompositionStart)
      found.addEventListener('compositionend', onCompositionEnd)
      return
    }
    raf = requestAnimationFrame(bind)
  }
  bind()

  return () => {
    disposed = true
    if (raf) cancelAnimationFrame(raf)
    textarea?.removeEventListener('beforeinput', onBeforeInput)
    textarea?.removeEventListener('compositionstart', onCompositionStart)
    textarea?.removeEventListener('compositionend', onCompositionEnd)
    textarea = null
  }
}
