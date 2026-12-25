// «Загрузить КП»: готовый план из файла раскладывается по дням клиента.
//
// Шаги: файл или текст → чей план → проверка → «Добавить». До последней кнопки в
// базу ничего не пишется. Читает файл lib/planFile.js, раскладывает по дням
// lib/planItems.js, здесь только показ и правки руками.

import { useEffect, useMemo, useState } from 'react'
import { FileUp, ChevronRight, LoaderCircle, Check } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { logAction } from '../lib/auditLog'
import { planWindow, shiftWindow } from '../lib/planWindow'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { readPlan, readPasted, addPosts } from '../lib/planFile'
import { placePlan, emptyDays, freeDay, takenDays, clientIn, asksOf } from '../lib/planItems'
import HomeSheet from './HomeSheet'
import ClientPicker from './ClientPicker'
import Week from './Week'
import { Avatar } from './Screen'
import { Day } from './PostRow'
import { TYPE, DOW, DOW_FULL, dayOf, dayMonth, dowMonth, nPosts, nAsks } from './words'

const TYPES = ['reels', 'carousel', 'post', 'stories']
const ACCEPT = '.docx,.xlsx,.pdf,.txt,.csv,image/*,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const WHY = { off: 'в среду не выкладываем', busy: 'этот день занят' }

export default function PlanUpload({ clients, logos, clientId, today, onDone, onClose }) {
  const [plan, setPlan] = useState(null)       // { heading, items }
  const [busy, setBusy] = useState(null)       // что происходит, словами
  const [error, setError] = useState(null)
  const [text, setText] = useState('')
  const [who, setWho] = useState(clientId || null)
  const [choosing, setChoosing] = useState(false)
  const [old, setOld] = useState(null)         // { id, posts } — что у клиента уже стоит
  const [onNext, setOnNext] = useState(null)   // посты без дат: в этот период или в следующий
  const [edits, setEdits] = useState({})
  const [open, setOpen] = useState(null)       // какой пост правим

  const client = clients.find(c => c.id === who) || null

  async function read(job) {
    setError(null); setBusy('Читаем файл')
    try {
      const found = await job({ today, on: e => setBusy(e.found ? `Нашли ${nPosts(e.found)}` : 'Читаем файл с помощью ИИ') })
      const guess = clientIn(found.heading, clients)
      setPlan(found); setEdits({}); setOnNext(null)
      if (!who) { if (guess) setWho(guess.id); else setChoosing(true) }
    } catch (e) {
      if (!e.say) console.error('kp:', e)
      setError(e.say || 'Файл не прочитался. Проверьте, что он открывается, или пришлите снимок страницы.')
    }
    setBusy(null)
  }

  useEffect(() => {
    if (!who || !plan) return
    let on = true
    supabase.from('posts').select('id, title, post_type, publish_date, status').eq('client_id', who)
      .gte('publish_date', addDaysIso(today, -60)).lte('publish_date', addDaysIso(today, 150))
      .then(({ data, error: e }) => { if (!on) return; if (e) setError('Не удалось проверить, что уже стоит в плане.'); else setOld({ id: who, posts: data || [] }) })
    return () => { on = false }
  }, [who, plan, today])

  const posts = old?.id === who ? old.posts : null
  const loose = plan ? plan.items.filter(x => !x.date).length : 0
  const now = useMemo(() => client && planWindow(client.contract_end, today), [client, today])
  const spare = useMemo(() => {
    if (!client || !posts) return null
    const next = shiftWindow(now, 1)
    return [emptyDays({ client, posts, today, period: now }), emptyDays({ client, posts, today, period: next, next: true })].map(e => e.empty.filter(d => d > today))
  }, [client, posts, now, today])
  // План без дат в конце периода почти всегда уже на следующий.
  const later = onNext ?? Boolean(spare && spare[0].length < loose / 2)
  const rows = useMemo(() => (spare ? placePlan(plan.items, { client, existing: posts, today, empty: spare[later ? 1 : 0] }) : []).map(r => ({ ...r, ...edits[r.key] })), [spare, plan, client, posts, today, later, edits])

  const going = rows.filter(r => r.date && r.state !== 'same' && !r.skip).sort((a, b) => a.date.localeCompare(b.date) || a.key - b.key)
  const dayless = rows.filter(r => !r.date && r.state !== 'same' && !r.skip)
  const same = rows.filter(r => r.state === 'same')
  const skipped = rows.filter(r => r.skip)
  const asks = going.reduce((n, r) => n + asksOf(r.notes).length, 0)
  const edit = (key, patch) => setEdits(e => ({ ...e, [key]: { ...e[key], ...patch } }))

  // Что останется пустым в том периоде, куда ложится план.
  const holes = useMemo(() => {
    if (!going.length || !posts) return []
    const period = planWindow(client.contract_end, going[0].date)
    return [...new Set(emptyDays({ client, today, period, next: period.startsOn > today, posts: [...posts, ...going.map(r => ({ publish_date: r.date, post_type: r.type }))] }).empty)]
  }, [going, posts, client, today])

  function spreadLoose() {
    const taken = takenDays([...posts, ...going.map(r => ({ publish_date: r.date, post_type: r.type }))])
    const put = {}
    for (const r of dayless) {
      const day = freeDay({ client, taken, today })
      if (!day) break
      taken.set(day, 1)
      put[r.key] = { ...edits[r.key], date: day, state: 'ok' }
    }
    setEdits(e => ({ ...e, ...put }))
  }

  async function save() {
    setBusy('Добавляем'); setError(null)
    const ids = await addPosts(who, going)
    setBusy(null)
    if (!ids) { setError('База не приняла план. Проверьте связь и нажмите ещё раз.'); return }
    logAction(supabase, 'created', 'post', `КП: ${nPosts(ids.length)}`)
    onDone({ clientId: who, ids, first: going[0].date })
  }

  if (choosing) {
    return <ClientPicker title="Чей это план" items={clients.map(c => ({ id: c.id, name: c.name }))} shown={7} logos={logos} empty="За вами пока не закреплён ни один клиент"
      onClose={who ? () => setChoosing(false) : onClose} onPick={id => { setWho(id); setEdits({}); setOnNext(null); setChoosing(false) }} />
  }

  const one = open !== null && rows.find(r => r.key === open)
  if (one) return <Edit row={one} today={today} countOf={d => posts.filter(p => p.publish_date === d).length + going.filter(r => r.date === d && r.key !== one.key).length} onSave={patch => { edit(one.key, patch); setOpen(null) }} onClose={() => setOpen(null)} />

  if (!plan) {
    return (
      <HomeSheet title="Загрузить КП" onClose={onClose} cross>
        {busy ? <div className="nh-reading" role="status"><LoaderCircle className="nh-spin" size={26} strokeWidth={1.6} />{busy}</div> : (
          <>
            <p className="nh-lead">Прочитаем план, разложим посты по дням клиента и покажем до добавления. Тексты переносим слово в слово.</p>
            <label className="nh-drop">
              <input type="file" accept={ACCEPT} multiple onChange={e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) read(o => readPlan(f, o)) }} />
              <FileUp size={24} strokeWidth={1.6} /><strong>Выбрать файл</strong><span>Word, Excel, PDF или снимки страниц</span>
            </label>
            <h3>Или вставьте текст</h3>
            <textarea className="nh-in" aria-label="Текст контент-плана" rows={4} value={text} onChange={e => setText(e.target.value)} placeholder="План из Telegram, заметок или таблицы"
              onPaste={e => { const html = e.clipboardData.getData('text/html'); if (!/<table/i.test(html)) return; e.preventDefault(); const t = e.clipboardData.getData('text/plain'); read(o => readPasted({ text: t, html }, o)) }} />
            {error && <p className="nh-busy" role="alert">{error}</p>}
            <button className="nh-cta" disabled={!text.trim()} onClick={() => read(o => readPasted({ text }, o))}>Разобрать текст</button>
          </>
        )}
      </HomeSheet>
    )
  }

  const guess = clientIn(plan.heading, clients)
  const line = (r, note) => (
    <button key={r.key} className="row" onClick={() => setOpen(r.key)}>
      {r.date ? <Day date={r.date} today={today} /> : <span className="day"><b>–</b></span>}
      <span className="txt two"><strong>{r.title}</strong><span>{TYPE[r.type]}{note && <>, <em>{note}</em></>}</span></span>
      <ChevronRight className="go" size={18} strokeWidth={1.7} />
    </button>
  )
  return (
    <HomeSheet title={rows.length ? `В файле ${nPosts(rows.length)}` : 'Загрузить КП'} onClose={onClose} cross>
      <button className="nh-pick" onClick={() => setChoosing(true)}>
        <Avatar name={client?.name} src={logos[who]} />
        <span className="txt"><strong>{client?.name}</strong></span><small>Сменить</small>
      </button>
      {guess && guess.id !== who && (
        <p className="nh-busy">В файле написано «{guess.name}», а выбран другой клиент. <button className="nh-more" onClick={() => { setWho(guess.id); setEdits({}) }}>Выбрать «{guess.name}»</button></p>
      )}
      {!posts && !error && <div className="nh-reading" role="status"><LoaderCircle className="nh-spin" size={26} strokeWidth={1.6} />Смотрим, какие дни свободны</div>}

      {posts && (
        <div className="nh-kp">
          {going.length > 1 && !loose && <h3>С {dayMonth(going[0].date)} по {dayMonth(going[going.length - 1].date)}</h3>}
          {loose > 0 && (
            <>
              <h3>Посты без даты поставить</h3>
              <div className="nh-seg">
                {[['В этот период', 0], ['В следующий', 1]].map(([label, n]) => <button key={n} aria-pressed={later === Boolean(n)} onClick={() => { setOnNext(Boolean(n)); setEdits({}) }}>{label}</button>)}
              </div>
            </>
          )}
          {going.length > 0 && <div className="nh-list">{going.map(r => line(r, r.state === 'moved' && !edits[r.key]?.date ? `было ${dowMonth(r.was)}: ${WHY[r.why]}` : null))}</div>}
          {dayless.length > 0 && (
            <>
              <h3>Пока без дня</h3>
              <div className="nh-list">
                {dayless.map(r => line(r, r.state === 'past' ? `в файле ${dayMonth(r.was)}, день прошёл` : 'свободного дня не хватило'))}
                <button className="more" onClick={spreadLoose}>Поставить на свободные дни</button>
              </div>
            </>
          )}
          {same.length > 0 && <><h3>Уже есть в плане, второй раз не добавим</h3>{same.map(r => <p key={r.key} className="had"><Check size={15} strokeWidth={2} />{r.title}</p>)}</>}
          {skipped.length > 0 && <><h3>Не добавляем</h3>{skipped.map(r => <p key={r.key} className="had">{r.title}<button onClick={() => edit(r.key, { skip: false })}>Вернуть</button></p>)}</>}
          {(holes.length > 0 || asks > 0) && going.length > 0 && (
            <p className="nh-lead tail">
              {holes.length > 0 && `Без темы ещё останутся: ${holes.slice(0, 6).map(d => `${DOW[dowOf(d)]} ${dayOf(d)}`).join(', ')}${holes.length > 6 ? ` и ещё ${holes.length - 6}` : ''}. `}
              {asks > 0 && `В плане ${nAsks(asks)} к клиенту: соберём их одним списком.`}
            </p>
          )}
        </div>
      )}
      {error && <p className="nh-busy" role="alert">{error}</p>}
      {posts && <button className="nh-cta stick" disabled={!going.length || Boolean(busy)} onClick={save}>{busy || (going.length ? `Добавить ${nPosts(going.length)}` : 'Добавлять нечего')}</button>}
    </HomeSheet>
  )
}

function Edit({ row, today, countOf, onSave, onClose }) {
  const [f, setF] = useState({ title: row.title, type: row.type, date: row.date, notes: row.notes })
  const set = patch => setF(x => ({ ...x, ...patch }))
  return (
    <HomeSheet title="Пост из файла" onClose={onClose} cross>
      <h3>О чём</h3>
      <textarea className="nh-in short" aria-label="О чём пост" rows={2} value={f.title} onChange={e => set({ title: e.target.value.replace(/\n/g, ' ') })} />
      <h3>Формат</h3>
      <div className="nh-crew">{TYPES.map(t => <button key={t} aria-pressed={f.type === t} onClick={() => set({ type: t })}>{TYPE[t]}</button>)}</div>
      <h3>Когда выходит</h3>
      <div className="nh-cal">
        <Week picked={f.date || today} today={today} min={today} unit={nPosts} countOf={countOf} onPick={d => set({ date: d < today ? today : d })} title={f.date ? `${DOW_FULL[dowOf(f.date)]}, ${dayMonth(f.date)}` : 'День не выбран'} />
      </div>
      <h3>Как снимать</h3>
      <textarea className="nh-in" aria-label="Как снимать и хук" rows={6} value={f.notes} onChange={e => set({ notes: e.target.value })} />
      <button className="nh-cta" disabled={!f.title.trim()} onClick={() => onSave({ ...f, title: f.title.trim(), ...(f.date && { state: 'ok' }) })}>Готово</button>
      <button className="nh-kill" onClick={() => onSave({ skip: true })}>Не добавлять</button>
    </HomeSheet>
  )
}
