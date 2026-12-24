import { Outlet, useNavigate, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import {
  Users, FileText, Camera, Settings, Target, Home, User, Sparkles, RefreshCw,
} from 'lucide-react'
import { useState, useEffect } from 'react'
import { useProfile } from '../lib/useProfile'
import { autoSync } from '../lib/instagram'
import DesktopShell from '../desktop/DesktopShell'
import { useMediaQuery } from '../lib/useMediaQuery'
import { useTheme } from '../lib/ThemeContext'
import GlassBackdrop from '../mobile/GlassBackdrop'
import HomeBackdrop from '../mobile/HomeBackdrop'
import { SKINS } from '../mobile/HomeThemes'
import InstallHint from '../mobile/InstallHint'
import HomeTabBar from '../mobile/HomeTabBar'
import MobileMenu, { MenuButton, visibleSections, tabSections } from '../mobile/MobileMenu'
import { today } from '../lib/tz'
import { forgetPushDevice } from '../lib/usePush'


// Все разделы телефона одним списком: из него собираются и нижняя лента, и
// бургер-меню. Раньше лента была единственной навигацией, и разделы, которые в
// неё не влезали, просто некуда было положить.
//
// tab  — раздел живёт в нижней ленте всегда;
// slot — кандидат на третье место в ленте: берётся первый доступный по роли,
//        у админа это «Таргет», у оператора «Задачи»;
// group — карточка бургер-меню, в которой раздел показан.
const MOB_SECTIONS = [
  { to: '/',           icon: Home,        label: 'Главная',   end: true, noClient: true, group: 'Работа', tab: true },
  { to: '/content',    icon: FileText,    label: 'Контент',   page: 'content',           group: 'Работа' },
  { to: '/chat',       icon: Sparkles,    label: 'Сценарист', page: 'content',           group: 'Работа' },
  { to: '/shoots',     icon: Camera,      label: 'Съёмки',    page: 'shoots',            group: 'Работа', tab: true },
  { to: '/target',     icon: Target,      label: 'Таргет',    adminOnly: true,           group: 'Аналитика', slot: 1 },
  { to: '/sync-check', icon: RefreshCw,   label: 'Сверка',    adminOnly: true,           group: 'Аналитика' },
  { to: '/clients',    icon: Users,       label: 'Клиенты',   page: 'clients',           group: 'Команда' },
  { to: '/settings',   icon: Settings,    label: 'Настройки', adminOnly: true,           group: 'Команда' },
  { to: '/profile',    icon: User,        label: 'Профиль',                              group: 'Команда', tab: true },
]

const FRESH = ['/', '/shoots', '/target', '/profile']

export { MOB_SECTIONS }

export default function DashboardLayout({ session }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [pendingCount, setPendingCount] = useState(0)
  const { profile, can } = useProfile()
  const isMobile = useMediaQuery('(max-width: 768px)')
  const { theme, skin, toggle } = useTheme()
  const dark = theme === 'dark'

  useEffect(() => {
    async function loadPending() {
      const { count } = await supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('is_approved', false)
      setPendingCount(count || 0)
    }
    loadPending()
    const iv = setInterval(loadPending, 30000)
    return () => clearInterval(iv)
  }, [])

  // Сверка с Instagram при открытии приложения администратором. Идёт в фоне:
  // экраны со счётчиками перечитают данные, когда она что-то поменяет. Ошибку
  // здесь не показываем: её видно в отчёте сверки, а открытие приложения ради
  // неё прерывать незачем.
  const isAdmin = profile?.role === 'admin'
  useEffect(() => {
    if (isAdmin) autoSync().catch(() => {})
  }, [isAdmin])

  async function handleLogout() {
    await forgetPushDevice()
    await supabase.auth.signOut()
    navigate('/login')
  }

  const email = session?.user?.email || ''
  const initials = email[0]?.toUpperCase() || 'A'
  const isClientRole = profile?.role === 'client'
  // ── Разделы телефона ───────────────────────────────────────
  const mobSections = visibleSections(MOB_SECTIONS, { isAdmin, isClientRole, can })
  const mobTabs = tabSections(mobSections)

  const [menuOpen, setMenuOpen] = useState(false)
  const [counts, setCounts] = useState({})

  // Счётчики показываем только там, где за ними стоит настоящий запрос:
  // выдуманная цифра в строке хуже пустой строки.
  //
  // Вид счётчика разный по смыслу: лаймовый — то, что ждёт действия человека,
  // жёлтый — то, о чём стоит знать, но что само по себе никуда не зовёт.
  useEffect(() => {
    if (!profile) return
    let alive = true
    async function load() {
      const [review, shootsToday] = await Promise.all([
        can('content')
          ? supabase.from('posts').select('id', { count: 'exact', head: true }).eq('status', 'review')
          : Promise.resolve({ count: 0 }),
        can('shoots')
          ? supabase.from('shoots').select('id', { count: 'exact', head: true })
              .eq('shoot_date', today()).neq('status', 'cancelled')
          : Promise.resolve({ count: 0 }),
      ])
      if (!alive) return
      setCounts({
        '/content': { count: review.count || 0, kind: 'accent' },
        '/shoots': { count: shootsToday.count || 0, kind: 'warning' },
      })
    }
    load()
    return () => { alive = false }
  }, [profile, menuOpen])

  const menuBadges = { ...counts, '/settings': { count: pendingCount, kind: 'accent' } }

  // Точка на кнопке меню: что-то из спрятанных разделов ждёт человека.
  // Разделы, которые и так есть в ленте, не считаем — их видно без меню.
  const hiddenUnread = mobSections
    .filter(x => !mobTabs.includes(x))
    .some(x => (menuBadges[x.to]?.count || 0) > 0)

  // ── Mobile tab bar ─────────────────────────────────────────
  const TabBar = () => {
    return (
      <div className="g-tabbar" style={s.tabBar}>
        {mobTabs.map(({ to, icon: Icon, label, end }) => {
          const isActive = end ? location.pathname === to : location.pathname.startsWith(to)
          return (
            // Иконка + моно-подпись капсом под акцентной полоской: хендофф
            // разрешает вернуть иконки, если полоска-индикатор остаётся.
            <button key={to} onClick={() => navigate(to)}
              style={{ ...s.tabItem, gap: 4, minHeight: 44, color: isActive ? 'var(--g-accent-text)' : 'var(--g-ink-3)' }}>
              <span style={{ width: 22, height: 3, borderRadius: 2, background: isActive ? 'var(--g-accent-text)' : 'transparent' }} />
              <Icon size={19} strokeWidth={isActive ? 2.1 : 1.7} />
              <span style={{ fontFamily: "'IBM Plex Mono', ui-monospace, monospace", fontSize: 9, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase' }}>
                {label}
              </span>
            </button>
          )
        })}
        <MenuButton open={menuOpen} onClick={() => setMenuOpen(v => !v)} dot={hiddenUnread} />
      </div>
    )
  }

  // Десктоп получил свою оболочку с верхней панелью вместо бокового меню.
  // Страница целиком не скроллится — скролл внутри каждого экрана, как в макете.
  if (!isMobile) {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', height: '100vh',
        background: '#070707', color: '#ededed', overflow: 'hidden',
      }}>
        <DesktopShell session={session} />
        <main style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <Outlet />
        </main>
      </div>
    )
  }

  // Экраны в новом стиле: свой фон и своя нижняя панель.
  const fresh = FRESH.includes(location.pathname)

  // Высота у .g-app задана классом, а не инлайном: там нужны две записи
  // подряд, 100vh как запасная и 100dvh как основная, а в объекте стилей
  // второй ключ просто затирает первый.
  return (
    <div className="g-app" style={{ display: 'flex', background: 'var(--g-bg)', color: 'var(--g-ink)' }}>
      {fresh ? <HomeBackdrop skin={skin} src={SKINS[skin].bg} /> : <GlassBackdrop />}
      {/* z-index поднимает контент над слоем пятен; overflowX: clip держит
          горизонтальные ленты внутри экрана. Отступы по краям — вырез камеры
          и скруглённые углы в ландшафте, сверху — статус-бар. */}
      <main
        className="g-safe-x"
        style={{ position: 'relative', zIndex: 1, flex: 1, minWidth: 0, overflowX: 'clip', paddingBottom: 96 }}
      >
        {/* На новых экранах подсказка стоит под шапкой, внутри самого экрана. */}
        {!fresh && <InstallHint />}
        <Outlet />
      </main>
      {fresh
        ? <HomeTabBar can={can} admin={isAdmin} menuOpen={menuOpen} onMenu={() => setMenuOpen(v => !v)} dot={hiddenUnread} />
        : <TabBar />}
      <MobileMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        sections={mobSections}
        badges={menuBadges}
        profile={profile}
        session={session}
      />
    </div>
  )
}

const s = {
  tabBar: {
    position: 'fixed',
    bottom: 0,
    left: 'calc(14px + env(safe-area-inset-left))',
    right: 'calc(14px + env(safe-area-inset-right))',
    display: 'flex',
    padding: '8px 10px',
    paddingBottom: 'calc(14px + env(safe-area-inset-bottom))',
    background: 'var(--g-glass)',
    border: '1px solid var(--g-line)',
    borderBottom: 'none',
    borderRadius: '24px 24px 0 0',
    boxShadow: 'var(--g-shadow-s)',
    gap: 4,
    zIndex: 50,
  },
  tabItem: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 4,
    padding: '6px 0',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    transition: 'color 0.15s',
  },
}
