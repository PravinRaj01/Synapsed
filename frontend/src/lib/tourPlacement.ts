export type Box = { top: number; left: number; width: number; height: number }
export type Size = { width: number; height: number }
export type Side = 'right' | 'below' | 'above' | 'left' | 'middle'

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

/**
 * Where the tour card goes. Next to a target in the side panel (the left quarter of the screen) it prefers the right;
 * for anything else, below, then above, then to the sides. If nothing fits, or there is no target, it sits near the
 * middle. The card always stays `edge` pixels inside the screen.
 */
export function placeCard(box: Box | null, card: Size, view: Size, { gap = 12, edge = 16, ring = 6 } = {}): { top: number; left: number; side: Side } {
  const middle = { top: Math.max(edge, (view.height - card.height) / 3), left: Math.max(edge, (view.width - card.width) / 2), side: 'middle' as const }
  if (!box) return middle

  const centreX = box.left + box.width / 2 - card.width / 2
  const centreY = box.top + box.height / 2 - card.height / 2
  const tries: Record<Exclude<Side, 'middle'>, { top: number; left: number; fits: boolean }> = {
    right: { left: box.left + box.width + ring + gap, top: clamp(centreY, edge, view.height - card.height - edge), fits: box.left + box.width + ring + gap + card.width + edge <= view.width },
    below: { top: box.top + box.height + ring + gap, left: clamp(centreX, edge, view.width - card.width - edge), fits: box.top + box.height + ring + gap + card.height + edge <= view.height },
    above: { top: box.top - ring - gap - card.height, left: clamp(centreX, edge, view.width - card.width - edge), fits: box.top - ring - gap - card.height >= edge },
    left: { left: box.left - ring - gap - card.width, top: clamp(centreY, edge, view.height - card.height - edge), fits: box.left - ring - gap - card.width >= edge },
  }
  const inSidePanel = box.left + box.width < view.width * 0.25
  const order: Exclude<Side, 'middle'>[] = inSidePanel ? ['right', 'below', 'above', 'left'] : ['below', 'above', 'right', 'left']
  const side = order.find((s) => tries[s].fits)
  return side ? { top: tries[side].top, left: tries[side].left, side } : middle
}
