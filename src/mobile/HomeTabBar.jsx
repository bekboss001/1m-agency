// Нижняя панель телефона: плавающая, с подписью только у открытого раздела.
//
// У владельца четвёртым стоит «Таргет», у остальных «Профиль»: владелец в профиль
// заходит с главной и из меню. Остальные разделы в меню; когда открыт один из них,
// его название стоит на кнопке меню.
//
// «+» знает, где его нажали: в съёмках ставит съёмку, в контенте добавляет пост,
// у владельца в клиентах заводит клиента, в карточке клиента подставляет клиента.

import { useState, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Home, Camera, User, Users, LayoutGrid, Target, Plus, FileText, Sparkles, ChevronRight } from 'lucide-react'
import HomeSheet from './HomeSheet'
import './home.css'

export const inBar = (to, admin) => ['/', '/shoots', admin ? '/target' : '/profile'].includes(to)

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
    can('content') && { to: withClient('/chat'), icon: Sparkles, title: 'Сценарий', hint: 'Написать с помощью ИИ' },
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

  const tab = (to, Icon, label) => (pathname === to
    ? <button className="tab on" aria-current="page" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><Icon size={20} strokeWidth={1.8} />{label}</button>
    : <button className="tab" aria-label={label} onClick={() => navigate(to)}><Icon size={21} strokeWidth={1.6} /></button>)

  return (
    <>
      <nav className="nh-bar" aria-label="Разделы">
        {tab('/', Home, 'Главная')}
        {can('shoots') && tab('/shoots', Camera, 'Съёмки')}
        {actions.length > 0 && <button className="tab" aria-label={direct || 'Добавить'} onClick={add}><Plus size={23} strokeWidth={1.7} /></button>}
        {admin ? tab('/target', Target, 'Таргет') : tab('/profile', User, 'Профиль')}
        <button className={`tab${here ? ' on' : ''}`} aria-label={dot ? 'Меню, есть новое' : 'Меню'} aria-expanded={menuOpen} onClick={onMenu}>
          <LayoutGrid size={here ? 20 : 21} strokeWidth={here ? 1.8 : 1.6} />{here}{dot && <em />}
        </button>
      </nav>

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
