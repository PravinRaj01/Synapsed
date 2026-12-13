import { useEffect } from 'react'
import { useLocation } from 'react-router'

/**
 * Scroll to the element the address names after `#` (a link such as /docs/how-scores-work#impact). Does nothing
 * without one. `ready` is false while the page is still loading the part that holds the target; `key` asks again
 * when the content under the same address changes (another docs page).
 */
export function useScrollToHash(ready = true, key?: string) {
  const { hash } = useLocation()
  useEffect(() => {
    const id = decodeURIComponent(hash.slice(1))
    if (!ready || !id) return
    document.getElementById(id)?.scrollIntoView?.({ block: 'start' })
  }, [hash, ready, key])
}
