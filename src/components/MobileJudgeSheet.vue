<script setup>
/**
 * MobileJudgeSheet —— 移动端 Level 3 评测 Bottom Sheet（Phase 1 薄壳占位，Phase 2B 细化）。
 *
 * 包裹 `<TestsPane mode="mobile-fullscreen" />` 并提供基础半屏 / 全屏 / 收起三档切换控制。
 */
import AppIcon from './AppIcon.vue'
import TestsPane from './TestsPane.vue'
import { t } from '../i18n/index.js'
import { setMobileJudgeSheet } from '../services/mobileNav.js'

const props = defineProps({
  /** 面板展开态：'collapsed' | 'half' | 'full' */
  state: { type: String, default: 'half' },
  /** 测试用例列表 */
  cases: { type: Array, default: () => [] },
  /** 是否正在运行评测 */
  running: { type: Boolean, default: false },
  /** 本轮最慢样例耗时（ms） */
  elapsed: { type: Number, default: 0 },
  /** 无法运行时的闸门文案 */
  runBlocked: { type: String, default: '' },
  /** 空态抓样提示对象 */
  notice: { type: Object, default: null },
  /** 是否显示提交按钮 */
  showSubmit: { type: Boolean, default: false },
  /** 是否正在提交 */
  submitting: { type: Boolean, default: false },
})

const emit = defineEmits([
  /** 添加样例 */
  'add',
  /** 删除样例 */
  'remove',
  /** 运行单条样例 */
  'run-one',
  /** 运行全部样例 */
  'run-all',
  /** 提交到 Codeforces */
  'submit',
  /** 切换半屏/全屏/收起状态 */
  'set-state',
  /** 收起评测面板 */
  'close',
])

function updateState(nextState) {
  setMobileJudgeSheet(nextState)
  emit('set-state', nextState)
  if (nextState === 'collapsed') emit('close')
}
</script>

<template>
  <section
    class="mobile-judge-sheet"
    :class="{ 'is-full': state === 'full', 'is-half': state === 'half' }"
    :aria-label="t('tests.mobile.sheetLabel')"
  >
    <div class="mobile-judge-sheet__bar">
      <button
        type="button"
        class="mobile-judge-sheet__handle"
        :aria-label="t('tests.mobile.sheetDragHandle')"
        @click="updateState(state === 'full' ? 'half' : 'full')"
      >
        <span class="mobile-judge-sheet__pill"></span>
      </button>

      <div class="mobile-judge-sheet__controls">
        <button
          type="button"
          class="mobile-judge-sheet__ctrl"
          :aria-label="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFull')"
          :title="state === 'full' ? t('tests.mobile.halfView') : t('tests.mobile.expandFull')"
          @click="updateState(state === 'full' ? 'half' : 'full')"
        >
          <AppIcon :name="state === 'full' ? 'chevrons-down' : 'chevrons-up'" :size="15" />
        </button>

        <button
          type="button"
          class="mobile-judge-sheet__ctrl"
          :aria-label="t('tests.mobile.collapseSheet')"
          :title="t('tests.mobile.collapseSheet')"
          @click="updateState('collapsed')"
        >
          <AppIcon name="close" :size="15" />
        </button>
      </div>
    </div>

    <div class="mobile-judge-sheet__body">
      <TestsPane
        mode="mobile-fullscreen"
        class="mobile-tests-fullscreen"
        :cases="cases"
        :running="running"
        :elapsed="elapsed"
        :run-blocked="runBlocked"
        :notice="notice"
        :show-submit="showSubmit"
        :submitting="submitting"
        @add="emit('add')"
        @remove="emit('remove', $event)"
        @run-one="emit('run-one', $event)"
        @run-all="emit('run-all')"
        @submit="emit('submit')"
        @close="updateState('collapsed')"
      />
    </div>
  </section>
</template>

<style scoped>
.mobile-judge-sheet {
  position: absolute;
  left: var(--workspace-pad);
  right: var(--workspace-pad);
  bottom: var(--workspace-pad);
  height: 48%;
  min-height: 240px;
  display: flex;
  flex-direction: column;
  background: var(--bg-raised);
  border-radius: var(--island-radius);
  box-shadow: var(--island-ambient, none);
  overflow: hidden;
  z-index: 38;
}

.mobile-judge-sheet.is-full {
  top: var(--workspace-pad);
  height: auto;
}

.mobile-judge-sheet__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 36px;
  padding: 0 8px;
  background: var(--bg-panel-head);
  border-bottom: 1px solid var(--border-hairline);
  flex: 0 0 auto;
}

.mobile-judge-sheet__handle {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  height: 28px;
  border: none;
  background: transparent;
  cursor: pointer;
}

.mobile-judge-sheet__pill {
  width: 36px;
  height: 4px;
  border-radius: 4px;
  background: var(--border);
}

.mobile-judge-sheet__controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.mobile-judge-sheet__ctrl {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: var(--menu-item-radius);
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
}

:where(html.is-hoverable) .mobile-judge-sheet__ctrl:hover {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-judge-sheet__body {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
</style>
