// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isBlindImeEnabled, isTouchFirstDevice, setBlindImeEnabled } from '../flags.js'

/** 纯桌面（鼠标 + 硬件键盘）：触点数 0、无粗指针 */
const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
/** 安卓平板勾了「桌面版网站」：UA 伪装成 Linux 桌面，触摸点还在 */
const TABLET_DESKTOP_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const ANDROID_PHONE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const IPAD_UA =
  'Mozilla/5.0 (iPad; CPU OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1'

/** 桌面环境：什么都不注入，靠显式 env 把设备判据锁死 */
function desktopEnv(extra = {}) {
  return { userAgent: DESKTOP_UA, maxTouchPoints: 0, coarsePointer: false, storage: null, ...extra }
}

/** 安卓平板桌面模式：UA 认不出，靠触点 + 粗指针 */
function tabletDesktopModeEnv(extra = {}) {
  return {
    userAgent: TABLET_DESKTOP_UA,
    maxTouchPoints: 5,
    coarsePointer: true,
    storage: null,
    ...extra,
  }
}

function fakeStorage(value) {
  return { getItem: vi.fn(() => value) }
}

describe('blindIme/flags — URL switch wording', () => {
  it('reads =1 / =true / bare as on and =0 / =false as off', () => {
    expect(isBlindImeEnabled(desktopEnv({ search: '?blind-ime=1' }))).toBe(true)
    expect(isBlindImeEnabled(desktopEnv({ search: '?blind-ime=true' }))).toBe(true)
    expect(isBlindImeEnabled(desktopEnv({ search: '?blind-ime&x=1' }))).toBe(true)
    expect(isBlindImeEnabled(desktopEnv({ search: '?a=1&blind-ime=1' }))).toBe(true)

    expect(isBlindImeEnabled({ search: '?blind-ime=0', storage: null, touch: true })).toBe(false)
    expect(isBlindImeEnabled({ search: '?blind-ime=false', storage: null, touch: true })).toBe(false)
    expect(
      isBlindImeEnabled({ search: '?a=1&blind-ime=0&b=2', storage: fakeStorage('1'), touch: true }),
    ).toBe(false)
  })

  it('ignores unrelated query params', () => {
    expect(isBlindImeEnabled(desktopEnv({ search: '?paste-diag=1&no-ime-compat=1' }))).toBe(false)
  })
})

describe('blindIme/flags — device default matrix', () => {
  it('1. desktop with nothing declared stays off', () => {
    expect(isBlindImeEnabled(desktopEnv())).toBe(false)
    expect(isBlindImeEnabled(desktopEnv({ search: '' }))).toBe(false)
  })

  it('1b. the bare jsdom environment stays off, so legacy unit tests are untouched', () => {
    // 不注入设备判据：jsdom 的 UA 不是移动端、maxTouchPoints 为 0、无粗指针
    expect(isBlindImeEnabled()).toBe(false)
    expect(isBlindImeEnabled({ search: '', storage: null })).toBe(false)
  })

  it('2. desktop plus ?blind-ime=1 forces it on', () => {
    expect(isBlindImeEnabled(desktopEnv({ search: '?blind-ime=1' }))).toBe(true)
  })

  it('3. mobile UAs default to on', () => {
    expect(isBlindImeEnabled({ userAgent: ANDROID_PHONE_UA, storage: null })).toBe(true)
    expect(isBlindImeEnabled({ userAgent: IPAD_UA, storage: null })).toBe(true)
    // 安卓 UA 但没报触点数（少数 WebView）：UA 这一条就该认出来
    expect(
      isBlindImeEnabled({ userAgent: ANDROID_PHONE_UA, maxTouchPoints: 0, storage: null }),
    ).toBe(true)
  })

  it('4. Android tablet in desktop-site mode defaults to on', () => {
    expect(isBlindImeEnabled(tabletDesktopModeEnv())).toBe(true)
    // 触点数单独也够（没有粗指针媒体查询时）
    expect(
      isBlindImeEnabled({
        userAgent: TABLET_DESKTOP_UA,
        maxTouchPoints: 5,
        coarsePointer: false,
        storage: null,
      }),
    ).toBe(true)
    // 只剩粗指针也够（触点数被浏览器报 0 的少数环境）
    expect(
      isBlindImeEnabled({
        userAgent: TABLET_DESKTOP_UA,
        maxTouchPoints: 0,
        coarsePointer: true,
        storage: null,
      }),
    ).toBe(true)
  })

  it('5. the escape switch wins on mobile and tablet alike', () => {
    expect(
      isBlindImeEnabled(tabletDesktopModeEnv({ search: '?blind-ime=0' })),
    ).toBe(false)
    expect(
      isBlindImeEnabled(tabletDesktopModeEnv({ search: '?blind-ime=false&paste-diag=1' })),
    ).toBe(false)
    expect(
      isBlindImeEnabled({ userAgent: ANDROID_PHONE_UA, search: '?blind-ime=0', storage: null }),
    ).toBe(false)
  })

  it('a desktop with touch points also defaults to on', () => {
    // 触屏笔记本：口径与平板一致（真出错时有 ?blind-ime=0）
    expect(
      isBlindImeEnabled({ userAgent: DESKTOP_UA, maxTouchPoints: 10, storage: null }),
    ).toBe(true)
  })
})

describe('blindIme/flags — storage layer', () => {
  beforeEach(() => {
    try {
      localStorage.clear()
    } catch {
      /* jsdom 的 origin 不可用时忽略 */
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sits between the URL and the device default', () => {
    expect(isBlindImeEnabled(desktopEnv({ storage: fakeStorage('1') }))).toBe(true)
    expect(isBlindImeEnabled({ userAgent: ANDROID_PHONE_UA, storage: fakeStorage('0') })).toBe(false)
    // URL 最高：存档说开也压不住 =0
    expect(
      isBlindImeEnabled(desktopEnv({ search: '?blind-ime=0', storage: fakeStorage('1') })),
    ).toBe(false)
  })

  it('honors env.force above URL and storage, but only for real booleans', () => {
    expect(isBlindImeEnabled({ force: true, search: '?blind-ime=0', storage: null })).toBe(true)
    expect(
      isBlindImeEnabled({ force: false, search: '?blind-ime=1', storage: fakeStorage('1') }),
    ).toBe(false)
    // 非布尔值的 force 不参与判定，交给下一优先级
    expect(isBlindImeEnabled({ force: 'true', search: '?blind-ime=1', storage: null })).toBe(true)
  })

  it('survives a throwing localStorage and treats it as "no stored value"', () => {
    const storage = {
      getItem: () => {
        throw new Error('storage blocked')
      },
    }
    expect(() => isBlindImeEnabled(desktopEnv({ storage }))).not.toThrow()
    expect(isBlindImeEnabled(desktopEnv({ storage }))).toBe(false)
    // 读存档失败不该拖累 URL 判定
    expect(isBlindImeEnabled(desktopEnv({ search: '?blind-ime=1', storage }))).toBe(true)
  })

  it('real localStorage round-trip: set writes, clear removes, reads agree', () => {
    expect(setBlindImeEnabled(true)).toBe(true)
    expect(localStorage.getItem('blind-ime')).toBe('1')
    expect(isBlindImeEnabled()).toBe(true)

    expect(setBlindImeEnabled(false)).toBe(true)
    expect(localStorage.getItem('blind-ime')).toBe(null)
    expect(isBlindImeEnabled()).toBe(false)
  })
})

describe('blindIme/flags — isTouchFirstDevice', () => {
  it('lets a unit test inject the verdict directly', () => {
    expect(isTouchFirstDevice({ touch: true, userAgent: DESKTOP_UA })).toBe(true)
    expect(isTouchFirstDevice({ touch: false, userAgent: ANDROID_PHONE_UA })).toBe(false)
  })

  it('falls back to the coarse-pointer media query', () => {
    const original = window.matchMedia
    try {
      window.matchMedia = vi.fn(() => ({ matches: true }))
      expect(isTouchFirstDevice({ userAgent: DESKTOP_UA, maxTouchPoints: 0 })).toBe(true)

      window.matchMedia = vi.fn(() => ({ matches: false }))
      expect(isTouchFirstDevice({ userAgent: DESKTOP_UA, maxTouchPoints: 0 })).toBe(false)
    } finally {
      window.matchMedia = original
    }
  })

  it('treats a throwing or missing matchMedia as "no pointer info"', () => {
    const original = window.matchMedia
    try {
      window.matchMedia = () => {
        throw new Error('matchMedia blocked')
      }
      expect(isTouchFirstDevice({ userAgent: DESKTOP_UA, maxTouchPoints: 0 })).toBe(false)

      window.matchMedia = undefined
      expect(isTouchFirstDevice({ userAgent: DESKTOP_UA, maxTouchPoints: 0 })).toBe(false)
    } finally {
      window.matchMedia = original
    }
  })
})
