import { Check, Circle } from 'lucide-react'
import { passwordRules, passwordStrength } from '@/lib/passwords'

const BAR = ['bg-line', 'bg-negative', 'bg-muted', 'bg-accent', 'bg-positive']

/** A progress bar for how strong the password looks, and a checklist of the rules it still has to meet. */
export function StrengthMeter({ password }: { password: string }) {
  const { level, label } = passwordStrength(password)
  return (
    <div className="space-y-2 px-2">
      <div className="flex items-center gap-3">
        <div role="progressbar" aria-label="Password strength" aria-valuemin={0} aria-valuemax={4} aria-valuenow={level} aria-valuetext={label || 'Nothing typed yet'} className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
          <div className={`h-full rounded-full transition-all ${BAR[level]}`} style={{ width: `${level * 25}%` }} />
        </div>
        <span className="w-16 text-right text-xs text-muted" aria-hidden>{label}</span>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Password rules">
        {passwordRules(password).map((r) => (
          <li key={r.id} className={`flex items-center gap-1.5 ${r.met ? 'text-positive' : 'text-muted'}`}>
            {r.met ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3" aria-hidden />}
            {r.label}<span className="sr-only">{r.met ? ', done' : ', not yet'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
