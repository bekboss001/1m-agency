import { useState, useEffect, useCallback } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import {
  Users, FileText, Camera, Settings, Target, Home, User, Sparkles, RefreshCw, DoorOpen,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { autoSync } from '../lib/instagram'
import { canSee } from '../lib/packages'
import { useMediaQuery } from '../lib/useMediaQuery'
import { useTheme } from '../lib/ThemeContext'
import { today } from '../lib/tz'
import DesktopShell from '../desktop/DesktopShell'
import HomeBackdrop from '../mobile/HomeBackdrop'
import { SKINS } from '../mobile/HomeThemes'
import HomeTabBar, { inBar } from '../mobile/HomeTabBar'
import Me from '../mobile/Me'
import MobileMenu from '../mobile/MobileMenu'

// Все разделы телефона. Главные стоят в нижней панели (HomeTabBar.jsx), остальные
// показывает меню в этом порядке.
const SECTIONS = [
  { to: '/',           icon: Home,      label: 'Главная' },
  { to: '/shoots',     icon: Camera,    label: 'Съёмки',    page: 'shoots' },
  { to: '/target',     icon: Target,    label: 'Таргет',    adminOnly: true },
  { to: '/content',    icon: FileText,  label: 'Контент',   page: 'content' },
  { to: '/chat',       icon: Sparkles,  label: 'Помощник', page: 'content' },
  { to: '/clients',    icon: Users,     label: 'Клиенты',   page: 'clients' },
  { to: '/profile',    icon: User,      label: 'Профиль' },
  { to: '/office',     icon: DoorOpen,  label: 'Офис',      adminOnly: true },
  { to: '/sync-check', icon: RefreshCw, label: 'Сверка',    adminOnly: true },
  { to: '/settings',   icon: Settings,  label: 'Настройки', adminOnly: true },
]

// Своего десктопного вида у этих экранов нет: на компьютере стоит телефонный.
const PHONE_ONLY = /^\/(client\/|chat|sync-check|office)/

export default function DashboardLayout({ session }) {
  const { pathname } = useLocation()
  const { profile, can } = useProfile()
  const { skin } = useTheme()
  const isMobile = useMediaQuery('(max-width: 768px)')
  const isAdmin = profile?.role === 'admin'

  const [menuOpen, setMenuOpen] = useState(false)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const [pending, setPending] = useState(0)
  const [review, setReview] = useState(0)

  useEffect(() => {
    async function loadPending() {
      const { count } = await supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('is_approved', false)
      setPending(count || 0)
    }
    loadPending()
    const iv = setInterval(loadPending, 30000)
    return () => clearInterval(iv)
  }, [])

  // Сверка с Instagram при открытии приложения администратором. Идёт в фоне:
  // экраны со счётчиками перечитают данные, когда она что-то поменяет. Ошибку
  // здесь не показываем: её видно в отчёте сверки, а открытие приложения ради
  // неё прерывать незачем.
  useEffect(() => {
    if (isAdmin) autoSync().catch(() => {})
  }, [isAdmin])

  // Сколько постов ждёт проверки. Перечитываем при открытии меню.
  useEffect(() => {
    if (!profile || !can('content')) return
    let alive = true
    ;(async () => {
      let q = supabase.from('posts').select('id', { count: 'exact', head: true }).eq('status', 'review')
      // Сотруднику считаем только его клиентов.
      if (!isAdmin) {
        const { data } = await supabase.from('clients').select('id, package, smm_id, operator_id').eq('is_active', true)
        q = q.in('client_id', (data || []).filter(c => canSee(c, profile)).map(c => c.id))
      }
      const { count } = await q
      if (alive) setReview(count || 0)
    })()
    return () => { alive = false }
  }, [profile, menuOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  // Десктоп: верхняя панель вместо бокового меню. Страница целиком не
  // скроллится, скролл внутри каждого экрана, как в макете.
  if (!isMobile) {
    const phone = PHONE_ONLY.test(pathname)
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', height: '100vh',
        background: '#070707', color: '#ededed', overflow: 'hidden',
      }}>
        <DesktopShell session={session} />
        <main className={phone ? 'nh-desk' : undefined} style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <Outlet />
        </main>
      </div>
    )
  }

  const hidden = SECTIONS.filter(x => !inBar(x.to, isAdmin, can) && (x.adminOnly ? isAdmin : !x.page || can(x.page)))
  const counts = { '/content': review, '/settings': isAdmin ? pending : 0 }

  // Высота у .g-app задана классом, а не инлайном: там нужны две записи
  // подряд, 100vh как запасная и 100dvh как основная, а в объекте стилей
  // второй ключ просто затирает первый.
  return (
    <div className="g-app" style={{ display: 'flex', background: 'var(--h-bg)', color: 'var(--h-ink)' }}>
      <HomeBackdrop skin={skin} src={SKINS[skin].bg} />
      {/* z-index поднимает контент над слоем пятен; overflowX: clip держит
          горизонтальные ленты внутри экрана. Отступы по краям — вырез камеры
          и скруглённые углы в ландшафте. */}
      <main
        className="g-safe-x nh-app"
        style={{ position: 'relative', zIndex: 1, flex: 1, minWidth: 0, overflowX: 'clip', paddingBottom: 96 }}
      >
        <Outlet />
        <Me profile={profile} />
      </main>
      {!/^\/chat\/./.test(pathname) && <HomeTabBar can={can} admin={isAdmin} here={hidden.find(x => pathname === x.to)?.label} menuOpen={menuOpen}
        onMenu={() => setMenuOpen(v => !v)} dot={hidden.some(x => counts[x.to] > 0)} />}
      {menuOpen && <MobileMenu onClose={closeMenu} sections={hidden} counts={counts} />}
    </div>
  )
}
