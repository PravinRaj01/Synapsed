import { MarkerType } from '@xyflow/react'

/** How a connection is drawn: grey normally, and moving in the accent colour while data flows into the node it points at. */
export function edgeLook(feeding: boolean) {
  const colour = feeding ? 'var(--accent)' : 'var(--muted)'
  return { animated: feeding, markerEnd: { type: MarkerType.ArrowClosed, color: colour }, style: { strokeWidth: 2, stroke: colour } }
}
