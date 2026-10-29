import { expect, test, type Page } from '@playwright/test'
import { goTo } from './helpers/nav.js'

const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

test.describe('the side panel', () => {
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  async function signIn(page: Page, to = '/dashboard') {
    await page.goto('/login')
    await page.getByLabel('Email').fill(email!)
    await page.getByLabel('Password', { exact: true }).fill(password!)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/(dashboard|onboarding)$/, { timeout: 30_000 })
    if (to !== '/dashboard') await page.goto(to)
  }

  test('old tab links and the bare section addresses land on the right sub-page', async ({ page }) => {
    await signIn(page)
    for (const [from, to] of [
      ['/roadmap', /\/roadmap\/problem-space$/],
      ['/roadmap?tab=insights', /\/roadmap\/insights$/],
      ['/roadmap?tab=board', /\/roadmap\/board$/],
      ['/laboratory?tab=scenario', /\/laboratory\/scenario$/],
      ['/settings?tab=campaign', /\/settings\/campaign$/],
      ['/settings?jira=cancelled', /\/settings\/integrations\?jira=cancelled$|\/settings\/integrations$/], // the toast then tidies the address
      ['/vault', /\/vault\/sources$/],
      ['/roadmap/nonsense', /\/roadmap\/problem-space$/],
    ] as const) {
      await page.goto(from)
      await expect(page, from).toHaveURL(to, { timeout: 30_000 })
    }
  })

  test('opens sub-pages from the panel, and a reload stays on the same one', async ({ page }) => {
    await signIn(page)
    await goTo(page, 'Roadmap', 'Roadmap board')
    await expect(page).toHaveURL(/\/roadmap\/board$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Roadmap board' })).toBeVisible()
    await page.reload()
    await expect(page).toHaveURL(/\/roadmap\/board$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Roadmap board' })).toBeVisible({ timeout: 30_000 })
    await goTo(page, 'Settings', 'Integrations')
    await expect(page).toHaveURL(/\/settings\/integrations$/)
  })

  test('shrinks to an icon rail that survives a reload, with menus for the sections', async ({ page, isMobile }) => {
    test.skip(isMobile, 'the rail is for wide screens; a phone has the drawer')
    await signIn(page)
    const nav = page.getByRole('navigation', { name: 'Main' })
    const before = (await nav.boundingBox())!.width
    await page.getByRole('button', { name: 'Collapse sidebar' }).click()
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
    await page.waitForTimeout(400) // the width glides
    expect((await nav.boundingBox())!.width).toBeLessThan(before / 2)

    await page.reload()
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible({ timeout: 30_000 })

    await nav.getByRole('button', { name: 'Roadmap' }).click()
    await page.getByRole('menuitem', { name: 'Personas' }).click()
    await expect(page).toHaveURL(/\/roadmap\/personas$/)
    await page.screenshot({ path: 'test-results/nav-rail.png' })

    await page.getByRole('button', { name: 'Expand sidebar' }).click()
    await expect(nav.getByRole('link', { name: 'Dashboard' })).toContainText('Dashboard')
  })

  test('can be used from the keyboard', async ({ page, isMobile }) => {
    test.skip(isMobile, 'keyboard use on a phone is covered by the drawer test')
    await signIn(page)
    const roadmap = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Roadmap', exact: true })
    await roadmap.focus()
    await page.keyboard.press('Enter') // opens the section and goes to its first page
    await expect(page).toHaveURL(/\/roadmap\/problem-space$/)
    const personas = page.getByRole('link', { name: 'Personas', exact: true })
    await personas.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/roadmap\/personas$/)
    await expect(personas).toHaveAttribute('aria-current', 'page')
  })

  test('on a phone the menu button opens a drawer that closes once a page is chosen', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'the drawer is for phones')
    await signIn(page)
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden()
    await page.getByRole('button', { name: 'Open menu' }).click()
    const drawer = page.getByRole('dialog', { name: 'Menu' })
    await expect(drawer).toBeVisible()
    await page.screenshot({ path: 'test-results/nav-drawer.png' })
    await drawer.getByRole('button', { name: 'Roadmap', exact: true }).click()
    await drawer.getByRole('link', { name: 'Insights Studio', exact: true }).click()
    await expect(page).toHaveURL(/\/roadmap\/insights$/)
    await expect(drawer).toBeHidden()
    await expect(page.getByRole('heading', { level: 1, name: 'Insights Studio' })).toBeVisible({ timeout: 30_000 })
    // The header fits the phone: measured against the real screen width, since an overflowing page makes the browser widen its viewport.
    const screen = page.viewportSize()!.width
    for (const name of ['Open menu', 'Campaign scope', 'Account menu']) {
      const box = (await page.getByRole('button', { name }).boundingBox())!
      expect(box.x, name).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, name).toBeLessThanOrEqual(screen)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scrolling').toBeLessThanOrEqual(screen)
  })
})
