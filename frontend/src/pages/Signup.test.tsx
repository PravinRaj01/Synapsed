import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  signIn: { social: vi.fn() },
  signUp: { email: vi.fn() },
  emailOtp: { sendVerificationOtp: vi.fn(), verifyEmail: vi.fn() },
}))
vi.mock('@/lib/auth', () => ({ authClient: auth, getAccessToken: vi.fn(), clearAccessToken: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import Signup from './Signup'

const signedOut = { data: null }
const signedIn = { data: { user: { id: 'u1', name: 'Maya Tan', email: 'maya@acme.io' } } }

function renderSignup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<Signup />} />
          <Route path="/login" element={<p>Sign in page</p>} />
          <Route path="/dashboard" element={<p>Dashboard page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  Object.values(auth).forEach((v) => (typeof v === 'function' ? v.mockReset() : Object.values(v).forEach((f) => f.mockReset())))
  auth.getSession.mockResolvedValue(signedOut)
})

async function fillAll(overrides: { confirm?: string; terms?: boolean } = {}) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Full name'), 'Maya Tan')
  await user.type(screen.getByLabelText('Work email'), 'maya@acme.io')
  await user.type(screen.getByLabelText('Password'), 'correct-horse1')
  await user.type(screen.getByLabelText('Confirm password'), overrides.confirm ?? 'correct-horse1')
  if (overrides.terms !== false) await user.click(screen.getByRole('checkbox'))
  return user
}

describe('the sign-up page', () => {
  it('groups the form into details, password and agreement, and says it is step 1 of 2', async () => {
    renderSignup()
    expect(await screen.findByText('Step 1 of 2')).toBeInTheDocument()
    for (const name of ['Your details', 'Password', 'Agreement']) expect(screen.getByRole('group', { name })).toBeInTheDocument()
  })

  it('shows how strong the password is and which rules are still missing', async () => {
    renderSignup()
    const user = userEvent.setup()
    const meter = await screen.findByRole('progressbar', { name: 'Password strength' })
    expect(meter).toHaveAttribute('aria-valuenow', '0')
    await user.type(screen.getByLabelText('Password'), 'abcdefgh')
    expect(meter).toHaveAttribute('aria-valuetext', 'Too weak')
    const rules = screen.getByRole('list', { name: 'Password rules' })
    expect(within(rules).getByText('A number').closest('li')).toHaveTextContent('not yet')
    await user.type(screen.getByLabelText('Password'), '1')
    expect(meter).toHaveAttribute('aria-valuetext', 'Fair')
    expect(within(rules).getByText('A number').closest('li')).toHaveTextContent('done')
  })

  it('names each problem next to its field and does not call the service', async () => {
    renderSignup()
    const user = await fillAll({ confirm: 'something-else1', terms: false })
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('The passwords do not match')).toBeInTheDocument()
    expect(screen.getByText('Agree to the terms and privacy policy to continue')).toBeInTheDocument()
    expect(auth.signUp.email).not.toHaveBeenCalled()
  })

  it('creates the account, asks for the code as step 2 of 2, and goes to the dashboard once verified', async () => {
    auth.signUp.email.mockResolvedValue({ error: null })
    auth.emailOtp.verifyEmail.mockResolvedValue({ error: null })
    renderSignup()
    const user = await fillAll()
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Step 2 of 2')).toBeInTheDocument()
    expect(auth.signUp.email).toHaveBeenCalledWith({ name: 'Maya Tan', email: 'maya@acme.io', password: 'correct-horse1' })

    auth.getSession.mockResolvedValue(signedIn)
    await user.type(screen.getByLabelText('Verification code'), '482913')
    await user.click(screen.getByRole('button', { name: 'Verify and continue' }))
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
    expect(auth.emailOtp.verifyEmail).toHaveBeenCalledWith({ email: 'maya@acme.io', otp: '482913' })
  })

  it('sends a verified person who is not signed in on to the sign-in page', async () => {
    auth.signUp.email.mockResolvedValue({ error: null })
    auth.emailOtp.verifyEmail.mockResolvedValue({ error: null })
    renderSignup()
    const user = await fillAll()
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await user.type(await screen.findByLabelText('Verification code'), '482913')
    await user.click(screen.getByRole('button', { name: 'Verify and continue' }))
    expect(await screen.findByText('Sign in page')).toBeInTheDocument()
  })

  it('shows a refusal from the service, such as an address already in use', async () => {
    auth.signUp.email.mockResolvedValue({ error: { message: 'User already exists' } })
    renderSignup()
    const user = await fillAll()
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('User already exists')
    expect(screen.queryByText('Step 2 of 2')).not.toBeInTheDocument()
  })

  it('links to the terms and privacy policy, and to sign-in', async () => {
    renderSignup()
    expect(await screen.findByRole('link', { name: 'terms' })).toHaveAttribute('href', '/terms')
    expect(screen.getByRole('link', { name: 'privacy policy' })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
  })

  it('starts Google sign-up too', async () => {
    auth.signIn.social.mockResolvedValue({ error: null })
    renderSignup()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Continue with Google' }))
    expect(auth.signIn.social).toHaveBeenCalledWith({ provider: 'google', callbackURL: `${window.location.origin}/dashboard` })
  })
})
