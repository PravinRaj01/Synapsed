import { useEffect, useState } from 'react'

/**
 * Step through a run's stored events. `step` follows the end (the finished picture, or a live run as it grows)
 * until a position is chosen, or the user steps or plays; a different run starts again from its end.
 */
export function useReplay(length: number, runKey: string | null | undefined) {
  const [picked, setPicked] = useState<{ key: string | null | undefined; step: number } | null>(null)
  const [wantsPlay, setWantsPlay] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [lastKey, setLastKey] = useState(runKey)
  if (lastKey !== runKey) {
    setLastKey(runKey)
    setPicked(null)
    setWantsPlay(false)
  }
  const step = picked && picked.key === runKey ? Math.min(picked.step, length) : length
  const playing = wantsPlay && step < length // reaching the end stops playback
  const setStep = (next: number) => setPicked({ key: runKey, step: Math.max(0, Math.min(length, next)) })

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setPicked((p) => ({ key: runKey, step: Math.min(length, (p && p.key === runKey ? p.step : 0) + 1) }))
    }, 700 / speed)
    return () => window.clearInterval(timer)
  }, [playing, speed, length, runKey])

  function pause() {
    setWantsPlay(false)
  }
  function toggle() {
    if (playing) return pause()
    if (step >= length) setPicked({ key: runKey, step: 0 }) // play again from the start
    setWantsPlay(true)
  }
  return { step, setStep, playing, toggle, pause, speed, setSpeed }
}
