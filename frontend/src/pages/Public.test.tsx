import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({ user: null as null | { name: string; email: string } }))
vi.mock('@/lib/session', () => ({ useSession: () => ({ data: session.user, isLoading: false }) }))

import { PublicLayout } from '@/components/public/PublicLayout'
import Landing from './Landing'
import { Privacy, Terms } from './Legal'

// jsdom has no IntersectionObserver, which the scroll-reveal animation uses; a stub that reports everything as visible will do.
class SeenEverything {
  callback: IntersectionObserverCallback
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
  }
  observe(target: Element) {
    this.callback([{ isIntersecting: true, target, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', SeenEverything)
// React Flow and the charts in the live examples measure their box with this.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1 })

function setup(path = '/') {
  window.scrollTo = vi.fn()
  Element.prototype.scrollIntoView = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route path="/" element={<Landing />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
          </Route>
          <Route path="/login" element={<p>Sign in page</p>} />
          <Route path="/signup" element={<p>Sign up page</p>} />
          <Route path="/dashboard" element={<p>Dashboard page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  session.user = null
})

describe('the landing page', () => {
  it('says what Synapsed does and offers sign-in to a visitor', () => {
    setup()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('From a pile of customer feedback to a roadmap you can defend.')
    expect(screen.getAllByRole('link', { name: /Get started/ })[0]).toHaveAttribute('href', '/signup')
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    expect(screen.queryByRole('link', { name: 'Open your dashboard' })).not.toBeInTheDocument()
  })

  it('explains how it works in four steps and what happens to your data', () => {
    setup()
    const how = document.getElementById('how')!
    expect(within(how).getAllByRole('listitem')).toHaveLength(4)
    expect(within(how).getByText('Add what customers said')).toBeInTheDocument()
    expect(within(how).getByText('Hand it to your team')).toBeInTheDocument()
    const trust = document.getElementById('trust')!
    expect(within(trust).getByText(/Sign in with Google shares only your name, email and picture/)).toBeInTheDocument()
    expect(within(trust).getByRole('link', { name: 'privacy policy' })).toHaveAttribute('href', '/privacy')
  })

  it('shows the product as live examples, each named and marked as example data', async () => {
    setup()
    // the dashboard in the first screen, then one example for each feature: five, with their own captions
    expect(screen.getByRole('group', { name: 'The Synapsed dashboard, with example data' })).toBeInTheDocument()
    const examples = await screen.findAllByRole('group', { name: /with example data/ }, { timeout: 5000 })
    expect(examples.length).toBe(6)
    expect(screen.getAllByText(/Example data: an invented finance app/)).toHaveLength(5)
    expect(document.querySelectorAll('#features section[id]')).toHaveLength(5)
  })

  it('sends a signed-in visitor to their dashboard instead', () => {
    session.user = { name: 'Priya', email: 'p@example.com' }
    setup()
    expect(screen.getAllByRole('link', { name: 'Open your dashboard' })[0]).toHaveAttribute('href', '/dashboard')
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument()
  })

  it('links the docs from the header and the footer', () => {
    setup()
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs')
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs')
  })

  it('has the legal links in its footer, which Google looks for', () => {
    setup()
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy')
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
  })

  it('scrolls to a section named in the address', () => {
    setup('/#features')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('goes to sign up from the main button', async () => {
    const user = setup()
    await user.click(screen.getAllByRole('link', { name: /Get started/ })[0])
    expect(screen.getByText('Sign up page')).toBeInTheDocument()
  })
})

describe('the privacy policy', () => {
  it('is readable without signing in, and says what Google sign-in stores', () => {
    setup('/privacy')
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeInTheDocument()
    expect(screen.getByText(/Last updated/)).toBeInTheDocument()
    const google = document.getElementById('google')!
    expect(within(google).getByRole('heading', { name: 'Signing in with Google' })).toBeInTheDocument()
    expect(google).toHaveTextContent('name, email address and profile picture')
    expect(google).toHaveTextContent('does not read your Gmail')
  })

  it('names every service that handles data, and how to delete it', () => {
    setup('/privacy')
    const who = document.getElementById('who')!
    for (const service of ['Neon', 'Vercel', 'Atlassian']) expect(within(who).getByRole('rowheader', { name: new RegExp(service) })).toBeInTheDocument()
    expect(within(document.getElementById('keep')!).getByText(/delete a campaign/)).toBeInTheDocument()
  })

  it('has a contents list that links to each section', () => {
    setup('/privacy')
    const contents = screen.getByRole('navigation', { name: 'On this page' })
    const links = within(contents).getAllByRole('link')
    expect(links.length).toBeGreaterThanOrEqual(7)
    for (const link of links) expect(document.getElementById(link.getAttribute('href')!.slice(1))).toBeInTheDocument()
  })

  it('links across to the terms', async () => {
    const user = setup('/privacy')
    await user.click(screen.getByRole('link', { name: 'terms of use' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeInTheDocument()
  })
})

describe('the terms of use', () => {
  it('covers use, AI output, limits and demo data', () => {
    setup('/terms')
    for (const title of ['Using Synapsed', 'AI output', 'Fair use and limits', 'Demo data']) expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    expect(screen.getByText(/not predictions/)).toBeInTheDocument()
  })
})
