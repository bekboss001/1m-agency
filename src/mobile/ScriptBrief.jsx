// Сценарист, шаг первый: задание. Печатать нужно только «о чём ролик», остальное
// выбирается нажатием.

import { useState, useEffect, useRef } from 'react'
import { ArrowRight, History, Users } from 'lucide-react'
import { FORMATS, GOALS } from '../lib/aiScript'
import ClientPicker from './ClientPicker'
import { Avatar } from './Screen'
import { cap } from './words'

const SECONDS = [15, 30, 45, 60, 90]

export default function ScriptBrief({ draft, setDraft, clients, client, logos, busy, error, hasScript, onOpenRecent, onGenerate, onBackToScript }) {
  const [picker, setPicker] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine !== false)
  const topic = useRef(null)
  const set = patch => setDraft({ ...draft, ...patch })

  // Без сети кнопка меняет смысл, и видно это должно быть до нажатия.
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const known = [client?.brief_data && Object.values(client.brief_data).filter(v => v && String(v).trim()).join('. '), client?.brief].filter(Boolean).join(' ').trim()
  const fill = () => {
    set({ topic: draft.topic.trim() ? `${draft.topic.trim()}\n${known}` : known })
    topic.current?.focus()
  }
  // Старый черновик мог сохраниться с другим числом секунд: оставляем его в ряду.
  const seconds = SECONDS.includes(draft.durationSec) ? SECONDS : [...SECONDS, draft.durationSec].sort((a, b) => a - b)
  const chips = (list, key, name) => (
    <div className="nh-crew" role="group" aria-label={name}>
      {list.map(([id, label]) => <button key={id} aria-pressed={draft[key] === id} onClick={() => set({ [key]: id })}>{label}</button>)}
    </div>
  )

  return (
    <>
      <header className="nh-top">
        <div><h1>Сценарист</h1><p>Задание сохраняется само</p></div>
        <button className="nh-look" aria-label="Последние сценарии" onClick={onOpenRecent}><History size={19} strokeWidth={1.6} /></button>
      </header>

      {hasScript && (
        <button className="nh-card nh-ai" style={{ marginTop: 18 }} onClick={onBackToScript}>
          <span className="txt"><strong>Вернуться к сценарию</strong></span><ArrowRight size={18} strokeWidth={1.7} />
        </button>
      )}

      <div className="nh-card nh-chosen">
        <button className="who" onClick={() => setPicker(true)}>
          {client ? <Avatar name={client.name} src={logos[client.id]} /> : <span className="nh-ava"><Users size={18} strokeWidth={1.6} /></span>}
          <span className="txt"><strong>{client?.name || 'Выберите клиента'}</strong></span>
          <small>{client ? 'Сменить' : 'Выбрать'}</small>
        </button>
      </div>

      <div className="nh-card nh-brief">
        <h3>О чём ролик</h3>
        <textarea ref={topic} className="nh-in" aria-label="О чём ролик" rows={4} value={draft.topic} onChange={e => set({ topic: e.target.value })} placeholder="Одна мысль: что показываем и зачем это зрителю" />
        {known && <button className="nh-more" onClick={fill}>Взять из брифа клиента</button>}
        <h3>Формат</h3>
        {chips(FORMATS.map(([id, l]) => [id, cap(l)]), 'format', 'Формат')}
        <h3>Что нужно получить</h3>
        {chips(GOALS.map(([id, l]) => [id, cap(l)]), 'goal', 'Что нужно получить')}
        <h3>Длина, секунд</h3>
        {chips(seconds.map(s => [s, s]), 'durationSec', 'Длина в секундах')}
        {error && <p className="nh-busy" role="alert">Сценарий не написан: {error}</p>}
        <button className="nh-cta" disabled={busy || !draft.clientId || !draft.topic.trim()} onClick={onGenerate}>
          {!online ? 'Нет сети, черновик сохранён' : hasScript ? 'Написать новый' : 'Написать сценарий'}
        </button>
      </div>

      {picker && (
        <ClientPicker title="Для кого сценарий" items={clients.map(c => ({ id: c.id, name: c.name }))} shown={7} logos={logos}
          empty="За вами пока не закреплён ни один клиент" onClose={() => setPicker(false)} onPick={id => { set({ clientId: id }); setPicker(false) }} />
      )}
    </>
  )
}
