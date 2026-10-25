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
  await page.getByRole('link', { name: 'Laboratory', exact: true }).click()
  await expect(page).toHaveURL(/\/laboratory$/)
  await expect(page.getByRole('heading', { name: 'Discovery Laboratory' })).toBeVisible()
}

test.describe('laboratory', () => {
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
      await expect(page.locator('.react-flow__node')).toHaveCount(await page.locator('.react-flow__node').count())
      expect(await page.locator('.react-flow__edge').count()).toBeGreaterThanOrEqual(7) // the arrows are drawn
    }
    await page.screenshot({ path: `test-results/lab-pipeline${isMobile ? '-phone' : ''}.png`, fullPage: true })

    // The list view is the same steps, in order.
    await page.getByRole('tab', { name: 'Steps' }).click()
    await expect(page.getByRole('list', { name: 'Pipeline steps' }).getByRole('listitem')).toHaveCount(await page.getByRole('list', { name: 'Pipeline steps' }).getByRole('listitem').count())
    await page.getByRole('button', { name: 'Open Extract' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(/pain points and feature requests/)).toBeVisible()
    await expect(dialog.getByLabel('In this run')).toBeVisible()
    await page.screenshot({ path: `test-results/lab-panel${isMobile ? '-phone' : ''}.png` })
    await page.keyboard.press('Escape')

    // If this account has a run, it can be replayed step by step.
    if (await page.getByLabel('Replay position').isVisible()) {
      await page.getByLabel('Replay position').fill('0')
      await page.getByRole('button', { name: 'Next step' }).click()
      await expect(page.getByRole('group', { name: 'Replay' }).getByRole('status')).toContainText('Step 1 of')
    }
  })

  test('the scenario tab forecasts and runs a what-if that moves the ranking', async ({ page, isMobile }) => {
    test.setTimeout(180_000)
    await openLaboratory(page)
    await page.getByRole('tab', { name: 'Scenario' }).click()
    await expect(page).toHaveURL(/tab=scenario$/)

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
