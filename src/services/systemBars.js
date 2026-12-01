/**
 * 壳（安卓 APK）的**状态栏**跟着站内主题走 —— 图标明暗与底色两件事，前端这一侧的唯一出处。
 *
 * 【2026-12-02 起底色固定透明】调用方一律传空串：原生不再给状态栏铺底色，网页 `.app`
 * 的广角天光从屏幕最上沿一直透到状态栏图标背后，两极之间是同一张渐变 ——
 * 不再有「原生色条 + 页面天光」相接的横向硬切缝。这里保留 color 参数只是给
 * 「以后真要再铺底色」留一个落点，当前生产调用不会用到。
 *
 * 为什么底色不能只靠网页：系统状态栏不是页面的一部分，`<meta name="theme-color">` 只有浏览器认
 * （Chrome / Edge 拿它画窗口标题栏与系统栏），WebView 里没人读它；而壳里的那条栏归 Activity
 * 的窗口管。所以主题得从这儿送出去：
 *
 *   本文件 → invoke → src-tauri/src/system_bars.rs → JNI → SystemBars.kt → window
 *
 * 两条纪律（与 services/nativeToolchain.js 同）：
 * 1) **只在 Android 上调**。桌面壳里那条命令根本没注册，浏览器里也没有 `invoke` 的落点，
 *    所以 `IS_ANDROID` 是硬闸门 —— 它判的是「Tauri 壳 + 宿主安卓」，见 platform.js。
 * 2) **不产出面向用户的话术**。失败只往控制台记一句：界面配色那时已经生效了，
 *    顶多那条栏颜色不对，不该因此打扰用户，也不该打断调用方。
 */
import { invoke } from '@tauri-apps/api/core'
import { IS_ANDROID } from './platform.js'

/**
 * 把当前主题送进壳的状态栏。
 *
 * @param {boolean} dark 是不是深色主题 —— 决定状态栏图标画成浅色还是深色
 * @param {string} color 状态栏底色，形如 `#rrggbb`。
 *   **当前调用方固定传空串** = 底色保持透明（Rust 侧下发 `Color.TRANSPARENT`，
 *   并关掉 API 29+ 的 `isStatusBarContrastEnforced`），只改图标明暗 ——
 *   网页 `.app` 的天光直接铺到状态栏图标背后。
 *   保留这个参数是为了以后若真要再铺底色（例如某个主题要求纯黑）不用改调用签名。
 */
export function syncSystemBars(dark, color) {
  if (!IS_ANDROID) return
  invoke('set_system_bars', { dark, color: color || '' }).catch((error) => {
    console.warn('[systemBars] set_system_bars failed:', error)
  })
}
