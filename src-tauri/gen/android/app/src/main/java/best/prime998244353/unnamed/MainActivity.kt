package best.prime998244353.unnamed

import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // 把窗口交给 SystemBars：状态栏改为**透明沉浸**、图标明暗跟着站内主题走，
    // 并把实测的状态栏高度写进 CSS 变量供网页内容避让（主题真值在网页里，
    // 由前端经 Rust 送过来，见 SystemBars.kt 与 src-tauri/src/system_bars.rs）。
    SystemBars.attach(this)
  }

  // manifest 里声明了 configChanges，横竖屏不会重建 Activity —— 状态栏高度可能变了，
  // 让 SystemBars 重新量一次并刷新 CSS 变量，图标明暗也重放一遍。
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    SystemBars.onConfigurationChanged()
  }

  override fun onDestroy() {
    SystemBars.detach(this)
    super.onDestroy()
  }
}
