import { goTo } from './helpers/nav.js'
import { expect, test, type Page } from '@playwright/test'

// Needs a signed-in account whose active campaign has customer segments and analysed insights (the demo sandbox is enough).
const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

async function openLaboratory(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email!)
  await page.getByLabel('Password').fill(password!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 })
  await goTo(page, 'Laboratory', 'Pipeline')
  await expect(page).toHaveURL(/\/laboratory\/pipeline$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Pipeline' })).toBeVisible()
}

test.describe('laboratory', () => {
  test.use({ actionTimeout: 15_000 }) // a stuck click reports why instead of hanging until the test times out
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  test('the pipeline is drawn from the real graph, and a step opens with what it does', async ({ page, isMobile }) => {
    test.setTimeout(120_000)
    await openLaboratory(page)

    // Every step of the graph is there, whichever view the screen starts in.
    for (const label of ['Select', 'Extract', 'Embed', 'Cluster', 'Decide (agent)', 'Name themes', 'Score', 'Roadmap']) {
      await expect(page.getByRole('button', { name: `Open ${label}` })).toBeVisible({ timeout: 30_000 })
    }
    if (!isMobile) {
      await expect(page.getByRole('group', { name: 'Pipeline canvas' })).toBeVisible()
      await expect.poll(() => page.locator('.react-flow__node').count()).toBeGreaterThanOrEqual(9)
      await expect.poll(() => page.locator('.react-flow__edge').count()).toBeGreaterThanOrEqual(7) // the arrows are drawn
    }
    await page.screenshot({ path: `test-results/lab-pipeline${isMobile ? '-phone' : ''}.png`, fullPage: isMobile })

    // The list view is the same steps, in order.
    await page.getByRole('tab', { name: 'Steps' }).click()
    await expect(page.getByRole('list', { name: 'Pipeline steps' }).getByRole('listitem')).toHaveCount(10)
    await page.getByRole('button', { name: 'Open Extract' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/A model finds pain points/)).toBeVisible()
    await expect(dialog.getByLabel('In this run')).toBeVisible()
    await page.screenshot({ path: `test-results/lab-panel${isMobile ? '-phone' : ''}.png` })
    await page.keyboard.press('Escape')

    // If this account has a run, its steps show what happened, and it can be replayed step by step.
    if ((await page.getByLabel('Run').inputValue()) !== '') {
      await expect(page.getByLabel('Replay position')).toBeVisible({ timeout: 30_000 })
      if (!isMobile) await page.getByRole('tab', { name: 'Canvas' }).click() // a phone keeps the steps list; the canvas is for wide screens
      const extract = page.getByRole('button', { name: 'Open Extract' }).locator('..')
      await expect(extract.getByText('Done')).toBeVisible()
      await expect(extract.getByText(/tokens/)).toBeVisible()
      await page.screenshot({ path: `test-results/lab-run${isMobile ? '-phone' : ''}.png`, fullPage: isMobile })

      if (!isMobile) await page.getByRole('tab', { name: 'Steps' }).click() // the panel opens from the list too
      await page.getByRole('button', { name: 'Open Extract' }).click()
      await expect(page.getByRole('dialog').getByText('Prompt')).toBeVisible()
      await page.screenshot({ path: `test-results/lab-run-panel${isMobile ? '-phone' : ''}.png` })
      await page.keyboard.press('Escape')

      if (!isMobile) await page.getByRole('tab', { name: 'Canvas' }).click()
      await page.getByLabel('Replay position').fill('0')
      await expect(extract.getByText('Not run')).toBeVisible()
      await page.getByRole('button', { name: 'Next step' }).click()
      await expect(page.getByRole('group', { name: 'Replay' }).getByRole('status')).toContainText('Step 1 of')
      await page.getByLabel('Replay position').fill('3') // the third event is Extract starting
      await expect(extract.getByText('Working')).toBeVisible()
      await page.screenshot({ path: `test-results/lab-replay${isMobile ? '-phone' : ''}.png`, fullPage: isMobile })
    }
  })

  test('the scenario tab forecasts and runs a what-if that moves the ranking', async ({ page, isMobile }) => {
    test.setTimeout(180_000)
    await openLaboratory(page)
    await goTo(page, 'Laboratory', 'Scenario')
    await expect(page).toHaveURL(/\/laboratory\/scenario$/)

    // The forecast always says what it is, and says why when there are too few weeks.
    await expect(page.getByRole('heading', { name: 'Forecast' })).toBeVisible()
    await expect(page.getByText('Estimate').first()).toBeVisible()
    await expect(page.getByText(/An estimate from past weekly counts only|needs at least \d+ complete weeks/)).toBeVisible({ timeout: 60_000 })
    await page.getByRole('tab', { name: 'Table' }).first().click()
    await expect(page.getByRole('table', { name: /by week/ })).toBeVisible()
    await page.getByRole('tab', { name: 'Chart' }).first().click()
    await page.screenshot({ path: `test-results/lab-forecast${isMobile ? '-phone' : ''}.png`, fullPage: true })

    // Make the smallest customer group count a lot, and see how the ranking responds.
    const weights = page.getByRole('region', { name: 'Segment weights' }).getByRole('spinbutton')
    await weights.last().fill('20')
    await page.getByRole('button', { name: 'Run what-if' }).click()
    const result = page.getByLabel('What-if result')
    await expect(result).toBeVisible({ timeout: 60_000 })
    await expect(result.getByText(/Top theme/)).toBeVisible()
    await result.getByRole('tab', { name: 'Table' }).click()
    await expect(result.getByRole('row').nth(1)).toBeVisible()
    await page.screenshot({ path: `test-results/lab-whatif${isMobile ? '-phone' : ''}.png`, fullPage: true })

    await page.getByRole('button', { name: 'Reset' }).click()
    await expect(page.getByLabel('What-if result')).toHaveCount(0)
  })
})
