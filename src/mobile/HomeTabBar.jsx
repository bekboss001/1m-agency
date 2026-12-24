// Нижняя панель новой главной: по два раздела с каждой стороны и «+» в центре.
//
// Пока стоит только на главной: остальные экраны ещё в прежнем виде и со своей
// лентой (DashboardLayout.jsx). «Таргет» владельца здесь уехал в меню.

import { useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Home, Camera, User, LayoutGrid, Plus, FileText, Sparkles, ChevronRight } from 'lucide-react'
import HomeSheet from './HomeSheet'
import './home.css'

export default function HomeTabBar({ can, onMenu, menuOpen, dot }) {
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  const close = useCallback(() => setAdding(false), [])

  const actions = [
    can('shoots') && { to: '/shoots?new=1', icon: Camera, title: 'Съёмка', hint: 'Поставить в расписание на сегодня' },
    can('content') && { to: '/content?new=1', icon: FileText, title: 'Пост', hint: 'Добавить в контент-план' },
    can('content') && { to: '/chat', icon: Sparkles, title: 'Сценарий', hint: 'Написать с помощью ИИ' },
  ].filter(Boolean)

  return (
    <>
      <nav className="nh-bar" aria-label="Разделы">
        <button className="tab on" aria-current="page" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
          <Home size={22} strokeWidth={1.7} fill="currentColor" fillOpacity=".16" />Главная
        </button>
        {can('shoots')
          ? <button className="tab" onClick={() => navigate('/shoots')}><Camera size={22} strokeWidth={1.6} />Съёмки</button>
          : <span />}
        {actions.length > 0
          ? <button className="add" aria-label="Добавить" onClick={() => setAdding(true)}><Plus size={24} strokeWidth={1.8} /></button>
          : <span />}
        <button className="tab" onClick={() => navigate('/profile')}><User size={22} strokeWidth={1.6} />Профиль</button>
        <button className="tab" aria-expanded={menuOpen} onClick={onMenu}>
          <LayoutGrid size={22} strokeWidth={1.6} />Меню{dot && <em />}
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
