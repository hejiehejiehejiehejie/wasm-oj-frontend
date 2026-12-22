// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    window.matchMedia = () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })
  }
})

vi.mock('../monaco/modelManager.js', () => ({
  modelManager: {
    isDirty: () => false,
    getModel: async () => null,
    getExistingModel: () => null,
    retain: () => {},
    release: () => {},
    resetAll: () => {},
  },
}))

import {
  closeMobileOverlay,
  enterMobileEditor,
  handleMobileBack,
  mobileJudgeSheetState,
  mobileLevel,
  mobileOverlay,
  mobileOverlayStack,
  mobileTabPopoverOpen,
  normalizeMobileLevel,
  openMobileOverlay,
  resetMobileNavState,
  returnToMobileHub,
  setMobileJudgeSheet,
  syncMobileEmptyTabs,
} from '../mobileNav.js'
import {
  closeCodeforcesTab,
  closeSettingsTab,
  closeView,
  isViewOpen,
  openCodeforcesTab,
  openSettingsTab,
  settingsSectionEntry,
  viewOrder,
  viewState,
} from '../editorViews.js'
import { layoutMode, mobileTestsOpen } from '../shellSettings.js'
import { stripOrder } from '../tabStrip.js'

describe('mobileNav state contract & back stack priority', () => {
  beforeEach(() => {
    layoutMode.value = 'mobile'
    resetMobileNavState()
    closeView('settings')
    closeView('codeforces')
    settingsSectionEntry.value = null
  })

  it('consumes handleMobileBack strictly in 4-level priority order', () => {
    enterMobileEditor()
    setMobileJudgeSheet('full')
    mobileTabPopoverOpen.value = true
    openMobileOverlay('more')

    // Opening overlay automatically closes tab popover; judge sheet remains open underneath
    expect(mobileTabPopoverOpen.value).toBe(false)
    expect(mobileTestsOpen.value).toBe(true)

    // 1. mobileOverlay !== null
    expect(handleMobileBack()).toBe(true)
    expect(mobileOverlay.value).toBeNull()
    expect(mobileJudgeSheetState.value).toBe('full')

    // Re-open tab popover over the open judge sheet to verify level 2 > level 3
    mobileTabPopoverOpen.value = true

    // 2. mobileTabPopoverOpen === true (higher priority than judge sheet)
    expect(handleMobileBack()).toBe(true)
    expect(mobileTabPopoverOpen.value).toBe(false)
    expect(mobileJudgeSheetState.value).toBe('full')

    // 3. mobileJudgeSheetState !== 'collapsed'
    expect(handleMobileBack()).toBe(true)
    expect(mobileJudgeSheetState.value).toBe('collapsed')
    expect(mobileTestsOpen.value).toBe(false)
    expect(mobileLevel.value).toBe('editor')

    // 4. mobileLevel === 'editor' -> 'hub'
    expect(handleMobileBack()).toBe(true)
    expect(mobileLevel.value).toBe('hub')

    // 5. already at hub bottom -> returns false
    expect(handleMobileBack()).toBe(false)
  })

  it('pops mobileOverlayStack step-by-step from more -> settings -> more -> null', () => {
    openMobileOverlay('more')
    openMobileOverlay('more') // duplicate top should not push twice
    expect(mobileOverlayStack.value).toEqual(['more'])

    openMobileOverlay('settings', 'appearance')
    expect(mobileOverlayStack.value).toEqual(['more', 'settings'])
    expect(mobileOverlay.value).toBe('settings')
    expect(settingsSectionEntry.value).toBe('appearance')

    // First back returns to 'more'
    expect(handleMobileBack()).toBe(true)
    expect(mobileOverlay.value).toBe('more')
    expect(mobileOverlayStack.value).toEqual(['more'])

    // Second back closes overlay completely
    expect(handleMobileBack()).toBe(true)
    expect(mobileOverlay.value).toBeNull()
    expect(mobileOverlayStack.value).toEqual([])
  })

  it('resets judge sheet and popover automatically when returning to hub', () => {
    enterMobileEditor()
    setMobileJudgeSheet('half')
    mobileTabPopoverOpen.value = true
    expect(mobileTestsOpen.value).toBe(true)

    returnToMobileHub()
    expect(mobileLevel.value).toBe('hub')
    expect(mobileJudgeSheetState.value).toBe('collapsed')
    expect(mobileTabPopoverOpen.value).toBe(false)
    expect(mobileTestsOpen.value).toBe(false)
  })

  it('switches back to hub on empty code tabs only in mobile layout', () => {
    layoutMode.value = 'mobile'
    enterMobileEditor()
    syncMobileEmptyTabs(true)
    expect(mobileLevel.value).toBe('editor')

    syncMobileEmptyTabs(false)
    expect(mobileLevel.value).toBe('hub')

    // Desktop layouts must not be altered
    enterMobileEditor()
    layoutMode.value = 'desktop-wide'
    syncMobileEmptyTabs(false)
    expect(mobileLevel.value).toBe('editor')

    layoutMode.value = 'desktop-narrow'
    syncMobileEmptyTabs(false)
    expect(mobileLevel.value).toBe('editor')
  })

  it('normalizes legacy 4-view values to hub / editor', () => {
    expect(normalizeMobileLevel('files')).toBe('hub')
    expect(normalizeMobileLevel('more')).toBe('hub')
    expect(normalizeMobileLevel('code')).toBe('editor')
    expect(normalizeMobileLevel('judge')).toBe('editor')
    expect(normalizeMobileLevel('unknown', 'hub')).toBe('hub')
  })

  it('intercepts openSettingsTab and openCodeforcesTab on mobile without polluting editorViews', () => {
    layoutMode.value = 'mobile'
    openMobileOverlay('more')

    openSettingsTab('cloud')
    expect(mobileOverlay.value).toBe('settings')
    expect(mobileOverlayStack.value).toEqual(['more', 'settings'])
    expect(settingsSectionEntry.value).toBe('cloud')
    expect(isViewOpen('settings')).toBe(false)
    expect(viewOrder).toEqual([])
    expect(stripOrder.value).not.toContain('settings')

    closeSettingsTab()
    expect(mobileOverlay.value).toBe('more')

    openCodeforcesTab()
    expect(mobileOverlay.value).toBe('codeforces')
    expect(isViewOpen('codeforces')).toBe(false)
    expect(stripOrder.value).not.toContain('codeforces')

    closeCodeforcesTab()
    expect(mobileOverlay.value).toBe('more')

    closeMobileOverlay({ clearAll: true })
    expect(mobileOverlay.value).toBeNull()
    expect(mobileOverlayStack.value).toEqual([])
  })

  it('keeps desktop openSettingsTab and openCodeforcesTab inserting editor view tabs', () => {
    layoutMode.value = 'desktop-wide'

    openSettingsTab('judge')
    expect(mobileOverlay.value).toBeNull()
    expect(settingsSectionEntry.value).toBe('judge')
    expect(isViewOpen('settings')).toBe(true)
    expect(viewState('settings')?.active).toBe(true)
    expect(stripOrder.value).toContain('settings')

    openCodeforcesTab()
    expect(mobileOverlay.value).toBeNull()
    expect(isViewOpen('codeforces')).toBe(true)
    expect(viewState('codeforces')?.active).toBe(true)
    expect(viewState('settings')?.active).toBe(false)
    expect(stripOrder.value).toContain('codeforces')
  })
})
