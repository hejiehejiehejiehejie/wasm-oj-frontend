package best.prime998244353.unnamed

import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.lang.ref.WeakReference
import java.util.Locale

/**
 * 壳的**状态栏**跟着站内主题走 —— 图标明暗与内容避让两件事。
 *
 * 【2026-12-02 改透明沉浸】此前这里会把 `window.statusBarColor` 涂成不透明的
 * `--bg-chrome`，于是状态栏是一条平色、下面的网页又是一张渐亮天光，两者相接处
 * 必有一道横向硬切缝；网页侧再怎么在顶部叠羽化也够不到原生那条栏。
 * 现在：**底色保持透明**（前端固定传空串 → Rust 下发 0），只同步图标明暗；
 * 网页 `.app` 的广角天光从屏幕最上沿（y=0）铺起，状态栏区域看到的就是同一张渐变。
 *
 * 还要做第二件事：WebView 在 `enableEdgeToEdge()` 下铺到了状态栏后面，而
 * `env(safe-area-inset-*)` 在安卓 WebView 里**不含系统栏高度**（只有屏幕缺口）。
 * 所以这里把实测的 `statusBars` inset 换算成 CSS px 写进 `--status-bar-inset`，
 * 由 `.app` 的 padding-top 取 max(env, 这个值) 让内容避开状态栏 —— 横竖屏切换
 * （Activity 声明了 configChanges，不会重建）时由 MainActivity 转进来重发一次。
 *
 * 通路（主题真值在网页里）：
 *   前端 → Rust → JNI → 本文件 → window / WebView
 */

object SystemBars {

  /**
   * 当前活着的 Activity。窗口只能从 Activity 上取 —— `ndk_context.android_context()` 给的是
   * ApplicationContext，没有 `getWindow()`。用弱引用挂着，别把 Activity 钉在静态字段上。
   */
  @Volatile
  private var activity: WeakReference<Activity>? = null

  /** 上一次下发的图标明暗（横屏 / 竖屏切换后重放一次，别让系统把图标样式重置）。 */
  @Volatile
  private var lastDark: Boolean? = null

  /** `MainActivity.onCreate` 末尾调 */
  fun attach(target: Activity) {
    activity = WeakReference(target)
    // 首帧之后再量一次：attach 时 WebView 可能还没挂上，也拿不到 root insets
    target.window.decorView.post { pushStatusBarInset() }
  }

  /** `MainActivity.onDestroy` 里调。只摘自己那一份 —— 新旧 Activity 交叠时别把新的顺手摘掉。 */
  fun detach(target: Activity) {
    if (activity?.get() === target) {
      activity = null
      lastDark = null
    }
  }

  /** `MainActivity.onConfigurationChanged` 里调：横竖屏的状态栏高度可能不同，重发一次。 */
  fun onConfigurationChanged() {
    val dark = lastDark
    if (dark != null) {
      apply(dark, Color.TRANSPARENT)
    } else {
      activity?.get()?.window?.decorView?.post { pushStatusBarInset() }
    }
  }

  /**
   * 由 Rust 侧经 JNI 调用，签名固定为 `(ZI)V`（改这个签名要同时改 `system_bars.rs` 里的
   * `BRIDGE_CLASS` / 方法名 / 描述符）。
   *
   * `@Suppress("DEPRECATION")` 是为下面那句 `statusBarColor` —— 它在 Android 15 起被标了
   * deprecated（那边只强制 `targetSdk >= 35` 的应用走纯 edge-to-edge，本工程停在 28，
   * 调用仍然生效。真要升 targetSdk 时这里会是一个静默失效点，HANDOFF 里记了一笔）。
   *
   * @param dark 应用当前是不是深色主题 —— 决定状态栏图标画成浅色还是深色
   * @param color 状态栏底色的 ARGB；**当前调用方固定传 0（透明）**。
   *   传 0 = 保持 edge-to-edge 的透明，由网页 `.app` 的天光直接透上来。
   */
  @JvmStatic
  @Suppress("DEPRECATION")
  fun apply(dark: Boolean, color: Int) {
    val target = activity?.get() ?: return
    lastDark = dark
    // Rust 那条命令没标 async，本来就落在主线程上（Android 上就是 UI 线程）——
    // 这一句是兜底：万一以后那条命令被改成 async，这里也不会在别的线程上动窗口。
    target.runOnUiThread {
      val window = target.window
      window.statusBarColor = color
      // API 29+ 会给「透明/半透明状态栏」自动叠一层对比度蒙层（半透明灰），
      // 那会重新画出一道横带 —— 显式关掉，状态栏才真的只剩网页自己的像素。
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        window.isStatusBarContrastEnforced = false
      }
      WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars = !dark
      pushStatusBarInset()
    }
  }

  /**
   * 把状态栏高度写进 CSS 变量 `--status-bar-inset`（CSS px）。
   *
   * 从 decorView 的 root insets 取 `statusBars` 的 top：这是**真实的系统栏高度**，
   * 不含屏幕缺口那套 safe-area 口径；横竖屏各量各的。网页 `.app` 用它做 padding-top。
   */
  private fun pushStatusBarInset() {
    val target = activity?.get() ?: return
    val decor = target.window.decorView
    // 优先吃 root insets（横竖屏各量各的）；拿不到时退回系统 dimen —— 后者在
    // 少数「insets 尚未派发」的首帧里也能给出一个正确量级，别让内容压在状态栏下。
    val topPx =
      ViewCompat.getRootWindowInsets(decor)?.getInsets(WindowInsetsCompat.Type.statusBars())?.top
        ?: statusBarHeightPx(target)
    if (topPx <= 0) return
    val density = target.resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
    val cssPx = topPx / density
    val css = String.format(Locale.US, "%.2f", cssPx)
    findWebView(decor)?.evaluateJavascript(
      "document.documentElement.style.setProperty('--status-bar-inset','${css}px')",
      null,
    )
  }

  /** `status_bar_height` 是系统 dimen，横 / 竖屏各有一支；取不到就返回 0。 */
  private fun statusBarHeightPx(target: Activity): Int {
    val res = target.resources
    val id = res.getIdentifier("status_bar_height", "dimen", "android")
    return if (id > 0) res.getDimensionPixelSize(id) else 0
  }

  /** 在视图树里找 Tauri 的 WebView（WryActivity 把它挂在内容视图里，没有公开 getter）。 */
  private fun findWebView(view: View): WebView? {
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        findWebView(view.getChildAt(i))?.let { return it }
      }
    }
    return null
  }
}
