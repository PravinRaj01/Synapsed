import type { Overview } from '@/lib/onboarding'

/** One step of the Getting started checklist. `done` comes from the campaign's real data, so it ticks by itself. */
export type GuideStep = { id: 'add' | 'approve' | 'analyse' | 'roadmap'; title: string; detail: string; to: string; done: boolean }

export function gettingStarted(o: Overview): GuideStep[] {
  return [
    { id: 'add', title: 'Add your first sources', detail: 'Interviews, tickets and surveys. Try the sample files if you have none handy.', to: '/vault', done: o.resources.total > 0 },
    { id: 'approve', title: 'Approve what you added', detail: 'Check the names and contact details were scrubbed, then approve. Nothing is analysed before that.', to: '/vault', done: o.resources.approved > 0 && o.resources.staged === 0 },
    { id: 'analyse', title: 'Run the analysis', detail: 'The sources become insights, themes and ranked pain points, each with a quote behind it.', to: '/vault', done: o.insights > 0 },
    { id: 'roadmap', title: 'See what to build first', detail: 'Themes ranked by impact, confidence and ease, with a PRD you can draft for any of them.', to: '/roadmap', done: o.roadmap_items > 0 },
  ]
}

/** What the tour points at: an element with data-tour="<target>" (the first of a list that is on screen), or the middle of the screen when there is none. */
export type TourStep = { target: string | string[] | null; title: string; body: string }

export const TOUR_STEPS: TourStep[] = [
  { target: null, title: 'Welcome to Synapsed', body: 'A one-minute look at where things are. Interviews, tickets and surveys go in; evidence-backed themes, PRDs and a roadmap come out.' },
  { target: ['nav-vault', 'nav-menu'], title: 'Vault', body: 'Upload or paste your sources here, approve them, and run the analysis. Names, emails and phone numbers are scrubbed before anything is stored.' },
  { target: ['nav-chat', 'nav-menu'], title: 'Chat', body: 'Ask questions about your customers. Every answer quotes the source it came from, so you can check it.' },
  { target: ['nav-roadmap', 'nav-menu'], title: 'Roadmap', body: 'Themes ranked by impact, confidence and ease. Open one to see the evidence, draft a PRD or move it on the board.' },
  { target: ['nav-laboratory', 'nav-menu'], title: 'Laboratory', body: 'Build your own workflow on a whole-page canvas, see how the analysis works step by step, and ask what would change if you shift a priority.' },
  { target: 'campaign', title: 'Campaign', body: 'Every page shows the campaign chosen here. Switch it, or start a new one, whenever you like.' },
  { target: 'account', title: 'Your account', body: 'Settings, your workspace and Jira are here, and so is this tour whenever you want to see it again.' },
]

export type Sample = { file: string; title: string; detail: string }

/** The sample pack in public/samples: an invented task app ("Orbit"), so there is something realistic to try without using anyone's data. */
export const SAMPLES: Sample[] = [
  { file: 'orbit-interview-team-lead.txt', title: 'Customer interview', detail: 'A transcript with a name, an email and a phone number, to see them scrubbed.' },
  { file: 'orbit-agency-owner-notes.md', title: 'Interview notes', detail: 'Notes in Markdown, with a quote or two to keep.' },
  { file: 'orbit-temu-bual-bahasa-melayu.txt', title: 'Malay interview', detail: 'The same kind of interview in Bahasa Melayu, with its own names scrubbed.' },
  { file: 'orbit-support-tickets.csv', title: 'Support tickets', detail: 'Choose "segment" as the customer group column to tag each row.' },
  { file: 'orbit-survey-answers.csv', title: 'Survey answers', detail: 'Free-text answers with a score; pick the answer column as the text.' },
]

export const samplePath = (file: string) => `/samples/${file}`
