// Таргет на телефоне, только для владельца: сколько потрачено, что это дало
// и у кого результат подорожал.
//
// Отдельного выбора клиента нет: кампании всех кабинетов загружены сразу, и
// подробности открываются шторкой по нажатию на клиента. Прошлый период
// догружается после основного: без него цена результата ни о чём не говорит.
//
// Данные идут через /api/meta-insights: токен Meta остаётся на сервере.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { RefreshCw, Share, Sparkles, ChevronRight, ChevronDown } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { today as todayIso } from '../lib/tz'
import { addDaysIso } from '../lib/staffKpi'
import { streamAi } from '../lib/streamAi'
import { targetReportText } from '../lib/targetReport'
import { GOALS, accountAds, mergeSummaries, goalMetrics, goalResult, plural, fmtNum, fmtMoney, fmtCompact } from '../lib/adGoals'
import { loadAccounts, fetchAccount, analysisPayload, periodDates, previousPeriod } from '../lib/targetAnalysis'
import { fetchAvatars, knownAvatars } from '../lib/instagram'
import { sendToTelegram, chatsFor } from '../lib/telegramBot'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import { useTopColor, Avatar, RowList, Note } from './Screen'
import { useToast } from './ui'
import { dayMonth } from './words'
import './home.css'

const dm = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
const span = (since, until) => ({ body: { since, until }, label: `${dm(since)} – ${dm(until)}` })
// label идёт в отчёт, say — в подпись «Потрачено …».
const PERIODS = [
  { body: { datePreset: 'today' }, label: 'Сегодня', say: 'сегодня' },
  { body: { datePreset: 'yesterday' }, label: 'Вчера', say: 'вчера' },
  { body: { datePreset: 'last_7d' }, label: '7 дней' },
  { body: { datePreset: 'last_30d' }, label: '30 дней' },
]
const MORE = [
  () => ({ body: { datePreset: 'this_month' }, label: 'Этот месяц', say: 'за этот месяц' }),
  () => {
    const until = addDaysIso(todayIso().slice(0, 8) + '01', -1)
    return { ...span(until.slice(0, 8) + '01', until), label: 'Прошлый месяц', say: 'за прошлый месяц' }
  },
  () => ({ ...span(addDaysIso(todayIso(), -13), todayIso()), label: '14 дней' }),
  () => ({ ...span(addDaysIso(todayIso(), -89), todayIso()), label: '90 дней' }),
]
const CLIENTS_SHOWN = 5
const GOALS_SHOWN = 3
const CAMPS_SHOWN = 4

// Уже загруженные периоды: переключение туда и обратно не ходит в Meta заново.
const FRESH_MS = 5 * 60e3
const seen = new Map()

/* ─────────────────────────────── Слова ──────────────────────────────── */

const compact = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : fmtCompact(n))
const big = (goal, m) => {
  const { value } = goalResult(goal, m)
  return goal === 'other' ? fmtMoney(m.spend) : goal === 'reach' ? compact(value) : fmtNum(value)
}
const price = (goal, m) => {
  const { cost } = goalResult(goal, m)
  if (goal === 'other') return ''
  return !cost ? 'результата нет' : goal === 'reach' ? `CPM ${fmtMoney(cost)}` : `по ${fmtMoney(cost)}`
}
const short = (goal, m) => {
  if (goal === 'other') return GOALS.other.label
  const { value } = goalResult(goal, m)
  return goal === 'reach' ? `Охват ${big(goal, m)}, ${price(goal, m)}` : `${big(goal, m)} ${plural(value || 0, GOALS[goal].unit)} ${price(goal, m)}`
}

/** Как изменилась цена результата. Мелкие колебания и единичные результаты молчат. */
function priceShift(goal, now, before) {
  if (goal === 'other' || !now || !before) return null
  const a = goalResult(goal, now)
  const b = goalResult(goal, before)
  if (!a.cost || !b.cost || a.value < 3 || b.value < 3) return null
  const k = a.cost / b.cost
  if (Math.abs(k - 1) < 0.1) return null
  return { up: k > 1, text: k >= 2 ? `дороже в ${k.toFixed(1).replace('.', ',')} раза` : `${k > 1 ? 'дороже' : 'дешевле'} на ${Math.round(Math.abs(k - 1) * 100)}%` }
}
const goalOf = (goals, goal) => goals?.find(g => g.goal === goal)?.m
const mainGoal = goals => goals.reduce((a, b) => (b.m.spend > a.m.spend ? b : a), goals[0])

/* ─────────────────────────────── Экран ──────────────────────────────── */

export default function MobileTarget() {
  useTopColor()
  const [note, flash] = useToast()
  const [clients, setClients] = useState(null) // null — ещё не знаем, у кого есть кабинет
  const [failed, setFailed] = useState(false)
  const [win, setWin] = useState(PERIODS[2])
  const [data, setData] = useState(null) // { key, rows, prev, at, error }
  const [busy, setBusy] = useState(true)
  const [logos, setLogos] = useState(knownAvatars)
  // { type: 'client' | 'ai', id } | { type: 'period' | 'report' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  const loadClients = useCallback(async () => {
    setFailed(false)
    const { data: list, error } = await supabase.from('clients').select('id, name, meta_account_id, instagram_account_id')
      .eq('is_active', true).order('number')
    if (error) { setFailed(true); setBusy(false); return }
    const own = (list || []).filter(c => c.meta_account_id)
    setClients(own)
    fetchAvatars(own.filter(c => c.instagram_account_id).map(c => c.id)).then(setLogos)
  }, [])
  useEffect(() => { loadClients() }, [loadClients])

  // Периоды переключают быстрее, чем отвечает Meta: нужен только последний ответ.
  const run = useRef(0)
  const load = useCallback(async (force = false) => {
    if (!clients) return
    const turn = ++run.current
    const live = () => turn === run.current
    const key = JSON.stringify(win.body)
    const known = seen.get(key)
    if (!force && known && Date.now() - known.at < FRESH_MS) { setData(known); setBusy(false); return }

    setBusy(true)
    const { rows, error } = clients.length ? await loadAccounts(clients, win.body) : { rows: [] }
    if (!live()) return
    const next = { key, rows, prev: null, at: Date.now(), error: error || (rows.length && rows.every(r => r.error) ? rows[0].error : null) }
    setData(next)
    setBusy(false)
    if (next.error) return
    seen.set(key, next)

    // Сегодня ещё не кончилось: сравнение с полным вчера всегда показывало бы спад.
    const dates = periodDates(win.body)
    if (!dates || dates.since === todayIso()) return
    const before = previousPeriod(dates)
    const good = rows.filter(r => !r.error)
    const answers = await Promise.all(good.map(r => fetchAccount(r.client.meta_account_id, before)))
    const full = { ...next, prev: new Map(good.map((r, i) => [r.client.id, answers[i]])) }
    if (seen.get(key) === next) seen.set(key, full)
    if (live()) setData(full)
  }, [clients, win])
  useEffect(() => { load() }, [load])

  const ready = data?.key === JSON.stringify(win.body)
  const rows = useMemo(() => (ready && !data.error ? data.rows : []), [ready, data])
  const prev = useMemo(() => {
    const out = new Map()
    if (ready && data.prev) for (const [id, r] of data.prev) if (!r.error) out.set(id, accountAds(r.stats, r.campaigns))
    return out
  }, [ready, data])

  const running = rows.filter(r => r.ads.m?.spend > 0)
  const silent = rows.filter(r => !r.error && !(r.ads.m?.spend > 0))
  const broken = rows.filter(r => r.error)
  const spent = running.reduce((n, r) => n + r.ads.m.spend, 0)
  const goals = mergeSummaries(running.map(r => r.ads.goals))
  // Итог сравниваем, только если прошлый период ответил по всем кабинетам.
  const whole = ready && data.prev && prev.size === data.prev.size
  const before = whole ? [...prev.values()].reduce((n, a) => n + (a.m?.spend || 0), 0) : 0
  const goalsBefore = whole ? mergeSummaries([...prev.values()].map(a => a.goals)) : null
  const say = win.say || `за ${win.label}`

  // Разбор стоит денег: тот же период и те же данные второй раз не спрашиваем.
  const [ai, setAi] = useState({})
  const aiKey = id => `${data?.key}|${data?.at}|${id || 'all'}`
  async function analyze(id) {
    setSheet({ type: 'ai', id })
    const key = aiKey(id)
    if (ai[key] && !ai[key].error) return
    const put = v => setAi(x => ({ ...x, [key]: v }))
    put({ busy: true, text: '' })
    const picked = id ? rows.filter(r => r.client.id === id) : rows
    const payload = await analysisPayload({
      rows: picked, windowBody: win.body, periodLabel: win.label, prevOf: data.prev,
      scope: id ? picked[0]?.client.name || '' : 'все кабинеты',
    })
    const { text, error } = await streamAi(payload, part => put({ busy: true, text: part }))
    put(error || !text.trim() ? { text: '', error: error || 'Пустой ответ, попробуйте ещё раз' } : { text })
  }

  const one = sheet?.id ? rows.find(r => r.client.id === sheet.id) : null
  const custom = !PERIODS.includes(win)
  const clock = data?.at ? new Date(data.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <div className="nh">
      <header className="nh-top">
        <div>
          <h1>Таргет</h1>
          <p>{busy ? 'Спрашиваем Meta' : ready && !data.error ? `Обновлено в ${clock}` : 'Нет данных'}</p>
        </div>
        <button className="nh-look" aria-label="Обновить" disabled={busy} onClick={() => (clients ? load(true) : loadClients())}><RefreshCw size={18} strokeWidth={1.7} className={busy ? 'nh-spin' : ''} /></button>
        <button className="nh-look" aria-label="Отчёт" disabled={!rows.length} onClick={() => setSheet({ type: 'report' })}><Share size={19} strokeWidth={1.6} /></button>
      </header>
      <InstallHint />

      <div className="nh-seg nh-period">
        {PERIODS.map(p => <button key={p.label} aria-pressed={win === p} onClick={() => setWin(p)}>{p.label}</button>)}
        <button aria-pressed={custom} onClick={() => setSheet({ type: 'period' })}>{custom ? win.label : 'Другой'}</button>
      </div>

      {(failed || (ready && data.error)) && (
        <div className="nh-card nh-note">{failed ? 'Не удалось загрузить клиентов.' : data.error} <button className="nh-more" onClick={() => (failed ? loadClients() : load(true))}>Повторить</button></div>
      )}
      {!failed && !ready && <div className="nh-wait" role="status" aria-label="Загружаем"><i /></div>}
      {clients?.length === 0 && ready && <div className="nh-card nh-note">Ни у одного клиента не привязан рекламный кабинет. Это делается в карточке клиента.</div>}

      {rows.length > 0 && (
        <>
          <section className="nh-card nh-spend">
            <h2>Потрачено {say}</h2>
            <div className="sum"><b>{spent ? fmtMoney(spent) : '$0'}</b>{before > 0 && <span>{shiftOf(spent, before)}</span>}</div>
            <Days rows={running} dates={periodDates(win.body)} />
            <Goals goals={goals} before={goalsBefore} total={spent} />
          </section>

          {running.length > 0 && (
            <button className="nh-card nh-ai" onClick={() => analyze(null)}>
              <Sparkles size={21} strokeWidth={1.6} />
              <span className="txt"><strong>Разбор ИИ</strong><span>Что работает и что поменять</span></span>
              <ChevronRight size={18} strokeWidth={1.7} />
            </button>
          )}

          {running.length > 0 && (
            <section>
              <div className="nh-head"><h2>Клиенты</h2><span>{running.length > 1 && 'по расходу'}</span></div>
              <RowList items={running} shown={CLIENTS_SHOWN}>
                {({ client: c, ads }) => {
                  const g = ads.goals.length ? mainGoal(ads.goals) : null
                  const shift = g && priceShift(g.goal, g.m, goalOf(prev.get(c.id)?.goals, g.goal))
                  return (
                    <button key={c.id} className="row" onClick={() => setSheet({ type: 'client', id: c.id })}>
                      <Avatar name={c.name} src={logos[c.id]} />
                      <span className="txt"><strong>{c.name}</strong><span>{g ? short(g.goal, g.m) : 'Кампании не найдены'}</span></span>
                      <span className="cost"><b>{fmtMoney(ads.m.spend)}</b>{shift && <small className={shift.up ? 'up' : ''}>{shift.text}</small>}</span>
                    </button>
                  )
                }}
              </RowList>
            </section>
          )}

          {(silent.length > 0 || broken.length > 0) && (
            <section>
              <div className="nh-head"><h2>{silent.length ? 'Реклама не идёт' : 'Нет данных'}</h2><span>{silent.length || ''}</span></div>
              <div className="nh-card nh-note">
                {silent.length > 0 && <div>{silent.map(r => r.client.name).join(', ')}</div>}
                {broken.map(r => <div key={r.client.id} className="miss">{r.client.name}: {r.error}</div>)}
              </div>
            </section>
          )}
        </>
      )}

      {sheet?.type === 'client' && one && <ClientSheet row={one} before={prev.get(one.client.id)} say={say} onClose={close} onAi={() => analyze(one.client.id)} />}
      {sheet?.type === 'period' && <PeriodSheet win={win} onClose={close} onPick={w => { setWin(w); close() }} />}
      {sheet?.type === 'report' && (
        <HomeSheet title="Отчёт" onClose={close} cross>
          <Outgoing flash={flash} text={targetReportText({
            rows: rows.map(r => ({ name: r.client.name, stats: r.stats, campaigns: r.campaigns, error: r.error })),
            periodLabel: win.label, dateLabel: new Date().toLocaleDateString('ru-RU'),
          })} />
        </HomeSheet>
      )}
      {sheet?.type === 'ai' && <AiSheet state={ai[aiKey(sheet.id)]} title={one ? one.client.name : 'Разбор ИИ'} say={`Разбор ${say}`} flash={flash} onClose={close} onRetry={() => analyze(sheet.id)} />}
      <Note text={note} />
    </div>
  )
}

const shiftOf = (now, was) => {
  const p = Math.round((now / was - 1) * 100)
  return p === 0 ? 'как в прошлый период' : `${p > 0 ? '+' : '−'}${Math.abs(p)}% к прошлому периоду`
}

/* ─────────────────────────────── Сводка ─────────────────────────────── */

// Расход по дням. Meta пропускает дни без расхода — ставим нули, иначе пауза на
// графике не видна. Длинный период складываем по неделям. Сумма дня — по касанию.
function Days({ rows, dates }) {
  const [at, setAt] = useState(null)
  const bars = useMemo(() => {
    const by = new Map()
    for (const r of rows) for (const p of r.series || []) by.set(p.date, (by.get(p.date) || 0) + p.spend)
    const all = []
    for (let d = dates?.since; d && d <= dates.until; d = addDaysIso(d, 1)) all.push({ from: d, to: d, v: by.get(d) || 0 })
    if (all.length <= 35) return all
    const weeks = []
    for (let i = 0; i < all.length; i += 7) {
      const w = all.slice(i, i + 7)
      weeks.push({ from: w[0].from, to: w[w.length - 1].to, v: w.reduce((n, x) => n + x.v, 0) })
    }
    return weeks
  }, [rows, dates?.since, dates?.until]) // eslint-disable-line react-hooks/exhaustive-deps
  if (bars.length < 2 || !rows.length) return null
  const max = Math.max(...bars.map(b => b.v), 0.01)
  const point = e => {
    const r = e.currentTarget.getBoundingClientRect()
    setAt(Math.max(0, Math.min(bars.length - 1, Math.floor(((e.clientX - r.left) / r.width) * bars.length))))
  }
  const key = e => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (step) { e.preventDefault(); setAt(i => Math.max(0, Math.min(bars.length - 1, (i ?? bars.length) + step))) }
  }
  const b = bars[at]
  const name = x => (x.from === x.to ? dayMonth(x.from) : `${dm(x.from)} – ${dm(x.to)}`)
  return (
    <div className="nh-days">
      <div className="plot" role="slider" tabIndex={0} aria-label="Расход по дням" aria-valuemin={0} aria-valuemax={bars.length - 1} aria-valuenow={at ?? bars.length - 1}
        aria-valuetext={`${name(b || bars[bars.length - 1])}: ${money0((b || bars[bars.length - 1]).v)}`}
        onPointerDown={point} onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') point(e) }} onPointerLeave={e => { if (e.pointerType === 'mouse') setAt(null) }} onKeyDown={key}>
        {bars.map((x, i) => <i key={x.from} className={at !== null && i !== at ? 'dim' : ''}><u style={{ height: `${(x.v / max) * 100}%` }} /></i>)}
      </div>
      <p>{b ? <><span>{name(b)}</span><b>{money0(b.v)}</b></> : <><span>{dayMonth(bars[0].from)}</span><span>{dayMonth(bars[bars.length - 1].to)}</span></>}</p>
    </div>
  )
}
const money0 = v => (v > 0 ? fmtMoney(v) : '$0')

// У каждой цели свой результат и своя цена: складывать их между собой нельзя.
// Порядок общий для приложения: сначала то, что приносит заявки.
function Goals({ goals, before, total }) {
  const [all, setAll] = useState(false)
  if (!goals.length) return <p className="none">За этот период реклама не шла.</p>
  const hidden = goals.length - GOALS_SHOWN
  return (
    <div className="goals">
      {(all ? goals : goals.slice(0, GOALS_SHOWN)).map(({ goal, m }) => {
        const shift = priceShift(goal, m, goalOf(before, goal))
        return (
          <div key={goal}>
            <span className="txt"><strong>{GOALS[goal].label}</strong><span>{goal === 'other' ? '' : `${fmtMoney(m.spend)}, `}{Math.round((m.spend / total) * 100)}% бюджета</span></span>
            <span className="cost"><b>{big(goal, m)}</b><small>{price(goal, m)}{shift && <>, <em className={shift.up ? 'up' : ''}>{shift.text}</em></>}</small></span>
          </div>
        )
      })}
      {hidden > 0 && !all && <button className="more" onClick={() => setAll(true)}>Другие цели: {hidden}<ChevronDown size={16} strokeWidth={1.8} /></button>}
    </div>
  )
}

/* ─────────────────────────────── Шторки ─────────────────────────────── */

const Metrics = ({ items }) => <dl className="nh-metrics">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>

function ClientSheet({ row, before, say, onClose, onAi }) {
  const { client, ads } = row
  const [open, setOpen] = useState(null)
  const [all, setAll] = useState(false)
  const camps = all ? ads.camps : ads.camps.slice(0, CAMPS_SHOWN)
  const hidden = ads.camps.length - camps.length
  return (
    <HomeSheet title={client.name} onClose={onClose} cross>
      <p className="nh-lead">Потрачено {say}: {fmtMoney(ads.m.spend)}</p>
      {/* Одна цель — все её цифры. Несколько — короткий список, цифры внутри кампаний. */}
      {ads.goals.length > 1 ? <Goals goals={ads.goals} before={before?.goals} total={ads.m.spend} /> : ads.goals.map(({ goal, m }) => {
        const shift = priceShift(goal, m, goalOf(before?.goals, goal))
        return (
          <section key={goal} className="nh-goal">
            <h3>{GOALS[goal].label}{shift && <span className={shift.up ? 'up' : ''}>{shift.text}</span>}</h3>
            <Metrics items={goalMetrics(goal, m).filter(([k]) => k !== 'Потрачено').slice(0, 6)} />
          </section>
        )
      })}
      {ads.camps.length > 0 && <h3>Кампании</h3>}
      <div className="nh-camps">
        {camps.map(c => {
          const id = c.id || c.name
          return (
            <div key={id}>
              <button aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
                <span className="txt"><strong>{c.name}</strong><span>{c.status === 'ACTIVE' ? 'Идёт' : 'На паузе'}, {short(c.goal, c.m).replace(/^./, x => x.toLowerCase())}</span></span>
                <b>{fmtMoney(c.m.spend)}</b>
              </button>
              {open === id && <Metrics items={goalMetrics(c.goal, c.m).filter(([k]) => k !== 'Потрачено').slice(0, 6)} />}
            </div>
          )
        })}
        {hidden > 0 && <button className="more" onClick={() => setAll(true)}>Остальные: {hidden}<ChevronDown size={16} strokeWidth={1.8} /></button>}
      </div>
      <button className="nh-cta" onClick={onAi}>Разбор ИИ</button>
    </HomeSheet>
  )
}

function PeriodSheet({ win, onClose, onPick }) {
  const now = periodDates(win.body)
  const [from, setFrom] = useState(now.since)
  const [to, setTo] = useState(now.until)
  const bad = !from || !to ? 'Выберите обе даты' : from > to ? 'Начало позже конца' : null
  return (
    <HomeSheet title="Период" onClose={onClose} cross>
      <div className="nh-crew" style={{ marginTop: 14 }}>
        {MORE.map(make => { const w = make(); return <button key={w.label} aria-pressed={win.label === w.label} onClick={() => onPick(w)}>{w.label}</button> })}
      </div>
      <h3>Свои даты</h3>
      <div className="nh-dates">
        <input className="nh-in" type="date" aria-label="С какого дня" max={todayIso()} value={from} onChange={e => setFrom(e.target.value)} />
        <input className="nh-in" type="date" aria-label="По какой день" max={todayIso()} value={to} onChange={e => setTo(e.target.value)} />
      </div>
      {bad && <p className="nh-busy">{bad}</p>}
      <button className="nh-cta" disabled={Boolean(bad)} onClick={() => onPick(span(from, to))}>Показать</button>
    </HomeSheet>
  )
}

function AiSheet({ state, title, say, flash, onClose, onRetry }) {
  return (
    <HomeSheet title={title} onClose={onClose} cross>
      <p className="nh-lead">{say}</p>
      {state?.error ? <><p className="nh-busy" role="alert">Разбор не получился: {state.error}</p><button className="nh-cta" onClick={onRetry}>Попробовать ещё раз</button></>
        : !state || (state.busy && !state.text) ? <div className="nh-reading"><div className="nh-wait" style={{ margin: 0 }}><i /></div>Читаем цифры, это займёт до минуты</div>
          : state.busy ? <div className="nh-text tall">{state.text}</div>
            : <Outgoing text={state.text} flash={flash} tall />}
    </HomeSheet>
  )
}

// Текст, который отправляют: по кнопке на каждый чат, где включён «Таргет».
function Outgoing({ text, flash, tall }) {
  const [tg, setTg] = useState(null)
  const [sending, setSending] = useState(null)
  useEffect(() => { let on = true; chatsFor('target').then(x => { if (on) setTg(x) }); return () => { on = false } }, [])
  const copy = () => {
    if (!navigator.clipboard) { flash('Не удалось скопировать'); return }
    navigator.clipboard.writeText(text).then(() => flash('Скопировано'), () => flash('Не удалось скопировать'))
  }
  async function send(c) {
    setSending(c.chat_id)
    const r = await sendToTelegram(c.chat_id, text, 'target')
    setSending(null)
    flash(r.error || 'Отправлено в Telegram')
  }
  const chats = tg?.chats || []
  return (
    <>
      <pre className={`nh-text${tall ? ' tall' : ''}`}>{text}</pre>
      {chats.map(c => <button key={c.chat_id} className="nh-cta" disabled={sending !== null} onClick={() => send(c)}>{sending === c.chat_id ? 'Отправляем' : `Отправить в «${c.title || 'Telegram'}»`}</button>)}
      <button className={chats.length ? 'close' : 'nh-cta'} onClick={copy}>Скопировать</button>
      {tg && !chats.length && <p className="nh-lead" style={{ margin: '10px 0 0' }}>{tg.error || 'Чтобы отправлять в Telegram, включите «Таргет» у чата: Настройки, Бот.'}</p>}
    </>
  )
}
