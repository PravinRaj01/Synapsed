import { Building2, CircleArrowUp, FilePlus, FlaskConical, LifeBuoy, Lightbulb, Megaphone, Rocket, ShoppingBag, Smartphone, Store, UserMinus, Wrench, type LucideIcon } from 'lucide-react'
import { DEFAULT_SEGMENTS, type SetupValues } from './onboarding'

type Segment = SetupValues['campaign']['segments'][number]

/**
 * A campaign here is a research campaign: the customer feedback for one roadmap question. Starting one takes two choices.
 * The kind of product says who counts (the customer groups and their weights, and what to call them). The stage says what
 * you are trying to learn (the research question, and what feedback to bring in).
 */
export type StartOption = {
  id: 'b2b_saas' | 'consumer' | 'ecommerce' | 'marketplace' | 'blank' | 'ledgerly'
  /** `org` goes on to choose a stage; Blank and the sample data are complete as they are. */
  kind: 'org' | 'blank' | 'sample'
  title: string
  blurb: string
  icon: LucideIcon
  /** How this product's people are named in a research question: "What do customers say…", "…shoppers…". */
  who: string
  /** A starting name and question, for the options that have no stage (Blank and the sample). */
  name: string
  goal: string
  segments: Segment[]
}

export const START_OPTIONS: StartOption[] = [
  {
    id: 'b2b_saas', kind: 'org', title: 'B2B SaaS', icon: Building2, who: 'customers', name: '', goal: '',
    blurb: 'Software sold to companies. Bigger accounts count for more.',
    segments: [{ name: 'Enterprise', tier: 'enterprise', weight: 3 }, { name: 'Mid-Market', tier: 'mid_market', weight: 2 }, { name: 'Self-serve', tier: 'free', weight: 1 }],
  },
  {
    id: 'consumer', kind: 'org', title: 'Consumer app', icon: Smartphone, who: 'users', name: '', goal: '',
    blurb: 'An app for individuals. People who pay count for more.',
    segments: [{ name: 'Paying subscribers', tier: 'enterprise', weight: 3 }, { name: 'Trial users', tier: 'mid_market', weight: 2 }, { name: 'Free users', tier: 'free', weight: 1 }],
  },
  {
    id: 'ecommerce', kind: 'org', title: 'E-commerce / retail', icon: ShoppingBag, who: 'shoppers', name: '', goal: '',
    blurb: 'An online shop. Repeat buyers count for more.',
    segments: [{ name: 'Repeat buyers', tier: 'enterprise', weight: 3 }, { name: 'Wholesale buyers', tier: 'mid_market', weight: 2 }, { name: 'First-time buyers', tier: 'free', weight: 1 }],
  },
  {
    id: 'marketplace', kind: 'org', title: 'Marketplace / platform', icon: Store, who: 'sellers and buyers', name: '', goal: '',
    blurb: 'Two sides on one platform. Your best sellers count for more.',
    segments: [{ name: 'Top sellers', tier: 'enterprise', weight: 3 }, { name: 'Buyers', tier: 'mid_market', weight: 2 }, { name: 'New sellers', tier: 'free', weight: 1 }],
  },
  {
    id: 'blank', kind: 'blank', title: 'Blank', icon: FilePlus, who: 'customers', name: '', goal: '', segments: DEFAULT_SEGMENTS,
    blurb: 'Start from nothing and set it up your own way.',
  },
  {
    id: 'ledgerly', kind: 'sample', title: 'Sample data: Ledgerly', icon: FlaskConical, who: 'customers', segments: DEFAULT_SEGMENTS,
    name: 'Ledgerly demo', goal: 'Why do finance teams struggle at month-end, and what should we fix first?',
    blurb: 'About forty invented interviews, tickets and surveys over eight weeks, already analysed. Nothing to upload.',
  },
]

export type Stage = {
  id: 'idea' | 'prelaunch' | 'launch' | 'upgrade' | 'improve' | 'churn' | 'support'
  title: string
  blurb: string
  icon: LucideIcon
  /** A short campaign name, and the research question written for the people the product serves. */
  name: string
  goal: (who: string) => string
  /** What feedback to add next, in the Knowledge Vault. */
  bring: string[]
}

export const STAGES: Stage[] = [
  { id: 'idea', title: 'Idea or prototype', icon: Lightbulb, blurb: 'Before you build: find the problems worth solving.', name: 'Problem discovery', goal: (who) => `What problems do ${who} have that we could solve?`, bring: ['Discovery interviews', 'Survey answers'] },
  { id: 'prelaunch', title: 'Pre-launch or beta', icon: Rocket, blurb: 'Before it is public: what would stop people adopting it?', name: 'Pre-launch feedback', goal: (who) => `What would stop ${who} from adopting it?`, bring: ['Beta feedback', 'Interviews', 'Support tickets'] },
  { id: 'launch', title: 'Launch', icon: Megaphone, blurb: 'Just released: how did it land?', name: 'Launch feedback', goal: (who) => `What did ${who} say about the launch?`, bring: ['Reviews', 'Support tickets', 'Survey answers', 'Social or forum posts'] },
  { id: 'upgrade', title: 'Upgrade or new version', icon: CircleArrowUp, blurb: 'A change shipped: what do people make of it?', name: 'New version feedback', goal: (who) => `What do ${who} like or dislike about the new version?`, bring: ['Release feedback', 'Support tickets', 'Reviews'] },
  { id: 'improve', title: 'Ongoing improvement', icon: Wrench, blurb: 'A live product: what should be fixed first?', name: 'Improvement research', goal: (who) => `What should we fix first for ${who}?`, bring: ['Support tickets', 'Survey answers', 'Interviews'] },
  { id: 'churn', title: 'Churn or retention', icon: UserMinus, blurb: 'Why people leave or stop coming back.', name: 'Churn research', goal: (who) => `Why do ${who} leave or stop coming back?`, bring: ['Cancellation or exit surveys', 'Interviews', 'Support tickets'] },
  { id: 'support', title: 'Support pain points', icon: LifeBuoy, blurb: 'What people keep asking for help with.', name: 'Support pain points', goal: (who) => `What do ${who} keep contacting us about?`, bring: ['Support tickets', 'Chat logs'] },
]

/** What the campaign form starts with. */
export type Preset = { name: string; goal: string; segments: Segment[]; bring: string[]; sample: boolean }

/** A kind of product with no stage yet: its customer groups, and no name or question. */
export const needsStage = (option: StartOption) => option.kind === 'org'

/** The form's starting values for a choice. Fresh copies of the segments, so editing the form never changes a template. */
export function presetFor(option: StartOption, stage?: Stage): Preset {
  const segments = option.segments.map((s) => ({ ...s }))
  if (needsStage(option) && stage) return { name: stage.name, goal: stage.goal(option.who), segments, bring: stage.bring, sample: false }
  return { name: option.name, goal: option.goal, segments, bring: [], sample: option.kind === 'sample' }
}
