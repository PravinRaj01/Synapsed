import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ POST: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))

import { AskForecast } from './AskForecast'

const choice = { metric: 'impact', theme_id: 't1', segment_id: null, horizon_weeks: 8, summary: 'Business impact per week about Exports, 8 weeks ahead', model: 'x', tokens: 10 }

function show(onChoice = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AskForecast campaignId="c1" onChoice={onChoice} />
    </QueryClientProvider>,
  )
  return { user: userEvent.setup(), onChoice }
}

beforeEach(() => http.POST.mockReset())

describe('asking for a forecast in words', () => {
  it('sends the question and hands back the settings it was understood as, saying what they are', async () => {
    http.POST.mockResolvedValue({ data: choice })
    const { user, onChoice } = show()
    await user.type(screen.getByRole('textbox', { name: /Or ask in words/ }), 'impact of exports next two months')
    await user.click(screen.getByRole('button', { name: /Set up/ }))
    expect(await screen.findByText(/Understood as: Business impact per week about Exports, 8 weeks ahead/)).toBeInTheDocument()
    expect(onChoice).toHaveBeenCalledWith(choice)
    expect(http.POST).toHaveBeenCalledWith('/api/v1/campaigns/{campaign_id}/forecast/interpret', { params: { path: { campaign_id: 'c1' } }, body: { prompt: 'impact of exports next two months' } })
  })

  it('sends on Enter, and not a question that is too short', async () => {
    http.POST.mockResolvedValue({ data: choice })
    const { user, onChoice } = show()
    const box = screen.getByRole('textbox', { name: /Or ask in words/ })
    expect(screen.getByRole('button', { name: /Set up/ })).toBeDisabled()
    await user.type(box, 'hi{Enter}')
    expect(http.POST).not.toHaveBeenCalled()
    await user.type(box, ' there, forecast it{Enter}')
    expect(await screen.findByText(/Understood as/)).toBeInTheDocument()
    expect(onChoice).toHaveBeenCalledTimes(1)
  })

  it('says why in plain words when the question cannot be forecast, and changes nothing', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'There is no revenue data.' } })
    const { user, onChoice } = show()
    await user.type(screen.getByRole('textbox', { name: /Or ask in words/ }), 'revenue next year{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no revenue data.')
    expect(onChoice).not.toHaveBeenCalled()
  })
})
