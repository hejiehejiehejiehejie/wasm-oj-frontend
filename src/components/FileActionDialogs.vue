<script setup>
/**
 * FileActionDialogs —— FileExplorer 与 NarrowFileWorkbench 共用的二级弹窗集合：
 * 删除确认、桌面端导出落点选择、题目信息表单。
 * 基于 AppDialog（原生 <dialog> Top Layer），天然高于工作台浮层与右键菜单。
 */
import AppDialog from './AppDialog.vue'
import AppIcon from './AppIcon.vue'
import { t } from '../i18n/index.js'
import { CHECKERS } from '../services/checkers.js'
import { DELETE_LIST_MAX } from '../services/fileMenuActions.js'
import { OJ_LIST, labelOf } from '../services/problemMeta.js'

defineOptions({ name: 'FileActionDialogs' })

defineProps({
  /** 由 useFileNodeActions 返回的状态与动作集合 */
  actions: { type: Object, required: true },
})
</script>

<template>
  <!-- 删除确认 -->
  <AppDialog
    v-if="actions.pendingDelete.value.length"
    role="alertdialog"
    size="sm"
    mobile-centered
    describedby="confirm-desc"
    initial-focus=".js-cancel"
    :restore-focus="false"
    :title="
      actions.pendingDelete.value.length > 1
        ? t('explorer.deleteConfirm.titleMany', { n: actions.pendingDelete.value.length })
        : t('explorer.deleteConfirm.title')
    "
    @close="actions.cancelDelete"
  >
    <div id="confirm-desc" class="confirm-desc">
      <ul class="confirm-list">
        <li v-for="node in actions.pendingDelete.value.slice(0, DELETE_LIST_MAX)" :key="node.id">
          {{ node.path }}
        </li>
      </ul>
      <p v-if="actions.pendingDelete.value.length > DELETE_LIST_MAX" class="confirm-more">
        {{ t('explorer.deleteConfirm.more', { n: actions.pendingDelete.value.length - DELETE_LIST_MAX }) }}
      </p>
      <p v-if="actions.hasDirectory.value" class="confirm-warning">
        {{ t('explorer.deleteConfirm.directoryNote') }}
      </p>
    </div>

    <template #footer>
      <button
        type="button"
        class="app-dialog__btn confirm-action confirm-action--cancel js-cancel"
        @click="actions.cancelDelete"
      >
        {{ t('app.cancel') }}
      </button>
      <button
        type="button"
        class="app-dialog__btn confirm-action confirm-action--danger"
        @click="actions.confirmDelete"
      >
        {{ t('explorer.menu.delete') }}
      </button>
    </template>
  </AppDialog>

  <!-- 导出落点（桌面壳专属） -->
  <AppDialog
    v-if="actions.pendingExport.value.length"
    icon="download"
    size="sm"
    stack-actions
    initial-focus=".js-primary"
    :title="t('explorer.transfer.exportTitle')"
    @close="actions.cancelExport"
  >
    <ul class="confirm-list">
      <li v-for="node in actions.pendingExport.value.slice(0, DELETE_LIST_MAX)" :key="node.id">
        {{ node.path }}
      </li>
    </ul>
    <p v-if="actions.pendingExport.value.length > DELETE_LIST_MAX" class="confirm-more">
      {{ t('explorer.deleteConfirm.more', { n: actions.pendingExport.value.length - DELETE_LIST_MAX }) }}
    </p>

    <template #footer>
      <button
        type="button"
        class="app-dialog__btn app-dialog__btn--primary js-primary"
        :title="t('explorer.transfer.exportToDiskHint')"
        @click="actions.runExportToDisk(actions.pendingExport.value)"
      >
        {{ t('explorer.transfer.exportToDisk') }}
      </button>
      <button
        type="button"
        class="app-dialog__btn"
        :title="t('explorer.transfer.exportZipHint')"
        @click="actions.runExportDownload(actions.pendingExport.value)"
      >
        {{ t('explorer.transfer.exportZip') }}
      </button>
      <button type="button" class="app-dialog__btn" @click="actions.cancelExport">
        {{ t('app.cancel') }}
      </button>
    </template>
  </AppDialog>

  <!-- 题目信息 -->
  <AppDialog
    v-if="actions.metaTarget.value"
    icon="file"
    size="md"
    floating
    mobile-centered
    mobile-close
    initial-focus=".js-meta-url"
    :title="t('explorer.meta.title')"
    @close="actions.cancelMeta"
  >
    <template #subtitle>
      <span class="meta-file">{{ actions.metaTarget.value.path }}</span>
    </template>

    <form id="meta-form" class="meta-form" @submit.prevent="actions.confirmMeta">
      <label class="meta-field">
        <span class="meta-label">{{ t('explorer.meta.url') }}</span>
        <input
          v-model="actions.metaForm.value.url"
          class="meta-input js-meta-url"
          type="url"
          placeholder="https://…"
        />
      </label>

      <div class="meta-grid">
        <label class="meta-field">
          <span class="meta-label">OJ</span>
          <span class="meta-select">
            <select v-model="actions.metaForm.value.oj" class="meta-input" @change="actions.onOjChange">
              <option value="">{{ t('explorer.meta.ojUnset') }}</option>
              <option v-for="item in OJ_LIST" :key="item.id" :value="item.id">
                {{ labelOf(item) }}
              </option>
            </select>
            <AppIcon name="chevron" :size="12" class="meta-select__chevron" />
          </span>
        </label>

        <label class="meta-field">
          <span class="meta-label">{{ t('explorer.meta.difficulty') }}</span>
          <span v-if="actions.metaDifficultyOptions.value" class="meta-select">
            <select v-model="actions.metaForm.value.difficulty" class="meta-input">
              <option value="">{{ t('explorer.meta.difficultyUnset') }}</option>
              <option
                v-for="item in actions.metaDifficultyOptions.value"
                :key="item.id"
                :value="item.id"
              >
                {{ labelOf(item) }}
              </option>
            </select>
            <AppIcon name="chevron" :size="12" class="meta-select__chevron" />
          </span>
          <input
            v-else-if="actions.metaSystem.value === 'free'"
            v-model="actions.metaForm.value.difficulty"
            class="meta-input"
            type="text"
            :placeholder="t('explorer.meta.difficultyCustom')"
          />
          <input
            v-else
            class="meta-input"
            type="text"
            disabled
            :placeholder="t('explorer.meta.difficultyPickOj')"
          />
        </label>

        <label class="meta-field">
          <span class="meta-label">{{ t('explorer.meta.date') }}</span>
          <input v-model="actions.metaForm.value.date" class="meta-input" type="date" />
        </label>

        <label class="meta-field">
          <span class="meta-label">{{ t('explorer.meta.timeLimit') }}</span>
          <input
            v-model="actions.metaForm.value.timeLimit"
            class="meta-input"
            type="number"
            min="0.1"
            step="0.5"
            :placeholder="t('explorer.meta.timeLimitPlaceholder')"
            inputmode="decimal"
          />
        </label>
      </div>

      <label class="meta-field">
        <span class="meta-label">{{ t('explorer.meta.checker') }}</span>
        <span class="meta-select">
          <select v-model="actions.metaForm.value.checker" class="meta-input">
            <option value="">{{ t('explorer.meta.checkerDefault') }}</option>
            <option v-for="item in CHECKERS" :key="item.id" :value="item.id">
              {{ t(item.labelKey) }}
            </option>
          </select>
          <AppIcon name="chevron" :size="12" class="meta-select__chevron" />
        </span>
      </label>

      <p v-if="actions.metaError.value" class="meta-error" role="alert">{{ actions.metaError.value }}</p>
    </form>

    <template #footer>
      <button type="button" class="app-dialog__btn" @click="actions.cancelMeta">
        {{ t('app.cancel') }}
      </button>
      <button type="submit" form="meta-form" class="app-dialog__btn app-dialog__btn--primary">
        {{ t('app.save') }}
      </button>
    </template>
  </AppDialog>
</template>

<style scoped>
.confirm-action {
  min-height: max(36px, var(--ctrl-h));
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-size: var(--font-size-body);
  transition: background-color 0.16s ease, color 0.16s ease;
}

.confirm-action--cancel {
  background: var(--bg-field);
  color: var(--text-dim);
}

:where(html.is-hoverable) .confirm-action--cancel:hover:not(:disabled) {
  background: var(--bg-control);
  color: var(--text);
}

.confirm-action--danger {
  background: var(--fail-face);
  color: var(--danger-text);
}

:where(html.is-hoverable) .confirm-action--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger-text) 22%, transparent);
}

.confirm-action:focus-visible {
  outline: none;
  border-color: transparent;
  box-shadow: none;
}

.confirm-action--cancel:focus-visible {
  background: var(--bg-control);
  color: var(--text);
}

.confirm-action--danger:focus-visible {
  background: color-mix(in srgb, var(--danger-text) 26%, transparent);
}

.confirm-desc {
  margin: 0;
  overflow-wrap: anywhere;
}

.confirm-list {
  margin: 0;
  padding: 8px 10px;
  list-style: none;
  max-height: 160px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-field);
  color: var(--text);
  font: 400 11.5px/22px var(--font-mono, ui-monospace, monospace);
}

.confirm-list li + li {
  border-top: 1px solid var(--border-soft);
}

.confirm-more {
  margin: 8px 0 0;
  font-size: 11.5px;
  color: var(--text-faint);
}

.confirm-warning {
  margin: 8px 0 0;
  padding: 6px 9px;
  border-radius: 6px;
  background: var(--warn-face);
  color: var(--warn);
  font-size: 11.5px;
  line-height: 16px;
}

.meta-file {
  font: 400 11.5px/16px var(--font-mono, ui-monospace, monospace);
}

.meta-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}

.meta-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.meta-label {
  font-size: 11.5px;
  line-height: 1.3;
  color: var(--text-dim);
}

.meta-input {
  width: 100%;
  min-width: 0;
  min-height: var(--ctrl-h);
  height: var(--ctrl-h);
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-field);
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  font-weight: 400;
  font-size: var(--font-size-input);
  line-height: 1.4;
  transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

:where(html.is-hoverable) .meta-input:hover:not(:disabled) {
  background: var(--bg-control);
}

.meta-input:focus-visible {
  outline: none;
  border-color: var(--focus);
  box-shadow: 0 0 0 3px var(--focus-ring);
}

.meta-input:disabled {
  opacity: 0.5;
}

.meta-select {
  position: relative;
  display: block;
  min-width: 0;
}

.meta-select select {
  appearance: none;
  padding-right: 28px;
  cursor: pointer;
}

.meta-select__chevron {
  position: absolute;
  right: 9px;
  top: 50%;
  transform: translateY(-50%);
  pointer-events: none;
  color: var(--text-dim);
}

.meta-error {
  margin: 0;
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--fail-face);
  color: var(--danger-text);
  font-size: 11.5px;
  line-height: 16px;
}
</style>

<style scoped>
/* ---- 手机端（layout=mobile）：删除确认 / 题目信息的柔和表单与动作胶囊。桌面端不命中 ---- */
html[data-layout='mobile'] .app-dialog__foot > .app-dialog__btn {
  flex: 1 1 0;
  min-width: 0;
  height: 44px;
  min-height: 44px;
  padding: 0 14px;
  border: none;
  border-radius: 999px;
  box-shadow: none;
  background: color-mix(in srgb, var(--text) 9%, transparent);
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  font-size: 14px;
  font-weight: 600;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

html[data-layout='mobile'] .app-dialog__foot > .app-dialog__btn--primary {
  background: var(--accent-strong, var(--accent));
  color: var(--text-on-accent);
}

html[data-layout='mobile'] .app-dialog__foot > .app-dialog__btn:active {
  transform: scale(0.98);
}

html[data-layout='mobile'] .app-dialog__foot > .app-dialog__btn--primary:active {
  background: var(--accent-hover, var(--accent));
}

html[data-layout='mobile'] .confirm-desc {
  text-align: center;
}

html[data-layout='mobile'] .confirm-list {
  padding: 4px 12px;
  max-height: 168px;
  border: none;
  border-radius: 14px;
  background: color-mix(in srgb, var(--text) 7%, transparent);
  text-align: left;
  scrollbar-width: none;
}

html[data-layout='mobile'] .confirm-list::-webkit-scrollbar {
  display: none;
}

html[data-layout='mobile'] .confirm-list li {
  padding: 5px 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
  word-break: break-all;
}

html[data-layout='mobile'] .confirm-list li + li {
  border-top: none;
}

html[data-layout='mobile'] .confirm-more {
  text-align: center;
}

html[data-layout='mobile'] .confirm-warning {
  border-radius: 10px;
  text-align: left;
}

html[data-layout='mobile'] .confirm-action {
  border: none;
  border-radius: 999px;
}

html[data-layout='mobile'] .app-dialog__foot > .confirm-action--cancel {
  background: color-mix(in srgb, var(--text) 9%, transparent);
  color: var(--text);
}

html[data-layout='mobile'] .app-dialog__foot > .confirm-action--danger {
  background: color-mix(in srgb, var(--fail) 20%, transparent);
  color: var(--fail);
}

html[data-layout='mobile'] .confirm-action--cancel:active,
html[data-layout='mobile'] .confirm-action--cancel:focus-visible {
  background: color-mix(in srgb, var(--text) 15%, transparent);
  color: var(--text);
}

html[data-layout='mobile'] .confirm-action--danger:active,
html[data-layout='mobile'] .confirm-action--danger:focus-visible {
  background: color-mix(in srgb, var(--fail) 30%, transparent);
}

html[data-layout='mobile'] .meta-form {
  gap: 14px;
}

html[data-layout='mobile'] .meta-label {
  font-size: 12px;
  color: var(--text-faint);
}

html[data-layout='mobile'] .meta-input {
  min-height: 44px;
  height: 44px;
  padding: 0 12px;
  border: none;
  border-radius: 10px;
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color-scheme: dark;
}

html[data-layout='mobile'][data-scheme='light'] .meta-input {
  color-scheme: light;
}

html[data-layout='mobile'] .meta-input:focus-visible {
  /* 表单区 overflow 会裁掉外扩的描边：聚焦圈画在输入框内侧 */
  outline: 2px solid var(--focus);
  outline-offset: -2px;
  box-shadow: none;
}

html[data-layout='mobile'] .meta-select select {
  padding-right: 32px;
}

html[data-layout='mobile'] .meta-error {
  border-radius: 10px;
}
</style>
