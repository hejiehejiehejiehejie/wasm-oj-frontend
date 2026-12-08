/**
 * textareaCompat —— Monaco 0.56 输入兼容层的唯一对外入口。
 *
 * 将「手机多行粘贴防阶梯缩进」「触屏 Firefox 行首软退格合行」「Firefox Android 组字滞后补发」
 * 以及「?paste-diag=1 50 条事件黑匣子」统一收口为单一互斥管道与单一注销句柄。
 */
import { monaco } from '../../../monaco-setup.js'
import { detectInputCompatCapabilities } from './capabilities.js'
import { attachMonacoInputCompat } from './domAdapter.js'
import './editContextHook.js'

export { detectInputCompatCapabilities } from './capabilities.js'
export { COMPAT_CONSTANTS, createInputCompatMachine, replayBlackboxTrace } from './stateMachine.js'

/**
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {HTMLElement} host 持久化编辑器容器（绝不因 setModel 销毁）
 * @param {import('./capabilities.js').InputCompatCapabilities} [capabilitiesOverride]
 * @returns {() => void} 注销函数
 */
export function installMonacoInputCompat(editor, host, capabilitiesOverride) {
  const capabilities = capabilitiesOverride || detectInputCompatCapabilities()
  if (capabilities.disabled) return () => {}
  return attachMonacoInputCompat(editor, host, capabilities, { monacoApi: monaco })
}
