// Съёмки на телефоне: неделя сверху, под ней съёмки выбранного дня.
//
// Новую съёмку ставят снизу: «+» в нижней панели или строка под списком дня.
// У съёмки в списке одна кнопка, и она зависит от положения дел: до съёмки
// «Подтвердить», после неё «Сняли». Всё остальное (изменить, удалить, вернуть
// статус) — в шторке по нажатию на строку. Внизу «Пора снимать»: клиенты без
// съёмки больше SHOOT_GAP_DAYS дней, их можно сразу поставить в расписание.
//
// Сотрудник видит съёмки своих клиентов и те, куда поставили его самого.
//
// Выбранный день живёт в адресе (?date=), чтобы возврат назад его не сбрасывал.
// ?new=1 открывает форму: так работает «+» в нижней панели.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Share, Check } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { logAction } from '../lib/auditLog'
import { canSee } from '../lib/packages'
import { fetchAvatars, knownAvatars } from '../lib/instagram'
import { shootGaps, addDaysIso, dowOf, SHOOT_LOOKBACK_DAYS } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import ShootForm from './ShootForm'
import Week, { mondayOf } from './Week'
import { useMinutes } from './homeData'
import { Avatar, RowList, Note } from './Screen'
import { useToast } from './ui'
import { MONTHS, DOW_FULL, nShoots, nDays, hm, dayOf, dayMonth, span, plural, crew } from './words'
import './home.css'

const STATUS = { planned: 'План', confirmed: 'Подтверждена', done: 'Снята' }
const NEED_SHOWN = 4
const minutesOf = t => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null)
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s))
// «28 дек»: полные названия двух месяцев на узком экране не помещаются.
const short = iso => dayMonth(iso).replace(/(\S+ \S{3}).*/, '$1')
const crewOf = s => crew(s.operator?.name, s.smm?.name)
const byTime = (a, b) => (a.time_start || '99').localeCompare(b.time_start || '99')

export default function MobileShoots() {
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

  const [week, setWeek] = useState({ from: null, rows: [], error: false })
  const [all, setAll] = useState({ clients: [], employees: [], near: [], loaded: false })
  const [logos, setLogos] = useState(knownAvatars)

  // Чужие съёмки в форме нужны только как занятое время, поэтому помечены.
  const base = useMemo(() => {
    const clients = all.clients.filter(c => canSee(c, profile))
    const ids = new Set(clients.map(c => c.id))
    const sees = s => isAdmin || ids.has(s.client_id) || (Boolean(emp) && (s.operator_id === emp || s.smm_id === emp))
    return { ...all, clients, sees, near: all.near && all.near.map(s => ({ ...s, own: sees(s) })) }
  }, [all, profile, isAdmin, emp])
  // { type: 'shoot', id } | { type: 'form', shoot?, clientId? } | { type: 'text' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  const pick = useCallback(iso => setParams(iso === todayIso() ? {} : { date: iso }, { replace: true }), [setParams])

  // Метку убираем сразу, иначе форма открывалась бы и при обновлении страницы.
  // Из карточки клиента приходит и он сам: ждём список, чтобы подставить команду.
  const wantNew = params.get('new') === '1'
  const wantFor = params.get('client')
  useEffect(() => {
    if (!wantNew) return
    if (wantFor && !base.loaded) return
    setSheet({ type: 'form', clientId: base.clients.find(c => c.id === wantFor)?.id })
    setParams(p => { p.delete('new'); p.delete('client'); return p }, { replace: true })
  }, [wantNew, wantFor, base, setParams])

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
    const until = addDaysIso(now, 30)
    const [c, e, s, b] = await Promise.all([
      supabase.from('clients').select('id, name, package, smm_id, operator_id, instagram_account_id').eq('is_active', true).order('number'),
      supabase.from('employees').select('id, name, role').order('name'),
      supabase.from('shoots').select('id, client_id, shoot_date, time_start, location, operator_id, smm_id, status')
        .gte('shoot_date', addDaysIso(now, -SHOOT_LOOKBACK_DAYS)).lte('shoot_date', until).neq('status', 'cancelled'),
      // Чужие съёмки база не отдаёт, только занятое ими время (db/staff_own_clients.sql).
      isAdmin ? { data: [] } : supabase.rpc('busy_shoots', { p_from: now, p_to: until }),
    ])
    const seen = new Set((s.data || []).map(x => x.id))
    const busy = (b.data || []).filter(x => !seen.has(x.id))
    // Без съёмок «пора снимать» показало бы всех подряд: лучше промолчать.
    setAll({ clients: c.data || [], employees: e.data || [], near: s.error ? null : [...(s.data || []), ...busy], loaded: true })
  }, [canEdit, isAdmin])

  useEffect(() => { loadWeek() }, [loadWeek])
  useEffect(() => { loadBase() }, [loadBase])
  const reload = () => { loadWeek(); loadBase() }

  // Приложение живёт в фоне днями: вернулись — освежаем.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') loadWeek() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [loadWeek])

  // Пока не известно, кто чей, сотруднику не показываем ничего.
  const ready = week.from === from && Boolean(profile) && (isAdmin || !canEdit || base.loaded)
  const rows = ready ? week.rows.filter(s => !canEdit || base.sees(s)) : []
  const list = rows.filter(s => s.shoot_date === picked).sort(byTime)
  const waiting = rows.filter(s => s.status === 'planned' && s.shoot_date >= today).length

  const need = useMemo(() => {
    if (!base.near) return []
    return shootGaps({ clients: base.clients, shoots: base.near, today }).filter(g => g.needs)
  }, [base, today])

  // Логотипы: чаще всего уже пришли с главной, недостающие догружаем. Все сразу
  // нужны только форме, где выбирают клиента.
  const faces = canEdit ? (sheet?.type === 'form' ? base.clients : need.map(g => g.client)).filter(c => c.instagram_account_id).map(c => c.id).sort().join() : ''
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
    : from.slice(5, 7) === days[6].slice(5, 7) ? `${dayOf(from)}–${dayMonth(days[6])}` : `${short(from)} – ${short(days[6])}`
  const dayName = picked === today ? 'Сегодня' : picked === addDaysIso(today, 1) ? 'Завтра' : DOW_FULL[dowOf(picked)]
  // Ближайшая из сегодняшних: у неё обратный отсчёт.
  const soon = picked === today ? list.find(s => s.status !== 'done' && minutesOf(s.time_start) > minutes) : null
  const open = sheet?.type === 'shoot' ? rows.find(s => s.id === sheet.id) : null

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
      </header>
      <InstallHint />

      <section className="nh-card nh-cal" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <Week picked={picked} today={today} onPick={pick} countOf={iso => rows.filter(s => s.shoot_date === iso).length}
          title={<>{weekName}{!thisWeek && <small>к сегодня</small>}</>} onTitle={() => pick(today)} />
      </section>

      <section>
        <div className="nh-head"><h2>{dayName}, {dayMonth(picked)}</h2><span>{soon ? `Через ${span(minutesOf(soon.time_start) - minutes)}` : list.length > 0 && nShoots(list.length)}</span></div>
        {week.error && <div className="nh-card nh-note">Не удалось загрузить съёмки. <button className="nh-more" onClick={reload}>Повторить</button></div>}
        {!ready && <div className="nh-wait" style={{ marginTop: 0 }} role="status" aria-label="Загружаем"><i /></div>}
        {ready && !week.error && (
          <div className="nh-card nh-plan">
            {list.map(s => (
              <Shoot key={s.id} s={s} canEdit={canEdit}
                // Час на саму съёмку: раньше спрашивать «сняли?» рано.
                over={s.shoot_date < today || (s.shoot_date === today && s.time_start && minutesOf(s.time_start) + 60 <= minutes)}
                onOpen={() => setSheet({ type: 'shoot', id: s.id })} onStatus={v => setStatus(s, v)} />
            ))}
            {list.length === 0 && <p>{picked < today ? 'В этот день ничего не снимали' : 'Съёмок нет, день свободен'}</p>}
            {canEdit && picked >= today && <button className="new" onClick={() => setSheet({ type: 'form' })}><Plus size={19} strokeWidth={1.8} />Поставить съёмку</button>}
          </div>
        )}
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
      {sheet?.type === 'form' && canEdit && <ShootForm shoot={sheet.shoot} clientId={sheet.clientId} day={picked < today ? today : picked} base={base} staff={!isAdmin} logos={logos} onClose={close} onSave={save} />}
      {sheet?.type === 'text' && <Schedule day={picked} days={days} rows={rows} onClose={close} flash={flash} />}
      <Note text={note} />
    </div>
  )
}

/* ─────────────────────────────── Строка дня ─────────────────────────── */

function Shoot({ s, canEdit, over, onOpen, onStatus }) {
  const done = s.status === 'done'
  const next = !canEdit || done ? null : over ? ['done', 'Сняли'] : s.status === 'planned' ? ['confirmed', 'Подтвердить'] : null
  const who = crewOf(s).join(', ')
  return (
    <div className={`one${done ? ' past' : ''}`}>
      <button className="open" onClick={onOpen}>
        <b>{hm(s.time_start) || '—'}</b>
        <span className="txt">
          <strong>{s.client?.name || 'Без клиента'}</strong>
          <span className={who ? '' : 'miss'}>{who || 'Никто не назначен'}</span>
          {s.location && <span>{s.location}</span>}
        </span>
      </button>
      {next ? <button className="do" onClick={() => onStatus(next[0])}>{next[1]}</button>
        : <span className="st">{s.status !== 'planned' && <Check size={15} strokeWidth={2} />}{STATUS[s.status] || STATUS.planned}</span>}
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
      {line(crewOf(s).length > 1 ? 'Снимают' : 'Снимает', crewOf(s).join(', ') || 'Никто не назначен')}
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

// Расписание для чата, обычным текстом: те же съёмки, что на экране.
function scheduleText(isoList, rows) {
  const blocks = isoList.map(iso => {
    const list = rows.filter(s => s.shoot_date === iso).sort(byTime)
    if (!list.length) return null
    return [`${dayMonth(iso)}, ${DOW_FULL[dowOf(iso)].toLowerCase()}`, ...list.map(s => [
      `${hm(s.time_start) || 'Без времени'} ${s.client?.name || 'Без клиента'}`,
      `${crewOf(s).length > 1 ? 'Снимают' : 'Снимает'}: ${crewOf(s).join(', ') || 'никто не назначен'}`,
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
