// Неделя с числом съёмок под днями: на экране «Съёмки» и в форме съёмки. В форме
// поста под днями число постов.

import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { DOW, DOW_FULL, nShoots, dayOf, dayMonth } from './words'

/** Понедельник недели, в которую попадает день. */
export const mondayOf = iso => addDaysIso(iso, -((dowOf(iso) + 6) % 7))

/** min — раньше этого дня выбрать нельзя. onTitle — нажатие на заголовок. unit — что считает countOf, словами. */
export default function Week({ picked, today, countOf, onPick, title, onTitle, min, unit = nShoots }) {
  const from = mondayOf(picked)
  return (
    <>
      <div className="go">
        <button aria-label="Предыдущая неделя" disabled={Boolean(min) && from <= min} onClick={() => onPick(addDaysIso(picked, -7))}><ChevronLeft size={20} strokeWidth={1.8} /></button>
        {onTitle ? <button className="mid" onClick={onTitle}>{title}</button> : <span className="mid">{title}</span>}
        <button aria-label="Следующая неделя" onClick={() => onPick(addDaysIso(picked, 7))}><ChevronRight size={20} strokeWidth={1.8} /></button>
      </div>
      <div className="days">
        {Array.from({ length: 7 }, (_, i) => addDaysIso(from, i)).map(iso => {
          const n = countOf(iso)
          return (
            <button key={iso} className={iso === today ? 'now' : ''} aria-pressed={iso === picked} disabled={Boolean(min) && iso < min}
              aria-label={`${DOW_FULL[dowOf(iso)]}, ${dayMonth(iso)}, ${n ? unit(n) : 'пусто'}`} onClick={() => onPick(iso)}>
              {DOW[dowOf(iso)]}<b>{dayOf(iso)}</b>
              {n > 0 && <i>{n}</i>}
            </button>
          )
        })}
      </div>
    </>
  )
}
