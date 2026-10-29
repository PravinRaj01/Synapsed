import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ props: null as null | { width: number; positionStrategy?: unknown } }))
vi.mock('react-grid-layout', () => ({
  default: (props: { width: number; positionStrategy?: unknown; children: React.ReactNode }) => {
    seen.props = props
    return <div data-testid="grid">{props.children}</div>
  },
  useContainerWidth: () => ({ width: 1200, containerRef: { current: null }, mounted: true }),
}))
vi.mock('react-grid-layout/core', () => ({ createScaledStrategy: (scale: number) => ({ scale }) }))

import type { Tile } from '@/lib/dashboard'
import { DashboardGrid } from './DashboardGrid'
import { ZoomControl } from './ZoomControl'

const tile = (id: string): Tile => ({ id, kind: 'matrix', title: id, prompt: null, layout: { x: 0, y: 0, w: 6, h: 6 } })

describe('the dashboard grid when zoomed', () => {
  it('is laid out at its normal width, with no scaling, at 100%', () => {
    render(<DashboardGrid tiles={[tile('a')]} wide onLayout={() => {}} render={(t) => <p>{t.id}</p>} />)
    expect(seen.props?.width).toBe(1200)
    expect(seen.props?.positionStrategy).toBeUndefined()
  })

  it('lays out at the width the zoom leaves room for, and tells the grid about the scale so dragging stays exact', () => {
    render(<DashboardGrid tiles={[tile('a')]} wide zoom={0.5} onLayout={() => {}} render={(t) => <p>{t.id}</p>} />)
    expect(seen.props?.width).toBe(2400) // zoomed out to half, the grid has twice the room
    expect(seen.props?.positionStrategy).toEqual({ scale: 0.5 })
    expect(screen.getByText('a')).toBeInTheDocument()
  })

  it('on a phone stays one column, whatever the zoom', () => {
    seen.props = null
    render(<DashboardGrid tiles={[tile('a')]} wide={false} zoom={0.5} onLayout={() => {}} render={(t) => <p>{t.id}</p>} />)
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
    rerender(<ZoomControl zoom={1.1} onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
  })
})
