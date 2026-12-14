import { useMutation } from '@tanstack/react-query'
import { create } from 'zustand'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'
import { historyFor, type Turn } from './chatHistory'
import type { Highlight } from './vaultLogic'

export type Citation = components['schemas']['CitationOut']
/** The customer group an answer was asked of, when the question went to a persona. */
export type AskedGroup = components['schemas']['AskedGroupOut']
export type Passage = components['schemas']['RetrievedOut']
/** One tool call the model made before answering. */
export type ToolUse = components['schemas']['ToolUseOut']

export type ChatMessage =
  | { id: string; role: 'user'; content: string }
  | { id: string; role: 'assistant'; content: string; citations: Citation[]; refused: boolean; model: string | null; tokens: number; passages: number; retrieved: Passage[]; latencyMs: number; fallbacks: string[]; retried: boolean; keywordOnly: boolean; asked: AskedGroup | null; lookups: ToolUse[]; dataFrom: string[] }
  | { id: string; role: 'error'; content: string }

// ---------------------------------------------------------------- how an answer was made

/**
 * How a passage was found, in words. A similarity score is not shown: on real campaigns right and wrong passages score
 * almost alike, so a strength word would suggest more than the search knows. A passage found both ways is the strongest sign.
 */
export function foundBy(vectorRank: number | null | undefined, keywordRank: number | null | undefined): string {
  if (vectorRank != null && keywordRank != null) return 'Meaning and keyword match'
  return keywordRank != null ? 'Keyword match' : 'Meaning match'
}

/** A model time as people read it: "0.8 s", "12 s". */
export const seconds = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`)

/** What the conversation has used so far: answers made by a model, tokens, and the average time per answer. */
export function sessionTotals(messages: ChatMessage[]): { answers: number; tokens: number; averageMs: number } {
  const made = messages.filter((m): m is Extract<ChatMessage, { role: 'assistant' }> => m.role === 'assistant' && m.latencyMs > 0)
  const total = made.reduce((sum, m) => sum + m.latencyMs, 0)
  return { answers: made.length, tokens: made.reduce((sum, m) => sum + m.tokens, 0), averageMs: made.length ? Math.round(total / made.length) : 0 }
}

/** Each tool in words, for one call and for several. */
const TOOL_WORDS: Record<string, [string, string]> = {
  search_sources: ['search', 'searches'],
  theme_stats: ['theme stats', 'theme stats lookups'],
  list_pain_points: ['pain point list', 'pain point lists'],
  segment_breakdown: ['segment breakdown', 'segment breakdowns'],
  get_roadmap: ['roadmap', 'roadmap lookups'],
  open_source: ['full source', 'full sources'],
  recent_changes: ['recent changes', 'recent changes lookups'],
  forecast_trend: ['forecast', 'forecasts'],
  what_if_weights: ['what-if', 'what-ifs'],
  opportunity_matrix: ['opportunity matrix', 'opportunity matrix lookups'],
  campaign_health: ['health score', 'health score lookups'],
}

/** A tool's name in words: "segment breakdown", or "2 searches" for several. */
export function toolWords(tool: string, count = 1): string {
  const plain = tool.replaceAll('_', ' ')
  const [one, many] = TOOL_WORDS[tool] ?? [plain, `${plain} lookups`]
  return count === 1 ? one : `${count} ${many}`
}

/**
 * What the model looked up, in the order it first did: "2 searches, theme stats, segment breakdown". A refused call
 * found nothing and a reused one cost nothing, so neither is counted.
 */
export function lookedUp(uses: ToolUse[]): string {
  const counts = new Map<string, number>()
  for (const u of uses) if (u.ok && !u.cached) counts.set(u.tool, (counts.get(u.tool) ?? 0) + 1)
  return [...counts].map(([tool, n]) => toolWords(tool, n)).join(', ')
}

/** A tool call's arguments as people read them: "theme: Bank matching · lane: now". Empty ones are left out. */
export function argumentWords(args: Record<string, unknown>): string {
  return Object.entries(args)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k.replaceAll('_', ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ')
}

// ---------------------------------------------------------------- reading an answer

export type AnswerPart = { type: 'text'; text: string } | { type: 'ref'; n: number }

/** Split an answer into plain text and [n] footnote markers, so the markers can be made clickable. */
export function splitFootnotes(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = []
  let last = 0
  for (const m of answer.matchAll(/\[(\d{1,3})\]/g)) {
    if (m.index > last) parts.push({ type: 'text', text: answer.slice(last, m.index) })
    parts.push({ type: 'ref', n: Number(m[1]) })
    last = m.index + m[0].length
  }
  if (last < answer.length) parts.push({ type: 'text', text: answer.slice(last) })
  return parts
}

export type Focus = { start: number; end: number }

/**
 * The highlights to draw when one quote is in focus: the theme highlights that overlap the quote make way for it, and
 * the quote itself is added so it can be flashed. The rest stay as they were.
 */
export function withFocus(highlights: Highlight[], focus: Focus | null): Highlight[] {
  if (!focus) return highlights
  const apart = highlights.filter((h) => h.end_offset <= focus.start || h.start_offset >= focus.end)
  return [...apart, { start_offset: focus.start, end_offset: focus.end, focus: true }]
}

/** The conversation's turns the API should see, as the page keeps them. */
export const turnsFor = (messages: ChatMessage[]): Turn[] => historyFor(messages)

// ---------------------------------------------------------------- one conversation per campaign and customer group

/**
 * Which conversation: everyone in a campaign, or one persona's customer group in it. Each keeps its own, so switching
 * groups never mixes the two contexts in one conversation, and switching back finds the earlier one where it was.
 */
export const conversationKey = (campaignId: string, personaId: string | null) => `${campaignId}:${personaId ?? 'everyone'}`

type Store = {
  byConversation: Record<string, ChatMessage[]>
  /** The persona each campaign's chat was last talking to (null: everyone), so it is still chosen after leaving the page. */
  groupByCampaign: Record<string, string | null>
  add: (key: string, message: ChatMessage) => void
  clear: (key: string) => void
  setGroup: (campaignId: string, personaId: string | null) => void
}

const EMPTY: ChatMessage[] = []

/** Kept in memory, so conversations survive moving between pages and switching groups, but not a reload. Only Clear empties one. */
export const useChatStore = create<Store>((set) => ({
  byConversation: {},
  groupByCampaign: {},
  add: (key, message) => set((s) => ({ byConversation: { ...s.byConversation, [key]: [...(s.byConversation[key] ?? EMPTY), message] } })),
  clear: (key) => set((s) => ({ byConversation: { ...s.byConversation, [key]: EMPTY } })),
  setGroup: (campaignId, personaId) => set((s) => ({ groupByCampaign: { ...s.groupByCampaign, [campaignId]: personaId } })),
}))

let counter = 0
const nextId = () => `m${++counter}`

/** Ask questions about a campaign's approved sources; `sourceIds` null means all of them, `personaId` null means all customers. */
export function useDeepChat(campaignId: string | null | undefined, sourceIds: string[] | null, personaId: string | null = null) {
  const key = campaignId ? conversationKey(campaignId, personaId) : null
  const messages = useChatStore((s) => (key ? s.byConversation[key] : undefined)) ?? EMPTY
  const add = useChatStore((s) => s.add)
  const clear = useChatStore((s) => s.clear)
  const mutation = useMutation({
    mutationFn: (q: { text: string; history: Turn[] }) =>
      unwrap(api.POST('/api/v1/chat', { body: { campaign_id: campaignId!, question: q.text, history: q.history, source_ids: sourceIds, persona_id: personaId } })),
  })

  async function ask(text: string) {
    const question = text.trim()
    if (question.length < 3 || !key || mutation.isPending) return false
    const history = turnsFor(messages)
    const into = key // the answer joins the conversation it was asked in, even if the group is switched while it is on its way
    add(into, { id: nextId(), role: 'user', content: question })
    try {
      const r = await mutation.mutateAsync({ text: question, history })
      add(into, {
        id: nextId(), role: 'assistant', refused: r.refused, citations: r.citations, model: r.model, tokens: r.tokens, passages: r.retrieved.length,
        retrieved: r.retrieved, latencyMs: r.latency_ms ?? 0, fallbacks: r.fallbacks ?? [], retried: r.retried ?? false, keywordOnly: r.keyword_only ?? false, asked: r.asked ?? null,
        lookups: r.tools_used ?? [], dataFrom: r.data_used ?? [],
        content: r.refused ? (r.message ?? 'I could not find this in your approved sources.') : (r.answer ?? ''),
      })
    } catch (e) {
      add(into, { id: nextId(), role: 'error', content: e instanceof Error ? e.message : 'Something went wrong. Please try again.' })
    }
    return true
  }

  return { messages, pending: mutation.isPending, ask, clear: () => key && clear(key) }
}
