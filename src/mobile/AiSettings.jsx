// Помощник в настройках владельца: сколько потрачено, лимит и недельные обзоры.

import { useState, useEffect, useCallback } from 'react'
import { RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fetchNotes, stream } from '../lib/assistant'
import { Digest, localDay } from './AssistantSheets'
import { Avatar } from './Screen'
import { dayMonth, plural } from './words'
import './assistant.css'

const KIND = { plan: 'Чтение КП', trends: 'Обзор трендов', experience: 'Опыт агентства', target: 'Разбор таргета', kpi: 'Разбор KPI' }
const money = n => '$' + (n >= 10 ? Math.round(n) : n.toFixed(2).replace('.', ','))
// Начало месяца по Казахстану: так же считает лимит база (ai_budget_ok).
const monthStart = () => { const d = new Date(Date.now() + 5 * 3600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 5 * 3600_000).toISOString() }

async function monthUsage() {
  const out = []
  // База отдаёт не больше тысячи строк за раз.
  for (let i = 0; i < 20; i++) {
    const { data, error } = await supabase.from('ai_usage').select('id, user_id, kind, cost_usd').gte('created_at', monthStart()).order('created_at').range(i * 1000, i * 1000 + 999)
    if (error) return null
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}

export default function AiSettings({ flash }) {
  const [rows, setRows] = useState(undefined)
  const [limit, setLimit] = useState(150)
  const [draft, setDraft] = useState(null)
  const [people, setPeople] = useState({})
  const [notes, setNotes] = useState([])
  const [job, setJob] = useState(null) // { kind, status }
  const [open, setOpen] = useState(null)

  const load = useCallback(async () => {
    const [u, s, p, n] = await Promise.all([
      monthUsage(), supabase.from('app_settings').select('value').eq('key', 'ai_month_limit').maybeSingle(),
      supabase.from('profiles').select('id, full_name'), fetchNotes(),
    ])
    setRows(u)
    if (Number(s.data?.value) >= 0) setLimit(Number(s.data.value))
    setPeople(Object.fromEntries((p.data || []).map(x => [x.id, x.full_name])))
    setNotes(n.data)
  }, [])
  useEffect(() => { load() }, [load])

  async function saveLimit(e) {
    e.preventDefault()
    const value = Math.round(Number(draft))
    if (!(value >= 0)) return
    const { error } = await supabase.from('app_settings').upsert({ key: 'ai_month_limit', value }, { onConflict: 'key' })
    if (error) { flash('Не сохранилось'); return }
    setLimit(value); setDraft(null); flash('Лимит сохранён')
  }
  async function refresh(kind) {
    setJob({ kind, status: 'Начинаем' })
    const { error } = await stream({ action: 'weekly', job: kind }, e => { if (e.status) setJob({ kind, status: e.status }) })
    setJob(null)
    flash(error || 'Обновлено')
    load()
  }

  if (rows === undefined) return <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /></div>
  const total = (rows || []).reduce((s, r) => s + Number(r.cost_usd || 0), 0)
  const by = {}
  for (const r of rows || []) {
    const key = r.kind === 'assistant' ? 'u:' + r.user_id : 'k:' + r.kind
    const x = by[key] ||= { key, name: r.kind === 'assistant' ? people[r.user_id] || 'Без имени' : KIND[r.kind] || 'Прежний сценарист', n: 0, sum: 0, person: r.kind === 'assistant' }
    x.n++; x.sum += Number(r.cost_usd || 0)
  }
  const list = Object.values(by).sort((a, b) => b.sum - a.sum)

  return (
    <>
      <section className="nh-card nh-day">
        <h2>Расход в этом месяце</h2>
        <div><div className="num"><span>Потрачено</span><b>{rows ? money(total) : '—'}<small>из ${limit}</small></b><i><u style={{ width: `${Math.min(1, limit ? total / limit : 1) * 100}%` }} /></i></div></div>
      </section>
      {draft === null
        ? <button className="nh-card nh-ai" onClick={() => setDraft(String(limit))}><span className="txt"><strong>Лимит на месяц</strong><span>Когда закончится, помощник остановится у всех</span></span><b>${limit}</b></button>
        : (
          <form className="nh-card nh-note" style={{ marginTop: 12 }} onSubmit={saveLimit}>
            <label>Лимит на месяц, $<input className="nh-in" style={{ marginTop: 8 }} autoFocus inputMode="numeric" aria-label="Лимит на месяц в долларах" value={draft} onChange={e => setDraft(e.target.value.replace(/\D/g, '').slice(0, 5))} /></label>
            <button className="nh-cta" disabled={!draft}>Сохранить</button>
          </form>
        )}

      <section>
        <div className="nh-head"><h2>Чему он учится</h2></div>
        <div className="nh-card nh-list">
          {[['trends', 'trend', 'Тренды недели'], ['experience', 'experience', 'Опыт агентства']].map(([k, kind, title]) => {
            const n = notes.find(x => x.kind === kind)
            const on = job?.kind === k
            return (
              <div key={k} className="row as-job">
                <button className="txt" disabled={!n} onClick={() => setOpen({ title, note: n })}><strong>{title}</strong><span>{on ? job.status : n ? `От ${dayMonth(localDay(n.created_at))}, открыть` : 'Ещё не собирали'}</span></button>
                <button className="pill" disabled={Boolean(job)} onClick={() => refresh(k)}>{on ? <RefreshCw size={15} strokeWidth={2} className="nh-spin" /> : n ? 'Обновить' : 'Собрать'}</button>
              </div>
            )
          })}
        </div>
        <p className="nh-lead" style={{ marginTop: 10 }}>На основном сайте обновляется само, раз в неделю. Правила письма и блоки сценария меняются на компьютере, в настройках.</p>
      </section>

      {list.length > 0 && (
        <section>
          <div className="nh-head"><h2>Кто пользуется</h2></div>
          <div className="nh-card nh-list">
            {list.map(x => (
              <div key={x.key} className="row">
                <Avatar name={x.name} /><span className="txt"><strong>{x.name}</strong><span>{x.n} {x.person ? plural(x.n, 'ответ', 'ответа', 'ответов') : plural(x.n, 'раз', 'раза', 'раз')}</span></span><b>{money(x.sum)}</b>
              </div>
            ))}
          </div>
        </section>
      )}
      {open && <Digest title={open.title} note={open.note} onClose={() => setOpen(null)} />}
    </>
  )
}
