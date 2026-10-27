import type { Page } from '@playwright/test'

/**
 * Open a page from the side panel, or from the menu drawer on a phone. A section with sub-pages needs the sub-page
 * (for example `goTo(page, 'Roadmap', 'Insights Studio')`); a page without any is just `goTo(page, 'Chat')`.
 */
export async function goTo(page: Page, section: string, subPage?: string) {
  const menu = page.getByRole('button', { name: 'Open menu' })
  if (await menu.isVisible()) await menu.click() // under the desktop breakpoint the panel is a drawer
  const nav = page.getByRole('navigation', { name: 'Main' })
  const heading = nav.getByRole('button', { name: section, exact: true })
  if ((await heading.count()) === 0) {
    await nav.getByRole('link', { name: section, exact: true }).click()
    return
  }
  if ((await heading.getAttribute('aria-expanded')) !== 'true') await heading.click()
  if (subPage) await nav.getByRole('link', { name: subPage, exact: true }).click()
}
