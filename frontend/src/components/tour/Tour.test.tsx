import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TOUR_STEPS } from '@/lib/guide'
import { useGuide } from '@/stores/guide'
import { Tour } from './Tour'

// jsdom does not lay anything out: give the targets a place on screen so the tour can find them.
function targets() {
  const scrolled = vi.fn()
  for (const target of TOUR_STEPS.flatMap((step) => [step.target].flat()).filter((t): t is string => !!t)) {
    const el = document.createElement('a')
    el.dataset.tour = target
    el.getClientRects = () => [{}] as unknown as DOMRectList
    el.getBoundingClientRect = () => ({ top: 20, left: 100, width: 80, height: 32, bottom: 52, right: 180, x: 100, y: 20, toJSON: () => ({}) })
    el.scrollIntoView = scrolled
    document.body.appendChild(el)
  }
  return scrolled
}

beforeEach(() => {
  document.body.innerHTML = ''
  useGuide.setState({ hidden: {}, tourOpen: false, tourStep: 0 })
})

const open = () => act(() => useGuide.getState().startTour())

describe('Tour', () => {
  it('stays closed until it is asked to open', () => {
    render(<Tour />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens on the welcome step, in the middle, and does not block the page', async () => {
    render(<Tour />)
    await open()
    const dialog = screen.getByRole('dialog', { name: 'Product tour' })
    expect(dialog).toHaveAttribute('aria-modal', 'false')
    expect(screen.getByRole('heading', { name: 'Welcome to Synapsed' })).toBeInTheDocument()
    expect(screen.getByText(`Step 1 of ${TOUR_STEPS.length}`)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
    expect(dialog.previousElementSibling).toHaveClass('pointer-events-none') // the dimming never takes clicks
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
  })

  it('walks forward and back through every step, then closes on Done', async () => {
    const scrolled = targets()
    const user = userEvent.setup()
    render(<Tour />)
    await open()
    for (const step of TOUR_STEPS.slice(1)) {
      await user.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByRole('heading', { name: step.title })).toBeInTheDocument()
    }
    expect(scrolled).toHaveBeenCalled() // targets are brought into view (the nav scrolls sideways on a phone)
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: TOUR_STEPS[TOUR_STEPS.length - 2].title })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(useGuide.getState().tourStep).toBe(0)
  })

  it('draws a ring round the target of a step', async () => {
    targets()
    const user = userEvent.setup()
    render(<Tour />)
    await open()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    const ring = document.querySelector('.ring-accent') as HTMLElement
    expect(ring).toBeTruthy()
    expect(ring.style.top).toBe('14px') // 20 minus the 6px margin
    expect(ring.style.width).toBe('92px')
  })

  it('still shows a step whose target is not on screen, in the middle', async () => {
    const user = userEvent.setup()
    render(<Tour />) // no targets in the page
    await open()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Vault' })).toBeInTheDocument()
    expect(document.querySelector('.ring-accent')).toBeNull()
  })

  it('closes with Escape, with Skip and with the close button', async () => {
    const user = userEvent.setup()
    render(<Tour />)
    await open()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await open()
    await user.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await open()
    await user.click(screen.getByRole('button', { name: 'Close the tour' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('starts from the top each time and is never saved', async () => {
    const user = userEvent.setup()
    render(<Tour />)
    await open()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.keyboard('{Escape}')
    await open()
    expect(screen.getByRole('heading', { name: 'Welcome to Synapsed' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('synapsed-guide') ?? '{"state":{}}').state.tourOpen).toBeUndefined()
  })
})
