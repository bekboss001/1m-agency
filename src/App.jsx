import { useState, useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { ThemeProvider } from './lib/ThemeContext'
import { useProfile } from './lib/useProfile'
import LoginPage from './pages/LoginPage'
import DashboardLayout from './components/DashboardLayout'
import AccessGate from './components/AccessGate'
import InvitePage from './pages/InvitePage'
import { useMediaQuery } from './lib/useMediaQuery'
import MobileHome from './mobile/MobileHome'
import MobileContent from './mobile/MobileContent'
import MobileShoots from './mobile/MobileShoots'
import MobileTarget from './mobile/MobileTarget'
import MobileProfile from './mobile/MobileProfile'
import MobileClients from './mobile/MobileClients'
import MobileSettings from './mobile/MobileSettings'
import MobileClientCard from './mobile/MobileClientCard'
import MobileScript from './mobile/MobileScript'
import SyncCheck from './mobile/SyncCheck'
import ScreenTable from './desktop/ScreenTable'
import ScreenPlan from './desktop/ScreenPlan'
import ScreenShoots from './desktop/ScreenShoots'
import ScreenTarget from './desktop/ScreenTarget'
import ScreenSettings from './desktop/ScreenSettings'
import ScreenProfile from './desktop/ScreenProfile'

// Редизайн 1a пока только для телефонов: на широких экранах остаётся прежний
// интерфейс, поэтому выбор делается здесь, а не внутри самих страниц —
// так у десктопных компонентов не меняется порядок хуков.
function Responsive({ mobile: Mobile, desktop: Desktop }) {
  const isMobile = useMediaQuery('(max-width: 768px)')
  return isMobile ? <Mobile /> : <Desktop />
}

const ToTable = () => <Navigate to="/" replace />

function GuardedRoute({ adminOnly, perm, children }) {
  const { profile, loading, can } = useProfile()
  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh' }}>
      <div className="spinner" style={{ width: 28, height: 28 }} />
    </div>
  )
  if (adminOnly && profile?.role !== 'admin') return <Navigate to="/" replace />
  if (perm && !can(perm)) return <Navigate to="/" replace />
  return children
}

export default function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
    })
    return () => subscription.unsubscribe()
  }, [])

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--bg)' }}>
      <div className="spinner" style={{ width: 32, height: 32 }} />
    </div>
  )

  return (
    <ThemeProvider>
      <Routes>
        <Route path="/login" element={!session ? <LoginPage /> : <Navigate to="/" />} />
        <Route path="/invite/:token" element={<InvitePage session={session} />} />
        <Route path="/" element={session ? <AccessGate><DashboardLayout session={session} /></AccessGate> : <Navigate to="/login" />}>
          <Route index element={<Responsive mobile={MobileHome} desktop={ScreenTable} />} />
          <Route path="client/:id" element={<MobileClientCard />} />
          {/* На компьютере клиентов показывает «Таблица» с панелью клиента:
              старый отдельный список убран, старые ссылки ведут туда. */}
          <Route path="clients"  element={<GuardedRoute perm="clients"><Responsive mobile={MobileClients} desktop={ToTable} /></GuardedRoute>} />
          <Route path="content"  element={<GuardedRoute perm="content"><Responsive mobile={MobileContent} desktop={ScreenPlan} /></GuardedRoute>} />
          <Route path="shoots"   element={<GuardedRoute perm="shoots"><Responsive mobile={MobileShoots} desktop={ScreenShoots} /></GuardedRoute>} />
          <Route path="target"   element={<GuardedRoute adminOnly><Responsive mobile={MobileTarget} desktop={ScreenTarget} /></GuardedRoute>} />
          <Route path="chat"     element={<GuardedRoute perm="content"><MobileScript /></GuardedRoute>} />
          {/* Календарь и Задачи убраны 02.12.2026: календарь дублировал
              контент-план, задачами не пользовались. Старые закладки не
              должны вести в пустоту. */}
          <Route path="calendar" element={<Navigate to="/content" replace />} />
          <Route path="tasks"    element={<Navigate to="/" replace />} />
          <Route path="settings" element={<GuardedRoute adminOnly><Responsive mobile={MobileSettings} desktop={ScreenSettings} /></GuardedRoute>} />
          <Route path="sync-check" element={<GuardedRoute adminOnly><SyncCheck /></GuardedRoute>} />
          <Route path="profile"  element={<Responsive mobile={MobileProfile} desktop={ScreenProfile} />} />
        </Route>
      </Routes>
    </ThemeProvider>
  )
}
