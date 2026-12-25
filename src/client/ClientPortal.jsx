// Кабинет клиента: что агентство делает для него в этом периоде.
//
// Только просмотр. Четыре раздела:
//   Главная   — пакет, срок договора, выполнение плана постов и нормы сторис,
//               ближайшая съёмка, кто ведёт проект;
//   Контент   — посты периода договора с датами и статусами;
//   Съёмки    — впереди и недавние;
//   Реклама   — расход, переписки и цена по его кабинету (если подключён).
//
// Числа те же, что у команды: план постов — planStateRow по карточке
// клиента, норма сторис — замеры бота (stories_daily), период — от дня
// «Договор до». Что клиенту можно прочитать, решает база, а не этот экран.

import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { today as todayIso } from '../lib/tz'
import { planStateRow } from '../lib/postPlan'
import { packageLabel, storiesPlan } from '../lib/packages'
import { GOALS, accountAds, goalResult, goalLine, fmtNum, fmtCompact } from '../lib/adGoals'
import { forgetPushDevice } from '../lib/usePush'
import {
  fetchMyClient, contractPeriod, prevPeriod, nextPeriod, fetchPeriod, fetchShoots, fetchNextShoot, fetchMyAds,
} from '../lib/clientPortal'
import { T, FONT } from '../mobile/ui'
import GlassBackdrop from '../mobile/GlassBackdrop'

const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '')
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const TYPE = { reels: 'Reels', carousel: 'Карусель', post: 'Пост', stories: 'Сторис', story: 'Сторис' }
// Статусы — словами клиента: «идея» и «на проверке» — внутренняя кухня.
const STATUS = {
  idea: ['Запланирован', T.muted],
  in_progress: ['В работе', T.warn],
  review: ['Готовится к выходу', T.warn],
  published: ['Опубликован', T.accentText],
}

const toMs = iso => Date.parse(iso + 'T00:00:00Z')
const addDays = (iso, n) => new Date(toMs(iso) + n * 86400000).toISOString().slice(0, 10)
const dm = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
const dayLong = iso => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`
const dow = iso => DOW[new Date(toMs(iso)).getUTCDay()]
const money = n => '$' + (n || 0).toLocaleString('ru-RU', { maximumFractionDigits: n >= 100 ? 0 : 2 })
const num = n => Math.round(n || 0).toLocaleString('ru-RU')

export default function ClientPortal() {
  const today = todayIso()
  const [client, setClient] = useState(null)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('home')

  useEffect(() => {
    fetchMyClient().then(r => (r.data ? setClient(r.data) : setError(r.error || 'Карточка клиента не найдена')))
  }, [])

  const tabs = [
    ['home', 'Главная'],
    ['content', 'Контент'],
    ['shoots', 'Съёмки'],
    ...(client?.has_ads ? [['ads', 'Реклама']] : []),
  ]

  return (
    <div className="g-app" style={{ background: T.bg, color: T.text, minHeight: '100vh', overflowY: 'auto' }}>
      <GlassBackdrop />
      <div style={{ position: 'relative', maxWidth: 720, margin: '0 auto', padding: '18px 16px 40px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ width: 12, height: 12, borderRadius: 4, flex: 'none', background: client?.color || T.accent }} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', font: `700 22px/1.1 ${FONT}`, ...ellipsis }}>{client?.name || '…'}</span>
            <span style={{ display: 'block', marginTop: 3, color: T.muted, font: `500 12px ${FONT}` }}>Кабинет клиента</span>
          </span>
          <button
            onClick={async () => {
              if (!window.confirm('Выйти из кабинета?')) return
              await forgetPushDevice()
              await supabase.auth.signOut()
            }}
            style={{ minHeight: 36, padding: '0 12px', borderRadius: 10, border: `1px solid ${T.soft}`, background: 'transparent', color: T.text2, font: `600 13px ${FONT}` }}
          >
            Выйти
          </button>
        </header>

        <nav style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
          {tabs.map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              style={{
                flex: '1 0 auto', minHeight: 38, padding: '0 14px', borderRadius: 12, border: 'none',
                background: tab === k ? T.accent : T.chip, color: tab === k ? T.onAccent : T.text2,
                font: `${tab === k ? 700 : 500} 13px ${FONT}`,
              }}
            >
              {cap(label)}
            </button>
          ))}
        </nav>

        {error ? <Card><Muted>{error}</Muted></Card>
          : !client ? <Spinner />
            : tab === 'home' ? <Home client={client} today={today} />
              : tab === 'content' ? <Content client={client} today={today} />
                : tab === 'shoots' ? <Shoots today={today} />
                  : <Ads />}
      </div>
    </div>
  )
}

/* ── Главная ────────────────────────────────────────────────────────────── */

function Home({ client, today }) {
  const period = useMemo(() => contractPeriod(client, today), [client, today])
  const [data, setData] = useState(null)
  const [next, setNext] = useState(undefined)

  useEffect(() => {
    fetchPeriod(period).then(setData)
    fetchNextShoot(today).then(setNext)
  }, [period, today])

  // План постов — тем же счётом, что у команды: с переносом с прошлого
  // периода и авансом.
  const plan = planStateRow(client)
  const norm = storiesPlan(client.package)
  const measured = data?.stories || []
  const storiesHit = measured.filter(r => r.done >= r.plan).length
  const lastDay = addDays(period.endsOn, -1)

  return (
    <>
      <Card>
        <Label>Пакет</Label>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ font: `700 30px/1 ${FONT}` }}>{packageLabel(client.package)}</span>
          {client.contract_end && <Muted>договор до {dayLong(client.contract_end)}</Muted>}
        </div>
        <Muted>Текущий период: {dayLong(period.startsOn)} — {dayLong(lastDay)}</Muted>
      </Card>

      <Card>
        <Label>Посты в этом периоде</Label>
        <Progress done={plan.planDone} total={plan.plan} />
        <Muted>
          {plan.plan
            ? plan.closed
              ? 'План периода выполнен.'
              : `Осталось выпустить ${plan.left}.`
            : 'План постов на период не задан.'}
          {plan.debt > 0 && ` Перенос с прошлого периода: выпущено ${plan.debtDone} из ${plan.debt}.`}
          {plan.extra > 0 && ` Сверх плана: ${plan.extra} — засчитаем в следующий период.`}
        </Muted>
      </Card>

      {norm !== null && (
        <Card>
          <Label>Сторис</Label>
          <div style={{ font: `500 14px/1.5 ${FONT}` }}>Норма пакета — {norm} в день, кроме среды.</div>
          {!data ? <Muted>Загружаем…</Muted>
            : measured.length === 0
              ? <Muted>Замеры в этом периоде ещё не начались.</Muted>
              : (
                <>
                  <Progress done={storiesHit} total={measured.length} unit="дн." />
                  <Muted>Норма выполнена в {storiesHit} из {measured.length} дней, всего вышло {num(measured.reduce((n, r) => n + (r.done || 0), 0))} сторис.</Muted>
                </>
              )}
        </Card>
      )}

      <Card>
        <Label>Ближайшая съёмка</Label>
        {next === undefined ? <Muted>Загружаем…</Muted>
          : next ? <ShootRow s={next} today={today} />
            : <Muted>Пока не назначена — агентство согласует дату с вами.</Muted>}
      </Card>

      {client.team?.length > 0 && (
        <Card>
          <Label>ВАШ ПРОЕКТ ВЕДУТ</Label>
          {client.team.map((p, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {p.avatar_url
                ? <img src={p.avatar_url} alt="" style={{ width: 38, height: 38, borderRadius: 12, objectFit: 'cover', flex: 'none' }} />
                : <span style={{ width: 38, height: 38, borderRadius: 12, flex: 'none', background: T.avatar, display: 'flex', alignItems: 'center', justifyContent: 'center', font: `700 13px ${FONT}` }}>
                    {(p.name || '?').slice(0, 1).toUpperCase()}
                  </span>}
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', font: `600 14px ${FONT}`, ...ellipsis }}>{p.name}</span>
                <span style={{ display: 'block', color: T.muted, font: `500 12px ${FONT}` }}>{cap(p.duty)}</span>
              </span>
            </div>
          ))}
        </Card>
      )}
    </>
  )
}

/* ── Контент ────────────────────────────────────────────────────────────── */

function Content({ client, today }) {
  const current = useMemo(() => contractPeriod(client, today), [client, today])
  const [period, setPeriod] = useState(current)
  const [data, setData] = useState(null)

  useEffect(() => {
    setData(null)
    fetchPeriod(period).then(setData)
  }, [period])

  const byDay = useMemo(() => {
    const m = new Map()
    for (const p of data?.posts || []) {
      if (!m.has(p.publish_date)) m.set(p.publish_date, [])
      m.get(p.publish_date).push(p)
    }
    return [...m.entries()]
  }, [data])

  const published = (data?.posts || []).filter(p => p.status === 'published').length
  const isCurrent = period.startsOn === current.startsOn

  return (
    <>
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <NavBtn label="‹" aria="Предыдущий период" onClick={() => setPeriod(prevPeriod(client, period))} />
          <span style={{ flex: 1, textAlign: 'center' }}>
            <span style={{ display: 'block', font: `600 15px ${FONT}` }}>
              {dayLong(period.startsOn)} — {dayLong(addDays(period.endsOn, -1))}
            </span>
            <span style={{ display: 'block', marginTop: 2, color: T.muted, font: `500 12px ${FONT}` }}>
              {isCurrent ? 'Текущий период' : 'Период договора'}
              {data ? ` · ${data.posts.length} ПУБЛ. · ВЫШЛО ${published}` : ''}
            </span>
          </span>
          <NavBtn label="›" aria="Следующий период" onClick={() => setPeriod(nextPeriod(client, period))} />
        </div>
      </Card>

      {!data ? <Spinner />
        : byDay.length === 0 ? <Card><Muted>В этом периоде публикаций в плане нет.</Muted></Card>
          : byDay.map(([day, posts]) => (
            <Card key={day}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span style={{ font: `700 18px ${FONT}`, color: day === today ? T.accentText : T.text }}>{dm(day)}</span>
                <span style={{ color: T.muted, font: `500 12px ${FONT}` }}>{day === today ? 'Сегодня' : cap(dow(day))}</span>
              </div>
              {posts.map(p => {
                const [label, color] = STATUS[p.status] || [p.status, T.muted]
                return (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', font: `500 14px/1.35 ${FONT}` }}>{p.title || TYPE[p.post_type] || 'Публикация'}</span>
                      <span style={{ display: 'block', marginTop: 2, color: T.muted, font: `500 12px ${FONT}` }}>
                        {TYPE[p.post_type] || p.post_type || ''}
                      </span>
                    </span>
                    {p.ig_permalink
                      ? <a href={p.ig_permalink} target="_blank" rel="noreferrer" style={{ color, textDecoration: 'none', font: `700 12px ${FONT}` }}>{cap(label)} ↗</a>
                      : <span style={{ color, font: `700 12px ${FONT}` }}>{cap(label)}</span>}
                  </div>
                )
              })}
            </Card>
          ))}
    </>
  )
}

/* ── Съёмки ─────────────────────────────────────────────────────────────── */

function Shoots({ today }) {
  const [rows, setRows] = useState(null)

  useEffect(() => {
    fetchShoots(addDays(today, -60), addDays(today, 90)).then(r => setRows(r.data))
  }, [today])

  if (!rows) return <Spinner />
  const ahead = rows.filter(s => s.shoot_date >= today)
  const past = rows.filter(s => s.shoot_date < today).reverse()

  return (
    <>
      <Card>
        <Label>Впереди</Label>
        {ahead.length ? ahead.map(s => <ShootRow key={s.id} s={s} today={today} />)
          : <Muted>Новых съёмок пока не назначено — агентство согласует дату с вами.</Muted>}
      </Card>
      {past.length > 0 && (
        <Card>
          <Label>ПРОШЛИ · 2 МЕСЯЦА</Label>
          {past.map(s => <ShootRow key={s.id} s={s} today={today} past />)}
        </Card>
      )}
    </>
  )
}

function ShootRow({ s, today, past }) {
  const isToday = s.shoot_date === today
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, opacity: past ? 0.7 : 1 }}>
      <span style={{ width: 54, flex: 'none' }}>
        <span style={{ display: 'block', color: isToday ? T.accentText : T.muted, font: `600 12px ${FONT}` }}>
          {isToday ? 'Сегодня' : cap(dow(s.shoot_date))}
        </span>
        <span style={{ display: 'block', font: `700 18px ${FONT}` }}>{dm(s.shoot_date)}</span>
      </span>
      <span style={{ flex: 1, minWidth: 0, font: `400 13.5px/1.4 ${FONT}`, color: T.text2 }}>
        {[(s.time_start || '').slice(0, 5), s.location].filter(Boolean).join(' · ') || 'Время и место уточняются'}
      </span>
    </div>
  )
}

/* ── Реклама ────────────────────────────────────────────────────────────── */

const ADS_PERIODS = [['yesterday', 'Вчера'], ['last_7d', '7 дней'], ['last_30d', '30 дней'], ['this_month', 'Этот месяц']]

function Ads() {
  const [preset, setPreset] = useState('last_7d')
  const [res, setRes] = useState(null)

  useEffect(() => {
    setRes(null)
    fetchMyAds(preset).then(setRes)
  }, [preset])

  // Каждая цель своей метрикой: у трафика клики, у лид-формы лиды, у охвата
  // охват. Раньше клиент видел у трафика «0 переписок» и думал, что реклама
  // не работает.
  const ads = res?.data ? accountAds(res.data.stats, res.data.campaigns) : null
  const m = ads?.m || null
  const campaigns = ads?.camps || []

  return (
    <>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
        {ADS_PERIODS.map(([k, label]) => (
          <button
            key={k}
            onClick={() => setPreset(k)}
            style={{
              flex: '1 0 auto', minHeight: 34, padding: '0 12px', borderRadius: 11, border: 'none',
              background: preset === k ? T.accent : T.chip, color: preset === k ? T.onAccent : T.text2,
              font: `${preset === k ? 700 : 500} 13px ${FONT}`,
            }}
          >
            {cap(label)}
          </button>
        ))}
      </div>

      {!res ? <Spinner />
        : res.error ? <Card><Muted>{res.error}</Muted></Card>
          : !m ? <Card><Muted>За этот период рекламы не было.</Muted></Card>
            : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
                  <Metric value={money(m.spend)} label="Потрачено" accent />
                  {ads.goals.filter(g => g.goal !== 'other').map(({ goal, m: gm }) => {
                    const { value, cost } = goalResult(goal, gm)
                    return [
                      <Metric key={goal} value={goal === 'reach' ? fmtCompact(value) : fmtNum(value)} label={cap(GOALS[goal].resultLabel)} />,
                      <Metric key={goal + '-cost'} value={cost ? money(cost) : '—'} label={cap(GOALS[goal].costLabel)} />,
                    ]
                  })}
                  <Metric value={fmtNum(m.reach)} label="Охват всего" />
                </div>
                {campaigns.length > 0 && (
                  <Card>
                    <Label>Кампании</Label>
                    {campaigns.map((c, i) => (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ flex: 1, minWidth: 0, font: `500 13.5px/1.35 ${FONT}` }}>{c.name}</span>
                        <span style={{ flex: 'none', textAlign: 'right' }}>
                          <span style={{ display: 'block', font: `700 12px ${FONT}` }}>{money(c.m.spend)}</span>
                          <span style={{ display: 'block', color: T.muted, font: `500 12px ${FONT}` }}>
                            {GOALS[c.goal].label} · {goalLine(c.goal, c.m)}
                          </span>
                        </span>
                      </div>
                    ))}
                  </Card>
                )}
              </>
            )}
    </>
  )
}

/* ── Мелкие части ───────────────────────────────────────────────────────── */

function Card({ children }) {
  return (
    <div style={{
      background: T.surface, border: `1px solid ${T.hair}`, borderRadius: 20, padding: 18,
      display: 'flex', flexDirection: 'column', gap: 12,
    }}>
      {children}
    </div>
  )
}

const Label = ({ children }) => <div style={{ color: T.muted, font: `600 12px ${FONT}` }}>{children}</div>
const Muted = ({ children }) => <div style={{ font: `400 13px/1.5 ${FONT}`, color: T.muted }}>{children}</div>

function Progress({ done, total, unit = '' }) {
  const p = total ? Math.min(100, Math.round((done / total) * 100)) : 0
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ font: `700 32px/1 ${FONT}` }}>{done}</span>
        <span style={{ color: T.muted, font: `500 15px ${FONT}` }}>из {total}{unit ? ` ${unit}` : ''}</span>
        <span style={{ marginLeft: 'auto', color: p >= 100 ? T.accentText : T.text2, font: `700 12px ${FONT}` }}>{p}%</span>
      </div>
      <div style={{ marginTop: 10, height: 6, borderRadius: 3, background: T.track, overflow: 'hidden' }}>
        <div style={{ width: `${p}%`, height: '100%', borderRadius: 3, background: T.accent }} />
      </div>
    </div>
  )
}

function Metric({ value, label, accent }) {
  return (
    <div style={{ background: T.surface, border: `1px solid ${T.hair}`, borderRadius: 16, padding: '12px 14px' }}>
      <div style={{ font: `700 22px ${FONT}`, color: accent ? T.accentText : T.text }}>{value}</div>
      <div style={{ marginTop: 2, color: T.muted, font: `500 12px ${FONT}` }}>{label}</div>
    </div>
  )
}

function NavBtn({ label, aria, onClick }) {
  return (
    <button onClick={onClick} aria-label={aria} style={{
      width: 36, height: 36, flex: 'none', borderRadius: 11, border: 'none', background: T.surface2, color: T.text, font: `700 16px ${FONT}`,
    }}>
      {label}
    </button>
  )
}

function Spinner() {
  return <div style={{ padding: 30, display: 'flex', justifyContent: 'center' }}><div className="spinner" style={{ width: 24, height: 24 }} /></div>
}

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
