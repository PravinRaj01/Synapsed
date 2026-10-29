import { expect, test, type Page } from '@playwright/test'
import { goTo } from './helpers/nav.js'

const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

// Pages are fetched on demand. With a slow connection the first visit to a page used to show an empty area.
test.describe('switching pages on a slow connection', () => {
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  async function slowPages(page: Page, ms: number) {
    await page.route(/\/src\/pages\/(Chat|Vault|Roadmap|Laboratory|Settings)\.tsx/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, ms))
      await route.continue()
    })
  }

  async function signIn(page: Page) {
    await page.goto('/login')
    await page.getByLabel('Email').fill(email!)
    await page.getByLabel('Password', { exact: true }).fill(password!)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 })
  }

  test('a page is never blank: a loading state first, then the page', async ({ page }, info) => {
    await slowPages(page, 1500)
    await signIn(page)
    const main = page.getByRole('main')

    for (const [section, sub] of [['Chat', undefined], ['Vault', 'Sources'], ['Roadmap', 'Problem space'], ['Settings', 'Workspace']] as const) {
      await goTo(page, section, sub)
      // Within a moment of the click there is something to look at: the page's loading state (or the page, once it is there).
      await expect(main.getByRole('status').or(main.getByRole('heading', { level: 1 })).first(), `${section}: nothing on screen while loading`).toBeVisible({ timeout: 700 })
      const loading = main.getByRole('status', { name: 'Loading the page' })
      if (await loading.isVisible()) await page.screenshot({ path: `test-results/loading-${section}-${info.project.name}.png` })
      await expect(main.getByRole('heading', { level: 1 }).or(main.getByRole('textbox')).first(), `${section}: the page never arrived`).toBeVisible({ timeout: 20_000 })
      await expect(main.getByRole('status', { name: 'Loading the page' })).toBeHidden()
    }
  })

  test('a page that cannot be fetched says so and can be retried', async ({ page }) => {
    await signIn(page)
    let fail = true
    await page.route(/\/src\/pages\/Roadmap\.tsx/, async (route) => (fail ? route.abort() : route.continue()))
    await goTo(page, 'Roadmap', 'Problem space')
    await expect(page.getByRole('alert').filter({ hasText: 'could not load' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible() // the rest of the app (the header, here) is still there
    fail = false
    await page.getByRole('button', { name: 'Reload the page' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Problem space' })).toBeVisible({ timeout: 20_000 })
  })
})
