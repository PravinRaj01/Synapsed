import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { NextSteps } from './NextSteps'

const steps = () => within(screen.getByRole('list', { name: 'What happens next' }))

describe('the empty-page panel', () => {
  it('says what is missing and offers the way to fix it', () => {
    render(<NextSteps icon={<span />} title="No themes yet" actions={<button>Open the Vault</button>}>Add sources first.</NextSteps>)
    expect(screen.getByRole('heading', { name: 'No themes yet' })).toBeInTheDocument()
    expect(screen.getByText('Add sources first.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open the Vault' })).toBeInTheDocument()
  })

  it('lists the whole route, with no step marked when the position is not known', () => {
    render(<NextSteps icon={<span />} title="Nothing here" />)
    expect(['Add sources', 'Approve what to use', 'Run the analysis', 'Read the results'].map((t) => steps().getByText(t))).toHaveLength(4)
    expect(screen.queryByText(/Step \d of 4/)).not.toBeInTheDocument()
    expect(document.querySelector('[aria-current="step"]')).toBeNull()
  })

  it('can show something else on the right, such as what will fill the page', () => {
    render(<NextSteps icon={<span />} title="Empty" heading="What will fill this page" items={[{ title: 'Trends', text: 'Week by week.' }]} />)
    const list = within(screen.getByRole('list', { name: 'What will fill this page' }))
    expect(list.getByText('Trends')).toBeInTheDocument()
    expect(screen.queryByText('Add sources')).not.toBeInTheDocument()
  })

  it('marks where you are, and the steps before it as done', () => {
    render(<NextSteps icon={<span />} title="Nothing here" current={2} />)
    expect(screen.getByText('Step 3 of 4')).toBeInTheDocument()
    expect(steps().getByText('Run the analysis').closest('li')).toHaveAttribute('aria-current', 'step')
    expect(steps().getByText('Add sources').closest('li')).not.toHaveAttribute('aria-current')
  })
})
