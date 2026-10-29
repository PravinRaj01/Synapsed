import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { CodeStep } from '@/components/auth/CodeStep'
import { GoogleButton } from '@/components/auth/GoogleButton'
import { PasswordField } from '@/components/auth/PasswordField'
import { TextField } from '@/components/auth/TextField'
import { Button } from '@/components/ui/Button'
import { warmUpApi } from '@/lib/api'
import { authClient } from '@/lib/auth'
import { useSession } from '@/lib/session'
import { useChallenge } from '@/lib/turnstile'
import { zodResolver } from '@/lib/zodResolver'

const credentials = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(8, 'Use at least 8 characters'),
})
type Credentials = z.infer<typeof credentials>

export default function Login() {
  const { data: user } = useSession()
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [pendingEmail, setPendingEmail] = useState<string | null>(null) // set while waiting for the emailed code
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { box, challenge } = useChallenge()
  const from = (location.state as { from?: string } | null)?.from ?? '/dashboard'

  const form = useForm<Credentials>({
    resolver: zodResolver(credentials),
    defaultValues: { email: '', password: '' },
  })
  const errors = form.formState.errors

  // The API sleeps when idle and takes several seconds to wake. Wake it now, while the user is typing their password.
  useEffect(() => {
    warmUpApi()
  }, [])

  if (user) return <Navigate to={from} replace />

  async function finish() {
    await queryClient.invalidateQueries({ queryKey: ['session'] })
    navigate(from, { replace: true })
  }

  async function submit(values: Credentials) {
    setBusy(true)
    setError(null)
    try {
      const { error } = await authClient.signIn.email({ email: values.email, password: values.password }, ...(await challenge()))
      if (error) {
        if (error.code === 'EMAIL_NOT_VERIFIED') {
          await authClient.emailOtp.sendVerificationOtp({ email: values.email, type: 'email-verification' }, ...(await challenge()))
          setPendingEmail(values.email)
          toast.info('Please verify your email first. We sent you a new code.')
          return
        }
        throw new Error(error.message)
      }
      await finish()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function verify(code: string) {
    if (!pendingEmail) return
    setBusy(true)
    setError(null)
    try {
      const { error } = await authClient.emailOtp.verifyEmail({ email: pendingEmail, otp: code })
      if (error) throw new Error(error.message)
      const { data: session } = await authClient.getSession()
      if (session?.user) return await finish()
      setPendingEmail(null) // verified, but not signed in yet: ask for the password again
      toast.success('Email verified. Please sign in.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That code did not work. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    if (!pendingEmail) return
    setError(null)
    const { error } = await authClient.emailOtp.sendVerificationOtp({ email: pendingEmail, type: 'email-verification' }, ...(await challenge()))
    if (error) setError(error.message ?? 'We could not send a new code. Please try again.')
    else toast.success('We sent a new code.')
  }

  return (
    <AuthLayout challengeBox={box}>
      {pendingEmail ? (
        <CodeStep email={pendingEmail} busy={busy} error={error} onSubmit={verify} onResend={resend} onBack={() => { setPendingEmail(null); setError(null) }} />
      ) : (
        <form onSubmit={form.handleSubmit(submit)} noValidate>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-1 text-sm text-muted">Sign in to your workspace.</p>

          <div className="mt-6 space-y-3">
            <TextField label="Email" type="email" autoComplete="email" error={errors.email?.message} {...form.register('email')} />
            <PasswordField label="Password" autoComplete="current-password" error={errors.password?.message} {...form.register('password')} />
          </div>
          <div className="mt-2 text-right">
            <Link to="/forgot-password" className="text-sm font-medium text-accent hover:underline">Forgot password?</Link>
          </div>

          {error && <p role="alert" className="mt-3 text-sm text-negative">{error}</p>}
          <Button type="submit" className="mt-4 w-full" loading={busy}>Sign in</Button>
          <GoogleButton callbackPath={from} challenge={challenge} onError={setError} />
          <p className="mt-5 text-center text-sm text-muted">New to Synapsed? <Link to="/signup" className="font-medium text-accent hover:underline">Create an account</Link></p>
        </form>
      )}
    </AuthLayout>
  )
}
