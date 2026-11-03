import { BookOpenCheck, Flame, Lightbulb, Sparkles } from 'lucide-react'
import { SentimentCard } from '@/components/dashboard/SentimentCard'
import { TopThemes } from '@/components/dashboard/TopThemes'
import { StatsCard } from '@/components/ui/StatsCard'
import { SAMPLE } from '@/landing/sample'
import { percentChange } from '@/lib/onboarding'

/** The dashboard, drawn by the same components the app uses, from the sample. The stats count up as they do in the app. */
export function HeroPreview() {
  const o = SAMPLE.overview
  return (
    <div className="space-y-4 text-left" role="group" aria-label="The Synapsed dashboard, with example data">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatsCard hero title="Critical pain points" value={o.critical} icon={Flame} hint="severity 4 or 5 out of 5" />
        <StatsCard title="Insights found" value={o.insights} icon={Lightbulb} change={percentChange(o.trend.insights.current, o.trend.insights.previous)} hint={`vs previous ${o.trend.days} days`} />
        <StatsCard title="Sources indexed" value={o.resources.approved} icon={BookOpenCheck} />
        <StatsCard title="Themes" value={o.themes} icon={Sparkles} hint={`${o.roadmap_items} roadmap items`} />
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="lg:col-span-2"><TopThemes themes={o.top_themes} linkless /></div>
        <SentimentCard sentiment={o.sentiment} />
      </div>
    </div>
  )
}
