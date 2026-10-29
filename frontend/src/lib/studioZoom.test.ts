import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { nearestZoom, stepZoom, useStudioZoom, ZOOM_STEPS } from './studioZoom'

beforeEach(() => localStorage.clear())

describe('zoom steps', () => {
  it('moves one step at a time and stops at both ends', () => {
    expect(stepZoom(1, -1)).toBe(0.9)
    expect(stepZoom(0.9, -1)).toBe(0.8)
    expect(stepZoom(1, 1)).toBe(1.1)
    expect(stepZoom(1.1, 1)).toBe(1.1)
    expect(stepZoom(0.5, -1)).toBe(0.5)
  })

  it('turns any stored or odd number into an allowed zoom', () => {
    expect(nearestZoom(0.66)).toBe(0.67)
    expect(nearestZoom(0.01)).toBe(0.5)
    expect(nearestZoom(7)).toBe(1.1)
    expect(nearestZoom(NaN)).toBe(1)
    for (const z of ZOOM_STEPS) expect(nearestZoom(z)).toBe(z)
  })
})

describe('the viewer zoom', () => {
  it('starts at 100%, remembers a change in the browser, and forgets it when back at 100%', () => {
    const first = renderHook(() => useStudioZoom())
    expect(first.result.current.zoom).toBe(1)
    act(() => first.result.current.setZoom(0.67))
    expect(localStorage.getItem('synapsed-studio-zoom')).toBe('0.67')
    expect(renderHook(() => useStudioZoom()).result.current.zoom).toBe(0.67) // still there on the next visit
    act(() => first.result.current.setZoom(1))
    expect(localStorage.getItem('synapsed-studio-zoom')).toBeNull()
  })

  it('ignores a damaged stored value', () => {
    localStorage.setItem('synapsed-studio-zoom', 'banana')
    expect(renderHook(() => useStudioZoom()).result.current.zoom).toBe(1)
  })
})
