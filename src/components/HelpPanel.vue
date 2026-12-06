<script setup>
import { computed } from 'vue'
import { locale, messages, t } from '../i18n/index.js'
import { openTestsGuide } from '../services/testsGuide.js'
import AppIcon from './AppIcon.vue'

/**
 * HelpPanel —— 「帮助」这一组设置的正文。
 *
 * 原先是顶栏「?」按钮打开的右侧抽屉（按钮 + Teleport + 遮罩 + 滑入动画 + 「完成」按钮），
 * 2026-09 并入设置视图后只留正文：内容是 i18n 里的问答列表 + 完整指南链接。
 * 没有 props / emits —— 开关归设置页签管，所以这里也不再有 Esc 关闭那套键盘逻辑。
 *
 * 【文案体例】正文本身在 messages/help.js，体例说明也搬到了那个文件的文件头。
 */

// 帮助的全部正文来自 i18n（messages/help.js），按当前语言取**整棵树**：
// 这份内容是「数据」而不是界面，逐条 t() 反而更绕。改文案去 messages/help.js，
// 它同时也是 guide.html / docs/使用手册.md 的同步义务方。
const GROUPS = computed(() => messages('help').groups)

/** 完整指南是中 / 英两份静态页，跟着界面语言跳（英文那份见 Task: guide.en.html） */
const guideHref = computed(() => (locale.value === 'en' ? '/guide.en.html' : '/guide.html'))

// 正文里用 **…** 标记加粗、`…` 标记行内代码。不走 v-html：文案里会出现 <vector> 这类头文件名，
// 交给 HTML 解析会被当成标签吃掉。
function segments(text) {
  const parts = []
  const source = String(text)
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`/g
  let lastIndex = 0
  let match
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', text: source.slice(lastIndex, match.index) })
    }
    if (match[1] !== undefined) {
      parts.push({ type: 'bold', text: match[1] })
    } else if (match[2] !== undefined) {
      parts.push({ type: 'code', text: match[2] })
    }
    lastIndex = pattern.lastIndex
  }
  if (lastIndex < source.length) {
    parts.push({ type: 'text', text: source.slice(lastIndex) })
  }
  return parts
}
</script>

<template>
  <div class="help-content">
    <!-- 站点提示：置顶一条，采用与云端验证流一致的 2px 左侧 accent 竖线无框提示条 -->
    <p class="help-notice">
      {{ t('settings.help.notice') }}
      <a
        class="help-notice__link"
        href="https://blog.998244353.best/comments/"
        target="_blank"
        rel="noopener noreferrer"
        >https://blog.998244353.best/comments/</a
      >
    </p>

    <section v-for="group in GROUPS" :key="group.title" class="help-group">
      <h3 class="help-group__title">{{ group.title }}</h3>

      <ul class="help-list">
        <li v-for="item in group.items" :key="item.name" class="help-item">
          <p class="help-item__name">{{ item.name }}</p>
          <p class="help-item__role">
            <template v-for="(part, partIndex) in segments(item.role)" :key="partIndex">
              <strong v-if="part.type === 'bold'" class="help-bold">{{ part.text }}</strong>
              <code v-else-if="part.type === 'code'" class="help-code">{{ part.text }}</code>
              <span v-else>{{ part.text }}</span>
            </template>
          </p>

          <!-- 操作指南：数字列表（1. 2. 3.） -->
          <ol v-if="item.steps?.length" class="help-item__steps">
            <li v-for="(step, index) in item.steps" :key="index">
              <template v-for="(part, partIndex) in segments(step)" :key="partIndex">
                <strong v-if="part.type === 'bold'" class="help-bold">{{ part.text }}</strong>
                <code v-else-if="part.type === 'code'" class="help-code">{{ part.text }}</code>
                <span v-else>{{ part.text }}</span>
              </template>
            </li>
          </ol>

          <div v-if="item.table" class="help-table-wrap">
            <table class="help-table">
              <thead>
                <tr>
                  <th v-for="(cell, index) in item.table.head" :key="index">{{ cell }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, rowIndex) in item.table.rows" :key="rowIndex">
                  <td v-for="(cell, cellIndex) in row" :key="cellIndex">{{ cell }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- 要点 / 口径 / 限制：圆点列表 -->
          <ul v-if="item.notes?.length" class="help-item__points">
            <li v-for="(note, index) in item.notes" :key="index">
              <template v-for="(part, partIndex) in segments(note)" :key="partIndex">
                <strong v-if="part.type === 'bold'" class="help-bold">{{ part.text }}</strong>
                <code v-else-if="part.type === 'code'" class="help-code">{{ part.text }}</code>
                <span v-else>{{ part.text }}</span>
              </template>
            </li>
          </ul>
        </li>
      </ul>
    </section>

    <div class="help-actions">
      <button type="button" class="help-button" @click="openTestsGuide">
        <AppIcon name="reset" :size="13" />
        <span>{{ t('settings.help.replayTestsGuide') }}</span>
      </button>
      <a class="help-button" :href="guideHref">
        <span>{{ t('settings.help.guideLink') }}</span>
        <AppIcon name="external" :size="12" />
      </a>
    </div>
  </div>
</template>

<style scoped>
.help-content {
  display: flex;
  flex-direction: column;
  padding: 0 0 20px;
}

/* 置顶的站点提示：与云端验证块（.cloud-flow）统一为无四边描边、4px 圆角、2px 左侧 accent 竖线 */
.help-notice {
  position: relative;
  margin: 2px 24px 4px;
  padding: 10px 14px 10px 16px;
  border: 0;
  border-radius: 4px;
  background: var(--settings-surface);
  overflow: hidden;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-dim);
}

.help-notice::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--accent);
}

.help-notice__link {
  color: var(--accent-strong);
  text-decoration: none;
  word-break: break-all;
}

:where(html.is-hoverable) .help-notice__link:hover {
  text-decoration: underline;
}

/* 与主设置页分组标题（.setting-subtitle）保持完全一致的字阶与留白节奏 */
.help-group__title {
  margin: 0;
  padding: 26px 24px 8px;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.01em;
  color: var(--text);
}

.help-notice + .help-group .help-group__title {
  padding-top: 20px;
}

.help-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 去卡片化：与主设置页 .setting-row 统一为无框流式行，对齐 24px 左轴 */
.help-item {
  padding: 10px 24px;
  border-radius: 4px;
  transition: background-color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .help-item:hover {
  background: var(--settings-row-hover);
}

/* 条目标题与 .setting-row__label 同一字阶（13.5px / 600） */
.help-item__name {
  margin: 0 0 3px;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--text);
}

/* 简述与 .setting-row__hint 同一字阶（12.5px / 400） */
.help-item__role {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--text-dim);
}

/* 操作步骤与要点列表 */
.help-item__steps,
.help-item__points {
  margin: 6px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-dim);
}

.help-item__steps {
  padding-left: 18px;
  list-style: decimal;
}

.help-item__points {
  padding-left: 16px;
  list-style: disc;
}

.help-item__steps li + li,
.help-item__points li + li {
  margin-top: 2px;
}

.help-bold {
  font-weight: 600;
  color: var(--text);
}

/* 行内代码胶囊：与主设置页 .setting-code 同一规范 */
.help-code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-control);
  font-family: var(--mono-font);
  font-size: 11px;
  color: var(--text);
}

/* 口径表：纯扁平 4px 圆角，窄宽度下整张表横向滚动，不挤压正文 */
.help-table-wrap {
  margin-top: 8px;
  overflow-x: auto;
  border: 1px solid var(--border-hairline);
  border-radius: 4px;
  background: var(--settings-surface);
}

.help-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  color: var(--text-dim);
}

.help-table th,
.help-table td {
  padding: 6px 10px;
  text-align: left;
  border-bottom: 1px solid var(--border-faint);
}

.help-table th {
  background: var(--bg-control);
  color: var(--text);
  font-weight: 600;
  white-space: nowrap;
}

.help-table tbody tr:last-child td {
  border-bottom: 0;
}

/* 第一列是名字，允许折行；后面几列都是短值，禁止折行 */
.help-table th:not(:first-child),
.help-table td:not(:first-child) {
  white-space: nowrap;
}

/* 底部出口：与全站 28px / 4px 扁平按钮统一控件语言，左对齐 24px 主轴 */
.help-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 20px 24px 0;
}

.help-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 0 0 auto;
  box-sizing: border-box;
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--border-soft);
  border-radius: 4px;
  background: var(--settings-btn-bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms var(--ease-fade), border-color 140ms var(--ease-fade),
    color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .help-button:hover {
  background: var(--settings-btn-bg-hover);
  border-color: var(--border);
}

.help-button:focus-visible {
  outline: 1px solid var(--focus);
  outline-offset: 1px;
}

/* 极窄档（与主设置页的 22.5rem 同一断点）：统一收紧左右留白至 12px */
@container settings (max-width: 22.5rem) {
  .help-notice {
    margin-left: 12px;
    margin-right: 12px;
    padding-left: 14px;
    padding-right: 12px;
  }

  .help-group__title,
  .help-item,
  .help-actions {
    padding-left: 12px;
    padding-right: 12px;
  }
}
</style>
