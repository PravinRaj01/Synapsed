import { Building2, FilePlus, FlaskConical, ShoppingBag, Smartphone, Store, type LucideIcon } from 'lucide-react'
import { DEFAULT_SEGMENTS, type SetupValues } from './onboarding'

type Segment = SetupValues['campaign']['segments'][number]

export type CampaignTemplate = {
  id: 'blank' | 'b2b_saas' | 'consumer' | 'ecommerce' | 'marketplace' | 'ledgerly'
  title: string
  blurb: string
  icon: LucideIcon
  /** A suggested campaign name and research goal. Both are editable before the campaign is made. */
  name: string
  goal: string
  /** The customer groups, with how much each counts when problems are ranked. */
  segments: Segment[]
  /** Comes with invented, already-analysed sources to explore instead of an empty campaign. */
  sample: boolean
}

/**
 * The starting points for a new campaign. A template only fills in the form: a name, a goal and customer groups with
 * sensible weights for that kind of product. The data starts empty, except for the one sample template.
 */
export const CAMPAIGN_TEMPLATES: CampaignTemplate[] = [
  {
    id: 'blank', title: 'Blank', icon: FilePlus, sample: false, name: '', goal: '', segments: DEFAULT_SEGMENTS,
    blurb: 'Start from nothing and set it up your own way.',
  },
  {
    id: 'b2b_saas', title: 'B2B SaaS', icon: Building2, sample: false, name: 'Churn and adoption research', goal: 'Why do teams churn, or stall after the trial?',
    blurb: 'Software sold to companies. Bigger accounts count for more.',
    segments: [{ name: 'Enterprise', tier: 'enterprise', weight: 3 }, { name: 'Mid-Market', tier: 'mid_market', weight: 2 }, { name: 'Self-serve', tier: 'free', weight: 1 }],
  },
  {
    id: 'consumer', title: 'Consumer app', icon: Smartphone, sample: false, name: 'Upgrade research', goal: 'What stops free users from upgrading?',
    blurb: 'An app for individuals. People who pay count for more.',
    segments: [{ name: 'Paying subscribers', tier: 'enterprise', weight: 3 }, { name: 'Trial users', tier: 'mid_market', weight: 2 }, { name: 'Free users', tier: 'free', weight: 1 }],
  },
  {
    id: 'ecommerce', title: 'E-commerce / retail', icon: ShoppingBag, sample: false, name: 'Shopper experience research', goal: 'Why do shoppers abandon their basket, or not come back?',
    blurb: 'An online shop. Repeat buyers count for more.',
    segments: [{ name: 'Repeat buyers', tier: 'enterprise', weight: 3 }, { name: 'Wholesale buyers', tier: 'mid_market', weight: 2 }, { name: 'First-time buyers', tier: 'free', weight: 1 }],
  },
  {
    id: 'marketplace', title: 'Marketplace / platform', icon: Store, sample: false, name: 'Seller and buyer research', goal: 'What frustrates sellers and buyers most?',
    blurb: 'Two sides on one platform. Your best sellers count for more.',
    segments: [{ name: 'Top sellers', tier: 'enterprise', weight: 3 }, { name: 'Buyers', tier: 'mid_market', weight: 2 }, { name: 'New sellers', tier: 'free', weight: 1 }],
  },
  {
    id: 'ledgerly', title: 'Sample data: Ledgerly', icon: FlaskConical, sample: true, name: 'Ledgerly demo', goal: 'Why do finance teams struggle at month-end, and what should we fix first?',
    blurb: 'About forty invented interviews, tickets and surveys over eight weeks, already analysed. Nothing to upload.',
    segments: DEFAULT_SEGMENTS,
  },
]

/** A template's segments as fresh objects, so editing the form never changes the template itself. */
export const templateSegments = (template: CampaignTemplate): Segment[] => template.segments.map((s) => ({ ...s }))
