import { goTo } from './helpers/nav.js'
import { expect, test, type Page } from '@playwright/test'

// Needs a signed-in owner or PM whose active campaign exists (no analysis is run here).
const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

test.describe('laboratory workflow builder', () => {
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  async function open(page: Page) {
    await page.goto('/login')
    await page.getByLabel('Email').fill(email!)
    await page.getByLabel('Password', { exact: true }).fill(password!)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 })
    await goTo(page, 'Laboratory', 'Workflow builder')
    await expect(page).toHaveURL(/\/laboratory\/builder$/)
    // An earlier run may have left its own workflow saved: begin from the starter.
    const again = page.getByRole('button', { name: 'Start again' })
    await expect(again).toBeVisible({ timeout: 30_000 })
    await again.click()
    await saved(page)
  }
  const saved = (page: Page) => expect(page.getByText('All changes saved')).toBeVisible({ timeout: 15_000 })
  const node = (page: Page, kind: string) => page.getByLabel(`${kind} node`)
  const edges = (page: Page) => page.locator('.react-flow__edge')
  const dragHandle = async (page: Page, from: string, to: string) => {
    const a = (await page.getByLabel(from).boundingBox())!
    const b = (await page.getByLabel(to).boundingBox())!
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 })
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 })
    await page.mouse.up()
  }

  test('a second workflow is its own tab, and Start again keeps a version of the one it replaces', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone picks the workflow from a list; the tab bar is covered by its unit tests')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await open(page)
    const name = `E2E tabs ${Date.now()}`
    const dialog = page.getByRole('dialog')
    const tabs = page.getByRole('tablist', { name: 'Saved workflows' })
    const aboutOpen = async (item: RegExp) => {
      await page.getByRole('button', { name: /^About “/ }).click()
      await page.getByRole('menuitem', { name: item }).click()
    }

    try {
    await page.getByRole('button', { name: 'Add a workflow' }).click()
    await page.getByRole('menuitem', { name: /New blank workflow/ }).click()
    await dialog.getByRole('textbox').fill(name)
    await dialog.getByRole('button', { name: 'Create the workflow' }).click()
    await expect(tabs.getByRole('tab', { selected: true })).toHaveText(name)
    await expect(page).toHaveURL(/[?&]canvas=/)
    await expect(node(page, 'Source')).toBeVisible()

    // Starting again keeps what was there as a version first.
    await page.getByRole('button', { name: 'Start again' }).click()
    await saved(page)
    await aboutOpen(/Versions/)
    const drawer = page.getByRole('dialog', { name: /^Versions of / })
    await expect(drawer.getByText('Before starting again')).toBeVisible()
    await page.keyboard.press('Escape')

    // It exports as a .synfl file.
    const [download] = await Promise.all([page.waitForEvent('download'), (async () => {
      await aboutOpen(/Export as a file/)
    })()])
    expect(download.suggestedFilename()).toMatch(/\.synfl$/)

    expect(errors).toEqual([])
    } finally {
      // Clean up what this test made, even if a step failed.
      for (let left = tabs.getByRole('tab', { name }); (await left.count()) > 0; left = tabs.getByRole('tab', { name })) {
        await left.last().click()
        await aboutOpen(/Delete/)
        await dialog.getByRole('button', { name: 'Delete the workflow' }).click()
        await expect(dialog).toHaveCount(0)
      }
    }
  })

  test('the builder fills the page, with the starter workflow ready', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone gets the list')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await open(page)
    const canvas = page.getByRole('group', { name: 'Workflow canvas' })
    await expect(canvas).toBeVisible()
    const box = (await canvas.boundingBox())!
    const view = page.viewportSize()!
    expect(box.height, 'the canvas runs to the bottom of the window').toBeGreaterThan(view.height - 100)
    expect(box.width, 'and almost the whole width: only the icon rail sits beside it').toBeGreaterThan(view.width - 100)
    for (const kind of ['Source', 'Analyse', 'Themes', 'Roadmap', 'Chart', 'Forecast']) await expect(node(page, kind)).toBeVisible()
    await expect(edges(page)).toHaveCount(5)
    await expect(page.getByText('No problems')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollHeight), 'the page itself does not scroll').toBeLessThanOrEqual(view.height)
    await page.screenshot({ path: 'test-results/builder-1-starter.png' })
    expect(errors).toEqual([])
  })

  test('nodes can be added, wired, refused when wrong, set, deleted, and it is all still there after a reload', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone gets the list')
    await open(page)

    // Add a Filter from the palette: it appears selected, with its settings open and a problem flagged (nothing feeds it).
    await page.getByRole('button', { name: 'Add Filter' }).click()
    await page.waitForTimeout(600) // the view may glide to the new node
    await page.getByRole('button', { name: 'Fit the workflow in view' }).click() // so the Source is on screen too
    await page.waitForTimeout(500)
    await expect(node(page, 'Filter')).toBeVisible()
    const settings = page.getByRole('complementary', { name: 'Filter settings' })
    await expect(settings).toBeVisible()
    await expect(settings.getByText(/Filter needs an input/)).toBeVisible()

    // Wire it up by dragging from the Source's output to the Filter's input.
    await dragHandle(page, 'Source output', 'Filter input')
    await expect(edges(page)).toHaveCount(6)
    await expect(settings.getByText(/Filter needs an input/)).toBeHidden()

    // A wrong connection is refused and says why: themes cannot feed a forecast.
    await dragHandle(page, 'Themes output', 'Forecast input')
    await expect(edges(page)).toHaveCount(6)

    // Settings change what the node shows.
    await node(page, 'Themes').click()
    const themes = page.getByRole('complementary', { name: 'Themes settings' })
    await themes.getByLabel('How many themes').fill('5')
    await expect(node(page, 'Themes').getByText('Top 5 by business impact')).toBeVisible()
    await page.screenshot({ path: 'test-results/builder-2-edited.png' })

    // Delete the new Filter with the keyboard: its connection goes too.
    await node(page, 'Filter').click()
    await page.keyboard.press('Delete')
    await expect(node(page, 'Filter')).toHaveCount(0)
    await expect(edges(page)).toHaveCount(5)

    // It saved itself; a reload brings the same workflow back.
    await saved(page)
    await page.reload()
    await expect(node(page, 'Themes').getByText('Top 5 by business impact')).toBeVisible({ timeout: 30_000 })
    await expect(node(page, 'Filter')).toHaveCount(0)
    await expect(edges(page)).toHaveCount(5)
    await saved(page)
  })

  test('Run works through the workflow and shows each result inside its node', async ({ page, isMobile }) => {
    test.skip(isMobile, 'the phone list has its own run test')
    test.setTimeout(120_000)
    await open(page)
    await expect(node(page, 'Themes').getByText(/Top \d+ by business impact/)).toBeVisible()
    await page.getByRole('button', { name: /Run/ }).click()
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Run$/ })).toBeVisible({ timeout: 90_000 }) // back to Run when it has finished
    for (const kind of ['Source', 'Themes', 'Chart', 'Roadmap', 'Forecast']) await expect(node(page, kind).getByText('Done')).toBeVisible()
    await expect(node(page, 'Chart').locator('.recharts-wrapper')).toBeVisible()
    await expect(node(page, 'Themes').getByRole('list', { name: 'Ranked themes' })).toBeVisible()
    await expect(node(page, 'Forecast').getByText(/An estimate/)).toBeVisible()
    await page.screenshot({ path: 'test-results/builder-5-ran.png' })
    // The node's panel keeps a log of what it did.
    await node(page, 'Source').click()
    await expect(page.getByRole('complementary', { name: 'Source settings' }).getByRole('region', { name: 'Last run' })).toBeVisible()
  })

  test('a node can be dragged, and where it was left is kept', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone gets the list')
    await open(page)
    const before = (await node(page, 'Forecast').boundingBox())!
    await page.mouse.move(before.x + 40, before.y + 20)
    await page.mouse.down()
    await page.mouse.move(before.x + 120, before.y - 80, { steps: 10 })
    await page.mouse.up()
    const after = (await node(page, 'Forecast').boundingBox())!
    expect(after.x).not.toBe(before.x)
    await saved(page)
    await page.reload()
    await expect(node(page, 'Forecast')).toBeVisible({ timeout: 30_000 })
    const kept = (await node(page, 'Forecast').boundingBox())!
    expect(Math.abs(kept.x - after.x)).toBeLessThan(40) // the view refits on load, so compare roughly
    await page.getByRole('button', { name: 'Start again' }).click()
    await saved(page)
  })

  test('on a phone the workflow is a list: add, set, and keep', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'the list is for small screens')
    await open(page)
    const steps = page.getByRole('list', { name: 'Workflow steps' })
    await expect(steps.locator(':scope > li')).toHaveCount(6)
    await page.getByRole('button', { name: /^Run$/ }).click()
    await expect(page.getByRole('button', { name: /^Run$/ })).toBeVisible({ timeout: 90_000 })
    await expect(steps.getByText('Done').first()).toBeVisible()
    await expect(steps.getByRole('list', { name: 'Ranked themes' })).toBeVisible()
    await page.screenshot({ path: 'test-results/builder-3-phone-list.png', fullPage: true })

    await page.getByRole('button', { name: /Add a node/ }).click()
    await page.getByRole('menuitem', { name: 'Filter' }).click()
    const sheet = page.getByRole('dialog', { name: 'Filter' })
    await sheet.getByRole('combobox', { name: /Input from/ }).selectOption({ label: 'Source: All approved sources' })
    await sheet.getByRole('button', { name: 'Close settings' }).click()
    await expect(steps.locator(':scope > li')).toHaveCount(7)
    await page.screenshot({ path: 'test-results/builder-4-phone-added.png', fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)

    await saved(page)
    await page.reload()
    await expect(steps.locator(':scope > li')).toHaveCount(7, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Start again' }).click()
    await saved(page)
    await expect(steps.locator(':scope > li')).toHaveCount(6)
  })
})
