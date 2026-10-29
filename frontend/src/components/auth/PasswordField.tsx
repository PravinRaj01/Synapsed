import { Eye, EyeOff } from 'lucide-react'
import { useId, useState, type InputHTMLAttributes } from 'react'
import { fieldClass } from './fieldClass'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; error?: string }

/** A password input with a button that shows or hides what was typed. */
export function PasswordField({ label, error, className, ...rest }: Props) {
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block px-2 text-sm font-medium text-ink">{label}</label>
      <div className="relative">
        <input id={id} type={shown ? 'text' : 'password'} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} className={`${fieldClass} pr-12 ${className ?? ''}`} {...rest} />
        <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown((s) => !s)} className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-full text-muted outline-none hover:bg-card hover:text-ink focus-visible:ring-2 focus-visible:ring-accent">
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
      {error && <p id={`${id}-error`} role="alert" className="mt-1 px-2 text-xs text-negative">{error}</p>}
    </div>
  )
}
