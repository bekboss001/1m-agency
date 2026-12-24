// Клиенты на телефоне: одна строка на клиента, всё остальное в его карточке.
//
// Вторая строка говорит о том, что сейчас важнее всего: истекает договор, давно
// не было постов или всё спокойно. Сотрудник видит своих, остальные рядом.

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronDown, Plus, Search, Users, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { planStateRow } from '../lib/postPlan'
import { packageLabel, duties } from '../lib/packages'
import { SYNC_EVENT, fetchAvatars, knownAvatars } from '../lib/instagram'
import { daysBetween } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import ClientForm from './ClientForm'
import ClientPicker from './ClientPicker'
import { useTopColor, Avatar, Note } from './Screen'
import { useToast } from './ui'
import { nClients, nDays, dayMonth, cap } from './words'
import './home.css'

const lower = s => (s || '').toLowerCase().replace(/ё/g, 'е')

/** Что сказать о клиенте в списке: { text, hot }. */
function news(c, today) {
  const end = c.contract_end ? daysBetween(today, c.contract_end) : null
  const idle = c.last_post_date ? daysBetween(c.last_post_date, today) : null
  if (end !== null && end < 0) return { text: 'договор истёк', hot: true }
  if (end !== null && end <= 7) return { text: end === 0 ? 'договор до сегодня' : `договор ещё ${nDays(end)}`, hot: true }
  if (idle !== null && idle > 3) return { text: `${nDays(idle)} без поста`, hot: true }
  if (end !== null) return { text: `договор до ${dayMonth(c.contract_end)}` }
  return idle === null ? null : { text: idle === 0 ? 'пост сегодня' : `пост ${nDays(idle)} назад` }
}

export default function MobileClients() {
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
  const [employees, setEmployees] = useState([])
  const [logos, setLogos] = useState(knownAvatars)
  const [text, setText] = useState('')
  const [person, setPerson] = useState(null) // чьих клиентов смотрит владелец
  const [every, setEvery] = useState(false) // сотрудник открыл всех
  const [sheet, setSheet] = useState(null) // 'new' | 'people'
  const close = useCallback(() => setSheet(null), [])

  const load = useCallback(async () => {
    const [c, e] = await Promise.all([
      supabase.from('clients').select('*').eq('is_active', true).order('number'),
      supabase.from('employees').select('id, name, role, avatar_url').order('name'),
    ])
    setFailed(Boolean(c.error))
    if (c.error) return
    setClients(c.data || [])
    setEmployees((e.data || []).filter(p => p.role === 'smm' || p.role === 'operator'))
    fetchAvatars((c.data || []).filter(x => x.instagram_account_id).map(x => x.id)).then(setLogos)
  }, [])
  useEffect(() => { load() }, [load])

  // Сверка при открытии приложения могла закончиться уже после загрузки.
  useEffect(() => {
    window.addEventListener(SYNC_EVENT, load)
    return () => window.removeEventListener(SYNC_EVENT, load)
  }, [load])

  const wantNew = params.get('new') === '1'
  useEffect(() => {
    if (!wantNew || !clients || !profile) return
    if (isAdmin) setSheet('new')
    setParams({}, { replace: true })
  }, [wantNew, clients, profile, isAdmin, setParams])

  const ready = Boolean(clients && profile)
  const whose = isAdmin ? person : every ? null : emp
  const own = useMemo(() => (clients || []).filter(c => !whose || duties(c, whose).any), [clients, whose])
  const find = lower(text.trim())
  const list = find ? (clients || []).filter(c => lower(c.name).includes(find)) : own
  const chosen = employees.find(p => p.id === person)

  return (
    <div className="nh">
      <header className="nh-top">
        <div><h1>Клиенты</h1><p>{!ready ? 'Загружаем' : nClients(own.length)}</p></div>
      </header>

      <label className="nh-card nh-find nh-search"><Search size={18} strokeWidth={1.7} />
        <input aria-label="Найти клиента" value={text} onChange={e => setText(e.target.value)} placeholder="Найти клиента" />
        {text && <button aria-label="Очистить" onClick={() => setText('')}><X size={17} strokeWidth={1.8} /></button>}
      </label>

      {isAdmin && employees.length > 0 && !find && (
        <div className="nh-card nh-chosen">
          <button className="who" onClick={() => setSheet('people')}>
            {chosen ? <Avatar name={chosen.name} src={chosen.avatar_url} /> : <span className="nh-ava"><Users size={18} strokeWidth={1.6} /></span>}
            <span className="txt"><strong>{chosen?.name || 'Вся команда'}</strong></span>
            <ChevronDown size={18} strokeWidth={1.7} />
          </button>
          {chosen && <button className="all" aria-label="Показать всю команду" onClick={() => setPerson(null)}><X size={18} strokeWidth={1.7} /></button>}
        </div>
      )}
      {emp && !find && (
        <div className="nh-seg">
          <button aria-pressed={!every} onClick={() => setEvery(false)}>Мои</button>
          <button aria-pressed={every} onClick={() => setEvery(true)}>Все клиенты</button>
        </div>
      )}

      {failed && !clients && <div className="nh-card nh-note">Не удалось загрузить клиентов. <button className="nh-more" onClick={load}>Повторить</button></div>}
      {!ready && !failed && <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /></div>}
      {ready && list.length > 0 && (
        <section style={{ marginTop: 12 }}>
          <div className="nh-card nh-list">
            {list.map(c => {
              const st = planStateRow(c)
              const debt = st.debt - st.debtDone
              const n = news(c, today)
              return (
                <button key={c.id} className="row" onClick={() => navigate(`/client/${c.id}`)}>
                  <Avatar name={c.name} src={logos[c.id]} />
                  <span className="txt"><strong>{c.name}</strong><span>{n?.hot ? <em className="up">{cap(n.text)}</em> : [packageLabel(c.package), n?.text].filter(Boolean).join(', ')}</span></span>
                  <span className="cost"><b>{st.planDone} из {st.plan}</b><small className={debt > 0 ? 'up' : ''}>{debt > 0 ? `долг ${debt}` : 'постов'}</small></span>
                </button>
              )
            })}
            {isAdmin && !find && !person && <button className="more" onClick={() => setSheet('new')}><Plus size={17} strokeWidth={1.8} />Новый клиент</button>}
          </div>
        </section>
      )}
      {ready && list.length === 0 && (
        <div className="nh-card nh-note">{find ? 'Такого клиента нет.' : whose ? 'Закреплённых клиентов нет.' : 'Клиентов пока нет.'}{isAdmin && !find && !person && <> <button className="nh-more" onClick={() => setSheet('new')}>Добавить</button></>}</div>
      )}

      {sheet === 'people' && (
        <ClientPicker title="Чьи клиенты" whole="Вся команда" value={person} shown={12} logos={Object.fromEntries(employees.map(p => [p.id, p.avatar_url]))}
          items={employees.map(p => ({ id: p.id, name: p.name, note: nClients(clients.filter(c => duties(c, p.id).any).length) }))}
          onPick={id => { setPerson(id); close() }} onClose={close} />
      )}
      {sheet === 'new' && (
        <ClientForm employees={employees} nextNumber={Math.max(0, ...clients.map(c => c.number || 0)) + 1} onClose={close}
          onSaved={() => { close(); flash('Клиент добавлен'); load() }} />
      )}
      <Note text={note} />
    </div>
  )
}
