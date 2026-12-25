// Нижняя шторка новой главной: «Добавить», сторис клиента, неделя постов.

import { useEffect } from 'react'
import { X } from 'lucide-react'
import { toBody } from './ui'
import './home.css'

/** cross — закрыть крестиком сверху: в длинной форме низ нужен главной кнопке. */
export default function HomeSheet({ title, onClose, cross, children }) {
  useEffect(() => {
    const prev = document.body.style.overflow
    const onKey = e => { if (e.key === 'Escape') onClose() }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [onClose])

  return toBody(
    <div className="nh-over" onClick={onClose}>
      <div className="nh-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        {cross
          ? <div className="nh-tophead"><h2>{title}</h2><button aria-label="Закрыть" onClick={onClose}><X size={20} strokeWidth={1.7} /></button></div>
          : <h2>{title}</h2>}
        {children}
        {!cross && <button className="close" onClick={onClose}>Закрыть</button>}
      </div>
    </div>,
  )
}
