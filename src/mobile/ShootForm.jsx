// Поставить или изменить съёмку на телефоне, в два шага: клиент, потом детали.
//
// Системных списков здесь нет: день, время и люди видны сразу и выбираются
// одним нажатием. Клиенты идут от тех, кого давно не снимали. Люди и время
// подсвечивают занятость, но не запрещают: две съёмки подряд бывают.

import { useMemo, useState } from 'react'
import { Camera, ChevronDown, Search } from 'lucide-react'
import { duties } from '../lib/packages'
import { shootGaps, dowOf } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import HomeSheet from './HomeSheet'
import { Avatar } from './Screen'
import Week from './Week'
import { DOW_FULL, nDays, hm, dayMonth } from './words'

const HOURS = Array.from({ length: 11 }, (_, i) => `${10 + i}:00`)
const SHOWN = 5
const lower = s => (s || '').toLowerCase().replace(/ё/g, 'е')

export default function ShootForm({ shoot, clientId, day, base, emp, logos, onClose, onSave }) {
  const today = todayIso()
  const team = id => { const c = base.clients.find(x => x.id === id); return { operator_id: c?.operator_id || '', smm_id: c?.smm_id || '' } }
  const [form, setForm] = useState(() => (shoot
    ? { client_id: shoot.client_id || '', shoot_date: shoot.shoot_date, time_start: hm(shoot.time_start), operator_id: shoot.operator_id || '', smm_id: shoot.smm_id || '', location: shoot.location || '' }
    : { client_id: clientId || '', shoot_date: day, time_start: '', location: '', ...team(clientId) }))
  const [choosing, setChoosing] = useState(!shoot && !clientId)
  const [touched, setTouched] = useState(Boolean(shoot))
  const [state, setState] = useState({ busy: false, error: null })
  const set = patch => setForm(f => ({ ...f, ...patch }))

  const gaps = useMemo(() => shootGaps({ clients: base.clients, shoots: (base.near || []).filter(s => s.id !== shoot?.id), today }), [base, shoot, today])
  const hint = g => {
    if (!g || !base.near) return null
    if (g.next) return `Съёмка ${dayMonth(g.next)}`
    if (g.gap === 0) return 'Съёмка сегодня'
    return g.gap === null ? 'Давно не снимали' : `${nDays(g.gap)} без съёмки`
  }

  if (choosing) {
    return (
      <Clients gaps={gaps} base={base} emp={emp} logos={logos} hint={hint} onClose={onClose}
        // Подставляем людей клиента, пока их не меняли руками.
        onPick={id => { set({ client_id: id, ...(touched ? {} : team(id)) }); setChoosing(false) }} />
    )
  }

  const client = base.clients.find(c => c.id === form.client_id)
  const name = client?.name || shoot?.client?.name
  const chosen = [form.operator_id, form.smm_id].filter(Boolean)
  // Сменил роль или уволен, но на съёмке стоит: показываем, чтобы можно было снять.
  const crewList = base.employees.filter(p => p.role === 'smm' || p.role === 'operator' || chosen.includes(p.id))
    .sort((a, b) => (a.role === 'operator') - (b.role === 'operator'))

  // Двое на съёмке — это поля operator_id и smm_id. Один СММ всегда в smm_id.
  const toggle = p => {
    setTouched(true)
    setForm(f => {
      let { operator_id: o, smm_id: s } = f
      if (o === p.id) o = ''
      else if (s === p.id) { s = ''; if (base.employees.find(e => e.id === o)?.role === 'smm') { s = o; o = '' } }
      else if (p.role === 'operator') o = p.id
      else if (s && !o) o = p.id
      else s = p.id
      return { ...f, operator_id: o, smm_id: s }
    })
  }

  const others = (base.near || []).filter(s => s.id !== shoot?.id)
  const busy = others.filter(s => s.shoot_date === form.shoot_date && chosen.some(id => s.operator_id === id || s.smm_id === id))
    .sort((a, b) => (a.time_start || '99').localeCompare(b.time_start || '99'))
  const places = [...new Set(others.filter(s => s.client_id === form.client_id && s.location).sort((a, b) => b.shoot_date.localeCompare(a.shoot_date)).map(s => s.location))]
    .filter(x => x !== form.location).slice(0, 2)
  const own = form.time_start && !HOURS.includes(form.time_start)

  async function submit() {
    setState({ busy: true, error: null })
    const error = await onSave(shoot, form)
    if (error) setState({ busy: false, error })
  }

  return (
    <HomeSheet title={shoot ? 'Изменить съёмку' : 'Новая съёмка'} onClose={onClose} cross>
      <button className="nh-pick" onClick={() => setChoosing(true)}>
        <Avatar name={name} src={logos[form.client_id]} />
        <span className="txt"><strong>{name || 'Выберите клиента'}</strong>{hint(gaps.find(g => g.client.id === form.client_id)) && <span>{hint(gaps.find(g => g.client.id === form.client_id))}</span>}</span>
        <small>Сменить</small>
      </button>

      <div className="nh-cal">
        <Week picked={form.shoot_date} today={today} min={shoot ? undefined : today} countOf={iso => others.filter(s => s.shoot_date === iso).length}
          onPick={iso => set({ shoot_date: !shoot && iso < today ? today : iso })}
          title={`${DOW_FULL[dowOf(form.shoot_date)]}, ${dayMonth(form.shoot_date)}`} />
      </div>

      <h3>Время</h3>
      <div className="nh-hours">
        {HOURS.map(t => (
          <button key={t} aria-pressed={form.time_start === t} className={busy.some(s => hm(s.time_start).slice(0, 2) === t.slice(0, 2)) ? 'taken' : ''}
            onClick={() => set({ time_start: form.time_start === t ? '' : t })}>{t}</button>
        ))}
        <label className={own ? 'on' : ''}>{own ? form.time_start : 'Другое'}
          <input type="time" aria-label="Другое время" value={form.time_start} onChange={e => set({ time_start: e.target.value })}
            onClick={e => { try { e.currentTarget.showPicker() } catch { /* откроется само */ } }} />
        </label>
      </div>

      <h3>Кто снимает</h3>
      <div className="nh-crew">
        {crewList.map(p => (
          <button key={p.id} aria-pressed={chosen.includes(p.id)} onClick={() => toggle(p)}>
            {p.role === 'operator' && <Camera size={15} strokeWidth={1.7} aria-label="Оператор" />}{p.name}
          </button>
        ))}
      </div>
      {busy.length > 0 && <p className="nh-busy">В этот день уже есть {busy.map(s => `${hm(s.time_start) || 'без времени'} ${base.clients.find(c => c.id === s.client_id)?.name || ''}`.trim()).join(', ')}</p>}

      <h3>Место</h3>
      <input className="nh-in" aria-label="Место" value={form.location} onChange={e => set({ location: e.target.value })} placeholder="Студия или адрес" />
      {places.length > 0 && <div className="nh-crew">{places.map(x => <button key={x} onClick={() => set({ location: x })}>{x}</button>)}</div>}

      {state.error && <p className="nh-busy" role="alert">Не удалось сохранить: {state.error}</p>}
      <button className="nh-cta" disabled={state.busy || !form.client_id} onClick={submit}>{state.busy ? 'Сохраняем' : shoot ? 'Сохранить' : 'Поставить съёмку'}</button>
    </HomeSheet>
  )
}

/* Шаг первый: кого снимаем. Список короткий: сотруднику — свои клиенты,
   владельцу — кого дольше всех не снимали. Остальные по кнопке или поиском. */
function Clients({ gaps, base, emp, logos, hint, onClose, onPick }) {
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  const [finding, setFinding] = useState(false)
  const find = lower(text.trim())
  const isOwn = g => Boolean(emp) && duties(g.client, emp).any
  // У кого съёмка уже стоит, тот в конце: ставить вторую нужно редко.
  const sorted = [...gaps].sort((x, y) => isOwn(y) - isOwn(x) || Boolean(x.next) - Boolean(y.next) || (y.gap ?? 999) - (x.gap ?? 999))
  const shown = Math.min(gaps.filter(isOwn).length || SHOWN, SHOWN + 2)
  const list = find ? sorted.filter(g => lower(g.client.name).includes(find)) : all ? sorted : sorted.slice(0, shown)
  const hidden = find || all ? 0 : sorted.length - list.length
  return (
    <HomeSheet title="Кого снимаем" onClose={onClose} cross>
      {gaps.length > shown && (
        <label className="nh-find"><Search size={18} strokeWidth={1.7} /><input aria-label="Найти клиента" value={text} onFocus={() => setFinding(true)} onChange={e => setText(e.target.value)} placeholder="Найти клиента" /></label>
      )}
      <div className={`nh-who${finding ? ' finding' : ''}`}>
        {list.map(g => (
          <button key={g.client.id} onClick={() => onPick(g.client.id)}>
            <Avatar name={g.client.name} src={logos[g.client.id]} />
            <span className="txt"><strong>{g.client.name}</strong></span>
            {hint(g) && <small className={g.needs ? 'miss' : ''}>{hint(g)}</small>}
          </button>
        ))}
        {hidden > 0 && <button className="more" onClick={() => setAll(true)}>Остальные: {hidden}<ChevronDown size={16} strokeWidth={1.8} /></button>}
        {list.length === 0 && <p className="nh-lead">{base.clients.length ? 'Такого клиента нет' : 'Клиенты ещё загружаются'}</p>}
      </div>
    </HomeSheet>
  )
}
