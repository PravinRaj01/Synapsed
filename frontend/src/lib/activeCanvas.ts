import { useCallback } from 'react'
import { useSearchParams } from 'react-router'
import type { CanvasKind } from './canvases'

const MAIN = 'Main' // the name a campaign's first saved dashboard or workflow gets

const storeKey = (campaignId: string, kind: CanvasKind) => `synapsed-canvas:${kind}:${campaignId}`

/** The canvas this browser opened last in a campaign. Only a convenience: storage can be missing or blocked. */
export function remembered(campaignId: string, kind: CanvasKind): string | null {
  try {
    return localStorage.getItem(storeKey(campaignId, kind))
  } catch {
    return null
  }
}

export function remember(campaignId: string, kind: CanvasKind, id: string | null): void {
  try {
    if (id) localStorage.setItem(storeKey(campaignId, kind), id)
    else localStorage.removeItem(storeKey(campaignId, kind))
  } catch {
    /* the choice just is not remembered */
  }
}

/** The canvas to open: the one asked for, else the last one opened here, else the one called Main, else the first in the list. */
export function pickCanvas<T extends { id: string; name: string }>(list: T[] | undefined, wanted?: string | null, last?: string | null): T | undefined {
  if (!list?.length) return undefined
  return list.find((c) => c.id === wanted) ?? list.find((c) => c.id === last) ?? list.find((c) => c.name === MAIN) ?? list[0]
}

/**
 * Which canvas the page asks for: `?canvas=<id>` in the address, so a tab can be linked to and survives a reload.
 * Choosing one also remembers it for next time. Passing null goes back to the default pick.
 */
export function useWantedCanvas(campaignId: string, kind: CanvasKind): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams()
  const wanted = params.get('canvas')
  const choose = useCallback(
    (id: string | null) => {
      remember(campaignId, kind, id)
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (id) next.set('canvas', id)
          else next.delete('canvas')
          return next
        },
        { replace: true },
      )
    },
    [campaignId, kind, setParams],
  )
  return [wanted, choose]
}
