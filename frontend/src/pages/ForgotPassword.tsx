import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { CodeStep } from '@/components/auth/CodeStep'
import { PasswordField } from '@/components/auth/PasswordField'
import { StrengthMeter } from '@/components/auth/StrengthMeter'
import { TextField } from '@/components/auth/TextField'
import { Button } from '@/components/ui/Button'
import { authClient } from '@/lib/auth'
import { newPassword } from '@/lib/passwords'
import { useSession } from '@/lib/session'
import { useChallenge } from '@/lib/turnstile'
import { zodResolver } from '@/lib/zodResolver'

const emailSchema = z.object({ email: z.email('Enter a valid email address') })
const resetSchema = z.object({ password: newPassword, confirm: z.string() }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords do not match' })

/** Forgot password: ask for the email, then take the emailed code together with the new password. */
export default function ForgotPassword() {
  const { data: user } = useSession()
  const navigate = useNavigate()
  const [email, setEmail] = useState<string | null>(null) // set once a code has been requested
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { box, challenge } = useChallenge()

  const emailForm = useForm<z.infer<typeof emailSchema>>({ resolver: zodResolver(emailSchema), defaultValues: { email: '' } })
  const resetForm = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema), defaultValues: { password: '', confirm: '' } })

  if (user) return <Navigate to="/dashboard" replace />

  async function sendCode(address: string) {
    const { error } = await authClient.emailOtp.sendVerificationOtp({ email: address, type: 'forget-password' }, ...(await challenge()))
    if (error) throw new Error(error.message ?? 'We could not send a code. Please try again.')
  }

  async function request(values: z.infer<typeof emailSchema>) {
    setBusy(true)
    setError(null)
    try {
      await sendCode(values.email)
      setEmail(values.email) // the same message whether or not an account exists, so it cannot be used to find out who has one
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function reset(code: string) {
    if (!email) return
    await resetForm.handleSubmit(async (values) => {
      setBusy(true)
      setError(null)
      try {
        const { error } = await authClient.emailOtp.resetPassword({ email, otp: code, password: values.password })
        if (error) throw new Error(error.message)
        toast.success('Your password was changed. Please sign in.')
        navigate('/login', { replace: true })
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That code did not work. Please try again.')
      } finally {
        setBusy(false)
      }
    })()
  }

  const errors = resetForm.formState.errors
  return (
    <AuthLayout challengeBox={box}>
      {email ? (
        <CodeStep
          email={email}
          title="Set a new password"
          actionLabel="Change password"
          busy={busy}
          error={error}
          onSubmit={reset}
          onResend={async () => {
            try {
              await sendCode(email)
              toast.success('We sent a new code.')
            } catch (e) {
              setError(e instanceof Error ? e.message : 'We could not send a new code.')
            }
          }}
          onBack={() => { setEmail(null); setError(null) }}
        >
          <PasswordField label="New password" autoComplete="new-password" error={errors.password?.message} {...resetForm.register('password')} />
          <StrengthMeter password={resetForm.watch('password')} />
          <PasswordField label="Confirm new password" autoComplete="new-password" error={errors.confirm?.message} {...resetForm.register('confirm')} />
        </CodeStep>
      ) : (
        <form onSubmit={emailForm.handleSubmit(request)} noValidate>
          <h1 className="text-2xl font-semibold tracking-tight">Forgot your password?</h1>
          <p className="mt-1 text-sm text-muted">Enter the email you signed up with. If there is an account for it, we will send a code to set a new password.</p>
          <div className="mt-6">
            <TextField label="Email" type="email" autoComplete="email" error={emailForm.formState.errors.email?.message} {...emailForm.register('email')} />
          </div>
          {error && <p role="alert" className="mt-3 text-sm text-negative">{error}</p>}
          <Button type="submit" className="mt-4 w-full" loading={busy}>Send code</Button>
          <p className="mt-5 text-center text-sm text-muted"><Link to="/login" className="font-medium text-accent hover:underline">Back to sign in</Link></p>
        </form>
      )}
    </AuthLayout>
  )
}
