import { useCallback, useEffect, useState } from 'react'

/** Counts down from `seconds` once started (and starts at once when `startNow`), for a "resend in 42s" button. */
export function useCountdown(seconds: number, startNow = true) {
  const [left, setLeft] = useState(startNow ? seconds : 0)
  useEffect(() => {
    if (left <= 0) return
    const id = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(id)
  }, [left])
  const restart = useCallback(() => setLeft(seconds), [seconds])
  return { left, restart }
}
