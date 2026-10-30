import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'

export type ExecutiveReport = components['schemas']['ExecutiveReportOut']
export type Quadrant = components['schemas']['MatrixItemOut']['quadrant']

export function useExecutiveReport(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: ['executive-report', campaignId],
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/executive-report', { params: { path: { campaign_id: campaignId! } } })),
  })
}

/** Rebuild the whole report now and write its summary again (owners and PMs). The new report replaces what is on screen. */
export function useRefreshExecutiveReport(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/executive-report/refresh', { params: { path: { campaign_id: campaignId } } })),
    onSuccess: (report) => queryClient.setQueryData(['executive-report', campaignId], report),
  })
}

/** The four quadrants. In the 2 x 2 grid impact runs up and ease runs right, so quick wins are top right. */
export const QUADRANT_HINT: Record<Quadrant, { label: string; hint: string }> = {
  big_bet: { label: 'Big bets', hint: 'High impact, harder to do' },
  quick_win: { label: 'Quick wins', hint: 'High impact, easy to do' },
  money_pit: { label: 'Money pits', hint: 'Low impact, harder to do' },
  fill_in: { label: 'Fill-ins', hint: 'Low impact, easy to do' },
}

export const ORDER: Quadrant[] = ['big_bet', 'quick_win', 'money_pit', 'fill_in'] // reading order of the 2 x 2 grid

/** The health colour: green from 75, amber from 50, red below. Same cut-offs as the server's labels. */
export function healthTone(score: number | null): 'positive' | 'warning' | 'negative' | 'neutral' {
  if (score === null) return 'neutral'
  return score >= 75 ? 'positive' : score >= 50 ? 'warning' : 'negative'
}

export type Placement = { page: number; y: number; scale: number }

/**
 * Where each block of the report goes on the PDF pages. Blocks are placed top to bottom with a gap; one that does not
 * fit in what is left of the page starts the next page, so a block is never cut in half. A block taller than a whole
 * page is shrunk to fit it. All sizes are in the same unit (millimetres for the PDF).
 */
export function placeBlocks(heights: number[], pageHeight: number, margin: number, gap: number): Placement[] {
  const room = pageHeight - 2 * margin
  const out: Placement[] = []
  let page = 0
  let y = 0
  for (const natural of heights) {
    const scale = natural > room ? room / natural : 1
    const h = natural * scale
    if (y > 0 && y + h > room) {
      page += 1
      y = 0
    }
    out.push({ page, y: margin + y, scale })
    y += h + gap
  }
  return out
}

const A4 = { width: 210, height: 297 }
const MARGIN = 10
const GAP = 4
const JPEG_QUALITY = 0.9 // a screenshot of text and flat colour: JPEG keeps the PDF to about a megabyte where PNG made it twenty

/**
 * Save the report as an A4 PDF. Each `[data-pdf-block]` inside `root` is drawn on its own and placed with placeBlocks.
 * The libraries are loaded here, on click, so they stay out of the page's own download. It is always drawn in the light
 * theme, because a PDF is read on white.
 */
export async function savePdf(root: HTMLElement, filename: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')])
  const blocks = [...root.querySelectorAll<HTMLElement>('[data-pdf-block]')]
  const width = A4.width - 2 * MARGIN
  const shots = await Promise.all(blocks.map((block) => html2canvas(block, { scale: 2, backgroundColor: '#ffffff', onclone: (doc) => { doc.documentElement.dataset.theme = 'light' } })))
  const heights = shots.map((shot) => (shot.height / shot.width) * width)
  const placed = placeBlocks(heights, A4.height, MARGIN, GAP)
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  placed.forEach((p, i) => {
    while (pdf.getNumberOfPages() <= p.page) pdf.addPage()
    pdf.setPage(p.page + 1)
    const w = width * p.scale
    pdf.addImage(shots[i].toDataURL('image/jpeg', JPEG_QUALITY), 'JPEG', MARGIN + (width - w) / 2, p.y, w, heights[i] * p.scale)
  })
  pdf.save(filename)
}

/** Create a Notion page from the report as it is now. Each send is a new page; the answer carries its address. */
export function useSendReportToNotion(campaignId: string) {
  return useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/campaigns/{campaign_id}/executive-report/notion', { params: { path: { campaign_id: campaignId } } })),
  })
}
