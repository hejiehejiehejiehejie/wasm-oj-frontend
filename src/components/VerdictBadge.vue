<script setup>
/**
 * VerdictBadge —— 评测结论的唯一形态（Linear / Vercel Geist 多段彩色微缩进度环）。
 *
 * 为什么要有这个组件：页头右上角（TestPanel）、底部工作台轨头（TestCaseTabs）、
 * 折叠评测条（TestsPane）与纵向底栏共用这一枚极简状态环：
 *   · 与 LoadingSpinner 同构的 16×16 / r=6 / 1.65 线宽圆环（页头 15px、底栏 17px、悬浮岛 20px）；
 *   · 多段彩色比例环：按各判定码（AC 绿 / WA 红 / TLE·MLE 琥珀 / RE·CE·ERR 橙）的实际占比
 *     从 12 点顺时针拼接，未运行用例自然露出中性淡底轨；
 *   · 特殊整态：全 AC 闭合绿环 + 极淡柔光内芯 + 绿勾；0 AC 且已跑出错误时环内落对应色微叉；
 *     结果过期为琥珀虚线环；运行中无缝转为同尺寸同线粗的蓝色双轨转环；
 *   · 保留视觉隐藏的 `.verdict__sr` 文案供读屏与回归脚本读取完整状态；
 *   · tone 只认 verdict 的六值：passed / failed / error / warn / info / muted。
 */
import { computed } from 'vue'
import LoadingSpinner from './LoadingSpinner.vue'

const RING_RADIUS = 6
const RING_STROKE = 1.65
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
const MULTI_SEG_GAP = 1.25

const props = defineProps({
  /** 'passed' | 'failed' | 'error' | 'warn' | 'info' | 'muted' */
  tone: { type: String, default: 'muted' },
  /** 分子；`'?'` 表示结论过期给不出确切通过数，`null` 表示没有比例可报 */
  passed: { type: [Number, String], default: null },
  /** 分母；0 也可渲染（折叠条的空用例读数是 0/0） */
  total: { type: Number, default: 0 },
  /** 读屏与状态文案（如 AC / 无测试用例 / 运行中），视觉上不再渲染 */
  label: { type: String, default: '' },
  /** 各判定类型的分段计数：[{ tone: 'ok'|'fail'|'warn'|'err', count: number }] */
  segments: { type: Array, default: null },
  /** 运行中那张 spinner 的尺寸参考（页头 9 → 15px，底栏 10 → 17px） */
  spinnerSize: { type: Number, default: 10 },
  /** 显式指定圆环尺寸（px）；未传时按 spinnerSize 落默认两档（页头 15 / 底栏 17） */
  size: { type: Number, default: null },
  /** 显式指定 16×16 viewBox 内的描边线宽；未传时使用默认 RING_STROKE（1.65） */
  strokeWidth: { type: Number, default: null },
})

const hasRatio = computed(() => props.passed !== null && props.passed !== undefined)

/** 独立圆环尺寸（方案二）：支持调用方显式指定（如悬浮/折叠迷你岛 20px、手机端底栏 24px），默认页头 15 / 底栏 17 */
const ringSize = computed(() => props.size ?? (props.spinnerSize <= 9 ? 15 : 17))
const ringStroke = computed(() => props.strokeWidth ?? RING_STROKE)

/** 结论过期态：琥珀虚线环，不画实色分段 */
const isStale = computed(() => props.tone === 'warn' && props.passed === '?')

/**
 * 归一化圆环弧段列表：
 * - 优先使用调用方传入的细粒度 `segments`（AC / WA / TLE·MLE / RE·CE·ERR）；
 * - 若未传入则回退到旧单段逻辑，保证组件独立调用依然可用。
 */
const arcSegments = computed(() => {
  if (isStale.value || props.tone === 'info' || props.total <= 0) return []

  const raw = Array.isArray(props.segments)
    ? props.segments.filter((s) => s && s.count > 0)
    : (() => {
        if (props.tone === 'passed') return [{ tone: 'ok', count: props.total }]
        if (typeof props.passed === 'number' && props.passed > 0) {
          const fallbackTone =
            props.tone === 'error' ? 'err' : props.tone === 'failed' ? 'fail' : 'ok'
          return [{ tone: fallbackTone, count: props.passed }]
        }
        return []
      })()

  if (!raw.length) return []

  const sum = raw.reduce((acc, s) => acc + s.count, 0)
  const denom = Math.max(props.total, sum)
  const isMulti = raw.length > 1

  // 多段拼接用平头（butt）+ 均分微缝，彻底避免圆头外扩造成邻色重叠；
  // 单段（含单跑部分用例）用圆头（round）保持柔和收口。
  if (!isMulti) {
    const seg = raw[0]
    const ratio = Math.max(0, Math.min(1, seg.count / denom))
    const len = RING_CIRCUMFERENCE * ratio
    return [
      {
        tone: seg.tone,
        dasharray: `${len} ${RING_CIRCUMFERENCE}`,
        dashoffset: 0,
        linecap: 'round',
      },
    ]
  }

  const minRawLen = Math.min(...raw.map((s) => (s.count / denom) * RING_CIRCUMFERENCE))
  const gap = Math.min(MULTI_SEG_GAP, minRawLen * 0.28)
  let cursor = 0

  return raw.map((seg) => {
    const rawLen = (seg.count / denom) * RING_CIRCUMFERENCE
    const drawLen = Math.max(0.8, rawLen - gap)
    const start = cursor + gap / 2
    cursor += rawLen
    return {
      tone: seg.tone,
      dasharray: `${drawLen} ${RING_CIRCUMFERENCE}`,
      dashoffset: -start,
      linecap: 'butt',
    }
  })
})

/** 0 通过且存在明确错误段（WA / TLE / MLE / RE / CE / ERR）时，在环心落一枚同色微叉 */
const crossTone = computed(() => {
  if (isStale.value || props.tone === 'info' || props.tone === 'passed') return ''
  const segs = arcSegments.value
  const hasOk = segs.some((s) => s.tone === 'ok')
  if (hasOk) return ''
  if (segs.length) return segs[0].tone
  if (props.tone === 'error') return 'err'
  if (props.tone === 'failed') return 'fail'
  return ''
})

/** 仅供读屏与自动化测试读取的完整文本，不占可见像素 */
const srText = computed(() => {
  const ratio = hasRatio.value ? `${props.passed}/${props.total}` : ''
  return [ratio, props.label].filter(Boolean).join(' ')
})
</script>

<template>
  <span class="verdict" :data-tone="tone">
    <LoadingSpinner
      v-if="tone === 'info'"
      :size="ringSize"
      :stroke-width="ringStroke"
      class="verdict__spin"
    />
    <span
      v-else
      class="verdict__gauge"
      :style="{ '--ring-size': `${ringSize}px` }"
      aria-hidden="true"
    >
      <svg class="verdict__svg" viewBox="0 0 16 16" fill="none">
        <circle
          v-if="tone === 'passed'"
          class="verdict__fill"
          cx="8"
          cy="8"
          :r="RING_RADIUS"
        />
        <circle
          class="verdict__track"
          :class="{ 'is-dashed': isStale }"
          cx="8"
          cy="8"
          :r="RING_RADIUS"
          :stroke-width="ringStroke"
        />
        <circle
          v-for="seg in arcSegments"
          :key="seg.tone"
          class="verdict__arc"
          :data-seg-tone="seg.tone"
          cx="8"
          cy="8"
          :r="RING_RADIUS"
          :stroke-width="ringStroke"
          :stroke-linecap="seg.linecap"
          transform="rotate(-90 8 8)"
          :stroke-dasharray="seg.dasharray"
          :stroke-dashoffset="seg.dashoffset"
        />
        <path
          v-if="tone === 'passed'"
          class="verdict__mark"
          data-seg-tone="ok"
          d="M5.4 8.15 L7.15 9.85 L10.75 6.25"
        />
        <path
          v-else-if="crossTone"
          class="verdict__mark"
          :data-seg-tone="crossTone"
          d="M6.1 6.1 L9.9 9.9 M9.9 6.1 L6.1 9.9"
        />
      </svg>
    </span>

    <span v-if="srText" class="verdict__sr">{{ srText }}</span>
  </span>
</template>

<style scoped>
/* Linear / Geist 纯圆环状态读数：零外框、零色块、零文字，只保留精密多段进度环 */
.verdict {
  --v-tone: var(--text-dim);
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  line-height: 1;
  color: var(--text-dim);
  user-select: none;
}

/* 六种标准 tone：与 TestPanel 的判定词表完全同源 */
.verdict[data-tone='passed'] {
  --v-tone: var(--ok);
}

.verdict[data-tone='failed'] {
  --v-tone: var(--fail);
}

.verdict[data-tone='error'] {
  --v-tone: var(--err);
}

.verdict[data-tone='warn'] {
  --v-tone: var(--warn);
}

.verdict[data-tone='info'] {
  --v-tone: var(--info);
}

.verdict__spin {
  flex: 0 0 auto;
  color: var(--v-tone);
}

/* 微缩进度环（方案二）：与 LoadingSpinner 严格的 16×16 / r=6 / 1.65 线宽同构 */
.verdict__gauge {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--ring-size, 17px);
  height: var(--ring-size, 17px);
}

.verdict__svg {
  display: block;
  width: 100%;
  height: 100%;
}

/* 全过态极淡柔光内芯：深色 14%、浅色压轻到 10% 保持白底通透 */
.verdict__fill {
  fill: color-mix(in srgb, var(--ok) 14%, transparent);
  transition: fill 180ms var(--ease-fade);
}

:root[data-scheme='light'] .verdict__fill {
  fill: color-mix(in srgb, var(--ok) 10%, transparent);
}

:root[data-theme='contrast'] .verdict__fill {
  fill: color-mix(in srgb, var(--ok) 18%, transparent);
}

/* 底轨走中性淡灰，突出前景各语义弧；浅色压轻至 11%，高对比主题抬升至 28% */
.verdict__track {
  stroke: color-mix(in srgb, var(--text) 13%, transparent);
  transition: stroke 180ms var(--ease-fade);
}

:root[data-scheme='light'] .verdict__track {
  stroke: color-mix(in srgb, var(--text) 11%, transparent);
}

:root[data-theme='contrast'] .verdict__track {
  stroke: color-mix(in srgb, var(--text) 28%, transparent);
}

.verdict[data-tone='muted'] .verdict__track,
.verdict:not([data-tone]) .verdict__track {
  stroke: color-mix(in srgb, var(--text-dim) 32%, transparent);
}

:root[data-scheme='light'] .verdict[data-tone='muted'] .verdict__track,
:root[data-scheme='light'] .verdict:not([data-tone]) .verdict__track {
  stroke: color-mix(in srgb, var(--text-dim) 28%, transparent);
}

.verdict__track.is-dashed {
  stroke: color-mix(in srgb, var(--warn) 80%, transparent);
  stroke-dasharray: 2.3 2.4;
  stroke-linecap: round;
}

:root[data-scheme='light'] .verdict__track.is-dashed {
  stroke: color-mix(in srgb, var(--warn) 75%, transparent);
}

/* 分段弧与环心标记共用同一套四色映射（AC 绿 / WA 红 / TLE·MLE 琥珀 / RE·CE·ERR 橙） */
.verdict__arc,
.verdict__mark {
  --seg-color: var(--v-tone);
  stroke: var(--seg-color);
}

.verdict__arc[data-seg-tone='ok'],
.verdict__mark[data-seg-tone='ok'] {
  --seg-color: var(--ok);
}

.verdict__arc[data-seg-tone='fail'],
.verdict__mark[data-seg-tone='fail'] {
  --seg-color: var(--fail);
}

.verdict__arc[data-seg-tone='warn'],
.verdict__mark[data-seg-tone='warn'] {
  --seg-color: var(--warn);
}

.verdict__arc[data-seg-tone='err'],
.verdict__mark[data-seg-tone='err'] {
  --seg-color: var(--err);
}

/* 起点旋转写在 SVG 原生 transform="rotate(-90 8 8)" 上，避免 postcss-pxtorem
   把 CSS transform-origin 转成 rem 导致圆弧圆心偏离 viewBox 中心。 */
.verdict__arc {
  transition:
    stroke-dasharray 260ms var(--ease-motion),
    stroke-dashoffset 260ms var(--ease-motion),
    stroke 180ms var(--ease-fade);
}

.verdict__mark {
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: stroke 180ms var(--ease-fade);
}

/* 视觉隐藏但保留可访问性与测试读数 */
.verdict__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
</style>

