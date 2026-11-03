import { useState } from 'react'
import { Board } from '@/components/board/Board'
import { SAMPLE } from '@/landing/sample'
import { withHorizon } from '@/lib/board'

const nothing = () => {}

/** The roadmap board with the same drag and Move to menu as the app, on a copy that lives only in this page. */
export default function BoardPreview() {
  const [items, setItems] = useState(SAMPLE.roadmap)
  return (
    <div className="text-left">
      <p className="mb-3 text-xs text-muted">Drag a card to another column, or use its Move to menu.</p>
      <Board items={items} draggable onMove={(id, horizon) => setItems((all) => withHorizon(all, id, horizon))} onOpen={nothing} />
    </div>
  )
}
