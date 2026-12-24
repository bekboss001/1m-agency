// Клиент: завести нового или поправить план, долг и даты. Только для владельца.
//
// Счётчик «вышло» у клиента на сверке хранится вместе с поправкой: одного нового
// числа мало, ближайший прогон посчитал бы своё и затёр правку.

import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { logAction } from '../lib/auditLog'
import { nextAdjust, debtToCarry, carryToDebt } from '../lib/postPlan'
import { PACKAGE_KEYS, PACKAGES, DEFAULT_PACKAGE, packageLabel, postsLabel, postsOffPackage, postsRange, storiesPlan } from '../lib/packages'
import HomeSheet from './HomeSheet'

const COLORS = ['#7B9FE8', '#5BC0A5', '#F5A524', '#E8705B', '#C77BE8', '#E87BB0', '#8FB84E', '#8A8F98']
const int = v => parseInt(v, 10) || 0

const packText = key => `${postsLabel(key)} постов в месяц, ${storiesPlan(key) === null ? 'без сторис' : `${storiesPlan(key)} сторис в день`}`

export default function ClientForm({ client, employees = [], nextNumber, onSaved, onClose }) {
  const synced = Boolean(client?.instagram_account_id) && client?.carry_posts != null
  const [form, setForm] = useState(() => (client
    ? { package: client.package || DEFAULT_PACKAGE, total: client.total_posts ?? 0, done: client.published_posts ?? 0, debt: carryToDebt(client.carry_posts ?? 0), last: client.last_post_date || '', end: client.contract_end || '' }
    : { name: '', color: COLORS[(nextNumber || 0) % COLORS.length], package: DEFAULT_PACKAGE, total: postsRange(DEFAULT_PACKAGE)[0], smm_id: '', operator_id: '' }))
  const [state, setState] = useState({ busy: false, error: null })
  const set = patch => setForm(f => ({ ...f, ...patch }))

  async function submit(e) {
    e.preventDefault()
    setState({ busy: true, error: null })
    let row
    if (client) {
      const done = Math.max(0, int(form.done))
      const adjust = nextAdjust({ carry: client.carry_posts, done: client.published_posts, adjust: client.posts_adjust }, done)
      row = {
        package: form.package, total_posts: int(form.total), published_posts: done,
        ...(adjust === null ? {} : { posts_adjust: adjust }),
        // Долг сверка не пересчитывает, пока период не закрылся, пишем прямо.
        ...(client.carry_posts == null ? {} : { carry_posts: debtToCarry(int(form.debt)) }),
        last_post_date: form.last || null, contract_end: form.end || null,
      }
    } else {
      row = {
        number: nextNumber, name: form.name.trim(), color: form.color, package: form.package,
        total_posts: int(form.total), published_posts: 0, is_active: true,
        ...(form.smm_id && { smm_id: form.smm_id }), ...(form.operator_id && { operator_id: form.operator_id }),
      }
    }
    const { data, error } = client
      ? await supabase.from('clients').update(row).eq('id', client.id).select('id')
      : await supabase.from('clients').insert(row).select('id')
    if (error || !data?.length) { setState({ busy: false, error: error?.message || 'база не разрешила' }); return }
    logAction(supabase, client ? 'updated' : 'created', 'client', client?.name || row.name, client ? row : null)
    onSaved(data[0].id)
  }

  const num = (key, label) => (
    <label><span>{label}</span><input className="nh-in" type="number" inputMode="numeric" min={key === 'debt' ? undefined : 0} value={form[key]} onChange={e => set({ [key]: e.target.value })} /></label>
  )
  const people = (key, role) => (
    <div className="nh-crew">
      {employees.filter(p => p.role === role).map(p => <button key={p.id} type="button" aria-pressed={form[key] === p.id} onClick={() => set({ [key]: form[key] === p.id ? '' : p.id })}>{p.name}</button>)}
    </div>
  )
  const left = Math.max(int(form.total) - int(form.done), 0)

  return (
    <HomeSheet title={client ? client.name : 'Новый клиент'} onClose={onClose} cross>
      <form onSubmit={submit}>
        {!client && <><h3>Название</h3><input className="nh-in" aria-label="Название" value={form.name} onChange={e => set({ name: e.target.value })} /></>}

        <h3>Пакет</h3>
        <div className="nh-crew">
          {PACKAGE_KEYS.map(k => (
            // Новому клиенту пакет сразу подставляет свой план, у старого план свой.
            <button key={k} type="button" aria-pressed={form.package === k} onClick={() => set({ package: k, ...(client ? {} : { total: postsRange(k)[0] }) })}>{PACKAGES[k].label}</button>
          ))}
        </div>
        <p className="nh-lead under">{packText(form.package)}</p>

        <h3>Посты</h3>
        <div className="nh-dates nh-nums">
          {num('total', 'План')}
          {client && num('done', 'Вышло')}
          {synced && num('debt', 'Долг')}
        </div>
        {postsOffPackage(form.package, int(form.total)) && <p className="nh-busy">В пакете {packageLabel(form.package)} это {postsLabel(form.package)} постов.</p>}
        {client && !synced && <p className="nh-lead under">Останется {left}.</p>}
        {synced && <p className="nh-lead under">Вышло и долг считает сверка с Instagram. Правку она запомнит и продолжит считать от неё. Минус в долге означает аванс.</p>}
        {synced && client.period_plan != null && int(form.total) !== client.period_plan && <p className="nh-lead under">Текущий период считается по плану {client.period_plan}, новый план начнёт действовать со следующего.</p>}

        {client ? (
          <div className="nh-dates nh-nums">
            <label><span>Последний пост</span><input className="nh-in" type="date" value={form.last} onChange={e => set({ last: e.target.value })} /></label>
            <label><span>Договор до</span><input className="nh-in" type="date" value={form.end} onChange={e => set({ end: e.target.value })} /></label>
          </div>
        ) : (
          <>
            <h3>СММ</h3>{people('smm_id', 'smm')}
            <h3>Оператор</h3>{people('operator_id', 'operator')}
            <h3>Цвет в таблице на компьютере</h3>
            <div className="nh-colors">{COLORS.map(c => <button key={c} type="button" aria-label={`Цвет ${c}`} aria-pressed={form.color === c} style={{ background: c }} onClick={() => set({ color: c })} />)}</div>
          </>
        )}

        {state.error && <p className="nh-busy" role="alert">Не удалось сохранить: {state.error}</p>}
        <button className="nh-cta" disabled={state.busy || (!client && !form.name.trim())}>{state.busy ? 'Сохраняем' : client ? 'Сохранить' : 'Добавить клиента'}</button>
      </form>
    </HomeSheet>
  )
}
