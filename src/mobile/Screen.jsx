// Общие части экранов в новом стиле (главная, съёмки): аватар клиента, цифра с полоской, список с кнопкой «Остальные», короткое сообщение внизу.
// Сам фон рисует DashboardLayout: он один на все новые экраны и при переходе
// между ними не перезапускается.

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { toBody } from './ui'

/** Назад, а если экран открыли первым (ссылкой), то на запасной адрес. */
export const goBack = (navigate, spare) => (window.history.state?.idx > 0 ? navigate(-1) : navigate(spare))

const letter = name => ((name || '').replace(/^[^\p{L}\p{N}]+/u, '')[0] || '·').toUpperCase()

// Картинка по временной ссылке: не открылась — остаётся то, что под ней.
export function Img({ src, className }) {
  const [broken, setBroken] = useState(null)
  if (!src || broken === src) return null
  return <img className={className} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(src)} />
}
export const Avatar = ({ name, src }) => <span className="nh-ava">{letter(name)}<Img src={src} /></span>

/** Карточка со строками: видны первые shown, остальные под кнопкой. */
export function RowList({ items, shown, children }) {
  const [all, setAll] = useState(false)
  const hidden = items.length - shown
  return (
    <div className="nh-card nh-list">
      {(all ? items : items.slice(0, shown)).map(children)}
      {hidden > 0 && (
        <button className="more" aria-expanded={all} onClick={() => setAll(v => !v)}>
          {all ? 'Свернуть' : `Остальные: ${hidden}`}
          <ChevronDown size={16} strokeWidth={1.8} style={all ? { transform: 'rotate(180deg)' } : undefined} />
        </button>
      )}
    </div>
  )
}

// Полоска под цифрой — какая часть уже сделана. Нечего делать — полоска пустая.
export function Num({ label, value, of, part, onClick }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className="num" onClick={onClick}>
      <span>{label}</span>
      <b>{value}{of != null && <small>из {of}</small>}</b>
      {part !== undefined && <i><u style={{ width: `${Math.min(1, part || 0) * 100}%` }} /></i>}
    </Tag>
  )
}

export const Note = ({ text }) => (text ? toBody(<div className="nh-toast" role="status">{text}</div>) : null)
