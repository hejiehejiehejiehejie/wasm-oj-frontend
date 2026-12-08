/**
 * diagBlackbox —— `?paste-diag=1` 轻量事件黑匣子。
 *
 * - 默认关闭时零 DOM、零监听、零数组分配、零开销；
 * - 开启时维护 50 条定长环形缓冲（不保存完整源码，截断长文本），在屏幕底部显示最近 16 条
 *   实时日志，并提供 `Copy JSON (N/50)` 与 `Clear` 按钮，一键复制 `ime-compat-trace@1`
 *   标准 JSON 供 Vitest `replayBlackboxTrace` 直接回放。
 * - 所有界面文案保持纯 ASCII（仅供排障，不进 i18n）。
 */

export const BLACKBOX_CAPACITY = 50
const MAX_VISIBLE_ROWS = 16
const MAX_DATA_PREVIEW = 64

/**
 * @param {string | null | undefined} raw
 * @returns {{ preview: string | null, len: number, nl: number }}
 */
function sanitizeData(raw) {
  if (typeof raw !== 'string') return { preview: null, len: 0, nl: 0 }
  let nl = 0
  for (let i = 0; i < raw.length; i += 1) {
    if (raw.charCodeAt(i) === 10) nl += 1
  }
  const preview =
    raw.length > MAX_DATA_PREVIEW ? `${raw.slice(0, MAX_DATA_PREVIEW)}...` : raw
  return { preview, len: raw.length, nl }
}

/** @param {string} text */
async function copyText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      /* fallback below */
    }
  }
  if (typeof document === 'undefined' || !document.body) return false
  const ta = document.createElement('textarea')
  ta.value = text
  ta.readOnly = true
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  ta.remove()
  return ok
}

/**
 * @param {{
 *   enabled: boolean,
 *   capabilities: import('./capabilities.js').InputCompatCapabilities,
 *   now?: () => number,
 * }} options
 */
export function createDiagBlackbox({ enabled, capabilities, now }) {
  if (!enabled) {
    return {
      enabled: false,
      record() {},
      setSurface() {},
      exportTrace() {
        return {
          schema: 'ime-compat-trace@1',
          capturedAt: new Date(0).toISOString(),
          env: { ua: '', maxTouchPoints: 0, surface: 'disabled', capabilities },
          events: [],
        }
      },
      clear() {},
      dispose() {},
    }
  }

  const getNow = now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  /** @type {Array<any>} */
  const ring = new Array(BLACKBOX_CAPACITY)
  let head = 0
  let count = 0
  let seq = 0
  let originTime = null
  let surface = 'unknown'

  /** @type {HTMLElement | null} */
  let rootEl = null
  /** @type {HTMLElement | null} */
  let rowsEl = null
  /** @type {HTMLButtonElement | null} */
  let copyBtn = null
  let copyResetTimer = 0

  function getOrderedEvents() {
    const out = []
    const start = count < BLACKBOX_CAPACITY ? 0 : head
    for (let i = 0; i < count; i += 1) {
      out.push(ring[(start + i) % BLACKBOX_CAPACITY])
    }
    return out
  }

  function updateCopyLabel(flash) {
    if (!copyBtn) return
    copyBtn.textContent = flash || `Copy JSON (${count}/${BLACKBOX_CAPACITY})`
  }

  function ensureOverlay() {
    if (rootEl || typeof document === 'undefined' || !document.body) return
    rootEl = document.createElement('div')
    rootEl.dataset.imeDiag = '1'
    rootEl.style.cssText =
      'position:fixed;left:8px;right:8px;bottom:8px;max-height:46vh;z-index:2147483647;' +
      'background:rgba(0,0,0,.86);color:#7dff7d;font:11px/1.45 ui-monospace,monospace;padding:6px 8px;' +
      'border-radius:8px;pointer-events:none;display:flex;flex-direction:column;gap:4px'

    const bar = document.createElement('div')
    bar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px'

    const title = document.createElement('span')
    title.textContent = 'IME BLACKBOX'
    title.style.cssText = 'opacity:.75;font-weight:600'

    const actions = document.createElement('div')
    actions.style.cssText = 'display:flex;gap:6px;pointer-events:auto'

    const btnStyle =
      'background:#1f2937;color:#e5e7eb;border:1px solid rgba(255,255,255,.22);border-radius:4px;' +
      'padding:2px 6px;font:11px/1.2 ui-monospace,monospace;cursor:pointer'

    copyBtn = document.createElement('button')
    copyBtn.type = 'button'
    copyBtn.style.cssText = btnStyle
    updateCopyLabel()
    copyBtn.addEventListener('click', () => {
      const json = JSON.stringify(exportTrace(), null, 2)
      copyText(json).then((ok) => {
        if (copyResetTimer) clearTimeout(copyResetTimer)
        updateCopyLabel(ok ? 'Copied!' : 'Copy failed')
        copyResetTimer = setTimeout(() => {
          copyResetTimer = 0
          updateCopyLabel()
        }, 1200)
      })
    })

    const clearBtn = document.createElement('button')
    clearBtn.type = 'button'
    clearBtn.textContent = 'Clear'
    clearBtn.style.cssText = btnStyle
    clearBtn.addEventListener('click', clear)

    actions.append(copyBtn, clearBtn)
    bar.append(title, actions)

    rowsEl = document.createElement('div')
    rowsEl.style.cssText = 'overflow:auto;white-space:pre-wrap;word-break:break-all'

    rootEl.append(bar, rowsEl)
    document.body.appendChild(rootEl)
  }

  /** @param {any} entry */
  function formatSummaryLine(entry) {
    const pos = Array.isArray(entry.pos) && entry.pos[0] > 0 ? `${entry.pos[0]}:${entry.pos[1]}` : '-'
    const ta = entry.taSel ? `${entry.taLen}/${entry.taSel[0]}/${entry.taSel[1]}` : '-'
    const parts = [`#${entry.seq}`, `+${entry.dt}ms`, entry.type]
    if (entry.inputType) parts.push(`in=${entry.inputType}`)
    if (entry.key) parts.push(`key=${entry.key}/${entry.keyCode ?? '-'}`)
    if (entry.dataLen) parts.push(`len=${entry.dataLen} nl=${entry.nl}`)
    if (typeof entry.cancelable === 'boolean') parts.push(`can=${entry.cancelable ? 1 : 0}`)
    if (typeof entry.isComposing === 'boolean') parts.push(`comp=${entry.isComposing ? 1 : 0}`)
    parts.push(`pos=${pos}`, `ta=${ta}`)
    if (entry.decision && entry.decision !== 'noop') {
      parts.push(`act=${entry.decision}`)
    } else if (entry.reason) {
      parts.push(`(${entry.reason})`)
    }
    return parts.join(' ')
  }

  /** @param {Record<string, any>} raw */
  function record(raw) {
    const ts = typeof raw.now === 'number' ? raw.now : getNow()
    if (originTime === null) originTime = ts
    seq += 1
    const { preview, len, nl } = sanitizeData(raw.data)
    const entry = {
      seq,
      dt: Math.max(0, Math.round(ts - originTime)),
      channel: raw.channel || 'textarea',
      type: raw.type,
      inputType: raw.inputType ?? null,
      key: raw.key ?? null,
      keyCode: raw.keyCode ?? null,
      data: preview,
      dataLen: len,
      nl,
      cancelable: typeof raw.cancelable === 'boolean' ? raw.cancelable : null,
      isComposing: typeof raw.isComposing === 'boolean' ? raw.isComposing : null,
      isTrusted: typeof raw.isTrusted === 'boolean' ? raw.isTrusted : null,
      targetRole: raw.targetRole || 'inputarea',
      pos: raw.pos || [0, 0],
      selEmpty: typeof raw.selEmpty === 'boolean' ? raw.selEmpty : true,
      selCount: typeof raw.selCount === 'number' ? raw.selCount : 0,
      readOnly: Boolean(raw.readOnly),
      taLen: typeof raw.taLen === 'number' ? raw.taLen : 0,
      taSel: raw.taSel || [0, 0],
      decision: raw.decision || 'noop',
      reason: raw.reason || '',
    }

    ring[head] = entry
    head = (head + 1) % BLACKBOX_CAPACITY
    if (count < BLACKBOX_CAPACITY) count += 1

    ensureOverlay()
    if (rowsEl) {
      const row = document.createElement('div')
      row.textContent = formatSummaryLine(entry)
      rowsEl.appendChild(row)
      while (rowsEl.childElementCount > MAX_VISIBLE_ROWS) {
        rowsEl.firstElementChild.remove()
      }
    }
    updateCopyLabel()
  }

  function clear() {
    head = 0
    count = 0
    originTime = null
    if (rowsEl) rowsEl.textContent = ''
    updateCopyLabel()
  }

  function exportTrace() {
    return {
      schema: 'ime-compat-trace@1',
      capturedAt: new Date().toISOString(),
      env: {
        ua: typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
        maxTouchPoints: typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0,
        surface,
        capabilities,
      },
      events: getOrderedEvents(),
    }
  }

  /** @param {string} nextSurface */
  function setSurface(nextSurface) {
    surface = nextSurface
  }

  if (typeof window !== 'undefined') {
    window.__imeDiagDump = exportTrace
  }

  function dispose() {
    if (copyResetTimer) {
      clearTimeout(copyResetTimer)
      copyResetTimer = 0
    }
    rootEl?.remove()
    rootEl = null
    rowsEl = null
    copyBtn = null
    if (typeof window !== 'undefined' && window.__imeDiagDump === exportTrace) {
      delete window.__imeDiagDump
    }
  }

  return {
    enabled: true,
    record,
    setSurface,
    exportTrace,
    clear,
    dispose,
  }
}
