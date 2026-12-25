// Нижняя панель телефона: плавающая, с подписью только у открытого раздела.
//
// У владельца четвёртым стоит «Таргет», у остальных «Помощник» (кому контент закрыт,
// тому «Профиль»). В профиль ведёт аватар сверху. Остальные разделы в меню; когда
// открыт один из них, его название стоит на кнопке меню.
//
// «+» знает, где его нажали: в съёмках ставит съёмку, в контенте добавляет пост,
// у владельца в клиентах заводит клиента, в карточке клиента подставляет клиента.

import { useState, useCallback, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Home, Camera, User, Users, LayoutGrid, Target, Plus, FileText, Sparkles, ChevronRight } from 'lucide-react'
import HomeSheet from './HomeSheet'
import TabBar from './TabBar'

const fourth = (admin, can) => (admin ? '/target' : can('content') ? '/chat' : '/profile')
export const inBar = (to, admin, can) => ['/', '/shoots', fourth(admin, can)].includes(to)
const FOURTH = { '/target': [Target, 'Таргет'], '/chat': [Sparkles, 'Помощник'], '/profile': [User, 'Профиль'] }

export default function HomeTabBar({ can, admin, here, onMenu, menuOpen, dot }) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const [adding, setAdding] = useState(false)
  const close = useCallback(() => setAdding(false), [])

  const client = pathname.match(/^\/client\/([^/]+)/)?.[1]
  const withClient = (to, q = '') => `${to}?${[q, client && `client=${client}`].filter(Boolean).join('&')}`
  const actions = [
    can('shoots') && { to: withClient('/shoots', 'new=1'), icon: Camera, title: 'Съёмка', hint: 'Поставить в расписание' },
    can('content') && { to: withClient('/content', 'new=1'), icon: FileText, title: 'Пост', hint: 'Добавить в контент-план' },
    can('content') && { to: withClient('/chat', 'do=script'), icon: Sparkles, title: 'Сценарий', hint: 'Написать с помощью ИИ' },
    admin && !client && { to: '/clients?new=1', icon: Users, title: 'Клиент', hint: 'Завести нового' },
  ].filter(Boolean)

  // Где добавлять можно только одно, спрашивать нечего: форма открывается сразу.
  const direct = (pathname === '/shoots' && can('shoots') && 'Новая съёмка')
    || (pathname === '/content' && can('content') && 'Новый пост')
    || (pathname === '/clients' && admin && 'Новый клиент')
  const add = () => {
    if (!direct) { setAdding(true); return }
    const p = new URLSearchParams(search)
    p.set('new', '1')
    navigate(`${pathname}?${p}`, { replace: true })
  }

  // Название раздела из меню остаётся на кнопке, пока тает после ухода с него.
  const last = useRef(here)
  if (here) last.current = here

  const top = () => window.scrollTo({ top: 0, behavior: 'smooth' })
  const tab = (to, icon, label) => ({ key: to, icon, label, on: pathname === to, onClick: pathname === to ? top : () => navigate(to) })
  const tabs = [
    tab('/', Home, 'Главная'),
    can('shoots') && tab('/shoots', Camera, 'Съёмки'),
    actions.length > 0 && { key: 'add', icon: Plus, size: 23, name: direct || 'Добавить', onClick: add },
    tab(fourth(admin, can), ...FOURTH[fourth(admin, can)]),
    { key: 'menu', icon: LayoutGrid, label: last.current, on: !!here, name: dot ? 'Меню, есть новое' : 'Меню', dot, expanded: menuOpen, onClick: onMenu },
  ].filter(Boolean)

  return (
    <>
      <TabBar tabs={tabs} />

      {adding && (
        <HomeSheet title="Добавить" onClose={close} cross>
          <div className="nh-rows">
            {actions.map(({ to, icon: Icon, title, hint }) => (
              <button key={to} className="nh-row" onClick={() => { close(); navigate(to) }}>
                <Icon size={21} strokeWidth={1.6} />
                <span className="txt"><strong>{title}</strong><span>{hint}</span></span>
                <ChevronRight size={16} strokeWidth={1.8} />
              </button>
            ))}
          </div>
        </HomeSheet>
      )}
    </>
  )
}
