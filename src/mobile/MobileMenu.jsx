// Меню телефона: разделы, которым не хватило места в нижней панели, и оформление.
// То, что уже есть в панели, здесь не повторяется.
//
// Закрывается крестиком, нажатием мимо или движением вниз, как шторка телефона.

import { useRef, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { ChevronRight, Palette } from 'lucide-react'
import { useTheme } from '../lib/ThemeContext'
import HomeSheet from './HomeSheet'
import HomeThemes, { SKINS } from './HomeThemes'
import { plural } from './words'

const PULL = 70 // на столько точек нужно утянуть меню вниз, чтобы оно закрылось
const NOTE = {
  '/content': n => `${n} на проверке`,
  '/settings': n => `${n} ${plural(n, 'заявка', 'заявки', 'заявок')}`,
}

export default function MobileMenu({ sections, counts, onClose }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { setting } = useTheme()
  const [themes, setThemes] = useState(false)
  const from = useRef(null)

  if (themes) return <HomeThemes onClose={onClose} />

  const row = (Icon, title, note, onClick, here) => (
    <button key={title} className="row" aria-current={here ? 'page' : undefined} onClick={onClick}>
      <Icon size={20} strokeWidth={1.6} /><span className="txt"><strong>{title}</strong></span>
      {note && <small>{note}</small>}<ChevronRight size={17} strokeWidth={1.7} />
    </button>
  )
  return (
    <HomeSheet title="Меню" onClose={onClose} cross>
      <div className="nh-list nh-prefs nh-menu"
        onTouchStart={e => { from.current = e.touches[0].clientY }}
        onTouchEnd={e => { if (e.changedTouches[0].clientY - from.current > PULL) onClose() }}>
        {sections.map(s => row(s.icon, s.label, counts[s.to] > 0 && <em>{NOTE[s.to](counts[s.to])}</em>, () => { onClose(); navigate(s.to) }, pathname === s.to))}
        {row(Palette, 'Оформление', setting === 'system' ? 'Как на телефоне' : SKINS[setting]?.name, () => setThemes(true))}
      </div>
    </HomeSheet>
  )
}
