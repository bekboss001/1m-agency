// Выбор клиента в шторке: короткий список, остальные по кнопке или поиском.
// Общий для формы съёмки и «Таргета».

import { useState } from 'react'
import { ChevronDown, Search, Users, Check } from 'lucide-react'
import HomeSheet from './HomeSheet'
import { Avatar } from './Screen'

const lower = s => (s || '').toLowerCase().replace(/ё/g, 'е')

/**
 * @param items  [{ id, name, note, hot }] в порядке показа; hot — подпись заметнее
 * @param shown  сколько видно сразу
 * @param whole  подпись строки «все»; без неё строки нет. Нажатие — onPick(null)
 * @param value  выбранный id, только вместе с whole
 */
export default function ClientPicker({ title, items, shown, logos, whole, value, empty, onPick, onClose }) {
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  const [finding, setFinding] = useState(false)
  const find = lower(text.trim())
  const list = find ? items.filter(x => lower(x.name).includes(find)) : all ? items : items.slice(0, shown)
  const hidden = find || all ? 0 : items.length - list.length
  return (
    <HomeSheet title={title} onClose={onClose} cross>
      {items.length > shown && (
        <label className="nh-find"><Search size={18} strokeWidth={1.7} /><input aria-label="Найти клиента" value={text} onFocus={() => setFinding(true)} onChange={e => setText(e.target.value)} placeholder="Найти клиента" /></label>
      )}
      <div className={`nh-who${finding ? ' finding' : ''}`}>
        {whole && !find && (
          <button onClick={() => onPick(null)}>
            <span className="nh-ava"><Users size={17} strokeWidth={1.7} /></span>
            <span className="txt"><strong>{whole}</strong></span>
            {!value && <Check size={18} strokeWidth={2} />}
          </button>
        )}
        {list.map(x => (
          <button key={x.id} onClick={() => onPick(x.id)}>
            <Avatar name={x.name} src={logos[x.id]} />
            <span className="txt"><strong>{x.name}</strong></span>
            {x.note && <small className={x.hot ? 'miss' : ''}>{x.note}</small>}
            {value === x.id && <Check size={18} strokeWidth={2} />}
          </button>
        ))}
        {hidden > 0 && <button className="more" onClick={() => setAll(true)}>Остальные: {hidden}<ChevronDown size={16} strokeWidth={1.8} /></button>}
        {list.length === 0 && <p className="nh-lead">{items.length ? 'Такого клиента нет' : empty}</p>}
      </div>
    </HomeSheet>
  )
}
