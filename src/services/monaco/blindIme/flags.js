/**
 * blindIme/flags —— 盲写输入系统的开关（唯一出处）。
 *
 * 开关决定两件事：`editorOptions.js` 里的 `editContext` 取反（Chrome 也回退单
 * `textarea.inputarea` 宿主），以及 `textareaCompat/index.js` 挂哪条管道（盲写适配器还是旧补丁）。
 * 本文件是唯一出处，别处只许 import，不许再写一份 `localStorage.getItem('blind-ime')`。
 *
 * 优先级（高 → 低）：`env.force` > URL `blind-ime` > `localStorage` > **设备默认**。
 *
 * URL 口径与仓库既有开关（`?no-ime-compat` / `?paste-diag`）保持一致：
 * `?blind-ime=0`（或 `=false`）为关，其余写法（`=1`、`=true`、裸参数、其它值）一律当开。
 * 于是两条 URL 各有分工：
 *   - `?blind-ime=0`：**移动端逃生开关** —— 软键盘上出怪事时一键退回旧通道，不必清缓存；
 *   - `?blind-ime=1`：**桌面端强开** —— 桌面上调试盲写用（桌面上 `editContext` 本来更好）。
 *
 * 【为什么设备默认是「触控开、桌面关」】
 * 盲写是为「软键盘把符号重组合 / 英文预测词跟着光标跑 / 上屏滞后」这类只有触屏输入法才有的
 * 病做的；桌面上光标由硬件键盘驱动，原生 EditContext 通道又快又稳，没有理由改走代理框。
 * 所以没有 URL 参数时按设备判定，触屏默认开、纯桌面默认关。
 *
 * 【触控判定：不能只看 UA】
 * 安卓平板 Chrome 勾选「桌面版网站」后 UA 会伪装成 `X11; Linux x86_64`
 * （`isAndroidUA === false`），但触摸点与粗指针都还在。所以这里：
 *   ① 移动 UA（Android / iPhone / iPad / Mobile / Tablet / HarmonyOS …）直接算触控设备；
 *   ② 否则复用 `textareaCompat/capabilities.js` 的 `detectInputCompatCapabilities()`
 *      那套口径（`isAndroidUA || maxTouchPoints > 0`），与旧通道判「触屏 Firefox」用的是同一份；
 *   ③ 再补一条 `matchMedia('(pointer: coarse)')` 兜底，盖住「UA 认不出、触点数又报 0」的少数环境。
 * 纯桌面鼠标设备（无触点、无粗指针、非移动 UA）与 Vitest 的 jsdom 环境（`maxTouchPoints` 为 0、
 * 没有 `matchMedia`）都会落回 `false`，既有非盲写单测不受影响。
 *
 * 兼容性铁律：`window.location` / `localStorage` / `matchMedia` 的读取**各自独立**包在
 * try/catch 里。隐私模式、被策略禁用的存储、以及 Node 测试环境下，这几处都可能直接抛，
 * 一处抛不能带塌另一处，更不能让「读开关」把编辑器建不起来。
 *
 * `env` 的 `search` / `storage` / `userAgent` / `maxTouchPoints` / `coarsePointer` / `touch`
 * 都是给单测用的注入点（与 `textareaCompat/capabilities.js` 的 `env.search` 同一套写法），
 * 生产调用一律不传。
 */

import { detectInputCompatCapabilities } from '../textareaCompat/capabilities.js'

const STORAGE_KEY = 'blind-ime'
const URL_PARAM_RE = /[?&]blind-ime(?:=([^&]*))?(?:&|$)/

/**
 * 一眼能认出「这是手持设备」的 UA 标记。
 *
 * 刻意不认 `Linux` / `Macintosh`：安卓平板的桌面模式与 iPadOS 13+ 的 Safari 都会报到这两个
 * 名字底下，真正的桌面也在用它们。`ipad` 在前一条 `BROWSER_PLATFORM` 里是靠触点数才分开的，
 * 这里有一个更粗但更安全的判据就够了 —— 判错的代价只是「默认开了盲写」，而它还有 URL 逃生开关。
 */
const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle|PlayBook|HarmonyOS/i

/**
 * @param {string} search
 * @returns {boolean | null} null = URL 未声明，交给下一优先级
 */
function parseUrlFlag(search) {
  if (typeof search !== 'string' || search === '') return null
  const match = URL_PARAM_RE.exec(search)
  if (!match) return null
  const raw = match[1]
  if (raw === undefined || raw === '') return true
  const normalized = raw.toLowerCase()
  if (normalized === '0' || normalized === 'false') return false
  return true
}

/** @param {{ search?: string }} env */
function resolveSearch(env) {
  if (typeof env.search === 'string') return env.search
  try {
    if (typeof window === 'undefined') return ''
    const search = window.location && window.location.search
    return typeof search === 'string' ? search : ''
  } catch {
    return ''
  }
}

/** @returns {Storage | null} 访问 `localStorage` 这个全局本身就可能抛（隐私模式） */
function resolveStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/**
 * @param {{ storage?: { getItem?: (k: string) => unknown } | null }} env
 * @returns {string | null} null = 无存档或读取失败
 */
function readStoredRaw(env) {
  const storage = 'storage' in env ? env.storage : resolveStorage()
  if (!storage || typeof storage.getItem !== 'function') return null
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (raw === null || raw === undefined) return null
    return String(raw)
  } catch {
    return null
  }
}

/**
 * 粗指针兜底：`(pointer: coarse)` 命中即认为「首选手是手指」。
 * jsdom 没有 `matchMedia`（不是函数），隐私模式 / 老浏览器也可能抛，一律当 false。
 *
 * @param {{ coarsePointer?: boolean }} env
 * @returns {boolean}
 */
function resolveCoarsePointer(env) {
  if (typeof env.coarsePointer === 'boolean') return env.coarsePointer
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    const query = window.matchMedia('(pointer: coarse)')
    return query !== null && typeof query === 'object' && query.matches === true
  } catch {
    return false
  }
}

/**
 * @param {{ userAgent?: string }} env
 * @returns {string}
 */
function resolveUserAgent(env) {
  if (typeof env.userAgent === 'string') return env.userAgent
  try {
    return typeof navigator === 'undefined' ? '' : navigator.userAgent || ''
  } catch {
    return ''
  }
}

/**
 * 这台设备是否「首选手是手指」（触屏手机 / 平板，含伪装成桌面 UA 的安卓平板）。
 *
 * @param {{ userAgent?: string, maxTouchPoints?: number, coarsePointer?: boolean, touch?: boolean }} [env]
 * @returns {boolean}
 */
export function isTouchFirstDevice(env = {}) {
  if (typeof env.touch === 'boolean') return env.touch

  const userAgent = resolveUserAgent(env)
  if (MOBILE_UA_RE.test(userAgent)) return true

  // 触点数这一条沿用旧通道的口径（`isAndroidUA || maxTouchPoints > 0`），
  // 安卓平板桌面模式与 iPad（`maxTouchPoints` 通常 ≥ 5）都靠它认出来。
  const capabilities = detectInputCompatCapabilities({
    userAgent,
    search: '',
    ...(typeof env.maxTouchPoints === 'number' ? { maxTouchPoints: env.maxTouchPoints } : {}),
  })
  if (capabilities.isTouch) return true

  return resolveCoarsePointer(env)
}

/**
 * 盲写输入系统是否开启。
 * @param {{
 *   force?: boolean,
 *   search?: string,
 *   storage?: { getItem?: (k: string) => unknown } | null,
 *   userAgent?: string,
 *   maxTouchPoints?: number,
 *   coarsePointer?: boolean,
 *   touch?: boolean,
 * }} [env]
 * @returns {boolean}
 */
export function isBlindImeEnabled(env = {}) {
  if (typeof env.force === 'boolean') return env.force

  const fromUrl = parseUrlFlag(resolveSearch(env))
  if (fromUrl !== null) return fromUrl

  const stored = readStoredRaw(env)
  if (stored !== null) return stored === '1'

  return isTouchFirstDevice(env)
}

/**
 * 写入 / 清除存档开关。存储不可用（隐私模式、配额、被禁用）时静默失败并返回 false，
 * 调用方不需要为「设不进去」写分支 —— 下次读到的仍是设备默认值。
 * @param {boolean} enabled
 * @returns {boolean} true = 确实写入 / 移除成功
 */
export function setBlindImeEnabled(enabled) {
  const storage = resolveStorage()
  if (!storage) return false
  try {
    if (enabled) storage.setItem(STORAGE_KEY, '1')
    else storage.removeItem(STORAGE_KEY)
    return true
  } catch {
    return false
  }
}
