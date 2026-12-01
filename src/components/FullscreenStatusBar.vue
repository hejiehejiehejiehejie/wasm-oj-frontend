<script setup>
/**
 * FullscreenStatusBar —— PWA 全屏（manifest `display: "fullscreen"`）下那条极简透明
 * 状态细带：左侧时间、右侧电量，正中间整段留空。
 *
 * 【挂载与开销】渲染条件在 App.vue：`isFullscreen && showFullscreenStatusBar`。
 * 只在这一刻挂载，`useSystemStatus` 的整分定时器、visibility / focus 监听与 Battery
 * 订阅都跟着 onMounted / onBeforeUnmount 起停 —— 非全屏、开关关闭、桌面浏览器里
 * 这个组件根本不执行。
 *
 * 【为什么在 .app 里、.workspace 之前】它是 Z=0 的全局壳层，不属于任何 Z=1 业务岛。
 * 高度固定 19px、`flex: 0 0 auto`，不参与下面那些岛的布局，所以多岛分屏、拖动侧栏
 * 宽度、横竖屏切换时它都不会跳；两端对齐 + 中间留空，正好避开安卓平板顶部居中的
 * 多窗口 `…` 控制条。
 *
 * 【视觉】背景完全透明，让 .app 的广角月光银天光直接漫过文字；字号 11px、等宽数字，
 * 颜色取正文色的低透明度档（深色≈rgba(255,255,255,.52)、浅色≈rgba(0,0,0,.55)），
 * 不抢代码区视线。
 */
import { computed } from 'vue'
import { useSystemStatus } from '../composables/useSystemStatus.js'

const { time, batterySupported, batteryLevel, charging } = useSystemStatus()

/** 没有 Battery API（Firefox / Safari）时整块电量区不渲染，也不留占位 */
const showBattery = computed(() => batterySupported.value && batteryLevel.value !== null)
/** ≤15% 且没在充电：换低电色做一次很轻的提示，不做动画 */
const lowBattery = computed(() => showBattery.value && batteryLevel.value <= 15 && !charging.value)
</script>

<template>
  <div class="fullscreen-status" aria-hidden="true">
    <span class="fullscreen-status__time">{{ time }}</span>

    <span v-if="showBattery" class="fullscreen-status__battery" :class="{ 'is-low': lowBattery }">
      <span>{{ batteryLevel }}%</span>
      <!-- 充电小闪电：只用一个 path，随文字色走，尺寸按 11px 字号对齐 -->
      <svg
        v-if="charging"
        class="fullscreen-status__bolt"
        viewBox="0 0 16 16"
        aria-hidden="true"
      >
        <path d="M9.4 1.2 3.4 8.8h3.4l-.8 6 6-7.6H8.7z" />
      </svg>
    </span>
  </div>
</template>

<style scoped>
.fullscreen-status {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 高度与上下留白（2026-12-02 实机校准）：细带下面还有工作区 8px 外边距与页签栏
     自身约 10px 的顶部余白，眼睛看到的「状态区」其实一直延伸到页签条上沿 —— 只把
     11px 文字在细带里居中，下方会空出一大段，看起来就偏上。这里把细带抬到 30px，
     并用 14px 顶部内边距把文字压到下半部：文字上方约 16px、到页签条上沿约 20px，
     视觉重心落在整条状态区中间（23px 时实测文字中心只到 12px，偏上明显）。 */
  height: 30px;
  /* 设备圆角是屏幕的物理形状，CSS 读不到半径、env(safe-area-inset-*) 也不含它；
     左右各按平板圆角的常见上限保守内缩 28px（异形屏侧边安全区更大时取 env）。 */
  padding: 14px max(28px, env(safe-area-inset-right, 0px)) 0
    max(28px, env(safe-area-inset-left, 0px));
  background: transparent;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: color-mix(in srgb, var(--text) 52%, transparent);
  user-select: none;
  -webkit-user-select: none;
  pointer-events: none;
}

.fullscreen-status__battery {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.fullscreen-status__battery.is-low {
  color: var(--warn);
}

.fullscreen-status__bolt {
  width: 9px;
  height: 9px;
  fill: currentColor;
  flex: 0 0 auto;
}
</style>
