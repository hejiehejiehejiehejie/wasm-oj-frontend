/**
 * textareaCompat —— Monaco 0.56 输入兼容层的唯一对外入口。
 *
 * 将「手机多行粘贴防阶梯缩进」「触屏 Firefox 行首软退格合行」「Firefox Android 组字滞后补发」
 * 以及「?paste-diag=1 50 条事件黑匣子」统一收口为单一互斥管道与单一注销句柄。
 *
 * 【两条互斥管道（2026-12-09，盲写输入系统阶段 4；2026-12-10 起按设备默认分流）】
 *   - 旧通道（桌面默认）：原有 `detectInputCompatCapabilities` + `attachMonacoInputCompat`
 *     —— 在 Monaco 自己的 `textarea.inputarea` 上打补丁，行为与改动前逐字一致；
 *   - 盲写通道（触屏默认）：换成 `attachBlindImeAdapter`，自带离屏代理宿主，
 *     原 `inputarea` 的 `inputmode` 被钉成 `none`，屏幕上的一切文字由哨兵状态机写进 Model。
 *     这条路径**不看** capabilities 的 Firefox / 触屏判据（它不是补丁、是替换），
 *     所以 `capabilitiesOverride` 在这里没有意义。
 *
 * 走哪条由 `blindIme/flags.js` 的 `isBlindImeEnabled()` 唯一决定（设备默认 + 两条 URL 逃生 /
 * 强开开关）。**`editorOptions.js` 的 `editContext` 读的是同一个函数**，两条管道不会脱节。
 *
 * 两条路返回的句柄形状完全一致（可调用 + `.dispose` + `isComposing` + `flushComposition`），
 * 上层 `EditorPane.vue` 只需 `inputCompat?.dispose?.()` / `isComposing()` / `flushComposition()`，
 * 换来换去都不用改业务代码。
 *
 * 【为什么不做运行时热切换】宿主结构不同（有没有 proxy / inputarea 被禁用），切换必须
 * 重建编辑器才会干净。灰度靠刷新页面即可，不做运行中换管道。
 */

import { monaco } from '../../../monaco-setup.js'
import { isBlindImeEnabled } from '../blindIme/flags.js'
import { attachBlindImeAdapter } from '../blindIme/blindDomAdapter.js'
import { detectInputCompatCapabilities } from './capabilities.js'
import { createDiagBlackbox } from './diagBlackbox.js'
import { attachMonacoInputCompat } from './domAdapter.js'
import './editContextHook.js'

export { detectInputCompatCapabilities } from './capabilities.js'
export { COMPAT_CONSTANTS, createInputCompatMachine, replayBlackboxTrace } from './stateMachine.js'

/**
 * 与 `domAdapter.js` 里的 `createNoopCompatHandle` 同形：可调用 + 三个方法。
 * @returns {import('./domAdapter.js').InputCompatHandle}
 */
function createNoopHandle() {
  const dispose = () => {}
  return Object.assign(dispose, {
    dispose,
    isComposing: () => false,
    flushComposition: () => Promise.resolve(false),
  })
}

/**
 * 盲写通道。黑匣子的启用判据与既有 `domAdapter` 完全一致（同一个 `detectInputCompatCapabilities()`
 * 的 `diagEnabled`），这样 `?paste-diag=1` 在两套管道下是同一个开关、同一块底部浮层。
 *
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {HTMLElement} host
 * @returns {import('./domAdapter.js').InputCompatHandle}
 */
function installBlindImeCompat(editor, host) {
  const capabilities = detectInputCompatCapabilities()
  const blackbox = createDiagBlackbox({ enabled: capabilities.diagEnabled, capabilities })
  const handle = attachBlindImeAdapter(editor, host, {
    monacoApi: monaco,
    blackbox,
    // 黑匣子是本函数 new 的，只有这一处持有 → 由适配器的 dispose 顺手释放，避免浮层残留
    ownsBlackbox: true,
  })

  // 句柄形状对齐旧通道：`Object.assign(dispose, {...})`，可当函数直接调用注销。
  const dispose = () => handle.dispose()
  return Object.assign(dispose, {
    dispose,
    isComposing: handle.isComposing,
    flushComposition: handle.flushComposition,
    getProxyElement: handle.getProxyElement,
    focusProxy: handle.focusProxy,
  })
}

/**
 * @param {import('monaco-editor').editor.IStandaloneCodeEditor} editor
 * @param {HTMLElement} host 持久化编辑器容器（绝不因 setModel 销毁）
 * @param {import('./capabilities.js').InputCompatCapabilities} [capabilitiesOverride] 仅旧通道生效
 * @returns {import('./domAdapter.js').InputCompatHandle} 兼容层控制与注销句柄（可直接作为函数调用注销）
 */
export function installMonacoInputCompat(editor, host, capabilitiesOverride) {
  if (isBlindImeEnabled()) {
    return installBlindImeCompat(editor, host)
  }

  const capabilities = capabilitiesOverride || detectInputCompatCapabilities()
  if (capabilities.disabled) {
    return createNoopHandle()
  }
  return attachMonacoInputCompat(editor, host, capabilities, { monacoApi: monaco })
}
