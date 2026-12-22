<script setup>
/**
 * MobileMoreView —— 移动端「更多与偏好」模态内容视图（对齐 Antigravity Settings 卡片语言）。
 *
 * 1. 顶部视觉锚点卡 1（云端同步）：圆形微底色包裹云图标 + 主/副标题绑定状态 + 箭头；
 * 2. 顶部主动作卡 2（全部设置 + 安装入口）：上方精简条件安装入口（或设置摘要行）+ 醒目通栏主色胶囊「全部设置」按钮；
 * 3. 组件与工具（Codeforces / 倒计时）、外观（主题色板 / 缩放 / 字号 / 语言）、
 *    快捷偏好（用例视图 / 大号开关）、支持（帮助 / 反馈）大圆角分组卡片。
 */
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'

defineProps({
  /** 隐藏组件内部页头（外层宿主已提供导航栏时使用，避免双标题套娃） */
  hideHeader: { type: Boolean, default: false },
  /** 扁平画布模式：去除外层圆角岛框与冗余边距，直接铺在画布底色上渲染单层分组卡片 */
  flat: { type: Boolean, default: false },
})
import { LOCALES, locale, setLocale, t } from '../i18n/index.js'
import { COMPONENT_GROUPS } from '../services/activityBarPins.js'
import { cloudAccount } from '../services/cloudSession.js'
import { countdown } from '../services/countdown.js'
import { editorSettings, setEditorSetting } from '../services/editorSettings.js'
import { openSettingsTab } from '../services/editorViews.js'
import { openFeedback } from '../services/feedback.js'
import { SETTINGS_MENU_ROWS } from '../services/settingsMenu.js'
import { CASE_VIEWS, caseView, setCaseView } from '../services/shellSettings.js'

const rowById = computed(() => {
  const map = new Map()
  for (const row of SETTINGS_MENU_ROWS) {
    if (!row.id) continue
    if (row.when && !row.when()) continue
    map.set(row.id, row)
  }
  return map
})

const themeRow = computed(() => rowById.value.get('theme') ?? null)
const scaleRow = computed(() => rowById.value.get('uiScale') ?? null)
const fontRow = computed(() => rowById.value.get('fontSize') ?? null)
const templatesRow = computed(() => rowById.value.get('templatesEnabled') ?? null)
const statusBarRow = computed(() => rowById.value.get('statusBar') ?? null)
const installRows = computed(() =>
  ['installApp', 'installGuide'].map((id) => rowById.value.get(id)).filter(Boolean),
)

const compItems = computed(() =>
  COMPONENT_GROUPS.flatMap((group) => group.items)
    .filter((item) => item.available())
    .map((item) => ({
      ...item,
      label: t(item.labelKey),
      status:
        item.id === 'countdown' && countdown.open
          ? t(`countdown.status.${countdown.phase}`)
          : '',
    })),
)

const cloudStatusText = computed(() => cloudAccount.value.handle || t('app.morePage.unbound'))

function optionLabel(option) {
  if (!option) return ''
  return option.labelKey ? t(option.labelKey) : option.label
}

const currentThemeLabel = computed(() => {
  const row = themeRow.value
  if (!row) return ''
  const current = row.options().find((option) => option.id === row.current()) ?? row.options()[0]
  return optionLabel(current)
})

function themeDisc(option) {
  const bg = option.swatch?.[0]
  if (!bg) return 'transparent'
  if (option.id === 'contrast') {
    const ink = option.swatch?.[3] ?? bg
    return `linear-gradient(135deg, ${bg} 50%, ${ink} 50%)`
  }
  return bg
}

function canStep(row, delta) {
  return row?.canStep ? row.canStep(delta) : true
}
</script>

<template>
  <section class="mobile-more" :class="{ 'is-flat': flat }" :aria-label="t('app.sidebar.more')">
    <header v-if="!hideHeader" class="mobile-more__header">
      <h2 class="mobile-more__title">{{ t('app.sidebar.more') }}</h2>
      <button
        type="button"
        class="mobile-more__all-btn"
        @click="openSettingsTab()"
      >
        <AppIcon name="gear" :size="14" />
        <span>{{ t('settings.menu.sheetAll') }}</span>
        <AppIcon name="chevron-right" :size="14" class="mobile-more__chevron" />
      </button>
    </header>

    <div class="mobile-more__body">
      <!-- 0. 顶部视觉锚点 1：云端同步独立卡（仿 Antigravity 账号/同步卡） -->
      <div class="mobile-more__card mobile-more__cloud-card">
        <button
          type="button"
          class="mobile-more__cloud-btn"
          @click="openSettingsTab('cloud')"
        >
          <span
            class="mobile-more__cloud-badge"
            :class="{ 'is-bound': Boolean(cloudAccount.handle) }"
            aria-hidden="true"
          >
            <AppIcon name="cloud" :size="20" :stroke-width="2.25" />
          </span>
          <span class="mobile-more__cloud-copy">
            <span class="mobile-more__cloud-title">{{ t('settings.section.cloud') }}</span>
            <span class="mobile-more__cloud-sub" :class="{ 'is-bound': Boolean(cloudAccount.handle) }">
              {{ cloudStatusText }}
            </span>
          </span>
          <AppIcon name="chevron-right" :size="16" :stroke-width="2.2" class="mobile-more__chevron" />
        </button>
      </div>

      <!-- 0b. 顶部主动作卡：安装入口 / 设置摘要 + 通栏主色「全部设置」胶囊按钮 -->
      <div class="mobile-more__card mobile-more__cta-card">
        <template v-if="installRows.length > 0">
          <button
            v-for="(row, index) in installRows"
            :key="row.id"
            type="button"
            class="mobile-more__row mobile-more__row--link"
            :class="{ 'mobile-more__row--divided': index > 0 }"
            @click="row.run()"
          >
            <span class="mobile-more__row-main">
              <span class="mobile-more__row-icon" aria-hidden="true">
                <AppIcon name="install" :size="19" :stroke-width="2.15" />
              </span>
              <span class="mobile-more__row-label">{{ t(row.labelKey) }}</span>
            </span>
            <span class="mobile-more__row-tail">
              <AppIcon name="chevron-right" :size="16" :stroke-width="2.2" class="mobile-more__chevron" />
            </span>
          </button>
        </template>
        <div v-else class="mobile-more__cta-summary">
          <span class="mobile-more__row-icon" aria-hidden="true">
            <AppIcon name="gear" :size="19" :stroke-width="2.15" />
          </span>
          <span class="mobile-more__cta-summary-text">{{ t('app.mobile.allSettingsSummary') }}</span>
        </div>

        <div class="mobile-more__cta-wrap">
          <button
            type="button"
            class="mobile-more__all-btn"
            @click="openSettingsTab()"
          >
            <AppIcon name="gear" :size="17" :stroke-width="2.2" />
            <span>{{ t('app.mobile.allSettings') }}</span>
          </button>
        </div>
      </div>

      <!-- 1. 组件与工具 -->
      <section v-if="compItems.length > 0" class="mobile-more__section" aria-labelledby="mm-sec-tools">
        <h3 id="mm-sec-tools" class="mobile-more__sec-title">{{ t('app.morePage.tools') }}</h3>
        <div class="mobile-more__card">
          <button
            v-for="(item, index) in compItems"
            :key="item.id"
            type="button"
            class="mobile-more__row mobile-more__row--link"
            :class="{ 'mobile-more__row--divided': index > 0 }"
            @click="item.run()"
          >
            <span class="mobile-more__row-main">
              <span class="mobile-more__row-icon" aria-hidden="true">
                <AppIcon :name="item.icon" :size="19" :stroke-width="2.15" />
              </span>
              <span class="mobile-more__row-label">{{ item.label }}</span>
            </span>
            <span class="mobile-more__row-tail">
              <span v-if="item.status" class="mobile-more__meta">{{ item.status }}</span>
              <AppIcon name="chevron-right" :size="16" :stroke-width="2.2" class="mobile-more__chevron" />
            </span>
          </button>
        </div>
      </section>

      <!-- 2. 外观 -->
      <section class="mobile-more__section" aria-labelledby="mm-sec-appearance">
        <h3 id="mm-sec-appearance" class="mobile-more__sec-title">{{ t('settings.section.appearance') }}</h3>
        <div class="mobile-more__card">
          <div v-if="themeRow" class="mobile-more__theme-block">
            <div class="mobile-more__theme-head" data-row="theme">
              <span id="mobile-more-theme-label" class="mobile-more__row-label">{{ t(themeRow.labelKey) }}</span>
              <span class="mobile-more__meta">{{ currentThemeLabel }}</span>
            </div>
            <div
              class="mobile-more__swatches"
              role="radiogroup"
              aria-labelledby="mobile-more-theme-label"
            >
              <button
                v-for="option in themeRow.options()"
                :key="option.id"
                type="button"
                class="mobile-more__chip"
                :class="{ 'is-on': themeRow.current && option.id === themeRow.current() }"
                role="radio"
                :aria-checked="themeRow.current ? option.id === themeRow.current() : undefined"
                :aria-label="optionLabel(option)"
                :data-theme-id="option.id"
                @click="themeRow.select(option.id)"
              >
                <span
                  class="mobile-more__disc"
                  :style="{ background: themeDisc(option) }"
                  aria-hidden="true"
                ></span>
              </button>
            </div>
          </div>

          <div
            v-for="row in [scaleRow, fontRow].filter(Boolean)"
            :key="row.id"
            class="mobile-more__row"
            :data-row="row.id"
          >
            <span class="mobile-more__row-label">{{ t(row.labelKey) }}</span>
            <div class="mobile-more__stepper">
              <button
                type="button"
                class="mobile-more__step"
                :aria-label="`${t(row.labelKey)}: ${t('settings.menu.decrease')}`"
                :disabled="!canStep(row, -1)"
                @click="row.step(-1)"
              >
                <AppIcon name="hr" :size="12" :stroke-width="1.7" />
              </button>
              <span class="mobile-more__value">{{ row.value() }}</span>
              <button
                type="button"
                class="mobile-more__step"
                :aria-label="`${t(row.labelKey)}: ${t('settings.menu.increase')}`"
                :disabled="!canStep(row, 1)"
                @click="row.step(1)"
              >
                <AppIcon name="plus" :size="12" :stroke-width="1.7" />
              </button>
            </div>
          </div>

          <div class="mobile-more__row" data-row="locale">
            <span class="mobile-more__row-label">{{ t('settings.appearance.locale.label') }}</span>
            <div class="mobile-more__seg" role="group" :aria-label="t('settings.appearance.locale.label')">
              <button
                v-for="item in LOCALES"
                :key="item.id"
                type="button"
                class="mobile-more__seg-btn"
                :class="{ 'is-on': locale === item.id }"
                :aria-pressed="locale === item.id"
                @click="setLocale(item.id)"
              >
                {{ item.label }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 3. 快捷偏好 -->
      <section class="mobile-more__section" aria-labelledby="mm-sec-prefs">
        <h3 id="mm-sec-prefs" class="mobile-more__sec-title">{{ t('app.morePage.preferences') }}</h3>
        <div class="mobile-more__card">
          <div class="mobile-more__row" data-row="caseView">
            <span class="mobile-more__row-label">{{ t('settings.appearance.caseView.label') }}</span>
            <div class="mobile-more__seg" role="group" :aria-label="t('settings.appearance.caseView.label')">
              <button
                v-for="opt in CASE_VIEWS"
                :key="opt.id"
                type="button"
                class="mobile-more__seg-btn"
                :class="{ 'is-on': caseView === opt.id }"
                :aria-pressed="caseView === opt.id"
                @click="setCaseView(opt.id)"
              >
                {{ t(opt.labelKey) }}
              </button>
            </div>
          </div>

          <button
            type="button"
            class="mobile-more__row mobile-more__row--switch"
            role="switch"
            :aria-checked="editorSettings.autoSave"
            @click="setEditorSetting('autoSave', !editorSettings.autoSave)"
          >
            <span class="mobile-more__row-label">{{ t('settings.editor.autoSave.label') }}</span>
            <span class="mobile-more__switch" :class="{ 'is-on': editorSettings.autoSave }" aria-hidden="true">
              <span class="mobile-more__switch-thumb"></span>
            </span>
          </button>

          <button
            v-if="templatesRow"
            type="button"
            class="mobile-more__row mobile-more__row--switch"
            role="switch"
            :aria-checked="templatesRow.checked()"
            @click="templatesRow.toggle()"
          >
            <span class="mobile-more__row-label">{{ t(templatesRow.labelKey) }}</span>
            <span class="mobile-more__switch" :class="{ 'is-on': templatesRow.checked() }" aria-hidden="true">
              <span class="mobile-more__switch-thumb"></span>
            </span>
          </button>

          <button
            v-if="statusBarRow"
            type="button"
            class="mobile-more__row mobile-more__row--switch"
            role="switch"
            :aria-checked="statusBarRow.checked()"
            @click="statusBarRow.toggle()"
          >
            <span class="mobile-more__row-label">{{ t(statusBarRow.labelKey) }}</span>
            <span class="mobile-more__switch" :class="{ 'is-on': statusBarRow.checked() }" aria-hidden="true">
              <span class="mobile-more__switch-thumb"></span>
            </span>
          </button>
        </div>
      </section>

      <!-- 4. 支持 -->
      <section class="mobile-more__section" aria-labelledby="mm-sec-support">
        <h3 id="mm-sec-support" class="mobile-more__sec-title">{{ t('app.morePage.support') }}</h3>
        <div class="mobile-more__card">
          <button
            type="button"
            class="mobile-more__row mobile-more__row--link"
            @click="openSettingsTab('help')"
          >
            <span class="mobile-more__row-main">
              <span class="mobile-more__row-icon" aria-hidden="true">
                <AppIcon name="help" :size="19" :stroke-width="2.15" />
              </span>
              <span class="mobile-more__row-label">{{ t('settings.section.help') }}</span>
            </span>
            <span class="mobile-more__row-tail">
              <AppIcon name="chevron-right" :size="16" :stroke-width="2.2" class="mobile-more__chevron" />
            </span>
          </button>

          <button
            type="button"
            class="mobile-more__row mobile-more__row--link mobile-more__row--divided"
            @click="openFeedback()"
          >
            <span class="mobile-more__row-main">
              <span class="mobile-more__row-icon" aria-hidden="true">
                <AppIcon name="external" :size="19" :stroke-width="2.15" />
              </span>
              <span class="mobile-more__row-label">{{ t('settings.menu.feedback') }}</span>
            </span>
            <span class="mobile-more__row-tail">
              <AppIcon name="chevron-right" :size="16" :stroke-width="2.2" class="mobile-more__chevron" />
            </span>
          </button>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.mobile-more {
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  border: none;
  border-radius: var(--island-radius);
  background: var(--bg-panel);
  box-shadow: var(--island-ambient, none);
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
}

.mobile-more::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  border-radius: var(--island-radius);
  box-shadow: var(--island-rim);
}

.mobile-more.is-flat {
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.mobile-more.is-flat::after {
  display: none;
}

.mobile-more.is-flat .mobile-more__body {
  padding: 10px 14px calc(28px + env(safe-area-inset-bottom, 0px));
  gap: 14px;
}

.mobile-more.is-flat .mobile-more__section {
  gap: 8px;
}

.mobile-more.is-flat .mobile-more__sec-title {
  padding-left: 6px;
}

.mobile-more.is-flat .mobile-more__card {
  border-radius: 18px;
  background: var(--bg-editor-pane);
  border: 1px solid var(--border-soft);
}

.mobile-more__cloud-btn {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 12px 16px;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 140ms var(--ease-fade);
}

:where(html.is-hoverable) .mobile-more__cloud-btn:hover,
.mobile-more__cloud-btn:active {
  background: var(--settings-row-hover);
}

.mobile-more__cloud-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 999px;
  background: var(--bg-control);
  color: var(--text-dim);
  flex: 0 0 auto;
}

.mobile-more__cloud-badge.is-bound {
  background: var(--accent-face);
  color: var(--accent-text, var(--accent));
}

.mobile-more__cloud-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 0;
  min-width: 0;
}

.mobile-more__cloud-title {
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-more__cloud-sub {
  font-size: 12.5px;
  line-height: 1.3;
  color: var(--text-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-more__cloud-sub.is-bound {
  color: var(--accent-text, var(--accent));
  font-weight: 500;
}

.mobile-more__cta-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px 6px;
}

.mobile-more__cta-summary-text {
  font-size: 13px;
  line-height: 1.35;
  color: var(--text-dim);
}

.mobile-more__cta-wrap {
  padding: 10px 14px 14px;
}

.mobile-more__cta-card > .mobile-more__row + .mobile-more__cta-wrap {
  padding-top: 8px;
}

.mobile-more.is-flat .mobile-more__all-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 44px;
  padding: 0 18px;
  border: none;
  border-radius: 999px;
  background: var(--accent-strong, var(--accent));
  color: var(--text-on-accent);
  font-family: var(--font-sans, system-ui);
  font-size: 14px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 140ms var(--ease-fade), transform 120ms var(--ease-motion);
}

:where(html.is-hoverable) .mobile-more.is-flat .mobile-more__all-btn:hover,
.mobile-more.is-flat .mobile-more__all-btn:active {
  background: var(--accent-hover, var(--accent));
  color: var(--text-on-accent);
}

.mobile-more.is-flat .mobile-more__all-btn:active {
  transform: scale(0.99);
}

.mobile-more__row--divided::before {
  content: '';
  position: absolute;
  top: 0;
  left: 16px;
  right: 16px;
  height: 1px;
  background: var(--border-hairline);
  pointer-events: none;
}

.mobile-more__header {
  flex: 0 0 auto;
  height: 44px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mobile-more__title {
  margin: 0;
  font-family: var(--font-sans, system-ui);
  font-size: 14px;
  font-weight: 600;
  line-height: 1;
  color: var(--text);
}

.mobile-more__all-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 6px 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-family: var(--font-sans, system-ui);
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, color 0.12s ease;
}

:where(html.is-hoverable) .mobile-more__all-btn:hover,
.mobile-more__all-btn:active {
  background: var(--settings-btn-bg-hover);
  color: var(--text);
}

.mobile-more__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.mobile-more__section,
.mobile-more__body > .mobile-more__card {
  flex: 0 0 auto;
}

.mobile-more__section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mobile-more__sec-title {
  margin: 0;
  padding-left: 4px;
  font-family: var(--font-sans, system-ui);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  letter-spacing: 0.02em;
  color: var(--text-dim);
}

.mobile-more__card {
  display: flex;
  flex-direction: column;
  border-radius: var(--island-radius);
  background: var(--settings-surface);
  overflow: hidden;
}

.mobile-more__row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 48px;
  padding: 8px 16px;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  text-align: left;
  box-sizing: border-box;
}

.mobile-more__row--link,
.mobile-more__row--switch {
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease;
}

:where(html.is-hoverable) .mobile-more__row--link:hover,
.mobile-more__row--link:active,
:where(html.is-hoverable) .mobile-more__row--switch:hover,
.mobile-more__row--switch:active {
  background: var(--settings-row-hover);
}

.mobile-more__row-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1 1 auto;
}

.mobile-more__row-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  color: var(--text-dim);
}

.mobile-more__row-label {
  overflow: hidden;
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  font-size: 13.5px;
  font-weight: 450;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-more__row-tail {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  min-width: 0;
}

.mobile-more__meta {
  color: var(--text-dim);
  font-family: var(--font-sans, system-ui);
  font-size: 12.5px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 150px;
}

.mobile-more__meta.is-bound {
  color: var(--accent-text, var(--accent));
  font-weight: 500;
}

.mobile-more__chevron {
  color: var(--text-faint);
  flex: 0 0 auto;
}

/* ---- 主题色板 ---- */
.mobile-more__theme-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px 10px;
}

.mobile-more__theme-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mobile-more__swatches {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 6px;
}

.mobile-more__chip {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 36px;
  padding: 5px 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-more__disc {
  width: 100%;
  height: 24px;
  border-radius: 8px;
  box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.28);
  transition: transform 0.12s ease;
}

.mobile-more__chip:active .mobile-more__disc {
  transform: scale(0.88);
}

.mobile-more__chip.is-on .mobile-more__disc {
  box-shadow:
    inset 0 0 0 2px var(--bg-editor-pane),
    0 0 0 2px var(--accent-strong, var(--accent));
}

@media (forced-colors: active) {
  .mobile-more__chip.is-on .mobile-more__disc {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }
}

/* ---- 步进器 ---- */
.mobile-more__stepper {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg-control);
}

.mobile-more__step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}

:where(html.is-hoverable) .mobile-more__step:hover:not(:disabled),
.mobile-more__step:active:not(:disabled) {
  background: var(--bg-control-hover, var(--settings-btn-bg-hover));
  color: var(--text);
}

.mobile-more__step:disabled {
  opacity: 0.32;
  cursor: default;
}

.mobile-more__value {
  min-width: 42px;
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  line-height: 1;
  text-align: center;
}

/* ---- 双档分段按钮（语言 / 用例视图） ---- */
.mobile-more__seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg-control);
  flex: 0 0 auto;
}

.mobile-more__seg-btn {
  height: 28px;
  padding: 0 11px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  font-family: var(--font-sans, system-ui);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease;
}

.mobile-more__seg-btn.is-on {
  background: var(--bg-raised);
  color: var(--text);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
}

/* ---- 开关 ---- */
.mobile-more__switch {
  position: relative;
  display: inline-block;
  width: 48px;
  height: 28px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-dim) 28%, var(--bg-control));
  transition: background-color 0.16s ease;
}

.mobile-more__switch.is-on {
  background: var(--accent-strong, var(--accent));
}

.mobile-more__switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: var(--text-on-accent);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.24);
  transition: transform 0.16s var(--ease-motion);
}

.mobile-more__switch.is-on .mobile-more__switch-thumb {
  transform: translateX(20px);
}
</style>
