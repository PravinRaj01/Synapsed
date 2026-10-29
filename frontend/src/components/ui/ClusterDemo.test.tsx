import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClusterDemo } from './ClusterDemo'

afterEach(() => vi.unstubAllGlobals())

describe('the clustering picture', () => {
  it('says it is an example and explains the grouping', () => {
    render(<ClusterDemo />)
    expect(screen.getByText(/Example, not your data/)).toBeInTheDocument()
    expect(screen.getByText(/grouped into a theme/)).toBeInTheDocument()
  })

  it('shows the grouped state at once when the visitor prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} }))
    const { container } = render(<ClusterDemo />)
    expect(container.querySelector('.opacity-100')).not.toBeNull() // the theme names are visible
  })
})
