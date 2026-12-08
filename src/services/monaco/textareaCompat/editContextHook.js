/**
 * editContextHook —— 仅用于支持原生 EditContext（Chrome / Edge）的薄拦截层。
 *
 * 必须在模块加载时完成对 `window.EditContext` 的一次性子类化，才能抢在 Monaco 注册自己的
 * `textupdate` 监听之前截获手机输入法的整段多行粘贴。若 URL 携带 `?no-ime-compat=1`，
 * 则完全跳过替换，零侵入。
 */
import { detectInputCompatCapabilities } from './capabilities.js'

/** @type {Set<(event: Event) => boolean>} */
const handlers = new Set()
let editContextHooked = false

export function ensureEditContextHook() {
  if (editContextHooked) return
  if (typeof window === 'undefined' || typeof window.EditContext !== 'function') return
  if (detectInputCompatCapabilities().disabled) return

  editContextHooked = true
  const NativeEditContext = window.EditContext
  window.EditContext = class GuardedEditContext extends NativeEditContext {
    constructor(...args) {
      super(...args)
      this.addEventListener('textupdate', (event) => {
        for (const handler of handlers) {
          if (handler(event)) {
            event.stopImmediatePropagation()
            return
          }
        }
      })
    }
  }
}

// 模块加载时立即安装（早于 monaco.editor.create 创建 NativeEditContext）
ensureEditContextHook()

/**
 * @param {(event: Event) => boolean} handler 返回 true 表示已接管并阻断 Monaco 后续监听
 * @returns {() => void}
 */
export function registerEditContextHandler(handler) {
  handlers.add(handler)
  return () => {
    handlers.delete(handler)
  }
}

export function getEditContextHandlerCount() {
  return handlers.size
}

export function isEditContextHooked() {
  return editContextHooked
}
