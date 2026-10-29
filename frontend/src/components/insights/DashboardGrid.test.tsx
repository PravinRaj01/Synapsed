import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

type Seen = {
  width: number
  gridConfig: { cols: number; rowHeight: number }
  dragConfig: { enabled: boolean }
  resizeConfig: { enabled: boolean }
  layout: { i: string; x: number; y: number; w: number; h: number }[]
  onDragStop: (layout: unknown) => void
  onLayoutChange: (layout: unknown) => void
}
const seen = vi.hoisted(() => ({ props: null as null | Seen }))
vi.mock('react-grid-layout', () => ({
  default: (props: Seen & { children: React.ReactNode }) => {
    seen.props = props
    return <div data-testid="grid">{props.children}</div>
  },
  useContainerWidth: () => ({ width: 1200, containerRef: { current: null }, mounted: true }),
}))

import type { Tile } from '@/lib/dashboard'
import { DashboardGrid } from './DashboardGrid'
import { ZoomControl } from './ZoomControl'


const tile = (id: string, x: number, y: number): Tile => ({ id, kind: 'matrix', title: id, prompt: null, layout: { x, y, w: 6, h: 6 } })
const three = [tile('a', 0, 0), tile('b', 6, 0), tile('c', 0, 6)]

describe('the dashboard grid when zoomed', () => {
  it('shows the saved twelve columns at 100%, and reports layout changes as they happen', () => {
    const onLayout = vi.fn()
    render(<DashboardGrid tiles={three} wide onLayout={onLayout} render={(t) => <p>{t.id}</p>} />)
    expect(seen.props?.gridConfig.cols).toBe(12)
    expect(seen.props?.layout.map((l) => [l.i, l.x, l.y])).toEqual([['a', 0, 0], ['b', 6, 0], ['c', 0, 6]])
    seen.props?.onLayoutChange([{ i: 'a', x: 0, y: 0, w: 6, h: 6 }])
    expect(onLayout).toHaveBeenCalledTimes(1)
  })

  it('zoomed out has more columns and somewhat shorter rows, filling the full width with the tiles repacked', () => {
    render(<DashboardGrid tiles={three} wide zoom={0.5} onLayout={() => {}} render={(t) => <p>{t.id}</p>} />)
    expect(seen.props?.width).toBe(1200) // the full width: no margin at the side
    expect(seen.props?.gridConfig.cols).toBe(24)
    expect(seen.props?.gridConfig.rowHeight).toBeCloseTo(33.94, 1) // shorter, but less than the columns: charts keep room
    expect(seen.props?.layout.map((l) => [l.i, l.x, l.y])).toEqual([['a', 0, 0], ['b', 6, 0], ['c', 12, 0]]) // all three across
    expect(seen.props?.dragConfig.enabled).toBe(true) // rearranging is always available
    expect(seen.props?.resizeConfig.enabled).toBe(true)
  })

  it('does not count the zoomed grid settling into place as an edit, but folds a drag back into the saved layout', () => {
    const onLayout = vi.fn()
    render(<DashboardGrid tiles={three} wide zoom={0.5} onLayout={onLayout} render={(t) => <p>{t.id}</p>} />)
    seen.props?.onLayoutChange(seen.props.layout) // the grid reporting its own layout: not a change
    expect(onLayout).not.toHaveBeenCalled()
    seen.props?.onDragStop([{ i: 'a', x: 12, y: 0, w: 6, h: 6 }, { i: 'b', x: 6, y: 0, w: 6, h: 6 }, { i: 'c', x: 0, y: 0, w: 6, h: 6 }]) // c dragged to the front
    expect(onLayout).toHaveBeenCalledTimes(1)
    const saved = onLayout.mock.calls[0][0] as { i: string; x: number; w: number }[]
    expect(saved.map((l) => l.i)).toEqual(['c', 'b', 'a'])
    expect(saved.every((l) => l.x + l.w <= 12)).toBe(true) // a valid 12-column layout
  })

  it('on a phone stays one column, whatever the zoom', () => {
    seen.props = null
    render(<DashboardGrid tiles={three} wide={false} zoom={0.5} onLayout={() => {}} render={(t) => <p>{t.id}</p>} />)
    expect(seen.props).toBeNull()
    expect(screen.getByText('a')).toBeInTheDocument()
  })
})

describe('the zoom control', () => {
  it('zooms out and in, shows the percentage, and resets', async () => {
    const user = userEvent.setup()
    const change = vi.fn()
    render(<ZoomControl zoom={0.8} onChange={change} />)
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(change).toHaveBeenLastCalledWith(0.67)
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(change).toHaveBeenLastCalledWith(0.9)
    await user.click(screen.getByRole('button', { name: /Reset to 100%/ }))
    expect(change).toHaveBeenLastCalledWith(1)
    expect(screen.getByText('80%')).toBeInTheDocument()
  })

  it('cannot go past either end', () => {
    const { rerender } = render(<ZoomControl zoom={0.5} onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled()
    rerender(<ZoomControl zoom={1} onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
  })
})
