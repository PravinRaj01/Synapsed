import { create } from 'zustand'

type NewCampaignState = { open: boolean; show: () => void; hide: () => void }

/** Whether the New campaign popup is open. The page's button and the campaign picker both open it from anywhere. */
export const useNewCampaign = create<NewCampaignState>()((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}))
