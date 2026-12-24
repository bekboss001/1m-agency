// Нижняя шторка новой главной: «Добавить», сторис клиента, неделя постов.

import { useEffect } from 'react'
import { toBody } from './ui'
import './home.css'

export default function HomeSheet({ title, onClose, children }) {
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
        <h2>{title}</h2>
        {children}
        <button className="close" onClick={onClose}>Закрыть</button>
      </div>
    </div>,
  )
}
