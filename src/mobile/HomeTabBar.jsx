// Нижняя панель новых экранов: плавающая, с подписью только у открытого раздела.
//
// Стоит на главной, в съёмках, таргете и профиле: остальные экраны ещё в прежнем виде и
// со своей лентой (DashboardLayout.jsx). У владельца четвёртым стоит «Таргет», у
// остальных «Профиль»: владелец в профиль заходит с главной и из меню.

import { useState, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Home, Camera, User, LayoutGrid, Target, Plus, FileText, Sparkles, ChevronRight } from 'lucide-react'
import HomeSheet from './HomeSheet'
import './home.css'

export default function HomeTabBar({ can, admin, onMenu, menuOpen, dot }) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const [adding, setAdding] = useState(false)
  const close = useCallback(() => setAdding(false), [])

  const actions = [
    can('shoots') && { to: '/shoots?new=1', icon: Camera, title: 'Съёмка', hint: 'Поставить в расписание' },
    can('content') && { to: '/content?new=1', icon: FileText, title: 'Пост', hint: 'Добавить в контент-план' },
    can('content') && { to: '/chat', icon: Sparkles, title: 'Сценарий', hint: 'Написать с помощью ИИ' },
  ].filter(Boolean)

  // В съёмках «+» сразу ставит съёмку на открытый день: выбирать там нечего.
  const add = () => {
    if (pathname !== '/shoots' || !can('shoots')) { setAdding(true); return }
    const p = new URLSearchParams(search)
    p.set('new', '1')
    navigate(`/shoots?${p}`, { replace: true })
  }

  const tab = (to, Icon, label) => (pathname === to
    ? <button className="tab on" aria-current="page" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><Icon size={20} strokeWidth={1.8} />{label}</button>
    : <button className="tab" aria-label={label} onClick={() => navigate(to)}><Icon size={21} strokeWidth={1.6} /></button>)

  return (
    <>
      <nav className="nh-bar" aria-label="Разделы">
        {tab('/', Home, 'Главная')}
        {can('shoots') && tab('/shoots', Camera, 'Съёмки')}
        {actions.length > 0 && <button className="tab" aria-label={pathname === '/shoots' ? 'Новая съёмка' : 'Добавить'} onClick={add}><Plus size={23} strokeWidth={1.7} /></button>}
        {admin ? tab('/target', Target, 'Таргет') : tab('/profile', User, 'Профиль')}
        <button className="tab" aria-label={dot ? 'Меню, есть новое' : 'Меню'} aria-expanded={menuOpen} onClick={onMenu}>
          <LayoutGrid size={21} strokeWidth={1.6} />{dot && <em />}
        </button>
      </nav>

      {adding && (
        <HomeSheet title="Добавить" onClose={close}>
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
