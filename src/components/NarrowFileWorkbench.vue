<script setup>
/**
 * NarrowFileWorkbench —— 窄屏与移动端统一「全宽三段式文件工作台」（LAYOUT_SPEC §3.2 / §4.2）。
 *
 * - desktop-narrow：居中悬浮于 .workspace 内部（位于底部 28px NarrowStatusBar 之上），宽 min(94%, 680px)、
 *   高约 82%，带半透明遮罩，支持鼠标悬停行尾 [+标签]/[分屏]、双击/Enter 打开、拖拽分隔条调高与 Space 折叠预览；
 * - mobile / coarse：作为与「代码」「评测」平级的主视图嵌入底栏上方主舞台（flex: 1; min-height: 0），
 *   常驻底部 48px 固定通栏、无页头关闭按钮、无外部遮罩；隐藏行尾悬停按钮与拖拽条，采用「二次轻点 + 底部大拇指操作栏」、
 *   默认收起底部预览、搜索聚焦/软键盘自动收起预览，并接入 services/backStack.js 支持「收起底部预览 → 切回代码视图」逐层返回。
 */
import DOMPurify from 'dompurify'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import AppDialog from './AppDialog.vue'
import AppIcon from './AppIcon.vue'
import ContextMenu from './ContextMenu.vue'
import FileActionDialogs from './FileActionDialogs.vue'
import { usePersistentRef } from '../composables/usePersistentRef.js'
import { t } from '../i18n/index.js'
import { BACK_LAYER_PRIORITY, watchBackLayer } from '../services/backStack.js'
import {
  buildFileMenuItems,
  canMoveNodeTo,
  collectMoveDestinations,
  dispatchFileMenuAction,
  openProblem,
  toggleSolved,
  useFileNodeActions,
} from '../services/fileMenuActions.js'
import {
  isMacKeymap,
  isPrimaryModifier,
  isTreeDeleteKey,
  isTreeOpenKey,
  isTreeRenameKey,
} from '../services/keymap.js'
import { inputMode, layoutMode } from '../services/shellSettings.js'
import { isSolvedNode } from '../services/solvedIndex.js'
import {
  MAX_PANES,
  closeEmptyPane,
  editorLeaves,
  focusedLeaf,
  leaves,
  paneOf,
  placeTab,
  splitPane,
} from '../services/editorPanes.js'
import { isViewId, viewOf } from '../services/editorViewIds.js'
import { fileIconName } from '../services/fileIcons.js'
import { templateForPath } from '../services/fileTemplates.js'
import * as monaco from '../services/monaco/editorBundle.js'
import { languageForPath } from '../services/monaco/language.js'
import { modelManager } from '../services/monaco/modelManager.js'
import { notify } from '../services/notifications.js'
import { closeTabItem, focusTab, focusedTabId } from '../services/tabFlow.js'
import { assertName, dirname, join, stem } from '../services/vfs/paths.js'
import { uniqueNameIn } from '../services/vfs/treeOps.js'
import { getVFS } from '../services/vfs/vfsFactory.js'
import {
  createDirectory,
  createFile,
  getNodeById,
  openFile,
  openFileInBackground,
  pinTab,
  renameNode,
  revealId,
  selectNode,
  toggleExpand,
  workspace,
} from '../services/vfs/workspaceStore.js'

defineOptions({ name: 'NarrowFileWorkbench' })

const props = defineProps({
  /** 移动端软键盘是否已弹起（由 App.vue 的 useMobileKeyboard 透传） */
  keyboardUp: { type: Boolean, default: false },
})

const emit = defineEmits(['close'])

const isMobile = computed(() => layoutMode.value === 'mobile')
const isTouch = computed(() => isMobile.value || inputMode.value === 'coarse')

// ------------------------------------------------------------ DOM 引用与持久化状态

const cardRef = ref(null)
const searchInputRef = ref(null)
const createInputRef = ref(null)
const listRef = ref(null)
const bodyRef = ref(null)

/** desktop-narrow 预览区折叠态与高度（px）持久化记忆 */
const previewCollapsed = usePersistentRef('cp.narrowWorkbench.previewCollapsed', false)
const previewHeightPx = usePersistentRef('cp.narrowWorkbench.previewHeight', 220)

/** mobile / coarse 预览区按需滑出态（每次进入默认收起，不污染桌面端持久化状态） */
const mobilePreviewOpen = ref(false)
const mobilePreviewExpanded = ref(false)

const isPreviewCollapsed = computed(() =>
  isTouch.value ? !mobilePreviewOpen.value : previewCollapsed.value,
)

/** 搜索词（空串显示目录树，非空切为扁平模糊搜索结果） */
const searchQuery = ref('')

/** 当前在文件树/搜索结果中高亮并预览的节点 id（不等于 editor 的 activeId） */
const highlightedId = ref(null)

// ------------------------------------------------------------ 遮罩防误关（Modern Web Guidance）

let pressedOutside = false

function isOutsideCard(event) {
  const el = cardRef.value
  if (!el) return false
  const rect = el.getBoundingClientRect()
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
}

function onScrimPointerDown(event) {
  if (isMobile.value) return
  if (event.button !== 0) {
    pressedOutside = false
    return
  }
  pressedOutside = isOutsideCard(event)
}

function onScrimPointerUp(event) {
  if (isMobile.value) return
  if (pressedOutside && isOutsideCard(event)) {
    pressedOutside = false
    emit('close')
    return
  }
  pressedOutside = false
}

// ------------------------------------------------------------ 第一段：已打开标签（直读 editorPanes）

const openTabGroups = computed(() => {
  const panes = editorLeaves()
  return panes
    .map((leaf, index) => {
      const items = leaf.tabs
        .map((id) => {
          if (isViewId(id)) {
            const view = viewOf(id)
            if (!view) return null
            return {
              id,
              label: t(view.labelKey),
              icon: view.icon,
              iconClass: `is-${view.id}`,
              dirty: false,
              active: focusedTabId.value === id,
              paneActive: leaf.active === id,
              title: t(view.labelKey),
            }
          }
          const node = getNodeById(id)
          if (!node) return null
          const icon = fileIconName(node.name)
          return {
            id,
            label: node.name,
            icon,
            iconClass: `is-${icon}`,
            dirty: modelManager.isDirty(id),
            active: focusedTabId.value === id,
            paneActive: leaf.active === id,
            title: node.path,
          }
        })
        .filter(Boolean)
      return {
        paneId: leaf.id,
        paneNumber: index + 1,
        items,
      }
    })
    .filter((group) => group.items.length > 0)
})

const hasAnyOpenTabs = computed(() => openTabGroups.value.length > 0)
const isMultiPaneTabs = computed(() => openTabGroups.value.length > 1)

function isTabPreviewing(tabId) {
  if (isTouch.value && !mobilePreviewOpen.value) {
    return isViewId(tabId) && highlightedId.value === tabId
  }
  if (isViewId(tabId)) return highlightedId.value === tabId
  return previewFileNode.value?.id === tabId
}

/**
 * 点击已打开标签：
 * - desktop-narrow：单击仅切换预览区并在文件树同步高亮，不关闭工作台；
 * - mobile / coarse（二次轻点）：首次轻点高亮蓝框并滑出底部预览区；再次轻点同一蓝框选中项直接打开并关闭工作台。
 */
function onClickOpenTab(tab) {
  if (isTouch.value) {
    if (isTabPreviewing(tab.id)) {
      onDoubleClickOpenTab(tab)
      return
    }
    if (isViewId(tab.id)) {
      highlightedId.value = tab.id
      previewFileNode.value = null
      mobilePreviewOpen.value = false
      mobilePreviewExpanded.value = false
      return
    }
    const node = getNodeById(tab.id)
    if (!node || node.type !== 'file') return
    revealId(node.id)
    highlightedId.value = node.id
    selectNode(node.id)
    previewFileNode.value = node
    mobilePreviewOpen.value = true
    scrollHighlightedIntoView()
    return
  }

  if (isViewId(tab.id)) {
    highlightedId.value = tab.id
    previewFileNode.value = null
    return
  }
  const node = getNodeById(tab.id)
  if (!node || node.type !== 'file') return
  revealId(node.id)
  highlightedId.value = node.id
  selectNode(node.id)
  previewFileNode.value = node
  scrollHighlightedIntoView()
}

/** 双击已打开标签（或选中状态下按 Enter / 移动端二次轻点）：在编辑器中激活该页签并关闭工作台 */
function onDoubleClickOpenTab(tab) {
  focusTab(tab.id)
  emit('close', { opened: true })
}

function onTabKeydown(event, tab) {
  if (event.isComposing || event.keyCode === 229) return
  if (!isTreeOpenKey(event)) return
  event.preventDefault()
  event.stopPropagation()
  onDoubleClickOpenTab(tab)
}

/** 关闭已打开标签：工作台保持打开；若关的是正在预览的文件，切到相邻标签或清空预览 */
function onCloseOpenTab(tabId) {
  const flatIds = openTabGroups.value.flatMap((group) => group.items.map((item) => item.id))
  const idx = flatIds.indexOf(tabId)
  const wasPreviewing = isTabPreviewing(tabId)

  closeTabItem(tabId)

  if (!wasPreviewing) return
  const remaining = flatIds.filter((id) => id !== tabId)
  const neighborId = remaining[idx] ?? remaining[idx - 1] ?? null

  if (!neighborId) {
    previewFileNode.value = null
    if (highlightedId.value === tabId) highlightedId.value = null
    if (isTouch.value) {
      mobilePreviewOpen.value = false
      mobilePreviewExpanded.value = false
    }
    return
  }

  if (isViewId(neighborId)) {
    highlightedId.value = neighborId
    previewFileNode.value = null
    return
  }

  const neighborNode = getNodeById(neighborId)
  if (neighborNode?.type === 'file') {
    revealId(neighborNode.id)
    highlightedId.value = neighborNode.id
    selectNode(neighborNode.id)
    previewFileNode.value = neighborNode
    scrollHighlightedIntoView()
  } else {
    highlightedId.value = null
    previewFileNode.value = null
  }
}

// ------------------------------------------------------------ 第二段：全宽文件树与模糊搜索

const expandedSet = computed(() => new Set(workspace.expandedIds))
const openTabSet = computed(() => new Set(workspace.openTabIds))

/** 展平目录树为可见行列表（遵循 workspace.expandedIds） */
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

/** 收集工作区全部文件节点（供模糊搜索使用） */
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

/** 轻量模糊匹配打分：前缀 > 子串 > 顺序子序列（文件名权重高于路径） */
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

/** 当前高亮节点对象 */
const highlightedNode = computed(() => {
  if (!highlightedId.value) return null
  return getNodeById(highlightedId.value)
})

/** 当前可预览的文件节点（目录不触发代码预览，保留或清空预览） */
const previewFileNode = ref(null)

watch(
  displayRows,
  (rows) => {
    if (isTouch.value) {
      if (highlightedId.value && !rows.some((row) => row.id === highlightedId.value)) {
        highlightedId.value = null
      }
      return
    }
    if (!rows.length) {
      if (isSearching.value) highlightedId.value = null
      return
    }
    const stillVisible = rows.some((row) => row.id === highlightedId.value)
    if (!stillVisible) {
      const firstFile = rows.find((row) => !row.isDir) ?? rows[0]
      highlightedId.value = firstFile.id
      if (!firstFile.isDir) previewFileNode.value = firstFile.node
    }
  },
  { flush: 'post' },
)

function selectRowForPreview(row) {
  highlightedId.value = row.id
  selectNode(row.id)
  if (!row.isDir) {
    previewFileNode.value = row.node
  }
}

function onRowClick(row, event) {
  if (consumeLongPressSuppression()) return
  if (renaming.id === row.id) return

  if (!isTouch.value && !row.isDir && event && isPrimaryModifier(event) && openProblem(row.node)) {
    return
  }

  if (row.isDir) {
    highlightedId.value = row.id
    selectNode(row.id)
    toggleExpand(row.id)
    if (!isTouch.value) listRef.value?.focus({ preventScroll: true })
    return
  }
  if (isTouch.value) {
    if (highlightedId.value === row.id && mobilePreviewOpen.value) {
      void openAndClose(row.node)
      return
    }
    selectRowForPreview(row)
    mobilePreviewOpen.value = true
    return
  }
  selectRowForPreview(row)
  listRef.value?.focus({ preventScroll: true })
}

async function onRowDoubleClick(row) {
  if (row.isDir || isTouch.value) return
  await openAndClose(row.node)
}

async function onRowMiddleClick(row) {
  if (row.isDir) return
  await addBackgroundTab(row.node)
}

async function addBackgroundTab(node) {
  if (!node || node.type !== 'file') return
  try {
    await openFileInBackground(node.id, node)
  } catch (err) {
    notify({ type: 'error', message: err?.message || t('explorer.createFailed') })
  }
}

async function openAndClose(node) {
  if (!node || node.type !== 'file') return
  try {
    await openFile(node.id, node)
    pinTab(node.id)
    emit('close', { opened: true })
  } catch (err) {
    notify({ type: 'error', message: err?.message || t('explorer.createFailed') })
  }
}

async function openInSplitAndClose(node) {
  if (!node || node.type !== 'file') return
  const currentLeaf = focusedLeaf()
  let targetPaneId = null
  let createdPaneId = null

  if (leaves().length < MAX_PANES && currentLeaf) {
    createdPaneId = splitPane(currentLeaf.id, 'x', 'after')
    targetPaneId = createdPaneId
  } else {
    const others = editorLeaves().filter((leaf) => leaf.id !== currentLeaf?.id)
    if (others.length > 0) {
      targetPaneId = others[0].id
    } else {
      notify({ type: 'info', message: t('app.splitLimit'), duration: 2600, tag: 'split-editor' })
      return
    }
  }

  try {
    if (workspace.openTabIds.includes(node.id)) {
      if (paneOf(node.id)?.id !== targetPaneId) {
        placeTab(node.id, { paneId: targetPaneId, makeActive: true })
      } else {
        focusTab(node.id)
      }
      pinTab(node.id)
    } else {
      await openFile(node.id, node)
      if (targetPaneId && paneOf(node.id)?.id !== targetPaneId) {
        placeTab(node.id, { paneId: targetPaneId, makeActive: true })
      }
      pinTab(node.id)
    }
    emit('close')
  } catch (err) {
    if (createdPaneId) closeEmptyPane(createdPaneId)
    notify({ type: 'error', message: err?.message || t('explorer.createFailed') })
  }
}

// ------------------------------------------------------------ 内联新建文件 / 文件夹

const creating = reactive({
  active: false,
  type: 'file',
  targetId: 'root',
  targetPath: '/',
  depth: 0,
  value: '',
  error: '',
})

async function startCreate(type, explicitTarget = null) {
  contextMenu.value = null
  actionSheetNode.value = null
  if (renaming.id) cancelRename()
  searchQuery.value = ''
  if (isTouch.value) collapseMobilePreview()
  const selected =
    explicitTarget !== undefined && explicitTarget !== null
      ? explicitTarget
      : (highlightedNode.value ?? (workspace.selectedId ? getNodeById(workspace.selectedId) : null))
  let targetId = 'root'
  let targetPath = '/'
  let depth = 0

  if (selected) {
    if (selected.type === 'directory') {
      targetId = selected.id
      targetPath = selected.path
      if (!workspace.expandedIds.includes(selected.id)) toggleExpand(selected.id)
      const row = visibleTreeRows.value.find((r) => r.id === selected.id)
      depth = row ? row.depth + 1 : 1
    } else {
      targetPath = dirname(selected.path)
      targetId = selected.parentId || 'root'
      const row = visibleTreeRows.value.find((r) => r.id === selected.id)
      depth = row ? row.depth : 0
    }
  }

  const baseName = type === 'file' ? 'new.cpp' : t('explorer.defaultFolderName')
  let defaultName = baseName
  try {
    defaultName = await uniqueNameIn(getVFS(), targetPath, baseName, type)
  } catch {
    /* 兜底使用默认名 */
  }

  creating.active = true
  creating.type = type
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
    const end = type === 'file' ? stem(defaultName).length : defaultName.length
    el.setSelectionRange(0, end)
  }
}

function cancelCreate() {
  creating.active = false
  creating.value = ''
  creating.error = ''
}

let committingCreate = false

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
    const fullPath = join(creating.targetPath, name)
    if (creating.type === 'file') {
      const node = await createFile(fullPath, templateForPath(fullPath))
      cancelCreate()
      if (node) {
        revealId(node.id)
        emit('close', { opened: true })
      }
    } else {
      const dir = await createDirectory(fullPath)
      cancelCreate()
      if (dir) {
        revealId(dir.id)
        highlightedId.value = dir.id
        selectNode(dir.id)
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
    nextTick(() => (isTouch.value ? cardRef.value?.focus({ preventScroll: true }) : listRef.value?.focus({ preventScroll: true })))
    return
  }
  if (event.key === 'Enter') {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    commitCreate()
    return
  }
  // 行内新建输入框激活时，暂停所有外部快捷键（含 Space / Delete / Backspace / 方向键）
  event.stopPropagation()
}

function onCreateBlur() {
  if (!creating.active || committingCreate) return
  cancelCreate()
}

// ------------------------------------------------------------ 共享文件操作、右键菜单、Action Sheet、行内重命名与移动

const contextMenu = ref(null)
const actionSheetNode = ref(null)
const moveTargetNode = ref(null)

const renaming = reactive({
  id: null,
  node: null,
  value: '',
  error: '',
})
const renameInputRef = ref(null)
let committingRename = false

const fileActions = useFileNodeActions({
  onNotice: (message) => {
    if (message) notify({ type: 'info', message, duration: 2800 })
  },
  onCancelDelete: () => {
    nextTick(() => listRef.value?.focus({ preventScroll: true }))
  },
  onAfterDelete: (deletedList) => {
    const deletedIds = new Set(deletedList.map((n) => n.id))
    if (previewFileNode.value && (deletedIds.has(previewFileNode.value.id) || !getNodeById(previewFileNode.value.id))) {
      previewFileNode.value = null
      if (isTouch.value) {
        mobilePreviewOpen.value = false
        mobilePreviewExpanded.value = false
      }
    }
    if (highlightedId.value && (deletedIds.has(highlightedId.value) || !getNodeById(highlightedId.value))) {
      highlightedId.value = null
    }
  },
  onRevealImported: async (targetPath, firstId) => {
    if (!firstId) return
    for (let attempt = 0; attempt < 40 && !getNodeById(firstId); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    const node = getNodeById(firstId)
    if (!node) return
    revealId(firstId)
    highlightedId.value = firstId
    selectNode(firstId)
    if (!isTouch.value && node.type === 'file') {
      previewFileNode.value = node
    }
    scrollHighlightedIntoView()
  },
  onAfterMove: async (node) => {
    revealId(node.id)
    highlightedId.value = node.id
    selectNode(node.id)
    const updated = getNodeById(node.id)
    if (updated?.type === 'file' && previewFileNode.value?.id === node.id) {
      previewFileNode.value = updated
    }
    scrollHighlightedIntoView()
  },
})

function blankCreateTarget() {
  const node = highlightedNode.value ?? (workspace.selectedId ? getNodeById(workspace.selectedId) : null)
  if (!node) return null
  if (node.type === 'directory') return node
  return getNodeById(node.parentId) ?? null
}

function importTargetPathFor(node) {
  if (node?.type === 'directory') return node.path
  if (node?.type === 'file') return dirname(node.path)
  return blankCreateTarget()?.path ?? '/'
}

function onRowContextMenu(event, row) {
  if (isTouch.value) return
  event.preventDefault()
  event.stopPropagation()
  highlightedId.value = row.id
  selectNode(row.id)
  if (!row.isDir) previewFileNode.value = row.node
  contextMenu.value = {
    x: event.clientX,
    y: event.clientY,
    node: row.node,
    items: buildFileMenuItems(row.node),
  }
}

function onTreeContextMenu(event) {
  if (isTouch.value) return
  if (event.target instanceof Element && event.target.closest('.nfw-row, .nfw-create-row')) return
  event.preventDefault()
  contextMenu.value = {
    x: event.clientX,
    y: event.clientY,
    node: blankCreateTarget(),
    items: buildFileMenuItems(null),
  }
}

function closeContextMenu() {
  contextMenu.value = null
}

function openActionSheet(node) {
  if (!node) return
  contextMenu.value = null
  highlightedId.value = node.id
  selectNode(node.id)
  actionSheetNode.value = node
}

function closeActionSheet() {
  actionSheetNode.value = null
}

const actionSheetItems = computed(() => {
  if (!actionSheetNode.value) return []
  return buildFileMenuItems(actionSheetNode.value, {
    hideShortcuts: true,
    includeMoveTo: true,
    includeFindFile: false,
  })
})

function focusSearch() {
  contextMenu.value = null
  actionSheetNode.value = null
  if (isTouch.value) collapseMobilePreview()
  nextTick(() => {
    searchInputRef.value?.focus()
    searchInputRef.value?.select?.()
  })
}

function handleMenuAction(id, node) {
  contextMenu.value = null
  actionSheetNode.value = null
  dispatchFileMenuAction(id, node, {
    onFindFile: () => focusSearch(),
    onNewFile: (target) => void startCreate('file', target),
    onNewFolder: (target) => void startCreate('directory', target),
    onImportFile: (target) => fileActions.runImport('file', importTargetPathFor(target)),
    onImportFolder: (target) => fileActions.runImport('folder', importTargetPathFor(target)),
    onMeta: (target) => fileActions.beginEditMeta(target),
    onOpenUrl: (target) => openProblem(target),
    onToggleSolved: (target) => toggleSolved(target),
    onExport: (target) => fileActions.requestExport(target.id, { useMultiSelection: false }),
    onRename: (target) => void startRename(target),
    onMoveTo: (target) => openMovePicker(target),
    onDelete: (target) => fileActions.requestDelete(target.id, { useMultiSelection: false }),
  })
}

function onContextMenuSelect(id) {
  const node = contextMenu.value?.node ?? null
  handleMenuAction(id, node)
}

function onActionSheetSelect(item) {
  if (!item || item.divider || item.disabled) return
  const node = actionSheetNode.value
  handleMenuAction(item.id, node)
}

// ---- 移动端长按呼出 Action Sheet

const LONG_PRESS_MS = 450
const LONG_PRESS_MOVE_TOLERANCE = 10
let longPressTimer = 0
let longPressStart = null
let suppressNextRowClick = false

function clearLongPressTimer() {
  if (longPressTimer) {
    window.clearTimeout(longPressTimer)
    longPressTimer = 0
  }
  longPressStart = null
}

function consumeLongPressSuppression() {
  if (!suppressNextRowClick) return false
  suppressNextRowClick = false
  return true
}

function onRowPointerDown(event, row) {
  if (!isTouch.value || event.pointerType === 'mouse') return
  if (renaming.id === row.id) return
  if (event.target instanceof Element && event.target.closest('button, input')) return
  clearLongPressTimer()
  longPressStart = { x: event.clientX, y: event.clientY }
  longPressTimer = window.setTimeout(() => {
    longPressTimer = 0
    longPressStart = null
    suppressNextRowClick = true
    window.setTimeout(() => {
      suppressNextRowClick = false
    }, 350)
    openActionSheet(row.node)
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
}

// ---- 行内重命名

async function startRename(node) {
  if (!node) return
  contextMenu.value = null
  actionSheetNode.value = null
  if (creating.active) cancelCreate()
  if (isTouch.value) collapseMobilePreview()

  renaming.id = node.id
  renaming.node = node
  renaming.value = node.name
  renaming.error = ''
  highlightedId.value = node.id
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
    const updated = getNodeById(node.id)
    if (updated?.type === 'file' && previewFileNode.value?.id === node.id) {
      previewFileNode.value = updated
    }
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
    nextTick(() => (isTouch.value ? cardRef.value?.focus({ preventScroll: true }) : listRef.value?.focus({ preventScroll: true })))
    return
  }
  if (event.key === 'Enter') {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    void commitRename().then(() => {
      if (!renaming.id && !isTouch.value) {
        nextTick(() => listRef.value?.focus({ preventScroll: true }))
      }
    })
    return
  }
  // 行内重命名输入框激活时，暂停所有外部快捷键
  event.stopPropagation()
}

function onRenameBlur() {
  if (!renaming.id || committingRename) return
  void commitRename()
}

// ---- 移动端「移动到…」目录选择器

const moveDestinations = computed(() => collectMoveDestinations(moveTargetNode.value))
/** 当前在列表里点选的目录 id；null = 还没选，确认按钮保持禁用 */
const moveSelectedId = ref(null)
/** 可确认的落点：必须存在且不是禁用项（当前所在目录不可选） */
const moveSelectedDest = computed(() => {
  const dest = moveDestinations.value.find((d) => d.id === moveSelectedId.value)
  return dest && !dest.disabled ? dest : null
})

function openMovePicker(node) {
  if (!node) return
  actionSheetNode.value = null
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

// ---- desktop-narrow 树内 HTML5 拖拽移动

const dragSourceId = ref(null)
const dropTargetId = ref(null)

function resolveDropTarget(row) {
  if (!row) return { id: 'root', path: '/' }
  if (row.isDir) return { id: row.id, path: row.node.path }
  const parentPath = dirname(row.node.path)
  return { id: row.node.parentId || 'root', path: parentPath }
}

function onRowDragStart(event, row) {
  if (isTouch.value || isSearching.value || renaming.id === row.id) {
    event.preventDefault()
    return
  }
  dragSourceId.value = row.id
  dropTargetId.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', row.id)
  }
}

function onRowDragOver(event, row) {
  if (!dragSourceId.value || isTouch.value || isSearching.value) return
  const sourceNode = getNodeById(dragSourceId.value)
  if (!sourceNode) return
  const target = resolveDropTarget(row)
  if (!canMoveNodeTo(sourceNode, target.path)) {
    if (dropTargetId.value === target.id) dropTargetId.value = null
    return
  }
  event.preventDefault()
  event.stopPropagation()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dropTargetId.value = target.id
}

async function onRowDrop(event, row) {
  if (!dragSourceId.value || isTouch.value || isSearching.value) return
  const sourceNode = getNodeById(dragSourceId.value)
  const target = resolveDropTarget(row)
  dragSourceId.value = null
  dropTargetId.value = null
  if (!sourceNode || !canMoveNodeTo(sourceNode, target.path)) return
  event.preventDefault()
  event.stopPropagation()
  await fileActions.moveNodeToDirectory(sourceNode, target.path, target.id)
}

function onTreeDragOver(event) {
  if (!dragSourceId.value || isTouch.value || isSearching.value) return
  if (event.target instanceof Element && event.target.closest('.nfw-row')) return
  const sourceNode = getNodeById(dragSourceId.value)
  if (!sourceNode || !canMoveNodeTo(sourceNode, '/')) {
    if (dropTargetId.value === 'root') dropTargetId.value = null
    return
  }
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dropTargetId.value = 'root'
}

function onTreeDragLeave(event) {
  if (!listRef.value) return
  if (event.relatedTarget instanceof Node && listRef.value.contains(event.relatedTarget)) return
  dropTargetId.value = null
}

async function onTreeDrop(event) {
  if (!dragSourceId.value || isTouch.value || isSearching.value) return
  if (event.target instanceof Element && event.target.closest('.nfw-row')) return
  const sourceNode = getNodeById(dragSourceId.value)
  dragSourceId.value = null
  dropTargetId.value = null
  if (!sourceNode || !canMoveNodeTo(sourceNode, '/')) return
  event.preventDefault()
  await fileActions.moveNodeToDirectory(sourceNode, '/', 'root')
}

function onRowDragEnd() {
  dragSourceId.value = null
  dropTargetId.value = null
}

// ------------------------------------------------------------ 第三段：轻量只读代码预览

const PREVIEW_HIGHLIGHT_MAX_BYTES = 60 * 1024
const PREVIEW_DEBOUNCE_MS = 60

const previewRawText = ref('')
const previewHtml = ref('')
const previewLoading = ref(false)
const previewError = ref('')
const copied = ref(false)

let previewSeq = 0
let previewTimer = null
let copiedTimer = null

async function renderPreviewFor(node) {
  const seq = (previewSeq += 1)
  if (!node || node.type !== 'file') {
    previewRawText.value = ''
    previewHtml.value = ''
    previewLoading.value = false
    previewError.value = ''
    return
  }

  previewError.value = ''
  // 已打开的文件优先直接读内存中的 Monaco model（零 I/O 且反映未保存修改）
  const live = modelManager.peekValue(node.id)
  let text = live
  if (text === null) {
    previewLoading.value = true
    try {
      text = await getVFS().readFile(node.path)
    } catch {
      if (seq !== previewSeq) return
      previewLoading.value = false
      previewRawText.value = ''
      previewHtml.value = ''
      previewError.value = t('explorer.workbench.previewFailed')
      return
    }
  }

  if (seq !== previewSeq) return
  previewRawText.value = text ?? ''
  previewLoading.value = false

  if (!text) {
    previewHtml.value = ''
    return
  }

  const lang = languageForPath(node.path)
  if (lang === 'plaintext' || text.length > PREVIEW_HIGHLIGHT_MAX_BYTES) {
    previewHtml.value = ''
    return
  }

  try {
    const rawHtml = await monaco.editor.colorize(text, lang, { tabSize: 4 })
    if (seq !== previewSeq) return
    previewHtml.value = DOMPurify.sanitize(rawHtml, {
      ALLOWED_TAGS: ['span', 'br'],
      ALLOWED_ATTR: ['class'],
    })
  } catch {
    if (seq !== previewSeq) return
    previewHtml.value = ''
  }
}

function schedulePreview(node, immediate = false) {
  clearTimeout(previewTimer)
  if (!node || isPreviewCollapsed.value) {
    if (!node) {
      previewRawText.value = ''
      previewHtml.value = ''
      previewError.value = ''
      previewLoading.value = false
    }
    return
  }
  if (immediate) {
    void renderPreviewFor(node)
    return
  }
  previewTimer = setTimeout(() => {
    void renderPreviewFor(node)
  }, PREVIEW_DEBOUNCE_MS)
}

watch(previewFileNode, (node) => {
  copied.value = false
  schedulePreview(node, false)
})

watch(isPreviewCollapsed, (collapsed) => {
  if (!collapsed && previewFileNode.value) {
    schedulePreview(previewFileNode.value, true)
  }
})

function togglePreviewCollapsed() {
  if (isTouch.value) {
    if (mobilePreviewOpen.value) collapseMobilePreview()
    else if (previewFileNode.value) mobilePreviewOpen.value = true
    return
  }
  previewCollapsed.value = !previewCollapsed.value
}

function collapseMobilePreview() {
  mobilePreviewOpen.value = false
  mobilePreviewExpanded.value = false
  highlightedId.value = null
  previewFileNode.value = null
}

function toggleMobilePreviewExpanded() {
  mobilePreviewExpanded.value = !mobilePreviewExpanded.value
}

/** 软键盘避让：顶部搜索框聚焦或移动端软键盘弹起时，自动收起底部预览区 */
function onSearchFocus() {
  if (isTouch.value && mobilePreviewOpen.value) {
    collapseMobilePreview()
  }
}

watch(
  () => props.keyboardUp,
  (up) => {
    if (up && isTouch.value && mobilePreviewOpen.value) {
      collapseMobilePreview()
    }
  },
)

/**
 * 接入 services/backStack.js（LAYOUT_SPEC §4.2 / §5.1 / §5.4）：
 * 返回键按「行内重命名 / 行内新建 / 文件 Action Sheet / 移动到弹窗 / ··· Sheet → 收起工作台底部预览 → 切回代码视图」逐层回退。
 */
const stopBackRename = watchBackLayer(
  computed(() => Boolean(renaming.id)),
  cancelRename,
  { priority: BACK_LAYER_PRIORITY.DEFAULT },
)
const stopBackCreate = watchBackLayer(
  computed(() => creating.active),
  cancelCreate,
  { priority: BACK_LAYER_PRIORITY.DEFAULT },
)
const stopBackActionSheet = watchBackLayer(
  computed(() => Boolean(actionSheetNode.value)),
  closeActionSheet,
  { priority: BACK_LAYER_PRIORITY.DEFAULT },
)
const stopBackMobilePreview = watchBackLayer(
  computed(() => isTouch.value && mobilePreviewOpen.value),
  collapseMobilePreview,
  { priority: BACK_LAYER_PRIORITY.WORKBENCH_PREVIEW },
)

async function copyPreviewText() {
  if (!previewFileNode.value) return
  const text = previewRawText.value
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    copied.value = true
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {
    /* 剪贴板不可用时静默忽略 */
  }
}

// ------------------------------------------------------------ 预览区拖拽调高

const resizingPreview = ref(false)
let dragStartY = 0
let dragStartHeight = 0

const previewStyle = computed(() => {
  if (isTouch.value || previewCollapsed.value) return {}
  return { height: `${previewHeightPx.value}px` }
})

function onResizePointerDown(event) {
  if (event.button !== 0 || previewCollapsed.value) return
  event.preventDefault()
  resizingPreview.value = true
  dragStartY = event.clientY
  dragStartHeight = previewHeightPx.value
  event.currentTarget?.setPointerCapture?.(event.pointerId)
}

function onResizePointerMove(event) {
  if (!resizingPreview.value) return
  const bodyHeight = bodyRef.value?.clientHeight || 480
  const maxH = Math.max(140, Math.round(bodyHeight * 0.68))
  const minH = 96
  const delta = dragStartY - event.clientY
  const next = Math.max(minH, Math.min(maxH, Math.round(dragStartHeight + delta)))
  previewHeightPx.value = next
}

function onResizePointerUp(event) {
  if (!resizingPreview.value) return
  resizingPreview.value = false
  event.currentTarget?.releasePointerCapture?.(event.pointerId)
}

// ------------------------------------------------------------ 键盘导航与快捷键防护

function isEditableElement(target) {
  return (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable]') !== null
  )
}

function scrollHighlightedIntoView() {
  nextTick(() => {
    const el = listRef.value?.querySelector(`[data-wb-id="${CSS.escape(highlightedId.value ?? '')}"]`)
    el?.scrollIntoView?.({ block: 'nearest' })
  })
}

function moveHighlight(delta) {
  const rows = displayRows.value
  if (!rows.length) return
  const currentIdx = rows.findIndex((r) => r.id === highlightedId.value)
  const nextIdx =
    currentIdx === -1
      ? delta > 0
        ? 0
        : rows.length - 1
      : (currentIdx + delta + rows.length) % rows.length
  const nextRow = rows[nextIdx]
  if (nextRow) {
    selectRowForPreview(nextRow)
    scrollHighlightedIntoView()
  }
}

function isEditingInline() {
  return Boolean(creating.active || renaming.id)
}

function hasActiveOverlay() {
  return Boolean(
    isEditingInline() ||
      contextMenu.value ||
      actionSheetNode.value ||
      moveTargetNode.value ||
      fileActions.pendingDelete.value.length ||
      fileActions.pendingExport.value.length ||
      fileActions.metaTarget.value,
  )
}

function openHighlightedRow() {
  if (highlightedId.value && isViewId(highlightedId.value)) {
    focusTab(highlightedId.value)
    emit('close', { opened: true })
    return
  }
  const row = displayRows.value.find((r) => r.id === highlightedId.value)
  if (!row) return
  if (row.isDir) toggleExpand(row.id)
  else void openAndClose(row.node)
}

function onSearchKeydown(event) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown') {
    if (isMacKeymap.value && event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      event.stopPropagation()
      openHighlightedRow()
      return
    }
    event.preventDefault()
    moveHighlight(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveHighlight(-1)
    return
  }
  if (event.key === 'Enter') {
    // 模糊搜索结果态（搜索框有关键词）下，两套方案均保持 Enter 直接打开选中项；
    // 搜索框为空时，Windows 方案 Enter 打开选中项，macOS 方案按 Enter 同样在搜索框内打开或交由树内 ⌘+↓
    event.preventDefault()
    event.stopPropagation()
    openHighlightedRow()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  }
}

function onWorkbenchKeydown(event) {
  if (event.isComposing || event.keyCode === 229) return

  // 行内新建 / 行内重命名输入态：暂停所有外部快捷键，仅由输入框自己响应 Enter 提交与 Esc 取消
  if (isEditingInline()) return

  if (event.key === 'Escape') {
    if (actionSheetNode.value) {
      event.preventDefault()
      event.stopPropagation()
      closeActionSheet()
      return
    }
    if (contextMenu.value) {
      event.preventDefault()
      event.stopPropagation()
      closeContextMenu()
      return
    }
    if (hasActiveOverlay()) return
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }

  if (hasActiveOverlay()) return

  // Space 折叠/展开预览：严格防护，焦点在搜索框、新建/重命名输入框或按钮内时不拦截
  if (event.key === ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (isEditableElement(event.target)) return
    if (event.target instanceof Element && event.target.closest('button, a')) return
    event.preventDefault()
    togglePreviewCollapsed()
    return
  }

  // 以下树导航与文件操作快捷键在输入框内不抢占
  if (isEditableElement(event.target)) return

  // 模糊搜索结果态：两套方案均保持 Enter 直接打开选中项
  if (isSearching.value && event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (event.target instanceof Element && event.target.closest('button')) return
    event.preventDefault()
    event.stopPropagation()
    openHighlightedRow()
    return
  }

  // 打开文件（macOS: ⌘+↓；Windows: Enter）
  if (isTreeOpenKey(event)) {
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button')) return
    event.preventDefault()
    event.stopPropagation()
    openHighlightedRow()
    return
  }

  // 行内重命名（macOS: Enter / F2；Windows: F2）
  if (!isSearching.value && isTreeRenameKey(event)) {
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button')) return
    const node = highlightedNode.value
    if (node) {
      event.preventDefault()
      event.stopPropagation()
      void startRename(node)
    }
    return
  }

  // 删除（macOS: ⌘+⌫ / Delete；Windows: Delete / Ctrl+⌫）
  if (isTreeDeleteKey(event)) {
    const node = highlightedNode.value
    if (node) {
      event.preventDefault()
      event.stopPropagation()
      fileActions.requestDelete(node.id, { useMultiSelection: false })
    }
    return
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveHighlight(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveHighlight(-1)
    return
  }
  if (event.key === 'ArrowRight' && !isSearching.value) {
    const row = displayRows.value.find((r) => r.id === highlightedId.value)
    if (row?.isDir && !row.expanded) {
      event.preventDefault()
      toggleExpand(row.id)
    }
    return
  }
  if (event.key === 'ArrowLeft' && !isSearching.value) {
    const row = displayRows.value.find((r) => r.id === highlightedId.value)
    if (row?.isDir && row.expanded) {
      event.preventDefault()
      toggleExpand(row.id)
    }
  }
}

// ------------------------------------------------------------ 初始化

onMounted(() => {
  if (isTouch.value) {
    // 移动端进入工作台时预览区默认收起，不自动聚焦搜索框（防止立即弹出软键盘遮挡文件树）
    mobilePreviewOpen.value = false
    mobilePreviewExpanded.value = false
    highlightedId.value = null
    previewFileNode.value = null
    if (workspace.activeId && getNodeById(workspace.activeId)) {
      revealId(workspace.activeId)
    }
    nextTick(() => {
      cardRef.value?.focus({ preventScroll: true })
    })
    return
  }

  const initialId =
    (workspace.activeId && getNodeById(workspace.activeId)?.id) ||
    (workspace.selectedId && getNodeById(workspace.selectedId)?.id) ||
    allFileNodes.value[0]?.id ||
    null

  if (initialId) {
    revealId(initialId)
    highlightedId.value = initialId
    const node = getNodeById(initialId)
    if (node?.type === 'file') {
      previewFileNode.value = node
      if (!previewCollapsed.value) {
        void renderPreviewFor(node)
      }
    }
  }

  nextTick(() => {
    searchInputRef.value?.focus()
    scrollHighlightedIntoView()
  })
})

onBeforeUnmount(() => {
  stopBackRename()
  stopBackCreate()
  stopBackActionSheet()
  stopBackMobilePreview()
  clearLongPressTimer()
  clearTimeout(previewTimer)
  clearTimeout(copiedTimer)
})

defineExpose({
  focusSearch,
  startCreate: (type = 'file') => void startCreate(type),
  hasActiveOverlay,
})
</script>

<template>
  <div
    class="nfw-scrim"
    :class="{ 'is-mobile': isMobile, 'is-coarse': isTouch }"
    @pointerdown="onScrimPointerDown"
    @pointerup="onScrimPointerUp"
    @keydown="onWorkbenchKeydown"
  >
    <section
      ref="cardRef"
      class="nfw-card"
      :role="isMobile ? 'region' : 'dialog'"
      :aria-modal="isMobile ? undefined : 'true'"
      :aria-label="t('explorer.workbench.title')"
      tabindex="-1"
    >
      <!-- 顶部页头：固定 38px，带 1px 底部细分隔线 -->
      <header class="nfw-header">
        <div class="nfw-search">
          <AppIcon name="search" :size="14" class="nfw-search__icon" />
          <input
            ref="searchInputRef"
            v-model="searchQuery"
            type="text"
            class="nfw-search__input"
            :placeholder="t('explorer.search.placeholder')"
            :aria-label="t('explorer.search.placeholder')"
            autocomplete="off"
            spellcheck="false"
            @focus="onSearchFocus"
            @keydown="onSearchKeydown"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="nfw-search__clear"
            :title="t('app.cancel')"
            :aria-label="t('app.cancel')"
            @click="searchQuery = ''; searchInputRef?.focus()"
          >
            <AppIcon name="close" :size="12" />
          </button>
        </div>

        <div class="nfw-header__actions">
          <button
            type="button"
            class="nfw-icon-btn"
            :title="t('explorer.menu.newFile')"
            :aria-label="t('explorer.menu.newFile')"
            @click="startCreate('file')"
          >
            <AppIcon name="file-plus" :size="isTouch ? 18 : 15" />
          </button>
          <button
            type="button"
            class="nfw-icon-btn"
            :title="t('explorer.menu.newFolder')"
            :aria-label="t('explorer.menu.newFolder')"
            @click="startCreate('directory')"
          >
            <AppIcon name="folder-plus" :size="isTouch ? 18 : 15" />
          </button>
        </div>
      </header>

      <!-- 第一段：单行横向可滚动已打开标签胶囊条 -->
      <div
        class="nfw-tabs"
        role="region"
        :aria-label="t('explorer.workbench.openTabsLabel')"
      >
        <template v-if="hasAnyOpenTabs">
          <template v-for="(group, gIdx) in openTabGroups" :key="group.paneId">
            <span
              v-if="isMultiPaneTabs && gIdx > 0"
              class="nfw-tabs__divider"
              aria-hidden="true"
            ></span>
            <span v-if="isMultiPaneTabs" class="nfw-tabs__pane-tag">
              {{ t('explorer.workbench.paneLabel', { n: group.paneNumber }) }}
            </span>
            <div
              v-for="tab in group.items"
              :key="tab.id"
              class="nfw-tab"
              :class="{
                'is-previewing': isTabPreviewing(tab.id),
                'is-editor-active': tab.active,
                'is-pane-active': tab.paneActive,
              }"
              :title="tab.title"
            >
              <button
                type="button"
                class="nfw-tab__main"
                :aria-current="tab.active ? 'true' : undefined"
                @click="onClickOpenTab(tab)"
                @dblclick="onDoubleClickOpenTab(tab)"
                @keydown="onTabKeydown($event, tab)"
              >
                <AppIcon :name="tab.icon" :size="13" class="nfw-tab__icon" :class="tab.iconClass" />
                <span v-if="tab.active" class="nfw-tab__active-dot" aria-hidden="true"></span>
                <span class="nfw-tab__label">{{ tab.label }}</span>
                <span v-if="tab.dirty" class="nfw-tab__dirty" aria-hidden="true"></span>
              </button>
              <button
                v-if="!isTouch || isTabPreviewing(tab.id)"
                type="button"
                class="nfw-tab__close"
                :title="t('explorer.workbench.closeTab')"
                :aria-label="`${t('explorer.workbench.closeTab')}: ${tab.label}`"
                @click.stop="onCloseOpenTab(tab.id)"
              >
                <AppIcon name="close" :size="isTouch ? 14 : 11" />
              </button>
            </div>
          </template>
        </template>
        <span v-else class="nfw-tabs__empty">
          {{ t('explorer.workbench.noOpenTabs') }}
        </span>
      </div>

      <!-- 主体容器：第二段（文件树/搜索） + 分隔条 + 第三段（只读代码预览） -->
      <div ref="bodyRef" class="nfw-body" :class="{ 'is-resizing': resizingPreview }">
        <!-- 第二段：100% 宽度文件树 / 扁平模糊搜索结果 -->
        <div
          ref="listRef"
          class="nfw-tree"
          :class="{ 'is-drop-root': dropTargetId === 'root' }"
          role="tree"
          tabindex="0"
          :aria-label="t('app.sidebar.explorer')"
          @contextmenu="onTreeContextMenu"
          @dragover="onTreeDragOver"
          @dragleave="onTreeDragLeave"
          @drop="onTreeDrop"
        >
          <!-- 根目录行内新建 -->
          <div
            v-if="creating.active && creating.targetId === 'root'"
            class="nfw-create-row"
            :style="{ '--depth': 0 }"
          >
            <AppIcon
              :name="creating.type === 'file' ? 'file' : 'folder'"
              :size="14"
              class="nfw-create-row__icon"
            />
            <input
              ref="createInputRef"
              v-model="creating.value"
              type="text"
              class="nfw-create-row__input"
              :placeholder="creating.type === 'file' ? 'new.cpp' : t('explorer.menu.newFolder')"
              @keydown="onCreateKeydown"
              @blur="onCreateBlur"
            />
          </div>
          <p
            v-if="creating.active && creating.targetId === 'root' && creating.error"
            class="nfw-create-row__error"
          >
            {{ creating.error }}
          </p>

          <template v-if="displayRows.length">
            <template v-for="row in displayRows" :key="row.id">
              <div
                class="nfw-row"
                :class="{
                  'is-selected': highlightedId === row.id,
                  'is-dir': row.isDir,
                  'is-open-tab': !row.isDir && openTabSet.has(row.id),
                  'is-dragging': dragSourceId === row.id,
                  'is-drop-target': dropTargetId === row.id,
                  'is-renaming': renaming.id === row.id,
                }"
                :data-wb-id="row.id"
                :style="{ '--depth': isSearching ? 0 : row.depth }"
                :draggable="!isTouch && !isSearching && renaming.id !== row.id"
                role="treeitem"
                :aria-selected="highlightedId === row.id"
                :aria-expanded="row.isDir ? row.expanded : undefined"
                @click="onRowClick(row, $event)"
                @dblclick="onRowDoubleClick(row)"
                @contextmenu="onRowContextMenu($event, row)"
                @pointerdown="onRowPointerDown($event, row)"
                @pointermove="onRowPointerMove"
                @pointerup="onRowPointerUpOrCancel"
                @pointercancel="onRowPointerUpOrCancel"
                @dragstart="onRowDragStart($event, row)"
                @dragover="onRowDragOver($event, row)"
                @drop="onRowDrop($event, row)"
                @dragend="onRowDragEnd"
                @mousedown.middle.prevent
                @auxclick.middle.prevent="onRowMiddleClick(row)"
              >
                <span v-if="!isSearching" class="nfw-row__chevron" aria-hidden="true">
                  <AppIcon
                    v-if="row.isDir"
                    :name="row.expanded ? 'chevron' : 'chevron-right'"
                    :size="12"
                  />
                </span>
                <AppIcon
                  :name="row.isDir ? (row.expanded ? 'folder-open' : 'folder') : fileIconName(row.node.name)"
                  :size="14"
                  class="nfw-row__icon"
                  :class="row.isDir ? 'is-folder' : `is-${fileIconName(row.node.name)}`"
                />
                <input
                  v-if="renaming.id === row.id"
                  ref="renameInputRef"
                  v-model="renaming.value"
                  type="text"
                  class="nfw-rename-input"
                  autocomplete="off"
                  spellcheck="false"
                  @click.stop
                  @dblclick.stop
                  @keydown="onRenameKeydown"
                  @blur="onRenameBlur"
                />
                <template v-else>
                  <span class="nfw-row__name">{{ row.node.name }}</span>
                  <AppIcon
                    v-if="!row.isDir && isSolvedNode(row.node)"
                    name="check"
                    :size="12"
                    class="nfw-row__solved"
                    aria-hidden="true"
                  />
                  <span v-if="isSearching && row.parentPath !== '/'" class="nfw-row__path">
                    {{ row.parentPath }}
                  </span>
                </template>

                <button
                  v-if="isTouch && row.isDir && renaming.id !== row.id"
                  type="button"
                  class="nfw-row__more-btn"
                  :title="t('explorer.workbench.moreActions')"
                  :aria-label="`${t('explorer.workbench.moreActions')}: ${row.node.name}`"
                  @click.stop="openActionSheet(row.node)"
                >
                  <span class="nfw-dots" aria-hidden="true">···</span>
                </button>

                <div
                  v-if="!row.isDir && !isTouch && renaming.id !== row.id"
                  class="nfw-row__actions"
                  @click.stop
                  @dblclick.stop
                >
                  <button
                    type="button"
                    class="nfw-row-btn"
                    :class="{ 'is-opened': openTabSet.has(row.id) }"
                    :title="
                      openTabSet.has(row.id)
                        ? t('explorer.workbench.alreadyOpenTitle')
                        : t('explorer.workbench.addTabTitle')
                    "
                    @click="addBackgroundTab(row.node)"
                  >
                    {{ t('explorer.workbench.addTab') }}
                  </button>
                  <button
                    type="button"
                    class="nfw-row-btn"
                    :title="t('explorer.workbench.splitOpenTitle')"
                    @click="openInSplitAndClose(row.node)"
                  >
                    <AppIcon name="split" :size="11" />
                    <span>{{ t('explorer.workbench.splitOpen') }}</span>
                  </button>
                </div>
              </div>

              <p v-if="renaming.id === row.id && renaming.error" class="nfw-create-row__error">
                {{ renaming.error }}
              </p>

              <!-- 目录内行内新建 -->
              <template v-if="creating.active && creating.targetId === row.id">
                <div class="nfw-create-row" :style="{ '--depth': creating.depth }">
                  <AppIcon
                    :name="creating.type === 'file' ? 'file' : 'folder'"
                    :size="14"
                    class="nfw-create-row__icon"
                  />
                  <input
                    ref="createInputRef"
                    v-model="creating.value"
                    type="text"
                    class="nfw-create-row__input"
                    :placeholder="creating.type === 'file' ? 'new.cpp' : t('explorer.menu.newFolder')"
                    @keydown="onCreateKeydown"
                    @blur="onCreateBlur"
                  />
                </div>
                <p v-if="creating.error" class="nfw-create-row__error">
                  {{ creating.error }}
                </p>
              </template>
            </template>
          </template>

          <div v-else-if="!creating.active" class="nfw-tree__empty">
            {{ isSearching ? t('explorer.search.noResults') : t('explorer.emptyTree') }}
          </div>
        </div>

        <!-- 可拖拽分隔条 + [折叠/展开预览] 按钮（desktop-narrow 专属；mobile 由预览微页头按钮替代） -->
        <div
          v-if="!isTouch"
          class="nfw-splitter"
          :class="{ 'is-collapsed': previewCollapsed, 'is-active': resizingPreview }"
          role="separator"
          aria-orientation="horizontal"
          :aria-label="t('explorer.workbench.resizePreview')"
          @pointerdown="onResizePointerDown"
          @pointermove="onResizePointerMove"
          @pointerup="onResizePointerUp"
          @pointercancel="onResizePointerUp"
        >
          <span v-if="!previewCollapsed" class="nfw-splitter__grip" aria-hidden="true"></span>
          <button
            type="button"
            class="nfw-splitter__toggle"
            :title="
              previewCollapsed
                ? t('explorer.workbench.expandPreview')
                : t('explorer.workbench.collapsePreview')
            "
            :aria-expanded="!previewCollapsed"
            @pointerdown.stop
            @click.stop="togglePreviewCollapsed"
          >
            <AppIcon :name="previewCollapsed ? 'chevron-up' : 'chevron'" :size="12" />
            <span>
              {{
                previewCollapsed
                  ? t('explorer.workbench.expandPreview')
                  : t('explorer.workbench.collapsePreview')
              }}
            </span>
          </button>
        </div>

        <!-- 第三段：可折叠全宽只读代码预览 -->
        <section
          v-show="!isPreviewCollapsed"
          class="nfw-preview"
          :class="{ 'is-mobile-expanded': isTouch && mobilePreviewExpanded }"
          :style="previewStyle"
        >
          <header class="nfw-preview__head">
            <span class="nfw-preview__path" :title="previewFileNode?.path || ''">
              {{ previewFileNode ? previewFileNode.path : t('explorer.workbench.previewEmpty') }}
            </span>
            <div v-if="!isTouch && previewFileNode" class="nfw-preview__actions">
              <button
                type="button"
                class="nfw-preview-btn"
                :class="{ 'is-copied': copied }"
                @click="copyPreviewText"
              >
                <AppIcon :name="copied ? 'check' : 'copy'" :size="12" />
                <span>
                  {{ copied ? t('explorer.workbench.copied') : t('explorer.workbench.copyAll') }}
                </span>
              </button>
              <button
                type="button"
                class="nfw-preview-btn nfw-preview-btn--primary"
                @click="openAndClose(previewFileNode)"
              >
                <AppIcon name="edit" :size="12" />
                <span>{{ t('explorer.workbench.openEdit') }}</span>
              </button>
            </div>
            <div v-else-if="isTouch" class="nfw-preview__actions">
              <button
                type="button"
                class="nfw-preview-btn nfw-preview-btn--touch"
                :aria-label="
                  mobilePreviewExpanded
                    ? t('explorer.workbench.halfPreview')
                    : t('explorer.workbench.fullPreview')
                "
                @click="toggleMobilePreviewExpanded"
              >
                <AppIcon :name="mobilePreviewExpanded ? 'chevron' : 'chevron-up'" :size="14" />
                <span>
                  {{
                    mobilePreviewExpanded
                      ? t('explorer.workbench.halfPreview')
                      : t('explorer.workbench.fullPreview')
                  }}
                </span>
              </button>
              <button
                type="button"
                class="nfw-preview-btn nfw-preview-btn--touch"
                :aria-label="t('explorer.workbench.hidePreview')"
                @click="collapseMobilePreview"
              >
                <AppIcon name="close" :size="14" />
                <span>{{ t('explorer.workbench.hidePreview') }}</span>
              </button>
            </div>
          </header>

          <div class="nfw-preview__body">
            <div v-if="!previewFileNode" class="nfw-preview__placeholder">
              {{ t('explorer.workbench.previewEmpty') }}
            </div>
            <div v-else-if="previewLoading" class="nfw-preview__placeholder">
              {{ t('explorer.workbench.previewLoading') }}
            </div>
            <div v-else-if="previewError" class="nfw-preview__placeholder is-error">
              {{ previewError }}
            </div>
            <div v-else-if="!previewRawText" class="nfw-preview__placeholder">
              {{ t('explorer.workbench.emptyFile') }}
            </div>
            <pre
              v-else-if="previewHtml"
              class="nfw-preview__code"
            ><code v-html="previewHtml"></code></pre>
            <pre v-else class="nfw-preview__code"><code>{{ previewRawText }}</code></pre>
          </div>

          <!-- 移动端大拇指操作栏（热区 >= 44px，紧贴下方 48px 导航栏上方，不重复叠加 safe-area） -->
          <footer v-if="isTouch && previewFileNode" class="nfw-thumb-bar">
            <button
              type="button"
              class="nfw-thumb-btn"
              :class="{ 'is-copied': copied }"
              @click="copyPreviewText"
            >
              <AppIcon :name="copied ? 'check' : 'copy'" :size="15" />
              <span>
                {{ copied ? t('explorer.workbench.copied') : t('explorer.workbench.copyAll') }}
              </span>
            </button>
            <button
              v-if="!openTabSet.has(previewFileNode.id)"
              type="button"
              class="nfw-thumb-btn"
              @click="addBackgroundTab(previewFileNode)"
            >
              <AppIcon name="plus" :size="15" />
              <span>{{ t('explorer.workbench.addTab') }}</span>
            </button>
            <button
              type="button"
              class="nfw-thumb-btn nfw-thumb-btn--more"
              :aria-label="t('explorer.workbench.moreActions')"
              @click="openActionSheet(previewFileNode)"
            >
              <AppIcon name="ellipsis" :size="15" />
              <span>{{ t('explorer.workbench.moreActions') }}</span>
            </button>
            <button
              type="button"
              class="nfw-thumb-btn nfw-thumb-btn--primary"
              @click="openAndClose(previewFileNode)"
            >
              <AppIcon name="edit" :size="15" />
              <span>{{ t('explorer.workbench.openEdit') }}</span>
            </button>
          </footer>
        </section>
      </div>
    </section>

    <!-- desktop-narrow 右键菜单（Teleport 到 body，z-index: 120 高于工作台浮层） -->
    <ContextMenu
      v-if="contextMenu"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :items="contextMenu.items"
      @select="onContextMenuSelect"
      @close="closeContextMenu"
    />

    <!-- 共享二级弹窗：删除确认、导出落点、题目信息（基于原生 <dialog> Top Layer） -->
    <FileActionDialogs :actions="fileActions" />

    <!-- 移动端底部 Action Sheet（行高 >= 44px，隐藏键盘快捷键提示） -->
    <Teleport to="body">
      <div
        v-if="actionSheetNode"
        class="nfw-sheet-scrim"
        role="presentation"
        @click.self="closeActionSheet"
      >
        <div
          class="nfw-sheet"
          role="dialog"
          aria-modal="true"
          :aria-label="actionSheetNode.name"
        >
          <header class="nfw-sheet__head">
            <AppIcon
              :name="actionSheetNode.type === 'directory' ? 'folder' : fileIconName(actionSheetNode.name)"
              :size="16"
              class="nfw-sheet__icon"
            />
            <div class="nfw-sheet__meta">
              <div class="nfw-sheet__title">{{ actionSheetNode.name }}</div>
              <div class="nfw-sheet__path">{{ actionSheetNode.path }}</div>
            </div>
            <button
              type="button"
              class="nfw-sheet__close"
              :aria-label="t('app.cancel')"
              @click="closeActionSheet"
            >
              <AppIcon name="close" :size="16" />
            </button>
          </header>

          <div class="nfw-sheet__list" role="menu">
            <template v-for="(item, idx) in actionSheetItems" :key="item.id ?? `div-${idx}`">
              <hr v-if="item.divider" class="nfw-sheet__divider" aria-hidden="true" />
              <button
                v-else
                type="button"
                class="nfw-sheet__item"
                :class="{ 'is-danger': item.danger }"
                role="menuitem"
                @click="onActionSheetSelect(item)"
              >
                <span>{{ item.label }}</span>
              </button>
            </template>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 移动端「移动到…」目录选择器（基于原生 <dialog> Top Layer，先选目录再确认移动） -->
    <AppDialog
      v-if="moveTargetNode"
      icon="folder"
      size="sm"
      :title="t('explorer.workbench.moveTitle')"
      @close="closeMovePicker"
    >
      <template #subtitle>
        <span class="nfw-move__subtitle">{{ moveTargetNode.path }}</span>
      </template>

      <div class="nfw-move__list" role="listbox" :aria-label="t('explorer.workbench.moveTitle')">
        <button
          v-for="dest in moveDestinations"
          :key="dest.id"
          type="button"
          class="nfw-row nfw-move__item"
          :class="{ 'is-selected': moveSelectedId === dest.id }"
          :style="{ '--depth': dest.depth }"
          :disabled="dest.disabled"
          role="option"
          :aria-selected="moveSelectedId === dest.id"
          @click="selectMoveDestination(dest)"
        >
          <AppIcon name="folder" :size="14" class="nfw-row__icon" />
          <span class="nfw-row__name">{{ dest.name }}</span>
          <span v-if="dest.isCurrent" class="nfw-row__path nfw-move__current">
            {{ t('explorer.workbench.moveCurrent') }}
          </span>
        </button>
        <p v-if="!moveDestinations.length" class="nfw-move__empty">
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
  </div>
</template>

<style scoped>
.nfw-scrim {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--drawer-scrim);
  overscroll-behavior: contain;
  touch-action: none;
}

.nfw-card {
  width: min(94%, 680px);
  height: 82%;
  max-height: calc(100% - 16px);
  min-height: 280px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-sidebar-solid);
  color: var(--text);
  box-shadow: var(--shadow-float);
  overscroll-behavior: contain;
  outline: none;
  animation: nfw-enter 0.16s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes nfw-enter {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.985);
  }
}

/* ------------------------------------------------- 顶部页头（固定 38px） */

.nfw-header {
  flex: 0 0 38px;
  height: 38px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid var(--border-divider);
  background: var(--bg-panel-head);
  box-sizing: border-box;
}

.nfw-search {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border: 1px solid var(--border-soft);
  border-radius: 6px;
  background: var(--bg-input);
}

.nfw-search:focus-within {
  border-color: var(--accent);
}

.nfw-search__icon {
  flex: 0 0 auto;
  color: var(--text-faint);
}

.nfw-search__input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.nfw-search__input::placeholder {
  color: var(--text-faint);
}

.nfw-search__clear {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
}

:where(html.is-hoverable) .nfw-search__clear:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.nfw-header__actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
}

.nfw-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

:where(html.is-hoverable) .nfw-icon-btn:hover {
  background: var(--bg-hover);
  color: var(--text);
}

/* ------------------------------------------------- 第一段：已打开标签胶囊条 */

.nfw-tabs {
  --nfw-scroll-thumb: var(--border);
  flex: 0 0 auto;
  min-height: 32px;
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 4px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--border-divider);
  background: var(--bg-panel);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
  scrollbar-color: var(--nfw-scroll-thumb) transparent;
  overscroll-behavior-x: contain;
}

.nfw-tabs__divider {
  flex: 0 0 1px;
  width: 1px;
  height: 14px;
  margin: 0 4px;
  background: var(--border);
}

.nfw-tabs__pane-tag {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--text-faint);
  padding: 0 3px;
  user-select: none;
}

.nfw-tabs__empty {
  font-size: 12px;
  color: var(--text-faint);
  user-select: none;
}

.nfw-tab {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  max-width: 196px;
  height: 24px;
  border: 1px solid var(--border-soft);
  border-radius: 6px;
  background: var(--bg-control);
  color: var(--text-dim);
  overflow: hidden;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

/* 底层编辑器当前激活页签：柔和次级区分（配合文件名前小圆点），不抢占蓝色预览态 */
.nfw-tab.is-editor-active {
  border-color: var(--border);
  color: var(--text);
}

/* 当前正在预览的文件：蓝色外框 + 选中底色，与文件树选中态和下方预览区保持一致 */
.nfw-tab.is-previewing {
  border-color: var(--accent);
  background: var(--accent-face);
  color: var(--text);
}

:where(html.is-hoverable) .nfw-tab:not(.is-previewing):hover {
  background: var(--bg-control-hover);
  color: var(--text);
}

.nfw-tab__main {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 100%;
  min-width: 0;
  padding: 0 4px 0 7px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.nfw-tab__icon {
  flex: 0 0 auto;
}

.nfw-tab__active-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  border-radius: 4px;
  background: var(--text-active);
  opacity: 0.85;
}

.nfw-tab__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nfw-tab__dirty {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 4px;
  background: var(--warn);
}

/* 清理鼠标点击产生的默认浏览器聚焦轮廓；键盘聚焦框统一仅通过 :focus-visible 显示 */
.nfw-card button:focus:not(:focus-visible),
.nfw-tree:focus:not(:focus-visible) {
  outline: none;
}

.nfw-card button:focus-visible,
.nfw-tree:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.nfw-tab__close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-right: 2px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-faint);
  cursor: pointer;
}

:where(html.is-hoverable) .nfw-tab__close:hover {
  background: var(--bg-hover);
  color: var(--text);
}

/* ------------------------------------------------- 主体（树 + 分隔条 + 预览） */

.nfw-body {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.nfw-body.is-resizing {
  user-select: none;
}

/* ------------------------------------------------- 第二段：全宽文件树 / 搜索列表 */

.nfw-tree {
  --nfw-scroll-thumb: var(--border);
  flex: 1 1 0;
  min-height: 80px;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 4px 6px;
  outline: none;
  scrollbar-width: thin;
  scrollbar-color: var(--nfw-scroll-thumb) transparent;
  overscroll-behavior: contain;
}

.nfw-tree__empty {
  padding: 20px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--text-faint);
  user-select: none;
}

.nfw-row {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding-left: calc(var(--depth, 0) * 14px + 6px);
  padding-right: 6px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--text);
  cursor: pointer;
  user-select: none;
}

:where(html.is-hoverable) .nfw-row:hover {
  background: var(--bg-hover-soft);
}

.nfw-row.is-selected {
  background: var(--accent-face);
}

.nfw-row__chevron {
  flex: 0 0 14px;
  width: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-faint);
}

.nfw-row__icon {
  flex: 0 0 auto;
}

.nfw-row__name {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nfw-row__path {
  flex: 1 1 auto;
  min-width: 0;
  margin-left: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-faint);
}

.nfw-row__actions {
  flex: 0 0 auto;
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  opacity: 0;
  transition: opacity 0.1s ease;
}

.nfw-row.is-selected .nfw-row__actions,
.nfw-row:focus-within .nfw-row__actions {
  opacity: 1;
}

:where(html.is-hoverable) .nfw-row:hover .nfw-row__actions {
  opacity: 1;
}

.nfw-row-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--border-soft);
  border-radius: 4px;
  background: var(--bg-control);
  color: var(--text-dim);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

:where(html.is-hoverable) .nfw-row-btn:hover {
  border-color: var(--border);
  background: var(--bg-control-hover);
  color: var(--text);
}

.nfw-row-btn.is-opened {
  color: var(--accent-text);
  border-color: var(--accent-face-hover);
  background: var(--accent-face-soft);
}

/* 文件类型图标着色（与 FileTreeItem / EditorTabs 共享 base.css 令牌） */
.is-cpp {
  color: var(--icon-cpp);
}

.is-header {
  color: var(--icon-code);
}

.is-python {
  color: var(--icon-python);
}

.is-markdown {
  color: var(--icon-markdown);
}

.is-file,
.is-folder {
  color: var(--text-dim);
}

.is-codeforces {
  color: var(--icon-codeforces);
}

/* 行内新建 */
.nfw-create-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding-left: calc(var(--depth, 0) * 14px + 24px);
  padding-right: 8px;
}

.nfw-create-row__icon {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.nfw-create-row__input {
  flex: 1 1 auto;
  min-width: 0;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: var(--bg-input);
  color: var(--text);
  font: 400 13px/20px var(--font-mono, ui-monospace, monospace);
  outline: none;
}

.nfw-create-row__error {
  margin: 2px 10px 4px 28px;
  font-size: 12px;
  color: var(--fail);
}

/* ------------------------------------------------- 分隔条与折叠开关 */

.nfw-splitter {
  position: relative;
  flex: 0 0 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  border-top: 1px solid var(--border-divider);
  border-bottom: 1px solid var(--border-divider);
  background: var(--bg-panel-head);
  cursor: row-resize;
  user-select: none;
}

.nfw-splitter.is-collapsed {
  cursor: default;
  border-bottom: none;
}

.nfw-splitter__grip {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 28px;
  height: 3px;
  border-radius: 4px;
  background: var(--border);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.nfw-splitter.is-active .nfw-splitter__grip {
  background: var(--accent);
}

.nfw-splitter__toggle {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 18px;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

:where(html.is-hoverable) .nfw-splitter__toggle:hover {
  background: var(--bg-hover);
  color: var(--text);
}

/* ------------------------------------------------- 第三段：只读代码预览区 */

.nfw-preview {
  flex: 0 0 auto;
  min-height: 96px;
  max-height: 68%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-editor-pane);
}

.nfw-preview__head {
  flex: 0 0 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border-faint);
  background: var(--bg-panel);
}

.nfw-preview__path {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 400 12px/1 var(--font-mono, ui-monospace, monospace);
  color: var(--text-dim);
}

.nfw-preview__actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.nfw-preview-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-soft);
  border-radius: 4px;
  background: var(--bg-control);
  color: var(--text-dim);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

:where(html.is-hoverable) .nfw-preview-btn:hover {
  border-color: var(--border);
  background: var(--bg-control-hover);
  color: var(--text);
}

.nfw-preview-btn.is-copied {
  border-color: var(--ok-face);
  background: var(--ok-face);
  color: var(--ok);
}

.nfw-preview-btn--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--text-on-accent);
}

:where(html.is-hoverable) .nfw-preview-btn--primary:hover {
  border-color: var(--accent-hover);
  background: var(--accent-hover);
  color: var(--text-on-accent);
}

.nfw-preview__body {
  --nfw-scroll-thumb: var(--border);
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
  padding: 8px 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--nfw-scroll-thumb) transparent;
  overscroll-behavior: contain;
}

.nfw-preview__placeholder {
  padding: 16px 4px;
  font-size: 12px;
  color: var(--text-faint);
  user-select: none;
}

.nfw-preview__placeholder.is-error {
  color: var(--fail);
}

.nfw-preview__code {
  margin: 0;
  font: 400 12.5px/1.55 var(--font-mono, ui-monospace, monospace);
  color: var(--text);
  white-space: pre;
  tab-size: 4;
  user-select: text;
  -webkit-user-select: text;
  cursor: text;
}

/* Legacy scrollbar fallback for browsers without scrollbar-color support */
@supports not (scrollbar-color: auto) {
  .nfw-tabs,
  .nfw-tree,
  .nfw-preview__body {
    scrollbar-width: auto;
  }

  .nfw-tabs::-webkit-scrollbar,
  .nfw-tree::-webkit-scrollbar,
  .nfw-preview__body::-webkit-scrollbar {
    width: 6px;
    height: 6px;
  }

  .nfw-tabs::-webkit-scrollbar-thumb,
  .nfw-tree::-webkit-scrollbar-thumb,
  .nfw-preview__body::-webkit-scrollbar-thumb {
    background: var(--nfw-scroll-thumb);
    border-radius: 4px;
  }

  .nfw-tabs::-webkit-scrollbar-track,
  .nfw-tree::-webkit-scrollbar-track,
  .nfw-preview__body::-webkit-scrollbar-track {
    background: transparent;
  }
}

/* =====================================================================
 * mobile / coarse 触控适配（LAYOUT_SPEC §4.2）
 * 仅在 .nfw-scrim.is-mobile / .nfw-scrim.is-coarse 时生效，绝不干扰 desktop-narrow
 * ===================================================================== */

.nfw-scrim.is-mobile {
  position: relative;
  inset: auto;
  z-index: auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: stretch;
  background: var(--bg-sidebar-solid);
  touch-action: auto;
}

.nfw-scrim.is-mobile .nfw-card {
  flex: 1 1 0;
  width: 100%;
  height: 100%;
  max-height: none;
  min-height: 0;
  border: none;
  border-radius: 0;
  box-shadow: none;
  padding-top: env(safe-area-inset-top, 0px);
  padding-left: env(safe-area-inset-left, 0px);
  padding-right: env(safe-area-inset-right, 0px);
  box-sizing: border-box;
  animation: none;
}

.nfw-scrim.is-coarse .nfw-header {
  flex: 0 0 auto;
  height: auto;
  min-height: 56px;
  gap: 6px;
  padding: 6px 8px 6px 10px;
}

.nfw-scrim.is-coarse .nfw-search {
  min-height: var(--ctrl-h, 44px);
  height: var(--ctrl-h, 44px);
  padding: 0 4px 0 10px;
  border-radius: 6px;
}

.nfw-scrim.is-coarse .nfw-search__input {
  font-size: var(--font-size-input, 16px);
}

.nfw-scrim.is-coarse .nfw-search__clear {
  min-width: 36px;
  min-height: 36px;
  border-radius: 6px;
}

.nfw-scrim.is-coarse .nfw-header__actions {
  gap: 4px;
}

.nfw-scrim.is-coarse .nfw-icon-btn {
  min-width: var(--ctrl-h, 44px);
  min-height: var(--ctrl-h, 44px);
  width: var(--ctrl-h, 44px);
  height: var(--ctrl-h, 44px);
  border-radius: 6px;
}

.nfw-scrim.is-coarse .nfw-tabs {
  min-height: 44px;
  padding: 6px 10px;
  gap: 6px;
}

.nfw-scrim.is-coarse .nfw-tab {
  height: 32px;
  max-width: 224px;
  border-radius: 6px;
}

.nfw-scrim.is-coarse .nfw-tab__main {
  gap: 6px;
  padding: 0 9px;
  font-size: 13px;
}

.nfw-scrim.is-coarse .nfw-tab.is-previewing .nfw-tab__main {
  padding-right: 5px;
}

.nfw-scrim.is-coarse .nfw-tab__close {
  width: 26px;
  height: 26px;
  margin-right: 3px;
  border-radius: 6px;
  color: var(--text-dim);
}

.nfw-scrim.is-coarse .nfw-tree {
  padding: 4px 6px max(12px, env(safe-area-inset-bottom, 0px));
  scroll-padding-bottom: max(12px, env(safe-area-inset-bottom, 0px));
}

.nfw-scrim.is-mobile .nfw-tree {
  padding: 4px 6px 12px;
  scroll-padding-bottom: 12px;
}

.nfw-scrim.is-coarse .nfw-row,
.nfw-move__list .nfw-row {
  position: relative;
  height: var(--tree-row-h, 36px);
  min-height: var(--tree-row-h, 36px);
  margin: 0;
  gap: 6px;
  padding-top: 0;
  padding-bottom: 0;
  padding-left: calc(var(--depth, 0) * 14px + 6px);
  padding-right: 8px;
  border-radius: 6px;
  font-size: var(--font-size-body, 14px);
}

.nfw-scrim.is-coarse .nfw-row::before,
.nfw-move__list .nfw-row::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 12px;
  width: calc(var(--depth, 0) * 14px);
  background-image: repeating-linear-gradient(
    to right,
    var(--border-faint) 0 1px,
    transparent 1px 14px
  );
  pointer-events: none;
}

.nfw-scrim.is-coarse .nfw-row.is-selected,
.nfw-move__list .nfw-row.is-selected {
  box-shadow: inset 0 0 0 1.5px var(--accent);
}

.nfw-scrim.is-coarse .nfw-row__actions {
  display: none;
}

.nfw-scrim.is-coarse .nfw-create-row {
  height: var(--tree-row-h, 36px);
  min-height: var(--tree-row-h, 36px);
  margin: 0;
  padding-top: 0;
  padding-bottom: 0;
  padding-left: calc(var(--depth, 0) * 14px + 24px);
}

.nfw-scrim.is-coarse .nfw-create-row__input {
  min-height: 30px;
  font-size: var(--font-size-input, 16px);
}

.nfw-scrim.is-coarse .nfw-preview {
  height: 45%;
  min-height: 180px;
  max-height: 55%;
  border-top: 1px solid var(--border);
  animation: nfw-preview-slide-up 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.nfw-scrim.is-coarse .nfw-preview.is-mobile-expanded {
  height: 78%;
  max-height: 85%;
}

@keyframes nfw-preview-slide-up {
  from {
    opacity: 0;
    transform: translateY(18px);
  }
}

.nfw-scrim.is-coarse .nfw-preview__head {
  flex: 0 0 auto;
  height: auto;
  min-height: 44px;
  padding: 4px 8px 4px 12px;
}

.nfw-preview-btn--touch {
  min-height: 36px;
  min-width: 36px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
}

.nfw-thumb-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-top: 1px solid var(--border-divider);
  background: var(--bg-panel-head);
}

.nfw-thumb-btn {
  flex: 1 1 0;
  min-height: var(--ctrl-h, 44px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid var(--border-soft);
  border-radius: 6px;
  background: var(--bg-control);
  color: var(--text);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.nfw-thumb-btn.is-copied {
  border-color: var(--ok-face);
  background: var(--ok-face);
  color: var(--ok);
}

.nfw-thumb-btn--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--text-on-accent);
}

.nfw-thumb-btn--more {
  flex: 0 0 auto;
  padding: 0 12px;
}

/* ------------------------------------------------- 行内重命名、已通过标记、拖拽反馈与文件夹 ··· */

.nfw-row.is-dragging {
  opacity: 0.45;
}

.nfw-row.is-drop-target {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  box-shadow: inset 0 0 0 1.5px var(--accent);
}

.nfw-tree.is-drop-root {
  box-shadow: inset 0 0 0 1.5px var(--accent);
  border-radius: 6px;
}

.nfw-row__solved {
  flex: 0 0 auto;
  color: var(--ok);
}

.nfw-rename-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: var(--bg-input);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.nfw-scrim.is-coarse .nfw-rename-input {
  height: 30px;
  font-size: max(16px, var(--font-size-input, 16px));
}

.nfw-row__more-btn {
  flex: 0 0 auto;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
}

.nfw-row__more-btn:active {
  background: var(--bg-hover);
  color: var(--text);
}

.nfw-dots {
  font-size: 16px;
  line-height: 1;
  letter-spacing: 1px;
  font-weight: 600;
}

/* ------------------------------------------------- 移动端底部 Action Sheet */

.nfw-sheet-scrim {
  position: fixed;
  inset: 0;
  z-index: 125;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: var(--drawer-scrim);
  overscroll-behavior: contain;
}

.nfw-sheet {
  width: 100%;
  max-width: 560px;
  max-height: 78dvh;
  display: flex;
  flex-direction: column;
  border-radius: 14px 14px 0 0;
  border-top: 1px solid var(--border);
  background: var(--bg-sidebar-solid);
  color: var(--text);
  box-shadow: var(--shadow-float);
  padding-bottom: max(10px, env(safe-area-inset-bottom, 0px));
  overflow: hidden;
  animation: nfw-sheet-up 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes nfw-sheet-up {
  from {
    opacity: 0;
    transform: translateY(20px);
  }
}

.nfw-sheet__head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-divider);
}

.nfw-sheet__icon {
  flex: 0 0 auto;
  color: var(--text-dim);
}

.nfw-sheet__meta {
  flex: 1 1 auto;
  min-width: 0;
}

.nfw-sheet__title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nfw-sheet__path {
  font-size: 11.5px;
  color: var(--text-faint);
  font-family: var(--font-mono, ui-monospace, monospace);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nfw-sheet__close {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-dim);
  cursor: pointer;
}

.nfw-sheet__list {
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 8px;
}

.nfw-sheet__item {
  width: 100%;
  min-height: 44px;
  display: flex;
  align-items: center;
  padding: 0 14px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 15px;
  text-align: left;
  cursor: pointer;
}

.nfw-sheet__item:active {
  background: var(--bg-hover);
}

.nfw-sheet__item.is-danger {
  color: var(--danger-text);
}

.nfw-sheet__divider {
  margin: 6px 10px;
  border: none;
  border-top: 1px solid var(--border-divider);
}

/* ------------------------------------------------- 移动端「移动到…」目录选择器
   目录行复用文件树的 .nfw-row（触控尺寸 / 缩进参考线的规则见上方
   `.nfw-scrim.is-coarse .nfw-row, .nfw-move__list .nfw-row` 那几条），
   这里只保留下拉列表容器、按钮原生样式重置与「当前目录」标记。 */

.nfw-move__subtitle {
  font: 400 11.5px/16px var(--font-mono, ui-monospace, monospace);
}

.nfw-move__list {
  display: flex;
  flex-direction: column;
  max-height: 52dvh;
  padding: 2px 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* 把 <button> 还原成 .nfw-row 期望的普通行：去掉原生边框 / 底色 / 居中，字体继承文件树。
   其余高度、内边距、缩进步长、悬停与选中底色全部来自 .nfw-row。 */
.nfw-move__item {
  width: 100%;
  border: none;
  background: transparent;
  font-family: inherit;
  font-weight: inherit;
  text-align: left;
}

.nfw-move__item:not(:disabled):active {
  background: var(--bg-hover);
}

.nfw-move__item:disabled {
  cursor: default;
}

/* 焦点环收进行内。列表是 overflow-y: auto 的滚动容器（横向溢出会被一并裁掉），
   而全局 :focus-visible 给的是 outline-offset: 1px 的外扩环 —— 行宽又顶满列表内容区，
   外扩的那两三像素在左右两侧正好被列表裁掉，只剩上下两条横线。 */
.nfw-move__item:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

/* 「当前目录」标记沿用树里搜索结果的路径位（.nfw-row__path），只把它推到行尾 */
.nfw-move__current {
  flex: 0 0 auto;
  margin-left: auto;
  text-align: right;
}

.nfw-move__empty {
  margin: 12px 0;
  text-align: center;
  font-size: 13px;
  color: var(--text-faint);
}
</style>
