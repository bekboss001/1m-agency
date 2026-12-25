// Настройки на телефоне: заявки, команда, бот, помощник. Только для владельца.
//
// Все операции показывают ошибку, если база их отклонила. При запрете со стороны
// RLS Supabase возвращает успех с пустым результатом, поэтому проверяем не только
// error, но и сколько строк изменилось.

import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, Plus, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { logAction } from '../lib/auditLog'
import AiSettings from './AiSettings'
import BotSettings from './BotSettings'
import HomeSheet from './HomeSheet'
import { Avatar, Note } from './Screen'
import { useToast } from './ui'
import './home.css'

const ROLE = { admin: 'Владелец', smm: 'СММ', operator: 'Оператор', client: 'Клиент', pending: 'Ожидает' }

export default function MobileSettings() {
  const navigate = useNavigate()
  const [note, flash] = useToast()
  const [tab, setTab] = useState(null) // null — ещё не выбрали: заявки, если они есть
  const [data, setData] = useState(null) // { pending, employees }
  const [failed, setFailed] = useState(false)
  // { type: 'user', user } | { type: 'person', person } | { type: 'new' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  const load = useCallback(async () => {
    const [p, e] = await Promise.all([
      supabase.from('profiles').select('*').eq('is_approved', false).order('created_at'),
      supabase.from('employees').select('*').order('role').order('name'),
    ])
    setFailed(Boolean(p.error || e.error))
    if (!p.error && !e.error) setData({ pending: p.data || [], employees: e.data || [] })
  }, [])
  useEffect(() => { load() }, [load])

  async function approve(user, role) {
    const { data: rows, error } = await supabase.from('profiles').update({ is_approved: true, role }).eq('id', user.id).select('id')
    if (error || !rows?.length) return error?.message || 'база не разрешила'

    // Сотрудника заводим только для ролей, которые появляются в съёмках и планах.
    let unlinked = false
    if (role === 'smm' || role === 'operator') {
      const { data: existing } = await supabase.from('employees').select('id').eq('email', user.email).maybeSingle()
      let empId = existing?.id
      if (!empId) {
        const { data: created } = await supabase.from('employees')
          .insert({ name: user.full_name || user.email.split('@')[0], email: user.email, role }).select('id').single()
        empId = created?.id
      }
      unlinked = !empId || Boolean((await supabase.from('profiles').update({ employee_id: empId }).eq('id', user.id)).error)
    }
    logAction(supabase, 'approved', 'user', user.email || user.id, { role })
    close()
    flash(unlinked ? 'Доступ открыт, но карточка сотрудника не создалась' : 'Доступ открыт')
    load()
    return null
  }
  async function reject(user) {
    const { data: rows, error } = await supabase.from('profiles').delete().eq('id', user.id).select('id')
    if (error || !rows?.length) return error?.message || 'база не разрешила'
    logAction(supabase, 'deleted', 'user', user.email || user.id)
    close(); flash('Заявка отклонена'); load()
    return null
  }
  async function addPerson(form) {
    const row = { name: form.name.trim(), email: form.email.trim() || null, role: form.role }
    const { data: rows, error } = await supabase.from('employees').insert(row).select('id')
    if (error || !rows?.length) return error?.message || 'база не разрешила'
    logAction(supabase, 'created', 'employee', row.name)
    close(); flash('Сотрудник добавлен'); load()
    return null
  }
  async function removePerson(person) {
    const { data: rows, error } = await supabase.from('employees').delete().eq('id', person.id).select('id')
    if (error || !rows?.length) return error?.message || 'база не разрешила'
    logAction(supabase, 'deleted', 'employee', person.name)
    close(); flash('Сотрудник удалён'); load()
    return null
  }

  const shown = tab || (data?.pending.length ? 'requests' : 'team')
  return (
    <div className="nh">
      <header className="nh-top"><div><h1>Настройки</h1></div></header>
      <div className="nh-seg nh-tabs">
        {[['requests', 'Заявки', data?.pending.length], ['team', 'Команда'], ['bot', 'Бот'], ['ai', 'ИИ']].map(([id, label, n]) => (
          <button key={id} aria-pressed={shown === id} onClick={() => setTab(id)}>{label}{n > 0 && <i>{n}</i>}</button>
        ))}
      </div>

      {failed && !data && <div className="nh-card nh-note">Не удалось загрузить настройки. <button className="nh-more" onClick={load}>Повторить</button></div>}
      {!data && !failed && <div className="nh-wait" role="status" aria-label="Загружаем"><i /></div>}

      {data && shown === 'requests' && (data.pending.length === 0
        ? <div className="nh-card nh-note">Заявок нет. Новые регистрации появятся здесь.</div>
        : (
          <section className="nh-card nh-list">
            {data.pending.map(u => (
              <button key={u.id} className="row" onClick={() => setSheet({ type: 'user', user: u })}>
                <Avatar name={u.full_name || u.email} />
                <span className="txt"><strong>{u.full_name || u.email}</strong>{u.full_name && <span>{u.email}</span>}</span>
                <span className="pill">Открыть</span>
              </button>
            ))}
          </section>
        ))}

      {data && shown === 'team' && (
        <>
          <section className="nh-card nh-list">
            {data.employees.map(p => (
              <button key={p.id} className="row" onClick={() => setSheet({ type: 'person', person: p })}>
                <Avatar name={p.name} src={p.avatar_url} />
                <span className="txt"><strong>{p.name}</strong><span>{ROLE[p.role] || p.role}</span></span>
                <ChevronRight className="go" size={18} strokeWidth={1.7} />
              </button>
            ))}
            <button className="more" onClick={() => setSheet({ type: 'new' })}><Plus size={17} strokeWidth={1.8} />Добавить сотрудника</button>
          </section>
          <button className="nh-card nh-ai" onClick={() => navigate('/sync-check')}>
            <RefreshCw size={20} strokeWidth={1.6} /><span className="txt"><strong>Сверка с Instagram</strong><span>Посты и долги по клиентам</span></span><ChevronRight size={18} strokeWidth={1.7} />
          </button>
        </>
      )}

      {shown === 'bot' && <BotSettings flash={flash} />}
      {shown === 'ai' && <AiSettings flash={flash} />}

      {sheet?.type === 'user' && <UserSheet user={sheet.user} onApprove={approve} onReject={reject} onClose={close} />}
      {sheet?.type === 'person' && <PersonSheet person={sheet.person} onOpen={() => navigate(`/profile?emp=${sheet.person.id}`)} onRemove={removePerson} onClose={close} />}
      {sheet?.type === 'new' && <NewPerson onSave={addPerson} onClose={close} />}
      <Note text={note} />
    </div>
  )
}

/* Общее для шторок: пока идёт запрос, кнопки ждут, ошибка остаётся в шторке. */
function useRun() {
  const [state, setState] = useState({ busy: false, error: null })
  const run = async fn => {
    setState({ busy: true, error: null })
    const error = await fn()
    if (error) setState({ busy: false, error })
  }
  return [state, run]
}
const Failed = ({ text }) => (text ? <p className="nh-busy" role="alert">Не получилось: {text}</p> : null)

function UserSheet({ user, onApprove, onReject, onClose }) {
  const [role, setRole] = useState('smm')
  const [sure, setSure] = useState(false)
  const [state, run] = useRun()
  return (
    <HomeSheet title={user.full_name || user.email} onClose={onClose} cross>
      {user.full_name && <p className="nh-lead">{user.email}</p>}
      <h3>Кем работает</h3>
      <div className="nh-crew">{['smm', 'operator', 'admin', 'client'].map(r => <button key={r} aria-pressed={role === r} onClick={() => setRole(r)}>{ROLE[r]}</button>)}</div>
      {role === 'admin' && <p className="nh-busy">Владелец видит всё: таргет, KPI, настройки и доступы.</p>}
      <Failed text={state.error} />
      <button className="nh-cta" disabled={state.busy} onClick={() => run(() => onApprove(user, role))}>Открыть доступ</button>
      <button className="nh-kill" disabled={state.busy} onClick={() => (sure ? run(() => onReject(user)) : setSure(true))}>{sure ? 'Точно отклонить?' : 'Отклонить заявку'}</button>
    </HomeSheet>
  )
}

function PersonSheet({ person, onOpen, onRemove, onClose }) {
  const [sure, setSure] = useState(false)
  const [state, run] = useRun()
  return (
    <HomeSheet title={person.name} onClose={onClose} cross>
      <p className="nh-lead">{[ROLE[person.role] || person.role, person.email].filter(Boolean).join(', ')}</p>
      <Failed text={state.error} />
      <button className="nh-cta" onClick={onOpen}>Открыть профиль и KPI</button>
      <button className="nh-kill" disabled={state.busy} onClick={() => (sure ? run(() => onRemove(person)) : setSure(true))}>{sure ? 'Точно удалить?' : 'Удалить сотрудника'}</button>
    </HomeSheet>
  )
}

function NewPerson({ onSave, onClose }) {
  const [form, setForm] = useState({ name: '', email: '', role: 'smm' })
  const [state, run] = useRun()
  return (
    <HomeSheet title="Новый сотрудник" onClose={onClose} cross>
      <form onSubmit={e => { e.preventDefault(); run(() => onSave(form)) }}>
        <h3>Имя</h3>
        <input className="nh-in" aria-label="Имя" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <h3>Почта, с которой человек войдёт</h3>
        <input className="nh-in" aria-label="Почта" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
        <h3>Кем работает</h3>
        <div className="nh-crew">{['smm', 'operator'].map(r => <button key={r} type="button" aria-pressed={form.role === r} onClick={() => setForm({ ...form, role: r })}>{ROLE[r]}</button>)}</div>
        <Failed text={state.error} />
        <button className="nh-cta" disabled={state.busy || !form.name.trim()}>{state.busy ? 'Сохраняем' : 'Добавить'}</button>
      </form>
    </HomeSheet>
  )
}
