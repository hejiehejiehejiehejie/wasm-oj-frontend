/**
 * capabilities —— Monaco 输入兼容层的纯函数环境与开关探测。
 *
 * URL 开关：
 * - `?no-ime-compat=1`（或 `?no-ime-compat`）：全局逃生开关，所有兼容补丁零挂载旁路；
 * - `?paste-diag=1`（或 `?paste-diag`）：开启 50 条事件黑匣子与底部排障浮层。
 *
 * 关键平台门禁：
 * - `enableAndroidCompositionBridge` 严格限定 `isFirefox && isAndroidUA && !supportsEditContext`，
 *   因为只有 Monaco 内部判定 `browser.isAndroid === true` 时，`onCompositionUpdate` 才忽略
 *   `event.data` 而读取 `textarea.value`。桌面 Firefox 与默认桌面 UA 的安卓平板走桌面分支，
 *   严禁启用该补发（否则 `data: target.value` 会把整页内容覆写进当前行）。
 * - `enableLineStartBackspace` 限定 `isFirefox && isTouch && !supportsEditContext`，
 *   同时覆盖手机 UA 与桌面模式 UA 的安卓平板，排除纯桌面 Firefox 与 Chrome。
 */

const DISABLE_PARAM_RE = /[?&]no-ime-compat(=1|&|$)/
const DIAG_PARAM_RE = /[?&]paste-diag(?:=(?!0(?:&|$))[^&]*|&|$)/

/**
 * @typedef {Object} InputCompatCapabilities
 * @property {boolean} disabled
 * @property {boolean} diagEnabled
 * @property {boolean} isFirefox
 * @property {boolean} isAndroidUA
 * @property {boolean} isTouch
 * @property {boolean} supportsEditContext
 * @property {boolean} enablePasteIndent
 * @property {boolean} enableLineStartBackspace
 * @property {boolean} enableAndroidCompositionBridge
 */

/**
 * @param {{
 *   userAgent?: string,
 *   maxTouchPoints?: number,
 *   search?: string,
 *   hasEditContext?: boolean,
 * }} [env]
 * @returns {InputCompatCapabilities}
 */
export function detectInputCompatCapabilities(env = {}) {
  const userAgent =
    typeof env.userAgent === 'string'
      ? env.userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : ''
  const maxTouchPoints =
    typeof env.maxTouchPoints === 'number'
      ? env.maxTouchPoints
      : typeof navigator !== 'undefined'
        ? navigator.maxTouchPoints ?? 0
        : 0
  const search =
    typeof env.search === 'string'
      ? env.search
      : typeof location !== 'undefined'
        ? location.search || ''
        : ''
  const supportsEditContext =
    typeof env.hasEditContext === 'boolean'
      ? env.hasEditContext
      : typeof window !== 'undefined' && typeof window.EditContext === 'function'

  const disabled = DISABLE_PARAM_RE.test(search)
  const diagEnabled = DIAG_PARAM_RE.test(search)
  const isFirefox = /Firefox\//.test(userAgent)
  const isAndroidUA = /Android/i.test(userAgent)
  const isTouch = isAndroidUA || maxTouchPoints > 0

  return {
    disabled,
    diagEnabled,
    isFirefox,
    isAndroidUA,
    isTouch,
    supportsEditContext,
    enablePasteIndent: !disabled,
    enableLineStartBackspace: !disabled && isFirefox && isTouch && !supportsEditContext,
    enableAndroidCompositionBridge: !disabled && isFirefox && isAndroidUA && !supportsEditContext,
  }
}
