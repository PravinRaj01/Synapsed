import { useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router'
import { Toaster, toast } from 'sonner'
import { AppShell } from '@/components/layout/AppShell'
import { PageFallback } from '@/components/layout/PageFallback'
import { RequireAuth } from '@/components/layout/RequireAuth'
import { SectionIndex, ViewRoute } from '@/components/layout/SectionRoutes'
import { PublicLayout } from '@/components/public/PublicLayout'
import { setUnauthorizedHandler } from '@/lib/api'
import { authClient } from '@/lib/auth'
import { NAV_SECTIONS, SETTINGS_SECTION } from '@/lib/nav'
import { pageLoaders } from '@/lib/pages'
import Login from '@/pages/Login'
import { useTheme } from '@/stores/theme'

// Every page except sign-in is its own chunk, so a visitor downloads only the screen they open (React Flow and the
// charts, for one, load only when the laboratory opens).
const Landing = lazy(pageLoaders.landing)
const Signup = lazy(pageLoaders.signup)
const ForgotPassword = lazy(pageLoaders.forgotPassword)
const Privacy = lazy(() => pageLoaders.legal().then((m) => ({ default: m.Privacy })))
const Terms = lazy(() => pageLoaders.legal().then((m) => ({ default: m.Terms })))
const Docs = lazy(pageLoaders.docs)
const Shared = lazy(pageLoaders.shared)
const Invite = lazy(pageLoaders.invite)
const Dashboard = lazy(pageLoaders.dashboard)
const Onboarding = lazy(pageLoaders.onboarding)
const Vault = lazy(pageLoaders.vault)
const Chat = lazy(pageLoaders.chat)
const Roadmap = lazy(pageLoaders.roadmap)
const Settings = lazy(pageLoaders.settings)
const Laboratory = lazy(pageLoaders.laboratory)

/** Keeps the surrounding layout on screen while a page's chunk loads, with a page-shaped placeholder instead of a blank. */
function Page({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>
}

const section = (id: string) => (id === 'settings' ? SETTINGS_SECTION : NAV_SECTIONS.find((s) => s.id === id)!)

export default function App() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const theme = useTheme((s) => s.theme)
  useEffect(() => {
    // The API refused a fresh token. Only treat the session as over if the auth service agrees; if it says we are
    // still signed in, the problem is on the server side, so say so instead of bouncing the user around.
    setUnauthorizedHandler(async () => {
      const { data } = await authClient.getSession().catch(() => ({ data: null }))
      if (data?.user) {
        toast.error('The server could not verify your sign-in. Please try again in a moment.', { id: 'unauthorized' })
        return
      }
      queryClient.clear()
      navigate('/login', { replace: true })
    })
  }, [navigate, queryClient])

  return (
    <>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Page><Signup /></Page>} />
      <Route path="/shared/:token" element={<Page><Shared /></Page>} />
      <Route path="/invite/:token" element={<Page><Invite /></Page>} />
      <Route path="/forgot-password" element={<Page><ForgotPassword /></Page>} />
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Page><Landing /></Page>} />
        <Route path="/privacy" element={<Page><Privacy /></Page>} />
        <Route path="/terms" element={<Page><Terms /></Page>} />
        <Route path="/docs" element={<Page><Docs /></Page>} />
        <Route path="/docs/:slug" element={<Page><Docs /></Page>} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<Page><Dashboard /></Page>} />
          <Route path="/vault" element={<Page><Vault /></Page>} />
          <Route path="/vault/sources" element={<Navigate to="/vault" replace />} />
          <Route path="/vault/pain-points" element={<Navigate to="/roadmap/pain-points" replace />} />
          <Route path="/chat" element={<Page><Chat /></Page>} />
          <Route path="/roadmap" element={<SectionIndex section={section('roadmap')} />} />
          <Route path="/roadmap/:view" element={<ViewRoute section={section('roadmap')}><Page><Roadmap /></Page></ViewRoute>} />
          <Route path="/laboratory" element={<SectionIndex section={section('laboratory')} />} />
          <Route path="/laboratory/:view" element={<ViewRoute section={section('laboratory')}><Page><Laboratory /></Page></ViewRoute>} />
          <Route path="/settings" element={<SectionIndex section={section('settings')} />} />
          <Route path="/settings/:view" element={<ViewRoute section={section('settings')}><Page><Settings /></Page></ViewRoute>} />
          <Route path="/onboarding" element={<Page><Onboarding /></Page>} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    <Toaster position="bottom-center" theme={theme} richColors closeButton />
    </>
  )
}
