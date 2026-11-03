import { expect, test } from '@playwright/test'

// These pages are for anyone, signed in or not: they are what Google checks before a sign-in app can be published.
test.describe('public pages', () => {
  test('the landing page loads signed out, describes the app and links the policy', async ({ page }) => {
    const violations: string[] = []
    page.on('pageerror', (e) => violations.push(e.message))
    await page.goto('/')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toContainText('roadmap you can defend')
    await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible()
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' })).toBeVisible()
    // the first screen is the real dashboard, not a picture
    await expect(page.getByRole('group', { name: 'The Synapsed dashboard, with example data' })).toBeVisible()
    await page.screenshot({ path: 'test-results/landing.png', fullPage: false })
    expect(violations).toEqual([])
  })

  test('the examples on the landing page are live and never call the API', async ({ page }) => {
    const violations: string[] = []
    const calls: string[] = []
    page.on('pageerror', (e) => violations.push(e.message))
    page.on('request', (r) => { if (/\/api\/v1\//.test(r.url())) calls.push(r.url()) })
    await page.goto('/')

    // click a bar: the chart beside it narrows to that theme
    await page.locator('#insights').scrollIntoViewIfNeeded()
    const sentiment = page.getByRole('region', { name: 'Sentiment by customer segment' })
    await expect(sentiment).toBeVisible()
    await page.getByRole('region', { name: /Themes by weighted/ }).locator('.recharts-bar-rectangle').first().click()
    await expect(page.getByText('Showing only:')).toBeVisible()
    await page.getByRole('button', { name: /Remove the filter/ }).click()
    await expect(page.getByText('Click a bar to filter the other chart.')).toBeVisible()

    // drag a card from Now to Later
    await page.locator('#board').scrollIntoViewIfNeeded()
    const count = async (column: string) => Number((await page.getByRole('region', { name: new RegExp(`^${column}:`) }).getAttribute('aria-label'))!.match(/(\d+) item/)![1])
    await expect(page.getByRole('region', { name: /^Now:/ })).toBeVisible()
    const now = await count('Now')
    const later = await count('Later')
    const card = await page.getByRole('region', { name: /^Now:/ }).getByRole('listitem').first().boundingBox()
    const target = await page.getByRole('region', { name: /^Later:/ }).boundingBox()
    await page.mouse.move(card!.x + 60, card!.y + 30)
    await page.mouse.down()
    await page.mouse.move(card!.x + 80, card!.y + 50, { steps: 5 })
    await page.mouse.move(target!.x + target!.width / 2, target!.y + 120, { steps: 15 })
    await page.mouse.up()
    await expect.poll(() => count('Later')).toBe(later + 1)
    expect(await count('Now')).toBe(now - 1)

    // the builder runs by itself once it is on screen
    await page.locator('#builder').scrollIntoViewIfNeeded()
    await expect(page.getByRole('status').filter({ hasText: /All 5 steps done/ })).toBeVisible({ timeout: 20000 })

    expect(calls).toEqual([])
    expect(violations).toEqual([])
  })

  test('the landing page fits a phone, examples included', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 })
    await page.goto('/')
    for (const id of ['report', 'insights', 'builder', 'board', 'executive']) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded()
      await expect(page.locator(`#${id}`).getByRole('group', { name: /with example data/ })).toBeVisible()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412)
  })

  test('the docs open from the landing page, move on with Next, and fit a phone', async ({ page, isMobile }) => {
    const violations: string[] = []
    page.on('pageerror', (e) => violations.push(e.message))
    await page.goto('/')
    await page.getByRole('contentinfo').getByRole('link', { name: 'Docs' }).click()
    await expect(page).toHaveURL(/\/docs$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Documentation' })).toBeVisible()
    await page.getByRole('link', { name: 'Your first campaign' }).first().click()
    await expect(page).toHaveURL(/\/docs\/first-campaign$/)
    await expect(page.getByText('Step 1 of 5')).toBeVisible()
    await page.getByRole('navigation', { name: 'Previous and next' }).getByRole('link', { name: /Next/ }).click()
    await expect(page).toHaveURL(/\/docs\/words$/)
    if (isMobile) await expect(page.getByRole('combobox', { name: 'Browse the docs' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
    expect(violations).toEqual([])
  })

  test('privacy and terms are readable without signing in', async ({ page }) => {
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Signing in with Google' })).toBeVisible()
    await page.getByRole('link', { name: 'terms of use' }).click()
    await expect(page).toHaveURL(/\/terms$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeVisible()
  })

  test('Get started leads to sign-up, and a protected page still asks for it', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: /Get started free/ }).first().click()
    await expect(page).toHaveURL(/\/signup$/)
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login$/)
  })

  test('the page does not scroll sideways on a phone', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'only a phone has a narrow screen')
    for (const path of ['/', '/privacy', '/terms']) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0)
    }
  })
})
