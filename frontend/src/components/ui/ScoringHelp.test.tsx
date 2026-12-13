import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { IceHelp, ImpactHelp } from './ScoringHelp'

function Where() {
  const { pathname, hash } = useLocation()
  return <p data-testid="where">{pathname + hash}</p>
}

const inRouter = (ui: ReactNode) =>
  render(
    <MemoryRouter initialEntries={['/roadmap/problem-space']}>
      <Routes><Route path="*" element={<>{ui}<Where /></>} /></Routes>
    </MemoryRouter>,
  )

describe('the scoring explainers', () => {
  it('explains how business impact is worked out, and closes', async () => {
    const user = userEvent.setup()
    inRouter(<ImpactHelp />)
    await user.click(screen.getByRole('button', { name: /How this is scored/ }))
    const dialog = await screen.findByRole('dialog', { name: 'How business impact is worked out' })
    expect(within(dialog).getByText(/severity × how much the customer group counts/)).toBeInTheDocument()
    expect(within(dialog).getByText(/strongest theme is/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('links to the segment weights and to the full guide', async () => {
    const user = userEvent.setup()
    inRouter(<ImpactHelp />)
    await user.click(screen.getByRole('button', { name: /How this is scored/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('link', { name: 'Read the full guide' })).toHaveAttribute('href', '/docs/how-scores-work#impact')
    await user.click(within(dialog).getByRole('link', { name: 'Settings, Customer segments' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/settings/campaign#segments')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument() // it does not stay open over the next page
  })

  it('explains the ICE score and what is recalculated', async () => {
    const user = userEvent.setup()
    inRouter(<IceHelp />)
    await user.click(screen.getByRole('button', { name: /How cards are scored/ }))
    const dialog = await screen.findByRole('dialog', { name: 'How roadmap cards are scored' })
    for (const word of ['Impact', 'Confidence', 'Ease', 'ICE', 'Now']) expect(within(dialog).getAllByText(new RegExp(word)).length).toBeGreaterThan(0)
    expect(within(dialog).getByText(/recalculated after each analysis/)).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Read the full guide' })).toHaveAttribute('href', '/docs/how-scores-work#ice')
  })
})
