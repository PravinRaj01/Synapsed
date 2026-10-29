import { expect, test, type Page } from '@playwright/test'

const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

// Needs a signed-in account whose campaign is empty (nothing added yet), so the checklist starts at zero.
test.describe('the in-app guide', () => {
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  async function signIn(page: Page) {
    await page.goto('/login')
    await page.getByLabel('Email').fill(email!)
    await page.getByLabel('Password', { exact: true }).fill(password!)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20_000 })
    await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible({ timeout: 30_000 })
  }

  test('the checklist starts at zero, offers the sample files, and can be hidden and brought back', async ({ page, request, baseURL }) => {
    await signIn(page)
    await expect(page.getByText('0 of 4 done')).toBeVisible()
    await expect(page.getByRole('progressbar', { name: 'Getting started progress' })).toHaveAttribute('aria-valuenow', '0')

    // Every sample file is really served, as a download.
    const links = page.getByRole('link', { name: /Customer interview|Interview notes|Malay interview|Support tickets|Survey answers/ })
    await expect(links).toHaveCount(5)
    for (const href of await links.evaluateAll((els) => els.map((e) => e.getAttribute('href')!))) {
      const res = await request.get(`${baseURL}${href}`)
      expect(res.status(), href).toBe(200)
      expect((await res.text()).length, href).toBeGreaterThan(500)
    }

    await page.getByRole('button', { name: 'Hide getting started' }).click()
    await expect(page.getByRole('heading', { name: 'Getting started' })).toBeHidden()
    await page.reload()
    // Wait for the dashboard to be drawn before checking something is absent, or the check proves nothing.
    await expect(page.getByRole('heading', { name: 'This campaign has no sources yet' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: 'Getting started' })).toBeHidden()

    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Getting started' }).click()
    await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible()
  })

  test('the tour walks through the main areas, keeps the card on screen, and the page stays usable', async ({ page }, info) => {
    await signIn(page)
    await page.getByRole('button', { name: /Take the tour/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Product tour' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: 'Welcome to Synapsed' })).toBeVisible()

    const viewport = page.viewportSize()!
    for (const title of ['Vault', 'Chat', 'Roadmap', 'Laboratory', 'Campaign', 'Your account']) {
      await dialog.getByRole('button', { name: 'Next' }).click()
      await expect(dialog.getByRole('heading', { name: title })).toBeVisible()
      await page.waitForTimeout(250) // the ring glides to its place
      const box = (await dialog.boundingBox())!
      expect(box.x, `${title}: card inside the left edge`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `${title}: card inside the right edge`).toBeLessThanOrEqual(viewport.width)
      expect(box.y, `${title}: card inside the top`).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height, `${title}: card inside the bottom`).toBeLessThanOrEqual(viewport.height)
      await page.screenshot({ path: `test-results/tour-${info.project.name}-${title.replace(/\s/g, '-')}.png` })
    }

    // The page is not locked: the highlighted account menu can still be opened while the tour is up.
    await page.getByRole('button', { name: 'Account menu' }).click()
    await expect(page.getByRole('menuitem', { name: 'Take the tour' })).toBeVisible()
    await page.keyboard.press('Escape') // closes the menu first, then the tour
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('the tour can be started again from the account menu', async ({ page }) => {
    await signIn(page)
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Take the tour' }).click()
    await expect(page.getByRole('dialog', { name: 'Product tour' }).getByRole('heading', { name: 'Welcome to Synapsed' })).toBeVisible()
  })
})
