// Контент-план на телефоне: на какие дни тем ещё нет и чем их закрыть.
//
// Без клиента — список, где первыми стоят те, у кого ближайший день пустой.
// У клиента — дни подряд: пост или пустая строка, в которую тема вписывается сразу.
// Нужные дни считает lib/postDays.js (план, долг, обязательные дни), пустые —
// lib/planItems.js. Готовый КП загружается файлом (PlanUpload.jsx).
//
// Границы плана задаёт договор клиента: «договор до 14-го» означает план с 14-го
// по 14-е (lib/planWindow.js).

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ChevronDown, FileDown, FileUp, Users, X, Camera, Check, Sparkles, MessageCircleQuestion } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { logAction } from '../lib/auditLog'
import { canSee } from '../lib/packages'
import { planStateRow, PLAN_COLUMNS } from '../lib/postPlan'
import { planPeriod, fetchAvatars, knownAvatars } from '../lib/instagram'
import { planWindow, shiftWindow, lastDayOf } from '../lib/planWindow'
import { emptyDays, freeDay, takenDays, asksOf } from '../lib/planItems'
import { addDaysIso, daysBetween } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import ClientPicker from './ClientPicker'
import PlanUpload from './PlanUpload'
import PostAsks from './PostAsks'
import PostForm from './PostForm'
import PostRow, { Day } from './PostRow'
import PostSheet, { saveStatus } from './PostSheet'
import { Avatar, Num, RowList, Note } from './Screen'
import { useToast } from './ui'
import { MONTHS, STATUS, nPosts, nClients, nThemes, nAsks, dayMonth, dayMon, dowMonth, hm } from './words'
import './home.css'

const ROWS_SHOWN = 10
const POST = 'id, client_id, title, status, post_type, publish_date, ig_permalink, off_plan, notes'

/** «Декабрь» для месяца, «18 дек – 17 янв» для периода договора. */
const periodName = w => (w.anchor === 1
  ? `${MONTHS[Number(w.startsOn.slice(5, 7)) - 1]}${w.startsOn.slice(0, 4) === todayIso().slice(0, 4) ? '' : ` ${w.startsOn.slice(0, 4)}`}`
  : `${dayMon(w.startsOn)} – ${dayMon(lastDayOf(w))}`)

export default function MobileContent() {
  const navigate = useNavigate()
  const { profile } = useProfile()
  const [note, flash] = useToast()
  const [params, setParams] = useSearchParams()
  const today = todayIso()
  const isAdmin = profile?.role === 'admin'

  const [everyone, setEveryone] = useState(null)
  // Сотрудник видит план только своих клиентов.
  const clients = useMemo(() => (everyone && profile ? everyone.filter(c => canSee(c, profile)) : null), [everyone, profile])
  const [failed, setFailed] = useState(false)
  const [data, setData] = useState({ key: null, posts: [], shoots: [], review: [], error: false })
  const [shift, setShift] = useState(0) // 0 — текущий период, 1 — следующий
  const [past, setPast] = useState(false)
  const [logos, setLogos] = useState(knownAvatars)
  const [pdf, setPdf] = useState(false)
  const [added, setAdded] = useState(null) // только что загруженный КП: его можно отменить
  // { type: 'post', id } | { type: 'form', post? } | { type: 'asks', posts } | { type: 'clients' | 'pdf' | 'upload' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  const loadClients = useCallback(async () => {
    setFailed(false)
    const { data: list, error } = await supabase.from('clients')
      .select(`id, name, package, contract_end, period_day, smm_id, operator_id, instagram_account_id, ${PLAN_COLUMNS}`).eq('is_active', true).order('number')
    if (error) { setFailed(true); return }
    setEveryone(list || [])
  }, [])
  useEffect(() => { loadClients() }, [loadClients])
  useEffect(() => {
    if (clients) fetchAvatars(clients.filter(c => c.instagram_account_id).map(c => c.id)).then(setLogos)
  }, [clients])

  // Клиент один — выбирать не из кого.
  const only = clients?.length === 1 ? clients[0] : null
  const active = clients?.find(c => c.id === params.get('client')) || only
  const id = active?.id || null
  const period = useMemo(() => shiftWindow(planWindow(active?.contract_end, today), shift), [active?.contract_end, today, shift])
  const first = period.startsOn
  const last = lastDayOf(period)

  // Метку убираем сразу, иначе форма открывалась бы и при обновлении страницы.
  const wantNew = params.get('new') === '1'
  useEffect(() => {
    if (!wantNew || !clients) return
    setSheet({ type: 'form' })
    setParams(p => { p.delete('new'); return p }, { replace: true })
  }, [wantNew, clients, setParams])

  // Периоды листают быстрее, чем отвечает база: нужен только последний ответ.
  const key = id ? id + first : 'all'
  const run = useRef(0)
  const load = useCallback(async () => {
    const turn = ++run.current
    const res = await Promise.all(id ? [
      supabase.from('posts').select(POST).eq('client_id', id).gte('publish_date', first).lte('publish_date', last).order('publish_date'),
      supabase.from('shoots').select('id, client_id, shoot_date, time_start').eq('client_id', id).gte('shoot_date', first).lte('shoot_date', last).neq('status', 'cancelled').order('shoot_date'),
    ] : [
      supabase.from('posts').select('client_id, publish_date, post_type, status').gte('publish_date', today).lte('publish_date', addDaysIso(today, 31)),
      { data: [] },
      supabase.from('posts').select(POST).eq('status', 'review').gte('publish_date', addDaysIso(today, -31)).order('publish_date'),
    ])
    if (turn === run.current) setData({ key, posts: res[0].data || [], shoots: res[1].data || [], review: res[2]?.data || [], error: Boolean(res[0].error) })
  }, [id, key, first, last, today])
  // Без списка клиентов не известны границы: договор задаёт их.
  useEffect(() => { if (clients) load() }, [clients, load])

  const ready = Boolean(clients) && data.key === key && !data.error
  const clientOf = x => clients?.find(c => c.id === x)

  /* ── Все клиенты ── */
  const overview = useMemo(() => {
    if (!ready || active) return []
    const by = new Map()
    for (const p of data.posts) by.set(p.client_id, [...(by.get(p.client_id) || []), p])
    return clients.map(c => ({ client: c, ...emptyDays({ client: c, posts: by.get(c.id) || [], today, period: planWindow(c.contract_end, today) }) }))
      .sort((a, b) => (a.empty[0] || '9').localeCompare(b.empty[0] || '9') || b.empty.length - a.empty.length)
  }, [ready, active, data.posts, clients, today])
  const lacking = overview.filter(x => x.empty.length)
  const full = overview.filter(x => !x.empty.length)
  const review = active ? [] : data.review.filter(p => clientOf(p.client_id))

  /* ── Один клиент ── */
  const posts = useMemo(() => (ready && active ? data.posts : []), [ready, active, data.posts])
  const days = useMemo(() => (ready && active && shift >= 0 ? emptyDays({ client: active, posts, today, period, next: shift > 0 }) : { empty: [], need: 0, ready: 0 }), [ready, active, posts, today, period, shift])
  const isOver = p => p.publish_date < today || (p.publish_date === today && p.status === 'published')
  const overdue = shift === 0 ? posts.filter(p => p.publish_date < today && p.status !== 'published') : []
  const gone = posts.filter(p => isOver(p) && !overdue.includes(p)).reverse()
  const ahead = shift < 0 ? [] : [
    ...posts.filter(p => !isOver(p)).map(p => ({ date: p.publish_date, id: p.id, post: p })),
    ...days.empty.map((d, i) => ({ date: d, id: d + '/' + days.empty.slice(0, i).filter(x => x === d).length })),
    ...data.shoots.filter(s => s.shoot_date >= today).map(s => ({ date: s.shoot_date, id: s.id, shoot: s })),
  ].sort((a, b) => a.date.localeCompare(b.date) || Boolean(a.shoot) - Boolean(b.shoot))
  const asking = posts.filter(p => p.status !== 'published' && asksOf(p.notes).length)
  const asks = asking.reduce((n, p) => n + asksOf(p.notes).length, 0)
  const state = active && shift === 0 ? planStateRow(active) : null
  // Невышедший пост переезжает на первый пустой день, а без пустых — на ближайший свободный.
  const target = overdue.length ? days.empty.find(d => d > today) || freeDay({ client: active, taken: takenDays(posts), today }) : null

  // Опубликован, но в ленте его нет: сверка ведёт клиента и двух дней хватило бы.
  const markOf = p => {
    const n = asksOf(p.notes).length
    if (p.status !== 'published' && n) return `${nAsks(n)} клиенту`
    if (p.off_plan) return 'вне плана'
    if (p.ig_permalink || p.status !== 'published' || p.post_type === 'stories') return null
    if (!active?.instagram_account_id || active.carry_posts == null || !active.contract_end) return null
    return p.publish_date >= planPeriod(active.contract_end, today).since && daysBetween(p.publish_date, today) >= 2 ? 'нет в Instagram' : null
  }

  const go = n => { setShift(n); setPast(false) }
  const choose = x => {
    close()
    if (x === id) return
    go(0); setAdded(null)
    setParams(x ? { client: x } : {}, { replace: !x || Boolean(active) })
    window.scrollTo(0, 0)
  }

  /* ── Правки ── */
  const patchPost = (pid, patch) => setData(d => ({ ...d, posts: d.posts.map(p => (p.id === pid ? { ...p, ...patch } : p)), review: d.review.map(p => (p.id === pid ? { ...p, ...patch } : p)) }))
  async function setStatus(post, status) {
    patchPost(post.id, { status })
    if (await saveStatus(post, status)) { patchPost(post.id, { status: post.status }); flash('Не удалось сохранить'); return }
    flash(`Стадия: ${STATUS[status].toLowerCase()}`)
  }
  async function save(post, form) {
    const { data: rows, error } = post
      ? await supabase.from('posts').update(form).eq('id', post.id).select('id')
      : await supabase.from('posts').insert({ ...form, status: 'idea' }).select('id')
    if (error || !rows?.length) return error?.message || 'база не разрешила'
    close()
    flash(post ? 'Изменения сохранены' : `Пост добавлен на ${dayMonth(form.publish_date)}`)
    logAction(supabase, post ? 'updated' : 'created', 'post', form.title)
    load()
    return null
  }
  async function move(post, date) {
    const { data: rows, error } = await supabase.from('posts').update({ publish_date: date }).eq('id', post.id).select('id')
    if (error || !rows?.length) { flash('Не удалось перенести'); return }
    flash(`Перенесён на ${dowMonth(date)}`)
    logAction(supabase, 'updated', 'post', post.title)
    load()
  }
  async function remove(post) {
    const { data: rows, error } = await supabase.from('posts').delete().eq('id', post.id).select('id')
    if (error || !rows?.length) { flash('Не удалось удалить'); return }
    close()
    flash('Пост удалён')
    logAction(supabase, 'deleted', 'post', post.title)
    load()
  }
  // КП загружен: показываем тот период, куда он лёг.
  function uploaded({ clientId, ids, first: day }) {
    const w = planWindow(clientOf(clientId).contract_end, today)
    close(); setPast(false)
    setShift(day >= w.endsOn ? 1 : 0)
    setAdded({ clientId, ids })
    if (clientId === id) load()
    else setParams({ client: clientId }, { replace: Boolean(active) })
    window.scrollTo(0, 0)
  }
  async function undo() {
    const { data: rows, error } = await supabase.from('posts').delete().in('id', added.ids).select('id')
    if (error || !rows?.length) { flash('Не удалось отменить'); return }
    logAction(supabase, 'deleted', 'post', `КП: ${nPosts(rows.length)}`)
    setAdded(null)
    flash('Загрузка отменена')
    load()
  }

  // Документ уходит клиенту, поэтому он всегда про одного клиента.
  async function exportPdf(client, w) {
    close()
    setPdf(true)
    flash('Собираем PDF')
    try {
      const { exportContentPlanPdf } = await import('../lib/contentPlanPdf')
      await exportContentPlanPdf({ clientId: client.id, period: w })
      flash('PDF готов')
    } catch (e) {
      flash(`Не удалось собрать: ${String(e?.message || e).slice(0, 60)}`)
    }
    setPdf(false)
  }

  const NOBODY = isAdmin ? 'Клиентов пока нет' : 'За вами пока не закреплён ни один клиент'
  const items = (clients || []).map(c => { const st = planStateRow(c); return { id: c.id, name: c.name, note: `${st.planDone} из ${st.plan}` } })
  const missing = active ? days.empty.length : lacking.reduce((n, x) => n + x.empty.length, 0)
  const open = sheet?.type === 'post' ? [...data.posts, ...data.review].find(p => p.id === sheet.id) : null
  const row = (p, more) => <PostRow key={p.id} post={p} day={p.publish_date} today={today} mark={markOf(p)} onOpen={() => setSheet({ type: 'post', id: p.id })} {...more} />

  return (
    <div className="nh">
      <header className="nh-top">
        <div><h1>Контент</h1><p>{failed || data.error ? 'Нет связи с базой' : !ready ? 'Загружаем' : !clients.length ? 'План появится вместе с клиентом' : shift < 0 ? 'Прошлый период' : missing ? `Не хватает: ${nThemes(missing)}` : 'Все темы на месте'}</p></div>
        <button className="nh-look" aria-label="Сохранить план в PDF" disabled={pdf || !clients?.length} onClick={() => (active ? exportPdf(active, period) : setSheet({ type: 'pdf' }))}><FileDown size={19} strokeWidth={1.6} /></button>
      </header>

      <div className="nh-card nh-chosen">
        <button className="who" onClick={() => setSheet({ type: 'clients' })}>
          {active ? <Avatar name={active.name} src={logos[active.id]} /> : <span className="nh-ava"><Users size={18} strokeWidth={1.6} /></span>}
          <span className="txt"><strong>{active?.name || (isAdmin ? 'Все клиенты' : 'Мои клиенты')}</strong></span>
          {!active && clients && <small>{nClients(clients.length)}</small>}
          <ChevronDown size={18} strokeWidth={1.7} />
        </button>
        {active && !only && <button className="all" aria-label="Показать всех клиентов" onClick={() => choose(null)}><X size={18} strokeWidth={1.7} /></button>}
      </div>

      {failed && <div className="nh-card nh-note">Не удалось загрузить клиентов. <button className="nh-more" onClick={loadClients}>Повторить</button></div>}
      {data.error && data.key === key && <div className="nh-card nh-note">Не удалось загрузить посты. <button className="nh-more" onClick={load}>Повторить</button></div>}
      {!ready && !failed && !data.error && <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /></div>}

      {ready && !active && clients.length > 0 && (
        <>
          <button className="nh-card nh-ai" onClick={() => setSheet({ type: 'upload' })}>
            <FileUp size={21} strokeWidth={1.6} /><span className="txt"><strong>Загрузить КП</strong><span>Посты сами встанут на свои дни</span></span><ChevronRight size={18} strokeWidth={1.7} />
          </button>
          {review.length > 0 && (
            <section>
              <div className="nh-head"><h2>На проверке</h2><span>{review.length}</span></div>
              <RowList items={review} shown={3}>{p => row(p, { client: clientOf(p.client_id), logo: logos[p.client_id], mark: dayMonth(p.publish_date), children: <ChevronRight className="go" size={18} strokeWidth={1.7} /> })}</RowList>
            </section>
          )}
          {lacking.length > 0 && (
            <section>
              <div className="nh-head"><h2>Не хватает тем</h2><span>{nClients(lacking.length)}</span></div>
              <RowList items={lacking} shown={7}>{x => <ClientRow key={x.client.id} x={x} today={today} logo={logos[x.client.id]} onOpen={() => choose(x.client.id)} />}</RowList>
            </section>
          )}
          {full.length > 0 && (
            <section>
              <div className="nh-head"><h2>Всё расписано</h2><span>{nClients(full.length)}</span></div>
              <RowList items={full} shown={lacking.length ? 3 : 7}>{x => <ClientRow key={x.client.id} x={x} today={today} logo={logos[x.client.id]} onOpen={() => choose(x.client.id)} />}</RowList>
            </section>
          )}
        </>
      )}
      {ready && clients.length === 0 && <div className="nh-card nh-note">{NOBODY}</div>}

      {ready && active && (
        <>
          <section className="nh-card nh-day nh-month">
            <header>
              <h2>{periodName(period)}</h2>
              {shift !== 0 && <button className="back" onClick={() => go(0)}>к текущему</button>}
              <button aria-label="Предыдущий период" onClick={() => go(shift - 1)}><ChevronLeft size={20} strokeWidth={1.8} /></button>
              <button aria-label="Следующий период" onClick={() => go(shift + 1)}><ChevronRight size={20} strokeWidth={1.8} /></button>
            </header>
            <div>
              {state && <Num label="Вышло" value={state.planDone} of={state.plan} part={state.plan ? state.planDone / state.plan : 0} />}
              {shift < 0 && <Num label="Вышло" value={posts.filter(p => p.status === 'published' && p.post_type !== 'stories').length} />}
              {shift >= 0 && <Num label="Темы готовы" value={days.ready} of={days.need} part={days.need ? days.ready / days.need : 1} />}
            </div>
            {state?.debt > 0 && <p>Вместе с долгом: закрыто {state.debtDone} из {state.debt}</p>}
          </section>

          {added?.clientId === id && <div className="nh-card nh-note nh-undo"><span>Из КП добавлено: {nPosts(added.ids.length)}</span><button onClick={undo}>Отменить</button><button aria-label="Скрыть" onClick={() => setAdded(null)}><X size={17} strokeWidth={1.8} /></button></div>}

          <div className="nh-duo">
            <button className="nh-card" onClick={() => setSheet({ type: 'upload' })}><FileUp size={19} strokeWidth={1.6} />Загрузить КП</button>
            <button className="nh-card" onClick={() => navigate(`/chat?client=${id}&do=plan`)}><Sparkles size={19} strokeWidth={1.6} />Придумать темы</button>
          </div>

          {asks > 0 && (
            <button className="nh-card nh-ai" onClick={() => setSheet({ type: 'asks', posts: asking })}>
              <MessageCircleQuestion size={21} strokeWidth={1.6} /><span className="txt"><strong>Уточнить у клиента</strong><span>{nAsks(asks)}, уйдут одним сообщением</span></span><ChevronRight size={18} strokeWidth={1.7} />
            </button>
          )}

          {overdue.length > 0 && (
            <section>
              <div className="nh-head"><h2>Не вышли в срок</h2><span>{overdue.length}</span></div>
              <div className="nh-card nh-list nh-late">
                {overdue.map(p => (
                  <div key={p.id} className="one">
                    {row(p, { children: <i /> })}
                    {target && <button className="pill" aria-label={`Перенести «${p.title}» на ${dowMonth(target)}`} onClick={() => move(p, target)}>На {dayMon(target)}</button>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {ahead.length > 0 && (
            <section>
              <div className="nh-head"><h2>{shift ? 'План' : 'Впереди'}</h2></div>
              <RowList key={key} items={ahead} shown={ROWS_SHOWN}>
                {x => (x.post ? row(x.post)
                  : x.shoot ? (
                    <button key={x.id} className="row" onClick={() => navigate(`/shoots?date=${x.date}`)}>
                      <Day date={x.date} today={today} /><span className="txt"><strong>Съёмка{x.shoot.time_start ? ` в ${hm(x.shoot.time_start)}` : ''}</strong></span><Camera className="go" size={18} strokeWidth={1.6} />
                    </button>
                  ) : <Blank key={x.id} date={x.date} today={today} onSave={title => save(null, { client_id: id, title, post_type: 'reels', publish_date: x.date })} />)}
              </RowList>
            </section>
          )}
          {shift >= 0 && ahead.length === 0 && <div className="nh-card nh-note">{days.need ? 'Постов впереди нет.' : 'План периода закрыт.'} <button className="nh-more" onClick={() => go(shift + 1)}>Следующий период</button></div>}

          {gone.length > 0 && (shift < 0
            ? <section><RowList items={gone} shown={ROWS_SHOWN}>{p => row(p)}</RowList></section>
            : <>
              <button className="nh-fold" aria-expanded={past} onClick={() => setPast(v => !v)}>{past ? 'Скрыть вышедшие' : `Уже вышли: ${nPosts(gone.length)}`}<ChevronDown size={16} strokeWidth={1.8} style={past ? { transform: 'rotate(180deg)' } : undefined} /></button>
              {past && <section><RowList items={gone} shown={ROWS_SHOWN}>{p => row(p)}</RowList></section>}
            </>)}
          {shift < 0 && gone.length === 0 && <div className="nh-card nh-note">В этом периоде постов нет.</div>}
        </>
      )}

      {open && <PostSheet post={open} client={clientOf(open.client_id)} onClose={close} onStatus={s => setStatus(open, s)} onEdit={() => setSheet({ type: 'form', post: open })} onRemove={() => remove(open)} onAsk={p => setSheet({ type: 'asks', posts: [p] })} />}
      {sheet?.type === 'form' && <PostForm post={sheet.post} clientId={id} clients={clients || []} logos={logos} onSave={save} onClose={close} />}
      {sheet?.type === 'asks' && <PostAsks posts={sheet.posts} flash={flash} onSaved={list => list.forEach(x => patchPost(x.id, { notes: x.notes }))} onClose={close} />}
      {sheet?.type === 'upload' && <PlanUpload clients={clients || []} logos={logos} clientId={id} today={today} onDone={uploaded} onClose={close} />}
      {sheet?.type === 'clients' && <ClientPicker title="Чей план" items={items} shown={7} logos={logos} whole={only ? null : isAdmin ? 'Все клиенты' : 'Мои клиенты'} value={id} empty={NOBODY} onPick={choose} onClose={close} />}
      {sheet?.type === 'pdf' && <ClientPicker title="Чей план сохранить" items={items} shown={7} logos={logos} empty={NOBODY} onClose={close}
        onPick={x => { const c = clientOf(x); exportPdf(c, planWindow(c.contract_end, today)) }} />}
      <Note text={note} />
    </div>
  )
}

function ClientRow({ x, today, logo, onOpen }) {
  const { client, empty, need } = x
  const near = empty[0]
  return (
    <button className="row" onClick={onOpen}>
      <Avatar name={client.name} src={logo} />
      <span className="txt">
        <strong>{client.name}</strong>
        <span>{near ? `Первый пустой день: ${near === today ? 'сегодня' : near === addDaysIso(today, 1) ? 'завтра' : dowMonth(near)}` : need ? 'Темы есть до конца периода' : 'План периода закрыт'}</span>
      </span>
      {near ? <span className="st review">{nThemes(empty.length)}</span> : <span className="st"><Check size={16} strokeWidth={2} /></span>}
      <ChevronRight className="go" size={18} strokeWidth={1.7} />
    </button>
  )
}

/** Пустой день: тема вписывается прямо в строку, остальное потом в самом посте. */
function Blank({ date, today, onSave }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function submit(e) {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError(await onSave(text.trim()))
    setBusy(false)
  }
  return (
    <form className="row blank" onSubmit={submit}>
      <Day date={date} today={today} />
      <span className="txt">
        <input aria-label={`Тема на ${dowMonth(date)}`} value={text} onChange={e => setText(e.target.value)} placeholder="Впишите тему" enterKeyHint="done" maxLength={200} />
        {error && <span role="alert">Не сохранилось: {error}</span>}
      </span>
      {text.trim() && <button className="pill" disabled={busy}>Сохранить</button>}
    </form>
  )
}
