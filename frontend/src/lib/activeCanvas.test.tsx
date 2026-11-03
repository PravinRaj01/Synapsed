import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickCanvas, remember, remembered, useWantedCanvas } from './activeCanvas'

const A = { id: 'a', name: 'Overview' }
const MAIN = { id: 'm', name: 'Main' }
const C = { id: 'c', name: 'Experiments' }

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('which canvas opens', () => {
  it('takes the one asked for, then the last one opened, then Main, then the first', () => {
    const list = [A, MAIN, C]
    expect(pickCanvas(list, 'c', 'a')).toBe(C)
    expect(pickCanvas(list, null, 'a')).toBe(A)
    expect(pickCanvas(list, null, null)).toBe(MAIN)
    expect(pickCanvas([A, C], null, null)).toBe(A)
  })

  it('falls back when the id asked for is gone (a deleted tab), and says nothing when there are none', () => {
    expect(pickCanvas([A, MAIN], 'deleted', 'also-gone')).toBe(MAIN)
    expect(pickCanvas([], 'a')).toBeUndefined()
    expect(pickCanvas(undefined, 'a')).toBeUndefined()
  })
})

describe('remembering the last one opened', () => {
  it('is kept per campaign and kind, and cleared with null', () => {
    remember('c1', 'dashboard', 'a')
    remember('c1', 'workflow', 'b')
    expect([remembered('c1', 'dashboard'), remembered('c1', 'workflow'), remembered('c2', 'dashboard')]).toEqual(['a', 'b', null])
    remember('c1', 'dashboard', null)
    expect(remembered('c1', 'dashboard')).toBeNull()
  })

  it('never throws when the browser will not store it', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(remembered('c1', 'dashboard')).toBeNull()
    expect(() => remember('c1', 'dashboard', 'a')).not.toThrow()
  })
})

describe('the canvas in the address', () => {
  const setup = (url: string) => {
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
    return renderHook(() => ({ wanted: useWantedCanvas('c1', 'dashboard'), where: useLocation() }), { wrapper })
  }

  it('reads ?canvas= and nothing else', () => {
    expect(setup('/roadmap/insights?canvas=abc').result.current.wanted[0]).toBe('abc')
    expect(setup('/roadmap/insights').result.current.wanted[0]).toBeNull()
  })

  it('sets it, keeping other parameters, and remembers the choice', () => {
    const { result } = setup('/roadmap/insights?x=1')
    act(() => result.current.wanted[1]('b'))
    expect(result.current.where.search).toBe('?x=1&canvas=b')
    expect(remembered('c1', 'dashboard')).toBe('b')
  })

  it('goes back to the default with null', () => {
    const { result } = setup('/roadmap/insights?canvas=a&x=1')
    act(() => result.current.wanted[1](null))
    expect(result.current.where.search).toBe('?x=1')
    expect(remembered('c1', 'dashboard')).toBeNull()
  })
})
