import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { rippleFrames } from '@/lib/ripple'

export type Theme = 'light' | 'dark'

/** Where the new colours spread from: the middle of the button that was pressed. */
export type Origin = { x: number; y: number }

type ThemeState = { theme: Theme; toggle: (origin?: Origin) => void; set: (theme: Theme, origin?: Origin) => void }

const REVEAL_MS = 750

/** Switch with a wavy, spreading reveal from `origin` where the browser can (View Transitions) and motion is welcome; otherwise switch at once. */
function animated(change: () => void, origin?: Origin) {
  const root = document.documentElement
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!origin || reduced || typeof document.startViewTransition !== 'function') return change()
  const transition = document.startViewTransition(change)
  // once the browser has both screenshots, grow the new one through a rippling outline
  void transition?.ready?.then(
    () => root.animate(
      { clipPath: rippleFrames(origin, window.innerWidth, window.innerHeight) },
      { duration: REVEAL_MS, easing: 'linear', pseudoElement: '::view-transition-new(root)' },
    ),
    () => undefined,
  )
}

/** The theme the page already has: index.html sets data-theme before first paint. */
function initial(): Theme {
  if (typeof document === 'undefined') return 'light'
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export const useTheme = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: initial(),
      toggle: (origin) => get().set(get().theme === 'dark' ? 'light' : 'dark', origin),
      set: (theme, origin) => {
        animated(() => {
          document.documentElement.dataset.theme = theme
          set({ theme })
        }, origin)
      },
    }),
    { name: 'synapsed-theme', partialize: (s) => ({ theme: s.theme }) },
  ),
)
