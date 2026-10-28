import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { IceHelp, ImpactHelp } from './ScoringHelp'

describe('the scoring explainers', () => {
  it('explains how business impact is worked out, and closes', async () => {
    const user = userEvent.setup()
    render(<ImpactHelp />)
    await user.click(screen.getByRole('button', { name: /How this is scored/ }))
    const dialog = await screen.findByRole('dialog', { name: 'How business impact is worked out' })
    expect(within(dialog).getByText(/severity × how much the customer group counts/)).toBeInTheDocument()
    expect(within(dialog).getByText(/strongest theme is/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('explains the ICE score and what is recalculated', async () => {
    const user = userEvent.setup()
    render(<IceHelp />)
    await user.click(screen.getByRole('button', { name: /How cards are scored/ }))
    const dialog = await screen.findByRole('dialog', { name: 'How roadmap cards are scored' })
    for (const word of ['Impact', 'Confidence', 'Ease', 'ICE', 'Now']) expect(within(dialog).getAllByText(new RegExp(word)).length).toBeGreaterThan(0)
    expect(within(dialog).getByText(/recalculated after each analysis/)).toBeInTheDocument()
  })
})
