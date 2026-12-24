// Экран «Съёмки» на компьютере (редизайн 02.12.2026, design_handoff_1m_agency_redesign).
//
// Слева: таймлайн выбранного дня по операторам и месяц сеткой. Справа:
// выбранная съёмка, очередь «Ждут подтверждения» и форма новой съёмки.
//
// Шрифты и лаймовый — нынешние десктопные (решение владельца): из макета
// взяты раскладка и элементы. Поведение прежнее, сверх него только
// «Подтвердить все» и смена даты через «Перенести».

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { today, parseYmd, nowAstana } from '../lib/tz'
import { D, ARCHIVO, GROTESK, NUM, SHOOT_STATUS } from './tokens'
import { Icon, LimeButton } from './ui'
import {
  fetchClients, fetchEmployees, fetchShoots, patchShoot, patchShoots, createShoot, deleteShoot,
} from './data'
import ShootsExport from './ShootsExport'

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']
const DOW_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']
const DOW_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

// Шкала дня по умолчанию с 9 до 20. Если в этот день есть съёмка раньше
// или позже, шкала раздвигается до неё (dayHours).
const DAY_FROM = 9
const DAY_TO = 20
const LANE_W = 160

// Сколько дней вперёд смотрим очередь «Ждут подтверждения».
const WAIT_DAYS = 60

const LABEL = { fontFamily: GROTESK, fontSize: 10.5, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: D.quiet }

const ymdOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (iso, n) => { const d = parseYmd(iso); return ymdOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)) }
const dm = iso => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '')
const hm = t => (t ? String(t).slice(0, 5) : '')
const toH = t => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return h + (m || 0) / 60 }
const st = s => SHOOT_STATUS[s] || SHOOT_STATUS.planned

// Конец съёмки на шкале: time_end, а без него — час после начала.
const endH = s => { const a = toH(s.time_start); const b = toH(s.time_end); return a === null ? null : b && b > a ? b : a + 1 }

function dayHours(list) {
  const starts = list.map(s => toH(s.time_start)).filter(h => h !== null)
  const ends = list.map(endH).filter(h => h !== null)
  const from = Math.max(0, Math.min(DAY_FROM, ...starts.map(Math.floor)))
  const to = Math.min(24, Math.max(DAY_TO, ...ends.map(Math.ceil)))
  return { H_FROM: from, H_SPAN: to - from }
}

function plural(n, one, few, many) {
  const a = Math.abs(n)
  if (a % 10 === 1 && a % 100 !== 11) return one
  if (a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 12 || a % 100 > 14)) return few
  return many
}

const byTime = (a, b) => (a.time_start || '99').localeCompare(b.time_start || '99')

// Сетка месяца с понедельника; недель столько, сколько нужно (5 или 6).
function buildGrid(year, month) {
  const first = new Date(year, month, 1)
  const lead = (first.getDay() + 6) % 7
  const days = new Date(year, month + 1, 0).getDate()
  const weeks = Math.ceil((lead + days) / 7)
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const d = new Date(year, month, i - lead + 1)
    return { date: d, iso: ymdOf(d), inMonth: d.getMonth() === month, dow: (d.getDay() + 6) % 7 }
  })
}

export default function ScreenShoots() {
  const [params, setParams] = useSearchParams()
  const todayIso = today()

  const initial = parseYmd(params.get('date')) || parseYmd(todayIso)
  const [selected, setSelected] = useState(ymdOf(initial))
  const [year, setYear] = useState(initial.getFullYear())
  const [month, setMonth] = useState(initial.getMonth())
  const [selId, setSelId] = useState(null)

  const [shoots, setShoots] = useState([])
  const [clients, setClients] = useState([])
  const [employees, setEmployees] = useState([])
  const [msg, setMsg] = useState(null)     // { text, bad, undo }
  const [exporting, setExporting] = useState(false)

  const [draft, setDraft] = useState({ client_id: '', time_start: '', location: '' })

  const cells = useMemo(() => buildGrid(year, month), [year, month])
  // Грузим и сетку месяца, и очередь ожидающих: одна выборка на оба блока.
  const from = cells[0].iso < todayIso ? cells[0].iso : todayIso
  const lastCell = cells[cells.length - 1].iso
  const waitTo = addDays(todayIso, WAIT_DAYS)
  const to = lastCell > waitTo ? lastCell : waitTo

  useEffect(() => {
    Promise.all([fetchClients(), fetchEmployees()]).then(([c, e]) => {
      setClients(c.data)
      setEmployees(e.data)
    })
  }, [])

  useEffect(() => { fetchShoots(from, to).then(({ data }) => setShoots(data)) }, [from, to])

  // Линия «сейчас» двигается раз в минуту.
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 60000); return () => clearInterval(t) }, [])

  const flash = useCallback((text, extra = {}) => {
    setMsg({ text, ...extra })
    setTimeout(() => setMsg(m => (m && m.text === text ? null : m)), extra.undo ? 7000 : 4000)
  }, [])

  const apply = useCallback(async (id, patch) => {
    let prev = null
    setShoots(ss => ss.map(s => {
      if (s.id !== id) return s
      prev = s
      return { ...s, ...patch }
    }))
    const { error } = await patchShoot(id, patch)
    if (error) {
      setShoots(ss => ss.map(s => (s.id === id && prev ? prev : s)))
      flash(error.message, { bad: true })
    }
  }, [flash])

  function pickDay(iso, shootId = null) {
    const d = parseYmd(iso)
    setSelected(iso)
    setYear(d.getFullYear())
    setMonth(d.getMonth())
    setSelId(shootId)
    setParams(iso === todayIso ? {} : { date: iso }, { replace: true })
  }

  function shiftMonth(delta) {
    const d = new Date(year, month + delta, 1)
    setYear(d.getFullYear())
    setMonth(d.getMonth())
  }

  /* ── Производные ── */

  const monthShoots = shoots.filter(s => {
    const d = parseYmd(s.shoot_date)
    return d.getFullYear() === year && d.getMonth() === month
  })
  const dayShoots = shoots.filter(s => s.shoot_date === selected).sort(byTime)
  const current = dayShoots.find(s => s.id === selId) || dayShoots[0] || null

  const waiting = shoots
    .filter(s => s.status === 'planned' && s.shoot_date >= todayIso && s.shoot_date <= waitTo)
    .sort((a, b) => a.shoot_date.localeCompare(b.shoot_date) || byTime(a, b))

  const operators = employees.filter(e => e.role === 'operator')
  const smms = employees.filter(e => e.role === 'smm')
  const team = [...operators, ...smms]
  const opName = id => employees.find(e => e.id === id)?.name || ''

  const freeWeekdays = cells.filter(c =>
    c.inMonth && c.dow < 5 && c.iso >= todayIso &&
    !shoots.some(s => s.shoot_date === c.iso && s.status !== 'cancelled'),
  ).length

  /* ── Действия ── */

  async function add() {
    if (!draft.client_id) return
    const { data, error } = await createShoot({
      client_id: draft.client_id,
      shoot_date: selected,
      time_start: draft.time_start || null,
      location: draft.location || null,
      status: 'planned',
    })
    if (error) { flash(error.message, { bad: true }); return }
    setShoots(ss => [...ss, data])
    setSelId(data.id)
    setDraft({ client_id: '', time_start: '', location: '' })
  }

  async function remove(id) {
    const snapshot = shoots
    setShoots(ss => ss.filter(s => s.id !== id))
    setSelId(null)
    const { error } = await deleteShoot(id)
    if (error) { setShoots(snapshot); flash(error.message, { bad: true }) }
  }

  // Все ожидающие разом. Отмена возвращает «План» тем же списком.
  async function confirmAll() {
    const ids = waiting.map(s => s.id)
    if (!ids.length) return
    const before = shoots
    setShoots(ss => ss.map(s => (ids.includes(s.id) ? { ...s, status: 'confirmed' } : s)))
    const { error } = await patchShoots(ids, { status: 'confirmed' })
    if (error) { setShoots(before); flash(error.message, { bad: true }); return }
    flash(`Подтверждено ${ids.length} ${plural(ids.length, 'съёмка', 'съёмки', 'съёмок')}`, {
      undo: async () => {
        setMsg(null)
        setShoots(ss => ss.map(s => (ids.includes(s.id) ? { ...s, status: 'planned' } : s)))
        const r = await patchShoots(ids, { status: 'planned' })
        if (r.error) { setShoots(ss => ss.map(s => (ids.includes(s.id) ? { ...s, status: 'confirmed' } : s))); flash(r.error.message, { bad: true }) }
      },
    })
  }

  async function move(shoot, patch) {
    await apply(shoot.id, patch)
    if (patch.shoot_date && patch.shoot_date !== selected) pickDay(patch.shoot_date, shoot.id)
  }

  const sel = parseYmd(selected)
  const isToday = selected === todayIso
  const isCurrentMonth = year === sel.getFullYear() && month === sel.getMonth()

  /* ── Таймлайн ── */

  // Дорожка у каждого, кто бывает на съёмках: операторы и SMM. Съёмка
  // стоит у того, кто снимает, и у SMM проекта — оба в это время заняты.
  // Постоянной строки «Без оператора» нет (решение владельца). Но съёмка,
  // которая не попала ни к кому (никто не выбран или выбран не оператор и не
  // SMM), не должна пропадать: для неё строка «Никто не назначен», только в
  // те дни, когда такие съёмки есть.
  const lanes = [
    ...team.map(p => ({
      key: p.id, name: p.name, ini: p.name.slice(0, 1).toUpperCase(), role: p.role === 'smm' ? 'SMM' : 'оператор',
      items: dayShoots.filter(s => s.operator_id === p.id || s.smm_id === p.id),
    })),
  ]
  const placed = new Set(lanes.flatMap(l => l.items.map(s => s.id)))
  const unplaced = dayShoots.filter(s => !placed.has(s.id))
  const busyLanes = lanes.filter(l => l.items.length).length
  if (unplaced.length) lanes.push({ key: 'none', name: 'Никто не назначен', ini: '?', alert: true, items: unplaced })

  const n = nowAstana()
  const nowH = n.getHours() + n.getMinutes() / 60
  const { H_FROM, H_SPAN } = dayHours(dayShoots)
  const nowFrac = (nowH - H_FROM) / H_SPAN
  const showNow = isToday && nowFrac >= 0 && nowFrac <= 1

  return (
    <div style={{ height: '100%', display: 'flex', minHeight: 0 }}>

      <main style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '26px 28px 32px', display: 'flex', flexDirection: 'column', gap: 18 }}>

        {/* Шапка */}
        <div style={{ flex: 'none', display: 'flex', alignItems: 'flex-end', gap: 20, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <h1 style={{ margin: 0, fontFamily: ARCHIVO, fontSize: 32, fontWeight: 900, letterSpacing: '-0.02em', color: D.t1 }}>Съёмки</h1>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <NavBtn dir={-1} onClick={() => shiftMonth(-1)} label="Предыдущий месяц" />
                <span style={{ fontFamily: GROTESK, fontWeight: 700, fontSize: 15, padding: '0 8px', color: D.t2 }}>{MONTHS[month]} {year}</span>
                <NavBtn dir={1} onClick={() => shiftMonth(1)} label="Следующий месяц" />
              </div>
              {(year !== n.getFullYear() || month !== n.getMonth() || !isToday) && (
                <button
                  onClick={() => pickDay(todayIso)}
                  style={{ height: 30, padding: '0 11px', borderRadius: 8, border: 'none', background: D.limeBg, color: D.lime, fontFamily: GROTESK, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                >
                  Сегодня
                </button>
              )}
            </div>
          </div>
          <div style={{ flex: 1 }} />
          <button
            onClick={() => setExporting(true)}
            style={{ alignSelf: 'center', height: 40, padding: '0 16px', borderRadius: 12, border: 'none', background: '#141414', color: D.t1, cursor: 'pointer', fontFamily: GROTESK, fontSize: 13, fontWeight: 600 }}
          >
            Экспорт
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <Tile value={monthShoots.length} label="в месяце" />
            <Tile value={monthShoots.filter(s => s.status === 'confirmed').length} label="подтверждено" color={D.ok} />
            <Tile value={waiting.length} label="ждут подтверждения" color={D.warn} warm />
          </div>
        </div>

        {msg && (
          <div style={{
            flex: 'none', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 10,
            background: msg.bad ? D.errBg : D.okBg, color: msg.bad ? D.err : D.ok, fontFamily: GROTESK, fontSize: 13,
          }}>
            <span style={{ flex: 1 }}>{msg.text}</span>
            {msg.undo && (
              <button onClick={msg.undo} style={{ border: 'none', background: 'none', color: D.lime, fontFamily: GROTESK, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                Вернуть
              </button>
            )}
          </div>
        )}

        {/* Таймлайн дня */}
        <section style={{ flex: 'none', background: '#101010', border: `1px solid ${D.b5}`, borderRadius: 18, overflowX: 'auto', overflowY: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', minWidth: 780, borderBottom: `1px solid ${D.b4}` }}>
            <NavBtn dir={-1} onClick={() => pickDay(addDays(selected, -1))} label="Предыдущий день" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontFamily: ARCHIVO, fontSize: 19, fontWeight: 800, color: D.t1 }}>
                  {DOW_FULL[sel.getDay()]}, {sel.getDate()} {MONTHS_GEN[sel.getMonth()]}
                </span>
                {isToday && (
                  <span style={{ fontFamily: GROTESK, fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', padding: '3px 7px', borderRadius: 5, background: D.lime, color: D.onLime }}>
                    сегодня
                  </span>
                )}
              </div>
              <span style={{ fontFamily: GROTESK, fontSize: 12.5, color: D.quiet }}>
                {dayShoots.length
                  ? `${dayShoots.length} ${plural(dayShoots.length, 'съёмка', 'съёмки', 'съёмок')} · заняты ${busyLanes} из ${team.length} ${plural(team.length, 'сотрудника', 'сотрудников', 'сотрудников')}`
                  : 'съёмок нет'}
              </span>
            </div>
            <NavBtn dir={1} onClick={() => pickDay(addDays(selected, 1))} label="Следующий день" />
            <div style={{ flex: 1 }} />
            <div style={{ display: 'flex', gap: 10, fontFamily: GROTESK, fontSize: 11.5, color: D.mut2, flex: 'none' }}>
              {Object.entries(SHOOT_STATUS).map(([k, s]) => (
                <span key={k} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 3, background: s.color }} />{s.label}
                </span>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: `${LANE_W}px 1fr`, padding: '0 20px', height: 30, alignItems: 'end', minWidth: 780 }}>
            <span />
            <div style={{ display: 'flex' }}>
              {Array.from({ length: H_SPAN }, (_, i) => (
                <span key={i} style={{ flex: 1, fontFamily: GROTESK, fontSize: 10.5, fontWeight: 500, color: D.quiet2, paddingBottom: 6, ...NUM }}>
                  {String(H_FROM + i).padStart(2, '0')}:00
                </span>
              ))}
            </div>
          </div>

          <div style={{ position: 'relative', padding: '0 20px 14px', minWidth: 780 }}>
            {lanes.map(lane => (
              <div key={lane.key} style={{ display: 'grid', gridTemplateColumns: `${LANE_W}px 1fr`, height: 56, borderTop: `1px solid ${D.b4}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <div style={{
                    width: 28, height: 28, borderRadius: 8, background: D.active, flex: 'none',
                    display: 'grid', placeItems: 'center', fontFamily: GROTESK, fontSize: 11, fontWeight: 800,
                    color: lane.alert ? D.alert : lane.items.length ? D.lime : D.mut,
                  }}>
                    {lane.ini}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25, minWidth: 0 }}>
                    <span style={{
                      fontFamily: GROTESK, fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                      color: lane.alert ? D.alert : lane.items.length ? D.t1 : D.mut,
                    }}>
                      {lane.name}
                    </span>
                    <span style={{ fontFamily: GROTESK, fontSize: 11, color: D.quiet2 }}>
                      {[lane.role, lane.items.length ? `${lane.items.length} ${plural(lane.items.length, 'съёмка', 'съёмки', 'съёмок')}` : 'нет съёмок'].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                </div>
                <div style={{
                  position: 'relative',
                  backgroundImage: `linear-gradient(to right, ${D.b4} 1px, transparent 1px)`,
                  backgroundSize: `calc(100% / ${H_SPAN}) 100%`,
                }}>
                  {lane.items.map(s => (
                    <Block key={s.id} hFrom={H_FROM} hSpan={H_SPAN} shoot={s} selected={current?.id === s.id} onPick={() => setSelId(s.id)} />
                  ))}
                </div>
              </div>
            ))}

            {showNow && (
              <div style={{
                position: 'absolute', top: 0, bottom: 14, width: 2, background: D.lime, pointerEvents: 'none',
                left: `calc(${20 + LANE_W}px + (100% - ${40 + LANE_W}px) * ${nowFrac})`,
                boxShadow: `0 0 12px ${D.lime}`,
              }}>
                <span style={{
                  position: 'absolute', top: -24, left: -22, padding: '3px 6px', borderRadius: 5,
                  background: D.lime, color: D.onLime, fontFamily: GROTESK, fontSize: 10, fontWeight: 700, ...NUM,
                }}>
                  {String(n.getHours()).padStart(2, '0')}:{String(n.getMinutes()).padStart(2, '0')}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Месяц */}
        <section style={{ flex: 'none', background: '#101010', border: `1px solid ${D.b5}`, borderRadius: 18, padding: '16px 20px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <span style={LABEL}>Месяц · нажмите на день</span>
            <span style={{ fontFamily: GROTESK, fontSize: 12, color: D.quiet2 }}>свободные будни: {freeWeekdays}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', gap: 6 }}>
            {DOW.map((w, i) => (
              <span key={w} style={{ ...LABEL, fontSize: 10, letterSpacing: '0.1em', color: i >= 5 ? D.weekend : D.quiet2, padding: '0 4px 4px' }}>{w}</span>
            ))}
            {cells.map(c => (
              <DayCell
                key={c.iso}
                cell={c}
                selected={isCurrentMonth && c.iso === selected}
                isToday={c.iso === todayIso}
                past={c.iso < todayIso}
                shoots={shoots.filter(s => s.shoot_date === c.iso).sort(byTime)}
                onPick={() => pickDay(c.iso)}
              />
            ))}
          </div>
        </section>
      </main>

      {/* Правая панель */}
      <aside style={{ width: 380, flex: 'none', borderLeft: `1px solid ${D.b4}`, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ flex: 1, overflow: 'auto', padding: '22px 20px', display: 'flex', flexDirection: 'column', gap: 22 }}>
          {current ? (
            <ShootPanel
              key={current.id}
              shoot={current}
              operators={operators}
              smms={smms}
              onPatch={patch => apply(current.id, patch)}
              onMove={patch => move(current, patch)}
              onDelete={() => remove(current.id)}
            />
          ) : (
            <div style={{
              flex: 'none', borderRadius: 18, border: `1px dashed ${D.b6}`, padding: '28px 18px', textAlign: 'center',
              fontFamily: GROTESK, fontSize: 13, color: D.quiet, lineHeight: 1.5,
            }}>
              {dm(selected)} съёмок нет.<br />Добавьте внизу.
            </div>
          )}

          {dayShoots.length > 1 && (
            <div style={{ flex: 'none', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {dayShoots.map(s => (
                <button
                  key={s.id}
                  onClick={() => setSelId(s.id)}
                  style={{
                    height: 28, padding: '0 10px', borderRadius: 999, cursor: 'pointer',
                    border: `1px solid ${current?.id === s.id ? D.lime : D.b6}`,
                    background: current?.id === s.id ? D.limeBg : 'transparent',
                    color: current?.id === s.id ? D.lime : D.t4, fontFamily: GROTESK, fontSize: 12, fontWeight: 600,
                  }}
                >
                  {hm(s.time_start) || '—'} {s.client?.name || ''}
                </button>
              ))}
            </div>
          )}

          {/* Ждут подтверждения */}
          <div style={{ flex: 'none', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 10 }}>
              <span style={LABEL}>Ждут подтверждения · {waiting.length}</span>
              {waiting.length > 0 && (
                <button onClick={confirmAll} style={{ border: 'none', background: 'none', color: D.lime, fontFamily: GROTESK, fontSize: 12, fontWeight: 700, cursor: 'pointer', padding: 0 }}>
                  Подтвердить все
                </button>
              )}
            </div>
            {waiting.length === 0 && (
              <div style={{ fontFamily: GROTESK, fontSize: 12.5, color: D.quiet, padding: '6px 0' }}>Все съёмки подтверждены.</div>
            )}
            {waiting.slice(0, 30).map(w => {
              const d = parseYmd(w.shoot_date)
              const wd = w.shoot_date === todayIso ? 'сег' : w.shoot_date === addDays(todayIso, 1) ? 'зав' : DOW_SHORT[d.getDay()]
              return (
                <div key={w.id} style={{ display: 'grid', gridTemplateColumns: '52px 1fr auto', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: `1px solid ${D.b4}` }}>
                  <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                    <span style={{ fontFamily: GROTESK, fontSize: 10, fontWeight: 600, textTransform: 'uppercase', color: w.shoot_date === todayIso ? D.lime : D.quiet }}>{wd}</span>
                    <span style={{ fontFamily: ARCHIVO, fontWeight: 800, fontSize: 13, color: D.t2, ...NUM }}>{dm(w.shoot_date)}</span>
                  </div>
                  <button
                    onClick={() => pickDay(w.shoot_date, w.id)}
                    style={{ border: 'none', background: 'none', textAlign: 'left', padding: 0, cursor: 'pointer', minWidth: 0, display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}
                  >
                    <span style={{ fontFamily: GROTESK, fontSize: 13, fontWeight: 700, color: D.t2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.client?.name || 'Без клиента'}</span>
                    <span style={{ fontFamily: GROTESK, fontSize: 11.5, color: D.quiet }}>
                      {[hm(w.time_start) || 'без времени', opName(w.operator_id || w.smm_id) || 'никто не назначен'].join(' · ')}
                    </span>
                  </button>
                  <ConfirmBtn onClick={() => apply(w.id, { status: 'confirmed' })} />
                </div>
              )
            })}
            {waiting.length > 30 && (
              <div style={{ fontFamily: GROTESK, fontSize: 12, color: D.quiet, paddingTop: 8 }}>и ещё {waiting.length - 30}</div>
            )}
          </div>
        </div>

        {/* Новая съёмка */}
        <div style={{ flex: 'none', borderTop: `1px solid ${D.b4}`, padding: '14px 20px 18px', display: 'flex', flexDirection: 'column', gap: 8, background: '#0d0d0d' }}>
          <span style={LABEL}>Новая съёмка на {dm(selected)}</span>
          <select
            value={draft.client_id}
            onChange={e => setDraft({ ...draft, client_id: e.target.value })}
            style={{ ...field, width: '100%', color: draft.client_id ? D.t2 : D.quiet }}
          >
            <option value="">Клиент</option>
            {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div style={{ display: 'grid', gridTemplateColumns: '96px 1fr auto', gap: 8 }}>
            <input type="time" value={draft.time_start} onChange={e => setDraft({ ...draft, time_start: e.target.value })} style={{ ...field, colorScheme: 'dark' }} />
            <input value={draft.location} onChange={e => setDraft({ ...draft, location: e.target.value })} placeholder="Локация" style={field} />
            <LimeButton onClick={add} disabled={!draft.client_id} height={40} style={{ padding: '0 14px', opacity: draft.client_id ? 1 : 0.5 }}>
              + Добавить
            </LimeButton>
          </div>
        </div>
      </aside>

      {exporting && (
        <ShootsExport selected={selected} year={year} month={month} employees={employees} onClose={() => setExporting(false)} />
      )}
    </div>
  )
}

/* ─────────────────────────────── Части ─────────────────────────────── */

const field = {
  height: 40, borderRadius: 10, border: `1px solid ${D.b6}`, outline: 'none', padding: '0 12px',
  background: '#151515', color: D.t2, fontFamily: GROTESK, fontSize: 13.5, minWidth: 0,
}

function NavBtn({ dir, onClick, label }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      style={{
        width: 30, height: 30, borderRadius: 8, border: 'none', background: D.ctrl2, color: D.t4, cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
      }}
    >
      <span style={{ display: 'inline-flex', transform: `rotate(${dir < 0 ? 90 : -90}deg)` }}><Icon name="chevron" size={13} /></span>
    </button>
  )
}

function Tile({ value, label, color = D.t1, warm = false }) {
  return (
    <div style={{
      padding: '10px 16px', borderRadius: 12, minWidth: warm ? 130 : 110,
      background: warm ? '#17150c' : '#111', border: `1px solid ${warm ? '#3a3414' : D.b6}`,
    }}>
      <div style={{ fontFamily: ARCHIVO, fontSize: 24, fontWeight: 900, lineHeight: 1, color, ...NUM }}>{value}</div>
      <div style={{ fontFamily: GROTESK, fontSize: 11.5, color: warm ? '#a89c5c' : D.quiet, marginTop: 4 }}>{label}</div>
    </div>
  )
}

// Съёмка на таймлайне. Без времени начала стоит в начале шкалы с подписью.
function Block({ shoot, hFrom: H_FROM, hSpan: H_SPAN, selected, onPick }) {
  const [h, setH] = useState(false)
  const s = st(shoot.status)
  const start = toH(shoot.time_start)
  const end = toH(shoot.time_end)
  const a = Math.min(Math.max(start ?? H_FROM, H_FROM), H_FROM + H_SPAN - 0.5)
  const b = Math.min(Math.max(end && start !== null && end > start ? end : a + 1, a + 0.5), H_FROM + H_SPAN)
  const cancelled = shoot.status === 'cancelled'
  const range = start === null ? 'без времени' : `${hm(shoot.time_start)}–${end && end > start ? hm(shoot.time_end) : String(Math.floor(start + 1)).padStart(2, '0') + ':' + String(shoot.time_start).slice(3, 5)}`

  return (
    <button
      onClick={onPick}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      title={`${shoot.client?.name || ''} · ${range}${shoot.location ? ' · ' + shoot.location : ''}`}
      style={{
        position: 'absolute', top: 6, bottom: 6,
        left: `${((a - H_FROM) / H_SPAN) * 100}%`, width: `calc(${((b - a) / H_SPAN) * 100}% - 3px)`,
        border: 'none', borderLeft: `3px solid ${s.color}`, borderRadius: 9, background: s.bg,
        color: D.t1, padding: '6px 10px', textAlign: 'left', cursor: 'pointer', overflow: 'hidden',
        display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2, minWidth: 0,
        boxShadow: selected ? `0 0 0 2px ${D.lime}` : 'none',
        transform: h ? 'translateY(-1px)' : 'none', transition: 'transform 150ms ease, box-shadow 150ms ease',
      }}
    >
      <span style={{
        fontFamily: GROTESK, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        textDecoration: cancelled ? 'line-through' : 'none', opacity: cancelled ? 0.6 : 1,
      }}>
        {shoot.client?.name || 'Без клиента'}
      </span>
      <span style={{ fontFamily: GROTESK, fontSize: 10.5, fontWeight: 500, color: D.mut2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...NUM }}>
        {range}
      </span>
    </button>
  )
}

function DayCell({ cell, selected, isToday, past, shoots, onPick }) {
  const [h, setH] = useState(false)
  const weekend = cell.dow >= 5
  const op = !cell.inMonth ? 0.4 : past && !isToday ? 0.65 : 1
  return (
    <button
      onClick={onPick}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        border: `1px solid ${selected ? D.lime : h ? '#3a3a3a' : D.b4}`,
        background: selected ? '#151a08' : '#0d0d0d',
        borderRadius: 12, height: 84, padding: '8px 9px', textAlign: 'left', cursor: 'pointer',
        display: 'flex', flexDirection: 'column', gap: 5, color: D.t1, opacity: op, overflow: 'hidden',
        transition: 'border-color 150ms ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 4 }}>
        <span style={{
          fontFamily: ARCHIVO, fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
          color: isToday ? D.lime : weekend ? D.weekendNum : D.t2, ...NUM,
        }}>
          {cell.date.getDate()}{isToday ? ' · сегодня' : ''}
        </span>
        {shoots.length > 0 && <span style={{ fontFamily: GROTESK, fontSize: 10, fontWeight: 600, color: D.mut2, ...NUM }}>{shoots.length}</span>}
      </div>
      {shoots.slice(0, 2).map(s => (
        <span key={s.id} style={{
          fontFamily: GROTESK, fontSize: 10.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%',
          paddingLeft: 6, borderLeft: `2px solid ${st(s.status).color}`, color: '#c8c8c2',
          textDecoration: s.status === 'cancelled' ? 'line-through' : 'none',
        }}>
          {hm(s.time_start) || '—'} {s.client?.name || ''}
        </span>
      ))}
      {shoots.length > 2 && <span style={{ fontFamily: GROTESK, fontSize: 10, color: D.quiet }}>+{shoots.length - 2} ещё</span>}
    </button>
  )
}

function ConfirmBtn({ onClick }) {
  const [h, setH] = useState(false)
  return (
    <button
      onClick={onClick}
      title="Подтвердить"
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        height: 30, padding: '0 12px', borderRadius: 8, cursor: 'pointer',
        border: `1px solid ${h ? D.lime : '#2a3a1a'}`, background: h ? D.lime : '#141c0c', color: h ? D.onLime : D.lime,
        fontFamily: GROTESK, fontSize: 12, fontWeight: 700, transition: 'background 150ms ease, color 150ms ease',
      }}
    >
      ✓
    </button>
  )
}

function Chip({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{
        height: 32, padding: '0 12px', borderRadius: 999, cursor: 'pointer',
        border: `1px solid ${active ? D.t1 : D.b6}`, background: active ? D.t1 : 'transparent',
        color: active ? D.onLime : D.t4, fontFamily: GROTESK, fontSize: 12.5, fontWeight: 600,
        transition: 'background 150ms ease, border-color 150ms ease',
      }}
    >
      {children}
    </button>
  )
}

// Карточка выбранной съёмки. «Перенести» раскрывает дату, время и локацию:
// раньше время и локация правились прямо в карточке, теперь за кнопкой.
function ShootPanel({ shoot, operators, smms, onPatch, onMove, onDelete }) {
  const [editing, setEditing] = useState(false)
  const s = st(shoot.status)
  const d = parseYmd(shoot.shoot_date)
  const sub = [
    shoot.time_start ? `${hm(shoot.time_start)}${shoot.time_end ? '–' + hm(shoot.time_end) : ''}` : 'время не указано',
    shoot.location || 'локация не указана',
  ].join(' · ')

  return (
    <div style={{ flex: 'none', borderRadius: 18, background: '#121212', border: `1px solid ${D.b6}`, overflow: 'hidden' }}>
      <div style={{ height: 4, background: s.color }} />
      <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={LABEL}>{DOW_FULL[d.getDay()]}, {dm(shoot.shoot_date)}</span>
          <span style={{ fontFamily: ARCHIVO, fontSize: 24, fontWeight: 900, letterSpacing: '-0.01em', color: D.t1 }}>{shoot.client?.name || 'Без клиента'}</span>
          <span style={{ fontFamily: GROTESK, fontSize: 13, color: D.t4 }}>{sub}</span>
        </div>

        <Group label="Статус">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
            {Object.entries(SHOOT_STATUS).map(([k, o]) => {
              const on = (shoot.status || 'planned') === k
              return (
                <button
                  key={k}
                  onClick={() => !on && onPatch({ status: k })}
                  style={{
                    height: 36, borderRadius: 10, cursor: 'pointer',
                    border: `1px solid ${on ? o.color : D.b6}`, background: on ? o.bg : 'transparent',
                    color: on ? o.color : D.mut2, fontFamily: GROTESK, fontSize: 12.5, fontWeight: 700,
                  }}
                >
                  {o.label}
                </button>
              )
            })}
          </div>
        </Group>

        {/* Снимают и операторы, и SMM: SMM в этом списке пишется в operator_id. */}
        <Group label="Снимает · оператор или SMM">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {[...operators, ...smms].map(o => <Chip key={o.id} active={shoot.operator_id === o.id} onClick={() => onPatch({ operator_id: o.id })}>{o.name}</Chip>)}
            <Chip active={!shoot.operator_id} onClick={() => onPatch({ operator_id: '' })}>Нет</Chip>
          </div>
        </Group>

        <Group label="SMM">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {smms.map(o => <Chip key={o.id} active={shoot.smm_id === o.id} onClick={() => onPatch({ smm_id: o.id })}>{o.name}</Chip>)}
            <Chip active={!shoot.smm_id} onClick={() => onPatch({ smm_id: '' })}>Нет</Chip>
          </div>
        </Group>

        {editing && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Labeled label="Дата">
              <input type="date" value={shoot.shoot_date} onChange={e => e.target.value && onMove({ shoot_date: e.target.value })} style={{ ...field, height: 36, colorScheme: 'dark', width: '100%' }} />
            </Labeled>
            <Labeled label="Локация">
              <input value={shoot.location || ''} onChange={e => onPatch({ location: e.target.value })} placeholder="Локация" style={{ ...field, height: 36, width: '100%' }} />
            </Labeled>
            <Labeled label="Начало">
              <input type="time" value={hm(shoot.time_start)} onChange={e => onPatch({ time_start: e.target.value })} style={{ ...field, height: 36, colorScheme: 'dark', width: '100%' }} />
            </Labeled>
            <Labeled label="Конец">
              <input type="time" value={hm(shoot.time_end)} onChange={e => onPatch({ time_end: e.target.value })} style={{ ...field, height: 36, colorScheme: 'dark', width: '100%' }} />
            </Labeled>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
          <button
            onClick={() => setEditing(v => !v)}
            style={{ flex: 1, height: 38, borderRadius: 10, border: 'none', background: editing ? D.limeBg : D.active, color: editing ? D.lime : D.t1, fontFamily: GROTESK, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            {editing ? 'Готово' : 'Перенести'}
          </button>
          <button
            onClick={onDelete}
            style={{ height: 38, padding: '0 14px', borderRadius: 10, border: 'none', background: D.active, color: D.err, fontFamily: GROTESK, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            Удалить
          </button>
        </div>
      </div>
    </div>
  )
}

function Group({ label, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span style={{ fontFamily: GROTESK, fontSize: 11.5, color: D.quiet }}>{label}</span>
      {children}
    </div>
  )
}

function Labeled({ label, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <span style={{ fontFamily: GROTESK, fontSize: 11, color: D.quiet }}>{label}</span>
      {children}
    </label>
  )
}
