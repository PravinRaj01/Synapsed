import { goTo } from './helpers/nav.js'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

// Needs a signed-in owner or PM whose active campaign has been analysed (the demo sandbox is enough).
const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

test.describe('insights studio', () => {
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  async function openStudio(page: Page) {
    await page.goto('/login')
    await page.getByLabel('Email').fill(email!)
    await page.getByLabel('Password', { exact: true }).fill(password!)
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

  test('dashboards open as tabs, with versions, and a copy goes out as a file and comes back in', async ({ page, isMobile }, testInfo) => {
    test.skip(isMobile, 'a phone picks the dashboard from a list; the tab bar is covered by its unit tests')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await openStudio(page)
    const name = `E2E tabs ${Date.now()}`
    const dialog = page.getByRole('dialog')
    const tabs = page.getByRole('tablist', { name: 'Saved dashboards' }) // the charts have Chart / Table tabs of their own
    const open = () => tabs.getByRole('tab', { selected: true })
    const aboutOpen = async (item: RegExp) => {
      await page.getByRole('button', { name: /^About “/ }).click()
      await page.getByRole('menuitem', { name: item }).click()
    }

    try {
    // A new blank dashboard opens as its own tab, kept in the address.
    await page.getByRole('button', { name: 'Add a dashboard' }).click()
    await page.getByRole('menuitem', { name: /New blank dashboard/ }).click()
    await dialog.getByRole('textbox').fill(name)
    await dialog.getByRole('button', { name: 'Create the dashboard' }).click()
    await expect(open()).toHaveText(name)
    await expect(page).toHaveURL(/[?&]canvas=/)
    await expect(page.getByText('The dashboard is empty')).toBeVisible()

    // A version is kept on purpose, and keeping the same thing again adds nothing.
    await aboutOpen(/Versions/)
    const drawer = page.getByRole('dialog', { name: /^Versions of / })
    await drawer.getByLabel('Label (optional)').fill('Blank start')
    await drawer.getByRole('button', { name: 'Save this version' }).click()
    await expect(drawer.getByRole('listitem')).toHaveCount(1)
    await drawer.getByRole('button', { name: 'Save this version' }).click()
    await expect(page.getByText(/Nothing has changed since version 1/)).toBeVisible()
    await expect(drawer.getByRole('listitem')).toHaveCount(1)
    await page.keyboard.press('Escape')

    // Going back to the standard dashboard keeps the blank one as a version first, and the tab survives a reload.
    await page.getByRole('button', { name: /Back to the standard dashboard/ }).click()
    await expect(page.getByRole('region', { name: 'Opportunity matrix' })).toBeVisible({ timeout: 30_000 })
    await saved(page)
    await page.reload()
    await expect(open()).toHaveText(name)
    await expect(page.getByRole('region', { name: 'Opportunity matrix' })).toBeVisible({ timeout: 30_000 })

    // A copy is its own tab, and it exports as a .synds file.
    await aboutOpen(/Make a copy/)
    await dialog.getByRole('button', { name: 'Make the copy' }).click()
    await expect(open()).toHaveText(`${name} (copy)`)
    const [download] = await Promise.all([page.waitForEvent('download'), (async () => {
      await aboutOpen(/Export as a file/)
    })()])
    expect(download.suggestedFilename()).toMatch(/\.synds$/)
    const file = testInfo.outputPath(download.suggestedFilename())
    await download.saveAs(file)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ format: 'synapsed.dashboard', format_version: 1 })

    // The file comes back in as a new tab, and says what matched.
    await page.getByRole('button', { name: 'Add a dashboard' }).click()
    await page.getByRole('menuitem', { name: /Import a file/ }).click()
    await dialog.locator('input[type=file]').setInputFiles(file)
    await expect(dialog.getByText(/Step 2 of 3/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Import as a new dashboard' }).click()
    await expect(dialog.getByText(/Step 3 of 3/)).toBeVisible()
    await expect(dialog.getByText(/Added as/)).toBeVisible()
    await dialog.getByRole('button', { name: /^Open / }).click()
    await expect(open()).toHaveText(`${name} (copy) (2)`)

    expect(errors).toEqual([])
    } finally {
      // Clean up whatever this test made, even if a step failed (each delete asks first).
      for (let left = tabs.getByRole('tab', { name: name }); (await left.count()) > 0; left = tabs.getByRole('tab', { name: name })) {
        await left.last().click()
        await aboutOpen(/Delete/)
        await dialog.getByRole('button', { name: 'Delete the dashboard' }).click()
        await expect(dialog).toHaveCount(0)
      }
    }
  })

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

  test('zooming out makes every tile smaller and fills the width, rearranging still works, and zoom is never saved', async ({ page, isMobile }) => {
    test.skip(isMobile, 'zoom is for wide screens')
    await openStudio(page)
    const title = 'Sentiment by customer segment'
    const before = await box(page, title)
    const pageBefore = await page.evaluate(() => document.documentElement.scrollHeight)

    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom out' }).click() // 90%, 80%, 67%
    await expect(page.getByRole('group', { name: 'Zoom the dashboard' }).getByText('67%')).toBeVisible()
    await page.waitForTimeout(500)
    const zoomed = await box(page, title)
    expect(zoomed.w / before.w, 'the tile is about two thirds the width').toBeGreaterThan(0.6)
    expect(zoomed.w / before.w).toBeLessThan(0.74)
    expect(zoomed.h / before.h, 'and shorter, though by less').toBeGreaterThan(0.72)
    expect(zoomed.h / before.h).toBeLessThan(0.92)
    expect(await page.evaluate(() => document.documentElement.scrollHeight), 'the page is shorter, so more fits on screen').toBeLessThan(pageBefore)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scrolling').toBeLessThanOrEqual(page.viewportSize()!.width)

    // The tiles fill the width, with no margin left at either side.
    const extent = await page.locator('.react-grid-layout').evaluate((grid) => {
      const edge = grid.getBoundingClientRect()
      const tiles = [...grid.querySelectorAll('.react-grid-item')].map((t) => t.getBoundingClientRect())
      return { left: edge.left, right: edge.right, first: Math.min(...tiles.map((t) => t.left)), last: Math.max(...tiles.map((t) => t.right)) }
    })
    expect(extent.first - extent.left, 'nothing is pushed in from the left').toBeLessThan(3)
    expect(extent.right - extent.last, 'nor from the right').toBeLessThan(3)
    await expect(tile(page, title).locator('.tile-drag')).toBeVisible() // rearranging is available at every zoom
    await page.screenshot({ path: 'test-results/insights-7-zoomed.png', fullPage: true })

    // Zooming alone saves nothing.
    await expect(page.getByText('All changes saved')).toBeVisible()

    // Drag a tile to the very front at 67%: it must follow the mouse and be saved as the first tile.
    const first = (await tile(page, 'Opportunity matrix').boundingBox())!
    const grip = tile(page, title).locator('.tile-drag')
    await grip.scrollIntoViewIfNeeded()
    const g = (await grip.boundingBox())!
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
    await page.mouse.down()
    await page.mouse.move(g.x + g.width / 2 - 40, g.y + g.height / 2 - 40, { steps: 8 })
    const top = (await tile(page, 'Opportunity matrix').boundingBox())!
    await page.mouse.move(top.x + 20, top.y + 12, { steps: 25 })
    await page.mouse.up()
    await page.waitForTimeout(500)
    await saved(page)
    void first

    // After a reload it is still this person's zoom; back at 100% the dragged tile reads first.
    await page.reload()
    await expect(tile(page, title)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('group', { name: 'Zoom the dashboard' }).getByText('67%')).toBeVisible()
    await page.getByRole('button', { name: /Reset to 100%/ }).click()
    await page.waitForTimeout(500)
    const normal = await box(page, title)
    const matrix = await box(page, 'Opportunity matrix')
    expect(Math.abs(normal.w - before.w) + Math.abs(normal.h - before.h), 'tiles keep their sizes').toBeLessThan(60)
    expect(normal.y <= matrix.y, 'the tile dragged to the front now reads before the matrix').toBe(true)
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

    // An open menu hides the rest of the page from the accessibility tree while it fades out, so wait for it to close before reading the regions.
    await page.getByRole('button', { name: `Options for ${title}` }).click()
    await page.getByRole('menuitem', { name: 'Move down' }).click()
    await expect(page.getByRole('menu')).toBeHidden()
    await page.getByRole('button', { name: `Options for ${title}` }).click()
    await page.getByRole('menuitem', { name: 'Taller' }).click()
    await expect(page.getByRole('menu')).toBeHidden()
    await expect.poll(async () => (await order()).indexOf(title)).toBe(startAt + 1)
    await page.screenshot({ path: 'test-results/insights-5-phone-arranged.png' })
    await saved(page)
    await page.reload()
    await expect(tile(page, title)).toBeVisible({ timeout: 30_000 })
    await expect.poll(async () => (await order()).indexOf(title)).toBe(startAt + 1) // still moved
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
      await expect(page.getByLabel('Describe the chart you want')).toHaveValue('Sentiment by segment as a stacked bar') // a suggestion fills the box...
      await page.getByRole('button', { name: 'Make chart' }).click() // ...and is sent when asked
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
