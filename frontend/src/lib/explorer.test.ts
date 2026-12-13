import { describe, expect, it } from 'vitest'
import { activeFilters, cardsByTheme, filtersFromParams, NO_FILTERS, pageCount, pageList, paramsFromFilters, rangeText } from './explorer'

const read = (s: string) => filtersFromParams(new URLSearchParams(s))

describe('which roadmap card a theme opens', () => {
  it('is the card with the highest score, and themes without a card have none', () => {
    expect(cardsByTheme([
      { id: 'a', theme_id: 't1', ice_score: 100 }, { id: 'b', theme_id: 't1', ice_score: 300 }, { id: 'c', theme_id: 't2', ice_score: 5 }, { id: 'd', theme_id: null, ice_score: 999 },
    ])).toEqual({ t1: 'b', t2: 'c' })
    expect(cardsByTheme([])).toEqual({})
  })
})

describe('the explorer filters in the address', () => {
  it('reads an empty address as everything, strongest first, page one', () => {
    expect(read('')).toEqual(NO_FILTERS)
  })

  it('reads every filter and writes it back unchanged', () => {
    const f = { q: 'times out', theme: 't1', segment: 'none', severity: 4, kind: 'feature_request' as const, sentiment: 'negative' as const, sort: 'newest' as const, page: 3, size: 100 }
    expect(read(paramsFromFilters(f).toString())).toEqual(f)
  })

  it('only accepts a page size it offers', () => {
    expect(read('size=50').size).toBe(50)
    expect(read('size=500').size).toBe(500)
    expect(read('size=7').size).toBe(25)
    expect(read('size=9999').size).toBe(25)
  })

  it('writes nothing for the defaults', () => {
    expect(paramsFromFilters(NO_FILTERS).toString()).toBe('')
    expect(paramsFromFilters({ ...NO_FILTERS, q: '   ' }).toString()).toBe('')
  })

  it('ignores values it does not know instead of failing', () => {
    expect(read('severity=9&kind=bug&sentiment=angry&sort=random&page=0')).toEqual(NO_FILTERS)
    expect(read('severity=2.5&page=-1&page=abc')).toEqual(NO_FILTERS)
    expect(read(`q=${'x'.repeat(300)}`).q).toHaveLength(200)
  })
})

describe('what the list says about itself', () => {
  it('counts the filters that narrow the list, but not the order or the page', () => {
    expect(activeFilters(NO_FILTERS)).toBe(0)
    expect(activeFilters({ ...NO_FILTERS, sort: 'theme', page: 4 })).toBe(0)
    expect(activeFilters({ ...NO_FILTERS, q: 'x', severity: 3, kind: 'pain_point' })).toBe(3)
  })

  it('says which rows are on the page', () => {
    expect(rangeText(140, 1)).toBe('Showing 1 to 25 of 140')
    expect(rangeText(140, 6)).toBe('Showing 126 to 140 of 140')
    expect(rangeText(0, 1)).toBe('No pain points match')
  })

  it('always has at least one page', () => {
    expect([0, 1, 25, 26, 140].map((n) => pageCount(n))).toEqual([1, 1, 1, 2, 6])
    expect(pageCount(177, 100)).toBe(2)
  })

  it('lists every page number when there are few, and the ends and neighbours when there are many', () => {
    expect(pageList(1, 1)).toEqual([1])
    expect(pageList(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(pageList(1, 12)).toEqual([1, 2, 3, 4, 5, 'gap', 12])
    expect(pageList(6, 12)).toEqual([1, 'gap', 5, 6, 7, 'gap', 12])
    expect(pageList(12, 12)).toEqual([1, 'gap', 8, 9, 10, 11, 12])
  })
})
