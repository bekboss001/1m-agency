// Картинки в разговоре: карточка нарисованной, просмотр на весь экран, сохранение.

import { useState, useEffect } from 'react'
import { Download, PencilLine, X } from 'lucide-react'
import { toBody } from './ui'

// Скачанное держим, чтобы второе нажатие сработало сразу: iPhone открывает окно
// «Поделиться» только вслед за касанием, а не после долгой загрузки.
const files = new Map()
async function fileOf(src, title) {
  const key = src.split('?')[0]
  if (!files.has(key)) {
    const blob = await (await fetch(src)).blob()
    const name = (title || 'Картинка').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'Картинка'
    files.set(key, new File([blob], `${name}.${{ 'image/png': 'png', 'image/webp': 'webp' }[blob.type] || 'jpg'}`, { type: blob.type || 'image/jpeg' }))
  }
  return files.get(key)
}

/** На телефоне — окно «Поделиться» с пунктом «Сохранить», на компьютере — загрузка. @returns что сказать или null */
export async function savePicture(src, title) {
  try { return await saveFile(await fileOf(src, title)) } catch { return 'Не получилось сохранить' }
}

/** То же для любого готового файла. */
export async function saveFile(file) {
  try {
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }) } catch (e) { if (e.name === 'NotAllowedError') return 'Готово, нажмите «Сохранить» ещё раз' }
      return null
    }
    const url = URL.createObjectURL(file)
    const a = Object.assign(document.createElement('a'), { href: url, download: file.name })
    document.body.append(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    return null
  } catch {
    return 'Не получилось сохранить'
  }
}

/** Картинка в карточке. Пока рисуется, место под неё уже занято нужной формой. */
export function Picture({ data, draft, on }) {
  const src = data.path && on.src(data.path)
  const [seen, setSeen] = useState(false)
  const open = () => on.look({ src, title: data.title, mine: true })
  return (
    <div className={`as-pic ${data.shape || 'feed'}${draft || (data.path && src === undefined) || (src && !seen) ? ' wait' : ''}`}>
      {src && <button aria-label={`Открыть: ${data.title}`} onClick={open}><img src={src} alt={data.title} className={seen ? 'on' : ''} onLoad={() => setSeen(true)} /></button>}
      {src === null && <span>Картинка уже удалена. Попросите нарисовать её ещё раз.</span>}
    </div>
  )
}

export function Viewer({ src, title, onSave, onEdit, onClose }) {
  useEffect(() => {
    const prev = document.body.style.overflow
    const key = e => { if (e.key === 'Escape') onClose() }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', key)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', key) }
  }, [onClose])
  return toBody(
    <div className="as-view" role="dialog" aria-modal="true" aria-label={title || 'Картинка'} onClick={onClose}>
      <img src={src} alt={title || 'Картинка'} onClick={e => e.stopPropagation()} />
      <button className="x" aria-label="Закрыть" autoFocus onClick={onClose}><X size={21} strokeWidth={1.8} /></button>
      <div onClick={e => e.stopPropagation()}>
        <button onClick={onSave}><Download size={18} strokeWidth={1.8} />Сохранить</button>
        {onEdit && <button onClick={onEdit}><PencilLine size={18} strokeWidth={1.8} />Изменить</button>}
      </div>
    </div>,
  )
}
