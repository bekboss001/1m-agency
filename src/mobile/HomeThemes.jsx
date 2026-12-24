// Оформление главной: светлая, тёмная и бургунди. У каждой свой фон, цвета лежат
// в home.css под html[data-skin]. Выбор общий на всё приложение (ThemeContext):
// на остальных экранах бургунди пока выглядит как тёмная.

import { flushSync } from 'react-dom'
import { Check, Smartphone } from 'lucide-react'
import { useTheme } from '../lib/ThemeContext'
import HomeSheet from './HomeSheet'
import light from './wave-light.webp'
import dark from './wave-dark.webp'
import burgundy from './wave-burgundy.webp'

// top — цвет фона у верхнего края, им красится полоса с часами.
export const SKINS = {
  light: { name: 'Светлая', wave: light, top: '#EEF1F5' },
  dark: { name: 'Тёмная', wave: dark, top: '#060709' },
  burgundy: { name: 'Бургунди', wave: burgundy, top: '#1C060B' },
}

// Новое оформление раскрывается кругом из-под пальца. Где браузер так не умеет
// или движение отключено, меняется сразу.
function reveal(e, apply) {
  const root = document.documentElement
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return }
  const box = e.currentTarget.getBoundingClientRect()
  const x = e.clientX || box.left + box.width / 2
  const y = e.clientY || box.top + box.height / 2
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  root.classList.add('nh-reveal')
  const t = document.startViewTransition(() => flushSync(apply))
  t.ready.then(() => root.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
    { duration: 700, easing: 'cubic-bezier(.3,.1,.2,1)', pseudoElement: '::view-transition-new(root)' },
  )).catch(() => {})
  t.finished.finally(() => root.classList.remove('nh-reveal'))
}

export default function HomeThemes({ onClose }) {
  const { setting, setSetting } = useTheme()
  const pick = key => e => { if (key !== setting) reveal(e, () => setSetting(key)) }
  return (
    <HomeSheet title="Оформление" onClose={onClose}>
      <div className="nh-skins">
        {Object.entries(SKINS).map(([key, s]) => (
          <button key={key} aria-pressed={setting === key} onClick={pick(key)}>
            <span className="pic" data-skin={key}>
              <img src={s.wave} alt="" />
              <i /><i /><i />
              {setting === key && <em><Check size={14} strokeWidth={2.6} /></em>}
            </span>
            {s.name}
          </button>
        ))}
      </div>
      <button className="nh-row nh-auto" aria-pressed={setting === 'system'} onClick={pick('system')}>
        <Smartphone size={21} strokeWidth={1.6} />
        <span className="txt"><strong>Как на телефоне</strong><span>Светлая или тёмная по настройке телефона</span></span>
        {setting === 'system' && <Check size={18} strokeWidth={2.2} />}
      </button>
    </HomeSheet>
  )
}
