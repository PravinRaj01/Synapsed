import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type LayoutState = { sidebarCollapsed: boolean; toggleSidebar: () => void }

/** How the user likes the side panel: full width, or shrunk to an icon rail. Kept across visits. */
export const useLayout = create<LayoutState>()(
  persist(
    (set, get) => ({
      sidebarCollapsed: false,
      toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),
    }),
    { name: 'synapsed-layout', partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed }) },
  ),
)
