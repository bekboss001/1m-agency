// Шторки помощника: история, память, уточнения, действия с идеей, «плюс».

import { useState, useEffect } from 'react'
import { Trash2, Search, ChevronDown, ChevronRight, ImagePlus, Lightbulb, Eye, Brain, RefreshCw, Clapperboard, TextQuote, FileText, Sparkles, Image as ImageIcon } from 'lucide-react'
import HomeSheet from './HomeSheet'
import { Avatar } from './Screen'
import { fetchChats, fetchOldScripts, fetchNotes, deleteChat, deleteNote, refreshClient, gapsOf } from '../lib/assistant'
import { dayMonth } from './words'

const lower = s => (s || '').toLowerCase().replace(/ё/g, 'е')
export const localDay = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const when = ts => (localDay(ts) === localDay(Date.now()) ? 'Сегодня' : dayMonth(localDay(ts)))

/* Удаление в два касания: корзина, потом «Удалить». */
function Kill({ sure, onAsk, onKill, label }) {
  return sure
    ? <button className="kill" onClick={onKill}>Удалить</button>
    : <button className="kill" aria-label={label} onClick={onAsk}><Trash2 size={18} strokeWidth={1.6} /></button>
}

export function History({ clients, logos, admin, me, current, onOpen, onOld, onGone, flash, onClose }) {
  const [rows, setRows] = useState(null)
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  const [sure, setSure] = useState(null)
  useEffect(() => {
    Promise.all([fetchChats(), fetchOldScripts()]).then(([c, s]) => setRows([
      ...c.data.map(x => ({ ...x, chat: true })), ...s,
    ].sort((a, b) => b.updated_at.localeCompare(a.updated_at))))
  }, [])
  const name = id => clients.find(c => c.id === id)?.name
  const find = lower(text.trim())
  const found = (rows || []).filter(r => !find || lower(`${r.title} ${name(r.client_id) || ''}`).includes(find))
  const shown = find || all ? found : found.slice(0, 7)

  const kill = async r => {
    if (!(await deleteChat(r.id))) { flash('Удалить может автор или владелец'); setSure(null); return }
    setRows(x => x.filter(y => y.id !== r.id))
    if (r.id === current) onGone()
  }
  return (
    <HomeSheet title="История" onClose={onClose} cross>
      {rows?.length > 7 && <label className="nh-find"><Search size={18} strokeWidth={1.7} /><input aria-label="Найти в истории" value={text} onChange={e => setText(e.target.value)} placeholder="Тема или клиент" /></label>}
      {!rows && <div className="nh-wait" role="status" aria-label="Загружаем"><i /></div>}
      {rows && !found.length && <p className="nh-lead">{rows.length ? 'Ничего не нашлось' : 'Здесь появятся ваши разговоры с помощником.'}</p>}
      <div className="nh-lines nh-recent">
        {shown.map(r => (
          <div key={r.id}>
            <button className="open" onClick={() => (r.chat ? onOpen(r.id) : onOld(r))}>
              {r.client_id ? <Avatar name={name(r.client_id)} src={logos[r.client_id]} /> : <span className="nh-ava"><Sparkles size={16} strokeWidth={1.7} /></span>}
              <span className="txt"><strong>{r.title || 'Без темы'}</strong><span>{[when(r.updated_at), r.chat ? name(r.client_id) || 'Без клиента' : `${name(r.client_id) || 'Клиент'}, сценарий`].join(', ')}</span></span>
            </button>
            {r.chat && (admin || r.created_by === me) && <Kill sure={sure === r.id} label={`Удалить «${r.title}»`} onAsk={() => setSure(r.id)} onKill={() => kill(r)} />}
          </div>
        ))}
        {found.length > shown.length && <button className="more" onClick={() => setAll(true)}>Остальные: {found.length - shown.length}<ChevronDown size={16} strokeWidth={1.8} /></button>}
      </div>
    </HomeSheet>
  )
}

/** Обзор целиком: тренды или опыт. */
export function Digest({ title, note, onAsk, onClose }) {
  const sources = note.meta?.sources || []
  return (
    <HomeSheet title={title} onClose={onClose} cross>
      <p className="nh-lead">Обновлено {dayMonth(localDay(note.created_at))}</p>
      <div className="as-read">{note.text}</div>
      {sources.length > 0 && <><h3>Откуда</h3><Sources items={sources} /></>}
      {onAsk && <button className="nh-cta" onClick={onAsk}>Придумать по трендам</button>}
    </HomeSheet>
  )
}
const host = url => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }
export const Sources = ({ items }) => (
  <div className="as-src">{items.filter(s => /^https?:\/\//.test(s.url)).map(s => <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener" title={s.title}>{host(s.url)}</a>)}</div>
)

export function Memory({ client, flash, onDigest, onClose }) {
  const [notes, setNotes] = useState(null)
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(null)
  useEffect(() => { fetchNotes().then(r => setNotes(r.data)) }, [])
  useEffect(() => { if (client?.instagram_account_id) refreshClient(client.id).then(setData) }, [client])
  const refresh = async () => { setBusy(true); const r = await refreshClient(client.id, true); setBusy(false); setData(r); flash(r.error || 'Данные обновлены') }
  const kill = async n => {
    if (await deleteNote(n.id)) setNotes(x => x.filter(y => y.id !== n.id))
    else { flash('Убрать может автор или владелец'); setSure(null) }
  }
  const has = (kind, own) => (notes || []).filter(n => n.kind === kind && (own ? n.client_id === client?.id : !n.client_id))
  const group = (title, items, show = n => n.text) => items.length > 0 && (
    <>
      <h3>{title}</h3>
      <div className="nh-lines as-notes">
        {items.map(n => <div key={n.id}><p>{show(n)}</p><Kill sure={sure === n.id} label="Забыть" onAsk={() => setSure(n.id)} onKill={() => kill(n)} /></div>)}
      </div>
    </>
  )
  const own = client ? has('memory', true) : []
  const rivals = client ? has('competitor', true) : []
  const finds = has('find'), rules = has('memory')
  return (
    <HomeSheet title="Что помнит помощник" onClose={onClose} cross>
      {!notes && <div className="nh-wait" role="status" aria-label="Загружаем"><i /></div>}
      {notes && <>
        {client?.instagram_account_id && (
          <div className="as-fresh">
            <span className="txt"><strong>{client.name}</strong><span>{!data ? 'Проверяем данные' : data.error && !data.at ? data.error : `Instagram: ${data.at ? `данные ${when(data.at) === 'Сегодня' ? 'за сегодня' : `от ${when(data.at)}`}` : 'данных нет'}${data.posts != null ? `, постов ${data.posts}` : ''}`}</span></span>
            <button aria-label="Обновить данные Instagram" disabled={busy} onClick={refresh}><RefreshCw size={18} strokeWidth={1.7} className={busy ? 'nh-spin' : ''} /></button>
          </div>
        )}
        {group('О клиенте', own)}
        {group('Следит за конкурентами', rivals, n => `@${n.text}`)}
        {group('Находки команды', finds)}
        {group('Правила для всех', rules)}
        {!own.length && !rivals.length && !finds.length && !rules.length && <p className="nh-lead">Пока ничего. Напишите в чате «запомни, что…», и помощник будет это учитывать у всей команды клиента.</p>}
        <div className="nh-rows">
          {[['trend', 'Тренды недели'], ['experience', 'Опыт агентства']].map(([k, t]) => { const n = has(k)[0]; return n && (
            <button key={k} className="nh-row" onClick={() => onDigest(t, n)}><span className="txt"><strong>{t}</strong><span>{dayMonth(localDay(n.created_at))}</span></span><ChevronRight size={16} strokeWidth={1.8} /></button>
          ) })}
        </div>
      </>}
    </HomeSheet>
  )
}

export function Gaps({ name, data, onSave, onClose }) {
  const [form, setForm] = useState({})
  const [busy, setBusy] = useState(false)
  const any = Object.values(form).some(v => v.trim())
  return (
    <HomeSheet title="Уточнения" onClose={onClose} cross>
      <form onSubmit={async e => { e.preventDefault(); setBusy(true); await onSave(name, data, form); setBusy(false) }}>
        {gapsOf(name, data).map(g => (
          <div key={g}><h3>{g[0].toUpperCase() + g.slice(1)}</h3><input className="nh-in" aria-label={g} value={form[g] || ''} onChange={e => setForm({ ...form, [g]: e.target.value })} /></div>
        ))}
        <button className="nh-cta" disabled={busy || !any}>Подставить</button>
      </form>
    </HomeSheet>
  )
}

const Row = ({ icon: Icon, title, hint, onClick }) => (
  <button className="nh-row" onClick={onClick}><Icon size={21} strokeWidth={1.6} /><span className="txt"><strong>{title}</strong>{hint && <span>{hint}</span>}</span><ChevronRight size={16} strokeWidth={1.8} /></button>
)

export function IdeaSheet({ idea, onScript, onText, onImage, onPlan, onClose }) {
  return (
    <HomeSheet title={idea.title} onClose={onClose} cross>
      {idea.why && <p className="nh-lead">{idea.why}</p>}
      <div className="nh-rows">
        <Row icon={Clapperboard} title="Написать сценарий" onClick={onScript} />
        <Row icon={TextQuote} title="Написать подпись" onClick={onText} />
        <Row icon={ImageIcon} title="Нарисовать обложку" onClick={onImage} />
        {onPlan && <Row icon={FileText} title="Поставить в контент-план" hint={idea.date ? `На ${dayMonth(idea.date)}` : 'На ближайший свободный день'} onClick={onPlan} />}
      </div>
    </HomeSheet>
  )
}

export function PlusSheet({ client, onShots, onMode, onMemory, onClose }) {
  return (
    <HomeSheet title="Добавить" onClose={onClose} cross>
      <div className="nh-rows">
        <label className="nh-row"><ImagePlus size={21} strokeWidth={1.6} /><span className="txt"><strong>Фото или снимок экрана</strong><span>Разобрать, поменять фон, взять за основу</span></span><ChevronRight size={16} strokeWidth={1.8} />
          <input type="file" accept="image/*" multiple onChange={e => { const f = [...e.target.files]; e.target.value = ''; onShots(f) }} />
        </label>
        <Row icon={Lightbulb} title="Находка для команды" hint="Сохранить чужой удачный приём" onClick={() => onMode('find')} />
        {client?.instagram_account_id && <Row icon={Eye} title="Конкурент" hint={`Следить за аккаунтом для «${client.name}»`} onClick={() => onMode('rival')} />}
        <Row icon={Brain} title="Память" hint="Что помощник знает и помнит" onClick={onMemory} />
      </div>
    </HomeSheet>
  )
}
