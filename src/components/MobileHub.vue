<script setup>
/**
 * MobileHub —— 移动端 Level 1 全宽工作台大厅。
 *
 * 1. 唯一全宽 56px 顶栏：左侧品牌 Logo（复用编辑区空态 23 切面 Acorn 几何图形，按明暗切换立面对比度）+ 右侧 3 枚 >= 40x40px 图标按钮（新建 / 云同步 / 更多设置）；
 * 2. Edge-to-Edge PWA 安装横幅；
 * 3. 对齐桌面 FileExplorer 的全宽文件树列表：单击文件直入 Level 2、单击目录折叠/展开、长按（400ms）或 contextmenu 就近弹出共用 ContextMenu；
 *    支持行内新建与行内重命名（显式确认/取消钮 + Enter/Esc）；
 * 4. 底部悬浮双胶囊（左大胶囊继续编码 / 无文件时新建文件，右圆形搜索/关闭钮；搜索态原位变形为搜索框与关闭钮）。
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref } from 'vue'
import AppDialog from './AppDialog.vue'
import AppIcon from './AppIcon.vue'
import ContextMenu from './ContextMenu.vue'
import FileActionDialogs from './FileActionDialogs.vue'
import { useInstallPrompt } from '../composables/useInstallPrompt.js'
import { usePersistentRef } from '../composables/usePersistentRef.js'
import { t } from '../i18n/index.js'
import { BACK_LAYER_PRIORITY, watchBackLayer } from '../services/backStack.js'
import { cloudAccount } from '../services/cloudSession.js'
import { fileTabs } from '../services/editorPanes.js'
import { isViewId } from '../services/editorViewIds.js'
import { fileIconName } from '../services/fileIcons.js'
import {
  buildFileMenuItems,
  collectMoveDestinations,
  dispatchFileMenuAction,
  openProblem,
  toggleSolved,
  useFileNodeActions,
} from '../services/fileMenuActions.js'
import { templateForPath } from '../services/fileTemplates.js'
import {
  enterMobileEditor,
  finishMobileStageDrag,
  openMobileOverlay,
  updateMobileStageDrag,
} from '../services/mobileNav.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { notify } from '../services/notifications.js'
import { isSolvedNode } from '../services/solvedIndex.js'
import { assertName, dirname, join, stem } from '../services/vfs/paths.js'
import { uniqueNameIn } from '../services/vfs/treeOps.js'
import { getVFS } from '../services/vfs/vfsFactory.js'
import {
  createDirectory,
  createFile,
  getNodeById,
  openFile,
  pinTab,
  renameNode,
  revealId,
  selectNode,
  toggleExpand,
  workspace,
} from '../services/vfs/workspaceStore.js'

const LONG_PRESS_MS = 400
const LONG_PRESS_MOVE_TOLERANCE = 8
const CONTEXT_MENU_OPEN_GUARD_MS = 280

const props = defineProps({
  /** 移动端软键盘是否已弹起 */
  keyboardUp: { type: Boolean, default: false },
})

const emit = defineEmits([
  /** 从大厅切回 Level 2 代码编辑视图 */
  'enter-editor',
  /** 打开更多/设置覆盖层 */
  'open-more',
  /** 直接打开全部设置覆盖层 */
  'open-settings',
])

const searchInputRef = ref(null)
const createBtnRef = ref(null)
const createInputRef = ref(null)
const renameInputRef = ref(null)

const searchOpen = ref(false)
const searchQuery = ref('')
const menu = ref(null)
const moveTargetNode = ref(null)
const moveSelectedId = ref(null)
const pressingId = ref(null)

const openCodeTabs = computed(() => fileTabs())
const hasCodeTabs = computed(() => openCodeTabs.value.length > 0)

const cloudHandle = computed(() => cloudAccount.value?.handle || '')
const cloudBound = computed(() => Boolean(cloudHandle.value))
const cloudAriaLabel = computed(() =>
  cloudBound.value
    ? t('app.mobile.cloudBound', { handle: cloudHandle.value })
    : t('app.mobile.cloudUnbound'),
)

const { canInstall, installed, runningStandalone, install } = useInstallPrompt()
const installDismissed = usePersistentRef('cp.mobileHub.installBannerDismissed', false)
const showInstallBanner = computed(
  () =>
    canInstall.value &&
    !installed.value &&
    !runningStandalone.value &&
    !installDismissed.value,
)

const activeSessionNode = computed(() => {
  const candidates = [workspace.activeId, ...openCodeTabs.value]
  for (const id of candidates) {
    if (!id || isViewId(id)) continue
    const node = getNodeById(id)
    if (node?.type === 'file') return node
  }
  return null
})

const activeSessionIcon = computed(() =>
  activeSessionNode.value ? fileIconName(activeSessionNode.value.name) : 'braces',
)
const activeSessionName = computed(
  () => activeSessionNode.value?.name ?? t('app.tabs.untitled'),
)
const activeSessionDirty = computed(() =>
  activeSessionNode.value ? modelManager.isDirty(activeSessionNode.value.id) : false,
)
const activeSessionSolved = computed(() =>
  activeSessionNode.value ? isSolvedNode(activeSessionNode.value) : false,
)

// ------------------------------------------------------------ 文件树展平与搜索

const expandedSet = computed(() => new Set(workspace.expandedIds))

const visibleTreeRows = computed(() => {
  const rows = []
  const walk = (nodes, depth) => {
    for (const node of nodes) {
      const isDir = node.type === 'directory'
      const expanded = isDir && expandedSet.value.has(node.id)
      rows.push({
        id: node.id,
        node,
        depth,
        isDir,
        expanded,
        parentPath: dirname(node.path),
      })
      if (expanded && node.children?.length) {
        walk(node.children, depth + 1)
      }
    }
  }
  walk(workspace.tree, 0)
  return rows
})

const allFileNodes = computed(() => {
  const out = []
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.type === 'file') out.push(node)
      else if (node.children?.length) walk(node.children)
    }
  }
  walk(workspace.tree)
  return out
})

function fuzzyScore(needle, haystack) {
  const q = needle.toLowerCase()
  const s = haystack.toLowerCase()
  if (!q) return 0
  if (s === q) return 1000
  if (s.startsWith(q)) return 600 - (s.length - q.length)
  const idx = s.indexOf(q)
  if (idx !== -1) return 350 - idx * 2 - (s.length - q.length) * 0.2
  let qi = 0
  let score = 0
  let streak = 0
  for (let i = 0; i < s.length && qi < q.length; i += 1) {
    if (s[i] === q[qi]) {
      qi += 1
      streak += 1
      score += 12 + streak * 6
    } else {
      streak = 0
    }
  }
  return qi === q.length ? score : -1
}

const isSearching = computed(() => searchQuery.value.trim().length > 0)

const searchRows = computed(() => {
  const q = searchQuery.value.trim()
  if (!q) return []
  const scored = []
  for (const node of allFileNodes.value) {
    const nameScore = fuzzyScore(q, node.name)
    const pathScore = fuzzyScore(q, node.path.replace(/^\/+/, ''))
    const best = Math.max(nameScore >= 0 ? nameScore + 120 : -1, pathScore)
    if (best >= 0) {
      scored.push({
        id: node.id,
        node,
        depth: 0,
        isDir: false,
        expanded: false,
        parentPath: dirname(node.path),
        score: best,
      })
    }
  }
  scored.sort((a, b) => b.score - a.score || a.node.path.localeCompare(b.node.path))
  return scored
})

const displayRows = computed(() => (isSearching.value ? searchRows.value : visibleTreeRows.value))

// ------------------------------------------------------------ 搜索控制

async function focusSearch() {
  closeContextMenu()
  searchOpen.value = true
  await nextTick()
  searchInputRef.value?.focus()
  searchInputRef.value?.select?.()
}

function toggleSearch() {
  if (searchOpen.value) {
    closeSearch()
    return
  }
  void focusSearch()
}

function closeSearch() {
  searchQuery.value = ''
  searchOpen.value = false
  searchInputRef.value?.blur()
}

function clearSearchQuery() {
  searchQuery.value = ''
  searchInputRef.value?.focus()
}

function onSearchKeydown(event) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    closeSearch()
    return
  }
  if (event.key === 'Enter') {
    const first = searchRows.value[0]
    if (first && !first.isDir) {
      event.preventDefault()
      void openAndEnterEditor(first.node)
    }
  }
}

// ------------------------------------------------------------ 行内新建

const creating = reactive({
  active: false,
  type: 'file',
  targetId: 'root',
  targetPath: '/',
  depth: 0,
  value: '',
  error: '',
})

let committingCreate = false

function resolveCreateTarget(explicitTarget = null) {
  const candidate =
    explicitTarget !== null && explicitTarget !== undefined
      ? explicitTarget
      : (workspace.selectedId ? getNodeById(workspace.selectedId) : null)

  if (!candidate) {
    return { targetId: 'root', targetPath: '/', depth: 0 }
  }
  if (candidate.type === 'directory') {
    if (!workspace.expandedIds.includes(candidate.id)) toggleExpand(candidate.id)
    const row = visibleTreeRows.value.find((item) => item.id === candidate.id)
    return {
      targetId: candidate.id,
      targetPath: candidate.path,
      depth: row ? row.depth + 1 : 1,
    }
  }
  const parentId = candidate.parentId || 'root'
  const parentPath = dirname(candidate.path)
  if (parentId !== 'root' && !workspace.expandedIds.includes(parentId)) toggleExpand(parentId)
  const row = visibleTreeRows.value.find((item) => item.id === candidate.id)
  return {
    targetId: parentId,
    targetPath: parentPath,
    depth: row ? row.depth : 0,
  }
}

async function startCreate(kind = 'file', explicitTarget = null) {
  const nodeType = kind === 'directory' || kind === 'folder' ? 'directory' : 'file'
  closeContextMenu()
  if (renaming.id) cancelRename()
  if (searchOpen.value) closeSearch()

  const { targetId, targetPath, depth } = resolveCreateTarget(explicitTarget)
  const baseName = nodeType === 'file' ? 'new.cpp' : t('explorer.defaultFolderName')
  let defaultName = baseName
  try {
    defaultName = await uniqueNameIn(getVFS(), targetPath, baseName, nodeType)
  } catch {
    /* 使用默认名兜底 */
  }

  creating.active = true
  creating.type = nodeType
  creating.targetId = targetId
  creating.targetPath = targetPath
  creating.depth = depth
  creating.value = defaultName
  creating.error = ''

  await nextTick()
  const rawEl = createInputRef.value
  const el = Array.isArray(rawEl) ? rawEl[0] : rawEl
  if (el) {
    el.focus()
    const end = nodeType === 'file' ? stem(defaultName).length : defaultName.length
    el.setSelectionRange(0, end)
  }
}

function cancelCreate() {
  creating.active = false
  creating.value = ''
  creating.error = ''
}

async function commitCreate() {
  if (!creating.active || committingCreate) return
  const name = creating.value.trim()
  if (!name) {
    cancelCreate()
    return
  }
  committingCreate = true
  creating.error = ''
  try {
    assertName(name)
    const fullPath = join(creating.targetPath, name)
    if (creating.type === 'file') {
      const node = await createFile(fullPath, templateForPath(fullPath), { open: false })
      cancelCreate()
      if (node) {
        revealId(node.id)
        selectNode(node.id)
      }
    } else {
      const dir = await createDirectory(fullPath)
      cancelCreate()
      if (dir) {
        revealId(dir.id)
        selectNode(dir.id)
        if (!workspace.expandedIds.includes(dir.id)) toggleExpand(dir.id)
      }
    }
  } catch (err) {
    creating.error = err?.message || t('explorer.createFailed')
  } finally {
    committingCreate = false
  }
}

function onCreateKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancelCreate()
    return
  }
  if (event.key === 'Enter') {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    void commitCreate()
    return
  }
  event.stopPropagation()
}

// ------------------------------------------------------------ 行内重命名

const renaming = reactive({
  id: null,
  node: null,
  value: '',
  error: '',
})

let committingRename = false

async function startRename(node) {
  if (!node) return
  closeContextMenu()
  if (creating.active) cancelCreate()

  renaming.id = node.id
  renaming.node = node
  renaming.value = node.name
  renaming.error = ''
  selectNode(node.id)

  await nextTick()
  const rawEl = renameInputRef.value
  const el = Array.isArray(rawEl) ? rawEl[0] : rawEl
  if (el) {
    el.focus()
    const end = node.type === 'file' ? stem(node.name).length : node.name.length
    el.setSelectionRange(0, end)
  }
}

function cancelRename() {
  renaming.id = null
  renaming.node = null
  renaming.value = ''
  renaming.error = ''
}

async function commitRename() {
  if (!renaming.id || !renaming.node || committingRename) return
  const node = renaming.node
  const trimmed = renaming.value.trim()
  if (!trimmed || trimmed === node.name) {
    cancelRename()
    return
  }
  committingRename = true
  renaming.error = ''
  try {
    assertName(trimmed)
    const targetPath = join(dirname(node.path), trimmed)
    await renameNode(node.path, targetPath)
    cancelRename()
  } catch (err) {
    renaming.error = err?.message || t('explorer.renameFailed')
  } finally {
    committingRename = false
  }
}

function onRenameKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancelRename()
    return
  }
  if (event.key === 'Enter') {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    void commitRename()
    return
  }
  event.stopPropagation()
}

// ------------------------------------------------------------ 文件操作（共用菜单、移动到、删除）

const fileActions = useFileNodeActions({
  onNotice: (message) => {
    if (message) notify({ type: 'info', message, duration: 2800 })
  },
  onAfterDelete: (deletedList) => {
    const deletedIds = new Set(deletedList.map((item) => item.id))
    if (menu.value?.node && (deletedIds.has(menu.value.node.id) || !getNodeById(menu.value.node.id))) {
      closeContextMenu()
    }
    if (
      moveTargetNode.value &&
      (deletedIds.has(moveTargetNode.value.id) || !getNodeById(moveTargetNode.value.id))
    ) {
      closeMovePicker()
    }
    if (renaming.id && (deletedIds.has(renaming.id) || !getNodeById(renaming.id))) {
      cancelRename()
    }
  },
  onRevealImported: (_targetPath, firstId) => {
    if (firstId && getNodeById(firstId)) {
      revealId(firstId)
      selectNode(firstId)
    }
  },
  onAfterMove: (node) => {
    if (node?.id && getNodeById(node.id)) {
      revealId(node.id)
      selectNode(node.id)
    }
  },
})

async function openAndEnterEditor(node) {
  if (!node || node.type !== 'file') return
  try {
    await openFile(node.id, node)
    pinTab(node.id)
    enterMobileEditor()
    emit('enter-editor')
  } catch (err) {
    notify({ type: 'error', message: err?.message || t('explorer.createFailed') })
  }
}

function importTargetPathFor(node) {
  if (node?.type === 'directory') return node.path
  if (node?.type === 'file') return dirname(node.path)
  return '/'
}

function openRowContextMenu(node, { x, y, anchorRect = null, guardMs = 0 } = {}) {
  if (!node) return
  if (renaming.id) cancelRename()
  if (creating.active) cancelCreate()
  selectNode(node.id)
  menu.value = {
    x,
    y,
    anchorRect,
    policy: null,
    guardMs,
    node,
    items: buildFileMenuItems(node, {
      hideShortcuts: true,
      includeMoveTo: true,
      includeFindFile: false,
    }),
  }
}

function closeContextMenu() {
  menu.value = null
  suppressNextContextMenu = false
  if (suppressContextMenuResetTimer) {
    window.clearTimeout(suppressContextMenuResetTimer)
    suppressContextMenuResetTimer = 0
  }
}

function onMenuSelect(id) {
  const node = menu.value?.node ?? null
  closeContextMenu()
  dispatchFileMenuAction(id, node, {
    onFindFile: () => void focusSearch(),
    onNewFile: (target) => void startCreate('file', target),
    onNewFolder: (target) => void startCreate('directory', target),
    onImportFile: (target) => fileActions.runImport('file', importTargetPathFor(target)),
    onImportFolder: (target) => fileActions.runImport('folder', importTargetPathFor(target)),
    onMeta: (target) => fileActions.beginEditMeta(target),
    onOpenUrl: (target) => openProblem(target),
    onToggleSolved: (target) => toggleSolved(target),
    onExport: (target) =>
      fileActions.requestExport(target?.id ?? 'root', { useMultiSelection: false }),
    onRename: (target) => void startRename(target),
    onMoveTo: (target) => openMovePicker(target),
    onDelete: (target) => fileActions.requestDelete(target.id, { useMultiSelection: false }),
  })
}

const moveDestinations = computed(() => collectMoveDestinations(moveTargetNode.value))
const moveSelectedDest = computed(() => {
  const dest = moveDestinations.value.find((item) => item.id === moveSelectedId.value)
  return dest && !dest.disabled ? dest : null
})

function openMovePicker(node) {
  if (!node) return
  closeContextMenu()
  moveSelectedId.value = null
  moveTargetNode.value = node
}

function closeMovePicker() {
  moveTargetNode.value = null
  moveSelectedId.value = null
}

function selectMoveDestination(dest) {
  if (!dest || dest.disabled) return
  moveSelectedId.value = dest.id
}

async function confirmMoveDestination() {
  const node = moveTargetNode.value
  const dest = moveSelectedDest.value
  if (!node || !dest) return
  const ok = await fileActions.moveNodeToDirectory(node, dest.path, dest.id)
  if (ok) closeMovePicker()
}

// ------------------------------------------------------------ 长按与点击手势

let longPressTimer = 0
let longPressStart = null
let suppressNextRowClick = false
let suppressClickResetTimer = 0
let suppressNextContextMenu = false
let suppressContextMenuResetTimer = 0

function clearLongPressTimer() {
  if (longPressTimer) {
    window.clearTimeout(longPressTimer)
    longPressTimer = 0
  }
  longPressStart = null
  pressingId.value = null
}

function scheduleClickSuppressionReset() {
  if (suppressClickResetTimer) window.clearTimeout(suppressClickResetTimer)
  suppressClickResetTimer = window.setTimeout(() => {
    suppressClickResetTimer = 0
    suppressNextRowClick = false
  }, 350)
}

function scheduleContextMenuSuppressionReset(delay = 400) {
  if (suppressContextMenuResetTimer) window.clearTimeout(suppressContextMenuResetTimer)
  suppressContextMenuResetTimer = window.setTimeout(() => {
    suppressContextMenuResetTimer = 0
    suppressNextContextMenu = false
  }, delay)
}

function consumeLongPressSuppression() {
  if (!suppressNextRowClick) return false
  suppressNextRowClick = false
  if (suppressClickResetTimer) {
    window.clearTimeout(suppressClickResetTimer)
    suppressClickResetTimer = 0
  }
  return true
}

function onRowPointerDown(event, row) {
  if (event.pointerType === 'mouse') return
  if (renaming.id === row.id) return
  if (event.target instanceof Element && event.target.closest('button, input')) return
  clearLongPressTimer()
  suppressNextRowClick = false
  suppressNextContextMenu = false
  pressingId.value = row.id
  const startX = event.clientX
  const startY = event.clientY
  longPressStart = { x: startX, y: startY }
  longPressTimer = window.setTimeout(() => {
    longPressTimer = 0
    longPressStart = null
    pressingId.value = null
    suppressNextRowClick = true
    suppressNextContextMenu = true
    scheduleContextMenuSuppressionReset()
    openRowContextMenu(row.node, {
      x: startX,
      y: startY,
      anchorRect: null,
      guardMs: CONTEXT_MENU_OPEN_GUARD_MS,
    })
  }, LONG_PRESS_MS)
}

function onRowPointerMove(event) {
  if (!longPressTimer || !longPressStart) return
  const dx = event.clientX - longPressStart.x
  const dy = event.clientY - longPressStart.y
  if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_TOLERANCE) {
    clearLongPressTimer()
  }
}

function onRowPointerUpOrCancel() {
  clearLongPressTimer()
  if (suppressNextRowClick) scheduleClickSuppressionReset()
  if (suppressNextContextMenu) scheduleContextMenuSuppressionReset(120)
}

function onRowContextMenu(event, row) {
  if (renaming.id === row.id) return
  if (event.target instanceof Element && event.target.closest('input, button')) return
  event.preventDefault()
  event.stopPropagation()
  if (suppressNextContextMenu) {
    suppressNextContextMenu = false
    if (suppressContextMenuResetTimer) {
      window.clearTimeout(suppressContextMenuResetTimer)
      suppressContextMenuResetTimer = 0
    }
    return
  }
  clearLongPressTimer()
  suppressNextRowClick = true
  scheduleClickSuppressionReset()
  const hasCoords = Boolean(event.clientX || event.clientY)
  const rect =
    !hasCoords && event.currentTarget instanceof Element
      ? event.currentTarget.getBoundingClientRect()
      : null
  openRowContextMenu(row.node, {
    x: hasCoords ? event.clientX : Math.round((rect?.left ?? 16) + 24),
    y: hasCoords ? event.clientY : Math.round(rect?.bottom ?? 80),
    anchorRect: rect
      ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
      : null,
    guardMs: 0,
  })
}

function onListScroll() {
  clearLongPressTimer()
  if (menu.value) closeContextMenu()
}

function onRowClick(row) {
  if (consumeLongPressSuppression()) return
  if (renaming.id === row.id) return
  if (row.isDir) {
    selectNode(row.id)
    toggleExpand(row.id)
    return
  }
  void openAndEnterEditor(row.node)
}

// ------------------------------------------------------------ 顶栏动作

function toggleCreateMenu() {
  if (menu.value && !menu.value.node) {
    closeContextMenu()
    return
  }
  closeContextMenu()
  if (creating.active) cancelCreate()
  if (renaming.id) cancelRename()
  const rect = createBtnRef.value?.getBoundingClientRect?.() ?? null
  const anchorRect = rect
    ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    : null
  menu.value = {
    x: rect ? rect.right : 16,
    y: rect ? rect.bottom : 56,
    anchorRect: null,
    policy: anchorRect
      ? {
          preset: 'element-y',
          x: anchorRect.right,
          align: 'right',
          anchorRect,
        }
      : null,
    guardMs: 0,
    node: null,
    items: buildFileMenuItems(null, {
      hideShortcuts: true,
      includeFindFile: false,
    }),
  }
}

function onOpenCloudSettings() {
  closeContextMenu()
  openMobileOverlay('settings', 'cloud')
  emit('open-settings', 'cloud')
}

function onOpenMore() {
  closeContextMenu()
  openMobileOverlay('more')
  emit('open-more')
}

function onResumeSession() {
  enterMobileEditor()
  emit('enter-editor')
}

function onPrimaryCapsuleClick() {
  if (hasCodeTabs.value) {
    onResumeSession()
    return
  }
  void startCreate('file')
}

async function onInstallApp() {
  await install()
}

function onDismissInstall() {
  installDismissed.value = true
}

// ------------------------------------------------------------ 返回栈消费

const stopBackCreate = watchBackLayer(
  () => creating.active,
  () => cancelCreate(),
  { priority: BACK_LAYER_PRIORITY.DEFAULT },
)

const stopBackRename = watchBackLayer(
  () => Boolean(renaming.id),
  () => cancelRename(),
  { priority: BACK_LAYER_PRIORITY.DEFAULT },
)

const stopBackSearch = watchBackLayer(
  () => searchOpen.value,
  () => closeSearch(),
  { priority: BACK_LAYER_PRIORITY.DEFAULT },
)

onBeforeUnmount(() => {
  clearLongPressTimer()
  if (suppressClickResetTimer) window.clearTimeout(suppressClickResetTimer)
  if (suppressContextMenuResetTimer) window.clearTimeout(suppressContextMenuResetTimer)
  stopBackCreate()
  stopBackRename()
  stopBackSearch()
})

// ------------------------------------------------------------ 左滑跟手进入代码区手势

const HUB_SWIPE_ACTIVATE_PX = 10
const HUB_SWIPE_COMMIT_RATIO = 0.24
const HUB_SWIPE_VELOCITY_THRESHOLD = -0.32
const HUB_SWIPE_DOMINANCE_RATIO = 1.4
const hubReduceMotion =
  typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
let hubSwipeSource = ''
let hubSwipeStartX = null
let hubSwipeStartY = null
let hubSwipeLastX = null
let hubSwipeLastTime = 0
let hubSwipeVelX = 0
let hubSwipeLastDx = 0
let hubSwipeLastDy = 0
let hubSwipeDragging = false
let hubSwipeAborted = false

function canStartHubSwipe(target) {
  if (!hasCodeTabs.value) return false
  if (
    searchOpen.value ||
    menu.value ||
    moveTargetNode.value ||
    creating.active ||
    Boolean(renaming.id)
  ) {
    return false
  }
  if (target instanceof Element) {
    if (target.closest('input, textarea, select, .mobile-hub__bar, .mobile-hub__fab')) {
      return false
    }
  }
  return true
}

function resetHubSwipe() {
  hubSwipeSource = ''
  hubSwipeStartX = null
  hubSwipeStartY = null
  hubSwipeLastX = null
  hubSwipeLastTime = 0
  hubSwipeVelX = 0
  hubSwipeLastDx = 0
  hubSwipeLastDy = 0
  hubSwipeDragging = false
  hubSwipeAborted = false
}

function hubStageWidth() {
  const w = hubRootRef.value?.clientWidth || window.innerWidth || 390
  return Math.max(260, w)
}

function startHubSwipe(x, y, source, target) {
  if (hubSwipeSource && hubSwipeSource !== source) return
  if (typeof x !== 'number' || typeof y !== 'number') return
  if (!canStartHubSwipe(target)) {
    resetHubSwipe()
    return
  }
  hubSwipeSource = source
  hubSwipeStartX = x
  hubSwipeStartY = y
  hubSwipeLastX = x
  hubSwipeLastTime = performance.now()
  hubSwipeVelX = 0
  hubSwipeLastDx = 0
  hubSwipeLastDy = 0
  hubSwipeDragging = false
  hubSwipeAborted = false
}

function moveHubSwipe(x, y, source) {
  if (hubSwipeSource !== source || hubSwipeAborted) return
  if (typeof x !== 'number' || typeof y !== 'number') return
  const now = performance.now()
  const dt = now - hubSwipeLastTime
  if (dt > 4 && typeof hubSwipeLastX === 'number') {
    const instV = (x - hubSwipeLastX) / dt
    hubSwipeVelX = hubSwipeVelX * 0.4 + instV * 0.6
    hubSwipeLastX = x
    hubSwipeLastTime = now
  }
  const dx = x - hubSwipeStartX
  const dy = y - hubSwipeStartY
  hubSwipeLastDx = dx
  hubSwipeLastDy = dy

  if (!hubSwipeDragging) {
    if (dx > 10 || (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.1)) {
      hubSwipeAborted = true
      return
    }
    if (dx < -HUB_SWIPE_ACTIVATE_PX && Math.abs(dx) > Math.abs(dy) * HUB_SWIPE_DOMINANCE_RATIO) {
      hubSwipeDragging = true
      clearLongPressTimer()
      suppressNextRowClick = true
      scheduleClickSuppressionReset()
    }
  }

  if (hubSwipeDragging) {
    const reveal = Math.max(0, Math.min(1, (-dx - HUB_SWIPE_ACTIVATE_PX) / hubStageWidth()))
    updateMobileStageDrag(reveal)
  }
}

function endHubSwipe(x, y, source, cancelled = false) {
  if (hubSwipeSource !== source) return
  const wasDragging = hubSwipeDragging
  const aborted = hubSwipeAborted || cancelled
  const dx = typeof x === 'number' && !Number.isNaN(x) ? x - hubSwipeStartX : hubSwipeLastDx
  const dy = typeof y === 'number' && !Number.isNaN(y) ? y - hubSwipeStartY : hubSwipeLastDy
  const velX = hubSwipeVelX
  resetHubSwipe()

  const canEnter =
    !aborted &&
    hasCodeTabs.value &&
    !searchOpen.value &&
    !menu.value &&
    !moveTargetNode.value &&
    !creating.active &&
    !renaming.id

  if (!wasDragging) {
    if (
      canEnter &&
      dx < -52 &&
      Math.abs(dx) > Math.abs(dy) * HUB_SWIPE_DOMINANCE_RATIO
    ) {
      clearLongPressTimer()
      suppressNextRowClick = true
      scheduleClickSuppressionReset()
      onResumeSession()
    }
    return
  }

  const reveal = Math.max(0, Math.min(1, (-dx - HUB_SWIPE_ACTIVATE_PX) / hubStageWidth()))
  const commit =
    canEnter &&
    (reveal >= HUB_SWIPE_COMMIT_RATIO || (velX < HUB_SWIPE_VELOCITY_THRESHOLD && dx < -36))

  if (commit) {
    clearLongPressTimer()
    suppressNextRowClick = true
    scheduleClickSuppressionReset()
  }
  finishMobileStageDrag(commit ? 'editor' : 'hub', {
    reducedMotion: Boolean(hubReduceMotion?.matches),
  })
}

function onHubPointerDown(event) {
  if (event.pointerType !== 'pen') return
  startHubSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`, event.target)
}

function onHubPointerMove(event) {
  if (event.pointerType !== 'pen') return
  moveHubSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`)
}

function onHubPointerUp(event) {
  if (event.pointerType !== 'pen') return
  endHubSwipe(event.clientX, event.clientY, `p:${event.pointerId ?? '0'}`, false)
}

function onHubPointerCancel(event) {
  if (event.pointerType !== 'pen') return
  endHubSwipe(null, null, `p:${event.pointerId ?? '0'}`, true)
}

function onHubTouchStart(event) {
  if ((event.touches?.length ?? 0) > 1) {
    hubSwipeAborted = true
    if (hubSwipeDragging) {
      hubSwipeDragging = false
      resetHubSwipe()
      finishMobileStageDrag('hub', { reducedMotion: Boolean(hubReduceMotion?.matches) })
    }
    return
  }
  const touch = event.touches?.[0]
  if (!touch) return
  startHubSwipe(touch.clientX, touch.clientY, 'touch', event.target)
}

function onHubTouchMove(event) {
  if ((event.touches?.length ?? 0) > 1) {
    hubSwipeAborted = true
    if (hubSwipeDragging) {
      resetHubSwipe()
      finishMobileStageDrag('hub', { reducedMotion: Boolean(hubReduceMotion?.matches) })
    }
    return
  }
  const touch = event.touches?.[0]
  if (!touch) return
  moveHubSwipe(touch.clientX, touch.clientY, 'touch')
}

function onHubTouchEnd(event) {
  const touch = event.changedTouches?.[0]
  endHubSwipe(touch?.clientX, touch?.clientY, 'touch', false)
}

function onHubTouchCancel() {
  endHubSwipe(null, null, 'touch', true)
}

const hubRootRef = ref(null)

defineExpose({
  startCreate,
  focusSearch,
})
</script>

<template>
  <section
    ref="hubRootRef"
    class="mobile-hub"
    :aria-label="t('app.mobile.hubTitle')"
    @pointerdown="onHubPointerDown"
    @pointermove="onHubPointerMove"
    @pointerup="onHubPointerUp"
    @pointercancel="onHubPointerCancel"
    @touchstart.passive="onHubTouchStart"
    @touchmove.passive="onHubTouchMove"
    @touchend="onHubTouchEnd"
    @touchcancel="onHubTouchCancel"
  >
    <!-- 1. 唯一全宽悬浮顶栏（含安全区/挖孔避让 + 底部模糊透出） -->
    <header class="mobile-hub__bar">
      <div class="mobile-hub__bar-backdrop" aria-hidden="true">
        <div class="mobile-hub__bar-blur"></div>
        <div class="mobile-hub__bar-tint"></div>
      </div>

      <div class="mobile-hub__bar-row">
        <div class="mobile-hub__brand" role="img" :aria-label="t('app.mobile.hubTitle')">
        <svg
          class="mobile-hub__logo"
          viewBox="14 14 100 100"
          width="28"
          height="28"
          fill="none"
          aria-hidden="true"
        >
          <g
            class="mobile-hub__logo-ink mobile-hub__logo-ink--dark"
            fill="currentColor"
            stroke="currentColor"
            stroke-width="0.25"
            stroke-linejoin="round"
          >
            <polygon points="76.5,17.5 70,24 65.5,34.3 69,34 74.5,28.5" fill-opacity="0.62" stroke-opacity="0.62" />
            <polygon points="76.5,17.5 82,24 74.5,28.5 73.5,36.4 69,34" fill-opacity="0.38" stroke-opacity="0.38" />
            <polygon points="43,36 67,45 54,52" fill-opacity="0.78" stroke-opacity="0.78" />
            <polygon points="31,47 43,36 54,52" fill-opacity="0.56" stroke-opacity="0.56" />
            <polygon points="28,57 31,47 54,52 45,62 33,63" fill-opacity="0.45" stroke-opacity="0.45" />
            <polygon points="45,62 54,52 62,65" fill-opacity="0.56" stroke-opacity="0.56" />
            <polygon points="43,36 69,34 67,45" fill-opacity="0.45" stroke-opacity="0.45" />
            <polygon points="54,52 67,45 76,58 62,65" fill-opacity="0.5" stroke-opacity="0.5" />
            <polygon points="62,65 76,58 79,71" fill-opacity="0.38" stroke-opacity="0.38" />
            <polygon points="69,34 84,42 76,58 67,45" fill-opacity="0.45" stroke-opacity="0.45" />
            <polygon points="84,42 94,50 89,61 76,58" fill-opacity="0.34" stroke-opacity="0.34" />
            <polygon points="94,50 99,65 96,74 89,61" fill-opacity="0.3" stroke-opacity="0.3" />
            <polygon points="76,58 89,61 96,74 79,71" fill-opacity="0.26" stroke-opacity="0.26" />
            <polygon points="35,62.8 45,62 44,91 32,85" fill-opacity="0.48" stroke-opacity="0.48" />
            <polygon points="45,62 62,65 59,82" fill-opacity="0.72" stroke-opacity="0.72" />
            <polygon points="62,65 79,71 59,82" fill-opacity="0.59" stroke-opacity="0.59" />
            <polygon points="45,62 59,82 44,91" fill-opacity="0.62" stroke-opacity="0.62" />
            <polygon points="44,91 59,82 69,96" fill-opacity="0.45" stroke-opacity="0.45" />
            <polygon points="59,82 79,71 69,96" fill-opacity="0.38" stroke-opacity="0.38" />
            <polygon points="79,71 90,73 82,96 69,96" fill-opacity="0.3" stroke-opacity="0.3" />
            <polygon points="32,85 44,91 52,110 38,95" fill-opacity="0.38" stroke-opacity="0.38" />
            <polygon points="44,91 69,96 52,110" fill-opacity="0.34" stroke-opacity="0.34" />
            <polygon points="52,110 69,96 82,96 72,104" fill-opacity="0.26" stroke-opacity="0.26" />
          </g>
          <g
            class="mobile-hub__logo-ink mobile-hub__logo-ink--light"
            fill="currentColor"
            stroke="currentColor"
            stroke-width="0.25"
            stroke-linejoin="round"
          >
            <polygon points="76.5,17.5 70,24 65.5,34.3 69,34 74.5,28.5" fill-opacity="0.26" stroke-opacity="0.26" />
            <polygon points="76.5,17.5 82,24 74.5,28.5 73.5,36.4 69,34" fill-opacity="0.7" stroke-opacity="0.7" />
            <polygon points="43,36 67,45 54,52" fill-opacity="0.26" stroke-opacity="0.26" />
            <polygon points="31,47 43,36 54,52" fill-opacity="0.5" stroke-opacity="0.5" />
            <polygon points="28,57 31,47 54,52 45,62 33,63" fill-opacity="0.56" stroke-opacity="0.56" />
            <polygon points="45,62 54,52 62,65" fill-opacity="0.5" stroke-opacity="0.5" />
            <polygon points="43,36 69,34 67,45" fill-opacity="0.56" stroke-opacity="0.56" />
            <polygon points="54,52 67,45 76,58 62,65" fill-opacity="0.5" stroke-opacity="0.5" />
            <polygon points="62,65 76,58 79,71" fill-opacity="0.7" stroke-opacity="0.7" />
            <polygon points="69,34 84,42 76,58 67,45" fill-opacity="0.56" stroke-opacity="0.56" />
            <polygon points="84,42 94,50 89,61 76,58" fill-opacity="0.7" stroke-opacity="0.7" />
            <polygon points="94,50 99,65 96,74 89,61" fill-opacity="0.74" stroke-opacity="0.74" />
            <polygon points="76,58 89,61 96,74 79,71" fill-opacity="0.74" stroke-opacity="0.74" />
            <polygon points="35,62.8 45,62 44,91 32,85" fill-opacity="0.56" stroke-opacity="0.56" />
            <polygon points="45,62 62,65 59,82" fill-opacity="0.3" stroke-opacity="0.3" />
            <polygon points="62,65 79,71 59,82" fill-opacity="0.44" stroke-opacity="0.44" />
            <polygon points="45,62 59,82 44,91" fill-opacity="0.34" stroke-opacity="0.34" />
            <polygon points="44,91 59,82 69,96" fill-opacity="0.56" stroke-opacity="0.56" />
            <polygon points="59,82 79,71 69,96" fill-opacity="0.66" stroke-opacity="0.66" />
            <polygon points="79,71 90,73 82,96 69,96" fill-opacity="0.74" stroke-opacity="0.74" />
            <polygon points="32,85 44,91 52,110 38,95" fill-opacity="0.66" stroke-opacity="0.66" />
            <polygon points="44,91 69,96 52,110" fill-opacity="0.7" stroke-opacity="0.7" />
            <polygon points="52,110 69,96 82,96 72,104" fill-opacity="0.74" stroke-opacity="0.74" />
          </g>
        </svg>
      </div>

      <div class="mobile-hub__actions">
        <div class="mobile-hub__create-wrap">
          <button
            ref="createBtnRef"
            type="button"
            class="mobile-hub__icon-btn"
            :class="{ 'is-active': Boolean(menu && !menu.node) }"
            :aria-label="t('app.mobile.newItem')"
            :title="t('app.mobile.newItem')"
            aria-haspopup="menu"
            :aria-expanded="Boolean(menu && !menu.node)"
            @click="toggleCreateMenu"
          >
            <AppIcon name="plus" :size="20" :stroke-width="2.25" />
          </button>
        </div>

        <button
          type="button"
          class="mobile-hub__icon-btn mobile-hub__cloud-btn"
          :class="{ 'is-bound': cloudBound }"
          :aria-label="cloudAriaLabel"
          :title="cloudAriaLabel"
          @click="onOpenCloudSettings"
        >
          <AppIcon name="cloud" :size="20" :stroke-width="2.25" class="mobile-hub__cloud-icon" />
          <span
            class="mobile-hub__cloud-dot"
            :class="{ 'is-bound': cloudBound }"
            aria-hidden="true"
          ></span>
        </button>

        <button
          type="button"
          class="mobile-hub__icon-btn"
          :aria-label="t('app.mobile.globalSettings')"
          :title="t('app.mobile.globalSettings')"
          @click="onOpenMore"
        >
          <AppIcon name="gear" :size="20" :stroke-width="2.25" />
        </button>
      </div>
      </div>
    </header>

    <!-- 2. PWA 未安装横幅（Edge-to-Edge 横条） -->
    <aside
      v-if="showInstallBanner"
      class="mobile-hub__install"
      :aria-label="t('app.mobile.installBannerTitle')"
    >
      <div class="mobile-hub__install-main">
        <span class="mobile-hub__install-icon" aria-hidden="true">
          <AppIcon name="install" :size="16" />
        </span>
        <div class="mobile-hub__install-copy">
          <div class="mobile-hub__install-title">{{ t('app.mobile.installBannerTitle') }}</div>
          <div class="mobile-hub__install-desc">{{ t('app.mobile.installBannerDesc') }}</div>
        </div>
      </div>

      <div class="mobile-hub__install-actions">
        <button
          type="button"
          class="mobile-hub__install-btn mobile-hub__install-btn--dismiss"
          @click="onDismissInstall"
        >
          {{ t('app.mobile.installBannerDismiss') }}
        </button>
        <button
          type="button"
          class="mobile-hub__install-btn mobile-hub__install-btn--primary"
          @click="onInstallApp"
        >
          {{ t('app.mobile.installBannerAction') }}
        </button>
      </div>
    </aside>

    <!-- 4. 全宽原生文件列表 -->
    <div
      class="mobile-hub__list"
      :class="{ 'has-install-banner': showInstallBanner }"
      role="tree"
      :aria-label="t('app.sidebar.explorer')"
      @scroll.passive="onListScroll"
    >
      <!-- 根目录行内新建 -->
      <template v-if="creating.active && creating.targetId === 'root'">
        <div
          class="mobile-hub__inline-row"
          :class="{ 'is-dir': creating.type !== 'file' }"
          :style="{ '--depth': 0 }"
        >
          <AppIcon
            v-if="creating.type === 'file'"
            name="file"
            :size="17"
            class="mobile-hub__row-icon"
          />
          <input
            ref="createInputRef"
            v-model="creating.value"
            type="text"
            class="mobile-hub__inline-input"
            enterkeyhint="done"
            autocomplete="off"
            spellcheck="false"
            :placeholder="creating.type === 'file' ? 'new.cpp' : t('explorer.menu.newFolder')"
            @keydown="onCreateKeydown"
          />
          <div class="mobile-hub__inline-btns">
            <button
              type="button"
              class="mobile-hub__inline-btn mobile-hub__inline-btn--ok"
              :aria-label="t('app.save')"
              @pointerdown.prevent
              @mousedown.prevent
              @click.stop="commitCreate"
            >
              <AppIcon name="check" :size="15" />
            </button>
            <button
              type="button"
              class="mobile-hub__inline-btn"
              :aria-label="t('app.cancel')"
              @pointerdown.prevent
              @mousedown.prevent
              @click.stop="cancelCreate"
            >
              <AppIcon name="close" :size="15" />
            </button>
          </div>
        </div>
        <p v-if="creating.error" class="mobile-hub__inline-error" :style="{ '--depth': 0 }">
          {{ creating.error }}
        </p>
      </template>

      <template v-if="displayRows.length">
        <template v-for="row in displayRows" :key="row.id">
          <div
            class="mobile-hub__row"
            :class="{
              'is-dir': row.isDir,
              'is-active': !row.isDir && workspace.activeId === row.id,
              'is-pressing': pressingId === row.id,
              'is-renaming': renaming.id === row.id,
              'has-path': isSearching && row.parentPath !== '/',
            }"
            :style="{ '--depth': isSearching ? 0 : row.depth }"
            :data-hub-id="row.id"
            role="treeitem"
            :aria-selected="!row.isDir && workspace.activeId === row.id"
            :aria-expanded="row.isDir ? row.expanded : undefined"
            @click="onRowClick(row)"
            @contextmenu="onRowContextMenu($event, row)"
            @pointerdown="onRowPointerDown($event, row)"
            @pointermove="onRowPointerMove"
            @pointerup="onRowPointerUpOrCancel"
            @pointercancel="onRowPointerUpOrCancel"
          >
            <div class="mobile-hub__row-main">
              <span v-if="row.isDir" class="mobile-hub__row-arrow" aria-hidden="true">
                <AppIcon
                  name="chevron"
                  :size="15"
                  class="mobile-hub__arrow-icon"
                  :class="{ 'is-expanded': row.expanded }"
                />
              </span>

              <AppIcon
                v-if="!row.isDir"
                :name="fileIconName(row.node.name)"
                :size="17"
                class="mobile-hub__row-icon"
                :class="`is-${fileIconName(row.node.name)}`"
              />

              <template v-if="renaming.id === row.id">
                <input
                  ref="renameInputRef"
                  v-model="renaming.value"
                  type="text"
                  class="mobile-hub__inline-input"
                  enterkeyhint="done"
                  autocomplete="off"
                  spellcheck="false"
                  @click.stop
                  @keydown="onRenameKeydown"
                />
                <div class="mobile-hub__inline-btns" @click.stop>
                  <button
                    type="button"
                    class="mobile-hub__inline-btn mobile-hub__inline-btn--ok"
                    :aria-label="t('app.save')"
                    @pointerdown.prevent
                    @mousedown.prevent
                    @click.stop="commitRename"
                  >
                    <AppIcon name="check" :size="15" />
                  </button>
                  <button
                    type="button"
                    class="mobile-hub__inline-btn"
                    :aria-label="t('app.cancel')"
                    @pointerdown.prevent
                    @mousedown.prevent
                    @click.stop="cancelRename"
                  >
                    <AppIcon name="close" :size="15" />
                  </button>
                </div>
              </template>

              <template v-else>
                <span class="mobile-hub__row-text">
                  <span class="mobile-hub__row-name">{{ row.node.name }}</span>
                  <span
                    v-if="isSearching && row.parentPath !== '/'"
                    class="mobile-hub__row-path"
                  >
                    {{ row.parentPath }}
                  </span>
                </span>

                <AppIcon
                  v-if="!row.isDir && isSolvedNode(row.node)"
                  name="check"
                  :size="12"
                  class="mobile-hub__row-solved"
                  aria-hidden="true"
                />
                <span
                  v-if="!row.isDir && modelManager.isDirty(row.id)"
                  class="mobile-hub__row-dirty"
                  :title="t('app.tabs.dirty')"
                  :aria-label="t('app.tabs.dirty')"
                ></span>
              </template>
            </div>
          </div>

          <p
            v-if="renaming.id === row.id && renaming.error"
            class="mobile-hub__inline-error"
            :style="{ '--depth': isSearching ? 0 : row.depth }"
          >
            {{ renaming.error }}
          </p>

          <!-- 目录内行内新建 -->
          <template v-if="creating.active && creating.targetId === row.id">
            <div
              class="mobile-hub__inline-row"
              :class="{ 'is-dir': creating.type !== 'file' }"
              :style="{ '--depth': creating.depth }"
            >
              <AppIcon
                v-if="creating.type === 'file'"
                name="file"
                :size="17"
                class="mobile-hub__row-icon"
              />
              <input
                ref="createInputRef"
                v-model="creating.value"
                type="text"
                class="mobile-hub__inline-input"
                enterkeyhint="done"
                autocomplete="off"
                spellcheck="false"
                :placeholder="creating.type === 'file' ? 'new.cpp' : t('explorer.menu.newFolder')"
                @keydown="onCreateKeydown"
              />
              <div class="mobile-hub__inline-btns">
                <button
                  type="button"
                  class="mobile-hub__inline-btn mobile-hub__inline-btn--ok"
                  :aria-label="t('app.save')"
                  @pointerdown.prevent
                  @mousedown.prevent
                  @click.stop="commitCreate"
                >
                  <AppIcon name="check" :size="15" />
                </button>
                <button
                  type="button"
                  class="mobile-hub__inline-btn"
                  :aria-label="t('app.cancel')"
                  @pointerdown.prevent
                  @mousedown.prevent
                  @click.stop="cancelCreate"
                >
                  <AppIcon name="close" :size="15" />
                </button>
              </div>
            </div>
            <p
              v-if="creating.error"
              class="mobile-hub__inline-error"
              :style="{ '--depth': creating.depth }"
            >
              {{ creating.error }}
            </p>
          </template>

          <!-- 已展开空目录提示 -->
          <div
            v-if="
              !isSearching &&
              row.isDir &&
              row.expanded &&
              !row.node.children?.length &&
              !(creating.active && creating.targetId === row.id)
            "
            class="mobile-hub__empty-dir"
            :style="{ '--depth': row.depth + 1 }"
          >
            {{ t('app.mobile.emptyDir') }}
          </div>
        </template>
      </template>

      <div v-else-if="!creating.active" class="mobile-hub__empty">
        <p class="mobile-hub__empty-text">
          {{ isSearching ? t('explorer.search.noResults') : t('explorer.emptyTree') }}
        </p>
        <button
          v-if="!isSearching"
          type="button"
          class="mobile-hub__empty-btn"
          @click="startCreate('file')"
        >
          <AppIcon name="file-plus" :size="15" />
          <span>{{ t('app.mobile.newFile') }}</span>
        </button>
      </div>
    </div>

    <!-- 4. 底部向上羽化渐变遮罩 + 悬浮双胶囊（左大胶囊 + 右小圆） -->
    <div
      class="mobile-hub__bottom-fade"
      :class="{ 'is-keyboard-up': keyboardUp }"
      aria-hidden="true"
    ></div>

    <div class="mobile-hub__fab" :class="{ 'is-keyboard-up': keyboardUp }">
      <div
        v-if="searchOpen"
        class="mobile-hub__fab-pill mobile-hub__fab-search"
      >
        <AppIcon name="search" :size="18" :stroke-width="2.2" class="mobile-hub__fab-search-icon" />
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          type="text"
          enterkeyhint="search"
          class="mobile-hub__fab-input"
          :placeholder="t('app.mobile.searchPlaceholder')"
          :aria-label="t('app.mobile.searchFiles')"
          autocomplete="off"
          spellcheck="false"
          @keydown="onSearchKeydown"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="mobile-hub__fab-clear"
          :aria-label="t('app.mobile.close')"
          @mousedown.prevent
          @click="clearSearchQuery"
        >
          <AppIcon name="close" :size="14" />
        </button>
      </div>

      <button
        v-else
        type="button"
        class="mobile-hub__fab-pill mobile-hub__fab-main"
        :class="{ 'is-empty': !hasCodeTabs }"
        :aria-label="
          hasCodeTabs
            ? `${t('app.mobile.activeSessionLabel')}: ${activeSessionName} · ${t('app.mobile.activeSession')}`
            : t('app.mobile.newFile')
        "
        @click="onPrimaryCapsuleClick"
      >
        <template v-if="hasCodeTabs">
          <span class="mobile-hub__fab-file">
            <AppIcon
              :name="activeSessionIcon"
              :size="16"
              class="mobile-hub__fab-icon"
              :class="`is-${activeSessionIcon}`"
            />
            <span class="mobile-hub__fab-name">{{ activeSessionName }}</span>
            <AppIcon
              v-if="activeSessionSolved"
              name="check"
              :size="12"
              class="mobile-hub__fab-solved"
              aria-hidden="true"
            />
            <span
              v-if="activeSessionDirty"
              class="mobile-hub__fab-dirty"
              :title="t('app.tabs.dirty')"
              :aria-label="t('app.tabs.dirty')"
            ></span>
          </span>
          <AppIcon name="chevron" :size="16" :stroke-width="2.25" class="mobile-hub__fab-arrow" aria-hidden="true" />
        </template>

        <template v-else>
          <span class="mobile-hub__fab-file">
            <AppIcon name="plus" :size="18" :stroke-width="2.25" class="mobile-hub__fab-plus" aria-hidden="true" />
            <span class="mobile-hub__fab-name">{{ t('app.mobile.newFile') }}</span>
          </span>
        </template>
      </button>

      <button
        type="button"
        class="mobile-hub__fab-pill mobile-hub__fab-action"
        :class="{ 'is-search': searchOpen }"
        :aria-label="searchOpen ? t('app.mobile.close') : t('app.mobile.searchFiles')"
        :title="searchOpen ? t('app.mobile.close') : t('app.mobile.searchFiles')"
        :aria-expanded="searchOpen"
        @click="toggleSearch"
      >
        <AppIcon :name="searchOpen ? 'close' : 'search'" :size="20" :stroke-width="2.25" />
      </button>
    </div>

    <!-- 6. 共用就近上下文菜单 -->
    <ContextMenu
      v-if="menu"
      :x="menu.x"
      :y="menu.y"
      :anchor-rect="menu.anchorRect"
      :policy="menu.policy"
      :items="menu.items"
      :open-guard-ms="menu.guardMs"
      @select="onMenuSelect"
      @close="closeContextMenu"
    />

    <!-- 7. 移动到目录选择器 -->
    <AppDialog
      v-if="moveTargetNode"
      icon="folder"
      size="sm"
      :title="t('explorer.workbench.moveTitle')"
      @close="closeMovePicker"
    >
      <template #subtitle>
        <span class="mobile-hub__move-subtitle">{{ moveTargetNode.path }}</span>
      </template>

      <div
        class="mobile-hub__move-list"
        role="listbox"
        :aria-label="t('explorer.workbench.moveTitle')"
      >
        <button
          v-for="dest in moveDestinations"
          :key="dest.id"
          type="button"
          class="mobile-hub__move-item"
          :class="{ 'is-selected': moveSelectedId === dest.id }"
          :style="{ '--depth': dest.depth }"
          :disabled="dest.disabled"
          role="option"
          :aria-selected="moveSelectedId === dest.id"
          @click="selectMoveDestination(dest)"
        >
          <AppIcon name="folder" :size="15" class="mobile-hub__move-icon" />
          <span class="mobile-hub__move-name">{{ dest.name }}</span>
          <span v-if="dest.isCurrent" class="mobile-hub__move-current">
            {{ t('explorer.workbench.moveCurrent') }}
          </span>
        </button>
        <p v-if="!moveDestinations.length" class="mobile-hub__move-empty">
          {{ t('explorer.workbench.moveEmpty') }}
        </p>
      </div>

      <template #footer>
        <button type="button" class="app-dialog__btn" @click="closeMovePicker">
          {{ t('app.cancel') }}
        </button>
        <button
          type="button"
          class="app-dialog__btn app-dialog__btn--primary"
          :disabled="!moveSelectedDest"
          @click="confirmMoveDestination"
        >
          {{ t('explorer.workbench.moveConfirm') }}
        </button>
      </template>
    </AppDialog>

    <!-- 8. 删除确认等通用弹窗 -->
    <FileActionDialogs :actions="fileActions" />
  </section>
</template>

<style scoped>
.mobile-hub {
  --hub-bg: var(--bg-panel);
  --hub-fab-bg: color-mix(
    in srgb,
    color-mix(in srgb, var(--bg-control) 82%, var(--bg-panel)) 94%,
    transparent
  );
  --hub-fab-bg-active: color-mix(in srgb, var(--bg-control-hover) 96%, transparent);
  --hub-fab-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  gap: 0;
  padding: 0;
  background: var(--hub-bg);
  overflow: hidden;
  box-sizing: border-box;
}

html[data-scheme='light'] .mobile-hub {
  --hub-fab-bg: color-mix(in srgb, var(--bg-raised) 96%, transparent);
  --hub-fab-bg-active: color-mix(in srgb, var(--bg-control) 94%, transparent);
  --hub-fab-shadow: 0 3px 12px rgba(0, 0, 0, 0.08);
}

/* ---- 唯一全宽悬浮顶栏（含安全区/挖孔避让与毛玻璃模糊透出） ---- */

.mobile-hub__bar {
  --mobile-header-bg: var(--bg-panel);
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 6;
  width: 100%;
  height: calc(56px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
  padding:
    var(--mobile-safe-top, env(safe-area-inset-top, 0px))
    max(8px, env(safe-area-inset-right, 0px))
    0
    max(16px, env(safe-area-inset-left, 0px));
  box-sizing: border-box;
  background: transparent;
  border-bottom: none;
  border-radius: 0;
  pointer-events: none;
}

.mobile-hub__bar-backdrop {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: calc(62px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
  z-index: 0;
  pointer-events: none;
}

.mobile-hub__bar-blur,
.mobile-hub__bar-tint {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.mobile-hub__bar-blur {
  backdrop-filter: blur(14px);
  -webkit-mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 50%, rgba(0, 0, 0, 0) 100%);
  mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 50%, rgba(0, 0, 0, 0) 100%);
}

.mobile-hub__bar-tint {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--mobile-header-bg) 64%, transparent) 0%,
    color-mix(in srgb, var(--mobile-header-bg) 36%, transparent) 58%,
    color-mix(in srgb, var(--mobile-header-bg) 0%, transparent) 100%
  );
}

.mobile-hub__bar-row {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 56px;
  pointer-events: none;
}

.mobile-hub__brand {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  flex: 0 0 auto;
  height: 28px;
  /* 跟随各主题自身弱对比墨色再向面板底色退让一档，深/浅主题下都保持克制、不抢右侧操作按钮焦点 */
  color: color-mix(in srgb, var(--text-faint) 76%, var(--bg-panel));
  user-select: none;
  -webkit-user-select: none;
}

.mobile-hub__logo {
  display: block;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
}

.mobile-hub__logo-ink--light {
  display: none;
}

:root[data-scheme='light'] .mobile-hub__logo-ink--dark {
  display: none;
}

:root[data-scheme='light'] .mobile-hub__logo-ink--light {
  display: inline;
}

.mobile-hub__actions {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.mobile-hub__icon-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 40px;
  min-height: 40px;
  width: 40px;
  height: 40px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 140ms var(--ease-fade),
    color 140ms var(--ease-fade);
}

.mobile-hub__icon-btn.is-active {
  background: var(--accent-face-soft);
  color: var(--accent-text, var(--accent));
}

:where(html.is-hoverable) .mobile-hub__icon-btn:hover,
.mobile-hub__icon-btn:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-hub__cloud-btn.is-bound .mobile-hub__cloud-icon {
  color: var(--accent-text, var(--accent));
}

.mobile-hub__cloud-dot {
  position: absolute;
  top: 9px;
  right: 8px;
  width: 5px;
  height: 5px;
  border-radius: 4px;
  background: var(--text-faint);
}

.mobile-hub__cloud-dot.is-bound {
  background: var(--ok);
}

/* ---- 顶栏「+」新建按钮包裹 ---- */

.mobile-hub__create-wrap {
  position: relative;
  display: inline-flex;
}

/* ---- PWA 安装提示横幅（Edge-to-Edge） ---- */

.mobile-hub__install {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin-top: calc(56px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)));
  padding: 14px max(16px, env(safe-area-inset-right, 0px)) 10px max(16px, env(safe-area-inset-left, 0px));
  border-bottom: 1px solid var(--border-hairline);
  border-radius: 0;
  background: var(--bg-panel);
  box-sizing: border-box;
  flex: 0 0 auto;
}

.mobile-hub__install-main {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.mobile-hub__install-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 6px;
  background: var(--accent-face);
  color: var(--accent-text, var(--accent));
}

.mobile-hub__install-copy {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mobile-hub__install-title {
  font-size: var(--font-size-body);
  font-weight: 600;
  line-height: 1.3;
  color: var(--text);
}

.mobile-hub__install-desc {
  font-size: var(--font-size-caption);
  line-height: 1.35;
  color: var(--text-dim);
}

.mobile-hub__install-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.mobile-hub__install-btn {
  min-height: 36px;
  padding: 0 12px;
  border: none;
  border-radius: 6px;
  font: inherit;
  font-size: var(--font-size-caption);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

.mobile-hub__install-btn--dismiss {
  background: transparent;
  color: var(--text-dim);
}

:where(html.is-hoverable) .mobile-hub__install-btn--dismiss:hover,
.mobile-hub__install-btn--dismiss:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-hub__install-btn--primary {
  background: var(--accent);
  color: var(--text-on-accent);
}

:where(html.is-hoverable) .mobile-hub__install-btn--primary:hover,
.mobile-hub__install-btn--primary:active {
  background: var(--accent-hover);
}

/* ---- 全宽原生文件列表（Visual alignment with FileExplorer） ---- */

.mobile-hub__list {
  --hub-row-pad-x: 8px;
  --hub-tree-indent: 10px;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  padding:
    calc(56px + var(--mobile-safe-top, env(safe-area-inset-top, 0px)) + 4px)
    calc(12px + env(safe-area-inset-right, 0px))
    calc(88px + env(safe-area-inset-bottom, 0px))
    calc(12px + env(safe-area-inset-left, 0px));
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  box-sizing: border-box;
}

.mobile-hub__list.has-install-banner {
  padding-top: 10px;
}

.mobile-hub__row {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  height: 36px;
  min-height: 36px;
  padding: 0 var(--hub-row-pad-x) 0 calc(var(--hub-row-pad-x) + var(--depth, 0) * var(--hub-tree-indent));
  background: transparent;
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: pan-y;
  -webkit-tap-highlight-color: transparent;
}

.mobile-hub__row.has-path {
  height: auto;
  min-height: 46px;
  padding-block: 4px;
}

.mobile-hub__row::after {
  content: '';
  position: absolute;
  inset: 1px 0;
  border-radius: 6px;
  background: transparent;
  pointer-events: none;
  z-index: 0;
  transition: background-color 150ms var(--ease-light-in);
}

.mobile-hub__row::before,
.mobile-hub__inline-row::before,
.mobile-hub__empty-dir::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(var(--hub-row-pad-x) + 8px);
  width: calc(var(--depth, 0) * var(--hub-tree-indent));
  background-image: repeating-linear-gradient(
    to right,
    var(--tree-guide) 0 1px,
    transparent 1px 10px
  );
  pointer-events: none;
  z-index: 1;
}

:where(html.is-hoverable) .mobile-hub__row:hover::after {
  background: var(--bg-hover-soft);
}

.mobile-hub__row:active::after,
.mobile-hub__row.is-active::after,
:where(html.is-hoverable) .mobile-hub__row.is-active:hover::after {
  background: var(--bg-hover);
}

.mobile-hub__row.is-pressing::after {
  background: var(--bg-hover);
  transition: background-color 400ms linear;
}

:root[data-scheme='light']:where(html.is-hoverable) .mobile-hub__row:hover::after {
  background: color-mix(in srgb, var(--bg-panel) 97%, black);
}

:root[data-scheme='light'] .mobile-hub__row:active::after,
:root[data-scheme='light'] .mobile-hub__row.is-active::after,
:root[data-scheme='light']:where(html.is-hoverable) .mobile-hub__row.is-active:hover::after,
:root[data-scheme='light'] .mobile-hub__row.is-pressing::after {
  background: color-mix(in srgb, var(--bg-panel) 93%, black);
}

.mobile-hub__row-main {
  position: relative;
  z-index: 2;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  padding: 0;
}

.mobile-hub__row-arrow {
  flex: 0 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  color: var(--text-dim);
}

.mobile-hub__arrow-icon {
  transform: rotate(-90deg);
  transition: transform 140ms var(--ease-motion);
}

.mobile-hub__arrow-icon.is-expanded {
  transform: rotate(0deg);
}

.mobile-hub__row-icon {
  flex: 0 0 auto;
  margin-left: 1px;
  margin-right: 8px;
  color: var(--text-dim);
}

.mobile-hub__row-icon.is-cpp {
  color: var(--icon-cpp);
}

.mobile-hub__row-icon.is-python {
  color: var(--icon-python);
}

.mobile-hub__row-icon.is-markdown {
  color: var(--icon-markdown);
}

.mobile-hub__row-text {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.mobile-hub__row.is-dir .mobile-hub__row-text {
  margin-left: 7px;
}

.mobile-hub__row-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 400;
  line-height: 1.3;
  color: var(--text);
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

.mobile-hub__row.is-active .mobile-hub__row-name {
  color: var(--text);
  font-weight: 500;
}

.mobile-hub__row-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono-font);
  font-size: var(--font-size-caption);
  line-height: 1.2;
  color: var(--text-faint);
}

.mobile-hub__row-solved {
  flex: 0 0 auto;
  margin-left: 6px;
  color: var(--ok);
}

.mobile-hub__row-dirty {
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  margin-left: 6px;
  border-radius: 4px;
  background: var(--text-dim);
}

/* ---- 行内新建与重命名 ---- */

.mobile-hub__inline-row {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 38px;
  padding: 3px var(--hub-row-pad-x) 3px calc(var(--hub-row-pad-x) + var(--depth, 0) * var(--hub-tree-indent));
  background: var(--settings-surface);
  box-sizing: border-box;
}

.mobile-hub__inline-row.is-dir .mobile-hub__inline-input {
  margin-left: 23px;
}

.mobile-hub__row.is-dir .mobile-hub__inline-input {
  margin-left: 7px;
}

.mobile-hub__inline-input {
  flex: 1 1 0;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--focus);
  border-radius: 4px;
  background: var(--bg-field);
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-input);
  outline: none;
  box-sizing: border-box;
}

.mobile-hub__inline-btns {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 6px;
}

.mobile-hub__inline-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  touch-action: manipulation;
}

.mobile-hub__inline-btn--ok {
  color: var(--accent-text, var(--accent));
}

:where(html.is-hoverable) .mobile-hub__inline-btn:hover,
.mobile-hub__inline-btn:active {
  background: var(--icon-hover-bg);
}

.mobile-hub__inline-error {
  margin: 0;
  padding: 4px var(--hub-row-pad-x) 4px calc(var(--hub-row-pad-x) + 20px + var(--depth, 0) * var(--hub-tree-indent));
  background: var(--fail-face);
  color: var(--danger-text);
  font-size: var(--font-size-caption);
  line-height: 1.35;
}

.mobile-hub__empty-dir {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 36px;
  padding: 0 var(--hub-row-pad-x) 0 calc(var(--hub-row-pad-x) + 20px + var(--depth, 0) * var(--hub-tree-indent));
  color: var(--text-faint);
  font-size: var(--font-size-caption);
}

.mobile-hub__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 40px 24px;
  text-align: center;
}

.mobile-hub__empty-text {
  margin: 0;
  font-size: var(--font-size-body);
  color: var(--text-dim);
}

.mobile-hub__empty-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 14px;
  border: 1px solid var(--border-soft);
  border-radius: 6px;
  background: var(--bg-control);
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-body);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
}

:where(html.is-hoverable) .mobile-hub__empty-btn:hover,
.mobile-hub__empty-btn:active {
  background: var(--bg-control-hover);
}

/* ---- 底部向上羽化遮罩 + 悬浮双胶囊（左大胶囊 + 右圆形搜索/关闭钮） ---- */

.mobile-hub__bottom-fade {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: calc(80px + env(safe-area-inset-bottom, 0px));
  z-index: 25;
  pointer-events: none;
  background: linear-gradient(
    to top,
    var(--hub-bg) 0%,
    color-mix(in srgb, var(--hub-bg) 72%, transparent) 48%,
    color-mix(in srgb, var(--hub-bg) 0%, transparent) 100%
  );
}

.mobile-hub__bottom-fade.is-keyboard-up {
  height: 76px;
}

.mobile-hub__fab {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 10px;
  pointer-events: none;
  box-sizing: border-box;
}

.mobile-hub__fab.is-keyboard-up {
  bottom: 12px;
}

.mobile-hub__fab-pill {
  pointer-events: auto;
  height: 50px;
  border: none;
  border-radius: 999px;
  background: var(--hub-fab-bg);
  color: var(--text);
  box-shadow: var(--hub-fab-shadow);
  backdrop-filter: blur(12px);
  box-sizing: border-box;
  transition:
    background-color 140ms var(--ease-fade),
    box-shadow 140ms var(--ease-fade),
    transform 120ms var(--ease-motion);
}

.mobile-hub__fab-main {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 18px;
  font: inherit;
  text-align: center;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-hub__fab-main:hover,
.mobile-hub__fab-main:active {
  background: var(--hub-fab-bg-active);
}

.mobile-hub__fab-main:active {
  transform: scale(0.99);
}

.mobile-hub__fab-file {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.mobile-hub__fab-icon,
.mobile-hub__fab-plus {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 1;
  color: var(--text-dim);
}

.mobile-hub__fab-plus {
  color: var(--accent-text, var(--accent));
}

.mobile-hub__fab-icon.is-cpp {
  color: var(--icon-cpp);
}

.mobile-hub__fab-icon.is-header {
  color: var(--icon-code);
}

.mobile-hub__fab-icon.is-python {
  color: var(--icon-python);
}

.mobile-hub__fab-icon.is-markdown {
  color: var(--icon-markdown);
}

.mobile-hub__fab-icon.is-file {
  color: var(--text-dim);
}

.mobile-hub__fab-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-sans, system-ui);
  font-size: 14.5px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--text);
}

.mobile-hub__fab-main.is-empty .mobile-hub__fab-name {
  font-family: var(--font-sans, system-ui);
  font-weight: 500;
}

.mobile-hub__fab-solved {
  flex: 0 0 auto;
  color: var(--ok);
}

.mobile-hub__fab-dirty {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 4px;
  background: var(--warn);
}

.mobile-hub__fab-arrow {
  flex: 0 0 auto;
  color: var(--text-dim);
  transform: rotate(-90deg);
}

.mobile-hub__fab-search {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  padding: 0 10px 0 16px;
}

.mobile-hub__fab-search:focus-within {
  box-shadow: 0 0 0 1.5px var(--focus);
}

.mobile-hub__fab-search-icon {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.mobile-hub__fab-input {
  flex: 1 1 0;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-input);
  outline: none;
}

.mobile-hub__fab-input::placeholder {
  color: var(--text-faint);
}

.mobile-hub__fab-clear {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-hub__fab-clear:hover,
.mobile-hub__fab-clear:active {
  background: var(--icon-hover-bg);
  color: var(--text);
}

.mobile-hub__fab-action {
  flex: 0 0 auto;
  width: 50px;
  min-width: 50px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

:where(html.is-hoverable) .mobile-hub__fab-action:hover,
.mobile-hub__fab-action:active {
  background: var(--hub-fab-bg-active);
}

.mobile-hub__fab-action:active {
  transform: scale(0.95);
}

.mobile-hub__fab-action.is-search {
  color: var(--text-dim);
}

/* ---- 移动到目录选择器 ---- */

.mobile-hub__move-subtitle {
  font: 400 11.5px/16px var(--font-mono, ui-monospace, monospace);
}

.mobile-hub__move-list {
  display: flex;
  flex-direction: column;
  max-height: 52dvh;
  padding: 2px 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.mobile-hub__move-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 40px;
  padding: 6px 10px 6px calc(10px + var(--depth, 0) * 14px);
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-body);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  box-sizing: border-box;
}

:where(html.is-hoverable) .mobile-hub__move-item:not(:disabled):hover {
  background: var(--bg-hover-soft);
}

.mobile-hub__move-item:not(:disabled):active {
  background: var(--bg-hover);
}

.mobile-hub__move-item.is-selected {
  background: var(--bg-selection);
  color: var(--menu-hover-text);
}

.mobile-hub__move-item:disabled {
  opacity: 0.45;
  cursor: default;
}

.mobile-hub__move-item:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.mobile-hub__move-icon {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.mobile-hub__move-item.is-selected .mobile-hub__move-icon,
.mobile-hub__move-item.is-selected .mobile-hub__move-current {
  color: var(--menu-hover-text);
}

.mobile-hub__move-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-hub__move-current {
  flex: 0 0 auto;
  font-size: var(--font-size-caption);
  color: var(--text-faint);
}

.mobile-hub__move-empty {
  margin: 12px 0;
  text-align: center;
  font-size: var(--font-size-body);
  color: var(--text-faint);
}
</style>
