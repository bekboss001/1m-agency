// Профиль на телефоне: результаты месяца, клиенты и личные настройки.
//
// Съёмок дня и «пора снимать» здесь нет намеренно: они на главной и в съёмках.
// Сотрудник видит свой KPI и своих клиентов. Владелец в своём профиле видит план
// и команду целиком, а по нажатию на человека его профиль (?emp=id) для чтения.
//
// KPI считает lib/staffKpi.js, данные грузит lib/useStaffProfile.js: те же цифры
// показывает компьютер. Сотруднику KPI приходит с сервера уже без следов правок
// владельца, поэтому пометки о правках ниже увидит только владелец.
//
// Роль, доступы и клиентов сотрудник не меняет: правка идёт через функцию
// update_my_profile с фиксированным набором полей (db/profile_2a.sql).

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ChevronDown, Bell, Palette, UserRound, Users, Settings, LogOut, Camera, Pencil } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { nowAstana } from '../lib/tz'
import { planStateRow } from '../lib/postPlan'
import { duties, packageLabel } from '../lib/packages'
import { staffKpi, shootGaps, upcomingShoots, clientsPlan, monthBounds, grade, addDaysIso, dowOf } from '../lib/staffKpi'
import { useStaffProfile } from '../lib/useStaffProfile'
import { useTheme } from '../lib/ThemeContext'
import { usePush, forgetPushDevice } from '../lib/usePush'
import { fetchAvatars, knownAvatars } from '../lib/instagram'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import HomeThemes, { SKINS } from './HomeThemes'
import ClientPicker from './ClientPicker'
import Notifications from './Notifications'
import Outgoing from './Outgoing'
import { OfficeDays } from './OfficeCheck'
import { Avatar, Num, RowList, Note } from './Screen'
import { faceChanged } from './Me'
import { useToast } from './ui'
import { MONTHS, DOW_ACC, plural, nPosts, nDays, hm, dayMonth } from './words'
import './home.css'

const ROLE = { admin: 'Владелец', smm: 'СММ', operator: 'Оператор' }
const SHOWN = 5
const dm = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
const nClients = n => `${n} ${plural(n, 'клиент', 'клиента', 'клиентов')}`
const percent = p => (p === null || p === undefined ? '–' : `${p}%`)
const METRICS = { stories: 'Норма сторис', plan: 'План постов', onTime: 'Выкладка в срок', office: 'Приход вовремя' }

const average = k => {
  const v = [k.stories?.pct, k.plan?.pct, k.onTime?.pct, k.office?.pct].filter(x => x !== null && x !== undefined)
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null
}
function shootNote(g, ahead) {
  if (!g) return ''
  if (ahead) return 'съёмка сегодня'
  if (g.next) return `съёмка ${dayMonth(g.next)}`
  if (g.gap === 0) return 'снимали сегодня'
  return g.gap === null ? 'давно не снимали' : `${nDays(g.gap)} без съёмки`
}

export default function MobileProfile() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { profile, can } = useProfile()
  const [note, flash] = useToast()
  const push = usePush()
  const { setting } = useTheme()

  const isAdmin = profile?.role === 'admin'
  // Чужой профиль открывает только владелец, у остальных параметр не действует.
  const viewing = isAdmin ? params.get('emp') : null
  const own = !viewing
  const empId = viewing || profile?.employee_id || null
  const whole = own && isAdmin // владелец у себя видит всё агентство

  const now = nowAstana()
  const [ym, setYm] = useState(() => [now.getFullYear(), now.getMonth()])
  const month = useMemo(() => monthBounds(ym[0], ym[1]), [ym])
  const current = ym[0] === now.getFullYear() && ym[1] === now.getMonth()
  const shift = n => { const d = new Date(ym[0], ym[1] + n, 1); setYm([d.getFullYear(), d.getMonth()]) }
  const { base, monthData, error, reload, reloadMonth } = useStaffProfile(month, profile)

  // { type: 'kpi', id } | { type: 'late', id } | { type: 'plan' | 'push' | 'theme' | 'me' | 'exit' }
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])
  const [sent, setSent] = useState({}) // клиенты, о которых уже напомнили
  const [logos, setLogos] = useState(knownAvatars)

  const today = base?.today
  const me = base?.employees.find(e => e.id === empId) || null
  const mine = useMemo(() => (!base ? [] : whole ? base.clients : base.clients.filter(c => duties(c, empId).any)), [base, whole, empId])
  const gaps = useMemo(() => new Map((base ? shootGaps({ clients: mine, shoots: base.shoots, today }) : []).map(g => [g.client.id, g])), [base, mine, today])

  // Съёмка стоит на сегодня, но ещё не отмечена снятой.
  const ahead = useMemo(() => new Set((base?.shoots || []).filter(s => s.shoot_date === today && s.status !== 'done' && s.status !== 'cancelled').map(s => s.client_id)), [base, today])

  const faces = mine.filter(c => c.instagram_account_id).map(c => c.id).sort().join()
  useEffect(() => {
    if (!faces) return
    let on = true
    fetchAvatars(faces.split(',')).then(x => { if (on) setLogos(x) })
    return () => { on = false }
  }, [faces])

  const kpi = useMemo(() => {
    if (!base || !monthData || !empId || whole) return null
    if (!isAdmin) return monthData.ownKpi
    return staffKpi({ emp: empId, clients: base.clients, month, today, firstMedia: base.firstMedia, ...monthData })
  }, [base, monthData, empId, whole, month, today, isAdmin])

  const team = useMemo(() => {
    if (!whole || !base) return []
    return base.employees.filter(e => e.role === 'smm' || e.role === 'operator').map(e => {
      const k = monthData && staffKpi({ emp: e.id, clients: base.clients, month, today, firstMedia: base.firstMedia, ...monthData })
      return { ...e, kpi: k, score: k ? average(k) : null, clients: base.clients.filter(c => duties(c, e.id).any).length }
    }).sort((a, b) => (a.score ?? 999) - (b.score ?? 999))
  }, [whole, base, monthData, month, today])

  const plans = useMemo(
    () => (whole && base && monthData ? clientsPlan({ clients: base.clients, month, today, ...monthData }) : []),
    [whole, base, monthData, month, today],
  )

  const bare = <header className="nh-top"><div><h1>Профиль</h1></div></header>
  if (!base || !profile) return <div className="nh">{bare}<div className="nh-wait" role="status" aria-label="Загружаем"><i /></div></div>
  if (error && !base.clients.length) {
    return <div className="nh">{bare}<div className="nh-card nh-note">Не удалось загрузить профиль. <button className="nh-more" onClick={() => { reload(); reloadMonth() }}>Повторить</button></div></div>
  }

  const name = me?.name || (own ? profile.full_name || profile.email?.split('@')[0] : '') || 'Сотрудник'
  const role = viewing ? me?.role : profile.role
  const linked = Boolean(empId) || whole

  const late = plans.filter(p => p.debt > 0).sort((a, b) => b.debt - a.debt)
  const planned = plans.reduce((n, p) => n + p.plan, 0)
  const done = plans.reduce((n, p) => n + Math.min(p.done, p.plan), 0)
  const scored = team.filter(e => e.score !== null)
  const teamScore = scored.length ? Math.round(scored.reduce((n, e) => n + e.score, 0) / scored.length) : null

  const minute = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const next = linked && !whole && upcomingShoots(base.shoots, empId, today).find(s => s.status !== 'done' && (s.shoot_date > today || !s.time_start || hm(s.time_start) >= minute))
  const dayWord = iso => (iso === today ? 'Сегодня' : iso === addDaysIso(today, 1) ? 'Завтра' : `${DOW_ACC[dowOf(iso)]}, ${dayMonth(iso)}`)

  async function save(patch) {
    const { error: e } = await supabase.rpc('update_my_profile', patch)
    if (e) return e.message
    await reload()
    faceChanged()
    flash('Сохранено')
    return null
  }
  async function exit() {
    await forgetPushDevice()
    await supabase.auth.signOut()
    navigate('/login')
  }

  const row = (Icon, title, value, onClick, className = '') => (
    <button className={`row ${className}`} onClick={onClick}>
      <Icon size={20} strokeWidth={1.6} /><span className="txt"><strong>{title}</strong></span>{value && <small>{value}</small>}
      {!className && <ChevronRight size={17} strokeWidth={1.7} />}
    </button>
  )
  const title = <div><h1>{name}</h1><p>{[ROLE[role], mine.length > 0 && nClients(mine.length)].filter(Boolean).join(', ')}</p></div>
  const lateOne = sheet?.type === 'late' ? late.find(p => p.id === sheet.id) : null

  return (
    <div className="nh">
      {own ? (
        <header className="nh-top">
          {title}
          {me ? <button className="nh-look" aria-label="Изменить фото и имя" onClick={() => setSheet({ type: 'me' })}><Pencil size={18} strokeWidth={1.6} /></button>
            : isAdmin && <button className="nh-look" aria-label="Настройки приложения" onClick={() => navigate('/settings')}><Settings size={19} strokeWidth={1.6} /></button>}
        </header>
      ) : (
        <>
          <header className="nh-top">
            <button className="nh-look" aria-label="Назад" onClick={() => setParams({}, { replace: true })}><ChevronLeft size={21} strokeWidth={1.7} /></button><div />
          </header>
          <div className="nh-person"><Avatar name={name} src={me?.avatar_url} />{title}</div>
        </>
      )}
      {own && <InstallHint />}

      {!linked && <div className="nh-card nh-note">Профиль не связан с карточкой сотрудника, поэтому клиенты и KPI не видны. Связать может владелец в настройках.</div>}

      {linked && (
        <section className="nh-card nh-day nh-month">
          <header>
            <h2>{MONTHS[ym[1]]}{ym[0] !== now.getFullYear() && ` ${ym[0]}`}</h2>
            <button aria-label="Предыдущий месяц" onClick={() => shift(-1)}><ChevronLeft size={20} strokeWidth={1.8} /></button>
            <button aria-label="Следующий месяц" disabled={current} onClick={() => shift(1)}><ChevronRight size={20} strokeWidth={1.8} /></button>
          </header>
          {whole ? (
            <div>
              <Num label="План постов" value={monthData && planned ? percent(Math.round((done / planned) * 100)) : '–'} part={planned ? done / planned : 0} onClick={() => setSheet({ type: 'plan' })} />
              <Num label="Команда" value={percent(teamScore)} part={(teamScore || 0) / 100} />
              <Num label="Отстают" value={monthData ? late.length : '–'} of={monthData ? plans.length : null} part={plans.length ? late.length / plans.length : 0} />
            </div>
          ) : monthData?.kpiError ? <p>KPI не загрузился: {monthData.kpiError}. <button className="nh-more" onClick={reloadMonth}>Повторить</button></p>
            : monthData && !(kpi?.stories || kpi?.plan || kpi?.onTime || kpi?.office) ? <p>За этот месяц считать нечего.</p> : (
              <div>
                {[['stories', 'Сторис'], ['plan', 'Посты'], ['onTime', 'В срок'], ['office', 'Офис']].filter(([k]) => (monthData ? kpi[k] : k !== 'office')).map(([k, label]) => (
                  <Num key={k} label={label} value={percent(kpi?.[k]?.pct)} part={(kpi?.[k]?.pct || 0) / 100} onClick={kpi?.[k] ? () => setSheet({ type: 'kpi', id: k }) : undefined} />
                ))}
              </div>
            )}
        </section>
      )}

      {whole && team.length > 0 && (
        <section>
          <div className="nh-head"><h2>Команда</h2><span>средний KPI</span></div>
          <RowList items={team} shown={SHOWN}>
            {e => (
              <button key={e.id} className="row" onClick={() => { setParams({ emp: e.id }); window.scrollTo(0, 0) }}>
                <Avatar name={e.name} src={e.avatar_url} />
                <span className="txt"><strong>{e.name}</strong><span>{[
                  e.kpi?.stories?.pct != null && `сторис ${e.kpi.stories.pct}`, e.kpi?.plan?.pct != null && `посты ${e.kpi.plan.pct}`, e.kpi?.onTime?.pct != null && `в срок ${e.kpi.onTime.pct}`, e.kpi?.office?.pct != null && `офис ${e.kpi.office.pct}`,
                ].filter(Boolean).join(', ').replace(/^./, x => x.toUpperCase()) || `${ROLE[e.role]}, ${nClients(e.clients)}`}</span></span>
                <span className="cost"><b className={grade(e.score) === 'bad' ? 'up' : ''}>{percent(e.score)}</b></span>
              </button>
            )}
          </RowList>
        </section>
      )}

      {whole && late.length > 0 && (
        <section>
          <div className="nh-head"><h2>Отстают по постам</h2><span>{nPosts(late.reduce((n, p) => n + p.debt, 0))}</span></div>
          <RowList items={late} shown={4}>
            {p => (
              <button key={p.id} className="row" onClick={() => setSheet({ type: 'late', id: p.id })}>
                <Avatar name={p.name} src={logos[p.id]} />
                <span className="txt"><strong>{p.name}</strong><span>Вышло {p.done}, по графику {p.expected}</span></span>
                {sent[p.id] ? <span className="out">Напомнили</span> : <span className="pill">Напомнить</span>}
              </button>
            )}
          </RowList>
        </section>
      )}

      {next && (
        <section>
          <div className="nh-head"><h2>Ближайшая съёмка</h2></div>
          <button className="nh-card nh-ai" style={{ marginTop: 0 }} onClick={() => navigate(`/shoots?date=${next.shoot_date}`)}>
            <Camera size={21} strokeWidth={1.6} />
            <span className="txt"><strong>{base.clients.find(c => c.id === next.client_id)?.name || 'Без клиента'}</strong><span>{dayWord(next.shoot_date)}{next.time_start && ` в ${hm(next.time_start)}`}</span></span>
            <ChevronRight size={18} strokeWidth={1.7} />
          </button>
        </section>
      )}

      {!whole && mine.length > 0 && (
        <section>
          <div className="nh-head"><h2>{own ? 'Мои клиенты' : 'Клиенты'}</h2><span>{mine.length}</span></div>
          <RowList items={mine} shown={SHOWN}>
            {c => {
              const st = planStateRow(c)
              const debt = st.debt - st.debtDone
              return (
                <button key={c.id} className="row" onClick={() => navigate(`/client/${c.id}`)}>
                  <Avatar name={c.name} src={logos[c.id]} />
                  <span className="txt"><strong>{c.name}</strong><span>{[packageLabel(c.package), shootNote(gaps.get(c.id), ahead.has(c.id))].filter(Boolean).join(', ')}</span></span>
                  {duties(c, empId).posts && <span className="cost"><b>{st.planDone} из {st.plan}</b><small className={debt > 0 ? 'up' : ''}>{debt > 0 ? `долг ${debt}` : 'постов'}</small></span>}
                </button>
              )
            }}
          </RowList>
        </section>
      )}

      {own && (
        <section>
          <div className="nh-head"><h2>Настройки</h2></div>
          <div className="nh-card nh-list nh-prefs">
            {me && row(UserRound, 'Фото и имя', null, () => setSheet({ type: 'me' }))}
            {row(Bell, 'Уведомления', push.loading ? null : push.on ? 'Включены' : 'Выключены', () => setSheet({ type: 'push' }))}
            {row(Palette, 'Оформление', setting === 'system' ? 'Как на телефоне' : SKINS[setting]?.name, () => setSheet({ type: 'theme' }))}
            {can('clients') && row(Users, 'Клиенты', null, () => navigate('/clients'))}
            {isAdmin && row(Settings, 'Настройки приложения', null, () => navigate('/settings'))}
            {row(LogOut, 'Выйти', null, () => setSheet({ type: 'exit' }), 'exit')}
          </div>
        </section>
      )}

      {sheet?.type === 'kpi' && sheet.id === 'office' && kpi?.office && <OfficeSheet k={kpi.office} month={`${MONTHS[ym[1]]} ${ym[0]}`} onClose={close} />}
      {sheet?.type === 'kpi' && sheet.id !== 'office' && kpi?.[sheet.id] && <KpiSheet metric={sheet.id} k={kpi[sheet.id]} month={`${MONTHS[ym[1]]} ${ym[0]}`} current={current} missing={monthData.storiesMissing} logos={logos} onClose={close} />}
      {sheet?.type === 'plan' && (
        <ClientPicker title={`План постов, ${MONTHS[ym[1]].toLowerCase()}`} shown={7} logos={logos} empty="Клиентов пока нет" onClose={close} onPick={id => navigate(`/client/${id}`)}
          items={[...plans].sort((a, b) => (a.plan ? a.done / a.plan : 9) - (b.plan ? b.done / b.plan : 9)).map(p => ({ id: p.id, name: p.name, note: p.plan ? `${p.done} из ${p.plan}` : 'без плана', hot: p.debt > 0 }))} />
      )}
      {lateOne && <LateSheet p={lateOne} base={base} current={current} flash={flash} onClose={close} onSent={() => { setSent(x => ({ ...x, [lateOne.id]: true })); close() }} />}
      {sheet?.type === 'push' && <HomeSheet title="Уведомления" onClose={close} cross><Notifications push={push} flash={flash} /></HomeSheet>}
      {sheet?.type === 'theme' && <HomeThemes onClose={close} />}
      {sheet?.type === 'me' && me && <MeSheet me={me} onSave={save} onClose={close} />}
      {sheet?.type === 'exit' && (
        <HomeSheet title="Выйти из приложения?" onClose={close} cross>
          <p className="nh-lead">Чтобы вернуться, понадобится почта и пароль.</p>
          <button className="nh-cta" onClick={exit}>Выйти</button>
        </HomeSheet>
      )}
      <Note text={note} />
    </div>
  )
}

/* ─────────────────────────────── Шторки ─────────────────────────────── */

// Из чего сложился процент. Числа и строки пусты, когда сотруднику виден только
// итог (staffView в staffKpi.js).
function KpiSheet({ metric, k, month, current, missing, logos, onClose }) {
  const [all, setAll] = useState(false)
  const plan = metric === 'plan'
  const total = plan ? k.plan : k.total
  const sum = total === null ? 'Итог за месяц'
    : plan ? `Вышло ${k.done} из ${k.plan}${current ? `, по графику к сегодня ${k.expected}` : ''}`
      : metric === 'stories' ? (total ? `Норма закрыта к 12:00: ${k.hit} из ${total}` : missing ? 'Замеры ещё не включены' : 'Замеров за месяц ещё нет, бот делает их в 12:00')
        : total ? `Вышло вовремя ${k.hit} из ${total}, дни выкладки вт, пт и вс` : 'Дней выкладки в этом месяце ещё не было'
  const why = c => (metric === 'stories' ? c.missed.slice(-3).map(m => `${dm(m.day)} вышло ${m.done} из ${m.plan}`).join(', ')
    : metric === 'onTime' ? (c.missed.length ? `Не было поста ${c.missed.slice(-5).map(dm).join(', ')}` : '')
      : c.source === 'plan' ? 'Без Instagram, по контент-плану' : '')
  const list = all ? k.byClient : k.byClient.slice(0, 6)
  return (
    <HomeSheet title={METRICS[metric]} onClose={onClose} cross>
      <p className="nh-lead">{month}</p>
      <div className="nh-score"><b>{percent(k.pct)}</b><span>{sum}</span></div>
      {k.override && <p className="nh-busy">Итог выставлен вами, по данным {percent(k.auto)}: {k.override.reason}</p>}
      <div className="nh-lines">
        {list.map(c => (
          <div key={c.id}>
            <Avatar name={c.name} src={logos[c.id]} />
            <span className="txt">
              <strong>{c.name}</strong>
              {why(c) && <span>{why(c)}</span>}
              {(c.excused || []).map(e => <span key={e.id || e.day}>Зачтено {dm(e.day)}: {e.reason}</span>)}
              {c.cut && <span>План снижен с {c.fullPlan} до {c.plan}: {c.cut.reason}</span>}
            </span>
            <b>{plan ? `${c.done} из ${c.plan}` : `${c.hit} из ${c.total}`}</b>
          </div>
        ))}
        {k.byClient.length > list.length && <button className="more" onClick={() => setAll(true)}>Остальные: {k.byClient.length - list.length}<ChevronDown size={16} strokeWidth={1.8} /></button>}
      </div>
    </HomeSheet>
  )
}

function OfficeSheet({ k, month, onClose }) {
  return (
    <HomeSheet title={METRICS.office} onClose={onClose} cross>
      <p className="nh-lead">{month}</p>
      <div className="nh-score"><b>{percent(k.pct)}</b><span>{k.total === null ? 'Итог за месяц' : k.total ? `Вовремя ${k.hit} из ${k.total}` : 'Рабочих дней в офисе ещё не было'}</span></div>
      {k.override && <p className="nh-busy">Итог выставлен вами, по данным {percent(k.auto)}: {k.override.reason}</p>}
      <OfficeDays days={k.days} />
    </HomeSheet>
  )
}

// Сообщение видно до отправки: оно уходит в общий чат.
function LateSheet({ p, base, current, flash, onClose, onSent }) {
  const c = base.clients.find(x => x.id === p.id)
  const id = c && [c.operator_id, c.smm_id].find(e => e && duties(c, e).posts)
  const who = base.employees.find(e => e.id === id)
  const text = [
    `Напоминание по постам: ${p.name}`,
    `Вышло ${p.done}, по графику ${current ? 'к сегодня ' : ''}${p.expected}, план на месяц ${p.plan}. Не хватает: ${nPosts(p.debt)}.`,
    who && `Отвечает: ${who.name}`,
  ].filter(Boolean).join('\n')
  return (
    <HomeSheet title={p.name} onClose={onClose} cross>
      <p className="nh-lead">Бот напишет в общий чат:</p>
      <Outgoing text={text} topic="posts" flash={flash} onSent={onSent} />
    </HomeSheet>
  )
}

function MeSheet({ me, onSave, onClose }) {
  const [name, setName] = useState(me.name || '')
  const [state, setState] = useState({ busy: false, error: null })
  const run = async fn => {
    setState({ busy: true, error: null })
    const error = await fn()
    setState({ busy: false, error })
    return !error
  }
  const photo = file => run(async () => {
    if (file.size > 2 * 1024 * 1024) return 'фото больше 2 МБ'
    const { data } = await supabase.auth.getUser()
    if (!data?.user) return 'войдите заново'
    const path = `${data.user.id}/avatar.${(file.name.split('.').pop() || 'jpg').toLowerCase()}`
    const { error } = await supabase.storage.from('avatars').upload(path, file, { upsert: true })
    if (error) return error.message
    // Метка времени, иначе браузер покажет прежнее фото из кэша.
    return onSave({ p_avatar_url: `${supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl}?v=${Date.now()}` })
  })
  const clean = name.trim()
  return (
    <HomeSheet title="Фото и имя" onClose={onClose} cross>
      <label className="nh-photo">
        <Avatar name={me.name} src={me.avatar_url} />
        <span>{me.avatar_url ? 'Заменить фото' : 'Загрузить фото'}</span>
        <input type="file" accept="image/*" disabled={state.busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) photo(f) }} />
      </label>
      <form onSubmit={async e => { e.preventDefault(); if (await run(() => onSave({ p_name: clean }))) onClose() }}>
        <h3>Имя в приложении</h3>
        <input className="nh-in" aria-label="Имя в приложении" value={name} maxLength={24} onChange={e => setName(e.target.value)} />
        {state.error && <p className="nh-busy" role="alert">Не удалось сохранить: {state.error}</p>}
        <button className="nh-cta" disabled={state.busy || clean.length < 2 || clean === me.name}>{state.busy ? 'Сохраняем' : 'Сохранить'}</button>
      </form>
    </HomeSheet>
  )
}
