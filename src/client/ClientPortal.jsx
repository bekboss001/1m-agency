// Кабинет клиента: что агентство делает для него в этом периоде.
//
// Только просмотр. Четыре раздела:
//   Главная   — выполнение плана постов и нормы сторис, пакет и договор,
//               ближайшая съёмка, что скоро выйдет, кто ведёт проект;
//   Контент   — посты периода договора с датами и статусами;
//   Съёмки    — впереди и недавние;
//   Реклама   — расход и результат по целям (если кабинет подключён).
//
// Числа те же, что у команды: план постов — planStateRow по карточке
// клиента, норма сторис — замеры бота (stories_daily), период — от дня
// «Договор до». Что клиенту можно прочитать, решает база, а не этот экран.
//
// Вид общий с телефоном сотрудника (home.css). На компьютере та же колонка по центру.

import { useState, useEffect, useMemo, useCallback } from 'react'
import { Home, FileText, Camera, Target, Palette, LogOut, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useTheme } from '../lib/ThemeContext'
import { today as todayIso } from '../lib/tz'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { planStateRow } from '../lib/postPlan'
import { packageLabel, storiesPlan } from '../lib/packages'
import { GOALS, accountAds, goalResult, goalLine, fmtNum, fmtCompact, fmtMoney } from '../lib/adGoals'
import { forgetPushDevice } from '../lib/usePush'
import {
  fetchMyClient, contractPeriod, prevPeriod, nextPeriod, fetchPeriod, fetchShoots, fetchNextShoot, fetchMyAds,
} from '../lib/clientPortal'
import { Loading } from '../components/Logo'
import HomeBackdrop from '../mobile/HomeBackdrop'
import HomeSheet from '../mobile/HomeSheet'
import HomeThemes, { SKINS } from '../mobile/HomeThemes'
import { Avatar, Num, RowList } from '../mobile/Screen'
import { DOW, TYPE, dayMonth, dayMon, dayOf, hm, nPosts, plural } from '../mobile/words'

const SHOWN = 8

// Статусы — словами клиента: «идея» и «на проверке» — внутренняя кухня.
const STATUS = { idea: 'Запланирован', in_progress: 'В работе', review: 'Готовится', published: 'Вышел' }

const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '')
/** «1 – 31 декабря», «13 дек – 12 янв». Конец периода в него не входит. */
function rangeOf({ startsOn, endsOn }) {
  const last = addDaysIso(endsOn, -1)
  return startsOn.slice(0, 7) === last.slice(0, 7) ? `${dayOf(startsOn)} – ${dayMonth(last)}` : `${dayMon(startsOn)} – ${dayMon(last)}`
}
const dayName = (iso, today) => (iso === today ? 'Сегодня' : iso === addDaysIso(today, 1) ? 'Завтра' : `${cap(DOW[dowOf(iso)])}, ${dayMon(iso)}`)

/** Загрузка с ответом на последний запрос: старый ответ не перетрёт новый. */
function useLoad(fn, deps) {
  const [state, setState] = useState({ data: null, error: null })
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    setState({ data: null, error: null })
    Promise.resolve(fn()).catch(e => ({ error: e.message })).then(r => { if (alive) setState({ data: r?.data ?? null, error: r?.error || null, ready: true }) })
    return () => { alive = false }
  }, [...deps, n]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, again: useCallback(() => setN(x => x + 1), []) }
}

export default function ClientPortal() {
  const today = todayIso()
  const { skin } = useTheme()
  const { data: client, error, ready, again } = useLoad(fetchMyClient, [])
  const [tab, setTab] = useState('home')
  const [sheet, setSheet] = useState(null)
  const close = useCallback(() => setSheet(null), [])

  if (!ready) return <Loading full />

  const tabs = client ? [
    ['home', Home, 'Главная'],
    ['content', FileText, 'Контент'],
    ['shoots', Camera, 'Съёмки'],
    ...(client.has_ads ? [['ads', Target, 'Реклама']] : []),
  ] : []
  const go = key => { setTab(key); window.scrollTo(0, 0) }
  const home = tab === 'home'

  return (
    <div className="g-app" style={{ display: 'flex', background: 'var(--h-bg)', color: 'var(--h-ink)' }}>
      <HomeBackdrop skin={skin} src={SKINS[skin].bg} />
      <main className="g-safe-x" style={{ position: 'relative', zIndex: 1, flex: 1, minWidth: 0, overflowX: 'clip', paddingBottom: 96 }}>
        <div className="nh nh-cabinet">
          <header className="nh-top">
            <div>
              <h1>{home ? client?.name || 'Кабинет' : tabs.find(t => t[0] === tab)[2]}</h1>
              <p>{home ? 'Кабинет клиента' : client.name}</p>
            </div>
            {home && (
              <>
                <button className="nh-look" aria-label="Оформление" onClick={() => setSheet('theme')}><Palette size={20} strokeWidth={1.6} /></button>
                <button className="nh-look" aria-label="Выйти" onClick={() => setSheet('exit')}><LogOut size={19} strokeWidth={1.6} /></button>
              </>
            )}
          </header>

          {!client ? <Failed text={error ? 'Не удалось открыть кабинет.' : 'Карточка не найдена. Напишите агентству, мы проверим доступ.'} again={again} />
            : home ? <HomeTab client={client} today={today} go={go} />
              : tab === 'content' ? <Content client={client} today={today} />
                : tab === 'shoots' ? <Shoots today={today} />
                  : <Ads />}
        </div>
      </main>

      {tabs.length > 0 && (
        <nav className="nh-bar" aria-label="Разделы">
          {tabs.map(([key, Icon, label]) => (tab === key
            ? <button key={key} className="tab on" aria-current="page" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><Icon size={20} strokeWidth={1.8} />{label}</button>
            : <button key={key} className="tab" aria-label={label} onClick={() => go(key)}><Icon size={21} strokeWidth={1.6} /></button>))}
        </nav>
      )}

      {sheet === 'theme' && <HomeThemes onClose={close} />}
      {sheet === 'exit' && (
        <HomeSheet title="Выйти из кабинета?" onClose={close}>
          <button className="nh-cta" onClick={async () => { await forgetPushDevice(); await supabase.auth.signOut() }}>Выйти</button>
        </HomeSheet>
      )}
    </div>
  )
}

const Wait = () => <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /></div>
const Empty = ({ children }) => <div className="nh-card nh-note">{children}</div>
const Failed = ({ text = 'Не удалось загрузить.', again }) => (
  <div className="nh-card nh-note">{text} <button className="nh-more" onClick={again}>Повторить</button></div>
)
const Head = ({ title, children }) => <div className="nh-head"><h2>{title}</h2>{children}</div>

/* ── Главная ────────────────────────────────────────────────────────────── */

function HomeTab({ client, today, go }) {
  const period = useMemo(() => contractPeriod(client, today), [client, today])
  const { data, error, again } = useLoad(() => fetchPeriod(period), [period])
  const next = useLoad(() => fetchNextShoot(today), [today])

  // План постов — тем же счётом, что у команды: с переносом с прошлого
  // периода и авансом.
  const plan = planStateRow(client)
  const norm = storiesPlan(client.package)
  const measured = data?.stories || []
  const hit = measured.filter(r => r.done >= r.plan).length
  const total = measured.reduce((n, r) => n + (r.done || 0), 0)
  const soon = (data?.posts || []).filter(p => p.status !== 'published' && p.publish_date >= today).slice(0, 3)

  const posts = !plan.plan ? 'План постов на период пока не задан.'
    : plan.closed ? 'План постов выполнен.' : `Осталось выпустить ${nPosts(plan.left)}.`
  const more = [
    plan.debt > 0 && `С прошлого периода: вышло ${plan.debtDone} из ${plan.debt}.`,
    plan.extra > 0 && `Сверх плана ${nPosts(plan.extra)}, засчитаем в следующий период.`,
  ].filter(Boolean).join(' ')

  return (
    <>
      <section className="nh-card nh-day">
        <h2>{rangeOf(period)}</h2>
        <div>
          <Num label="Посты" value={plan.planDone} of={plan.plan || null} part={plan.plan ? plan.planDone / plan.plan : 0} />
          {norm !== null && <Num label="Дни с нормой сторис" value={measured.length ? hit : '–'} of={measured.length || null} part={measured.length ? hit / measured.length : 0} />}
        </div>
        <p>{posts} {more}</p>
        {norm !== null && (
          <p>Норма сторис {norm} в день, кроме среды.{measured.length > 0 ? ` Вышло ${fmtNum(total)}.` : data && !data.error ? ' Замеры в этом периоде ещё не начались.' : ''}</p>
        )}
        <dl>
          <dt>Пакет</dt><dd>{packageLabel(client.package)}</dd>
          {client.contract_end && <><dt>Договор</dt><dd>до {dayMonth(client.contract_end)}</dd></>}
        </dl>
      </section>
      {error && <Failed again={again} />}

      <section>
        <Head title="Ближайшая съёмка">{next.data && <button className="nh-side" onClick={() => go('shoots')}>Все съёмки</button>}</Head>
        {!next.ready ? <div className="nh-wait" style={{ marginTop: 0 }} role="status" aria-label="Загружаем"><i style={{ height: 96 }} /></div>
          : next.error ? <Failed again={next.again} />
            : next.data ? <NextShoot s={next.data} today={today} />
              : <Empty>Пока не назначена. Агентство согласует дату с вами.</Empty>}
      </section>

      {soon.length > 0 && (
        <section>
          <Head title="Скоро выйдет"><button className="nh-side" onClick={() => go('content')}>Весь план</button></Head>
          <div className="nh-card nh-list">{soon.map(p => <PostRow key={p.id} p={p} today={today} />)}</div>
        </section>
      )}

      {client.team?.length > 0 && (
        <section>
          <Head title="Ваш проект ведут" />
          <div className="nh-card nh-list">
            {people(client.team).map(p => (
              <div key={p.name} className="row"><Avatar name={p.name} src={p.avatar} /><span className="txt"><strong>{p.name}</strong><span>{p.duty}</span></span></div>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

// Один человек может вести проект и как SMM, и как оператор: показываем его один раз.
function people(team) {
  const by = new Map()
  for (const p of team) {
    const name = p.name || 'Сотрудник агентства'
    const was = by.get(name)
    if (was) was.duty = `${was.duty}, ${p.duty.toLowerCase()}`
    else by.set(name, { name, duty: p.duty, avatar: p.avatar_url })
  }
  return [...by.values()]
}

const NextShoot = ({ s, today }) => (
  <div className="nh-card nh-next">
    <span className="when"><small>{dayName(s.shoot_date, today)}</small><b>{hm(s.time_start) || '–:–'}</b></span>
    <span className="txt two"><strong>{s.location || 'Место уточняется'}</strong>{!s.time_start && <span>Время уточняется</span>}</span>
  </div>
)

/* ── Строки с датой слева ───────────────────────────────────────────────── */

const Day = ({ iso, today }) => (
  <span className={`day${iso === today ? ' now' : ''}`}><b>{dayOf(iso)}</b><small>{iso === today ? 'сегодня' : dayMon(iso).split(' ')[1]}</small></span>
)

function PostRow({ p, today }) {
  const body = (
    <>
      <Day iso={p.publish_date} today={today} />
      <span className="txt two"><strong>{p.title || TYPE[p.post_type] || 'Публикация'}</strong>{p.title && <span>{TYPE[p.post_type] || p.post_type}</span>}</span>
      {p.ig_permalink ? <span className="st review">Открыть <ExternalLink size={14} strokeWidth={1.8} /></span> : <span className="st">{STATUS[p.status] || p.status}</span>}
    </>
  )
  return p.ig_permalink
    ? <a className="row" href={p.ig_permalink} target="_blank" rel="noreferrer">{body}</a>
    : <div className="row">{body}</div>
}

/* ── Контент ────────────────────────────────────────────────────────────── */

function Content({ client, today }) {
  const current = useMemo(() => contractPeriod(client, today), [client, today])
  const [period, setPeriod] = useState(current)
  const { data, error, ready, again } = useLoad(() => fetchPeriod(period), [period])

  const posts = data?.posts || []
  const out = posts.filter(p => p.status === 'published').reverse()
  const ahead = posts.filter(p => p.status !== 'published')
  // В закончившемся периоде впереди уже ничего нет.
  const rest = period.endsOn <= today ? 'Не вышли' : 'Впереди'
  const row = p => <PostRow key={p.id} p={p} today={today} />

  return (
    <>
      <section className="nh-card nh-day nh-month">
        <header>
          <h2>{rangeOf(period)}</h2>
          {period.startsOn !== current.startsOn && <button className="back" onClick={() => setPeriod(current)}>Сейчас</button>}
          <button aria-label="Предыдущий период" onClick={() => setPeriod(prevPeriod(client, period))}><ChevronLeft size={20} strokeWidth={1.8} /></button>
          <button aria-label="Следующий период" onClick={() => setPeriod(nextPeriod(client, period))}><ChevronRight size={20} strokeWidth={1.8} /></button>
        </header>
        <div>
          <Num label="Вышли" value={data ? out.length : '–'} />
          <Num label={rest} value={data ? ahead.length : '–'} />
          <Num label="Всего" value={data ? posts.length : '–'} />
        </div>
      </section>

      {!ready ? <Wait /> : error ? <Failed again={again} /> : posts.length === 0 && <Empty>В этом периоде публикаций в плане нет.</Empty>}
      {ahead.length > 0 && <section><Head title={rest} /><RowList key={period.startsOn} items={ahead} shown={SHOWN}>{row}</RowList></section>}
      {out.length > 0 && <section><Head title="Вышли" /><RowList key={period.startsOn} items={out} shown={SHOWN}>{row}</RowList></section>}
    </>
  )
}

/* ── Съёмки ─────────────────────────────────────────────────────────────── */

function Shoots({ today }) {
  const { data, error, ready, again } = useLoad(() => fetchShoots(addDaysIso(today, -60), addDaysIso(today, 90)), [today])
  if (!ready) return <Wait />
  if (error) return <Failed again={again} />
  const ahead = data.filter(s => s.shoot_date >= today)
  const past = data.filter(s => s.shoot_date < today).reverse()
  const row = s => (
    <div key={s.id} className="row">
      <Day iso={s.shoot_date} today={today} />
      <span className="txt two"><strong>{hm(s.time_start) || (s.shoot_date >= today ? 'Время уточняется' : 'Съёмка')}</strong>{(s.location || s.shoot_date >= today) && <span>{s.location || 'Место уточняется'}</span>}</span>
      <span className="st">{cap(DOW[dowOf(s.shoot_date)])}</span>
    </div>
  )
  return (
    <>
      <section>
        <Head title="Впереди" />
        {ahead.length ? <RowList items={ahead} shown={SHOWN}>{row}</RowList> : <Empty>Новых съёмок пока нет. Агентство согласует дату с вами.</Empty>}
      </section>
      {past.length > 0 && (
        <section><Head title="Прошли"><span>за 2 месяца</span></Head><RowList items={past} shown={4}>{row}</RowList></section>
      )}
    </>
  )
}

/* ── Реклама ────────────────────────────────────────────────────────────── */

const PERIODS = [['yesterday', 'Вчера', 'вчера'], ['last_7d', '7 дней', 'за 7 дней'], ['last_30d', '30 дней', 'за 30 дней'], ['this_month', 'Месяц', 'с начала месяца']]

function Ads() {
  const [preset, setPreset] = useState('last_7d')
  const { data, error, ready, again } = useLoad(() => fetchMyAds(preset), [preset])

  // Каждая цель своей метрикой: у трафика клики, у лид-формы лиды, у охвата
  // охват. Раньше клиент видел у трафика «0 переписок» и думал, что реклама
  // не работает.
  const ads = data ? accountAds(data.stats, data.campaigns) : null
  const goals = (ads?.goals || []).filter(g => g.goal !== 'other')
  const camps = ads?.camps || []

  return (
    <>
      <div className="nh-seg nh-period">
        {PERIODS.map(([key, label]) => <button key={key} aria-pressed={preset === key} onClick={() => setPreset(key)}>{label}</button>)}
      </div>
      {!ready ? <Wait /> : error ? <Failed text={error} again={again} /> : !ads?.m ? <Empty>За этот период рекламы не было.</Empty> : (
        <>
          <section className="nh-card nh-spend">
            <h2>Потрачено {PERIODS.find(p => p[0] === preset)[2]}</h2>
            <div className="sum"><b>{ads.m.spend > 0 ? fmtMoney(ads.m.spend) : '$0'}</b>{ads.m.reach > 0 && <span>увидели {fmtNum(ads.m.reach)} {plural(Math.round(ads.m.reach), 'человек', 'человека', 'человек')}</span>}</div>
            <div className="goals">
              {goals.map(({ goal, m }) => {
                const { value, cost } = goalResult(goal, m)
                return (
                  <div key={goal}>
                    <span className="txt"><strong>{GOALS[goal].resultLabel}</strong><span>Потрачено {fmtMoney(m.spend)}</span></span>
                    <span className="cost"><b>{goal === 'reach' ? fmtCompact(value) : fmtNum(value)}</b><small>{!cost ? 'результата нет' : goal === 'reach' ? `${fmtMoney(cost)} за 1000 показов` : `по ${fmtMoney(cost)}`}</small></span>
                  </div>
                )
              })}
            </div>
          </section>
          {camps.length > 0 && (
            <section>
              <Head title="Кампании">{camps.length > 1 && <span>{camps.length}</span>}</Head>
              <RowList items={camps} shown={5}>
                {(c, i) => (
                  <div key={c.id || i} className="row">
                    <span className="txt two"><strong>{c.name}</strong><span>{cap(goalLine(c.goal, c.m).replace(' · ', ', '))}</span></span>
                    <span className="cost"><b>{fmtMoney(c.m.spend)}</b></span>
                  </div>
                )}
              </RowList>
            </section>
          )}
        </>
      )}
    </>
  )
}
