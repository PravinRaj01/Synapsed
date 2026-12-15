import { Link } from 'react-router'
import { ImpactHelp } from '@/components/ui/ScoringHelp'
import { Card } from '@/components/ui/Card'

export type SettingsView = 'workspace' | 'members' | 'campaign' | 'integrations' | 'ai-models' | 'notifications'

const HELP: Record<SettingsView, { title: string; points: string[] }> = {
  workspace: {
    title: 'About your workspace',
    points: [
      'Your company details are shared by every campaign in it.',
      'The analysis and the PRDs use them to describe problems in your product’s own terms.',
      'Owners and PMs can change them. Everyone else can read them.',
    ],
  },
  members: {
    title: 'About roles',
    points: [
      'Owner: everything, including people and deleting the workspace. PM: everything the team shares, and inviting people.',
      'Researcher: adds sources, runs the analysis, writes personas and PRDs. Viewer: reads, asks questions and exports.',
      'An invite is a link that works once and expires in 7 days. It works only for the email address it was sent to.',
      'Only an owner can change or remove an owner, and a workspace always keeps at least one.',
    ],
  },
  campaign: {
    title: 'What a weight does',
    points: [
      'A weight says how much one customer of a group counts when problems are ranked: 3× means one customer counts as three typical ones.',
      'Each pain point scores its severity (1 to 5) times its group’s weight. A theme adds those up.',
      'Changing a weight updates every score at once, and the ranking follows.',
    ],
  },
  notifications: {
    title: 'About notifications',
    points: [
      'The bell in the top bar shows what changed after each analysis. It is always on.',
      'The weekly email is optional and personal: your choice does not change anyone else’s.',
      'Every email has a link that turns it off without signing in.',
    ],
  },
  integrations: {
    title: 'About integrations',
    points: [
      'Connect once, then send a roadmap card’s PRD to Jira as an issue, or to Notion as a page.',
      'The executive report can be sent to Notion too.',
      'You sign in on Atlassian’s or Notion’s own page. Synapsed never sees your password.',
      'Only an owner or PM can connect or disconnect.',
    ],
  },
  'ai-models': {
    title: 'About AI models',
    points: [
      'By default the shared models answer. An owner can point the workspace at any OpenAI-compatible endpoint instead.',
      'Your research is still stored in Synapsed and scrubbed before it is sent to any model.',
      'If your endpoint does not answer, Synapsed says so. It never falls back to the shared models.',
      'Switching re-reads your sources with the new embedding model, which must give 768 numbers.',
    ],
  },
}

/** The docs page that explains each settings view in full. */
const DOC: Record<SettingsView, string> = {
  workspace: 'first-campaign',
  members: 'roles-and-members',
  campaign: 'how-scores-work',
  integrations: 'jira-and-notion',
  'ai-models': 'own-ai-models',
  notifications: 'notifications-and-email',
}

/** A short explanation of the section being edited, in a column beside the form on wide screens (below it on a phone). */
export function SettingsHelp({ view }: { view: SettingsView }) {
  const { title, points } = HELP[view]
  return (
    <Card role="complementary" className="space-y-3 p-5 lg:sticky lg:top-6" aria-label={title}>
      <h2 className="text-sm font-semibold text-ink">{title}</h2>
      <ul className="list-disc space-y-2 pl-4 text-sm text-muted">
        {points.map((p) => <li key={p}>{p}</li>)}
      </ul>
      {view === 'campaign' && <ImpactHelp />}
      <Link to={`/docs/${DOC[view]}`} className="inline-block text-sm font-medium text-accent hover:underline">Read more in the docs</Link>
    </Card>
  )
}
