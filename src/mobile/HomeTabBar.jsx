// Нижняя панель новой главной: плавающая, с подписью только у открытого раздела.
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
          <Home size={20} strokeWidth={1.8} />Главная
        </button>
        {can('shoots') && <button className="tab" aria-label="Съёмки" onClick={() => navigate('/shoots')}><Camera size={21} strokeWidth={1.6} /></button>}
        {actions.length > 0 && <button className="tab" aria-label="Добавить" onClick={() => setAdding(true)}><Plus size={23} strokeWidth={1.7} /></button>}
        <button className="tab" aria-label="Профиль" onClick={() => navigate('/profile')}><User size={21} strokeWidth={1.6} /></button>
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
