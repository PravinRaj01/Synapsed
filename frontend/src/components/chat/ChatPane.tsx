import { Eraser, Send, SearchX, ShieldAlert, Users } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { DataNote, LookedUp } from '@/components/chat/Lookups'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'
import { argumentWords, foundBy, seconds, sessionTotals, splitFootnotes, toolWords, type ChatMessage, type Citation, type Focus } from '@/lib/chat'

export type OpenSource = (resourceId: string, focus: Focus | null) => void

const SUGGESTIONS = ['What are customers struggling with most?', 'Which problems affect enterprise customers?', 'What do people like about the product?', 'What did customers ask us to build?']

/** One footnote marker: a button that opens the quote it points at, or plain text when the answer cites a source that was not returned. */
function Footnote({ n, citations, onOpen }: { n: number; citations: Citation[]; onOpen: OpenSource }) {
  const c = citations.find((x) => x.n === n)
  if (!c) return <span className="text-muted">[{n}]</span>
  return (
    <button
      type="button"
      onClick={() => onOpen(c.resource_id, c.verified ? { start: c.start_offset, end: c.end_offset } : null)}
      aria-label={`Show source ${n}: ${c.resource_title}`}
      className="mx-0.5 inline-grid h-5 min-w-5 place-items-center rounded-full bg-accent-tint px-1 align-baseline text-[11px] font-semibold text-accent transition-colors hover:bg-accent hover:text-white"
    >
      {n}
    </button>
  )
}

function Assistant({ m, totals, onOpen }: { m: Extract<ChatMessage, { role: 'assistant' }>; totals: ReturnType<typeof sessionTotals>; onOpen: OpenSource }) {
  return (
    <div className={cn('max-w-[95%] rounded-2xl rounded-bl-md px-4 py-3 text-sm', m.refused ? 'bg-warning-tint text-ink' : 'bg-inner text-ink')}>
      {m.refused && (
        <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-warning">
          <ShieldAlert className="size-3.5" aria-hidden /> Not in your sources
        </p>
      )}
      {m.asked && (
        <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted">
          <Users className="size-3.5" aria-hidden /> Answering from {m.asked.segment} customers' feedback
        </p>
      )}
      {m.keywordOnly && (
        <p className="mb-1 flex items-start gap-1.5 text-xs font-medium text-warning">
          <SearchX className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Search by meaning was unavailable, so the passages were found by exact words only. Try again in a moment for a fuller answer.
        </p>
      )}
      <LookedUp uses={m.lookups} />
      <p className="whitespace-pre-wrap">
        {splitFootnotes(m.content).map((part, i) => (part.type === 'text' ? <span key={i}>{part.text}</span> : <Footnote key={i} n={part.n} citations={m.citations} onOpen={onOpen} />))}
      </p>
      {!m.refused && <DataNote tools={m.dataFrom} />}
      {m.citations.length > 0 && (
        <ol className="mt-3 space-y-2 border-t border-line pt-3">
          {m.citations.map((c) => (
            <li key={c.n} className="text-xs text-muted">
              <button type="button" onClick={() => onOpen(c.resource_id, c.verified ? { start: c.start_offset, end: c.end_offset } : null)} className="text-left font-medium text-ink hover:underline">
                [{c.n}] {c.resource_title}
              </button>
              <span className="mt-0.5 block italic">“{c.snippet}”</span>
              {!c.verified && <span className="mt-0.5 block text-warning">The exact words could not be located; this is the passage it came from.</span>}
            </li>
          ))}
        </ol>
      )}
      {(m.model || m.passages > 0) && (
        <details className="mt-3 text-[11px] text-muted">
          <summary className="cursor-pointer" data-testid="telemetry">
            {[m.model, m.tokens ? `${m.tokens.toLocaleString()} tokens` : null, `${m.passages} ${m.passages === 1 ? 'passage' : 'passages'} read`, m.lookups.length ? `${m.lookups.length} ${m.lookups.length === 1 ? 'lookup' : 'lookups'}` : null].filter(Boolean).join(' · ')}
          </summary>
          <div className="mt-2 space-y-2 rounded-inner bg-card p-3" role="group" aria-label="How this answer was made">
            <p className="text-xs font-semibold text-ink">System</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              <dt>Model</dt><dd className="text-ink">{m.model ?? 'None: no passage matched'}</dd>
              {m.latencyMs > 0 && <><dt>Time</dt><dd className="text-ink">{seconds(m.latencyMs)}{m.retried ? ', including a second try to quote exactly' : ''}</dd></>}
              {m.tokens > 0 && <><dt>Tokens</dt><dd className="text-ink">{m.tokens.toLocaleString()}</dd></>}
              {m.fallbacks.length > 0 && <><dt>Skipped</dt><dd className="text-ink">{m.fallbacks.join('; ')}</dd></>}
            </dl>
            {m.lookups.length > 0 && (
              <div>
                <p className="font-medium text-ink">Lookups, in order</p>
                <ol className="mt-0.5 list-decimal space-y-0.5 pl-4">
                  {m.lookups.map((u, i) => (
                    <li key={i}>
                      <span className="text-ink">{toolWords(u.tool)}</span>
                      {argumentWords(u.arguments) && <span> · {argumentWords(u.arguments)}</span>}
                      {!u.ok && <span className="text-warning"> · failed, answered without it</span>}
                      {u.cached && <span> · reused, not run again</span>}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {m.retrieved.length > 0 && (
              <div>
                <p className="font-medium text-ink">Passages read</p>
                <ol className="mt-0.5 space-y-0.5">
                  {m.retrieved.map((p) => (
                    <li key={p.n}>[{p.n}] {p.resource_title} <span className="text-muted">· {foundBy(p.vector_rank, p.keyword_rank)}</span></li>
                  ))}
                </ol>
              </div>
            )}
            {totals.answers > 0 && (
              <p className="border-t border-line pt-2">
                This conversation: {totals.answers} {totals.answers === 1 ? 'answer' : 'answers'} · {totals.tokens.toLocaleString()} tokens · {seconds(totals.averageMs)} on average
              </p>
            )}
          </div>
        </details>
      )}
    </div>
  )
}

/** A customer group the chat can be limited to: one of the campaign's personas. */
export type Group = { id: string; label: string }

type Props = {
  groups?: Group[]
  groupId?: string | null
  onGroup?: (id: string | null) => void
  messages: ChatMessage[]
  pending: boolean
  blocked: string | null
  scope: string
  onAsk: (question: string) => Promise<boolean>
  onClear: () => void
  onOpen: OpenSource
}

/** The conversation: questions, answers with clickable footnotes, refusals and errors, and the box to ask more. */
export function ChatPane({ groups = [], groupId = null, onGroup, messages, pending, blocked, scope, onAsk, onClear, onOpen }: Props) {
  const [question, setQuestion] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const totals = sessionTotals(messages)
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' }) // an effect must return nothing or a clean-up function
  }, [messages.length, pending])

  async function send(text: string) {
    if (blocked) return
    setQuestion('')
    await onAsk(text)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(question)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Ask your sources</h2>
          <p className="text-xs text-muted">{scope}</p>
        </div>
        {groups.length > 0 && onGroup && (
          <label className="flex min-w-0 items-center gap-2 text-xs text-muted">
            Talk to
            <select
              value={groupId ?? ''}
              onChange={(e) => onGroup(e.target.value || null)}
              className="h-9 min-w-0 max-w-64 rounded-full border border-line bg-inner px-3 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">All customers</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
            </select>
          </label>
        )}
        {messages.length > 0 && (
          <button type="button" onClick={onClear} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-muted hover:bg-inner hover:text-ink">
            <Eraser className="size-3.5" aria-hidden /> Clear
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-live="polite">
        {messages.length === 0 && (
          <div>
            <p className="mb-3 text-sm text-muted">Every answer comes with the customer's own words. Try asking:</p>
            <div className="flex flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" disabled={!!blocked || pending} onClick={() => send(s)} className="rounded-inner bg-inner px-4 py-3 text-left text-sm text-ink transition-colors hover:bg-line disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-sm text-ink-contrast">
              {m.content}
            </div>
          ) : m.role === 'error' ? (
            <p key={m.id} role="alert" className="rounded-inner bg-negative-tint px-4 py-3 text-sm text-negative">
              {m.content}
            </p>
          ) : (
            <Assistant key={m.id} m={m} totals={totals} onOpen={onOpen} />
          ),
        )}
        {pending && (
          <p role="status" className="text-sm text-muted">
            Reading your sources… Questions about counts, segments or the roadmap look up campaign data too, which takes a few seconds more.
          </p>
        )}
        <div ref={end} />
      </div>

      <form onSubmit={submit} className="border-t border-line p-4">
        {blocked && <p className="mb-2 px-1 text-xs text-warning">{blocked}</p>}
        <div className="flex items-center gap-2">
          <input
            aria-label="Your question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about your customers…"
            maxLength={1000}
            disabled={!!blocked}
            className="h-11 min-w-0 flex-1 rounded-full border border-line bg-inner px-4 text-sm text-ink outline-none placeholder:text-muted focus:border-accent disabled:opacity-50"
          />
          <Button type="submit" aria-label="Send" disabled={!!blocked || question.trim().length < 3 || pending} className="size-11 shrink-0 px-0">
            <Send className="size-4" aria-hidden />
          </Button>
        </div>
      </form>
    </div>
  )
}
