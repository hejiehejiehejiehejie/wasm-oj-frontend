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
  /** 16×16 网格里的线宽（默认 1.85；VerdictBadge 传 1.65 与静止圆环逐像素对齐） */
  strokeWidth: { type: [Number, String], default: 1.85 },
})
</script>

<template>
  <span
    class="loading-spinner"
    :style="{ '--spinner-size': `${size}px` }"
    aria-hidden="true"
  >
    <svg class="loading-spinner__svg" viewBox="0 0 16 16" fill="none">
      <circle class="loading-spinner__track" cx="8" cy="8" r="6" :stroke-width="strokeWidth" />
      <circle class="loading-spinner__arc" cx="8" cy="8" r="6" :stroke-width="strokeWidth" />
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
  /* 旋转挂在方框 <svg> 本体并用百分比圆心（50% 50%），避免 postcss-pxtorem 把
     SVG 子节点上的 transform-origin: 8px 8px 转成 0.5rem 后在缩放/跨内核下偏心抖动。 */
  transform-origin: 50% 50%;
}

.loading-spinner__track,
.loading-spinner__arc {
  stroke: currentColor;
}

.loading-spinner__track {
  opacity: 0.2;
}

:root[data-scheme='light'] .loading-spinner__track {
  opacity: 0.16;
}

.loading-spinner__arc {
  opacity: 0.9;
  stroke-linecap: round;
  stroke-dasharray: 24 14;
}

@media (prefers-reduced-motion: no-preference) {
  .loading-spinner__svg {
    animation: loading-spinner-spin 0.75s linear infinite;
  }
}

@keyframes loading-spinner-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
