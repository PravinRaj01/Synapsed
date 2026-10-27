import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ getSession: vi.fn() }))
vi.mock('@/lib/auth', () => ({ authClient: auth, getAccessToken: vi.fn(), clearAccessToken: vi.fn() }))

import type { Overview } from '@/lib/onboarding'
import { useGuide } from '@/stores/guide'
import { GettingStarted } from './GettingStarted'

const base = {
  resources: { total: 0, staged: 0, approved: 0, rejected: 0, waiting_for_analysis: 0 },
  insights: 0, themes: 0, roadmap_items: 0,
} as unknown as Overview

function show(overview: Overview, userId = 'u1') {
  auth.getSession.mockResolvedValue({ data: { user: { id: userId, name: 'Maya Tan', email: 'maya@acme.io' } } })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GettingStarted overview={overview} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  localStorage.clear()
  useGuide.setState({ hidden: {}, tourOpen: false, tourStep: 0 })
})

describe('GettingStarted', () => {
  it('shows the four steps with none done, and the sample files to download', async () => {
    show(base)
    expect(await screen.findByRole('heading', { name: 'Getting started' })).toBeInTheDocument()
    expect(screen.getByText('0 of 4 done. Each step ticks by itself as you go.')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').filter((li) => li.closest('ol'))).toHaveLength(4)
    const samples = screen.getAllByRole('link', { name: /Household interview|Café owner notes|Malay interview|Support tickets|Survey answers/ })
    expect(samples).toHaveLength(5)
    expect(samples[0]).toHaveAttribute('download', 'kompos-interview-household.txt')
    expect(samples[0]).toHaveAttribute('href', '/samples/kompos-interview-household.txt')
  })

  it('ticks steps from the campaign and drops the samples once there are sources', async () => {
    show({ ...base, resources: { ...base.resources, total: 4, approved: 4 } } as Overview)
    expect(await screen.findByText('2 of 4 done. Each step ticks by itself as you go.')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Getting started progress' })).toHaveAttribute('aria-valuenow', '2')
    expect(screen.queryByText('No data handy? Try the sample files')).not.toBeInTheDocument()
    expect(screen.getAllByLabelText('Done')).toHaveLength(2)
  })

  it('says so when everything is done', async () => {
    show({ ...base, resources: { ...base.resources, total: 4, approved: 4 }, insights: 9, roadmap_items: 3 } as Overview)
    expect(await screen.findByRole('heading', { name: 'You are all set' })).toBeInTheDocument()
  })

  it('can be hidden, for that user only, and stays hidden', async () => {
    const user = show(base)
    await user.click(await screen.findByRole('button', { name: 'Hide getting started' }))
    expect(screen.queryByRole('heading', { name: 'Getting started' })).not.toBeInTheDocument()
    expect(useGuide.getState().hidden).toEqual({ u1: true })
    expect(JSON.parse(localStorage.getItem('synapsed-guide')!).state.hidden).toEqual({ u1: true })
  })

  it('still shows for another account in the same browser', async () => {
    useGuide.setState({ hidden: { u1: true } })
    show(base, 'u2')
    expect(await screen.findByRole('heading', { name: 'Getting started' })).toBeInTheDocument()
  })

  it('starts the tour from its button', async () => {
    const user = show(base)
    await user.click(await screen.findByRole('button', { name: /Take the tour/ }))
    expect(useGuide.getState()).toMatchObject({ tourOpen: true, tourStep: 0 })
  })

  it('links each open step to where it is done', async () => {
    show(base)
    const first = (await screen.findByText('Add your first sources')).closest('a')!
    expect(first).toHaveAttribute('href', '/vault')
    expect(within(screen.getByText('See what to build first').closest('a')!).getByText(/ranked by impact/i)).toBeInTheDocument()
    expect(screen.getByText('See what to build first').closest('a')).toHaveAttribute('href', '/roadmap')
  })
})
