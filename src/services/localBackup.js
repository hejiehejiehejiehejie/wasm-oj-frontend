/**
 * localBackup —— 跨域名 / 跨站点的手动搬家：把本机数据打成一个 JSON，带到另一个域名导入。
 *
 * 【为什么需要它】`www.998244353.best` 与 `www.998244353.cn` 是两个独立 origin，
 * localStorage、IndexedDB、Cache Storage 全部按 origin 隔离，`.best` / `.cn` 又是
 * 不同注册域，连父域 Cookie 这条路都没有。浏览器层面没有「直接互通」的 API，
 * 所以这里只做一次性迁移：导出 → 换域名 → 导入。
 *
 * 【文件里有什么】
 * - localStorage 里所有 `cp.*` 键，**排除**设备事实与缓存标记（见 EXCLUDED_KEYS）；
 * - VFS 工作区的节点与正文，含题目 meta / 抓题 config；
 * - 节点 id 原样保留 —— `cp.openTabs`、`cp.editorPanes` 按 id 记页签与分屏，
 *   重新生成 id 会让导入后的页签全部失效。
 *
 * 【刻意不包含】Cache Storage 里的编译器 / 渲染器资产、IndexedDB 里的纯缓存库
 * （`cp-cf` / `cp-pch`）、PWA 安装状态与 Service Worker。它们换域名后重新下载即可。
 *
 * 【导入的覆盖语义】网页版直接重写 `cp-vfs` 的 nodes / contents 两张表（保留 id），
 * 随后由调用方刷新页面；本机文件夹工作区（桌面端）走 provider 合并写入，
 * 只覆盖同名路径，不删除当前目录里多出来的文件。
 */
import { flush } from './autoSave.js'
import { downloadBlob } from './fileTransfer.js'
import { VFS_DB_NAME } from './storageNames.js'
import { commitTransaction, openDatabase } from './vfs/idb.js'
import { getVFS } from './vfs/vfsFactory.js'

/** 备份文件的身份标记：别的 JSON 落进来要能一眼认出来 */
export const BACKUP_APP = '998244353'
export const BACKUP_KIND = 'local-backup'
export const BACKUP_VERSION = 1

/** 单个文件的上限：工作区是文本，再大就更像误选了一个二进制包 */
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024

// 与 LocalVFSProvider 的 DB_VERSION 保持一致；那边升库时这里一起改。
const VFS_DB_VERSION = 1
const NODES_STORE = 'nodes'
const CONTENTS_STORE = 'contents'

const ROOT_NODE = {
  id: 'root',
  name: '',
  type: 'directory',
  path: '/',
  parentId: null,
  createdAt: 0,
  updatedAt: 0,
}

/**
 * 不进备份的键：它们描述的是「这台设备此刻的事实」，换域名后要么自动重算，
 * 要么本来就不成立（与 cloudProfile.js 的 SYNC_KEYS 排除口径一致）。
 */
const EXCLUDED_KEYS = new Set([
  // 工作区模式与绝对路径：换一台机器 / 换一个域名就是另一套事实
  'cp.workspaceMode',
  'cp.workspaceRoot',
  // 运行时资产「这台设备下好了没有」：由缓存探针重新判断
  'cp.localRuntime.clangReady',
  'cp.localRuntime.pythonReady',
  'cp.localRuntime.markdownReady',
  'cp.cfPicker.ready',
  // 下载失败现场 / 安装时间：纯诊断痕迹
  'cp.toolchain.lastFailure',
  'cp.toolchain.lastInstalledAt',
  'cp.pchAssetBad',
  'cp.pchUnsupported',
  // 一次性跨刷新通知：只该活在那一次刷新里
  'cp.flashNotice',
  // 设备令牌是写入云端的 bearer 凭据：备份文件会被下载、转发、扔进网盘，
  // 带上它等于把「改这份公开配置」的权限一起送出去。账号 handle 保留，换域名后重新验证一次即可。
  'cp.cloudToken',
  // 悬浮倒计时卡的窗口位置与尺寸跟的是这块屏幕，不是这个人
  'cp.countdown',
])

function createError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function isPortableKey(key) {
  return typeof key === 'string' && key.startsWith('cp.') && !EXCLUDED_KEYS.has(key)
}

// ------------------------------------------------------------ 导出

/** 把本机所有可迁移的 localStorage 键读成 `{ 键: 原始字符串 }` */
function collectStorage() {
  const storage = {}
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (!isPortableKey(key)) continue
      const raw = window.localStorage.getItem(key)
      if (raw !== null) storage[key] = raw
    }
  } catch {
    /* 隐私模式 / 存储被禁用：能读多少算多少 */
  }
  return storage
}

/**
 * 节点记录只留工作区真正需要的字段。
 * `children` 是 getTree() 的临时组装；`binary` / `size` / `mtimeMs` 只属于本机文件夹，
 * 搬进虚拟工作区没有意义。
 */
function nodeRecord(node) {
  const record = {
    id: node.id,
    name: typeof node.name === 'string' ? node.name : '',
    type: node.type,
    path: node.path,
    parentId: typeof node.parentId === 'string' ? node.parentId : null,
    createdAt: Number.isFinite(node.createdAt) ? node.createdAt : 0,
    updatedAt: Number.isFinite(node.updatedAt) ? node.updatedAt : 0,
  }
  if (node.meta && typeof node.meta === 'object') record.meta = node.meta
  if (node.config && typeof node.config === 'object') record.config = node.config
  return record
}

/**
 * 读出当前工作区的全部节点与正文。
 * 读不出正文的文件（本机文件夹里的二进制 / 已被删除）整条跳过，不把空内容写进备份。
 */
async function collectWorkspace() {
  const vfs = getVFS()
  const tree = await vfs.getTree()
  const nodes = [{ ...ROOT_NODE }]
  const contents = []

  const walk = async (list) => {
    for (const node of list) {
      if (node.type === 'directory') {
        nodes.push(nodeRecord(node))
        await walk(node.children ?? [])
        continue
      }
      try {
        const content = await vfs.readFile(node.path)
        nodes.push(nodeRecord(node))
        contents.push({ id: node.id, content: String(content ?? '') })
      } catch {
        /* 读不出来就不搬这一个文件 */
      }
    }
  }

  await walk(tree)
  return { nodes, contents }
}

/**
 * 数一下当前工作区里有多少个文件。
 *
 * 插件迁移的确认卡要在**取正文之前**说清「导入会覆盖当前 N 个文件」，
 * 所以不能靠 buildLocalBackup（那会把所有正文都读一遍）。读不出来就按 0 算 ——
 * 这句只是提示，不该因为它失败就挡住迁移。
 */
export async function countWorkspaceFiles() {
  try {
    const tree = await getVFS().getTree()
    let count = 0
    const walk = (list) => {
      for (const node of list) {
        if (node.type === 'directory') walk(node.children ?? [])
        else count += 1
      }
    }
    walk(tree)
    return count
  } catch {
    return 0
  }
}

/** 本地时间戳：`20261204-1530`，只用于文件名，不参与任何判定 */
function fileStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}`
  )
}

/**
 * 生成一份备份文本（不下载）。
 * 插件迁移只需要文本；文件导出在它外面再套一层 Blob。返回值里的 stats 用于界面提示。
 */
export async function buildLocalBackup() {
  // 导出前把编辑器里还在 debounce 的正文写回 VFS，否则备份拿到的是上一拍的内容。
  await flush()
  const storage = collectStorage()
  const workspace = await collectWorkspace()
  const payload = {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    origin: window.location.origin,
    storage,
    workspace,
  }
  return {
    text: JSON.stringify(payload),
    stats: {
      settings: Object.keys(storage).length,
      files: workspace.contents.length,
      dirs: Math.max(0, workspace.nodes.filter((node) => node.type === 'directory').length - 1),
    },
  }
}

/**
 * 导出全部可迁移数据并触发下载。
 * @returns {Promise<{ settings: number, files: number, dirs: number, bytes: number }>}
 */
export async function exportLocalBackup() {
  const { text, stats } = await buildLocalBackup()
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
  downloadBlob(blob, `998244353-backup-${fileStamp()}.json`)
  return { ...stats, bytes: blob.size }
}

// ------------------------------------------------------------ 导入：校验

/**
 * 校验一个节点。只认工作区契约里真正会被读到的字段，多余字段一律丢掉 ——
 * 备份文件在用户手里，可能是手改过 / 别处来的 JSON。
 */
function normalizeNode(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (raw.type !== 'file' && raw.type !== 'directory') return null
  if (typeof raw.path !== 'string' || !raw.path.startsWith('/')) return null
  const node = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    type: raw.type,
    path: raw.path,
    parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  }
  if (raw.meta && typeof raw.meta === 'object') node.meta = raw.meta
  if (raw.config && typeof raw.config === 'object') node.config = raw.config
  return node
}

function normalizeWorkspace(raw) {
  const nodes = []
  const seen = new Set()
  for (const item of Array.isArray(raw?.nodes) ? raw.nodes : []) {
    const node = normalizeNode(item)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    nodes.push(node)
  }
  // root 是工作区的锚点：备份里没有就补一个空根，至少不让导入直接失败
  if (!seen.has(ROOT_NODE.id)) {
    nodes.unshift({ ...ROOT_NODE })
    seen.add(ROOT_NODE.id)
  }
  // 父节点不存在的记录不会出现在树里，留在库里只是垃圾
  const valid = nodes.filter(
    (node) => node.id === ROOT_NODE.id || node.parentId === null || seen.has(node.parentId),
  )

  const contents = []
  const contentIds = new Set()
  for (const item of Array.isArray(raw?.contents) ? raw.contents : []) {
    if (!item || typeof item !== 'object') continue
    if (typeof item.id !== 'string' || !seen.has(item.id) || contentIds.has(item.id)) continue
    if (typeof item.content !== 'string') continue
    contentIds.add(item.id)
    contents.push({ id: item.id, content: item.content })
  }

  return { nodes: valid, contents }
}

function normalizeStorage(raw) {
  const storage = {}
  if (!raw || typeof raw !== 'object') return storage
  for (const key of Object.keys(raw)) {
    if (!isPortableKey(key)) continue
    const value = raw[key]
    if (typeof value === 'string') storage[key] = value
  }
  return storage
}

/**
 * 解析并校验备份文本。
 * 抛出的错误带 `code`：`invalid`（格式不对）/ `tooLarge`（超过上限）/
 * `unsupported-version`（来自更新版本的站点 —— 提示刷新，而不要把它当坏数据清掉）。
 * @param {string} text
 */
export function parseLocalBackup(text) {
  if (typeof text !== 'string' || !text) throw createError('invalid')
  if (text.length > MAX_BACKUP_BYTES) throw createError('tooLarge')

  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw createError('invalid')
  }
  if (!data || typeof data !== 'object') throw createError('invalid')
  if (data.app !== BACKUP_APP || data.kind !== BACKUP_KIND) throw createError('invalid')
  if (!Number.isInteger(data.version) || data.version < 1) throw createError('invalid')
  if (data.version > BACKUP_VERSION) throw createError('unsupported-version')

  return {
    version: data.version,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    origin: typeof data.origin === 'string' ? data.origin : '',
    storage: normalizeStorage(data.storage),
    workspace: normalizeWorkspace(data.workspace),
  }
}

// ------------------------------------------------------------ 导入：落盘

/** 网页版虚拟工作区：整库重写，保留节点 id（页签 / 分屏存档按 id 引用） */
async function writeWorkspaceToIdb(workspace) {
  const db = await openDatabase(VFS_DB_NAME, VFS_DB_VERSION, (database) => {
    if (!database.objectStoreNames.contains(NODES_STORE)) {
      database.createObjectStore(NODES_STORE, { keyPath: 'id' })
    }
    if (!database.objectStoreNames.contains(CONTENTS_STORE)) {
      database.createObjectStore(CONTENTS_STORE, { keyPath: 'id' })
    }
  })
  if (!db) throw createError('storage')

  try {
    const written = await commitTransaction(db, [NODES_STORE, CONTENTS_STORE], 'readwrite', (tx) => {
      const nodesStore = tx.objectStore(NODES_STORE)
      const contentsStore = tx.objectStore(CONTENTS_STORE)
      nodesStore.clear()
      contentsStore.clear()
      for (const node of workspace.nodes) nodesStore.put(node)
      for (const record of workspace.contents) contentsStore.put(record)
    })
    if (!written) throw createError('storage')
  } finally {
    db.close()
  }

  return {
    files: workspace.contents.length,
    dirs: Math.max(0, workspace.nodes.filter((node) => node.type === 'directory').length - 1),
  }
}

/** 本机文件夹工作区（桌面端）：按路径合并写入，只覆盖同名文件，不删多余文件 */
async function writeWorkspaceToProvider(workspace) {
  const vfs = getVFS()
  const contents = new Map(workspace.contents.map((record) => [record.id, record.content]))
  const dirs = workspace.nodes
    .filter((node) => node.type === 'directory' && node.path !== '/')
    .sort((a, b) => a.path.length - b.path.length)
  const files = workspace.nodes.filter((node) => node.type === 'file')
  const stats = { files: 0, dirs: 0 }

  await vfs.batch(async () => {
    for (const dir of dirs) {
      const existing = await vfs.stat(dir.path)
      if (existing) continue
      try {
        await vfs.createDirectory(dir.path)
        stats.dirs += 1
      } catch {
        /* 父目录缺失 / 撞名：跳过这一条，后面的文件会如实报失败 */
      }
    }

    for (const file of files) {
      try {
        await vfs.writeFile(file.path, contents.get(file.id) ?? '')
        stats.files += 1
        if (file.meta) await vfs.setMeta(file.path, file.meta)
        if (file.config) await vfs.setConfig(file.path, file.config)
      } catch {
        /* 单个文件失败不毁掉整趟导入 */
      }
    }
  })

  return stats
}

function writeStorage(storage) {
  let applied = 0
  for (const key of Object.keys(storage)) {
    try {
      window.localStorage.setItem(key, storage[key])
      applied += 1
    } catch {
      /* 配额满 / 隐私模式：这一个没写进去 */
    }
  }
  return applied
}

/**
 * 把一份已解析的备份写进本机。工作区先写、localStorage 后写 ——
 * 设置里的键一旦先落盘，页面上的 watch 可能在重载前把它再写一遍。
 * @param {ReturnType<typeof parseLocalBackup>} backup
 */
export async function applyLocalBackup(backup) {
  const vfs = getVFS()
  const workspace = vfs.capabilities.realFolder
    ? await writeWorkspaceToProvider(backup.workspace)
    : await writeWorkspaceToIdb(backup.workspace)
  return { ...workspace, settings: writeStorage(backup.storage) }
}
