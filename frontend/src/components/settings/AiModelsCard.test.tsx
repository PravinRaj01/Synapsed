import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api', () => ({
  api: http,
  unwrap: async (call: Promise<{ data?: unknown; error?: { detail?: string } }>) => {
    const r = await call
    if (r.error) throw new Error(r.error.detail ?? 'failed')
    return r.data
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { percentDone } from '@/lib/aiModels'
import { AiModelsCard } from './AiModelsCard'

const SHARED = {
  mode: 'shared', base_url: null, key_hint: null, chat_model: null, embed_model: null, vision: false, transcribe_model: null,
  tested_at: null, test_report: [], reembed_state: 'idle', reembed_done: 0, reembed_total: 0, reembed_error: null, can_manage: true,
}
const OWN = {
  ...SHARED, mode: 'own', base_url: 'https://llm.acme.example/v1', key_hint: '1234', chat_model: 'acme-chat', embed_model: 'acme-embed',
  tested_at: new Date().toISOString(),
}
const check = (key: string, label: string, ok = true, required = true) => ({ key, label, ok, required, detail: ok ? '' : 'Not supported.' })
const PASSED = { passed: true, checks: [check('address', 'The address can be reached'), check('chat', 'Answers a question'), check('tools', 'Calls tools'), check('embeddings', 'Embeds text as 768 numbers')] }
const FAILED = { passed: false, checks: [check('address', 'The address can be reached'), check('chat', 'Answers a question'), check('tools', 'Calls tools', false), check('embeddings', 'Embeds text as 768 numbers')] }

function show(settings: object) {
  http.GET.mockResolvedValue({ data: settings })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AiModelsCard workspaceId="w1" />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('Address'), 'https://llm.acme.example/v1 ')
  await user.type(screen.getByLabelText('API key'), 'sk-test-1234')
  await user.type(screen.getByLabelText('Chat model'), 'acme-chat')
  await user.type(screen.getByLabelText('Embedding model'), 'acme-embed')
}

beforeEach(() => {
  Object.values(http).forEach((f) => f.mockReset())
  Object.values(toast).forEach((f) => f.mockReset())
})

describe('choosing the models a workspace uses', () => {
  it('starts on the shared models with step 1 of 3 and nothing to test yet', async () => {
    show(SHARED)
    expect(await screen.findByText('Shared models')).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Test connection/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Switch to this endpoint' })).toBeDisabled()
  })

  it('tests, shows what failed, and only lets a passing endpoint be switched to after a confirmation', async () => {
    const user = show(SHARED)
    await fill(user)
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()

    http.POST.mockResolvedValueOnce({ data: FAILED })
    await user.click(screen.getByRole('button', { name: /Test connection/ }))
    expect(await screen.findByText(/3 of 4 checks passed/)).toBeInTheDocument()
    expect(screen.getByText('Not supported.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Switch to this endpoint' })).toBeDisabled()

    http.POST.mockResolvedValueOnce({ data: PASSED })
    await user.click(screen.getByRole('button', { name: /Test connection/ }))
    expect(await screen.findByText(/4 of 4 checks passed. Ready to switch./)).toBeInTheDocument()
    expect(screen.getByText('Step 3 of 3')).toBeInTheDocument()
    expect(http.POST).toHaveBeenLastCalledWith('/api/v1/workspaces/{workspace_id}/models/test', expect.objectContaining({
      body: { base_url: 'https://llm.acme.example/v1', api_key: 'sk-test-1234', chat_model: 'acme-chat', embed_model: 'acme-embed', vision: false, transcribe_model: null },
    }))

    http.PUT.mockResolvedValueOnce({ data: { ...OWN, reembed_state: 'idle' } })
    await user.click(screen.getByRole('button', { name: 'Switch to this endpoint' }))
    expect(http.PUT).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Yes, switch and re-read sources' }))
    await waitFor(() => expect(http.PUT).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Your own endpoint')).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('Switched to your endpoint.')
  })

  it('forgets a passed test once a field changes, so the switch uses tested settings only', async () => {
    const user = show(SHARED)
    await fill(user)
    http.POST.mockResolvedValueOnce({ data: PASSED })
    await user.click(screen.getByRole('button', { name: /Test connection/ }))
    await screen.findByText(/Ready to switch/)
    await user.type(screen.getByLabelText('Chat model'), '-v2')
    expect(screen.queryByText(/Ready to switch/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Switch to this endpoint' })).toBeDisabled()
  })

  it('keeps the saved key when the address is unchanged, and asks for one for a new address', async () => {
    const user = show(OWN)
    expect(await screen.findByText('•••• 1234')).toBeInTheDocument()
    expect(screen.getByText('Leave blank to keep the saved key.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Test connection/ })).toBeEnabled()
    const address = screen.getByLabelText('Address')
    await user.clear(address)
    await user.type(address, 'https://other.example/v1')
    expect(screen.getByRole('button', { name: /Test connection/ })).toBeDisabled()
  })

  it('shows a viewer which models answer, without the form', async () => {
    show({ ...OWN, can_manage: false })
    expect(await screen.findByText('Only an owner can change the models.')).toBeInTheDocument()
    expect(screen.getByText('acme-chat')).toBeInTheDocument()
    expect(screen.queryByLabelText('Address')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go back to shared models' })).not.toBeInTheDocument()
  })
})

describe('re-reading sources after a switch', () => {
  it('keeps asking for the next step while running, and stops when it is done', async () => {
    http.POST
      .mockResolvedValueOnce({ data: { ...OWN, reembed_state: 'running', reembed_done: 50, reembed_total: 120 } })
      .mockResolvedValueOnce({ data: { ...OWN, reembed_state: 'idle', reembed_done: 120, reembed_total: 120 } })
    show({ ...OWN, reembed_state: 'running', reembed_done: 0, reembed_total: 120 })
    expect(await screen.findByText('Re-reading your sources with the new model')).toBeInTheDocument()
    await waitFor(() => expect(http.POST).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText('Re-reading your sources with the new model')).not.toBeInTheDocument())
    expect(http.POST).toHaveBeenCalledWith('/api/v1/workspaces/{workspace_id}/models/reembed', expect.anything())
  })

  it('stops after a step errors instead of retrying in a loop', async () => {
    http.POST.mockResolvedValue({ error: { detail: 'Busy.' } })
    show({ ...OWN, reembed_state: 'running', reembed_done: 10, reembed_total: 100 })
    await waitFor(() => expect(http.POST).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(http.POST).toHaveBeenCalledTimes(1)
  })

  it('says why it stopped and lets the owner continue or go back to the shared models', async () => {
    const user = show({ ...OWN, reembed_state: 'failed', reembed_done: 50, reembed_total: 100, reembed_error: 'The endpoint answered 503.' })
    expect(await screen.findByRole('alert')).toHaveTextContent('The endpoint answered 503.')
    expect(screen.getByRole('progressbar', { name: 'Re-reading progress' })).toHaveAttribute('aria-valuenow', '50')
    expect(screen.getByRole('button', { name: 'Continue from where it stopped' })).toBeInTheDocument()
    expect(http.POST).not.toHaveBeenCalled() // a failed re-embed waits for the owner

    http.DELETE.mockResolvedValueOnce({ data: { ...SHARED, reembed_state: 'running', reembed_total: 100 } })
    http.POST.mockResolvedValue({ data: { ...SHARED, reembed_state: 'idle', reembed_done: 100, reembed_total: 100 } })
    await user.click(screen.getByRole('button', { name: 'Go back to shared models' }))
    await user.click(screen.getByRole('button', { name: 'Yes, use the shared models' }))
    await waitFor(() => expect(http.DELETE).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Shared models')).toBeInTheDocument()
  })
})

describe('a member who is not an owner', () => {
  it('sees the re-embed move on by looking again every 30 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      http.GET
        .mockResolvedValueOnce({ data: { ...OWN, can_manage: false, reembed_state: 'running', reembed_done: 10, reembed_total: 100 } })
        .mockResolvedValue({ data: { ...OWN, can_manage: false, reembed_state: 'running', reembed_done: 60, reembed_total: 100 } })
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <AiModelsCard workspaceId="w1" />
        </QueryClientProvider>,
      )
      expect(await screen.findByRole('progressbar', { name: 'Re-reading progress' })).toHaveAttribute('aria-valuenow', '10')
      await vi.advanceTimersByTimeAsync(30_000)
      await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Re-reading progress' })).toHaveAttribute('aria-valuenow', '60'))
      expect(http.POST).not.toHaveBeenCalled() // only an owner moves it along
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('percentDone', () => {
  it('rounds down, caps at 100 and is 0 with nothing to do', () => {
    expect(percentDone({ reembed_done: 1, reembed_total: 3 })).toBe(33)
    expect(percentDone({ reembed_done: 9, reembed_total: 3 })).toBe(100)
    expect(percentDone({ reembed_done: 0, reembed_total: 0 })).toBe(0)
  })
})
