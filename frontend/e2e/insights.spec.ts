import { goTo } from './helpers/nav.js'
import { expect, test, type Page } from '@playwright/test'

// Needs a signed-in owner or PM whose active campaign has been analysed (the demo sandbox is enough).
const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

test.describe('insights studio', () => {
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  async function openStudio(page: Page) {
    await page.goto('/login')
    await page.getByLabel('Email').fill(email!)
    await page.getByLabel('Password').fill(password!)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 })
    await goTo(page, 'Roadmap', 'Insights Studio')
    await expect(page).toHaveURL(/\/roadmap\/insights$/)
    await expect(page.getByRole('region', { name: 'Opportunity matrix' })).toBeVisible({ timeout: 30_000 })
    const standard = page.getByRole('button', { name: /Back to the standard dashboard/ })
    if (await standard.isVisible()) await standard.click() // an earlier run may have left its own layout saved
    await expect(page.getByRole('region', { name: 'Themes by weighted pain points' })).toBeVisible()
  }

  const tile = (page: Page, title: string) => page.getByRole('region', { name: title })
  // Where a tile is on the page (not on the window, which shifts as the page scrolls).
  const box = (page: Page, title: string) =>
    tile(page, title).evaluate((e) => {
      const r = e.getBoundingClientRect()
      return { x: Math.round(r.x + scrollX), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.round(r.height) }
    })
  const saved = (page: Page) => expect(page.getByText('All changes saved')).toBeVisible({ timeout: 15_000 })

  test('the ask bar and filters sit on top, and the charts are really drawn', async ({ page, isMobile }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await openStudio(page)
    const suffix = isMobile ? '-phone' : ''

    const askTop = (await page.getByRole('region', { name: 'Ask for a chart' }).boundingBox())!.y
    const filtersTop = (await page.getByRole('group', { name: 'Filters for every chart' }).boundingBox())!.y
    const firstTile = (await tile(page, 'Opportunity matrix').boundingBox())!.y
    expect(askTop).toBeLessThan(filtersTop)
    expect(filtersTop).toBeLessThan(firstTile)

    const dots = page.locator('.recharts-scatter circle')
    await expect(dots.first()).toBeVisible({ timeout: 30_000 })
    const themes = page.getByRole('list', { name: 'Themes in the matrix' }).getByRole('listitem')
    expect(await dots.count()).toBe(await themes.count()) // a numbered dot for every theme listed under the chart
    await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible()
    expect(await page.locator('.recharts-wrapper').count()).toBeGreaterThanOrEqual(5)
    await page.screenshot({ path: `test-results/insights-1-light${suffix}.png`, fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scrolling').toBeLessThanOrEqual(page.viewportSize()!.width)

    await page.getByRole('button', { name: 'Account menu' }).click()
    const toggle = page.getByRole('menuitem', { name: /theme/i })
    if (await toggle.isVisible()) await toggle.click()
    else {
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Switch to dark theme' }).click()
    }
    await page.waitForTimeout(500)
    await page.screenshot({ path: `test-results/insights-2-dark${suffix}.png`, fullPage: true })
    expect(errors, 'no uncaught errors in the page').toEqual([])
  })

  test('clicking a theme filters the other charts, and a page filter narrows them all', async ({ page }) => {
    await openStudio(page)
    const first = page.getByRole('list', { name: 'Themes in the matrix' }).getByRole('button').first()
    const label = (await first.getAttribute('aria-label'))!.replace('Filter the other charts to ', '')
    await first.click()
    await expect(page.getByText(`Showing only theme: ${label}`)).toBeVisible()
    // The other charts now say what they are narrowed to, once their new data has arrived.
    await expect(tile(page, 'Sentiment by customer segment').getByText(/only theme/i)).toBeVisible({ timeout: 20_000 })
    await page.screenshot({ path: 'test-results/insights-3-cross.png', fullPage: true })
    await page.getByRole('button', { name: 'Stop filtering the other charts' }).click()
    await expect(tile(page, 'Sentiment by customer segment').getByText(/only theme/i)).toBeHidden({ timeout: 20_000 })

    await page.getByRole('button', { name: /Filter by sentiment/ }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Negative' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Filter by sentiment, 1 chosen' })).toBeVisible()
    await expect(tile(page, 'Themes by weighted pain points').getByText(/only sentiment negative/i)).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(tile(page, 'Themes by weighted pain points').getByText(/only sentiment/i)).toBeHidden({ timeout: 20_000 })
  })

  test('a chart opens full screen with a table, and closes again', async ({ page }) => {
    await openStudio(page)
    await page.getByRole('button', { name: 'Options for Themes by weighted pain points' }).click()
    await page.getByRole('menuitem', { name: 'Open full screen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Themes by weighted pain points' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.recharts-wrapper')).toBeVisible()
    await page.screenshot({ path: 'test-results/insights-4-fullscreen.png' })
    await dialog.getByRole('tab', { name: 'Table' }).click()
    await expect(dialog.getByRole('table')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('a tile can be dragged and resized, and the layout is still there after a reload', async ({ page, isMobile }) => {
    test.skip(isMobile, 'dragging is for wide screens; the phone arranges from the tile menu')
    await openStudio(page)
    const title = 'Sentiment by customer segment'
    const before = await box(page, title)

    // Drag it by its grip to the left column, further down.
    const grip = tile(page, title).locator('.tile-drag')
    await grip.scrollIntoViewIfNeeded() // a person scrolls to what they want to grab
    const g = (await grip.boundingBox())!
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
    await page.mouse.down()
    await page.mouse.move(g.x + g.width / 2 - 40, g.y + g.height / 2 + 80, { steps: 8 })
    await page.mouse.move(g.x + g.width / 2 - 400, g.y + g.height / 2 + 420, { steps: 20 })
    await page.mouse.up()
    await page.waitForTimeout(300)
    const dragged = await box(page, title)
    expect(`${dragged.x},${dragged.y}`, 'the tile moved').not.toBe(`${before.x},${before.y}`)

    // Resize it from its corner.
    const handle = page.locator('.react-grid-item', { has: tile(page, title) }).locator('.react-resizable-handle')
    await handle.scrollIntoViewIfNeeded()
    const h = (await handle.boundingBox())!
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
    await page.mouse.down()
    await page.mouse.move(h.x + 150, h.y + 100, { steps: 12 })
    await page.mouse.up()
    await page.waitForTimeout(300)
    const resized = await box(page, title)
    expect(resized.w + resized.h, 'the tile grew').toBeGreaterThan(dragged.w + dragged.h)
    await page.screenshot({ path: 'test-results/insights-5-arranged.png', fullPage: true })

    await saved(page)
    await page.reload()
    await expect(tile(page, title)).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(500)
    expect(await box(page, title)).toEqual(resized) // exactly where it was left
    await page.getByRole('button', { name: /Back to the standard dashboard/ }).click() // leave it tidy for the next run
    await saved(page)
  })

  test('zooming out shrinks the dashboard, dragging still lands on the right cell, and zoom is not saved with the layout', async ({ page, isMobile }) => {
    test.skip(isMobile, 'zoom is for wide screens')
    await openStudio(page)
    const title = 'Sentiment by customer segment'
    const before = await box(page, title)

    await page.getByRole('button', { name: 'Zoom out' }).click() // 90%
    await page.getByRole('button', { name: 'Zoom out' }).click() // 80%
    await page.getByRole('button', { name: 'Zoom out' }).click() // 67%
    await expect(page.getByRole('group', { name: 'Zoom the dashboard' }).getByText('67%')).toBeVisible()
    await page.waitForTimeout(400)
    const zoomed = await box(page, title)
    expect(zoomed.w / before.w, 'the tile is drawn about two thirds the size').toBeGreaterThan(0.6)
    expect(zoomed.w / before.w).toBeLessThan(0.74)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scrolling').toBeLessThanOrEqual(page.viewportSize()!.width)
    await page.screenshot({ path: 'test-results/insights-7-zoomed.png', fullPage: true })

    // Zooming alone changes nothing that is saved.
    await expect(page.getByText('All changes saved')).toBeVisible()

    // Drag it by its grip to the other column and down, at 67%: it must follow the mouse and land on a cell.
    const grip = tile(page, title).locator('.tile-drag')
    await grip.scrollIntoViewIfNeeded()
    const g = (await grip.boundingBox())!
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
    await page.mouse.down()
    await page.mouse.move(g.x + g.width / 2 + 30, g.y + g.height / 2 + 60, { steps: 8 })
    await page.mouse.move(g.x + g.width / 2 + 300, g.y + g.height / 2 + 200, { steps: 16 })
    await page.mouse.up()
    await page.waitForTimeout(400)
    const dragged = await box(page, title)
    expect(Math.abs(dragged.x - zoomed.x) + Math.abs(dragged.y - zoomed.y), 'the tile moved').toBeGreaterThan(80)
    await saved(page)

    // After a reload the layout is the same one, and the zoom is still this person's own.
    await page.reload()
    await expect(tile(page, title)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('group', { name: 'Zoom the dashboard' }).getByText('67%')).toBeVisible()
    await page.getByRole('button', { name: /Reset to 100%/ }).click()
    await page.waitForTimeout(400)
    const normal = await box(page, title)
    expect(Math.abs(normal.w - before.w), 'back to normal size').toBeLessThan(4)
    expect(`${normal.x},${normal.y}`, 'the tile stayed where it was dragged').not.toBe(`${before.x},${before.y}`)
    await page.getByRole('button', { name: /Back to the standard dashboard/ }).click() // leave it tidy for the next run
    await saved(page)
  })

  test('on a phone the tile menu moves and resizes, and that is kept too', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'the one-column layout is for phones')
    await openStudio(page)
    const title = 'Themes by weighted pain points'
    const order = async () => (await page.getByRole('region').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))))
    const before = await order()
    const startAt = before.indexOf(title)

    await page.getByRole('button', { name: `Options for ${title}` }).click()
    await page.getByRole('menuitem', { name: 'Move down' }).click()
    await page.getByRole('button', { name: `Options for ${title}` }).click()
    await page.getByRole('menuitem', { name: 'Taller' }).click()
    expect((await order()).indexOf(title)).toBe(startAt + 1)
    await page.screenshot({ path: 'test-results/insights-5-phone-arranged.png' })
    await saved(page)
    await page.reload()
    await expect(tile(page, title)).toBeVisible({ timeout: 30_000 })
    expect((await order()).indexOf(title)).toBe(startAt + 1) // still moved
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
    await page.getByRole('button', { name: /Back to the standard dashboard/ }).click()
    await saved(page)
  })

  test('a chart can be asked for in words and lands at the top', async ({ page }) => {
    test.setTimeout(150_000)
    await openStudio(page)
    // The model is live, so it may occasionally decline a perfectly good request: ask again once.
    const asked = page.getByText(/You asked: “Sentiment by segment/)
    for (let attempt = 0; attempt < 2 && !(await asked.isVisible()); attempt++) {
      await page.getByRole('button', { name: 'Sentiment by segment as a stacked bar' }).click()
      await expect(asked.or(page.getByRole('alert'))).toBeVisible({ timeout: 90_000 })
    }
    await expect(asked).toBeVisible()
    // The first region is the ask bar; the new chart is the very next one, above the matrix.
    await expect(page.getByRole('region').nth(1).getByText(/You asked: “Sentiment by segment/)).toBeVisible()
    await page.screenshot({ path: 'test-results/insights-6-asked.png' })
    await saved(page)
    await page.getByRole('button', { name: /Back to the standard dashboard/ }).click()
    await saved(page)
  })
})
