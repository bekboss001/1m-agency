// Контент-план на телефоне.
//
// Сверху выбор клиента и период, под ним четыре стадии с числами: нажатие на
// стадию оставляет в списке только её. Список начинается с сегодняшнего дня,
// прошедшее свёрнуто, а посты, которые должны были выйти и не вышли, стоят
// отдельно. Календарь показывает число постов в каждом дне.
//
// Границы плана задаёт договор клиента: «договор до 14-го» означает план с 14-го
// по 14-е (lib/planWindow.js). У всех клиентов сразу общего договора нет, поэтому
// там календарный месяц.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ChevronDown, FileDown, Users, X, Plus, Camera } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { logAction } from '../lib/auditLog'
import { duties } from '../lib/packages'
import { planStateRow, PLAN_COLUMNS } from '../lib/postPlan'
import { planPeriod, fetchAvatars, knownAvatars } from '../lib/instagram'
import { planWindow, shiftWindow, windowDays, lastDayOf } from '../lib/planWindow'
import { dowOf, daysBetween } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import ClientPicker from './ClientPicker'
import PostForm from './PostForm'
import PostRow from './PostRow'
import PostSheet, { saveStatus } from './PostSheet'
import { useTopColor, Avatar, RowList, Note } from './Screen'
import { useToast } from './ui'
import { MONTHS, DOW, DOW_FULL, FLOW, STATUS, nPosts, nClients, dayOf, dayMonth, dayMon, hm } from './words'
import './home.css'

const DAYS_SHOWN = 5
const SHORT = { idea: 'Идеи', in_progress: 'В работе', review: 'Проверка', published: 'Вышли' }

/** «Декабрь» для месяца, «18 дек – 17 янв» для периода договора. */
const periodName = w => (w.anchor === 1
  ? `${MONTHS[Number(w.startsOn.slice(5, 7)) - 1]}${w.startsOn.slice(0, 4) === todayIso().slice(0, 4) ? '' : ` ${w.startsOn.slice(0, 4)}`}`
  : `${dayMon(w.startsOn)} – ${dayMon(lastDayOf(w))}`)

export default function MobileContent() {
  useTopColor()
  const navigate = useNavigate()
  const { profile } = useProfile()
  const [note, flash] = useToast()
  const [params, setParams] = useSearchParams()
  const today = todayIso()

  const isAdmin = profile?.role === 'admin'
  const emp = isAdmin ? null : profile?.employee_id || null

  const [clients, setClients] = useState(null)
  const [failed, setFailed] = useState(false)
  const [data, setData] = useState({ key: null, posts: [], shoots: [], error: false })
  const [shift, setShift] = useState(0) // 0 — текущий период, -1 — прошлый
  const [stage, setStage] = useState(null)
  const [view, setView] = useState('list')
  const [day, setDay] = useState(null) // день, открытый в календаре
  const [past, setPast] = useState(false)
  const [more, setMore] = useState(false)
  const [logos, setLogos] = useState(knownAvatars)
  const [pdf, setPdf] = useState(false)
  // { type: 'post', id } | { type: 'form', post? } | { type: 'clients' | 'pdf' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  const loadClients = useCallback(async () => {
    setFailed(false)
    const { data: list, error } = await supabase.from('clients')
      .select(`id, name, package, contract_end, smm_id, operator_id, instagram_account_id, ${PLAN_COLUMNS}`).eq('is_active', true).order('number')
    if (error) { setFailed(true); return }
    setClients(list || [])
    fetchAvatars((list || []).filter(c => c.instagram_account_id).map(c => c.id)).then(setLogos)
  }, [])
  useEffect(() => { loadClients() }, [loadClients])

  const wanted = params.get('client')
  const active = clients?.find(c => c.id === wanted) || null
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
  const run = useRef(0)
  const load = useCallback(async () => {
    const turn = ++run.current
    const [p, s] = await Promise.all([
      supabase.from('posts').select('id, client_id, title, status, post_type, publish_date, ig_permalink, off_plan')
        .gte('publish_date', first).lte('publish_date', last).order('publish_date'),
      supabase.from('shoots').select('id, client_id, shoot_date, time_start')
        .gte('shoot_date', first).lte('shoot_date', last).neq('status', 'cancelled'),
    ])
    if (turn === run.current) setData({ key: first + last, posts: p.data || [], shoots: s.data || [], error: Boolean(p.error) })
  }, [first, last])
  // Без списка клиентов не известны границы: договор задаёт их.
  useEffect(() => { if (clients) load() }, [clients, load])

  const ready = Boolean(clients && profile) && data.key === first + last
  // «Все клиенты» у сотрудника это его клиенты: чужие есть в выборе ниже.
  const mine = useMemo(() => new Set((clients || []).filter(c => !emp || duties(c, emp).any).map(c => c.id)), [clients, emp])
  const scope = useCallback(x => (active ? x.client_id === active.id : mine.has(x.client_id)), [active, mine])
  const posts = useMemo(() => (ready ? data.posts.filter(scope) : []), [ready, data, scope])
  const shoots = useMemo(() => (ready ? data.shoots.filter(scope) : []), [ready, data, scope])
  const count = s => posts.filter(p => p.status === s).length

  const clientOf = id => clients?.find(c => c.id === id)
  // Опубликован, но в ленте его нет: сверка ведёт клиента и двух дней хватило бы.
  const markOf = p => {
    if (p.off_plan) return 'вне плана'
    const c = clientOf(p.client_id)
    if (p.ig_permalink || p.status !== 'published' || p.post_type === 'stories') return null
    if (!c?.instagram_account_id || c.carry_posts == null || !c.contract_end) return null
    return p.publish_date >= planPeriod(c.contract_end, today).since && daysBetween(p.publish_date, today) >= 2 ? 'нет в Instagram' : null
  }

  const seen = stage ? posts.filter(p => p.status === stage) : posts
  const overdue = shift === 0 && !stage ? posts.filter(p => p.publish_date < today && p.status !== 'published') : []
  const groups = useMemo(() => {
    const map = new Map()
    for (const p of seen) map.set(p.publish_date, [...(map.get(p.publish_date) || []), p])
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [seen])
  // Прошедшее сворачиваем, только когда впереди что-то есть.
  const old = groups.filter(([d]) => d < today)
  const ahead = groups.filter(([d]) => d >= today)
  const fold = shift === 0 && ahead.length > 0 && old.length > 0
  const list = fold && !past ? ahead : groups
  const shown = more || (fold && past) ? list : list.slice(0, DAYS_SHOWN)
  const nOf = gs => gs.reduce((n, g) => n + g[1].length, 0)

  const reset = () => { setStage(null); setDay(null); setPast(false); setMore(false) }
  const go = n => { setShift(n); reset() }
  const choose = id => {
    close()
    if (id === (active?.id || null)) return
    go(0)
    setParams(id ? { client: id } : {}, { replace: !id || Boolean(active) })
    window.scrollTo(0, 0)
  }

  async function setStatus(post, status) {
    const put = v => setData(d => ({ ...d, posts: d.posts.map(p => (p.id === post.id ? { ...p, status: v } : p)) }))
    put(status)
    if (await saveStatus(post, status)) { put(post.status); flash('Не удалось сохранить'); return }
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
  async function remove(post) {
    const { data: rows, error } = await supabase.from('posts').delete().eq('id', post.id).select('id')
    if (error || !rows?.length) { flash('Не удалось удалить'); return }
    close()
    flash('Пост удалён')
    logAction(supabase, 'deleted', 'post', post.title)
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

  const items = [...(clients || [])].sort((a, b) => mine.has(b.id) - mine.has(a.id)).map(c => {
    const st = planStateRow(c)
    return { id: c.id, name: c.name, note: `${st.planDone} из ${st.plan}` }
  })
  const few = Math.min(emp ? mine.size : 7, 7) || 7
  const plan = active && shift === 0 ? planStateRow(active) : null
  const open = sheet?.type === 'post' ? data.posts.find(p => p.id === sheet.id) : null
  const row = p => <PostRow key={p.id} post={p} client={active ? null : clientOf(p.client_id)} logo={logos[p.client_id]} mark={markOf(p)} onOpen={() => setSheet({ type: 'post', id: p.id })} />
  const dayName = d => `${d === today ? 'Сегодня' : DOW_FULL[dowOf(d)]}, ${dayMonth(d)}`

  return (
    <div className="nh">
      <header className="nh-top">
        <div><h1>Контент</h1><p>{failed ? 'Нет связи с базой' : !ready ? 'Загружаем' : posts.length ? `${nPosts(posts.length)} в плане` : 'Постов в плане нет'}</p></div>
        <button className="nh-look" aria-label="Сохранить план в PDF" disabled={pdf || !clients?.length} onClick={() => (active ? exportPdf(active, period) : setSheet({ type: 'pdf' }))}><FileDown size={19} strokeWidth={1.6} /></button>
      </header>

      <div className="nh-card nh-chosen">
        <button className="who" onClick={() => setSheet({ type: 'clients' })}>
          {active ? <Avatar name={active.name} src={logos[active.id]} /> : <span className="nh-ava"><Users size={18} strokeWidth={1.6} /></span>}
          <span className="txt"><strong>{active?.name || (emp ? 'Мои клиенты' : 'Все клиенты')}</strong></span>
          {!active && clients && <small>{nClients(mine.size)}</small>}
          <ChevronDown size={18} strokeWidth={1.7} />
        </button>
        {active && <button className="all" aria-label="Показать всех клиентов" onClick={() => choose(null)}><X size={18} strokeWidth={1.7} /></button>}
      </div>

      <section className="nh-card nh-day nh-month nh-stages">
        <header>
          <h2>{periodName(period)}</h2>
          {shift !== 0 && <button className="back" onClick={() => go(0)}>к текущему</button>}
          <button aria-label="Предыдущий период" onClick={() => go(shift - 1)}><ChevronLeft size={20} strokeWidth={1.8} /></button>
          <button aria-label="Следующий период" onClick={() => go(shift + 1)}><ChevronRight size={20} strokeWidth={1.8} /></button>
        </header>
        <div>
          {FLOW.map(s => (
            <button key={s} aria-pressed={stage === s} onClick={() => { setStage(stage === s ? null : s); setMore(false) }}>
              <b>{ready ? count(s) : '–'}</b>{SHORT[s]}
            </button>
          ))}
        </div>
        {plan && <p>По договору вышло {plan.planDone} из {plan.plan}{plan.debt > 0 && `, долг закрыт на ${plan.debtDone} из ${plan.debt}`}</p>}
      </section>

      <div className="nh-seg">
        <button aria-pressed={view === 'list'} onClick={() => setView('list')}>Список</button>
        <button aria-pressed={view === 'cal'} onClick={() => setView('cal')}>Календарь</button>
      </div>

      {failed && <div className="nh-card nh-note">Не удалось загрузить клиентов. <button className="nh-more" onClick={loadClients}>Повторить</button></div>}
      {ready && data.error && <div className="nh-card nh-note">Не удалось загрузить посты. <button className="nh-more" onClick={load}>Повторить</button></div>}
      {!ready && !failed && <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /></div>}

      {ready && !data.error && view === 'list' && (
        <>
          {overdue.length > 0 && (
            <section>
              <div className="nh-head"><h2>Не вышли в срок</h2><span>{overdue.length}</span></div>
              <RowList items={overdue} shown={3}>{row}</RowList>
            </section>
          )}
          {fold && <button className="nh-fold" aria-expanded={past} onClick={() => setPast(v => !v)}>{past ? 'Скрыть прошедшие' : `Прошедшие: ${nPosts(nOf(old))}`}<ChevronDown size={16} strokeWidth={1.8} style={past ? { transform: 'rotate(180deg)' } : undefined} /></button>}
          {shown.map(([d, rows]) => (
            <section key={d}>
              <div className="nh-head"><h2>{dayName(d)}</h2>{rows.length > 1 && <span>{nPosts(rows.length)}</span>}</div>
              <RowList items={rows} shown={6}>{row}</RowList>
            </section>
          ))}
          {shown.length < list.length && <button className="nh-fold" onClick={() => setMore(true)}>Дальше: {nPosts(nOf(list) - nOf(shown))}<ChevronDown size={16} strokeWidth={1.8} /></button>}
          {groups.length === 0 && (
            <div className="nh-card nh-note">{stage ? 'На этой стадии постов нет.' : <>В этом периоде постов нет. <button className="nh-more" onClick={() => setSheet({ type: 'form' })}>Добавить пост</button></>}</div>
          )}
        </>
      )}

      {ready && !data.error && view === 'cal' && (
        <>
          <Calendar period={period} posts={seen} shoots={shoots} today={today} picked={day} onPick={d => setDay(day === d ? null : d)} />
          {day && (
            <section>
              <div className="nh-head"><h2>{dayName(day)}</h2></div>
              <div className="nh-card nh-list">
                {seen.filter(p => p.publish_date === day).map(row)}
                {shoots.filter(s => s.shoot_date === day).map(s => (
                  <button key={s.id} className="row" onClick={() => navigate(`/shoots?date=${day}`)}>
                    <span className="nh-ava"><Camera size={18} strokeWidth={1.6} /></span>
                    <span className="txt"><strong>Съёмка{s.time_start ? ` в ${hm(s.time_start)}` : ''}</strong><span>{clientOf(s.client_id)?.name}</span></span>
                    <ChevronRight className="go" size={18} strokeWidth={1.7} />
                  </button>
                ))}
                <button className="more" onClick={() => setSheet({ type: 'form', day })}><Plus size={17} strokeWidth={1.8} />Пост на этот день</button>
              </div>
            </section>
          )}
        </>
      )}

      {open && <PostSheet post={open} client={clientOf(open.client_id)} onClose={close} onStatus={s => setStatus(open, s)} onEdit={() => setSheet({ type: 'form', post: open })} onRemove={() => remove(open)} />}
      {sheet?.type === 'form' && <PostForm post={sheet.post} day={sheet.day} clientId={active?.id} clients={clients || []} emp={emp} logos={logos} onSave={save} onClose={close} />}
      {sheet?.type === 'clients' && <ClientPicker title="Чей план" items={items} shown={few} logos={logos} whole={emp ? 'Мои клиенты' : 'Все клиенты'} value={active?.id} empty="Клиентов пока нет" onPick={choose} onClose={close} />}
      {sheet?.type === 'pdf' && <ClientPicker title="Чей план сохранить" items={items} shown={few} logos={logos} empty="Клиентов пока нет" onClose={close}
        onPick={id => { const c = clientOf(id); exportPdf(c, planWindow(c.contract_end, today)) }} />}
      <Note text={note} />
    </div>
  )
}

/* Дни идут сплошь от начала периода до конца, первое число подписано месяцем:
   иначе не видно, где один месяц кончился и начался другой. */
function Calendar({ period, posts, shoots, today, picked, onPick }) {
  const days = windowDays(period)
  const n = d => posts.filter(p => p.publish_date === d).length
  return (
    <section className="nh-card nh-grid">
      {[1, 2, 3, 4, 5, 6, 0].map(d => <small key={d}>{DOW[d]}</small>)}
      {days.map((d, i) => {
        const shoot = shoots.some(s => s.shoot_date === d)
        return (
          <button key={d} aria-pressed={picked === d} className={d === today ? 'now' : d < today ? 'was' : ''} style={i ? undefined : { gridColumnStart: ((dowOf(d) + 6) % 7) + 1 }}
            aria-label={`${dayMonth(d)}, ${n(d) ? nPosts(n(d)) : 'постов нет'}${shoot ? ', съёмка' : ''}`} onClick={() => onPick(d)}>
            <b>{dayOf(d)}</b>
            {n(d) > 0 ? <i>{n(d)}</i> : shoot ? null : dayOf(d) === 1 && i > 0 && <span>{dayMon(d).split(' ')[1]}</span>}
            {shoot && <Camera size={12} strokeWidth={1.8} />}
          </button>
        )
      })}
      <p>Число: сколько постов в этот день. <Camera size={12} strokeWidth={1.8} /> съёмка.</p>
    </section>
  )
}
