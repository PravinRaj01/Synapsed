import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { SharedDashboard } from './shares'

const WIDTH = 960 // px: a comfortable chart width, scaled to the A4 page by the PDF

/** Wait for the charts to measure their box and draw. */
const settle = async () => {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await new Promise((resolve) => setTimeout(resolve, 600))
}

/**
 * Save a Studio dashboard as an A4 PDF. The charts are drawn one under the other in a box off the screen, whatever the
 * zoom or arrangement on screen, so the page looks the same each time and a block is never cut across two pages. The
 * drawing code and the PDF libraries are fetched here, on click.
 */
export async function saveDashboardPdf(data: SharedDashboard, filename: string): Promise<void> {
  const [{ DashboardSnapshot }, { savePdf }] = await Promise.all([import('@/components/insights/DashboardSnapshot'), import('./executive')])
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${WIDTH}px;pointer-events:none`
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    root.render(createElement(DashboardSnapshot, { data, wide: false, stack: true }))
    await settle()
    await savePdf(host, filename)
  } finally {
    root.unmount()
    host.remove()
  }
}
