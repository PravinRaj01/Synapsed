import type { QueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { pickCanvas, remembered } from './activeCanvas'
import { api, unwrap } from './api'
import { CanvasConflict, saveCanvas, type DashboardDoc, type WorkflowDoc } from './canvases'
import { defaultDashboard, MAX_TILES, toDoc, type Doc } from './dashboard'
import { toDoc as toWorkflowDoc, type Doc as WorkflowDocState } from './workflow/registry'
import { STARTER } from './workflow/starter'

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
    const chosen = pickCanvas(list, null, remembered(campaignId, 'dashboard')) // the one last opened here, else Main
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

const MAIN_WORKFLOW = 'Main' // the campaign's workflow, the one the builder opens

/**
 * Change the campaign's saved workflow from outside the builder (a chart sent over from the Insights Studio), the way
 * changeDashboard does for the dashboard: on what is saved now, starting from the builder's starter when nothing is saved,
 * with one more try on someone else's version if they saved at the same moment. `change` says whether it could add anything.
 */
export async function changeWorkflow(queryClient: QueryClient, campaignId: string, change: (doc: WorkflowDocState) => { doc: WorkflowDocState; added: boolean }): Promise<AddResult> {
  const path = { path: { campaign_id: campaignId } }
  for (let attempt = 0; attempt < 2; attempt++) {
    const list = await unwrap(api.GET('/api/v1/campaigns/{campaign_id}/canvases', { params: { ...path, query: { kind: 'workflow' } } }))
    const chosen = pickCanvas(list, null, remembered(campaignId, 'workflow')) // the one last opened here, else Main
    let canvas: CanvasOut | null = null
    let base: WorkflowDocState = STARTER
    if (chosen) {
      canvas = await unwrap(api.GET('/api/v1/canvases/{canvas_id}', { params: { path: { canvas_id: chosen.id } } }))
      base = toWorkflowDoc(canvas.doc as unknown as WorkflowDoc)
    }
    const result = change(base)
    if (!result.added) return { added: false, reason: 'full' }
    try {
      const saved = canvas
        ? await saveCanvas(canvas.id, { doc: result.doc as WorkflowDoc, version: canvas.version })
        : await unwrap(api.POST('/api/v1/campaigns/{campaign_id}/canvases', { params: path, body: { kind: 'workflow', name: MAIN_WORKFLOW, doc: result.doc as unknown as Record<string, unknown> } }))
      queryClient.setQueryData(['canvas', saved.id], saved) // the builder holds a saved workflow until told otherwise (see useCanvas)
      await queryClient.invalidateQueries({ queryKey: ['canvases', campaignId] })
      return { added: true }
    } catch (e) {
      if (!(e instanceof CanvasConflict)) throw e // someone saved first: look again and apply the change to theirs
    }
  }
  throw new Error('The workflow was changed by someone else while this was being added. Try again.')
}
