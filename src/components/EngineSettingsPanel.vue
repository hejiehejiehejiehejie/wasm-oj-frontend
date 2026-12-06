<script setup>
/**
 * EngineSettingsPanel —— 「评测引擎」这一组设置的正文。
 *
 * 内容原先是顶栏「评测引擎设置」那颗齿轮弹出的 .popover（见 TopBar.vue 的旧版），
 * 2026-09 并入设置视图后只保留正文：没有弹层定位、没有遮罩、也没有「关闭」按钮
 * （设置是编辑区里的页签，关它归页签上的 ×；引擎选择与地址改动即时生效）。
 */
import { computed, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import LoadingSpinner from './LoadingSpinner.vue'
import { t } from '../i18n/index.js'
import { engineChoices } from '../services/engines/index.js'

const props = defineProps({
  judge: { type: Object, required: true },
  connection: { type: Object, required: true },
})

const emit = defineEmits(['select-engine', 'update-base', 'test-connection'])

const choices = engineChoices()

// 输入的只是草稿，点「保存」（或回车）才提交给 App
const draftBase = ref(props.judge.base)

// 切换引擎时 App 会把 judge.base 换成新引擎的地址，输入框要跟着走
watch(
  () => props.judge.base,
  (value) => {
    draftBase.value = value
  },
)

// 内置引擎（本地沙箱 / 自检）没有服务地址，按注册表约定 defaultBase 是 'local'
const localEngine = computed(() => props.judge.base === 'local')

// 当前引擎不兑现内存上限时，在说明区明示「不会判 MLE」（判定规范 §8 的承诺矩阵）。
// 不执行代码的引擎（echo）不提示：它本来就不判任何结果。
const memoryLimitGap = computed(() => {
  const current = choices.find((item) => item.id === props.judge.id)
  return Boolean(current?.executesCode && !current.enforcesMemoryLimit)
})

const probeTone = computed(() => {
  if (props.connection.state === 'ok') return 'is-ok'
  if (props.connection.state === 'bad') return 'is-bad'
  return ''
})

function chooseEngine(id) {
  if (id === props.judge.id) return
  emit('select-engine', id)
}

/**
 * 回车保存判题服务地址。中文输入法里「回车」常常是「确认候选词」而不是「提交」，
 * 组字期间敲下去会把半截拼音当成地址存掉 —— 和全局快捷键同一条规矩（见 App.vue 的 onKeydown）。
 *
 * 这里刻意从 keyup 改成 keydown：确认候选词的那一发 keyup 是在 compositionend **之后**才发的，
 * isComposing 已经回到 false，挂在 keyup 上根本守不住。keyCode 229 是部分输入法组字时
 * 不报 isComposing 的补漏。
 */
function submitBaseOnEnter(event) {
  if (event.isComposing || event.keyCode === 229) return
  applyBase()
}

function applyBase() {
  const value = draftBase.value.trim()
  if (!value) return
  emit('update-base', value)
}
</script>

<template>
  <div class="engine-panel">
    <!-- 引擎列表（方案 A）：去外框与行间分割线，改为左置 14px 扁平单选圆点流 -->
    <div class="engine-list">
      <button
        v-for="item in choices"
        :key="item.id"
        class="engine"
        :class="{ 'is-active': item.id === judge.id }"
        :aria-pressed="item.id === judge.id"
        @click="chooseEngine(item.id)"
      >
        <span class="engine__radio" aria-hidden="true"></span>
        <span class="engine__body">
          <span class="engine__head">
            <span class="engine__label">{{ t(item.labelKey) }}</span>
            <span v-if="!item.executesCode" class="engine__badge">{{ t('engine.notExecutes') }}</span>
          </span>
          <span class="engine__hint">{{ t(item.hintKey) }}</span>
        </span>
      </button>
    </div>

    <!-- 承诺矩阵（判定规范 §8）：native / piston 不设内存上限，别让界面的内存设置看起来生效 -->
    <p v-if="memoryLimitGap" class="engine-note">{{ t('engine.noMemoryLimit') }}</p>

    <!-- 本地引擎（浏览器沙箱 / 桌面端原生）没有服务地址可填，整个输入行不出；
         2026-11-10 用户要求连那句「该引擎在本机运行，不需要服务地址。」一起去掉 ——
         左边那张引擎卡片上写着「浏览器内运行」「本机原生」，「不用填地址」本身就是从这来的。
         `v-if` 不再带 `v-else`，所以删掉之后下面直接是自检那一行。 -->
    <div v-if="!localEngine" class="engine-field">
      <span class="engine-field__label">{{ t('engine.baseLabel') }}</span>
      <div class="engine-field__row">
        <input
          v-model="draftBase"
          class="engine-field__input"
          spellcheck="false"
          @keydown.enter="submitBaseOnEnter"
        />
        <button class="engine-button engine-button--solid" @click="applyBase">
          {{ t('app.save') }}
        </button>
      </div>
    </div>

    <div class="engine-probe">
      <!-- 自检＝幽灵按钮（2026-11-10 与设置页「恢复默认 / 复制地址」统一降权）：
           它只是复读一次状态，不该和「保存」那颗实心按钮平起平坐 -->
      <button
        class="engine-probe__button"
        :disabled="connection.state === 'checking'"
        @click="emit('test-connection')"
      >
        <LoadingSpinner v-if="connection.state === 'checking'" :size="12" />
        <AppIcon v-else name="reset" :size="13" />
        <span>{{ t(connection.state === 'checking' ? 'engine.checking' : 'engine.selfTest') }}</span>
      </button>
      <span v-if="connection.message" class="engine-probe__message" :class="probeTone">
        {{ connection.message }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.engine-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 0 18px;
}

.engine-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.engine {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr);
  column-gap: 10px;
  align-items: start;
  width: 100%;
  padding: 9px 24px;
  border-radius: 4px;
  text-align: left;
  transition: background-color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .engine:hover {
  background: var(--settings-row-hover);
}

.engine:focus-visible {
  outline: 1px solid var(--focus);
  outline-offset: -1px;
}

/* 方案 A：无外框单选流，选中态以单选圆点实心 accent 为主锚点，辅以极淡平铺底 */
.engine.is-active {
  background: var(--settings-surface);
}

:where(html.is-hoverable) .engine.is-active:hover {
  background: var(--settings-row-hover);
}

.engine__radio {
  position: relative;
  box-sizing: border-box;
  width: 14px;
  height: 14px;
  margin-top: 3px;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: var(--bg-field);
  transition: border-color 140ms var(--ease-fade), background-color 140ms var(--ease-fade);
}

.engine__radio::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0;
  transform: scale(0.5);
  transition: opacity 140ms var(--ease-fade), transform 140ms var(--ease-fade);
}

:where(html.is-hoverable) .engine:hover .engine__radio {
  border-color: var(--text-faint);
}

.engine.is-active .engine__radio,
:where(html.is-hoverable) .engine.is-active:hover .engine__radio {
  border-color: var(--accent);
}

.engine.is-active .engine__radio::after {
  opacity: 1;
  transform: scale(1);
}

.engine__body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.engine__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--text);
}

.engine__label {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}

.engine__badge {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10.5px;
  color: var(--text-dim);
  background: var(--case-chip-bg);
}

.engine__hint {
  display: block;
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-dim);
}

.engine-field {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 4px 24px 0;
}

.engine-field__label {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}

.engine-field__row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  max-width: 420px;
}

.engine-field__input {
  flex: 1 1 auto;
  min-width: 0;
  box-sizing: border-box;
  height: 28px;
  padding: 0 9px;
  border-radius: 4px;
  background: var(--bg-field);
  border: 1px solid var(--border);
  color: var(--text);
  font-family: var(--mono-font);
  font-size: 12px;
  transition: border-color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .engine-field__input:hover {
  border-color: var(--text-faint);
}

.engine-field__input:focus-visible {
  outline: none;
  border-color: var(--focus);
}

.engine-note {
  margin: 0;
  padding: 0 24px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-dim);
}

.engine-probe {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 0 24px;
}

.engine-probe__message {
  flex: 1 1 auto;
  min-width: 0;
  padding-top: 5px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-dim);
  overflow-wrap: anywhere;
}

.engine-probe__message.is-ok {
  color: var(--ok);
}

.engine-probe__message.is-bad {
  color: var(--fail);
}

.engine-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: 0 0 auto;
  box-sizing: border-box;
  height: 28px;
  padding: 0 11px;
  border-radius: 4px;
  border: 1px solid var(--border-soft);
  background: var(--settings-btn-bg);
  color: var(--text);
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms var(--ease-fade), border-color 140ms var(--ease-fade),
    color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .engine-button:hover:not(:disabled) {
  background: var(--settings-btn-bg-hover);
  border-color: var(--border);
}

.engine-button:focus-visible {
  outline: 1px solid var(--focus);
  outline-offset: 1px;
}

.engine-button:disabled {
  cursor: default;
  color: var(--text-faint);
}

/* 自检：无描边、无底色的幽灵按钮，12px 次级灰 + 左侧 ↺，hover 才浮一层浅底并提亮。
   与设置页「恢复默认 / 复制地址」同一套观感（那边是 .ghost-button，作用域不同没复用）。 */
.engine-probe__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: 0 0 auto;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
  transition: background-color 0.16s ease, color 0.16s ease;
}

:where(html.is-hoverable) .engine-probe__button:hover:not(:disabled) {
  background: var(--bg-control-hover);
  color: var(--text);
}

.engine-probe__button:disabled {
  cursor: default;
  color: var(--text-faint);
}

.engine-button--solid {
  background: var(--accent);
  border-color: transparent;
  color: var(--text-on-accent);
}

:where(html.is-hoverable) .engine-button--solid:hover:not(:disabled) {
  background: var(--accent-hover);
}

/* 极窄面板（约 360px 以下）：统一收紧左右留白至 12px，与主设置页对齐。 */
@container settings (max-width: 22.5rem) {
  .engine,
  .engine-note,
  .engine-field,
  .engine-probe {
    padding-left: 12px;
    padding-right: 12px;
  }

  .engine-field__row {
    flex-wrap: wrap;
  }

  .engine-field__input {
    width: 100%;
  }

  .engine-probe {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
