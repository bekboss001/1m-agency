// «Офис» — экран владельца: кто пришёл сегодня, как прошёл месяц, код и правила.
//
// День не считается, если его закрыли для всех (праздник) или простили одному
// человеку. Простить — поправка KPI (lib/kpiAdjust.js), сотрудник её не видит.
//
// Экран один на телефон и компьютер: лист с кодом удобнее печатать с компьютера, а
// место офиса запоминать телефоном, стоя в офисе.

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, MapPin, QrCode, SlidersHorizontal, ScanLine } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { loadOffice, saveRules, savePoint, locate, metres, far } from '../lib/office'
import { staffKpi, adjustmentsFor, officeDay, officeState, monthBounds, addDaysIso, grade } from '../lib/staffKpi'
import { excuseDay, removeAdjustment } from '../lib/kpiAdjust'
import { today as todayIso } from '../lib/tz'
import HomeSheet from './HomeSheet'
import { goBack, Avatar, Num, Note } from './Screen'
import { useToast } from './ui'
import { Scanner, OfficeDays, dayText } from './OfficeCheck'
import { saveFile } from './AssistantImage'
import { MONTHS, DOW, dowMonth, dayMonth, hm, span } from './words'
import './home.css'

const REASONS = ['Болезнь', 'Отгул', 'Задание вне офиса', 'Не работал телефон']
const ORDER = { late: 0, absent: 1, wait: 1, ontime: 2, shoot: 3, excused: 3 }
const boundsOf = day => monthBounds(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1)

export default function MobileOffice() {
  const navigate = useNavigate()
  const [note, flash] = useToast()
  const today = todayIso()
  const [day, setDay] = useState(today)
  const [tab, setTab] = useState('day')
  const month = useMemo(() => boundsOf(day), [day])
  const [data, setData] = useState(null) // { key, office, adjustments, point } | { key, missing }
  // { type: 'day', emp, day } | { type: 'month', emp } | { type: 'rules' } | { type: 'test' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  const load = useCallback(async () => {
    const [office, adj, point] = await Promise.all([
      loadOffice(month.from, month.to),
      supabase.from('kpi_adjustments').select('id, employee_id, kind, metric, client_id, day, month, amount, reason').eq('month', month.from).eq('metric', 'office'),
      supabase.from('office_point').select('code, lat, lon, radius_m').maybeSingle(),
    ])
    setData(office && point.data ? { key: month.from, office, adjustments: adj.data || [], point: point.data } : { key: month.from, missing: true })
  }, [month])
  useEffect(() => { load() }, [load])

  const ready = data?.key === month.from ? data : null
  const office = ready?.office
  const team = useMemo(() => (office?.team || []).filter(e => e.role === 'smm' || e.role === 'operator'), [office])

  const people = useMemo(() => {
    if (!office) return []
    return team.map(e => {
      const excuse = adjustmentsFor(ready.adjustments, e.id, month).excuse.get(`office|null|${day}`)
      const mark = office.marks.find(m => m.employee_id === e.id && m.day === day)
      return { ...e, d: officeState({ emp: e.id, day, today, rules: office.rules, mark, shoots: office.shoots, excuse }) }
    }).filter(e => !office.since[e.id] || office.since[e.id] <= day).sort((a, b) => ORDER[a.d.state] - ORDER[b.d.state])
  }, [office, ready, team, day, today, month])
  const months = useMemo(() => {
    if (!office) return []
    return team.map(e => ({ ...e, k: staffKpi({ emp: e.id, month, today, office, adjustments: ready.adjustments }).office }))
      .sort((a, b) => (a.k?.pct ?? 999) - (b.k?.pct ?? 999))
  }, [office, ready, team, month, today])

  // Изменить, показать ошибку или перечитать.
  const act = async (job, text) => {
    const r = await job
    const error = typeof r === 'string' ? r : r?.error
    if (error) { flash(`Не получилось: ${error}`); return false }
    await load()
    if (text) flash(text)
    return true
  }

  const rules = office?.rules
  const waiting = rules && officeDay(rules, day)
  const closed = rules?.closed?.includes(day)
  const count = s => people.filter(p => p.d.state === s).length
  const came = count('ontime') + count('late')
  const counted = came + count('wait') + count('absent')
  const sumOf = f => months.reduce((n, p) => n + (p.k ? f(p.k) : 0), 0)
  const total = sumOf(k => k.total)
  const onTime = sumOf(k => k.hit)
  const lates = sumOf(k => k.days.filter(d => d.state === 'late').length)
  const person = sheet?.emp && team.find(e => e.id === sheet.emp)
  const now = month.to >= today
  const shiftMonth = n => { const b = monthBounds(month.year, month.month + n); setDay(b.to < today ? b.to : today) }

  const arrows = (title, prev, next, stop, what) => (
    <header>
      <h2>{title}</h2>
      <button aria-label={`Предыдущий ${what}`} onClick={prev}><ChevronLeft size={20} strokeWidth={1.8} /></button>
      <button aria-label={`Следующий ${what}`} disabled={stop} onClick={next}><ChevronRight size={20} strokeWidth={1.8} /></button>
    </header>
  )

  return (
    <div className="nh">
      <header className="nh-top">
        <button className="nh-look nh-desk-only" aria-label="Назад" onClick={() => goBack(navigate, '/')}><ChevronLeft size={21} strokeWidth={1.7} /></button>
        <div><h1>Офис</h1>{rules?.starts_on && <p>Начало в {hm(rules.start_time)}, запас {rules.grace_min} мин</p>}</div>
        {rules?.starts_on && <button className="nh-look" aria-label="Код и правила" onClick={() => setSheet({ type: 'rules' })}><SlidersHorizontal size={19} strokeWidth={1.6} /></button>}
      </header>

      {!ready && <div className="nh-wait" role="status" aria-label="Загружаем"><i /></div>}
      {ready?.missing && <div className="nh-card nh-note">Отметки ещё не заведены в базе: выполните db/office.sql. <button className="nh-more" onClick={load}>Повторить</button></div>}

      {rules && !rules.starts_on && (
        <>
          <div className="nh-card nh-note">Сотрудники сканируют код у входа, приложение записывает время прихода и считает опоздания. Осталось подготовить офис.</div>
          <section><Setup point={ready.point} rules={rules} today={today} act={act} flash={flash} onTest={() => setSheet({ type: 'test' })} /></section>
        </>
      )}

      {rules?.starts_on && (
        <>
          <div className="nh-seg nh-tabs">
            {[['day', 'День'], ['month', 'Месяц']].map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
          </div>

          {tab === 'day' && (
            <>
              <section className="nh-card nh-day nh-month">
                {arrows(day === today ? 'Сегодня' : dowMonth(day), () => setDay(addDaysIso(day, -1)), () => setDay(addDaysIso(day, 1)), day >= today, 'день')}
                {waiting ? (
                  <div>
                    <Num label="Пришли" value={came} of={counted} part={counted ? came / counted : 0} />
                    <Num label="Опоздали" value={count('late')} part={came ? count('late') / came : 0} />
                    <Num label="На съёмке" value={count('shoot')} part={people.length ? count('shoot') / people.length : 0} />
                  </div>
                ) : (
                  <p>{closed ? 'Офис закрыт, день не считается.' : day < rules.starts_on ? `Считаем с ${dayMonth(rules.starts_on)}.` : `В этот день в офисе не ждём. Рабочие дни: ${rules.days.map(d => DOW[d]).join(', ')}.`}</p>
                )}
              </section>
              {waiting && (
                <section className="nh-card nh-list">
                  {people.map(p => (
                    <button key={p.id} className="row" onClick={() => setSheet({ type: 'day', emp: p.id, day })}>
                      <Avatar name={p.name} src={p.avatar_url} />
                      <span className="txt"><strong>{p.name}</strong><span>{dayText(p.d)}</span></span>
                      <span className="cost"><b className={['late', 'absent'].includes(p.d.state) ? 'up' : ''}>{p.d.at || '–'}</b></span>
                    </button>
                  ))}
                </section>
              )}
              {(waiting || closed) && (
                <button className="nh-close" onClick={() => act(saveRules({ closed: closed ? rules.closed.filter(d => d !== day) : [...rules.closed, day] }), closed ? 'День снова считается' : 'День не считается ни у кого')}>
                  {closed ? 'Офис работал, считать день' : 'Офис был закрыт, не считать день'}
                </button>
              )}
            </>
          )}

          {tab === 'month' && (
            <>
              <section className="nh-card nh-day nh-month">
                {arrows(`${MONTHS[month.month]}${month.year !== Number(today.slice(0, 4)) ? ` ${month.year}` : ''}`, () => shiftMonth(-1), () => shiftMonth(1), now, 'месяц')}
                {total ? (
                  <div>
                    <Num label="Вовремя" value={`${Math.round((onTime / total) * 100)}%`} part={onTime / total} />
                    <Num label="Опозданий" value={lates} part={lates / total} />
                    <Num label="Без отметки" value={total - onTime - lates} part={(total - onTime - lates) / total} />
                  </div>
                ) : <p>За этот месяц считать пока нечего.</p>}
              </section>
              {total > 0 && (
                <section className="nh-card nh-list">
                  {months.map(p => {
                    const late = p.k?.days.filter(d => d.state === 'late') || []
                    const none = p.k?.days.filter(d => d.state === 'absent').length || 0
                    return (
                      <button key={p.id} className="row" onClick={() => setSheet({ type: 'month', emp: p.id })}>
                        <Avatar name={p.name} src={p.avatar_url} />
                        <span className="txt"><strong>{p.name}</strong><span>{!p.k?.total ? 'Считать пока нечего' : [
                          late.length > 0 && `Опозданий ${late.length}, всего ${span(late.reduce((n, d) => n + d.late, 0))}`, none > 0 && `${late.length ? 'без' : 'Без'} отметки ${none}`,
                        ].filter(Boolean).join(', ') || 'Все дни вовремя'}</span></span>
                        <span className="cost"><b className={grade(p.k?.pct) === 'bad' ? 'up' : ''}>{p.k?.pct == null ? '–' : `${p.k.pct}%`}</b></span>
                      </button>
                    )
                  })}
                </section>
              )}
            </>
          )}
        </>
      )}

      {sheet?.type === 'day' && person && (
        <DaySheet person={person} d={(months.find(p => p.id === person.id)?.k?.days || []).find(x => x.day === sheet.day)} act={act} onClose={close} />
      )}
      {sheet?.type === 'month' && person && (
        <HomeSheet title={person.name} onClose={close} cross>
          <p className="nh-lead">{MONTHS[month.month]} {month.year}</p>
          <OfficeDays days={months.find(p => p.id === person.id)?.k?.days || []} onPick={d => setSheet({ type: 'day', emp: person.id, day: d.day })} />
        </HomeSheet>
      )}
      {sheet?.type === 'rules' && rules && (
        <HomeSheet title="Код и правила" onClose={close} cross>
          <Setup point={ready.point} rules={rules} today={today} act={act} flash={flash} onTest={() => setSheet({ type: 'test' })} />
        </HomeSheet>
      )}
      {sheet?.type === 'test' && <TestScan point={ready.point} onClose={close} />}
      <Note text={note} />
    </div>
  )
}

/* ─────────────────────────────── День человека ────────────────────────── */

function DaySheet({ person, d, act, onClose }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (job, text) => { setBusy(true); if (await act(job, text)) onClose(); else setBusy(false) }
  return (
    <HomeSheet title={person.name} onClose={onClose} cross>
      {!d ? <p className="nh-lead">В этот день отметка не нужна.</p> : (
        <>
          <p className="nh-lead">{dowMonth(d.day)}</p>
          <div className="nh-score"><b>{d.at || '–'}</b><span>{dayText(d)}</span></div>
          {(d.state === 'late' || d.state === 'absent') && (
            <form onSubmit={e => { e.preventDefault(); run(excuseDay({ emp: person.id, metric: 'office', day: d.day, reason }), 'День не считается') }}>
              <h3>Не считать этот день, причина</h3>
              <div className="nh-crew">{REASONS.map(r => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}</div>
              <input className="nh-in" style={{ marginTop: 8 }} aria-label="Другая причина" placeholder="Другая причина" value={REASONS.includes(reason) ? '' : reason} onChange={e => setReason(e.target.value)} />
              <button className="nh-cta" disabled={busy || !reason.trim()}>Не считать</button>
              <p className="nh-lead" style={{ marginTop: 12 }}>Сотрудник эту правку не увидит, изменится только его процент.</p>
            </form>
          )}
          {d.state === 'excused' && <button className="nh-cta" disabled={busy} onClick={() => run(removeAdjustment(d.excuse.id), 'День снова считается')}>Считать этот день</button>}
        </>
      )}
    </HomeSheet>
  )
}

/* ───────────────────────────── Код и правила ──────────────────────────── */

function Setup({ point, rules, today, act, flash, onTest }) {
  const [busy, setBusy] = useState(null)
  const [sure, setSure] = useState(false)
  const placed = point.lat !== null && point.lon !== null

  const place = async () => {
    setBusy('place')
    const s = await locate(12000)
    if (s.error) flash(s.error === 'denied' ? 'Доступ к геопозиции закрыт, разрешите его в настройках телефона' : 'Телефон не определил место, подойдите к окну')
    // Грубая точка хуже никакой: из-за неё не засчитается приход всей команде.
    else if (s.accuracy > 100) flash(`Точность только ${far(s.accuracy)}. Подойдите к окну и повторите с телефона`)
    else await act(savePoint({ lat: s.lat, lon: s.lon }), `Место запомнили, точность ${far(s.accuracy)}`)
    setBusy(null)
  }
  const print = async () => {
    setBusy('print')
    try {
      const { officeSheet } = await import('../lib/officeSheet')
      const say = await saveFile(await officeSheet(point.code))
      if (say) flash(say)
    } catch { flash('Лист не собрался, проверьте связь') }
    setBusy(null)
  }
  // Ближайшие рабочие дни: с них удобно начать.
  const starts = []
  for (let d = today, i = 0; starts.length < 3 && i < 20; d = addDaysIso(d, 1), i++) {
    if (officeDay({ ...rules, starts_on: today }, d)) starts.push(d)
  }

  const row = (Icon, title, text, onClick, label, off) => (
    <button className="row" disabled={off} onClick={onClick}>
      <Icon size={21} strokeWidth={1.6} /><span className="txt"><strong>{title}</strong><span>{text}</span></span><span className="pill">{label}</span>
    </button>
  )
  return (
    <>
      <div className="nh-card nh-list nh-setup">
        {row(MapPin, 'Место офиса', placed ? `Задано, допуск ${point.radius_m} м` : 'Нажмите, когда будете в офисе', place, busy === 'place' ? 'Ищем' : placed ? 'Заново' : 'Запомнить', Boolean(busy))}
        {row(QrCode, 'Лист с кодом', 'Распечатать и повесить у входа', print, busy === 'print' ? 'Готовим' : 'Печать', Boolean(busy))}
        {row(ScanLine, 'Проверка', 'Код читается, место сходится', onTest, 'Скан', Boolean(busy))}
      </div>

      <h3>{rules.starts_on ? 'Считаем с' : 'С какого дня считать'}</h3>
      <div className="nh-crew">
        {(rules.starts_on && !starts.includes(rules.starts_on) ? [rules.starts_on, ...starts.slice(0, 2)] : starts).map(d => (
          <button key={d} aria-pressed={rules.starts_on === d} onClick={() => act(saveRules({ starts_on: d }), `Считаем с ${dayMonth(d)}`)}>{d === today ? 'Сегодня' : dowMonth(d)}</button>
        ))}
      </div>
      <h3>Опоздание после {hm(rules.start_time)}, запас</h3>
      <div className="nh-crew">
        {[0, 5, 10, 15].map(n => <button key={n} aria-pressed={rules.grace_min === n} onClick={() => act(saveRules({ grace_min: n }))}>{n ? `${n} минут` : 'Без запаса'}</button>)}
      </div>
      {rules.starts_on && (
        <>
          <button className="nh-kill" style={{ marginTop: 16 }} onClick={async () => {
            if (!sure) { setSure(true); return }
            setSure(false)
            await act(savePoint({ code: crypto.randomUUID().replace(/-/g, '') }), 'Код сменили, распечатайте новый лист')
          }}>{sure ? 'Старый лист перестанет работать. Сменить?' : 'Сменить код'}</button>
          <button className="nh-kill" onClick={() => act(saveRules({ starts_on: null }), 'Отметки выключены')}>Выключить отметки</button>
        </>
      )}
    </>
  )
}

/** Проверка владельца: ничего не записывает, показывает расстояние и точность. */
function TestScan({ point, onClose }) {
  const onCode = async (code, spot, why) => (code !== point.code ? { error: 'code' } : { spot, why })
  return (
    <Scanner title="Проверка кода" onClose={onClose} onCode={onCode}
      fail={{ code: () => 'Это старый код. Распечатайте лист заново.' }}
      done={({ spot, why }) => {
        const m = spot && point.lat !== null ? metres(spot, point) : null
        const ok = m !== null && m - spot.accuracy <= point.radius_m
        return (
          <div className="nh-came">
            <b>{m === null ? 'Код верный' : ok ? 'Всё работает' : 'Слишком далеко'}</b>
            <p>{m === null
              ? (spot ? 'Место офиса ещё не задано.' : why === 'denied' ? 'Доступ к геопозиции закрыт: отметка пройдёт, но без подтверждения места.' : 'Телефон не определил место: отметка пройдёт, но без подтверждения места.')
              : `До точки офиса ${far(m)}, точность телефона ${far(spot.accuracy)}. Допуск ${far(point.radius_m)}.`}</p>
          </div>
        )
      }} />
  )
}
