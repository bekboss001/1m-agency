// Карточка клиента: план периода, ближайшая съёмка, посты, Instagram и, у
// владельца, правка данных и доступ клиента в его кабинет.

import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Camera, ChevronLeft, ChevronRight, FileText, Pencil, UserRound, Link2, UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { logAction } from '../lib/auditLog'
import { today as todayIso } from '../lib/tz'
import { adMetrics } from '../lib/insights'
import { planStateRow } from '../lib/postPlan'
import { planWindow, lastDayOf } from '../lib/planWindow'
import { packageLabel, storiesPlan, canSee } from '../lib/packages'
import { fetchAvatars, knownAvatars } from '../lib/instagram'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { fetchAccess, createInvite, revokeInvite, disconnectPerson } from '../lib/clientPortal'
import ClientForm from './ClientForm'
import ClientStats from './ClientStats'
import HomeSheet from './HomeSheet'
import PostForm from './PostForm'
import PostRow from './PostRow'
import PostSheet, { saveStatus } from './PostSheet'
import { goBack, Avatar, Num, RowList, Note } from './Screen'
import { useToast } from './ui'
import { STATUS, DOW_ACC, crew, dayMonth, dayMon, hm } from './words'
import './home.css'

export default function MobileClientCard() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { profile, can } = useProfile()
  const [note, flash] = useToast()
  const today = todayIso()
  const isAdmin = profile?.role === 'admin'

  const [client, setClient] = useState(undefined) // null — такого нет
  const [failed, setFailed] = useState(false)
  const [posts, setPosts] = useState([])
  const [shoots, setShoots] = useState([])
  const [ads, setAds] = useState(null)
  const [logos, setLogos] = useState(knownAvatars)
  // { type: 'post', id } | { type: 'form', post } | { type: 'edit' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  // Посты берутся за период договора, а не за месяц: счётчик «7 из 12» считается
  // по нему же. Поэтому сначала клиент: без даты договора нет и границ.
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('clients').select('*, smm:smm_id(name), operator:operator_id(name)').eq('id', id).maybeSingle()
    setFailed(Boolean(error))
    if (error) return
    if (!data) { setClient(null); return }
    const w = planWindow(data.contract_end, todayIso())
    const [p, s] = await Promise.all([
      supabase.from('posts').select('id, client_id, title, status, post_type, publish_date, ig_permalink, off_plan').eq('client_id', id)
        .gte('publish_date', w.startsOn).lte('publish_date', lastDayOf(w)).order('publish_date'),
      supabase.from('shoots').select('id, shoot_date, time_start, location, status').eq('client_id', id)
        .gte('shoot_date', todayIso()).neq('status', 'cancelled').order('shoot_date').order('time_start'),
    ])
    setPosts(p.data || [])
    setShoots(s.data || [])
    setClient(data)
    if (data.instagram_account_id) fetchAvatars([data.id]).then(setLogos)
  }, [id])
  useEffect(() => { setClient(undefined); setAds(null); load() }, [load])

  // Расход тянем только владельцу и только если кабинет привязан: остальным
  // серверная функция всё равно отказала бы.
  const account = isAdmin ? client?.meta_account_id : null
  useEffect(() => {
    if (!account) return
    let on = true
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch('/api/meta-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ accountId: account, datePreset: 'last_30d' }),
      }).catch(() => null)
      const data = res?.ok ? await res.json().catch(() => null) : null
      if (on && data?.stats) setAds(adMetrics(data.stats, data.campaigns))
    })()
    return () => { on = false }
  }, [account])

  const backButton = <button className="nh-look" aria-label="Назад" onClick={() => goBack(navigate, can('clients') ? '/clients' : '/')}><ChevronLeft size={21} strokeWidth={1.7} /></button>

  // Ссылка могла остаться от времени, когда клиента вёл этот человек.
  const foreign = Boolean(client && profile) && !canSee(client, profile)
  if (!client || !profile || foreign) {
    return (
      <div className="nh">
        <header className="nh-top">{backButton}<div><h1>Клиент</h1></div></header>
        {failed || client === null || foreign
          ? <div className="nh-card nh-note">{failed ? <>Не удалось загрузить клиента. <button className="nh-more" onClick={load}>Повторить</button></> : foreign ? 'Этого клиента ведёт другой сотрудник.' : 'Такого клиента нет.'}</div>
          : <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /></div>}
      </div>
    )
  }

  const plan = planStateRow(client)
  const w = planWindow(client.contract_end, today)
  const stories = storiesPlan(client.package)
  const team = crew(client.smm?.name, client.operator?.name)
  const next = shoots.find(s => s.status !== 'done')
  const dayWord = d => (d === today ? 'Сегодня' : d === addDaysIso(today, 1) ? 'Завтра' : `${DOW_ACC[dowOf(d)]}, ${dayMonth(d)}`)
  // Сначала то, что впереди, потом недавно вышедшее.
  const ahead = posts.filter(p => p.publish_date >= today)
  const list = [...ahead, ...posts.filter(p => p.publish_date < today).reverse()]
  const open = sheet?.type === 'post' ? posts.find(p => p.id === sheet.id) : null

  async function setStatus(post, status) {
    const put = v => setPosts(ps => ps.map(p => (p.id === post.id ? { ...p, status: v } : p)))
    put(status)
    if (await saveStatus(post, status)) { put(post.status); flash('Не удалось сохранить'); return }
    flash(`Стадия: ${STATUS[status].toLowerCase()}`)
  }
  async function savePost(post, form) {
    const { data, error } = await supabase.from('posts').update(form).eq('id', post.id).select('id')
    if (error || !data?.length) return error?.message || 'база не разрешила'
    logAction(supabase, 'updated', 'post', form.title)
    close(); flash('Изменения сохранены'); load()
    return null
  }
  async function removePost(post) {
    const { data, error } = await supabase.from('posts').delete().eq('id', post.id).select('id')
    if (error || !data?.length) { flash('Не удалось удалить'); return }
    logAction(supabase, 'deleted', 'post', post.title)
    close(); flash('Пост удалён'); load()
  }

  return (
    <div className="nh">
      <header className="nh-top">
        {backButton}<div />
        {isAdmin && <button className="nh-look" aria-label="Изменить данные клиента" onClick={() => setSheet({ type: 'edit' })}><Pencil size={18} strokeWidth={1.6} /></button>}
      </header>
      <div className="nh-person nh-client">
        <Avatar name={client.name} src={logos[client.id]} />
        <div><h1>{client.name}</h1><p>{packageLabel(client.package)}, {stories === null ? 'без сторис' : `${stories} сторис в день`}</p></div>
      </div>

      <section className="nh-card nh-day">
        <h2>{dayMon(w.startsOn)} – {dayMon(lastDayOf(w))}</h2>
        <div>
          <Num label="Посты" value={plan.planDone} of={plan.plan} part={plan.plan ? plan.planDone / plan.plan : 0} />
          {plan.debt > 0 && <Num label="Долг закрыт" value={plan.debtDone} of={plan.debt} part={plan.debtDone / plan.debt} />}
          {account && <Num label="Таргет, 30 дней" value={ads ? `$${Math.round(ads.spend)}` : '–'} />}
        </div>
        {(team.length > 0 || plan.extra > 0) && <p>{[team.length > 0 && `${team.length > 1 ? 'Ведут' : 'Ведёт'} ${team.join(' и ')}`, plan.extra > 0 && `сверх плана ${plan.extra}`].filter(Boolean).join(', ').replace(/^./, x => x.toUpperCase())}</p>}
      </section>

      <div className="nh-duo">
        {can('content') && <button className="nh-card" onClick={() => navigate(`/content?new=1&client=${client.id}`)}><FileText size={19} strokeWidth={1.6} />Новый пост</button>}
        {can('shoots') && <button className="nh-card" onClick={() => navigate(`/shoots?new=1&client=${client.id}`)}><Camera size={19} strokeWidth={1.6} />Съёмка</button>}
      </div>

      <section>
        <div className="nh-head"><h2>Ближайшая съёмка</h2></div>
        {next ? (
          <button className="nh-card nh-ai" style={{ marginTop: 0 }} onClick={() => can('shoots') && navigate(`/shoots?date=${next.shoot_date}`)}>
            <Camera size={21} strokeWidth={1.6} />
            <span className="txt"><strong>{dayWord(next.shoot_date)}{next.time_start && ` в ${hm(next.time_start)}`}</strong>{next.location && <span>{next.location}</span>}</span>
            <ChevronRight size={18} strokeWidth={1.7} />
          </button>
        ) : <div className="nh-card nh-note">Съёмок впереди нет.</div>}
      </section>

      <section>
        <div className="nh-head"><h2>Посты</h2>{can('content') && <button className="nh-side" onClick={() => navigate(`/content?client=${client.id}`)}>Весь план</button>}</div>
        {list.length > 0 ? (
          <RowList items={list} shown={4}>
            {p => <PostRow key={p.id} post={p} mark={dayMon(p.publish_date)} onOpen={() => setSheet({ type: 'post', id: p.id })} />}
          </RowList>
        ) : <div className="nh-card nh-note">В этом периоде постов в плане ещё нет.</div>}
      </section>

      <ClientStats client={client} ads={ads} />
      {isAdmin && <ClientAccess clientId={client.id} flash={flash} />}

      {open && <PostSheet post={open} onClose={close} onStatus={s => setStatus(open, s)} onEdit={() => setSheet({ type: 'form', post: open })} onRemove={() => removePost(open)} />}
      {sheet?.type === 'form' && <PostForm post={sheet.post} clients={[client]} logos={logos} onSave={savePost} onClose={close} />}
      {sheet?.type === 'edit' && <ClientForm client={client} onClose={close} onSaved={() => { close(); flash('Сохранено'); load() }} />}
      <Note text={note} />
    </div>
  )
}

/* Кто из клиента входит в его кабинет. Ссылка видна один раз, сразу после
   создания: в базе от неё остаётся только хэш. */
function ClientAccess({ clientId, flash }) {
  const [state, setState] = useState(null)
  const [link, setLink] = useState(null)
  const [off, setOff] = useState(null) // кого отключаем
  const load = useCallback(() => fetchAccess(clientId).then(setState), [clientId])
  useEffect(() => { setLink(null); load() }, [load])

  const run = async (fn, after) => {
    const r = await fn()
    if (r.error) { flash(r.error); return }
    after?.(r)
    load()
  }
  async function share() {
    // На телефоне удобнее сразу «Поделиться», если оно есть.
    if (navigator.share) { try { await navigator.share({ title: 'Кабинет клиента 1M', url: link }) } catch { /* закрыли */ } return }
    navigator.clipboard?.writeText(link).then(() => flash('Ссылка скопирована'), () => flash('Не удалось скопировать'))
  }

  return (
    <section>
      <div className="nh-head"><h2>Доступ клиента</h2></div>
      <div className="nh-card nh-list">
        <p className="nh-lead in">Кабинет только для просмотра: план, съёмки, пакет и реклама.</p>
        {(state?.people || []).map(p => (
          <div key={p.id} className="row">
            <span className="nh-ava"><UserRound size={18} strokeWidth={1.6} /></span>
            <span className="txt"><strong>{p.full_name || p.email}</strong><span>{p.email}</span></span>
            <button className="quiet" onClick={() => setOff(p)}>Отключить</button>
          </div>
        ))}
        {(state?.invites || []).map(i => (
          <div key={i.id} className="row">
            <span className="nh-ava"><Link2 size={18} strokeWidth={1.6} /></span>
            <span className="txt"><strong>Приглашение</strong><span>Ссылка до {dayMonth(i.expires_at.slice(0, 10))}</span></span>
            <button className="quiet" onClick={() => run(() => revokeInvite(i.id), () => flash('Ссылка отозвана'))}>Отозвать</button>
          </div>
        ))}
        {link ? (
          <div className="made">
            <p>{link}</p>
            <button className="nh-cta" onClick={share}>Отправить ссылку</button>
            <small>Ссылка одноразовая, действует 7 дней. Видно её только сейчас.</small>
          </div>
        ) : <button className="more" onClick={() => run(() => createInvite(clientId), r => setLink(r.link))}><UserPlus size={17} strokeWidth={1.7} />Пригласить в кабинет</button>}
      </div>
      {off && (
        <HomeSheet title={`Отключить ${off.full_name || off.email}?`} onClose={() => setOff(null)} cross>
          <p className="nh-lead">Кабинет клиента у этого человека перестанет открываться.</p>
          <button className="nh-cta" onClick={() => { run(() => disconnectPerson(off.id), () => flash('Доступ отключён')); setOff(null) }}>Отключить</button>
        </HomeSheet>
      )}
    </section>
  )
}
