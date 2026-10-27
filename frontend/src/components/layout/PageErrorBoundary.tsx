import { TriangleAlert } from 'lucide-react'
import { Component, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'

type Props = { children: ReactNode; /** When this changes (the address, say) a page that failed gets another chance. */ resetKey?: string }

/**
 * Catches a page that could not load or crashed while drawing, so the side panel and header stay and the person can
 * recover, instead of the whole app going blank. The usual cause is a connection that dropped while a page's code was
 * downloading, or a new version published since the tab was opened; reloading fixes both.
 */
export class PageErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('A page failed:', error)
  }

  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <Card role="alert" className="grid place-items-center gap-3 py-16 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-warning-tint text-warning">
          <TriangleAlert className="size-6" aria-hidden />
        </span>
        <h2 className="text-lg font-semibold text-ink">This page could not load</h2>
        <p className="max-w-md text-sm text-muted">Your connection may have dropped, or Synapsed was updated while this tab was open. Reloading usually fixes it.</p>
        <Button onClick={() => window.location.reload()}>Reload the page</Button>
      </Card>
    )
  }
}
