<script setup>
/**
 * 样例列表里的一张卡：头栏 + 可折叠的正文外壳。正文本身在 TestCaseBody（2026-11-19 抽出），
 * 与后续的分项标签视图共用同一份实现；这里只管「卡片」这层外壳该管的事：
 * 折叠、头栏那排信息与两颗图标、以及卡片之间的留白。
 */
import { computed, nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import AppTooltip from './AppTooltip.vue'
import TestCaseBody from './TestCaseBody.vue'
import { caseBadgeLabel, caseStampTone, caseTimingText } from '../services/caseSummary.js'
import { t } from '../i18n/index.js'

const props = defineProps({
  testCase: { type: Object, required: true },
  index: { type: Number, required: true },
  /** 正在运行：整张卡片锁定（运行、删除都按下不响） */
  locked: Boolean,
  /**
   * 不可运行的原因（活跃文件不是代码文件时由 App 给出）。空串＝可运行。
   * 与 locked 分开：locked 是「等一下就好」，这个是「这个文件跑不了」——
   * 两者都要置灰 ▶，但只有后者需要把原因说出来。
   */
  runBlocked: { type: String, default: '' },
})

const emit = defineEmits(['remove', 'run'])

// 徽标文案与耗时文案都在 services/caseSummary.js（2026-11-19 抽出）：
// 分项标签视图要显示同一件事，两套口径不能各写一份 —— 判定码的兜底规则与耗时那三档
// 分界（10ms / 1s）只要差一处，同一次运行在两种布局里就会给出两种说法。
const badgeLabel = computed(() => caseBadgeLabel(props.testCase))
const badgeTone = computed(() => caseStampTone(props.testCase))

// 折叠状态与用例记录放在一起，卡片被复用（v-for key 为 id）时不会丢。
const isCollapsed = computed(() => props.testCase.collapsed === true)

const bodyEl = ref(null)

function toggleCollapse() {
  props.testCase.collapsed = !isCollapsed.value
}

// 展开时补一次高度重算：折叠态那一行被压到 0fr，正文元素自己的内联高度没人动过，
// 但正文里那个 ResizeObserver 盯的是宽度，接不住这次变化（判据与旧版同一手，
// 只是重算的实现搬进了 TestCaseBody，由它 expose 出来）。
watch(isCollapsed, (collapsed) => {
  if (!collapsed) nextTick(() => bodyEl.value?.syncHeight())
})

// 运行按钮用 aria-disabled 而不是原生 disabled（2026-10-24 晚）：原生禁用会吞掉
// 按钮的鼠标事件，runBlocked 那句原因就永远弹不出来。禁用语义仍保留给读屏，
// 点击在这里拦掉。
function requestRun() {
  if (props.locked || props.runBlocked) return
  emit('run', props.testCase)
}

/**
 * 耗时文案：三档分界与格式化在 services/caseSummary.js（与分项视图同一份）。
 */
const timing = computed(() => caseTimingText(props.testCase))
</script>

<template>
  <li
    class="card"
    :data-status="testCase.status"
    :class="{ 'is-stale': testCase.stale, 'is-collapsed': isCollapsed }"
  >
    <header class="card__head">
      <button
        class="icon-btn icon-btn--toggle"
        :class="{ 'is-collapsed': isCollapsed }"
        :title="t(isCollapsed ? 'tests.card.expand' : 'tests.card.collapse')"
        :aria-expanded="!isCollapsed"
        :aria-label="t(isCollapsed ? 'tests.card.expand' : 'tests.card.collapse')"
        @click="toggleCollapse"
      >
        <AppIcon name="chevron" :size="16" :stroke-width="2" />
      </button>
      <!-- 标题：点击标题同样可以折叠，外观保持纯文字 -->
      <button
        type="button"
        class="card__title"
        :title="t(isCollapsed ? 'tests.card.expand' : 'tests.card.collapse')"
        @click="toggleCollapse"
      >{{ t('tests.card.title', { n: index + 1 }) }}</button>
      <span class="badge" :data-status="testCase.status" :data-tone="badgeTone || null">{{ badgeLabel }}</span>
      <!-- 右侧两颗图标共用一套语言（2026-10-24 晚第三次改，用户要求）：都是 32×32 热区、
           默认无底色，删除在左、运行在右。「结果待重测」仍贴在徽标右侧，运行耗时紧挨着两颗图标。
           ▶ 用 aria-disabled 而不是原生 disabled：原生禁用会吞掉按钮的鼠标事件，
           runBlocked 那句原因就永远弹不出来。 -->
      <span
        v-if="testCase.stale"
        class="stale"
        :title="t('tests.card.staleTitle')"
      >
        <!-- 窄容器下换短称（见 @container 22.5rem 那条）：全称五个字会把标题挤成「样…」，
             短称把宽度还给标题；完整解释留在 title 里，最窄一档整条隐藏。 -->
        <span class="stale__full">{{ t('tests.card.staleLabel') }}</span>
        <span class="stale__short">{{ t('tests.card.staleLabelShort') }}</span>
      </span>
      <span class="grow"></span>
      <span v-if="timing" class="metric" :title="t('tests.card.timingTitle')">{{ timing }}</span>
      <AppTooltip class="trash-wrap" :text="t('tests.card.remove')">
        <button
          class="icon-btn icon-btn--danger"
          :aria-label="t('tests.card.remove')"
          :disabled="locked"
          @click="emit('remove', testCase)"
        >
          <AppIcon name="trash" :size="14" />
        </button>
      </AppTooltip>
      <AppTooltip v-if="!runBlocked" class="run-wrap" :text="t('tests.card.runOne')">
        <button
          class="icon-btn icon-btn--run"
          :aria-label="t('tests.card.runOne')"
          :aria-disabled="locked"
          @click="requestRun"
        >
          <AppIcon name="play" :size="14" />
        </button>
      </AppTooltip>
    </header>

    <!-- 外壳只为展开 / 折叠那一下动画而存在（2026-10-06）：原来这里是 v-show，
         盒子的显示与隐藏是瞬间的。改成「grid 行高 1fr ↔ 0fr」的过渡，见 .card__fold。 -->
    <div class="card__fold" :class="{ 'is-collapsed': isCollapsed }">
      <!-- 正文（2026-11-19 抽出）：input / Expected / Actual 三块 + 差异染色 + 高度自适应。
           卡片只透传用例与锁定态，自己不再碰里面任何一个字段。 -->
      <TestCaseBody ref="bodyEl" :test-case="testCase" :locked="locked" />
    </div>
  </li>
</template>

<style scoped>
.card {
  /* 关键：允许收缩的话用例一多就会被 flex 压扁，
     列表 scrollHeight 永远等于 clientHeight，滚不动。 */
  flex: 0 0 auto;
  /* 外壳保持无框，让内部迷你编辑器卡片（--bg-field）直接落在 --bg-panel 岛面上，
     避免双层嵌套边框。折叠时收掉底部留白，多张折叠卡排列紧凑易扫。 */
  padding-bottom: 6px;
  transition: opacity 180ms var(--ease-fade), padding-bottom 200ms var(--ease-motion);
}

.card.is-collapsed {
  padding-bottom: 0;
}

.card.is-stale {
  opacity: 0.86;
}

.card__head {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  /* 左右归零：横向呼吸统一由 .cases 的 --pane-px 承担，头栏与下方迷你编辑器左右对齐 */
  padding: 2px 0;
}

/* 错例的极细左侧定位标：WA / RE 时落在 .cases 左侧留白槽内（left: -6px），
   与折叠箭头零重叠；AC 与运行中不出现。 */
.card[data-status='failed'] .card__head::before,
.card[data-status='error'] .card__head::before {
  content: '';
  position: absolute;
  left: -6px;
  top: 50%;
  width: 2px;
  height: 14px;
  transform: translateY(-50%);
  border-radius: 4px;
  pointer-events: none;
  opacity: 0.85;
}

.card[data-status='failed'] .card__head::before {
  background: var(--fail);
}

.card[data-status='error'] .card__head::before {
  background: var(--err);
}

.card__title {
  appearance: none;
  background: none;
  border: 0;
  padding: 0;
  font: inherit;
  text-align: left;
  cursor: pointer;
  height: 22px;
  line-height: 22px;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
  color: var(--text);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.grow {
  flex: 1 1 auto;
}

/* 判定微胶囊：与分项标签（TestCaseBodyPane .field__verdict）同源。
   待运行态（idle）保持静默纯文字；有结论 / 运行中时使用 4px 柔底语义微胶囊，
   色值全部走 color-mix(语义变量)，深浅及高对比主题均可自适应。 */
.badge {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  white-space: nowrap;
  padding: 0;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.35;
  letter-spacing: 0.01em;
  color: var(--text-faint);
  transition: color 180ms var(--ease-fade), background-color 180ms var(--ease-fade);
}

.badge[data-status='passed'],
.badge[data-status='failed'],
.badge[data-status='error'],
.badge[data-status='running'],
.badge[data-tone] {
  padding: 1px 5px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--verdict-tone, var(--text-dim));
  background: color-mix(in srgb, var(--verdict-tone, var(--text-dim)) 15%, transparent);
}

.badge[data-status='passed'],
.badge[data-tone='ok'] {
  --verdict-tone: var(--ok);
}

.badge[data-status='failed'],
.badge[data-tone='err'] {
  --verdict-tone: var(--fail);
}

.badge[data-status='error'],
.badge[data-tone='re'] {
  --verdict-tone: var(--err);
}

.badge[data-tone='warn'] {
  --verdict-tone: var(--warn);
}

.badge[data-status='running'],
.badge[data-tone='info'] {
  --verdict-tone: var(--info);
}

.badge[data-tone='stale'] {
  --verdict-tone: var(--text-dim);
}

.stale {
  font-size: 11px;
  color: var(--warn);
  white-space: nowrap;
  /* 头栏里除标题外唯一能缩的一格（耗时与两颗图标按钮都是 flex: 0 0 auto）。给它省略号，
     窄到放不下时它自己截断，而不是让文字溢出、压住右边的耗时和运行图标。 */
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 短称默认不渲染；窄容器那一档用它替掉全称（见 @container 22.5rem）。 */
.stale__short {
  display: none;
}

.metric {
  flex: 0 0 auto;
  font-family: var(--mono-font);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
  white-space: nowrap;
}

/* 头栏右侧两颗图标（删除 / 运行）共用一套 32×32 的幽灵按钮语汇，规则见下方
   .icon-btn--danger 与 .icon-btn--run；中间的空余由 .grow 撑开。
   （2026-11-19：TestCaseBody 里那两颗 22×22 的动作钮自带一份同款底座 ——
     组件拆分后这条规则不再跨组件生效，别以为删了这里也没事。） */

.icon-btn {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  /* 必须清掉 <button> 默认的 1px 6px 内边距（2026-10-26，用户报「logo 没有在热区中居中」）：
     它把 22×22 的内容区压成 10×20，而里面的 svg 是 12–14px、比 10px 宽 —— grid 的 auto
     轨道溢出内容区，默认 justify-content: normal 让轨道从内容区**左缘**起排，墨迹因而相对
     按钮盒中心右偏（实测 arrow-up 偏 2px、copy 偏 1px）。归零后内容区回到 22×22，轨道居中，
     墨迹与盒中心重合（实测 dx / dy 全 0）。垂直方向原本就没问题：内容区高 20 装得下 14px。
     删除 / 运行 / 折叠那三颗原先各自补过 padding: 0，是同一个坑逐个打的补丁；底座收干净后
     它们那几条保持原样（不删，那里的注释各记着自己的判据）。 */
  padding: 0;
  border-radius: 4px;
  color: var(--text-dim);
  transition: background-color 150ms var(--ease-fade), color 150ms var(--ease-fade), transform 100ms var(--ease-motion);
}

:where(html.is-hoverable) .icon-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text);
}

.icon-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

/* 删除按钮：28×28 与底栏运行胶囊同高同圆角；静息压淡，悬停卡片轻醒、悬停自身再染红，
   避免用户在输入/期望框里编辑时头栏一直挂一颗红垃圾桶抢注意力。 */
.icon-btn.icon-btn--danger {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  padding: 0;
  color: var(--text-dim);
  opacity: 0.22;
  transition:
    background-color 150ms var(--ease-fade),
    color 150ms var(--ease-fade),
    opacity 150ms var(--ease-fade),
    transform 100ms var(--ease-motion);
}

.trash-wrap,
.run-wrap {
  flex: 0 0 auto;
}

:where(html.is-hoverable) .card:hover .icon-btn--danger:not(:disabled),
.card__head:has(:focus-visible) .icon-btn--danger:not(:disabled) {
  opacity: 0.72;
}

:where(html.is-hoverable) .card .icon-btn--danger:hover:not(:disabled),
.icon-btn--danger:focus-visible:not(:disabled) {
  opacity: 1;
  color: var(--fail);
  background: color-mix(in srgb, var(--fail) 12%, transparent);
}

:where(html:not(.is-hoverable)) .icon-btn--danger:not(:disabled) {
  opacity: 0.85;
  color: var(--text-dim);
}

/* 单条运行按钮：28×28、6px 圆角，悬停浮出 --icon-hover-bg */
.icon-btn.icon-btn--run {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  padding: 0;
  color: var(--text-dim);
}

:where(html.is-hoverable) .icon-btn--run:hover:not([aria-disabled='true']) {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.icon-btn--run[aria-disabled='true'] {
  opacity: 0.35;
  cursor: default;
}

/* 禁用时仍允许悬停弹提示（runBlocked 的原因就靠它说），但不给悬停底色 ——
   亮起来的反馈会让人以为按下去有用。 */
:where(html.is-hoverable) .icon-btn--run[aria-disabled='true']:hover {
  background: transparent;
  color: var(--text-dim);
}

/* 焦点环画在按钮内部：它贴着卡片右缘，外扩的环会被头栏的内边距裁掉。 */
.icon-btn--run:focus-visible {
  outline: none;
  background: var(--icon-hover-bg);
  box-shadow: inset 0 0 0 1px var(--focus);
  color: var(--text);
}

/* 按下的触觉反馈：两颗粒径相同的图标按钮同速轻缩，禁用态不参与。 */
.icon-btn--run:not([aria-disabled='true']):active,
.icon-btn--danger:not(:disabled):active {
  transform: scale(0.94);
}

.icon-btn--toggle {
  /* 折叠箭头向左微收 4px，让 16px 字形的墨迹左沿贴齐下方迷你编辑器卡片左缘；
     右收 2px 与标题热区紧邻。 */
  width: 20px;
  height: 20px;
  margin: 0 -2px 0 -4px;
  padding: 0;
  transition: color 150ms var(--ease-fade);
}

/* 折叠箭头不要悬停底色（2026-10-06）：它只有 8.5px 宽的一点墨迹，鼠标停上去时
   那颗 22×22 的灰方块（--bg-hover）比字形本身还抢眼，点完鼠标还停在那里，看着
   像「选中了还亮着」。反馈留给文字由灰变亮（--text-faint → --text）。
   必须写在这里：与 .icon-btn:hover:not(:disabled) 同权重，靠后面这条覆盖掉。 */
:where(html.is-hoverable) .icon-btn--toggle:hover:not(:disabled) {
  background: transparent;
}

/* 悬停标题时箭头同样高亮（2026-10-25）：标题已是第二颗折叠开关（见 .card__title），
   指针落在两块热区的任意一处，箭头都要给出同一份反馈 —— 颜色 --text-dim → --text，
   与直接悬停按钮完全一致；底色两处都保持透明。:has() 在这文件里已有先例
   （.card__head:has(:focus-visible)）。箭头自己的 color transition（.icon-btn 上那条）
   照常生效，所以高亮是渐变不是瞬跳。 */
:where(html.is-hoverable) .card__head:has(.card__title:hover) .icon-btn--toggle {
  color: var(--text);
}

/* 折叠箭头的旋转挂在 svg 上，**不挂在按钮上**（2026-10-06）：
   起因是这颗按钮当时并不水平居中 —— `.icon-btn` 没重置 <button> 默认的 1px 6px 内边距，
   22px 的盒子里内容区只剩 10px，17px 的 svg 溢出后靠在内容区左侧（左内缩 6px，
   居中该是 2.5px），墨迹中心因此落在按钮盒中心右边 3.5px。旋转若由按钮承担，默认
   transform-origin 取按钮盒中心，视觉上就成了「绕字形左边缘转」，折叠一瞬间箭头
   先往右跳 3.5px 再转。
   后来那颗按钮补上了 padding: 0（见上），svg 已归位到盒子正中，转按钮与转 svg
   在数学上就等价了；但**这条仍要挂在 svg 上**：① svg 的 viewBox 中心正是字形中心
   （chevron 占 x6..18、y9..15，中心 12,12），旋转轴天然落在墨迹中心，与按钮盒的
   内边距设置彻底解耦；② 哪天想再调这颗按钮的 padding / margin 把箭头往左挪，
   也不会再把旋转轴带偏。实测展开态、动画半程、折叠态三处墨迹中心完全重合。
   transition 也随之挂在 svg 上，否则这里会变成瞬变、动画消失。 */
.icon-btn--toggle svg {
  transition: transform 180ms var(--ease-motion);
}

.icon-btn--toggle.is-collapsed svg {
  transform: rotate(-90deg);
}

/* 展开 / 折叠动画（2026-10-06）：grid 行高 1fr ↔ 0fr。
   这是纯 CSS 里唯一能「过渡到内容高度」的写法 —— max-height 得先猜一个上限，猜大了
   折叠后半程在空转、猜小了直接把正文截断，而这里的正文高度是活的（两个输入框按内容
   自适应、实际输出最多能到 320px）。行高走 fr 就没有上限问题，中途掉头也接得住。
   子项必须 min-height: 0 + overflow: hidden：否则 0fr 那一行仍被内容的最小高度撑着，
   收不下去。 */
.card__fold {
  display: grid;
  grid-template-rows: 1fr;
  transition: grid-template-rows 200ms var(--ease-motion);
}

.card__fold.is-collapsed {
  grid-template-rows: 0fr;
}

/* 折叠后把正文移出 Tab 序：原来靠 v-show 的 display: none 顺手做到这件事，现在为了
   动画不能再用 display（display 不可过渡），改成 visibility。延迟 0.2s 与行高动画同步
   —— 折叠过程中文字还看得见，收完才隐藏；展开时没有延迟，立刻可见。
   （「减少动态效果」下 transition-duration 被全局压成 0.01ms，但 delay 不跟着改，
   于是收完那一下内容还会多留 0.2s —— 看不见，因为那时行高已经是 0、被 overflow 裁掉了。）

   上下内边距要跟着收到 0：**padding 是不可压缩的**，min-height: 0 只能把内容盒收到 0，
   0 + 10 那 10px 仍然撑着行 —— 不补这一脚，折叠后卡在头栏下面留一条 10px 的空档。
   左右不动：收横向内边距会让正文宽度变化、里面的输入框重排（ResizeObserver 还会跟着
   重算高度），白添抖动。

   ⚠️ 2026-11-19 正文抽成 TestCaseBody 之后，`.card__body` 是**子组件的根节点** ——
   父组件的 scoped 规则对子组件根节点照样生效（根节点同时带两边的 data-v），所以这两条
   不用 `:deep()`、也不能删。真正失效的是「跨层往里够」的写法，别照着这条去改。 */
.card__fold > .card__body {
  min-height: 0;
  overflow: hidden;
  visibility: visible;
  transition: visibility 0s linear, padding 200ms var(--ease-motion);
}

.card__fold.is-collapsed > .card__body {
  padding-top: 0;
  padding-bottom: 0;
  visibility: hidden;
  transition: visibility 0s linear 200ms, padding 200ms var(--ease-motion);
}

/* ---------- 窄容器下的降级（头栏这一半）----------
   容器是 TestPanel 里 .cases 的 inline-size（约等于面板宽度 − 16px 内边距 − 滚动条）。
   面板下限放宽到 240px 后（见 App.vue 的 --tests-min-cap），头部一行放不下全部内容：
   折叠箭头、徽标、运行 / 删除按钮都是 flex: 0 0 auto，标题与「结果待重测」可以压缩。
   所以按重要性逐级让步，而不是让它们挤在一起。

   注意优先级：**每例的运行耗时（.metric）与徽标在任何宽度下都不隐藏** ——
   前者是这一行里唯一「看完会想改代码」的信息；后者是 AC / WA 唯一的判定结论。
   唯一还能让位的是「结果待重测」
   （它还有面板头部的 ?/N AC 徽标与卡片降透明度在提示）。
   正文那一侧的让步（.card__body / .io / .ta / .out / .ionote）在 TestCaseBody 里。 */
@container (max-width: 22.5rem) {
  .card__head {
    gap: 5px;
    padding: 2px 0;
  }

  .stale__full {
    display: none;
  }

  .stale__short {
    display: inline;
  }

  .stale {
    flex-shrink: 4;
  }
}

@container (max-width: 17rem) {
  .stale {
    display: none;
  }
}

@container (max-width: 15.625rem) {
  .card__head {
    gap: 4px;
    padding: 2px 0;
  }
}
</style>
