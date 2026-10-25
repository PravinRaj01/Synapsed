import { expect, test, type Page } from '@playwright/test'

// Needs a signed-in account whose active campaign has been analysed and has customer segments (the demo sandbox is enough).
const email = process.env.E2E_EMAIL
const password = process.env.E2E_PASSWORD

async function openPersonas(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email!)
  await page.getByLabel('Password').fill(password!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 })
  await page.getByRole('link', { name: 'Roadmap', exact: true }).click()
  await page.getByRole('tab', { name: 'Personas' }).click()
  await expect(page).toHaveURL(/\/roadmap\?tab=personas$/)
  await expect(page.getByRole('button', { name: /Generate personas|Generate again/ })).toBeVisible({ timeout: 30_000 })
}

test.describe('personas', () => {
  test.skip(!email || !password, 'E2E_EMAIL and E2E_PASSWORD are not set')

  test('generate personas from the evidence, open a quote, add one by hand, edit it and delete it', async ({ page, isMobile }, testInfo) => {
    test.setTimeout(240_000)
    await openPersonas(page)

    // A live model writes a persona for each segment with enough insights.
    await page.getByRole('button', { name: /Generate personas|Generate again/ }).click()
    await expect(page.getByText(/Writing a persona for each segment/)).toBeVisible()
    await expect(page.getByText(/Writing a persona for each segment/)).toBeHidden({ timeout: 180_000 })
    const cards = page.getByRole('article', { name: /^Persona: / })
    await expect(cards.first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generate again' })).toBeVisible()
    await page.screenshot({ path: `test-results/personas${isMobile ? '-phone' : ''}.png`, fullPage: true })

    // A quote leads to its source.
    const quoted = cards.filter({ has: page.getByText('In their own words') }).first()
    await quoted.getByRole('button').filter({ hasNotText: /^(Edit|Delete)/ }).last().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')

    // By hand: add, rename, delete.
    const tag = testInfo.project.name // the projects share one account, so each uses its own name
    await page.getByRole('button', { name: /Add by hand/ }).click()
    const form = page.getByLabel('Add a persona')
    await form.getByLabel('Name', { exact: false }).fill(`The Night Cleaner ${tag}`)
    await form.getByLabel('Description').fill('Cleans the bins before the shop opens.')
    await form.getByRole('button', { name: 'Add persona' }).click()
    await expect(page.getByText('Persona added.')).toBeVisible()
    const mine = page.getByRole('article', { name: `Persona: The Night Cleaner ${tag}` })
    await expect(mine).toBeVisible()
    await expect(mine.getByText('Added by hand')).toBeVisible()

    await mine.getByRole('button', { name: `Edit The Night Cleaner ${tag}` }).click()
    await mine.getByLabel('Persona name').fill(`The Dawn Cleaner ${tag}`)
    await mine.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('article', { name: `Persona: The Dawn Cleaner ${tag}` })).toBeVisible()

    // It survives a reload, then goes.
    await page.reload()
    const renamed = page.getByRole('article', { name: `Persona: The Dawn Cleaner ${tag}` })
    await expect(renamed).toBeVisible({ timeout: 30_000 })
    await renamed.getByRole('button', { name: `Delete The Dawn Cleaner ${tag}` }).click()
    await renamed.getByRole('button', { name: 'Yes, delete' }).click()
    await expect(page.getByText('Persona deleted.')).toBeVisible()
    await expect(renamed).toHaveCount(0)
  })
})
