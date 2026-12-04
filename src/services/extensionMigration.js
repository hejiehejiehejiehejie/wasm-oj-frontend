/**
 * extensionMigration —— 有浏览器插件时的「无文件」跨域名搬家。
 *
 * 网页把 localBackup 生成的快照交给扩展，扩展只在 session 存储里暂存（不落盘、不上传）；
 * 用户在另一个域名打开本站时，App 先 `peek` 一份几百字节的 meta 并弹确认，确认后才
 * `pull` 正文、导入、清快照。没有插件或扩展太旧时，这条链路完全不出现，
 * 设置页里仍可下载 JSON 手动搬运。
 *
 * 【两阶段拉取】源域名刷新时只读 meta，目标域名在用户点「导入并覆盖」之前也不碰正文 ——
 * 一份 10 MB 的工作区不会因为「打开了一次页面」就跨进程搬两遍。
 *
 * 【压缩】正文超过阈值且浏览器支持 CompressionStream 时先 gzip 再 base64 存入扩展，
 * session 配额按压缩后的 UTF-8 字节算，纯文本 JSON 通常只剩 1/5 到 1/10。
 *
 * 【关闭 ≠ 清除】点关闭 / 按 Esc 只在本标签页的 sessionStorage 记下这次 snapshotId，
 * 本会话不再自动弹；快照仍留在扩展里，设置页的「检查待导入快照」随时能再拉出来。
 * 只有明确点「忽略并清除」才真正删掉。
 */
import { shallowRef } from 'vue'
import {
  canMigrateData,
  clearMigrationSnapshot,
  peekMigrationSnapshot,
  pullMigrationSnapshot,
  pushMigrationSnapshot,
} from '../composables/useCompanionBridge.js'
import { t } from '../i18n/index.js'
import {
  applyLocalBackup,
  BACKUP_VERSION,
  buildLocalBackup,
  countWorkspaceFiles,
  parseLocalBackup,
} from './localBackup.js'
import { notifyAfterReload } from './notifications.js'

/** 待用户确认的插件迁移数据；App.vue 据此弹确认卡。
 *  shallowRef：里面的工作区节点要原样交给 IndexedDB，不能被 Vue 包成 Proxy。 */
export const incomingMigration = shallowRef(null)

/** 本域名自己交给插件、还在等另一个域名取回的快照 meta；设置页据此显示「已暂存」。 */
export const stashedMigration = shallowRef(null)

/** 扩展里单份快照的暂存上限（压缩后的 UTF-8 字节）。
 *  chrome.storage.session.QUOTA_BYTES 是整个扩展全局 10 MiB，留 2 MiB 给键名与别的会话数据。 */
export const MIGRATE_MAX_BYTES = 8 * 1024 * 1024

/** 低于这个体积不压：小包 gzip + base64 反而更大，也省掉一次异步编解码 */
const GZIP_THRESHOLD_BYTES = 64 * 1024

const MIGRATE_CHANNEL = 'cp-migrate'
const DISMISS_KEY = 'cp.migrate.dismissed'

let autoChecked = false
let checking = false

/** 当前站点对应的另一个域名；本地开发没有对应关系，返回空串 */
export function otherSiteUrl() {
  const hostname = window.location.hostname
  if (hostname.endsWith('998244353.cn')) return 'https://www.998244353.best/'
  if (hostname.endsWith('998244353.best')) return 'https://www.998244353.cn/'
  return ''
}

// ------------------------------------------------------------ 编码

function toBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return window.btoa(binary)
}

function fromBase64(text) {
  const binary = window.atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/**
 * 把备份文本压成要交给扩展的字符串。
 * 返回的 byteSize 是**存进 session 的真实字节数**，不是原始字符数。
 */
async function encodeSnapshot(text) {
  const bytes = new TextEncoder().encode(text)
  if (
    bytes.byteLength < GZIP_THRESHOLD_BYTES ||
    typeof CompressionStream === 'undefined' ||
    typeof Response === 'undefined'
  ) {
    return { snapshot: text, encoding: 'plain', byteSize: bytes.byteLength }
  }

  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
    const encoded = toBase64(compressed)
    const byteSize = new TextEncoder().encode(encoded).byteLength
    // 极小概率压完更大：退回明文，别为了省几十字节反而多占配额
    if (byteSize >= bytes.byteLength) {
      return { snapshot: text, encoding: 'plain', byteSize: bytes.byteLength }
    }
    return { snapshot: encoded, encoding: 'gzip', byteSize }
  } catch {
    return { snapshot: text, encoding: 'plain', byteSize: bytes.byteLength }
  }
}

async function decodeSnapshot(snapshot, encoding) {
  if (encoding !== 'gzip') return snapshot
  if (typeof DecompressionStream === 'undefined' || typeof Response === 'undefined') {
    const error = new Error('unsupported-encoding')
    error.code = 'unsupported-encoding'
    throw error
  }
  const stream = new Blob([fromBase64(snapshot)]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

// ------------------------------------------------------------ 本会话忽略记录

function readDismissed() {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) ?? ''
  } catch {
    return ''
  }
}

function markDismissed(snapshotId) {
  try {
    window.sessionStorage.setItem(DISMISS_KEY, snapshotId)
  } catch {
    /* 隐私模式：不记也没关系，最多再弹一次 */
  }
}

function clearDismissed() {
  try {
    window.sessionStorage.removeItem(DISMISS_KEY)
  } catch {
    /* 同上 */
  }
}

// ------------------------------------------------------------ 同源标签页联动

let migrateChannel = null

function broadcastChannel() {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!migrateChannel) migrateChannel = new BroadcastChannel(MIGRATE_CHANNEL)
  return migrateChannel
}

/** 一个标签页导入完成后，让同源的其他标签页收掉弹窗并刷新（它们内存里的 VFS 已经过时） */
function broadcastImported(snapshotId) {
  try {
    broadcastChannel()?.postMessage({ type: 'imported', snapshotId })
  } catch {
    /* 广播失败不影响本页导入 */
  }
}

if (typeof BroadcastChannel !== 'undefined') {
  try {
    // 与发送共用同一个 channel 对象：BroadcastChannel 不会把消息投回发送者自己，
    // 导入的那一页于是不会被自己的广播再触发一次刷新
    broadcastChannel()?.addEventListener('message', (event) => {
      if (event.data?.type !== 'imported') return
      incomingMigration.value = null
      window.location.reload()
    })
  } catch {
    /* 极老的浏览器没有 BroadcastChannel：退化成各标签页各弹一次 */
  }
}

// ------------------------------------------------------------ 发送 / 查询

/** 把本机快照交给插件；扩展侧记录来源域名并生成 snapshotId */
export async function sendBackupToExtension() {
  if (!canMigrateData.value) return { ok: false, reason: 'unsupported' }
  const { text, stats } = await buildLocalBackup()
  const encoded = await encodeSnapshot(text)

  // 超过扩展单份上限的包不必先跨进程送一趟再被拒
  if (encoded.byteSize > MIGRATE_MAX_BYTES) {
    return { ok: false, reason: 'too-large', stats, otherUrl: otherSiteUrl() }
  }

  const result = await pushMigrationSnapshot(encoded.snapshot, {
    encoding: encoded.encoding,
    schemaVersion: BACKUP_VERSION,
    fileCount: stats.files,
    settingCount: stats.settings,
  })
  if (result.ok && result.meta) stashedMigration.value = result.meta
  return { ...result, stats, otherUrl: otherSiteUrl() }
}

function buildIncoming(meta, extra = {}) {
  return {
    meta,
    origin: meta.fromOrigin,
    createdAt: meta.createdAt,
    stats: { files: meta.fileCount, settings: meta.settingCount },
    ...extra,
  }
}

/**
 * 问插件有没有待导入快照。默认行为：
 * - 目标域名：只拿 meta 就弹卡，正文等用户点确认再取；
 * - 源域名：返回 same-origin（快照保留，等另一个域名来取），并更新设置页的「已暂存」。
 *
 * `auto = true` 时尊重本标签页的「这次先不导入」记录；设置页手动检查不受它影响。
 */
export async function checkIncomingMigration({ auto = false } = {}) {
  if (!canMigrateData.value) return { ok: false, reason: 'unsupported' }
  if (checking || incomingMigration.value) return { ok: false, reason: 'busy' }

  checking = true
  try {
    const result = await peekMigrationSnapshot()
    const meta = result?.meta

    if (meta && meta.fromOrigin === window.location.origin) {
      stashedMigration.value = meta
      return { ...result, ok: false, reason: 'same-origin', meta }
    }

    stashedMigration.value = null
    if (!result?.ok || !meta) return result
    if (auto && readDismissed() === meta.snapshotId) {
      return { ok: false, reason: 'dismissed', meta }
    }

    // 目标站点比源站点旧：提示刷新，**不要**当成坏数据清掉 —— 刷新拿到新版本后还能继续导入
    if (Number.isInteger(meta.schemaVersion) && meta.schemaVersion > BACKUP_VERSION) {
      incomingMigration.value = buildIncoming(meta, { unsupportedVersion: true })
      return { ok: true, pending: true, unsupportedVersion: true }
    }

    incomingMigration.value = buildIncoming(meta, { targetFiles: await countWorkspaceFiles() })
    return { ok: true, pending: true }
  } finally {
    checking = false
  }
}

/** 页面启动时只自动查一次；之后设置页里的「检查待导入快照」仍可手动重试 */
export async function autoCheckIncomingMigration() {
  if (autoChecked) return { ok: false, reason: 'checked' }
  autoChecked = true
  return checkIncomingMigration({ auto: true })
}

/** 源域名设置页打开时问一次：插件里是不是正暂存着本域名推过去的快照 */
export async function refreshStashedMigration() {
  if (!canMigrateData.value) {
    stashedMigration.value = null
    return { ok: false, reason: 'unsupported' }
  }

  const result = await peekMigrationSnapshot()
  const meta = result?.meta
  if (meta && meta.fromOrigin === window.location.origin) {
    stashedMigration.value = meta
    return { ...result, ok: true, meta }
  }
  stashedMigration.value = null
  return result
}

/** 源域名主动撤回暂存快照；必须带 snapshotId，避免误删刚推送的新快照 */
export async function withdrawStashedMigration() {
  const meta = stashedMigration.value
  if (!meta) return { ok: false, reason: 'empty' }
  const result = await clearMigrationSnapshot(meta.snapshotId)
  if (result.ok) stashedMigration.value = null
  return result
}

// ------------------------------------------------------------ 确认 / 放弃

/**
 * 用户点「导入并覆盖」：这时才取正文 → 解码 → 校验 → 落盘 → 广播 → 清快照 → 刷新。
 * 落盘（IndexedDB 会等事务 oncomplete）全部完成后才清，避免「快照没了、数据也没写进去」。
 */
export async function confirmIncomingMigration() {
  const pending = incomingMigration.value
  if (!pending || pending.unsupportedVersion) return false

  const snapshotId = pending.meta.snapshotId
  const result = await pullMigrationSnapshot(snapshotId)
  if (!result.ok || typeof result.snapshot !== 'string') {
    // 正文已经没了 / 对不上：清掉这份坏快照，免得每次打开都失败一次；
    // stale 不在此列 —— 那说明源域名刚推了新快照，旧 id 删不得。
    if (result.reason === 'invalid') await clearMigrationSnapshot(snapshotId)
    const error = new Error(result.reason ?? 'failed')
    error.code = result.reason ?? 'failed'
    throw error
  }

  const text = await decodeSnapshot(result.snapshot, pending.meta.encoding)
  let backup
  try {
    backup = parseLocalBackup(text)
  } catch (error) {
    // 版本比本站新：保留快照，刷新页面拿到新版后还能导；其余坏数据直接清掉，免得每次打开都失败一次
    if (error?.code !== 'unsupported-version') await clearMigrationSnapshot(snapshotId)
    throw error
  }

  await applyLocalBackup(backup)
  incomingMigration.value = null
  clearDismissed()
  // 先清再广播：其他标签页收到消息会立刻刷新并重新 peek，此时快照必须已经不在了
  await clearMigrationSnapshot(snapshotId)
  broadcastImported(snapshotId)
  notifyAfterReload({
    type: 'success',
    title: t('settings.app.migrate.importedTitle'),
    message: t('settings.app.migrate.importedBody'),
    duration: 6000,
  })
  window.location.reload()
  return true
}

/** 关闭弹窗 / 按 Esc：只在本标签页记下「这次先不看」，快照原样保留。
 *  版本过旧那一档**不记**：文案让用户刷新后再试，刷新后应当重新自动弹，而不是又被本会话压住。 */
export function dismissIncomingMigration() {
  const pending = incomingMigration.value
  if (!pending?.unsupportedVersion && pending?.meta?.snapshotId) {
    markDismissed(pending.meta.snapshotId)
  }
  incomingMigration.value = null
}

/** 用户明确点「忽略并清除」：这才是真的删快照 */
export async function discardIncomingMigration() {
  const pending = incomingMigration.value
  incomingMigration.value = null
  if (!pending?.meta?.snapshotId) return
  clearDismissed()
  await clearMigrationSnapshot(pending.meta.snapshotId)
}
