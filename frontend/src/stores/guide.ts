import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { TOUR_STEPS } from '@/lib/guide'

type GuideState = {
  /** Users (by id) who hid the Getting started checklist, so another account in the same browser still sees it. */
  hidden: Record<string, true>
  hide: (userId: string) => void
  show: (userId: string) => void
  /** The tour is never saved: it opens only when asked and starts from the top. */
  tourOpen: boolean
  tourStep: number
  startTour: () => void
  nextStep: () => void
  backStep: () => void
  stopTour: () => void
}

export const useGuide = create<GuideState>()(
  persist(
    (set, get) => ({
      hidden: {},
      hide: (userId) => set({ hidden: { ...get().hidden, [userId]: true } }),
      show: (userId) => {
        const { [userId]: _removed, ...rest } = get().hidden
        set({ hidden: rest })
      },
      tourOpen: false,
      tourStep: 0,
      startTour: () => set({ tourOpen: true, tourStep: 0 }),
      nextStep: () => (get().tourStep >= TOUR_STEPS.length - 1 ? set({ tourOpen: false, tourStep: 0 }) : set({ tourStep: get().tourStep + 1 })),
      backStep: () => set({ tourStep: Math.max(0, get().tourStep - 1) }),
      stopTour: () => set({ tourOpen: false, tourStep: 0 }),
    }),
    { name: 'synapsed-guide', partialize: (s) => ({ hidden: s.hidden }) },
  ),
)
