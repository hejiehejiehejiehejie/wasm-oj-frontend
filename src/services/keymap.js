/**
 * keymap —— 双套快捷键方案解析与展示文案唯一真源（LAYOUT_SPEC §5.4）。
 *
 * 读取 `shellSettings.js` 中持久化的 `keymapPreset`（'auto' | 'macos' | 'windows'），
 * 按运行平台解析为实际生效方案 `effectiveKeymap`（'macos' | 'windows'），
 * 并统一导出修饰键判定、树内键盘匹配器与右键菜单/界面展示文案。
 */
import { computed } from 'vue'
import {
  KEYMAP_PRESETS,
  keymapPreset,
  setKeymapPreset,
} from './shellSettings.js'

export { KEYMAP_PRESETS, keymapPreset, setKeymapPreset }

/** 当前运行平台是否为 macOS / iOS / iPadOS */
export const PLATFORM_IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)

/** 实际生效的快捷键方案：'macos' | 'windows' */
export const effectiveKeymap = computed(() => {
  if (keymapPreset.value === 'macos' || keymapPreset.value === 'windows') {
    return keymapPreset.value
  }
  return PLATFORM_IS_MAC ? 'macos' : 'windows'
})

/** 当前是否生效 macOS 快捷键方案 */
export const isMacKeymap = computed(() => effectiveKeymap.value === 'macos')

/** 主修饰键展示符号（'⌘' 或 'Ctrl'） */
export const primaryModLabel = computed(() => (isMacKeymap.value ? '⌘' : 'Ctrl'))

/** 判断鼠标或键盘事件是否按下了当前方案的主修饰键（macOS 为 Meta/⌘，Windows 为 Ctrl） */
export function isPrimaryModifier(event) {
  return isMacKeymap.value ? Boolean(event?.metaKey) : Boolean(event?.ctrlKey)
}

/** 当前生效方案的完整键位配置与展示文案 */
export const keymapSpec = computed(() => {
  const mac = isMacKeymap.value
  return {
    preset: effectiveKeymap.value,
    isMac: mac,
    modLabel: mac ? '⌘' : 'Ctrl',
    openFile: {
      label: mac ? '⌘ + ↓' : 'Enter',
    },
    rename: {
      combo: mac ? 'Enter' : 'F2',
      aliases: mac ? ['F2'] : [],
      bareCodes: mac ? ['Enter'] : [],
      label: mac ? 'Enter' : 'F2',
    },
    delete: {
      combo: mac ? 'Mod+Backspace' : 'Delete',
      aliases: mac ? ['Delete'] : ['Mod+Backspace'],
      bareCodes: ['Delete'],
      label: mac ? '⌘ + ⌫' : 'Delete',
    },
    openProblem: {
      mod: mac ? '⌘' : 'Ctrl',
    },
    findFile: {
      combo: 'Mod+Shift+KeyF',
      label: mac ? '⌘ + ⇧ + F' : 'Ctrl + Shift + F',
    },
    toggleWorkbench: {
      combo: 'Mod+KeyB',
      label: mac ? '⌘ + B' : 'Ctrl + B',
    },
    run: {
      combo: 'Mod+Enter',
      label: mac ? '⌘ + ⏎' : 'Ctrl + ⏎',
    },
  }
})

/** 文件树聚焦时：是否命中「打开文件」键（macOS: ⌘+↓；Windows: Enter） */
export function isTreeOpenKey(event) {
  if (isMacKeymap.value) {
    return (
      event.key === 'ArrowDown' &&
      event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    )
  }
  return (
    event.key === 'Enter' &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  )
}

/** 文件树聚焦时：是否命中「行内重命名」键（macOS: Enter / F2；Windows: F2） */
export function isTreeRenameKey(event) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
  if (isMacKeymap.value) {
    return event.key === 'Enter' || event.key === 'F2'
  }
  return event.key === 'F2'
}

/** 文件树聚焦时：是否命中「删除」键（macOS: ⌘+⌫ / Delete；Windows: Delete / Ctrl+⌫） */
export function isTreeDeleteKey(event) {
  if (event.altKey || event.shiftKey) return false
  if (isMacKeymap.value) {
    return (
      (event.key === 'Backspace' && event.metaKey && !event.ctrlKey) ||
      (event.key === 'Delete' && !event.metaKey && !event.ctrlKey)
    )
  }
  return (
    (event.key === 'Delete' && !event.metaKey && !event.ctrlKey) ||
    (event.key === 'Backspace' && event.ctrlKey && !event.metaKey)
  )
}
