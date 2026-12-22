<script setup>
/**
 * MobileContextBar —— 移动端 Level 2 底部上下文执行栏（Phase 1 薄壳占位，Phase 2B 细化）。
 *
 * 在软键盘收起态替代旧底部四栏导航：左侧显示样例摘要并触发 Level 3 评测面板，
 * 右侧提供运行与提交主操作按钮；软键盘或触屏快捷按键条出现时自动让位隐藏。
 */
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { t } from '../i18n/index.js'
import { setMobileJudgeSheet } from '../services/mobileNav.js'

const props = defineProps({
  /** 当前活跃文件的测试用例列表 */
  cases: { type: Array, default: () => [] },
  /** 是否正在运行评测 */
  running: { type: Boolean, default: false },
  /** 本轮最慢样例耗时（ms） */
  elapsed: { type: Number, default: 0 },
  /** 无法运行时的闸门文案（空串表示可运行） */
  runBlocked: { type: String, default: '' },
  /** 是否展示提交到 Codeforces 入口 */
  showSubmit: { type: Boolean, default: false },
  /** 是否正在提交中 */
  submitting: { type: Boolean, default: false },
})

const emit = defineEmits([
  /** 点击运行 / 停止按钮 */
  'run-all',
  /** 点击提交按钮 */
  'submit',
  /** 点击左侧评测状态摘要展开评测面板 */
  'open-judge',
])

const summaryText = computed(() => {
  const total = props.cases.length
  if (props.running) return t('tests.mobile.running')
  if (!total) return t('tests.mobile.viewCases')
  const passed = props.cases.filter((item) => item?.status === 'passed' && !item?.stale).length
  return t('tests.mobile.caseSummary', { passed, total })
})

function onOpenJudge() {
  setMobileJudgeSheet('half')
  emit('open-judge')
}

function onRunClick() {
  emit('run-all')
}
</script>

<template>
  <nav class="mobile-context-bar" :aria-label="t('tests.mobile.contextBarLabel')">
    <button
      type="button"
      class="mobile-context-bar__judge"
      @click="onOpenJudge"
    >
      <AppIcon name="cases" :size="16" />
      <span class="mobile-context-bar__summary">{{ summaryText }}</span>
    </button>

    <div class="mobile-context-bar__actions">
      <button
        v-if="showSubmit"
        type="button"
        class="mobile-context-bar__btn mobile-context-bar__submit"
        :disabled="submitting || running"
        @click="emit('submit')"
      >
        <AppIcon name="upload" :size="14" />
        <span>{{ submitting ? t('tests.mobile.submitting') : t('tests.mobile.submit') }}</span>
      </button>

      <button
        type="button"
        class="mobile-context-bar__btn mobile-context-bar__run"
        :disabled="Boolean(runBlocked) && !running"
        :title="runBlocked || t('tests.panel.runAll')"
        @click="onRunClick"
      >
        <AppIcon :name="running ? 'stop' : 'play'" :size="14" />
        <span>{{ running ? t('tests.mobile.stop') : t('tests.mobile.run') }}</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.mobile-context-bar {
  order: 2;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: calc(100% + var(--workspace-pad) * 2);
  margin: 0 calc(-1 * var(--workspace-pad));
  min-block-size: calc(52px + env(safe-area-inset-bottom, 0px));
  padding: 6px 12px calc(6px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  background: var(--bg-ground);
  border-top: 1px solid var(--border-hairline);
  z-index: 35;
}

.mobile-context-bar__judge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 38px;
  padding: 0 10px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: var(--bg-panel);
  color: var(--text);
  font-size: var(--font-size-body);
  cursor: pointer;
}

.mobile-context-bar__summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-context-bar__actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.mobile-context-bar__btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 12px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: var(--bg-control);
  color: var(--text);
  font-size: var(--font-size-body);
  cursor: pointer;
}

.mobile-context-bar__run {
  background: var(--run-green);
  color: var(--run-green-text);
}

.mobile-context-bar__btn:disabled {
  opacity: 0.5;
  cursor: default;
}

:where(html.is-hoverable) .mobile-context-bar__judge:hover,
:where(html.is-hoverable) .mobile-context-bar__btn:not(:disabled):hover {
  filter: brightness(1.08);
}
</style>
