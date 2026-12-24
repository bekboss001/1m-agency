// Съёмки на телефоне: неделя сверху, под ней съёмки выбранного дня.
//
// У карточки одна кнопка, и она зависит от положения дел: до съёмки
// «Подтвердить», после неё «Сняли». Всё остальное (изменить, удалить, вернуть
// статус) — в шторке по нажатию на карточку. Внизу «Пора снимать»: клиенты без
// съёмки больше SHOOT_GAP_DAYS дней, их можно сразу поставить в расписание.
//
// Выбранный день живёт в адресе (?date=), чтобы возврат назад его не сбрасывал.
// ?new=1 открывает форму: так сюда ведёт «+» в нижней панели.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus, Share, Check, MapPin } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { logAction } from '../lib/auditLog'
import { duties } from '../lib/packages'
import { fetchAvatars, knownAvatars } from '../lib/instagram'
import { shootGaps, addDaysIso, dowOf, SHOOT_LOOKBACK_DAYS } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import { useMinutes } from './homeData'
import { useTopColor, Avatar, RowList, Note } from './Screen'
import { useToast } from './ui'
import { MONTHS, DOW, DOW_FULL, nShoots, nDays, hm, dayOf, dayMonth, span, plural } from './words'
import './home.css'

const STATUS = { planned: 'План', confirmed: 'Подтверждена', done: 'Снята' }
const NEED_SHOWN = 4
const minutesOf = t => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null)
// Понедельник недели, в которую попадает день.
const mondayOf = iso => addDaysIso(iso, -((dowOf(iso) + 6) % 7))
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s))
const byTime = (a, b) => (a.time_start || '99').localeCompare(b.time_start || '99')

export default function MobileShoots() {
  useTopColor()
  const { profile } = useProfile()
  const [params, setParams] = useSearchParams()
  const [note, flash] = useToast()
  const minutes = useMinutes()
  const today = todayIso()
  const picked = isDay(params.get('date')) ? params.get('date') : today
  const from = mondayOf(picked)
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysIso(from, i)), [from])

  const canEdit = Boolean(profile) && profile.role !== 'client'
  const isAdmin = profile?.role === 'admin'
  const emp = profile?.employee_id || null
  const [mine, setMine] = useState(false)

  const [week, setWeek] = useState({ from: null, rows: [], error: false })
  const [base, setBase] = useState({ clients: [], employees: [], near: [] })
  const [logos, setLogos] = useState(knownAvatars)
  // { type: 'shoot', id } | { type: 'form', shoot?, clientId? } | { type: 'text' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  const pick = useCallback(iso => setParams(iso === todayIso() ? {} : { date: iso }, { replace: true }), [setParams])

  // Метку убираем сразу, иначе форма открывалась бы и при обновлении страницы.
  const wantNew = params.get('new') === '1'
  useEffect(() => {
    if (!wantNew) return
    setSheet({ type: 'form' })
    setParams(p => { p.delete('new'); return p }, { replace: true })
  }, [wantNew, setParams])

  // Недели листают быстро, ответы приходят вразнобой: нужен только последний.
  const run = useRef(0)
  const loadWeek = useCallback(async () => {
    const turn = ++run.current
    const { data, error } = await supabase.from('shoots')
      .select('id, client_id, shoot_date, time_start, location, status, operator_id, smm_id, client:client_id(name), operator:operator_id(name), smm:smm_id(name)')
      .gte('shoot_date', from).lte('shoot_date', addDaysIso(from, 6))
      .neq('status', 'cancelled').order('shoot_date').order('time_start')
    if (turn !== run.current) return
    setWeek(w => (error ? { from, rows: w.from === from ? w.rows : [], error: true } : { from, rows: data || [], error: false }))
  }, [from])

  const loadBase = useCallback(async () => {
    if (!canEdit) return
    const now = todayIso()
    const [c, e, s] = await Promise.all([
      supabase.from('clients').select('id, name, package, smm_id, operator_id, instagram_account_id').eq('is_active', true).order('number'),
      supabase.from('employees').select('id, name, role').order('name'),
      supabase.from('shoots').select('client_id, shoot_date, status')
        .gte('shoot_date', addDaysIso(now, -SHOOT_LOOKBACK_DAYS)).lte('shoot_date', addDaysIso(now, 30)).neq('status', 'cancelled'),
    ])
    // Без съёмок «пора снимать» показало бы всех подряд: лучше промолчать.
    setBase({ clients: c.data || [], employees: e.data || [], near: s.error ? null : s.data || [] })
  }, [canEdit])

  useEffect(() => { loadWeek() }, [loadWeek])
  useEffect(() => { loadBase() }, [loadBase])
  const reload = () => { loadWeek(); loadBase() }

  // Приложение живёт в фоне днями: вернулись — освежаем.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') loadWeek() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [loadWeek])

  const ready = week.from === from
  const all = ready ? week.rows : []
  const rows = mine ? all.filter(s => s.operator_id === emp || s.smm_id === emp) : all
  const list = rows.filter(s => s.shoot_date === picked).sort(byTime)
  const waiting = rows.filter(s => s.status === 'planned' && s.shoot_date >= today).length

  const need = useMemo(() => {
    if (!base.near) return []
    const clients = isAdmin ? base.clients : base.clients.filter(c => duties(c, emp).any)
    return shootGaps({ clients, shoots: base.near, today }).filter(g => g.needs)
  }, [base, isAdmin, emp, today])

  // Логотипы: чаще всего уже пришли с главной, недостающие догружаем.
  const faces = canEdit ? [...new Set([...all.map(s => s.client_id), ...need.map(g => g.client.id)])]
    .filter(id => base.clients.find(c => c.id === id)?.instagram_account_id).sort().join() : ''
  useEffect(() => {
    if (!faces) return
    let alive = true
    fetchAvatars(faces.split(',')).then(x => { if (alive) setLogos(x) })
    return () => { alive = false }
  }, [faces])

  async function setStatus(shoot, status) {
    const put = v => setWeek(w => ({ ...w, rows: w.rows.map(s => (s.id === shoot.id ? { ...s, status: v } : s)) }))
    put(status)
    const { data, error } = await supabase.from('shoots').update({ status }).eq('id', shoot.id).select('id')
    if (error || !data?.length) { put(shoot.status); flash('Не удалось сохранить'); return }
    await logAction(supabase, 'status_changed', 'shoot', shoot.client?.name || '', { status })
  }

  async function remove(shoot) {
    const { data, error } = await supabase.from('shoots').delete().eq('id', shoot.id).select('id')
    if (error || !data?.length) { flash('Не удалось удалить'); return }
    close()
    flash('Съёмка удалена')
    await logAction(supabase, 'deleted', 'shoot', shoot.client?.name || 'Съёмка')
    reload()
  }

  async function save(shoot, form) {
    const row = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null]))
    const { data, error } = shoot
      ? await supabase.from('shoots').update(row).eq('id', shoot.id).select('id')
      : await supabase.from('shoots').insert({ ...row, status: 'planned' }).select('id')
    if (error || !data?.length) return error?.message || 'База не разрешила сохранить'
    close()
    flash(shoot ? 'Изменения сохранены' : 'Съёмка поставлена')
    pick(row.shoot_date)
    reload()
    const name = base.clients.find(c => c.id === row.client_id)?.name || shoot?.client?.name || 'Съёмка'
    logAction(supabase, shoot ? 'updated' : 'created', 'shoot', name, { date: row.shoot_date })
    return null
  }

  const thisWeek = from === mondayOf(today)
  const weekName = thisWeek ? 'Эта неделя'
    : from.slice(5, 7) === days[6].slice(5, 7) ? `${dayOf(from)}–${dayMonth(days[6])}` : `${dayMonth(from)} – ${dayMonth(days[6])}`
  const dayName = picked === today ? 'Сегодня' : picked === addDaysIso(today, 1) ? 'Завтра' : DOW_FULL[dowOf(picked)]
  // Ближайшая из сегодняшних: у неё обратный отсчёт.
  const soon = picked === today ? list.find(s => s.status !== 'done' && minutesOf(s.time_start) > minutes) : null
  const open = sheet?.type === 'shoot' ? all.find(s => s.id === sheet.id) : null

  // Смахнули неделю пальцем: вбок заметно сильнее, чем вниз.
  const touch = useRef(null)
  const onTouchStart = e => { touch.current = [e.touches[0].clientX, e.touches[0].clientY] }
  const onTouchEnd = e => {
    if (!touch.current) return
    const dx = e.changedTouches[0].clientX - touch.current[0]
    const dy = e.changedTouches[0].clientY - touch.current[1]
    touch.current = null
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.8) pick(addDaysIso(picked, dx < 0 ? 7 : -7))
  }

  return (
    <div className="nh">
      <header className="nh-top">
        <div>
          <h1>Съёмки</h1>
          <p>{!ready ? 'Загружаем' : week.error ? `${MONTHS[Number(picked.slice(5, 7)) - 1]} ${picked.slice(0, 4)}`
            : `${rows.length ? `${rows.length} за неделю` : 'На неделе съёмок нет'}${waiting ? `, ${waiting} не ${plural(waiting, 'подтверждена', 'подтверждены', 'подтверждены')}` : ''}`}</p>
        </div>
        <button className="nh-look" aria-label="Отправить расписание" onClick={() => setSheet({ type: 'text' })}><Share size={19} strokeWidth={1.6} /></button>
        {canEdit && <button className="nh-add" aria-label="Новая съёмка" onClick={() => setSheet({ type: 'form' })}><Plus size={23} strokeWidth={1.9} /></button>}
      </header>
      <InstallHint />

      <section className="nh-card nh-cal" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="go">
          <button aria-label="Предыдущая неделя" onClick={() => pick(addDaysIso(picked, -7))}><ChevronLeft size={20} strokeWidth={1.8} /></button>
          <button className="mid" onClick={() => pick(today)} disabled={picked === today}>{weekName}{!thisWeek && <small>к сегодня</small>}</button>
          <button aria-label="Следующая неделя" onClick={() => pick(addDaysIso(picked, 7))}><ChevronRight size={20} strokeWidth={1.8} /></button>
        </div>
        <div className="days">
          {days.map(iso => {
            const n = rows.filter(s => s.shoot_date === iso).length
            return (
              <button key={iso} className={iso === today ? 'now' : ''} aria-pressed={iso === picked}
                aria-label={`${DOW_FULL[dowOf(iso)]}, ${dayMonth(iso)}, ${n ? nShoots(n) : 'съёмок нет'}`} onClick={() => pick(iso)}>
                {DOW[dowOf(iso)]}<b>{dayOf(iso)}</b>
                <span>{Array.from({ length: Math.min(n, 4) }, (_, i) => <i key={i} />)}</span>
              </button>
            )
          })}
        </div>
      </section>

      {canEdit && !isAdmin && emp && (
        <div className="nh-seg">
          <button aria-pressed={!mine} onClick={() => setMine(false)}>Все съёмки</button>
          <button aria-pressed={mine} onClick={() => setMine(true)}>Мои</button>
        </div>
      )}

      <section>
        <div className="nh-head"><h2>{dayName}, {dayMonth(picked)}</h2><span>{list.length > 0 && nShoots(list.length)}</span></div>
        {week.error && <div className="nh-card nh-note">Не удалось загрузить съёмки. <button className="nh-more" onClick={reload}>Повторить</button></div>}
        {!ready && <div className="nh-wait" style={{ marginTop: 0 }} role="status" aria-label="Загружаем"><i /></div>}
        {ready && !week.error && list.length === 0 && (
          <div className="nh-card nh-free">
            <strong>{mine ? 'У вас съёмок нет' : 'Съёмок нет'}</strong>
            {picked < today ? 'В этот день ничего не снимали.' : 'День свободен.'}
            {canEdit && picked >= today && <div><button onClick={() => setSheet({ type: 'form' })}>Поставить съёмку</button></div>}
          </div>
        )}
        <div className="nh-plan">
          {list.map(s => (
            <Shoot key={s.id} s={s} logo={logos[s.client_id]} canEdit={canEdit}
              left={s === soon ? minutesOf(s.time_start) - minutes : null}
              // Час на саму съёмку: раньше спрашивать «сняли?» рано.
              over={s.shoot_date < today || (s.shoot_date === today && s.time_start && minutesOf(s.time_start) + 60 <= minutes)}
              onOpen={() => setSheet({ type: 'shoot', id: s.id })} onStatus={v => setStatus(s, v)} />
          ))}
        </div>
      </section>

      {need.length > 0 && (
        <section>
          <div className="nh-head"><h2>Пора снимать</h2><span>{need.length}</span></div>
          <RowList items={need} shown={NEED_SHOWN}>
            {g => (
              <button key={g.client.id} className="row" onClick={() => setSheet({ type: 'form', clientId: g.client.id })}>
                <Avatar name={g.client.name} src={logos[g.client.id]} />
                <span className="txt"><strong>{g.client.name}</strong><span>{g.gap === null ? `Больше ${SHOOT_LOOKBACK_DAYS} дней без съёмки` : `${nDays(g.gap)} без съёмки`}</span></span>
                <span className="pill">Назначить</span>
              </button>
            )}
          </RowList>
        </section>
      )}

      {open && <ShootSheet s={open} canEdit={canEdit} onClose={close} onStatus={v => setStatus(open, v)} onEdit={() => setSheet({ type: 'form', shoot: open })} onRemove={() => remove(open)} />}
      {sheet?.type === 'form' && canEdit && <ShootForm shoot={sheet.shoot} clientId={sheet.clientId} day={picked < today ? today : picked} base={base} onClose={close} onSave={save} />}
      {sheet?.type === 'text' && <Schedule day={picked} days={days} rows={all} onClose={close} flash={flash} />}
      <Note text={note} />
    </div>
  )
}

/* ─────────────────────────────── Карточка ───────────────────────────── */

function Shoot({ s, logo, canEdit, left, over, onOpen, onStatus }) {
  const done = s.status === 'done'
  const next = !canEdit || done ? null : over ? ['done', 'Сняли'] : s.status === 'planned' ? ['confirmed', 'Подтвердить'] : null
  return (
    <div className={`nh-card${done ? ' past' : ''}`}>
      <button className="open" onClick={onOpen}>
        <span className="when">
          <b>{hm(s.time_start) || 'Без времени'}</b>
          {left !== null && <span className="soon">через {span(left)}</span>}
        </span>
        <span className="who">
          <Avatar name={s.client?.name} src={logo} />
          <span className="txt"><strong>{s.client?.name || 'Без клиента'}</strong>{s.location && <span><MapPin size={13} strokeWidth={1.6} />{s.location}</span>}</span>
        </span>
      </button>
      <div className="foot">
        <p>
          {s.operator?.name ? <span>Снимает {s.operator.name}</span> : <span className="miss">Оператор не назначен</span>}
          {s.smm?.name && <span>СММ {s.smm.name}</span>}
        </p>
        {next ? <button className="do" onClick={() => onStatus(next[0])}>{next[1]}</button>
          : <span className="st">{s.status !== 'planned' && <Check size={15} strokeWidth={2} />}{STATUS[s.status] || STATUS.planned}</span>}
      </div>
    </div>
  )
}

/* ─────────────────────────────── Шторки ─────────────────────────────── */

function ShootSheet({ s, canEdit, onClose, onStatus, onEdit, onRemove }) {
  // Удаление в два нажатия: рядом с «Изменить» легко промахнуться.
  const [sure, setSure] = useState(false)
  const line = (name, value) => value && <div className="nh-line"><span>{name}</span><b>{value}</b></div>
  return (
    <HomeSheet title={s.client?.name || 'Без клиента'} onClose={onClose}>
      {canEdit && (
        <div className="nh-seg">
          {Object.entries(STATUS).map(([key, name]) => <button key={key} aria-pressed={(s.status || 'planned') === key} onClick={() => { if (s.status !== key) onStatus(key) }}>{name}</button>)}
        </div>
      )}
      {line('Когда', `${DOW_FULL[dowOf(s.shoot_date)]}, ${dayMonth(s.shoot_date)}${s.time_start ? `, ${hm(s.time_start)}` : ''}`)}
      {line('Снимает', s.operator?.name || 'Не назначен')}
      {line('СММ', s.smm?.name)}
      {line('Место', s.location)}
      {!canEdit && line('Статус', STATUS[s.status])}
      {canEdit && (
        <>
          <button className="nh-cta" onClick={onEdit}>Изменить</button>
          <button className="nh-kill" onClick={() => (sure ? onRemove() : setSure(true))}>{sure ? 'Точно удалить съёмку?' : 'Удалить'}</button>
        </>
      )}
    </HomeSheet>
  )
}

function ShootForm({ shoot, clientId, day, base, onClose, onSave }) {
  const team = id => { const c = base.clients.find(x => x.id === id); return { operator_id: c?.operator_id || '', smm_id: c?.smm_id || '' } }
  const [form, setForm] = useState(() => (shoot
    ? { client_id: shoot.client_id || '', shoot_date: shoot.shoot_date, time_start: hm(shoot.time_start), operator_id: shoot.operator_id || '', smm_id: shoot.smm_id || '', location: shoot.location || '' }
    : { client_id: clientId || '', shoot_date: day, time_start: '', location: '', ...team(clientId) }))
  const [touched, setTouched] = useState(Boolean(shoot))
  const [state, setState] = useState({ busy: false, error: null })
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  // Выбрали клиента — подставляем его людей, пока их не меняли руками.
  const setClient = id => setForm(f => ({ ...f, client_id: id, ...(touched ? {} : team(id)) }))
  const setPerson = (k, v) => { setTouched(true); set(k, v) }

  async function submit(e) {
    e.preventDefault()
    setState({ busy: true, error: null })
    const error = await onSave(shoot, form)
    if (error) setState({ busy: false, error })
  }

  const operators = base.employees.filter(p => p.role === 'operator')
  const smms = base.employees.filter(p => p.role === 'smm')
  const options = list => list.map(p => <option key={p.id} value={p.id}>{p.name}</option>)
  // Уже назначенный человек мог сменить роль, архивный клиент не попадает в список.
  const lost = id => id && ![...operators, ...smms].some(p => p.id === id) && <option value={id}>{base.employees.find(p => p.id === id)?.name || 'Сотрудник'}</option>
  return (
    <HomeSheet title={shoot ? 'Изменить съёмку' : 'Новая съёмка'} onClose={onClose}>
      <form className="nh-form" onSubmit={submit}>
        <label>Клиент
          <select required value={form.client_id} onChange={e => setClient(e.target.value)}>
            <option value="">Выберите клиента</option>
            {shoot?.client_id && !base.clients.some(c => c.id === shoot.client_id) && <option value={shoot.client_id}>{shoot.client?.name || 'Клиент в архиве'}</option>}
            {base.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="half">День<input type="date" required value={form.shoot_date} onChange={e => set('shoot_date', e.target.value)} /></label>
        <label className="half">Время<input type="time" value={form.time_start} onChange={e => set('time_start', e.target.value)} /></label>
        {/* Снимают и операторы, и СММ, как на компьютере. */}
        <label className="half">Снимает
          <select value={form.operator_id} onChange={e => setPerson('operator_id', e.target.value)}>
            <option value="">Не назначен</option>{lost(form.operator_id)}
            <optgroup label="Операторы">{options(operators)}</optgroup><optgroup label="СММ">{options(smms)}</optgroup>
          </select>
        </label>
        <label className="half">СММ
          <select value={form.smm_id} onChange={e => setPerson('smm_id', e.target.value)}>
            <option value="">Не назначен</option>{lost(form.smm_id)}{options(smms)}
          </select>
        </label>
        <label>Место<input value={form.location} onChange={e => set('location', e.target.value)} placeholder="Студия, адрес" /></label>
        {state.error && <p className="nh-lead" style={{ gridColumn: '1 / -1', margin: 0, color: 'var(--h-bad)' }}>Не удалось сохранить: {state.error}</p>}
        <button type="submit" className="nh-cta" disabled={state.busy}>{state.busy ? 'Сохраняем' : shoot ? 'Сохранить' : 'Поставить съёмку'}</button>
      </form>
    </HomeSheet>
  )
}

// Расписание для чата, обычным текстом. Берём все съёмки, без отбора «Мои».
function scheduleText(isoList, rows) {
  const blocks = isoList.map(iso => {
    const list = rows.filter(s => s.shoot_date === iso).sort(byTime)
    if (!list.length) return null
    return [`${dayMonth(iso)}, ${DOW_FULL[dowOf(iso)].toLowerCase()}`, ...list.map(s => [
      `${hm(s.time_start) || 'Без времени'} ${s.client?.name || 'Без клиента'}`,
      `Оператор: ${s.operator?.name || 'не назначен'}`,
      s.smm?.name && `СММ: ${s.smm.name}`,
      s.location && `Место: ${s.location}`,
    ].filter(Boolean).join('\n'))].join('\n\n')
  }).filter(Boolean)
  return blocks.join('\n\n———\n\n') || (isoList.length > 1 ? 'На этой неделе съёмок нет' : `${dayMonth(isoList[0])}: съёмок нет`)
}

function Schedule({ day, days, rows, onClose, flash }) {
  const [week, setWeek] = useState(false)
  const text = scheduleText(week ? days : [day], rows)
  const copy = () => {
    if (!navigator.clipboard) { flash('Не удалось скопировать'); return }
    navigator.clipboard.writeText(text).then(() => flash('Скопировано'), () => flash('Не удалось скопировать'))
  }
  // Отмена в системном окне — не ошибка.
  const send = () => navigator.share({ text }).catch(e => { if (e.name !== 'AbortError') copy() })
  return (
    <HomeSheet title="Расписание" onClose={onClose}>
      <div className="nh-seg">
        <button aria-pressed={!week} onClick={() => setWeek(false)}>{dayMonth(day)}</button>
        <button aria-pressed={week} onClick={() => setWeek(true)}>Вся неделя</button>
      </div>
      <pre className="nh-text">{text}</pre>
      {navigator.share
        ? <><button className="nh-cta" onClick={send}>Отправить</button><button className="close" onClick={copy}>Скопировать</button></>
        : <button className="nh-cta" onClick={copy}>Скопировать</button>}
    </HomeSheet>
  )
}
