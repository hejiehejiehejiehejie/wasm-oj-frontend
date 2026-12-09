// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeVirtualCursorLayout,
  createVirtualCursorOverlay,
} from '../virtualCursorOverlay.js'

const BLINK_A = 'blind-ime-caret--blink-a'
const BLINK_B = 'blind-ime-caret--blink-b'

const LAYOUT = { contentLeft: 60, contentWidth: 500, height: 400 }
const POS = { left: 100, top: 40, height: 18 }

function baseInput(overrides = {}) {
  return {
    active: true,
    hasModel: true,
    selectionEmpty: true,
    composingText: '',
    layout: { ...LAYOUT },
    visiblePos: { ...POS },
    ...overrides,
  }
}

function createRafHarness() {
  const queue = new Map()
  let seq = 0
  const raf = vi.fn((cb) => {
    seq += 1
    queue.set(seq, cb)
    return seq
  })
  const cancelRaf = vi.fn((handle) => {
    queue.delete(handle)
  })
  const flush = (time = 0) => {
    const batch = [...queue.entries()]
    queue.clear()
    for (const [, cb] of batch) cb(time)
    return batch.length
  }
  return { raf, cancelRaf, flush, pending: () => queue.size }
}

function createEditorHarness(overrides = {}) {
  const monacoApi = { editor: { EditorOption: { fontInfo: 105 } } }
  const editorDom = document.createElement('div')
  editorDom.className = 'monaco-editor'
  document.body.appendChild(editorDom)

  const state = {
    layout: { ...LAYOUT, ...(overrides.layout || {}) },
    visiblePos: overrides.visiblePos === null ? null : { ...POS, ...(overrides.visiblePos || {}) },
    selectionEmpty: overrides.selectionEmpty ?? true,
    hasModel: overrides.hasModel ?? true,
    fontInfo: {
      fontFamily: 'monospace',
      fontSize: 14,
      lineHeight: 21,
      letterSpacing: 0,
      fontWeight: 'normal',
    },
  }

  const channels = {
    cursor: new Set(),
    selection: new Set(),
    scroll: new Set(),
    layout: new Set(),
    model: new Set(),
    configuration: new Set(),
  }
  const disposedChannels = []
  const layoutInfo = vi.fn(() => ({ ...state.layout }))

  const model = { id: 'model-1' }
  const selection = {
    isEmpty: () => state.selectionEmpty,
    getStartPosition: () => ({ lineNumber: 1, column: 1 }),
  }

  const sub = (key) => (cb) => {
    channels[key].add(cb)
    return {
      dispose: () => {
        channels[key].delete(cb)
        disposedChannels.push(key)
      },
    }
  }

  const editor = {
    getDomNode: () => editorDom,
    getModel: () => (state.hasModel ? model : null),
    getSelection: () => selection,
    getLayoutInfo: layoutInfo,
    getScrolledVisiblePosition: () => (state.visiblePos ? { ...state.visiblePos } : null),
    getOption: (id) => (id === monacoApi.editor.EditorOption.fontInfo ? { ...state.fontInfo } : undefined),
    onDidChangeCursorPosition: sub('cursor'),
    onDidChangeCursorSelection: sub('selection'),
    onDidScrollChange: sub('scroll'),
    onDidLayoutChange: sub('layout'),
    onDidChangeModel: sub('model'),
    onDidChangeConfiguration: sub('configuration'),
  }

  return {
    monacoApi,
    editorDom,
    editor,
    layoutInfo,
    state,
    disposedChannels,
    emit: (key) => {
      for (const cb of channels[key]) cb({})
    },
    subscriberCounts: () => {
      const out = {}
      for (const [key, set] of Object.entries(channels)) out[key] = set.size
      return out
    },
    setVisiblePos: (pos) => {
      state.visiblePos = pos
    },
    setSelectionEmpty: (empty) => {
      state.selectionEmpty = empty
    },
    setHasModel: (has) => {
      state.hasModel = has
    },
    setFontInfo: (info) => {
      state.fontInfo = { ...state.fontInfo, ...info }
    },
    cleanup: () => {
      editorDom.remove()
    },
  }
}

/** 计数器在 @vitest-environment jsdom 下不能直接取，这里改成手动维护一个列表 */
const mounted = []

function mountOverlay(overrides) {
  const harness = createEditorHarness(overrides)
  const scheduler = createRafHarness()
  const overlay = createVirtualCursorOverlay(harness.editor, {
    monacoApi: harness.monacoApi,
    raf: scheduler.raf,
    cancelRaf: scheduler.cancelRaf,
  })
  const entry = { harness, scheduler, overlay }
  mounted.push(entry)
  return entry
}

function query(harness) {
  const overlayEl = harness.editorDom.querySelector('.blind-ime-overlay')
  const clipEl = overlayEl ? overlayEl.querySelector('.blind-ime-clip') : null
  return {
    overlayEl,
    clipEl,
    caretEl: clipEl ? clipEl.querySelector('.blind-ime-caret') : null,
    ghostEl: clipEl ? clipEl.querySelector('.blind-ime-ghost') : null,
  }
}

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop()
    entry.overlay.dispose()
    entry.harness.cleanup()
  }
  document.body.innerHTML = ''
})

describe('computeVirtualCursorLayout', () => {
  it('returns a fully-populated hidden layout when inactive', () => {
    const result = computeVirtualCursorLayout(baseInput({ active: false }))

    expect(result).toEqual({
      visible: false,
      showCaret: false,
      showGhost: false,
      ghostText: '',
      clip: { left: 60, width: 500, height: 400 },
      x: 0,
      y: 0,
      height: 0,
    })
  })

  it('hides everything when the editor has no model', () => {
    const result = computeVirtualCursorLayout(baseInput({ hasModel: false }))

    expect(result.visible).toBe(false)
    expect(result.showCaret).toBe(false)
    expect(result.showGhost).toBe(false)
  })

  it('hides everything when there is no visible position', () => {
    const result = computeVirtualCursorLayout(baseInput({ visiblePos: null }))

    expect(result.visible).toBe(false)
    expect(result.x).toBe(0)
    expect(result.height).toBe(0)
  })

  it('places the caret relative to the content left edge on an empty selection', () => {
    const result = computeVirtualCursorLayout(baseInput({ visiblePos: { left: 137.5, top: 40, height: 18 } }))

    expect(result.visible).toBe(true)
    expect(result.showCaret).toBe(true)
    expect(result.showGhost).toBe(false)
    expect(result.x).toBeCloseTo(77.5)
    expect(result.y).toBe(40)
    expect(result.height).toBe(18)
  })

  it('hides the thin caret when the selection is not empty', () => {
    const result = computeVirtualCursorLayout(baseInput({ selectionEmpty: false }))

    expect(result.visible).toBe(true)
    expect(result.showCaret).toBe(false)
    expect(result.showGhost).toBe(false)
    expect(result.ghostText).toBe('')
  })

  it('shows the ghost and drops the standalone caret while composing', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ composingText: 'nihaoshijie', selectionEmpty: true }),
    )

    expect(result.visible).toBe(true)
    expect(result.showGhost).toBe(true)
    expect(result.showCaret).toBe(false)
    expect(result.ghostText).toBe('nihaoshijie')
  })

  it('keeps the ghost visible even when the underlying selection is not empty', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ composingText: 'a', selectionEmpty: false }),
    )

    expect(result.showGhost).toBe(true)
    expect(result.ghostText).toBe('a')
  })

  it('hides when the line scrolled above the viewport', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ visiblePos: { left: 100, top: -20, height: 18 } }),
    )

    expect(result.visible).toBe(false)
    expect(result.showCaret).toBe(false)
  })

  it('hides when the line scrolled below the viewport', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ visiblePos: { left: 100, top: 400, height: 18 } }),
    )

    expect(result.visible).toBe(false)
    expect(result.showCaret).toBe(false)
  })

  it('hides when the position sits left of the gutter', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ visiblePos: { left: 40, top: 40, height: 18 } }),
    )

    expect(result.visible).toBe(false)
    expect(result.showGhost).toBe(false)
  })

  it('hides when the position scrolled right past the content width', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ visiblePos: { left: 561, top: 40, height: 18 } }),
    )

    expect(result.visible).toBe(false)
  })

  it('clamps negative clip dimensions to zero and defaults missing layout fields', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ layout: { contentLeft: -10, contentWidth: -5, height: -1 }, visiblePos: null }),
    )

    expect(result.clip).toEqual({ left: -10, width: 0, height: 0 })
  })

  it('treats a non-finite visible position as no position', () => {
    const result = computeVirtualCursorLayout(
      baseInput({ visiblePos: { left: Number.NaN, top: 10, height: 18 } }),
    )

    expect(result.visible).toBe(false)
    expect(result.showCaret).toBe(false)
  })

  it('coerces a non-string composing value into a string ghost', () => {
    const result = computeVirtualCursorLayout(baseInput({ composingText: 123 }))

    expect(result.showGhost).toBe(true)
    expect(result.ghostText).toBe('123')
  })
})

describe('createVirtualCursorOverlay', () => {
  it('mounts the overlay skeleton and marks the editor as active', () => {
    const { harness } = mountOverlay()
    const { overlayEl, clipEl, caretEl, ghostEl } = query(harness)

    expect(harness.editorDom.classList.contains('blind-ime-active')).toBe(true)
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(false)
    expect(overlayEl).not.toBeNull()
    expect(clipEl).not.toBeNull()
    expect(caretEl).not.toBeNull()
    expect(ghostEl).not.toBeNull()
    expect(overlayEl.parentNode).toBe(harness.editorDom)
    expect(overlayEl.style.display).toBe('none')
  })

  it('subscribes to all six Monaco events on creation', () => {
    const { harness } = mountOverlay()

    expect(harness.subscriberCounts()).toEqual({
      cursor: 1,
      selection: 1,
      scroll: 1,
      layout: 1,
      model: 1,
      configuration: 1,
    })
  })

  it('toggles the focus class and reveals the caret on setActive(true)', () => {
    const { harness, overlay } = mountOverlay()
    overlay.setActive(true)
    const { overlayEl, caretEl } = query(harness)

    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(true)
    expect(overlayEl.style.display).toBe('block')
    expect(caretEl.style.display).toBe('block')
    expect(caretEl.style.left).toBe('40px')
    expect(caretEl.style.top).toBe('40px')
    expect(caretEl.style.height).toBe('18px')
  })

  it('hides the overlay again on setActive(false)', () => {
    const { harness, overlay } = mountOverlay()
    overlay.setActive(true)
    overlay.setActive(false)
    const { overlayEl } = query(harness)

    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(false)
    expect(overlayEl.style.display).toBe('none')
  })

  it('writes the clipped viewport so the caret cannot spill over the gutter', () => {
    const { harness, overlay } = mountOverlay()
    overlay.setActive(true)
    const { clipEl } = query(harness)

    expect(clipEl.style.left).toBe('60px')
    expect(clipEl.style.width).toBe('500px')
    expect(clipEl.style.height).toBe('400px')
  })

  it('batches multiple Monaco events into a single animation frame', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)
    const before = harness.layoutInfo.mock.calls.length

    harness.emit('cursor')
    harness.emit('selection')
    harness.emit('scroll')

    expect(scheduler.pending()).toBe(1)
    expect(harness.layoutInfo.mock.calls.length).toBe(before)

    scheduler.flush()

    expect(scheduler.pending()).toBe(0)
    expect(harness.layoutInfo.mock.calls.length).toBe(before + 1)
  })

  it('re-renders on the following frame after a batch is consumed', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)

    harness.emit('scroll')
    scheduler.flush()
    harness.emit('scroll')
    scheduler.flush()

    expect(scheduler.pending()).toBe(0)
    expect(harness.layoutInfo.mock.calls.length).toBeGreaterThan(0)
  })

  it('alternates the blink animation class whenever the caret moves', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)
    const { caretEl } = query(harness)

    const initial = caretEl.classList.contains(BLINK_A) ? BLINK_A : BLINK_B
    expect(caretEl.classList.contains(BLINK_A) !== caretEl.classList.contains(BLINK_B)).toBe(true)

    harness.setVisiblePos({ left: 160, top: 40, height: 18 })
    harness.emit('cursor')
    scheduler.flush()

    const next = caretEl.classList.contains(BLINK_A) ? BLINK_A : BLINK_B
    expect(next).not.toBe(initial)
    expect(caretEl.style.left).toBe('100px')
  })

  it('keeps the blink class unchanged when the caret stays put', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)
    const { caretEl } = query(harness)

    const initial = caretEl.classList.contains(BLINK_A) ? BLINK_A : BLINK_B
    harness.emit('scroll')
    scheduler.flush()

    const next = caretEl.classList.contains(BLINK_A) ? BLINK_A : BLINK_B
    expect(next).toBe(initial)
  })

  it('syncs the composing text into the ghost and hides the caret', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)

    overlay.setComposingText('nihao')
    scheduler.flush()

    const { caretEl, ghostEl } = query(harness)
    expect(ghostEl.style.display).toBe('block')
    expect(ghostEl.textContent).toBe('nihao')
    expect(caretEl.style.display).toBe('none')
  })

  it('restores the caret once the composing text is cleared', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)
    overlay.setComposingText('ni')
    scheduler.flush()

    overlay.setComposingText('')
    scheduler.flush()

    const { caretEl, ghostEl } = query(harness)
    expect(ghostEl.style.display).toBe('none')
    expect(ghostEl.textContent).toBe('')
    expect(caretEl.style.display).toBe('block')
  })

  it('coerces null and non-string composing values to safe strings', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)

    overlay.setComposingText(null)
    scheduler.flush()
    expect(query(harness).ghostEl.style.display).toBe('none')

    overlay.setComposingText(42)
    scheduler.flush()
    expect(query(harness).ghostEl.textContent).toBe('42')
  })

  it('copies the editor fontInfo onto the ghost on configuration changes', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)

    harness.setFontInfo({ fontFamily: 'JetBrains Mono, monospace', fontSize: 15, lineHeight: 22 })
    harness.emit('configuration')
    scheduler.flush()

    const { ghostEl } = query(harness)
    expect(ghostEl.style.fontFamily).toContain('JetBrains Mono')
    expect(ghostEl.style.fontSize).toBe('15px')
    expect(ghostEl.style.lineHeight).toBe('22px')
    expect(ghostEl.style.letterSpacing).toBe('0px')
  })

  it('applies an initial fontInfo snapshot at creation', () => {
    const { harness } = mountOverlay({ layout: LAYOUT })
    const { ghostEl } = query(harness)

    expect(ghostEl.style.fontFamily).toBe('monospace')
    expect(ghostEl.style.fontSize).toBe('14px')
  })

  it('refreshes immediately through refresh() without waiting for a frame', () => {
    const { harness, overlay } = mountOverlay()
    overlay.setActive(true)

    harness.setSelectionEmpty(false)
    const layout = overlay.refresh()

    expect(layout.showCaret).toBe(false)
    expect(query(harness).caretEl.style.display).toBe('none')
  })

  it('hides the overlay after a model swap leaves the editor model-less', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)

    harness.setHasModel(false)
    harness.emit('model')
    scheduler.flush()

    expect(query(harness).overlayEl.style.display).toBe('none')
  })

  it('disposes subscriptions, DOM and classes, and cancels a pending frame', () => {
    const { harness, scheduler, overlay } = mountOverlay()
    overlay.setActive(true)
    harness.emit('cursor')
    expect(scheduler.pending()).toBe(1)

    overlay.dispose()

    expect(scheduler.cancelRaf).toHaveBeenCalledTimes(1)
    expect(scheduler.pending()).toBe(0)
    expect(harness.editorDom.querySelector('.blind-ime-overlay')).toBeNull()
    expect(harness.editorDom.classList.contains('blind-ime-active')).toBe(false)
    expect(harness.editorDom.classList.contains('blind-ime-focused')).toBe(false)
    expect(harness.subscriberCounts()).toEqual({
      cursor: 0,
      selection: 0,
      scroll: 0,
      layout: 0,
      model: 0,
      configuration: 0,
    })
    expect(harness.disposedChannels).toHaveLength(6)
  })

  it('is idempotent on double dispose', () => {
    const { overlay } = mountOverlay()
    overlay.dispose()
    expect(() => overlay.dispose()).not.toThrow()
  })

  it('throws a typed error when handed something that is not an editor', () => {
    expect(() => createVirtualCursorOverlay(null)).toThrow(TypeError)
    expect(() => createVirtualCursorOverlay({ getDomNode: () => null })).toThrow(TypeError)
  })
})

describe('createVirtualCursorOverlay / late-arriving editor DOM node', () => {
  it('mounts on the fallback domNode while getDomNode() is still null, then moves over once it appears', () => {
    const harness = createEditorHarness()
    const scheduler = createRafHarness()
    // model: null 创建的编辑器此刻还没有 .monaco-editor，getDomNode() 就是 null
    harness.editorDom.remove()
    let realNode = null
    harness.editor.getDomNode = () => realNode

    const host = document.createElement('div')
    host.className = 'editor-pane__host'
    document.body.appendChild(host)

    const overlay = createVirtualCursorOverlay(harness.editor, {
      monacoApi: harness.monacoApi,
      domNode: host,
      raf: scheduler.raf,
      cancelRaf: scheduler.cancelRaf,
    })
    mounted.push({ harness, scheduler, overlay })

    expect(host.querySelector('.blind-ime-overlay')).toBeTruthy()
    expect(host.classList.contains('blind-ime-active')).toBe(true)

    // 挂上 model 之后 Monaco 才建出真节点，它是 host 的子元素
    realNode = harness.editorDom
    host.appendChild(realNode)
    overlay.setActive(true)

    expect(realNode.querySelector('.blind-ime-overlay')).toBeTruthy()
    // realNode 在 host 里，所以只能验父节点身份，不能拿 host.querySelector 判空
    expect(realNode.querySelector('.blind-ime-overlay').parentNode).toBe(realNode)
    expect(realNode.classList.contains('blind-ime-active')).toBe(true)
    expect(realNode.classList.contains('blind-ime-focused')).toBe(true)
    expect(host.classList.contains('blind-ime-active')).toBe(false)
    expect(host.classList.contains('blind-ime-focused')).toBe(false)
  })

  it('keeps rendering against the fallback node when the real node never shows up', () => {
    const harness = createEditorHarness()
    const scheduler = createRafHarness()
    harness.editorDom.remove()
    harness.editor.getDomNode = () => null

    const host = document.createElement('div')
    document.body.appendChild(host)

    const overlay = createVirtualCursorOverlay(harness.editor, {
      monacoApi: harness.monacoApi,
      domNode: host,
      raf: scheduler.raf,
      cancelRaf: scheduler.cancelRaf,
    })
    mounted.push({ harness, scheduler, overlay })

    overlay.setActive(true)
    expect(host.querySelector('.blind-ime-overlay').style.display).toBe('block')
  })
})
