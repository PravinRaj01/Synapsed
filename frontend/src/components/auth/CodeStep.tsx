import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { useCountdown } from '@/lib/useCountdown'
import { fieldClass } from './fieldClass'

export const RESEND_SECONDS = 60

type Props = {
  email: string
  /** For example "Step 2 of 2". */
  step?: string
  title?: string
  actionLabel?: string
  error: string | null
  busy: boolean
  onSubmit: (code: string) => void
  onResend: () => void | Promise<void>
  onBack: () => void
  /** Anything to ask for besides the code (a new password), shown between the code and the button. */
  children?: ReactNode
  canSubmit?: boolean
}

/** The "enter the code we emailed you" step shared by sign-up, unverified sign-in and password reset. */
export function CodeStep({ email, step, title = 'Check your email', actionLabel = 'Verify and continue', error, busy, onSubmit, onResend, onBack, children, canSubmit = true }: Props) {
  const [code, setCode] = useState('')
  const { left, restart } = useCountdown(RESEND_SECONDS)
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(code.trim()) }} noValidate>
      {step && <p className="text-xs font-medium tracking-wide text-accent uppercase">{step}</p>}
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-1 text-sm text-muted">Enter the code we sent to <strong className="font-medium text-ink">{email}</strong>. It can take a minute to arrive, so check your spam folder too.</p>
      <input aria-label="Verification code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" className={`${fieldClass} mt-6 text-center tracking-[0.4em]`} />
      {children && <div className="mt-4 space-y-3">{children}</div>}
      {error && <p role="alert" className="mt-3 text-sm text-negative">{error}</p>}
      <Button type="submit" className="mt-4 w-full" loading={busy} disabled={code.trim().length < 4 || !canSubmit}>{actionLabel}</Button>
      <div className="mt-3 flex items-center justify-between text-sm">
        <button type="button" onClick={onBack} className="text-muted hover:text-ink hover:underline">Back</button>
        <button
          type="button"
          disabled={left > 0}
          onClick={async () => { restart(); await onResend() }}
          className="font-medium text-accent hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
        >
          {left > 0 ? `Resend code in ${left}s` : 'Resend code'}
        </button>
      </div>
    </form>
  )
}
