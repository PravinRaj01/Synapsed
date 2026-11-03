// Every page is its own chunk, fetched when first opened. These are the loaders, shared by the router (which renders
// the page) and the preloading below (which fetches the code before anyone asks for it).
export const pageLoaders = {
  landing: () => import('@/pages/Landing'),
  signup: () => import('@/pages/Signup'),
  forgotPassword: () => import('@/pages/ForgotPassword'),
  legal: () => import('@/pages/Legal'),
  docs: () => import('@/pages/Docs'),
  shared: () => import('@/pages/Shared'),
  invite: () => import('@/pages/Invite'),
  dashboard: () => import('@/pages/Dashboard'),
  onboarding: () => import('@/pages/Onboarding'),
  vault: () => import('@/pages/Vault'),
  chat: () => import('@/pages/Chat'),
  roadmap: () => import('@/pages/Roadmap'),
  settings: () => import('@/pages/Settings'),
  laboratory: () => import('@/pages/Laboratory'),
} as const

export type PageName = keyof typeof pageLoaders

/** Fetch one page's code now, so opening it later is instant. A failure is ignored here: opening the page reports it. */
export function preloadPage(name: string) {
  const load = pageLoaders[name as PageName]
  if (load) void load().catch(() => undefined)
}

/** Whether to spend the person's data fetching pages they have not asked for. */
export function canPreload(connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection) {
  return !connection?.saveData && !/^(slow-)?2g$/.test(connection?.effectiveType ?? '')
}

/** The signed-in pages, fetched in the background once the app is up (not on a data-saver or 2G connection). */
export function preloadAppPages() {
  if (!canPreload()) return
  for (const name of ['dashboard', 'vault', 'chat', 'roadmap', 'laboratory', 'settings'] as const) preloadPage(name)
}
