import type { QueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap } from './api'
import { CanvasConflict, saveCanvas, type DashboardDoc } from './canvases'
import { defaultDashboard, MAX_TILES, toDoc, type Doc } from './dashboard'

type CanvasOut = components['schemas']['CanvasOut']
const MAIN = 'Main' // the campaign's dashboard, the one the Insights Studio opens

export type AddResult = { added: boolean; reason?: 'full' }

/**
 * Change the campaign's saved dashboard from outside the Insights Studio (a chart or forecast made in the builder). It
 * works on what is saved now, not on a copy: a campaign with no saved dashboard starts from the standard one, so adding
 * a tile never replaces the standard charts with a single tile. If someone saved at the same moment it tries once more
 * on their version. A dashboard already at its limit is left alone and the result says so.
 */
export async function changeDashboard(queryClient: QueryClient, campaignId: string, change: (doc: Doc) => Doc): Promise<AddResult> {
  const path = { path: { campaign_id: campaignId } }
  for (let attempt = 0; attempt < 2; attempt++) {
    const list = await unwrap(api.GET('/api/v1/campaigns/{campaign_id}/canvases', { params: { ...path, query: { kind: 'dashboard' } } }))
    const chosen = list.find((c) => c.name === MAIN) ?? list[0]
    let canvas: CanvasOut | null = null
    let base: Doc
    if (chosen) {
      canvas = await unwrap(api.GET('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: chosen.id } } }))
      base = toDoc(canvas.doc as unknown as DashboardDoc)
    } else {
      const [presets, matrix] = await Promise.all([
        unwrap(api.GET('/api/v1/campaigns/{campaign_id}/charts/presets', { params: path })),
        unwrap(api.GET('/api/v1/campaigns/{campaign_id}/opportunity-matrix', { params: path })),
      ])
      base = defaultDashboard(presets, matrix.points.length > 0)
    }
    if (base.tiles.length >= MAX_TILES) return { added: false, reason: 'full' }
    const next = change(base)
    try {
      const saved = canvas
        ? await saveCanvas(canvas.id, { doc: next as DashboardDoc, version: canvas.version })
        : await unwrap(api.POST('/api/v1/campaigns/{campaign_id}/canvases', { params: path, body: { kind: 'dashboard', name: MAIN, doc: next as unknown as Record<string, unknown> } }))
      queryClient.setQueryData(['canvas', saved.id], saved) // the Studio holds a saved dashboard until told otherwise (see useCanvas)
      await queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
      return { added: true }
    } catch (e) {
      if (!(e instanceof CanvasConflict)) throw e // someone saved first: look again and apply the change to theirs
    }
  }
  throw new Error('The dashboard was changed by someone else while this was being added. Try again.')
}
