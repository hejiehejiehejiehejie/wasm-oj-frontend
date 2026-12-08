/**
 * Firefox Android 的 IME 组字补齐。
 *
 * 背景：Firefox 不支持 EditContext，Monaco 走隐藏 textarea；安卓分支在 compositionupdate
 * 时直接读 textarea 的值来推断输入。Firefox + 搜狗在事件派发时 textarea 还停留在上一帧，
 * 导致候选栏已有 "dfs"、行内只到 "df"，退格也同样滞后一帧，直到 compositionend 才补上。
 *
 * 做法：在编辑器容器捕获阶段监听组字事件（早于 Monaco 目标监听），事件处理完后等一帧，
 * 用当时的 textarea 值补发一次 compositionupdate。Monaco 会重新读 textarea 并补上差值；
 * 若第一次其实没滞后，第二次差值为空，Monaco 的 _onType 收到空输入，不会重复插入。
 * 只在 Firefox 下安装，Chrome 的 EditContext 路径不受影响。
 */
const IS_FIREFOX = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent)

export function installFirefoxCompositionBridge(editor) {
  if (!IS_FIREFOX) return
  const host = editor.getDomNode()
  if (!host) return

  let composing = false
  let synthetic = false
  let pending = 0

  const onStart = () => {
    composing = true
  }

  const onEnd = () => {
    composing = false
    if (pending) {
      cancelAnimationFrame(pending)
      pending = 0
    }
  }

  const onUpdate = (event) => {
    if (synthetic || !composing) return
    const target = event.target
    if (!(target instanceof HTMLTextAreaElement)) return

    // 事件派发时 textarea 可能还没写入这一帧的字符；等一帧后只有真的变了才补发，
    // 避免快速连续输入时对同一个值反复触发。
    const valueAtEvent = target.value
    if (pending) cancelAnimationFrame(pending)
    pending = requestAnimationFrame(() => {
      pending = 0
      if (!composing || !target.isConnected) return
      if (target.value === valueAtEvent) return
      synthetic = true
      try {
        target.dispatchEvent(
          new CompositionEvent('compositionupdate', {
            data: target.value,
            bubbles: true,
            cancelable: true,
          }),
        )
      } finally {
        synthetic = false
      }
    })
  }

  host.addEventListener('compositionstart', onStart, true)
  host.addEventListener('compositionupdate', onUpdate, true)
  host.addEventListener('compositionend', onEnd, true)

  editor.onDidDispose(() => {
    host.removeEventListener('compositionstart', onStart, true)
    host.removeEventListener('compositionupdate', onUpdate, true)
    host.removeEventListener('compositionend', onEnd, true)
  })
}
