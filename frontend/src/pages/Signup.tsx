import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { CodeStep } from '@/components/auth/CodeStep'
import { GoogleButton } from '@/components/auth/GoogleButton'
import { PasswordField } from '@/components/auth/PasswordField'
import { StrengthMeter } from '@/components/auth/StrengthMeter'
import { TextField } from '@/components/auth/TextField'
import { Button } from '@/components/ui/Button'
import { warmUpApi } from '@/lib/api'
import { authClient } from '@/lib/auth'
import { useSession } from '@/lib/session'
import { signupSchema, type SignupValues } from '@/lib/signup'
import { useChallenge } from '@/lib/turnstile'
import { zodResolver } from '@/lib/zodResolver'

const legend = 'text-xs font-semibold tracking-wide text-muted uppercase'

export default function Signup() {
  const { data: user } = useSession()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [pendingEmail, setPendingEmail] = useState<string | null>(null) // set while waiting for the emailed code
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { box, challenge } = useChallenge()

  const form = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: { name: '', email: '', password: '', confirm: '', terms: false },
  })
  const errors = form.formState.errors
  const password = form.watch('password')

  // The API sleeps when idle and takes several seconds to wake. Wake it now, while the user is filling in the form.
  useEffect(() => {
    warmUpApi()
  }, [])

  if (user) return <Navigate to="/dashboard" replace />

  async function submit(values: SignupValues) {
    setBusy(true)
    setError(null)
    try {
      const { error } = await authClient.signUp.email({ name: values.name, email: values.email, password: values.password }, ...(await challenge()))
      if (error) throw new Error(error.message)
      setPendingEmail(values.email) // the service emails a code before the first sign-in
      toast.success('We emailed you a verification code.')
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
      if (!session?.user) {
        toast.success('Email verified. Please sign in.')
        return navigate('/login', { replace: true })
      }
      await queryClient.invalidateQueries({ queryKey: ['session'] })
      navigate('/dashboard', { replace: true })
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
        <CodeStep email={pendingEmail} step="Step 2 of 2" busy={busy} error={error} onSubmit={verify} onResend={resend} onBack={() => { setPendingEmail(null); setError(null) }} />
      ) : (
        <form onSubmit={form.handleSubmit(submit)} noValidate>
          <p className="text-xs font-medium tracking-wide text-accent uppercase">Step 1 of 2</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Create your account</h1>
          <p className="mt-1 text-sm text-muted">Start turning feedback into decisions. Next, we email you a code to confirm your address.</p>

          <fieldset className="mt-6 space-y-3">
            <legend className={`${legend} mb-3`}>Your details</legend>
            <TextField label="Full name" autoComplete="name" error={errors.name?.message} {...form.register('name')} />
            <TextField label="Work email" type="email" autoComplete="email" error={errors.email?.message} {...form.register('email')} />
          </fieldset>

          <fieldset className="mt-6 space-y-3">
            <legend className={`${legend} mb-3`}>Password</legend>
            <PasswordField label="Password" autoComplete="new-password" error={errors.password?.message} {...form.register('password')} />
            <StrengthMeter password={password} />
            <PasswordField label="Confirm password" autoComplete="new-password" error={errors.confirm?.message} {...form.register('confirm')} />
          </fieldset>

          <fieldset className="mt-6">
            <legend className={`${legend} mb-3`}>Agreement</legend>
            <label className="flex items-start gap-3 text-sm text-muted">
              <input type="checkbox" aria-invalid={!!errors.terms} className="mt-0.5 size-4 accent-[var(--accent)]" {...form.register('terms')} />
              <span>I agree to the <Link to="/terms" target="_blank" className="font-medium text-accent hover:underline">terms</Link> and the <Link to="/privacy" target="_blank" className="font-medium text-accent hover:underline">privacy policy</Link>.</span>
            </label>
            {errors.terms && <p role="alert" className="mt-1 px-7 text-xs text-negative">{errors.terms.message}</p>}
          </fieldset>

          {error && <p role="alert" className="mt-4 text-sm text-negative">{error}</p>}
          <Button type="submit" className="mt-5 w-full" loading={busy}>Create account</Button>
          <GoogleButton callbackPath="/dashboard" challenge={challenge} onError={setError} />
          <p className="mt-4 text-center text-sm text-muted">Already have an account? <Link to="/login" className="font-medium text-accent hover:underline">Sign in</Link></p>
        </form>
      )}
    </AuthLayout>
  )
}
