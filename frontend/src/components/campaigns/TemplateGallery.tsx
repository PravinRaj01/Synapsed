import { cn } from '@/lib/cn'
import { CAMPAIGN_TEMPLATES, type CampaignTemplate } from '@/lib/templates'

/**
 * The templates to start a campaign from, as cards. `includeSample` adds the sample-data one (Ledgerly), which has
 * its own place on onboarding's data step.
 */
export function TemplateGallery({ onPick, includeSample = true, picked }: { onPick: (template: CampaignTemplate) => void; includeSample?: boolean; picked?: CampaignTemplate['id'] }) {
  const templates = CAMPAIGN_TEMPLATES.filter((t) => includeSample || !t.sample)
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Campaign templates">
      {templates.map((t) => {
        const Icon = t.icon
        return (
          <li key={t.id}>
            <button
              type="button"
              onClick={() => onPick(t)}
              aria-pressed={picked === t.id}
              className={cn(
                'flex h-full w-full flex-col rounded-card border p-4 text-left transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-accent',
                t.sample ? 'border-transparent bg-accent-gradient text-white shadow-card' : 'border-line bg-inner text-ink',
                picked === t.id && !t.sample && 'border-accent',
              )}
            >
              <span className={cn('grid size-9 place-items-center rounded-full', t.sample ? 'bg-white/20' : 'bg-accent-tint text-accent')}>
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="mt-3 block text-sm font-semibold">{t.title}</span>
              <span className={cn('mt-1 block text-xs', t.sample ? 'text-white/80' : 'text-muted')}>{t.blurb}</span>
              {t.id !== 'blank' && !t.sample && (
                <span className="mt-3 flex flex-wrap gap-1.5" aria-label="Customer segments">
                  {t.segments.map((s) => (
                    <span key={s.name} className="rounded-full bg-card px-2 py-0.5 text-[11px] text-muted">{s.name} {s.weight}×</span>
                  ))}
                </span>
              )}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
