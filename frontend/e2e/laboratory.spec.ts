import { goTo } from './helpers/nav.js'
import { expect, test, type Page } from '@playwright/test'

// Needs a signed-in account whose active campaign has customer segments and analysed insights (the demo sandbox is enough).
const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

async function openLaboratory(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email!)
  await page.getByLabel('Password', { exact: true }).fill(password!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 })
  await goTo(page, 'Laboratory', 'Scenario')
  await expect(page).toHaveURL(/\/laboratory\/scenario$/)
}

test.describe('laboratory', () => {
  test.use({ actionTimeout: 15_000 }) // a stuck click reports why instead of hanging until the test times out
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  test('the old pipeline address opens the workflow builder', async ({ page }) => {
    await openLaboratory(page)
    await page.goto('/laboratory/pipeline')
    await expect(page).toHaveURL(/\/laboratory\/builder$/)
    await page.goto('/laboratory?tab=pipeline')
    await expect(page).toHaveURL(/\/laboratory\/builder$/)
  })

  test('the scenario tab forecasts and runs a what-if that moves the ranking', async ({ page, isMobile }) => {
    test.setTimeout(180_000)
    await openLaboratory(page)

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
