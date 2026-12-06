/**
 * ambientSettings —— 深色主题背景微光的按主题独立偏好（模块级单例）。
 *
 * 【为什么按主题独立存储】
 * 每套深色微光主题（dark / midnight / dusk / forest）的底色与材质气质不同，
 * 同一套色相与彩度放在 dark 与 dusk 上观感差异很大。这里按 themeId 独立保存
 * `{ preset, chroma }` 覆盖项，切主题时自动恢复该主题各自的背景光偏好。
 *
 * 【为什么用 OKLCH 驱动】
 * styles/base.css 把感知明度 L 锁在暗阶，只暴露 `--ambient-hue`（0–360）与
 * `--ambient-chroma`（低 / 中 / 高 三档倍率）。无论用户选择哪颗预设色点或高档彩度，
 * 画布感知亮度都稳压在 Z=1 岛面之下，不会把 Zero-Border 岛顶融掉。
 *
 * 【单一出口】
 * `<html data-ambient="on|off">` 与根节点上的 `--ambient-hue` / `--ambient-chroma`
 * 全部由本模块的 immediate watch 统一维护（editorSettings.js 不再重复写 data-ambient）。
 */
import { ref, watch } from 'vue'
import { editorSettings } from './editorSettings.js'
import { themeSupportsAmbient } from './editorOptions.js'

export const AMBIENT_THEMES_KEY = 'cp.ambientThemes'

/** 6 颗精选宝石色相预设（OKLCH 色相角，单位度）。
 *  「跟随主题」为特值 'auto'，不列在这张表里。 */
export const AMBIENT_PRESETS = [
  { id: 'indigo', hue: 262, labelKey: 'settings.appearance.ambient.presetIndigo' },
  { id: 'cobalt', hue: 238, labelKey: 'settings.appearance.ambient.presetCobalt' },
  { id: 'violet', hue: 292, labelKey: 'settings.appearance.ambient.presetViolet' },
  { id: 'emerald', hue: 164, labelKey: 'settings.appearance.ambient.presetEmerald' },
  { id: 'rose', hue: 352, labelKey: 'settings.appearance.ambient.presetRose' },
  { id: 'amber', hue: 52, labelKey: 'settings.appearance.ambient.presetAmber' },
]

/** 三档彩度（低 / 中 / 高），默认全深色主题落在「中」（0.7，与 base.css 默认一致）。 */
export const AMBIENT_CHROMA_LEVELS = [
  { id: 'low', factor: 0.42, labelKey: 'settings.appearance.ambient.chromaLow' },
  { id: 'medium', factor: 0.7, labelKey: 'settings.appearance.ambient.chromaMedium' },
  { id: 'high', factor: 1, labelKey: 'settings.appearance.ambient.chromaHigh' },
]

const PRESET_HUE = Object.fromEntries(AMBIENT_PRESETS.map(({ id, hue }) => [id, hue]))
const CHROMA_FACTOR = Object.fromEntries(
  AMBIENT_CHROMA_LEVELS.map(({ id, factor }) => [id, factor]),
)

/** 各支持微光深色主题的默认色相与默认彩度档位，与 styles/base.css 保持同源。 */
export const AMBIENT_THEME_DEFAULTS = {
  dark: { hue: 262, chroma: 'medium' },
  midnight: { hue: 254, chroma: 'medium' },
  dusk: { hue: 292, chroma: 'medium' },
  forest: { hue: 164, chroma: 'medium' },
}

function normalizeChroma(value, fallback) {
  if (typeof value === 'string' && value in CHROMA_FACTOR) return value
  // 兼容旧版 0–100 数值存档：按区间折算到低 / 中 / 高
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < 50) return 'low'
    if (value < 85) return 'medium'
    return 'high'
  }
  return fallback
}

function normalizeEntry(themeId, raw) {
  if (!themeSupportsAmbient(themeId) || !raw || typeof raw !== 'object') return null
  const defaults = AMBIENT_THEME_DEFAULTS[themeId] ?? AMBIENT_THEME_DEFAULTS.dark
  const preset =
    raw.preset === 'auto' || (typeof raw.preset === 'string' && raw.preset in PRESET_HUE)
      ? raw.preset
      : 'auto'
  const chroma = raw.chroma === undefined ? defaults.chroma : normalizeChroma(raw.chroma, defaults.chroma)
  if (preset === 'auto' && chroma === defaults.chroma) return null
  return { preset, chroma }
}

function readAmbientOverrides() {
  try {
    const raw = window.localStorage.getItem(AMBIENT_THEMES_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = {}
    for (const [themeId, entry] of Object.entries(parsed)) {
      const normalized = normalizeEntry(themeId, entry)
      if (normalized) out[themeId] = normalized
    }
    return out
  } catch {
    return {}
  }
}

/** 按 themeId 保存的用户覆盖表：`{ [themeId]: { preset: 'auto' | presetId, chroma: 'low' | 'medium' | 'high' } }`。 */
export const ambientOverrides = ref(readAmbientOverrides())

/** 查询指定主题的当前背景光有效值与是否偏离默认。 */
export function getThemeAmbient(themeId) {
  const supported = themeSupportsAmbient(themeId)
  const defaults = AMBIENT_THEME_DEFAULTS[themeId] ?? AMBIENT_THEME_DEFAULTS.dark
  const override = supported ? ambientOverrides.value[themeId] : null
  const preset = override?.preset ?? 'auto'
  const chroma = override?.chroma ?? defaults.chroma
  const hue = preset === 'auto' ? defaults.hue : (PRESET_HUE[preset] ?? defaults.hue)
  return {
    supported,
    preset,
    hue,
    defaultHue: defaults.hue,
    chroma,
    defaultChroma: defaults.chroma,
    chromaFactor: CHROMA_FACTOR[chroma] ?? CHROMA_FACTOR.medium,
    isModified: supported && (preset !== 'auto' || chroma !== defaults.chroma),
  }
}

function updateThemeEntry(themeId, patch) {
  if (!themeSupportsAmbient(themeId)) return
  const current = getThemeAmbient(themeId)
  const nextEntry = normalizeEntry(themeId, {
    preset: patch.preset ?? current.preset,
    chroma: patch.chroma ?? current.chroma,
  })
  const nextMap = { ...ambientOverrides.value }
  if (nextEntry) nextMap[themeId] = nextEntry
  else delete nextMap[themeId]
  ambientOverrides.value = nextMap
}

export function setThemeAmbientPreset(themeId, presetId) {
  if (presetId !== 'auto' && !(presetId in PRESET_HUE)) return
  updateThemeEntry(themeId, { preset: presetId })
}

export function setThemeAmbientChroma(themeId, levelId) {
  if (!(levelId in CHROMA_FACTOR)) return
  updateThemeEntry(themeId, { chroma: levelId })
}

export function resetThemeAmbient(themeId) {
  if (!(themeId in ambientOverrides.value)) return
  const nextMap = { ...ambientOverrides.value }
  delete nextMap[themeId]
  ambientOverrides.value = nextMap
}

// 持久化：空表 `{}` 也照常落盘，保证云端同步的「恢复干净配置」能清掉别机上的覆盖项。
watch(
  ambientOverrides,
  (value) => {
    try {
      window.localStorage.setItem(AMBIENT_THEMES_KEY, JSON.stringify(value))
    } catch {
      /* 隐私模式或配额已满：只在内存里工作 */
    }
  },
  { deep: true, immediate: true },
)

// 将当前主题的有效色相 / 彩度档位实时同步到 <html>：
// immediate 保证首帧挂载前就挂好 data-ambient 与变量，避免先闪再变。
watch(
  [() => editorSettings.value.theme, ambientOverrides],
  ([theme]) => {
    const root = document.documentElement
    const state = getThemeAmbient(theme)
    if (!state.supported) {
      root.dataset.ambient = 'off'
      root.style.removeProperty('--ambient-hue')
      root.style.removeProperty('--ambient-chroma')
      return
    }
    root.dataset.ambient = 'on'
    if (state.preset === 'auto') root.style.removeProperty('--ambient-hue')
    else root.style.setProperty('--ambient-hue', String(state.hue))
    if (state.chroma === state.defaultChroma) root.style.removeProperty('--ambient-chroma')
    else root.style.setProperty('--ambient-chroma', String(state.chromaFactor))
  },
  { immediate: true, deep: true },
)
