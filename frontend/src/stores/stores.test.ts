import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCampaign } from './campaign'
import { useTheme } from './theme'

beforeEach(() => {
  localStorage.clear()
  document.documentElement.dataset.theme = 'light'
  useTheme.setState({ theme: 'light' })
  useCampaign.setState({ campaignId: null })
})

describe('theme', () => {
  it('toggles between light and dark and updates the page', () => {
    useTheme.getState().toggle()
    expect(useTheme.getState().theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    useTheme.getState().toggle()
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('switches at once when the browser has no view transitions, even if told where to start', () => {
    useTheme.getState().toggle({ x: 10, y: 20 })
    expect(useTheme.getState().theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('reveals from the pressed button inside a view transition when the browser has them', () => {
    const start = vi.fn((change: () => void) => change())
    Object.assign(document, { startViewTransition: start })
    useTheme.getState().toggle({ x: 10, y: 20 })
    expect(start).toHaveBeenCalledTimes(1)
    expect(document.documentElement.style.getPropertyValue('--vt-x')).toBe('10px')
    expect(document.documentElement.style.getPropertyValue('--vt-y')).toBe('20px')
    expect(useTheme.getState().theme).toBe('dark') // the change itself runs inside the transition
    useTheme.getState().toggle() // without a button (a menu item), no animation is started
    expect(start).toHaveBeenCalledTimes(1)
    expect(useTheme.getState().theme).toBe('light')
    Reflect.deleteProperty(document, 'startViewTransition')
  })

  it('does not animate when motion is reduced', () => {
    const start = vi.fn((change: () => void) => change())
    Object.assign(document, { startViewTransition: start })
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    useTheme.getState().toggle({ x: 1, y: 1 })
    expect(start).not.toHaveBeenCalled()
    expect(useTheme.getState().theme).toBe('dark')
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, 'startViewTransition')
  })

  it('remembers the choice for next time', () => {
    useTheme.getState().set('dark')
    expect(JSON.parse(localStorage.getItem('synapsed-theme')!).state.theme).toBe('dark')
  })
})

describe('campaign scope', () => {
  it('holds the active campaign and remembers it', () => {
    useCampaign.getState().setCampaign('c-1')
    expect(useCampaign.getState().campaignId).toBe('c-1')
    expect(JSON.parse(localStorage.getItem('synapsed-campaign')!).state.campaignId).toBe('c-1')
  })

  it('can be cleared', () => {
    useCampaign.getState().setCampaign('c-1')
    useCampaign.getState().setCampaign(null)
    expect(useCampaign.getState().campaignId).toBeNull()
  })
})
