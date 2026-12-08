// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { detectInputCompatCapabilities } from '../capabilities.js'
import { BLACKBOX_CAPACITY, createDiagBlackbox } from '../diagBlackbox.js'
import { replayBlackboxTrace } from '../stateMachine.js'

const CAPS_ON = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0',
  maxTouchPoints: 5,
  search: '?paste-diag=1',
  hasEditContext: false,
})

const CAPS_OFF = detectInputCompatCapabilities({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0',
  maxTouchPoints: 5,
  search: '',
  hasEditContext: false,
})

afterEach(() => {
  document.body.innerHTML = ''
  delete window.__imeDiagDump
})

describe('diagBlackbox — 50-event ring buffer & replayable JSON', () => {
  it('1. creates zero DOM and records nothing when disabled', () => {
    const bb = createDiagBlackbox({ enabled: false, capabilities: CAPS_OFF })
    for (let i = 0; i < 10; i += 1) {
      bb.record({ type: 'beforeinput', inputType: 'deleteContentBackward', now: i * 10 })
    }
    expect(document.body.children).toHaveLength(0)
    expect(window.__imeDiagDump).toBeUndefined()
    expect(bb.exportTrace().events).toEqual([])
    bb.dispose()
  })

  it('2. maintains strict 50-entry ring buffer, truncates long data, and exposes Copy/Clear controls', () => {
    let clock = 1000
    const bb = createDiagBlackbox({
      enabled: true,
      capabilities: CAPS_ON,
      now: () => clock,
    })
    bb.setSurface('textarea')

    const longStr = `${'a'.repeat(80)}\nsecond`
    for (let i = 1; i <= 65; i += 1) {
      clock = 1000 + i * 5
      bb.record({
        type: 'beforeinput',
        inputType: 'insertText',
        data: i === 65 ? longStr : `ch${i}`,
        cancelable: true,
        isComposing: false,
        pos: [3, 1],
        taLen: 100,
        taSel: [10, 10],
        decision: 'noop',
        reason: 'pass-through',
      })
    }

    const trace = bb.exportTrace()
    expect(trace.schema).toBe('ime-compat-trace@1')
    expect(trace.env.surface).toBe('textarea')
    expect(trace.events).toHaveLength(BLACKBOX_CAPACITY)
    expect(trace.events[0].seq).toBe(16)
    expect(trace.events[BLACKBOX_CAPACITY - 1].seq).toBe(65)

    const last = trace.events[BLACKBOX_CAPACITY - 1]
    expect(last.dataLen).toBe(longStr.length)
    expect(last.nl).toBe(1)
    expect(last.data.length).toBeLessThanOrEqual(67)

    expect(typeof window.__imeDiagDump).toBe('function')
    expect(document.querySelector('[data-ime-diag="1"]')).not.toBeNull()

    bb.clear()
    expect(bb.exportTrace().events).toHaveLength(0)

    bb.dispose()
    expect(document.querySelector('[data-ime-diag="1"]')).toBeNull()
    expect(window.__imeDiagDump).toBeUndefined()
  })

  it('3. exports standard JSON that replays directly through replayBlackboxTrace()', () => {
    const bb = createDiagBlackbox({ enabled: true, capabilities: CAPS_ON })
    bb.setSurface('textarea')
    bb.record({
      now: 100,
      type: 'keydown',
      key: 'Process',
      keyCode: 229,
      pos: [4, 1],
      selEmpty: true,
      selCount: 1,
    })
    bb.record({
      now: 102,
      type: 'beforeinput',
      inputType: 'deleteContentBackward',
      cancelable: true,
      isComposing: false,
      pos: [4, 1],
      selEmpty: true,
      selCount: 1,
      taLen: 50,
      taSel: [19, 20],
    })

    const trace = JSON.parse(JSON.stringify(bb.exportTrace()))
    const replayed = replayBlackboxTrace(trace)
    expect(replayed).toHaveLength(2)
    expect(replayed[1].decision).toEqual({
      type: 'mergeLineStart',
      clearCompositionMode: 'none',
      cancelPendingBridge: false,
    })
    bb.dispose()
  })
})
