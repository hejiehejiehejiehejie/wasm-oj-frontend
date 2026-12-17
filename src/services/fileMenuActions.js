/**
 * fileMenuActions —— 宽屏 FileExplorer 与窄屏/移动端 NarrowFileWorkbench 共享的文件菜单构建与动作处理器。
 *
 * 严格避免复制粘贴两份文件操作逻辑：
 * - `buildFileMenuItems(node, options)`：生成文件/文件夹/空白区菜单项（快捷键标签随 `keymapSpec` 动态切换；
 *   移动端 Action Sheet 传 `hideShortcuts: true, includeMoveTo: true`）；
 * - `dispatchFileMenuAction(id, node, handlers)`：统一分发全部菜单动作；
 * - `useFileNodeActions(callbacks)`：复用删除确认、导出（下载 / 桌面壳落盘）、题目信息编辑、导入、移动与标记已通过逻辑。
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { formatCombo, useShortcutManager } from '../composables/useShortcutManager.js'
import { t } from '../i18n/index.js'
import { primaryModLabel } from './keymap.js'
import { watchBackLayer } from './backStack.js'
import {
  CAN_EXPORT_TO_DISK,
  canPickFolder,
  collectExport,
  exportAsZip,
  exportSingleFile,
  importInto,
  pickFromDisk,
  planImport,
} from './fileTransfer.js'
import {
  difficultyOptionsFor,
  difficultySystemFor,
  emptyMeta,
  normalizeMeta,
  openProblemUrl,
  problemUrlOf,
  todayISO,
} from './problemMeta.js'
import {
  solvedLockedOfUrl,
  solvedSourceOfUrl,
  toggleSolvedUrl,
} from './solvedIndex.js'
import { dirname } from './vfs/paths.js'
import {
  deleteNode,
  getNodeById,
  moveNode,
  toggleExpand,
  updateFileMeta,
  workspace,
} from './vfs/workspaceStore.js'
import { pruneNestedNodes } from './vfs/treeOps.js'

/** 删除确认弹窗里最多列几条路径 */
export const DELETE_LIST_MAX = 6

/** 取出这一行可安全打开的题目链接，拿不到就返回空串 */
export function problemUrl(node) {
  return problemUrlOf(node?.meta)
}

/** 在新标签页打开这一行的题目；拿不到链接时返回 false */
export function openProblem(node) {
  return openProblemUrl(node?.meta)
}

/** 切换这一行题目的「已通过」手动标记 */
export function toggleSolved(node) {
  const url = problemUrl(node)
  if (url) toggleSolvedUrl(url)
}

/**
 * 读取某个动作在当前快捷键方案下的展示文案。
 * @param {string} actionId
 * @returns {string}
 */
export function shortcutLabelOf(actionId) {
  const { bindings } = useShortcutManager()
  return bindings.value[actionId] ? formatCombo(bindings.value[actionId]) : ''
}

/**
 * 构建文件、文件夹或空白区右键菜单 / 移动端 Action Sheet 条目。
 *
 * @param {object|null} node 目标节点（null 表示树空白处）
 * @param {object} [options]
 * @param {number} [options.multiCount=1] 多选数量（>1 时导出/删除显示数量）
 * @param {boolean} [options.hideShortcuts=false] 是否隐藏右侧快捷键提示（移动端 Action Sheet 为 true）
 * @param {boolean} [options.includeMoveTo=false] 是否包含「移动到…」（移动端 Action Sheet 为 true）
 * @param {boolean} [options.includeFindFile=true] 是否包含「查找文件」
 * @returns {Array<object>}
 */
export function buildFileMenuItems(
  node,
  {
    multiCount = 1,
    hideShortcuts = false,
    includeMoveTo = false,
    includeFindFile = true,
  } = {},
) {
  const items = []
  const multi = multiCount > 1
  const keyText = (actionId) => (hideShortcuts ? '' : shortcutLabelOf(actionId))

  if (!node) {
    items.push({
      id: 'new-file',
      label: t('explorer.menu.newFile'),
      shortcut: keyText('new-file'),
    })
    items.push({ id: 'new-folder', label: t('explorer.menu.newFolder') })
    items.push({ divider: true })
    items.push({ id: 'import-file', label: t('explorer.menu.importFile') })
    if (canPickFolder()) items.push({ id: 'import-folder', label: t('explorer.menu.importFolder') })
    if (includeFindFile) {
      items.push({ divider: true })
      items.push({
        id: 'find-file',
        label: t('explorer.menu.findFile'),
        shortcut: keyText('find-file'),
      })
    }
    return items
  }

  if (node.type === 'file') {
    const link = problemUrl(node)
    if (link) {
      items.push({
        id: 'open-url',
        label: t('explorer.menu.openUrl'),
        ...(hideShortcuts
          ? {}
          : {
              shortcut: t('explorer.menu.openUrlPointer', { mod: primaryModLabel.value }),
              shortcutIcon: 'pointer',
            }),
      })
      const source = solvedSourceOfUrl(link)
      if (!solvedLockedOfUrl(link)) {
        items.push({
          id: 'toggle-solved',
          label: source === 'manual' ? t('cf.solved.unmark') : t('cf.solved.mark'),
        })
      }
    }
    items.push({ id: 'meta', label: t('explorer.menu.meta') })
    items.push({ divider: true })
    items.push({
      id: 'rename',
      label: t('explorer.menu.rename'),
      shortcut: keyText('rename-node'),
    })
    if (includeMoveTo) {
      items.push({
        id: 'move-to',
        label: t('explorer.menu.moveTo'),
      })
    }
    items.push({
      id: 'export',
      label: multi
        ? t('explorer.menu.exportMany', { n: multiCount })
        : t('explorer.menu.export'),
    })
    if (includeFindFile) {
      items.push({ divider: true })
      items.push({
        id: 'find-file',
        label: t('explorer.menu.findFile'),
        shortcut: keyText('find-file'),
      })
    }
  } else if (node.type === 'directory') {
    items.push({
      id: 'new-file',
      label: t('explorer.menu.newFile'),
      shortcut: keyText('new-file'),
    })
    items.push({ id: 'new-folder', label: t('explorer.menu.newFolder') })
    items.push({ divider: true })
    items.push({ id: 'import-file', label: t('explorer.menu.importFile') })
    if (canPickFolder()) items.push({ id: 'import-folder', label: t('explorer.menu.importFolder') })
    if (includeFindFile) {
      items.push({ divider: true })
      items.push({
        id: 'find-file',
        label: t('explorer.menu.findFile'),
        shortcut: keyText('find-file'),
      })
    }
    items.push({ divider: true })
    items.push({
      id: 'rename',
      label: t('explorer.menu.rename'),
      shortcut: keyText('rename-node'),
    })
    if (includeMoveTo) {
      items.push({
        id: 'move-to',
        label: t('explorer.menu.moveTo'),
      })
    }
    items.push({
      id: 'export',
      label: multi
        ? t('explorer.menu.exportMany', { n: multiCount })
        : t('explorer.menu.export'),
    })
  }

  items.push({ divider: true })
  items.push({
    id: 'delete',
    label: multi
      ? t('explorer.menu.deleteMany', { n: multiCount })
      : t('explorer.menu.delete'),
    shortcut: keyText('delete-node'),
    danger: true,
  })
  return items
}

/**
 * 统一分发菜单动作。
 *
 * @param {string} id 菜单项 id
 * @param {object|null} node 菜单作用节点（空白区菜单可传目标目录节点或 null）
 * @param {object} handlers 各端回调集合
 */
export function dispatchFileMenuAction(id, node, handlers) {
  if (id === 'find-file') handlers.onFindFile?.()
  else if (id === 'new-file') handlers.onNewFile?.(node)
  else if (id === 'new-folder') handlers.onNewFolder?.(node)
  else if (id === 'import-file') void handlers.onImportFile?.(node)
  else if (id === 'import-folder') void handlers.onImportFolder?.(node)
  // 根目录导出（触屏文件树空白处长按的根动作抽屉）：node 为 null 时导出整个工作区，
  // 不能落在下面的 `!node` 守卫之后被一并吞掉。
  else if (id === 'export') handlers.onExport?.(node)
  else if (!node) return
  else if (id === 'meta') handlers.onMeta?.(node)
  else if (id === 'open-url') handlers.onOpenUrl?.(node)
  else if (id === 'toggle-solved') handlers.onToggleSolved?.(node)
  else if (id === 'rename') handlers.onRename?.(node)
  else if (id === 'move-to') handlers.onMoveTo?.(node)
  else if (id === 'delete') handlers.onDelete?.(node)
}

/**
 * 判断是否允许将 `sourceNode` 移动到 `targetDirPath`。
 * 禁止：移入自身、移入自身子孙目录、或移入当前所在目录（无变化）。
 */
export function canMoveNodeTo(sourceNode, targetDirPath) {
  if (!sourceNode || !targetDirPath) return false
  const currentParent = dirname(sourceNode.path)
  if (currentParent === targetDirPath) return false
  if (sourceNode.type === 'directory') {
    if (targetDirPath === sourceNode.path) return false
    const prefix = sourceNode.path.endsWith('/') ? sourceNode.path : `${sourceNode.path}/`
    if (targetDirPath.startsWith(prefix)) return false
  }
  return true
}

/**
 * 收集工作区中所有可作为移动目标的目录选项（含根目录 `/`）。
 * @param {object} sourceNode
 * @returns {Array<{ id: string, name: string, path: string, depth: number, isCurrent: boolean, disabled: boolean }>}
 */
export function collectMoveDestinations(sourceNode) {
  if (!sourceNode) return []
  const currentParent = dirname(sourceNode.path)
  const list = [
    {
      id: 'root',
      name: t('explorer.workbench.moveToRoot'),
      path: '/',
      depth: 0,
      isCurrent: currentParent === '/',
      disabled: !canMoveNodeTo(sourceNode, '/'),
    },
  ]

  const walk = (nodes, depth) => {
    for (const node of nodes) {
      if (node.type !== 'directory') continue
      const isSelfOrDescendant =
        sourceNode.type === 'directory' &&
        (node.path === sourceNode.path || node.path.startsWith(`${sourceNode.path}/`))
      if (isSelfOrDescendant) continue
      list.push({
        id: node.id,
        name: node.name,
        path: node.path,
        depth,
        isCurrent: currentParent === node.path,
        disabled: !canMoveNodeTo(sourceNode, node.path),
      })
      if (node.children?.length) walk(node.children, depth + 1)
    }
  }
  walk(workspace.tree, 1)
  return list
}

/**
 * 共享的文件动作状态与处理器（删除确认、导出落点、题目信息编辑、导入与移动）。
 *
 * @param {object} [options]
 * @param {(message: string) => void} [options.onNotice]
 * @param {(deletedNodes: object[]) => void} [options.onAfterDelete]
 * @param {(cancelledList: object[]) => void} [options.onCancelDelete]
 * @param {(targetPath: string, firstId: string|null) => Promise<void>|void} [options.onRevealImported]
 * @param {(node: object, targetDirId: string) => Promise<void>|void} [options.onAfterMove]
 */
export function useFileNodeActions({
  onNotice = () => {},
  onAfterDelete = () => {},
  onCancelDelete = () => {},
  onRevealImported = () => {},
  onAfterMove = () => {},
} = {}) {
  const pendingDelete = ref([])
  const hasDirectory = computed(() => pendingDelete.value.some((node) => node.type === 'directory'))
  const pendingExport = ref([])
  const transferBusy = ref(false)

  const transferPhase = ref(null)
  let transferPhaseTimer = 0
  let transferPhaseToken = 0

  function beginTransferNotice(key, params) {
    const token = ++transferPhaseToken
    window.clearTimeout(transferPhaseTimer)
    transferPhaseTimer = window.setTimeout(() => {
      if (token === transferPhaseToken) transferPhase.value = { key, params }
    }, 120)
    return token
  }

  function endTransferNotice(token) {
    if (token !== transferPhaseToken) return
    transferPhaseToken += 1
    window.clearTimeout(transferPhaseTimer)
    transferPhase.value = null
  }

  const transferNotice = computed(() => {
    const phase = transferPhase.value
    return phase ? t(phase.key, phase.params) : ''
  })

  // 题目信息弹窗状态
  const metaTarget = ref(null)
  const metaForm = ref(emptyMeta())
  const metaError = ref('')
  const metaSystem = computed(() => difficultySystemFor(metaForm.value.oj))
  const metaDifficultyOptions = computed(() => difficultyOptionsFor(metaForm.value.oj))

  function pruneNested(ids) {
    return pruneNestedNodes(ids.map((id) => getNodeById(id)).filter(Boolean))
  }

  function selectionFor(id, { useMultiSelection = true } = {}) {
    if (!getNodeById(id)) return []
    const ids =
      useMultiSelection &&
      workspace.selectedIds.includes(id) &&
      workspace.selectedIds.length > 1
        ? workspace.selectedIds
        : [id]
    return pruneNested(ids)
  }

  // ---- 删除
  function requestDelete(id, options) {
    const nodes = selectionFor(id, options)
    if (nodes.length) pendingDelete.value = nodes
  }

  function cancelDelete() {
    const list = pendingDelete.value
    pendingDelete.value = []
    onCancelDelete(list)
  }

  async function confirmDelete() {
    const list = pendingDelete.value
    pendingDelete.value = []
    let failed = 0
    const token = beginTransferNotice('explorer.transfer.deleting', { n: list.length })
    try {
      for (const node of list) {
        try {
          await deleteNode(node.path)
        } catch {
          failed += 1
        }
      }
    } finally {
      endTransferNotice(token)
    }
    if (failed) onNotice(t('explorer.deleteFailed', { n: failed }))
    onAfterDelete(list)
  }

  // ---- 导出
  /**
   * @param {string|null} id 目标节点 id；`'root'` / 空值 = 导出整个工作区（触屏根抽屉）
   */
  function requestExport(id, options) {
    const rootExport = !id || id === 'root'
    const nodes = rootExport ? [...workspace.tree] : selectionFor(id, options)
    if (!nodes.length) {
      if (rootExport) onNotice(t('explorer.transfer.exportEmpty'))
      return
    }
    if (CAN_EXPORT_TO_DISK) {
      pendingExport.value = nodes
      return
    }
    void runExportDownload(nodes)
  }

  function cancelExport() {
    pendingExport.value = []
  }

  async function runExportDownload(nodes) {
    pendingExport.value = []
    transferBusy.value = true
    const token = beginTransferNotice('explorer.transfer.exporting', { n: nodes.length })
    try {
      if (nodes.length === 1 && nodes[0].type === 'file') {
        await exportSingleFile(nodes[0])
        onNotice(t('explorer.transfer.exportAs', { name: nodes[0].name }))
        return
      }
      const { name, files, skipped } = await exportAsZip(nodes)
      if (!files) {
        onNotice(t('explorer.transfer.exportEmpty'))
        return
      }
      let text = t('explorer.transfer.exportAs', { name })
      if (skipped) text += t('explorer.transfer.exportSkipped', { k: skipped })
      onNotice(text)
    } catch (error) {
      onNotice(error.message || t('explorer.transfer.exportFailed'))
    } finally {
      transferBusy.value = false
      endTransferNotice(token)
    }
  }

  async function runExportToDisk(nodes) {
    pendingExport.value = []
    transferBusy.value = true
    const token = beginTransferNotice('explorer.transfer.exporting', { n: nodes.length })
    try {
      const { entries, files, skipped } = await collectExport(nodes)
      if (!files) {
        onNotice(t('explorer.transfer.exportEmpty'))
        return
      }
      const dir = await invoke('export_choose')
      if (!dir) return
      let written = 0
      let overwritten = 0
      let failed = 0
      try {
        for (const entry of entries) {
          try {
            if (entry.path.endsWith('/')) {
              await invoke('export_mkdir', { rel: entry.path.slice(0, -1) })
              continue
            }
            const report = await invoke('export_write', {
              rel: entry.path,
              content: new TextDecoder().decode(entry.data),
            })
            written += 1
            if (report?.overwritten) overwritten += 1
          } catch {
            failed += 1
          }
        }
      } finally {
        await invoke('export_close')
      }
      if (!written && failed) {
        onNotice(t('explorer.transfer.exportFailed'))
        return
      }
      let text = overwritten
        ? t('explorer.transfer.exportToDiskOverwrite', { n: written, dir, k: overwritten })
        : t('explorer.transfer.exportToDiskDone', { n: written, dir })
      if (skipped || failed) {
        text += t('explorer.transfer.exportSkipped', { k: skipped + failed })
      }
      onNotice(text)
    } catch (error) {
      onNotice(error.message || t('explorer.transfer.exportFailed'))
    } finally {
      transferBusy.value = false
      endTransferNotice(token)
    }
  }

  // ---- 导入
  function announceImportInline({ kind, imported = 0, skipped = 0, message = '' }) {
    if (kind === 'empty') return onNotice(t('explorer.transfer.importEmpty'))
    if (kind === 'failed') return onNotice(message || t('explorer.transfer.importFailed'))
    onNotice(
      skipped
        ? t('explorer.transfer.importSkipped', { n: imported, k: skipped })
        : t('explorer.transfer.importDone', { n: imported }),
    )
  }

  async function importItems(targetPath, items, { announce = announceImportInline } = {}) {
    if (!items.length) {
      announce({ kind: 'empty', path: targetPath })
      return null
    }
    if (transferBusy.value) return null
    transferBusy.value = true
    const token = beginTransferNotice('explorer.transfer.importing', { n: items.length })
    try {
      const stats = await importInto(targetPath, items)
      if (stats.imported) {
        announce({ kind: 'done', path: targetPath, imported: stats.imported, skipped: stats.skipped })
      } else {
        announce({ kind: 'empty', path: targetPath })
      }
      await onRevealImported(targetPath, stats.firstId)
      return stats
    } catch (error) {
      announce({ kind: 'failed', path: targetPath, message: error.message || '' })
      return null
    } finally {
      transferBusy.value = false
      endTransferNotice(token)
    }
  }

  async function runImport(mode, targetPath = '/') {
    if (transferBusy.value) return
    const files = await pickFromDisk({ directory: mode === 'folder' })
    if (!files.length) return
    await importItems(targetPath, planImport(files))
  }

  // ---- 题目信息
  function beginEditMeta(node) {
    const saved = node.meta ?? {}
    metaForm.value = {
      url: saved.url ?? '',
      oj: saved.oj ?? '',
      difficulty: saved.difficulty ?? '',
      date: saved.date || todayISO(),
      timeLimit: saved.timeLimit ? String(saved.timeLimit / 1000) : '',
      checker: saved.checker ?? '',
    }
    metaError.value = ''
    metaTarget.value = node
  }

  function cancelMeta() {
    metaTarget.value = null
    metaError.value = ''
  }

  function onOjChange() {
    metaForm.value.difficulty = ''
  }

  async function confirmMeta() {
    const node = metaTarget.value
    if (!node) return
    try {
      const form = {
        ...metaForm.value,
        timeLimit: metaForm.value.timeLimit ? Math.round(Number(metaForm.value.timeLimit) * 1000) : 0,
      }
      await updateFileMeta(node.path, normalizeMeta(form))
      metaTarget.value = null
    } catch (error) {
      metaError.value = error.message || t('explorer.saveFailed')
    }
  }

  // ---- 移动
  async function moveNodeToDirectory(node, targetDirPath, targetDirId = 'root') {
    if (!node || !canMoveNodeTo(node, targetDirPath)) return false
    try {
      await moveNode(node.path, targetDirPath)
      if (targetDirId && targetDirId !== 'root' && !workspace.expandedIds.includes(targetDirId)) {
        toggleExpand(targetDirId)
      }
      await onAfterMove(node, targetDirId)
      return true
    } catch (error) {
      onNotice(error?.message || t('explorer.moveFailed'))
      return false
    }
  }

  const stopBackDelete = watchBackLayer(() => pendingDelete.value.length > 0, cancelDelete)
  const stopBackExport = watchBackLayer(() => pendingExport.value.length > 0, cancelExport)

  onBeforeUnmount(() => {
    stopBackDelete()
    stopBackExport()
    window.clearTimeout(transferPhaseTimer)
  })

  return {
    pendingDelete,
    hasDirectory,
    pendingExport,
    transferBusy,
    transferNotice,
    metaTarget,
    metaForm,
    metaError,
    metaSystem,
    metaDifficultyOptions,
    requestDelete,
    cancelDelete,
    confirmDelete,
    requestExport,
    cancelExport,
    runExportDownload,
    runExportToDisk,
    runImport,
    importItems,
    beginEditMeta,
    cancelMeta,
    onOjChange,
    confirmMeta,
    moveNodeToDirectory,
  }
}
