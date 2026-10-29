import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  emailOtp: { sendVerificationOtp: vi.fn(), resetPassword: vi.fn() },
}))
vi.mock('@/lib/auth', () => ({ authClient: auth, getAccessToken: vi.fn(), clearAccessToken: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import ForgotPassword from './ForgotPassword'

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/forgot-password']}>
        <Routes>
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/login" element={<p>Sign in page</p>} />
          <Route path="/dashboard" element={<p>Dashboard page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  auth.getSession.mockReset().mockResolvedValue({ data: null })
  auth.emailOtp.sendVerificationOtp.mockReset()
  auth.emailOtp.resetPassword.mockReset()
})

describe('forgot password', () => {
  it('asks for a valid email before sending anything', async () => {
    renderPage()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Email'), 'not-an-email')
    await user.click(screen.getByRole('button', { name: 'Send code' }))
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument()
    expect(auth.emailOtp.sendVerificationOtp).not.toHaveBeenCalled()
  })

  it('sends a code, takes it with a new password, and goes back to sign-in', async () => {
    auth.emailOtp.sendVerificationOtp.mockResolvedValue({ error: null })
    auth.emailOtp.resetPassword.mockResolvedValue({ error: null })
    renderPage()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Email'), 'maya@acme.io')
    await user.click(screen.getByRole('button', { name: 'Send code' }))
    expect(await screen.findByText('Set a new password')).toBeInTheDocument()
    expect(auth.emailOtp.sendVerificationOtp).toHaveBeenCalledWith({ email: 'maya@acme.io', type: 'forget-password' })

    await user.type(screen.getByLabelText('Verification code'), '482913')
    await user.type(screen.getByLabelText('New password'), 'brand-new-pass1')
    await user.type(screen.getByLabelText('Confirm new password'), 'brand-new-pass1')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('Sign in page')).toBeInTheDocument()
    expect(auth.emailOtp.resetPassword).toHaveBeenCalledWith({ email: 'maya@acme.io', otp: '482913', password: 'brand-new-pass1' })
  })

  it('does not change anything when the new passwords differ or break the rules', async () => {
    auth.emailOtp.sendVerificationOtp.mockResolvedValue({ error: null })
    renderPage()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Email'), 'maya@acme.io')
    await user.click(screen.getByRole('button', { name: 'Send code' }))
    await user.type(await screen.findByLabelText('Verification code'), '482913')
    await user.type(screen.getByLabelText('New password'), 'short')
    await user.type(screen.getByLabelText('Confirm new password'), 'different')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('Use at least 8 characters')).toBeInTheDocument()
    expect(screen.getByText('The passwords do not match')).toBeInTheDocument()
    expect(auth.emailOtp.resetPassword).not.toHaveBeenCalled()
  })

  it('shows a wrong or expired code as an error and stays on the page', async () => {
    auth.emailOtp.sendVerificationOtp.mockResolvedValue({ error: null })
    auth.emailOtp.resetPassword.mockResolvedValue({ error: { message: 'Invalid OTP' } })
    renderPage()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Email'), 'maya@acme.io')
    await user.click(screen.getByRole('button', { name: 'Send code' }))
    await user.type(await screen.findByLabelText('Verification code'), '000000')
    await user.type(screen.getByLabelText('New password'), 'brand-new-pass1')
    await user.type(screen.getByLabelText('Confirm new password'), 'brand-new-pass1')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid OTP')
    expect(screen.queryByText('Sign in page')).not.toBeInTheDocument()
  })

  it('moves a signed-in visitor on to the dashboard', async () => {
    auth.getSession.mockResolvedValue({ data: { user: { id: 'u1', name: 'M', email: 'm@a.io' } } })
    renderPage()
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument()
  })
})
