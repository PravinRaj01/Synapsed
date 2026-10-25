import { useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router'
import { Toaster, toast } from 'sonner'
import { AppShell } from '@/components/layout/AppShell'
import { RequireAuth } from '@/components/layout/RequireAuth'
import { PublicLayout } from '@/components/public/PublicLayout'
import { setUnauthorizedHandler } from '@/lib/api'
import { authClient } from '@/lib/auth'
import Landing from '@/pages/Landing'
import { Privacy, Terms } from '@/pages/Legal'
import Login from '@/pages/Login'
import Dashboard from '@/pages/Dashboard'
import Onboarding from '@/pages/Onboarding'
import Vault from '@/pages/Vault'
import Chat from '@/pages/Chat'
import Roadmap from '@/pages/Roadmap'
import Settings from '@/pages/Settings'
import { useTheme } from '@/stores/theme'

const Laboratory = lazy(() => import('@/pages/Laboratory')) // React Flow and the charts load only when the laboratory opens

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
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Landing />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/vault" element={<Vault />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="/roadmap" element={<Roadmap />} />
          <Route path="/laboratory" element={<Suspense fallback={null}><Laboratory /></Suspense>} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/onboarding" element={<Onboarding />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    <Toaster position="bottom-center" theme={theme} richColors closeButton />
    </>
  )
}
