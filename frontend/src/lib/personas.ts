import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/schema'
import { api, unwrap, unwrapEmpty } from './api'

export type Persona = components['schemas']['PersonaOut']
export type GeneratedPersonas = components['schemas']['GeneratedPersonasOut']

const key = (campaignId: string | null | undefined) => ['personas', campaignId] as const

export function usePersonas(campaignId: string | null | undefined) {
  return useQuery({
    queryKey: key(campaignId),
    enabled: !!campaignId,
    queryFn: () => unwrap(api.GET('/api/v1/campaigns/{campaign_id}/personas', { params: { path: { campaign_id: campaignId! } } })),
  })
}

/** Write a persona for every segment with enough insights, or only for the given segments. Hand-written personas are left alone by the server. */
export function useGeneratePersonas(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (segmentIds?: string[]) =>
      unwrap(api.POST('/api/v1/campaigns/{campaign_id}/personas/generate', { params: { path: { campaign_id: campaignId } }, body: segmentIds ? { segment_ids: segmentIds } : {} })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(campaignId) }),
  })
}

export function useCreatePersona(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (persona: { name: string; description: string; segment_id: string | null }) =>
      unwrap(api.POST('/api/v1/campaigns/{campaign_id}/personas', { params: { path: { campaign_id: campaignId } }, body: persona })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(campaignId) }),
  })
}

export function useUpdatePersona(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; description?: string } }) =>
      unwrap(api.PATCH('/api/v1/personas/{persona_id}', { params: { path: { persona_id: id } }, body: patch })),
    onSuccess: (saved) => queryClient.setQueryData<Persona[]>(key(campaignId), (list) => list?.map((p) => (p.id === saved.id ? saved : p))),
  })
}

export function useDeletePersona(campaignId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrapEmpty(api.DELETE('/api/v1/personas/{persona_id}', { params: { path: { persona_id: id } } })),
    onSuccess: (_void, id) => queryClient.setQueryData<Persona[]>(key(campaignId), (list) => list?.filter((p) => p.id !== id)),
  })
}

/** How many pain points the segment has gained since a generated persona was written; 0 for one written by hand or up to date. */
export function newSinceWritten(persona: Persona): number {
  const a = persona.attributes
  if (!a.generated || !persona.segment_id || a.insight_count == null || persona.current_insight_count == null) return 0
  return Math.max(0, persona.current_insight_count - a.insight_count)
}

/** The fields of a persona that differ from an edit; null when nothing changed. */
export function personaPatch(persona: Persona, edit: { name: string; description: string }): { name?: string; description?: string } | null {
  const patch: { name?: string; description?: string } = {}
  if (edit.name.trim() !== persona.name) patch.name = edit.name.trim()
  if (edit.description.trim() !== persona.description) patch.description = edit.description.trim()
  return Object.keys(patch).length ? patch : null
}

/** The sentence that says what a generation did, e.g. "Wrote 2 personas. 1 segment was skipped." */
export function generationSummary(result: GeneratedPersonas): string {
  const wrote = result.personas.length
  const parts = [wrote === 0 ? 'No personas were written.' : `Wrote ${wrote} ${wrote === 1 ? 'persona' : 'personas'}.`]
  if (result.skipped.length) parts.push(`${result.skipped.length} ${result.skipped.length === 1 ? 'segment was' : 'segments were'} skipped.`)
  if (result.failed.length) parts.push(`${result.failed.length} could not be written.`)
  return parts.join(' ')
}

/** A persona section only exists when it has something in it. */
export const SECTIONS = [
  { key: 'goals', label: 'Goals' },
  { key: 'frustrations', label: 'Frustrations' },
  { key: 'behaviours', label: 'Behaviours' },
  { key: 'typical_use_cases', label: 'Typical use cases' },
] as const
