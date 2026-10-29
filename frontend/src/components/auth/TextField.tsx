import { useId, type InputHTMLAttributes } from 'react'
import { fieldClass } from './fieldClass'

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }

/** A labelled input with its error under it, for the sign-in, sign-up and reset forms. */
export function TextField({ label, error, hint, className, ...rest }: Props) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block px-2 text-sm font-medium text-ink">{label}</label>
      <input id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} className={`${fieldClass} ${className ?? ''}`} {...rest} />
      {error ? <p id={`${id}-error`} role="alert" className="mt-1 px-2 text-xs text-negative">{error}</p> : hint && <p id={`${id}-hint`} className="mt-1 px-2 text-xs text-muted">{hint}</p>}
    </div>
  )
}
