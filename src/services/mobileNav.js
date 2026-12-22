/**
 * mobileNav —— 移动端三级工作台（Level 1 大厅 / Level 2 编码 / Level 3 评测与覆盖层）
 * 的唯一状态真源（模块级响应式单例）。
 *
 * 三级模型：
 * - `mobileLevel`: `'hub' | 'editor'`（Level 1 工作台大厅 ↔ Level 2 沉浸编码）
 * - `mobileJudgeSheetState`: `'collapsed' | 'half' | 'full'`（Level 3 评测 Bottom Sheet，仅编辑态有效）
 * - `mobileOverlay` + `mobileOverlayStack`: 独立全屏覆盖层栈（`'more' | 'settings' | 'codeforces' | 'sync' | 'tool:<id>'`），
 *   彻底替代将设置/工具塞进代码标签栏的桌面耦合行为
 * - `mobileTabPopoverOpen`: Level 2 标签总览下拉开关
 */
import { ref, watch } from 'vue'
import { layoutMode, mobileTestsOpen } from './shellSettings.js'

/** @typedef {'hub' | 'editor'} MobileLevel */
/** @typedef {'collapsed' | 'half' | 'full'} MobileJudgeSheetState */
/** @typedef {'more' | 'settings' | 'codeforces' | 'sync' | `tool:${string}`} MobileOverlayKind */

const VALID_LEVELS = new Set(['hub', 'editor'])
const VALID_JUDGE_STATES = new Set(['collapsed', 'half', 'full'])

/**
 * 兼容旧版四态缓存值的迁移映射：
 * - `'files' | 'more'` → `'hub'`
 * - `'code' | 'judge'` → `'editor'`
 */
const LEGACY_LEVEL_MAP = Object.freeze({
  files: 'hub',
  more: 'hub',
  hub: 'hub',
  code: 'editor',
  judge: 'editor',
  editor: 'editor',
})

/**
 * 将历史或外部传入的移动端层级值归一化为合法的 `'hub' | 'editor'`。
 *
 * @param {unknown} value
 * @param {MobileLevel} [fallback='editor']
 * @returns {MobileLevel}
 */
export function normalizeMobileLevel(value, fallback = 'editor') {
  if (typeof value === 'string' && Object.hasOwn(LEGACY_LEVEL_MAP, value)) {
    return LEGACY_LEVEL_MAP[value]
  }
  return VALID_LEVELS.has(fallback) ? fallback : 'editor'
}

/**
 * 移动端主层级：`'hub'`（Level 1 工作台大厅）| `'editor'`（Level 2 沉浸编码）。
 * @type {import('vue').Ref<MobileLevel>}
 */
export const mobileLevel = ref('editor')

/**
 * Level 3 评测面板状态：`'collapsed' | 'half' | 'full'`。
 * 仅在 `mobileLevel === 'editor'` 时生效；切回 `'hub'` 时自动重置为 `'collapsed'`。
 * @type {import('vue').Ref<MobileJudgeSheetState>}
 */
export const mobileJudgeSheetState = ref('collapsed')

/**
 * 移动端独立全屏覆盖层当前栈顶：`null | 'more' | 'settings' | 'codeforces' | 'sync' | 'tool:<id>'`。
 * @type {import('vue').Ref<MobileOverlayKind | null>}
 */
export const mobileOverlay = ref(null)

/**
 * 移动端全屏覆盖层导航栈，用于支持 `'more' -> 'settings'` 等逐级返回。
 * @type {import('vue').Ref<MobileOverlayKind[]>}
 */
export const mobileOverlayStack = ref([])

/**
 * Level 2 顶部标签栏右侧「已打开标签总览」下拉面板开关。
 * @type {import('vue').Ref<boolean>}
 */
export const mobileTabPopoverOpen = ref(false)

/** @type {((sectionId: string) => void) | null} */
let settingsSectionHandler = null

/**
 * 注入设置分栏落点处理器（由 `services/editorViews.js` 注册，避免服务间循环依赖）。
 *
 * @param {((sectionId: string) => void) | null} fn
 */
export function registerSettingsSectionHandler(fn) {
  settingsSectionHandler = typeof fn === 'function' ? fn : null
}

// 切出编辑态时同步收起评测面板与标签总览，防止再次进入时残留旧浮层
watch(
  mobileLevel,
  (level) => {
    if (level !== 'editor') {
      mobileJudgeSheetState.value = 'collapsed'
      mobileTabPopoverOpen.value = false
    }
  },
  { flush: 'sync' },
)

// 打开全屏覆盖层时自动关闭标签总览下拉
watch(
  mobileOverlay,
  (overlay) => {
    if (overlay !== null) {
      mobileTabPopoverOpen.value = false
    }
  },
  { flush: 'sync' },
)

// 同步 shellSettings.mobileTestsOpen 以兼容现有读取点
watch(
  [layoutMode, mobileLevel, mobileJudgeSheetState],
  ([mode, level, sheetState]) => {
    mobileTestsOpen.value = mode === 'mobile' && level === 'editor' && sheetState !== 'collapsed'
  },
  { immediate: true, flush: 'sync' },
)

/**
 * 校验覆盖层类型是否合法。
 *
 * @param {unknown} kind
 * @returns {boolean}
 */
function isValidOverlayKind(kind) {
  if (typeof kind !== 'string' || !kind) return false
  return (
    kind === 'more' ||
    kind === 'settings' ||
    kind === 'codeforces' ||
    kind === 'sync' ||
    kind.startsWith('tool:')
  )
}

/**
 * 进入 Level 2 沉浸编码视图。
 */
export function enterMobileEditor() {
  mobileLevel.value = 'editor'
}

/**
 * 退回 Level 1 工作台大厅，并同步关闭标签总览与评测面板。
 */
export function returnToMobileHub() {
  mobileTabPopoverOpen.value = false
  mobileJudgeSheetState.value = 'collapsed'
  mobileLevel.value = 'hub'
}

/**
 * 设置 Level 3 评测面板状态；非 `'collapsed'` 时确保处于 Level 2 编辑态。
 *
 * @param {MobileJudgeSheetState} state
 */
export function setMobileJudgeSheet(state) {
  if (!VALID_JUDGE_STATES.has(state)) return
  if (state !== 'collapsed' && mobileLevel.value !== 'editor') {
    mobileLevel.value = 'editor'
  }
  mobileJudgeSheetState.value = state
}

/**
 * 打开移动端独立全屏覆盖层并按栈管理历史（相同栈顶不重复入栈）。
 *
 * @param {MobileOverlayKind} kind 覆盖层类型
 * @param {string} [sectionId] 可选设置分栏 ID（打开 `'settings'` 时同步定位）
 */
export function openMobileOverlay(kind, sectionId) {
  if (!isValidOverlayKind(kind)) return
  if (sectionId && settingsSectionHandler) {
    settingsSectionHandler(sectionId)
  }
  const stack = mobileOverlayStack.value
  if (stack[stack.length - 1] !== kind) {
    mobileOverlayStack.value = [...stack, kind]
  }
  mobileOverlay.value = kind
}

/**
 * 关闭移动端覆盖层。
 *
 * @param {{ clearAll?: boolean }} [options] `clearAll` 为 true 时清空整条栈；否则仅弹出栈顶并恢复上一层
 */
export function closeMobileOverlay({ clearAll = false } = {}) {
  if (clearAll) {
    mobileOverlayStack.value = []
    mobileOverlay.value = null
    return
  }
  const stack = mobileOverlayStack.value
  if (stack.length <= 1) {
    mobileOverlayStack.value = []
    mobileOverlay.value = null
    return
  }
  const nextStack = stack.slice(0, -1)
  mobileOverlayStack.value = nextStack
  mobileOverlay.value = nextStack[nextStack.length - 1] ?? null
}

/**
 * 按指定覆盖层类型关闭（用于设置/组件模块卸载或外部关闭指令）。
 * 若位于栈顶则弹出并恢复上一层；若位于栈内深层则从栈中移除。
 *
 * @param {MobileOverlayKind} kind
 */
export function closeMobileOverlayKind(kind) {
  if (!kind) return
  if (mobileOverlay.value === kind) {
    closeMobileOverlay()
    return
  }
  const idx = mobileOverlayStack.value.lastIndexOf(kind)
  if (idx === -1) return
  const nextStack = mobileOverlayStack.value.filter((_, i) => i !== idx)
  mobileOverlayStack.value = nextStack
  mobileOverlay.value = nextStack[nextStack.length - 1] ?? null
}

/**
 * 统一移动端返回处理（供左上角返回钮、遮罩与系统返回栈复用）。
 * 严格按 4 级优先级消费：
 * 1. `mobileOverlay !== null` → 弹出栈顶浮层
 * 2. `mobileTabPopoverOpen === true` → 关闭标签总览
 * 3. `mobileJudgeSheetState !== 'collapsed'` → 收起评测面板
 * 4. `mobileLevel === 'editor'` → 退回工作台大厅
 *
 * @returns {boolean} 是否实际消费了本次返回动作
 */
export function handleMobileBack() {
  if (mobileOverlay.value !== null) {
    closeMobileOverlay()
    return true
  }
  if (mobileTabPopoverOpen.value) {
    mobileTabPopoverOpen.value = false
    return true
  }
  if (mobileJudgeSheetState.value !== 'collapsed') {
    mobileJudgeSheetState.value = 'collapsed'
    return true
  }
  if (mobileLevel.value === 'editor') {
    returnToMobileHub()
    return true
  }
  return false
}

/**
 * 同步移动端代码标签为空时的闭环状态：
 * 仅在 `layoutMode === 'mobile'` 且无任何已打开代码标签时自动切回 `'hub'`；
 * 非移动端（`desktop-wide` / `desktop-narrow`）不执行任何切换。
 *
 * @param {boolean} hasCodeTabs 当前是否仍有已打开的代码文件标签
 */
export function syncMobileEmptyTabs(hasCodeTabs) {
  if (layoutMode.value !== 'mobile') return
  if (!hasCodeTabs) {
    returnToMobileHub()
  }
}

/**
 * 重置全部移动端导航状态（供单测与端形态重置使用）。
 */
export function resetMobileNavState() {
  mobileOverlayStack.value = []
  mobileOverlay.value = null
  mobileTabPopoverOpen.value = false
  mobileJudgeSheetState.value = 'collapsed'
  mobileLevel.value = 'editor'
}
