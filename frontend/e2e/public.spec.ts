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
    // the pictures really load
    await expect.poll(() => page.locator('img[src^="/landing/"]').evaluateAll((imgs) => (imgs as HTMLImageElement[]).filter((i) => i.complete && i.naturalWidth > 0).length)).toBeGreaterThanOrEqual(1)
    await page.screenshot({ path: 'test-results/landing.png', fullPage: false })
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
