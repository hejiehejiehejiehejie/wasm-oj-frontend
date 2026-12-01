/**
 * useSystemStatus —— PWA 全屏模式下那条透明状态细带的数据源（时间 + 电量）。
 *
 * 【零开销约定】这里**不做模块级的采集**：整分定时器、visibility / focus 监听、
 * Battery 订阅全部挂在 `onMounted` / `onBeforeUnmount` 上。消费方
 * （components/FullscreenStatusBar.vue）只在 `isFullscreen && showFullscreenStatusBar`
 * 时挂载，所以桌面浏览器、普通标签页、用户关掉开关这几种情况下，本文件里的 start()
 * 根本不会执行 —— 没有定时器、没有监听、没有 Battery 订阅。
 *
 * 唯一常驻的是一条 `matchMedia('(display-mode: fullscreen)')` 的 change 监听：
 * App.vue 要靠它决定那条细带要不要挂载，去掉它就没法在装成全屏 PWA 后当场出现。
 *
 * 【时间】24 小时制 HH:mm。按「距下一整分钟的毫秒数」对齐 setTimeout，之后每整分
 * 走一次；息屏唤醒 / 切回应用（visibilitychange → visible、window focus）时立刻
 * 重新校准并重排下一次 tick，避免后台被节流后显示停在旧分钟。
 *
 * 【电量】优先 `navigator.getBattery()`（Chromium 系）。不支持的环境（Firefox /
 * Safari）把 `batterySupported` 置 false，状态带只留时间、电量区域整块不渲染；
 * 读取失败同样降级，不抛错、不占位。停用时解绑 levelchange / chargingchange。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'

const FULLSCREEN_QUERY = '(display-mode: fullscreen)'

const media =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(FULLSCREEN_QUERY)
    : null

/**
 * 当前是不是「装成全屏 PWA 在跑」。模块级单例：全应用只有一条细带、一个消费方，
 * 没必要每个实例各建一个 MediaQueryList。
 */
export const isFullscreen = ref(media?.matches ?? false)
media?.addEventListener?.('change', (event) => {
  isFullscreen.value = event.matches
})

/** 24 小时制 HH:mm（padStart 而不是 toLocaleTimeString：不受系统区域格式影响） */
function formatTime(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function useSystemStatus() {
  const time = ref(formatTime())
  const batterySupported = ref(false)
  const batteryLevel = ref(null)
  const charging = ref(false)

  let minuteTimer = 0
  let battery = null
  let alive = false

  /** 距下一整分钟还有多少毫秒，再补 20ms 余量，避免在分钟边界上读到上一分钟 */
  function scheduleMinute() {
    window.clearTimeout(minuteTimer)
    const wait = 60000 - (Date.now() % 60000) + 20
    minuteTimer = window.setTimeout(() => {
      time.value = formatTime()
      scheduleMinute()
    }, wait)
  }

  function syncTime() {
    time.value = formatTime()
    scheduleMinute()
  }

  /** 息屏唤醒 / 切回应用：定时器可能被后台节流，回来先对一次表再重排 */
  function onVisibilityChange() {
    if (document.visibilityState === 'visible') syncTime()
  }

  function syncBattery() {
    if (!battery) return
    const level = Math.round(Math.max(0, Math.min(1, Number(battery.level))) * 100)
    batteryLevel.value = Number.isFinite(level) ? level : null
    charging.value = Boolean(battery.charging)
  }

  function detachBattery() {
    if (!battery) return
    battery.removeEventListener?.('levelchange', syncBattery)
    battery.removeEventListener?.('chargingchange', syncBattery)
    battery = null
  }

  async function setupBattery() {
    if (typeof navigator.getBattery !== 'function') {
      batterySupported.value = false
      return
    }
    try {
      const result = await navigator.getBattery()
      // 异步回来时细带可能已经卸载（切出全屏 / 关掉开关），此时不能挂监听
      if (!alive) return
      battery = result
      batterySupported.value = true
      syncBattery()
      battery.addEventListener('levelchange', syncBattery)
      battery.addEventListener('chargingchange', syncBattery)
    } catch {
      if (!alive) return
      batterySupported.value = false
      batteryLevel.value = null
    }
  }

  function start() {
    if (alive) return
    alive = true
    time.value = formatTime()
    scheduleMinute()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', syncTime)
    setupBattery()
  }

  function stop() {
    if (!alive) return
    alive = false
    window.clearTimeout(minuteTimer)
    minuteTimer = 0
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('focus', syncTime)
    detachBattery()
    // 停用不保留旧电量：下次进入全屏时重新读一次，避免先闪一帧过期百分比
    batterySupported.value = false
    batteryLevel.value = null
    charging.value = false
  }

  onMounted(start)
  onBeforeUnmount(stop)

  return { time, batterySupported, batteryLevel, charging, isFullscreen }
}
