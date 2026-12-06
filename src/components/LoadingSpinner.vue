<script setup>
// 局部等待指示：一枚跟着 currentColor 走的细圆环。
//
// 只在「等的是外部事情、界面又没别的东西在动」的地方用（取码、下载、导入、提交……），
// 它不是全屏遮罩 —— 等待期间用户该能继续操作别的区域。
//
// 尺寸默认 12px：与行内 11~12px 的文字同高，塞进状态行 / 小按钮不会把行高撑开。
// 环宽按尺寸推（size / 8），小尺寸下不会糊成一坨实心圆。
defineProps({
  size: { type: [Number, String], default: 12 },
})
</script>

<template>
  <span
    class="loading-spinner"
    :style="{ '--spinner-size': `${size}px` }"
    aria-hidden="true"
  >
    <svg class="loading-spinner__svg" viewBox="0 0 16 16" fill="none">
      <circle class="loading-spinner__track" cx="8" cy="8" r="6" />
      <circle class="loading-spinner__arc" cx="8" cy="8" r="6" />
    </svg>
  </span>
</template>

<style scoped>
.loading-spinner {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: var(--spinner-size);
  height: var(--spinner-size);
  vertical-align: -0.1em;
}

.loading-spinner__svg {
  display: block;
  width: 100%;
  height: 100%;
}

.loading-spinner__track,
.loading-spinner__arc {
  stroke: currentColor;
  stroke-width: 1.85;
}

.loading-spinner__track {
  opacity: 0.2;
}

.loading-spinner__arc {
  opacity: 0.88;
  stroke-linecap: round;
  stroke-dasharray: 24 14;
  transform-origin: 8px 8px;
}

@media (prefers-reduced-motion: no-preference) {
  .loading-spinner__arc {
    animation: loading-spinner-spin 0.75s linear infinite;
  }
}

@keyframes loading-spinner-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
