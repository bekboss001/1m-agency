// Главная телефона: «Мой день» (24.12.2026).
//
// Отвечает на один вопрос: что сделать сейчас и по какому клиенту. Сверху три
// показателя дня, под ними сторис до 12:00 — кольцо вокруг клиента разбито на
// столько частей, сколько сторис в норме. Дальше список срочных выкладок и съёмки.
// Статистики месяца здесь нет: она в профиле.
//
// Сотрудник видит своих клиентов, владелец всех. Кто сторис не ведёт, у того
// вместо них показатели постов и съёмок. Счёт в homeData.js.

import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, ChevronDown, Camera, Play, Check, CalendarDays } from 'lucide-react'
import { useProfile } from '../lib/useProfile'
import { useTheme } from '../lib/ThemeContext'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import { useHomeData, useMinutes } from './homeData'
import './home.css'

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const DOW_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']
const DOW_ACC = ['В воскресенье', 'В понедельник', 'Во вторник', 'В среду', 'В четверг', 'В пятницу', 'В субботу']
const BG = '#2A2725'
const NOON = 12 * 60
const START = 9 * 60
// Больше строк — под кнопкой.
const ROWS_SHOWN = 8

function plural(n, one, few, many) {
  const a = Math.abs(n)
  if (a % 10 === 1 && a % 100 !== 11) return one
  if (a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 12 || a % 100 > 14)) return few
  return many
}
const nPosts = n => `${n} ${plural(n, 'пост', 'поста', 'постов')}`
const nShoots = n => `${n} ${plural(n, 'съёмка', 'съёмки', 'съёмок')}`
const hm = t => (t || '').slice(0, 5)
const dayOf = iso => Number(iso.slice(8, 10))
const dayMonth = iso => `${dayOf(iso)} ${MONTHS_GEN[Number(iso.slice(5, 7)) - 1]}`
const clock = ms => new Date(ms + 5 * 3600e3).toISOString().slice(11, 16)
const letter = name => ((name || '').replace(/^[^\p{L}\p{N}]+/u, '')[0] || '·').toUpperCase()
function span(min) {
  const h = Math.floor(min / 60)
  const m = min % 60
  return [h && `${h} ч`, m && `${m} мин`].filter(Boolean).join(' ')
}

export default function MobileHome() {
  const navigate = useNavigate()
  const { profile, can } = useProfile()
  const { theme } = useTheme()
  const { data: d, error, live, reload } = useHomeData(profile)
  const minutes = useMinutes()
  const isAdmin = profile?.role === 'admin'
  const [sheet, setSheet] = useState(null) // id клиента или 'week'
  const close = useCallback(() => setSheet(null), [])

  // Полоса с часами продолжает экран, на других экранах цвет прежний.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    const id = setTimeout(() => { meta.content = BG }, 0)
    return () => { clearTimeout(id); meta.content = theme === 'light' ? '#EEF0F4' : '#08090B' }
  }, [theme])

  const today = d?.today || todayIso()
  const first = (profile?.full_name || '').trim().split(/\s+/)[0]
  const props = { d, live, minutes, reload, navigate, can }

  return (
    <div className="nh">
      <header className="nh-top">
        <div>
          <h1>{first ? `Привет, ${first}!` : 'Привет!'}</h1>
          <p>{DOW_FULL[dowOf(today)]}, {dayMonth(today)}</p>
        </div>
        <button className="nh-me" aria-label="Мой профиль" onClick={() => navigate('/profile')}>
          <Avatar name={profile?.full_name || profile?.email} src={d?.me?.avatar_url} />
        </button>
      </header>
      <InstallHint />

      {error && <div className="nh-card nh-note">Не удалось загрузить данные. <button className="nh-more" onClick={reload}>Повторить</button></div>}
      {!d && !error && <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /><i /></div>}
      {d && d.clients.length === 0 && (
        <div className="nh-card nh-note">
          {isAdmin ? 'Активных клиентов пока нет.' : 'За вами пока не закреплён ни один клиент. Это делает владелец в карточке клиента.'}
        </div>
      )}
      {d && d.clients.length > 0 && (
        <>
          <Stats {...props} openWeek={() => setSheet('week')} />
          {d.stories.length > 0 && !d.dayOff && <Stories {...props} open={setSheet} />}
          <Posts {...props} open={setSheet} />
          <Shoots {...props} />
        </>
      )}

      {sheet === 'week' && d && <Week d={d} onClose={close} open={setSheet} />}
      {sheet && sheet !== 'week' && d?.clientOf.get(sheet) && <ClientDay {...props} client={d.clientOf.get(sheet)} onClose={close} />}
    </div>
  )
}

/* ───────────────────────────── Показатели ───────────────────────────── */

function Stats({ d, live, minutes, navigate, can, openWeek }) {
  const blind = !live.data && (live.loading || live.error)
  const next = d.shoots[0]
  const shootToday = d.shootsByDay[0]
  return (
    <section>
      <div className="nh-head">
        <h2>{d.dayOff ? 'Сегодня выходной' : 'Сегодня'}</h2>
        <button className="nh-chip" onClick={openWeek}><CalendarDays size={15} strokeWidth={1.7} />Неделя</button>
      </div>
      <div className="nh-stats">
        {d.stories.length > 0 && !d.dayOff && (
          <Stat label={minutes < NOON ? 'Сторис до 12:00' : 'Сторис'} value={d.storiesKnown ? d.storiesDone : '–'} unit={`из ${d.storiesPlan}`}>
            <Bars values={d.stories.map(s => (s.done || 0) / s.plan)} />
          </Stat>
        )}
        <Stat label={d.dayOff ? 'Посты завтра' : 'Посты сегодня'} onClick={openWeek}
          value={d.dayOff ? d.totals[1] : blind ? d.postsDue : d.postsDone} unit={d.dayOff ? '' : blind ? 'нужно' : `из ${d.postsDue}`}>
          <Curve values={d.totals} />
        </Stat>
        <Stat label={shootToday ? 'Съёмки сегодня' : 'Ближайшая съёмка'} onClick={can('shoots') ? () => navigate('/shoots') : undefined}
          value={shootToday || (next ? dayOf(next.shoot_date) : 'нет')} unit={shootToday ? '' : next ? MONTHS_GEN[Number(next.shoot_date.slice(5, 7)) - 1] : ''}>
          <Curve values={d.shootsByDay} step />
        </Stat>
      </div>
    </section>
  )
}

function Stat({ label, value, unit, onClick, children }) {
  const Tag = onClick ? 'button' : 'div'
  return <Tag className="nh-card nh-stat" onClick={onClick}><span>{label}</span><b>{value}{unit && <small>{unit}</small>}</b>{children}</Tag>
}

// Столбик на каждого клиента: какая доля нормы сторис вышла.
function Bars({ values }) {
  const W = 100 / values.length
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      {values.map((v, i) => {
        const h = 3 + Math.min(1, v) * 35
        return <rect key={i} x={i * W + W * 0.18} y={40 - h} width={W * 0.64} height={h} fill="url(#nh-gold)" />
      })}
      <Gold />
    </svg>
  )
}

// Семь дней начиная с сегодня: посты плавной линией, съёмки ступенями.
function Curve({ values, step }) {
  const top = Math.max(...values, 1)
  const y = v => 36 - (v / top) * 30
  const x = i => (i / (values.length - 1)) * 100
  const w = 100 / values.length
  const line = step
    ? values.map((v, i) => `${i ? 'V' : 'M0 '}${y(v)}H${(i + 1) * w}`).join('')
    : values.slice(1).reduce((s, v, i) => { const c = (x(i) + x(i + 1)) / 2; return `${s}C${c} ${y(values[i])} ${c} ${y(v)} ${x(i + 1)} ${y(v)}` }, `M0 ${y(values[0])}`)
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <Gold />
      <path d={`${line}V40H0Z`} fill="url(#nh-gold)" opacity=".32" />
      <path d={line} fill="none" stroke="#EBC678" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const Gold = () => <defs><linearGradient id="nh-gold" x1="0" y1="0" x2="0" y2="40" gradientUnits="userSpaceOnUse"><stop stopColor="#EBC678" /><stop offset="1" stopColor="#EBC678" stopOpacity=".12" /></linearGradient></defs>

/* ─────────────────────────────── Сторис ─────────────────────────────── */

function storiesLine(d, live, minutes) {
  if (!d.storiesKnown) return live.loading ? 'считаем' : null
  if (!d.storiesLeft) return 'норма закрыта'
  if (minutes < START) return 'считаем с 9:00'
  return minutes < NOON ? `ещё ${d.storiesLeft}, осталось ${span(NOON - minutes)}` : `не хватает ${d.storiesLeft}`
}

function Stories({ d, live, minutes, reload, open }) {
  const line = storiesLine(d, live, minutes)
  return (
    <section>
      <div className="nh-head">
        <h2>Сторис</h2>
        {line ? <span>{line}</span> : <button className="nh-more" onClick={reload}>Instagram не ответил, повторить</button>}
      </div>
      <div className="nh-rings">
        {d.stories.map(s => (
          <button key={s.client.id} onClick={() => open(s.client.id)}>
            <Ring total={s.plan} done={s.done || 0} pending={s.done === null && live.loading && s.linked}>
              <Avatar name={s.client.name} src={d.ig[s.client.id]?.avatar} />
            </Ring>
            <b>{s.client.name}</b>
            <span>{!s.linked ? 'не подключён' : s.done === null ? (live.loading ? 'считаем' : 'нет ответа') : s.done >= s.plan ? 'готово' : `${s.done} из ${s.plan}`}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

// Кольцо из частей: сколько частей закрашено, столько сторис вышло.
function Ring({ total, done, pending, children }) {
  const R = 31
  const L = 2 * Math.PI * R
  const gap = total > 1 ? 7 : 0
  const len = L / total - gap
  return (
    <span className={`nh-ring${pending ? ' wait' : ''}`}>
      <svg viewBox="0 0 68 68" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <circle key={i} cx="34" cy="34" r={R} className={i < done ? 'on' : ''} strokeDasharray={`${len} ${L - len}`}
            transform={`rotate(${-90 + (360 / total) * i + (gap ? 6.5 : 0)} 34 34)`} />
        ))}
      </svg>
      {children}
    </span>
  )
}

// Картинка по временной ссылке: не открылась — остаётся то, что под ней.
function Img({ src, className }) {
  const [broken, setBroken] = useState(null)
  if (!src || broken === src) return null
  return <img className={className} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(src)} />
}
const Avatar = ({ name, src }) => <span className="nh-ava">{letter(name)}<Img src={src} /></span>

/* ─────────────────────────── Посты сегодня ──────────────────────────── */

function why(p, today) {
  const { plan } = p
  if (p.silent && p.rest) return 'Instagram не ответил'
  if (!p.due) return 'Вне графика'
  if (!plan.tight) return 'По графику'
  if (plan.lastDay === today) return 'Последний день периода'
  if (plan.left === plan.workdays) return `Каждый день до ${plan.lastDay.slice(8)}.${plan.lastDay.slice(5, 7)}`
  return `${nPosts(plan.left)} за ${plan.workdays} ${plural(plan.workdays, 'день', 'дня', 'дней')}`
}

function nextPosts(d) {
  const i = d.totals.findIndex((n, k) => k > 0 && n > 0)
  if (i < 0) return 'На неделю вперёд постов нет'
  return `${i === 1 ? 'Завтра' : DOW_ACC[dowOf(d.week[i])]} ${nPosts(d.totals[i])}`
}

// Сначала список срочного: у кого обязательных дней уже не хватает. Остальные на
// сегодня и уже вышедшие убраны под кнопку, чтобы срочное не терялось среди них.
function Posts({ d, live, reload, open }) {
  const [all, setAll] = useState(false)
  // Пока Instagram не ответил, «вышло 0» было бы неправдой.
  const blind = !live.data && (live.loading || live.error)
  const urgent = d.posts.filter(p => p.rest > 0 && p.plan.tight)
  const short = (urgent.length ? urgent : d.posts).slice(0, ROWS_SHOWN)
  const shown = all ? d.posts : short
  const hidden = d.posts.length - short.length
  const left = urgent.length ? urgent.reduce((n, p) => n + p.rest, 0) : d.postsLeft
  const count = !d.postsDue ? '' : blind && live.loading ? 'считаем' : left ? nPosts(left) : 'все вышли'
  return (
    <section>
      <div className="nh-head"><h2>{urgent.length ? 'Срочно выложить' : 'Посты сегодня'}</h2><span>{count}</span></div>
      {blind && live.error && (
        <p className="nh-lead">Instagram не ответил, вышедшие сегодня посты могут быть не видны. <button className="nh-more" onClick={reload}>Повторить</button></p>
      )}
      {d.posts.length === 0 && <div className="nh-card nh-note">{d.dayOff ? 'В среду посты не выкладываем.' : 'Сегодня выкладывать нечего.'} {nextPosts(d)}.</div>}
      {d.posts.length > 0 && (
        <div className="nh-card nh-list">
          {shown.map(p => <PostRow key={p.client.id} p={p} d={d} onClick={() => open(p.client.id)} />)}
          {hidden > 0 && (
            <button className="more" aria-expanded={all} onClick={() => setAll(v => !v)}>
              {all ? 'Свернуть' : urgent.length ? `Остальные на сегодня: ${hidden}` : `Показать ещё ${hidden}`}
              <ChevronDown size={16} strokeWidth={1.8} style={all ? { transform: 'rotate(180deg)' } : undefined} />
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function PostRow({ p, d, onClick }) {
  const late = p.plan.tight && p.rest > 0
  return (
    <button className="row" onClick={onClick}>
      <Avatar name={p.client.name} src={d.ig[p.client.id]?.avatar} />
      <span className="txt"><strong>{p.client.name}</strong><span>{why(p, d.today)}</span></span>
      {p.rest > 0
        ? <span className={`pill${late ? ' hot' : ''}`}>{nPosts(p.rest)}</span>
        : <span className="out"><Check size={15} strokeWidth={2} />{p.done > 1 ? 'Вышли' : 'Вышел'}</span>}
    </button>
  )
}

/* ─────────────────────────────── Съёмки ─────────────────────────────── */

function Shoots({ d, navigate, can }) {
  const now = d.shoots.filter(s => s.shoot_date === d.today)
  // Сегодня съёмок нет — показываем ближайшую, чтобы она не стала сюрпризом.
  const list = now.length ? now : d.shoots.slice(0, 1)
  const when = iso => (iso === d.today ? 'сегодня' : iso === addDaysIso(d.today, 1) ? 'завтра' : `${DOW[dowOf(iso)]}, ${dayOf(iso)}`)
  const need = d.needShoot
  if (!list.length && !need.length) return null
  return (
    <section>
      <div className="nh-head"><h2>Съёмки</h2><span>{d.shoots.length ? `${nShoots(d.shoots.length)} за неделю` : ''}</span></div>
      <div className="nh-shoots">
        {list.map(s => (
          <button key={s.id} className="nh-card nh-shoot" onClick={() => { if (can('shoots')) navigate(`/shoots?date=${s.shoot_date}`) }}>
            <span className="t"><small>{when(s.shoot_date)}</small>{hm(s.time_start) || '–:–'}</span>
            <span className="txt">
              <strong>{d.clientOf.get(s.client_id)?.name || 'Клиент в архиве'}</strong>
              <span>{[d.people.get(s.operator_id) || 'Оператор не назначен', s.location].filter(Boolean).join(', ')}</span>
            </span>
          </button>
        ))}
        {need.length > 0 && (
          <button className="nh-card nh-shoot dash" onClick={() => { if (can('shoots')) navigate('/shoots?new=1') }}>
            <Camera size={22} strokeWidth={1.5} />
            <span className="txt"><strong>Пора снимать: {need.length}</strong><span>{need.map(c => c.name).join(', ')}</span></span>
            {can('shoots') && <ChevronRight size={16} strokeWidth={1.8} />}
          </button>
        )}
      </div>
    </section>
  )
}

/* ─────────────────────────────── Шторки ─────────────────────────────── */

// День одного клиента: что вышло сегодня и чего не хватает.
function ClientDay({ d, live, minutes, client, onClose, navigate }) {
  const s = d.stories.find(x => x.client.id === client.id)
  const p = d.posts.find(x => x.client.id === client.id)
  const rest = !s || s.done === null ? null : Math.max(0, s.plan - s.done)
  const items = d.ig[client.id]?.posts || []
  return (
    <HomeSheet title={client.name} onClose={onClose}>
      {s && !d.dayOff && (
        <>
          <div className="nh-line"><span>Сторис</span><b>{!s.linked ? 'Instagram не подключён' : rest === null ? (live.loading ? 'Считаем' : 'Instagram не ответил')
            : rest === 0 ? `${s.done} из ${s.plan}, норма закрыта` : `${s.done} из ${s.plan}, ${minutes < NOON ? 'нужно ещё' : 'не хватает'} ${rest}`}</b></div>
          <Reel items={s.items} />
        </>
      )}
      <div className="nh-line"><span>Посты</span><b className={p?.plan.tight && p.rest ? 'hot' : ''}>{!p ? 'Сегодня не нужны' : p.rest ? `Сегодня ещё ${p.rest}` : p.done > 1 ? 'Вышли' : 'Вышел'}</b></div>
      {p && p.due > 0 && p.plan.tight && <p className="nh-lead">До {dayMonth(p.plan.lastDay)} нужно {nPosts(p.plan.left)}, рабочих дней {p.plan.workdays}.</p>}
      <Reel items={items} />
      <button className="nh-cta" onClick={() => navigate(`/client/${client.id}`)}>Карточка клиента</button>
    </HomeSheet>
  )
}

function Reel({ items }) {
  if (!items.length) return null
  return (
    <div className="nh-reel">
      {items.map(m => (
        <a key={m.id} href={m.permalink || undefined} target="_blank" rel="noreferrer" aria-label={`Вышло в ${clock(m.ms)}, открыть в Instagram`}>
          <Play size={16} strokeWidth={1.6} /><Img src={m.image} /><span>{clock(m.ms)}</span>
        </a>
      ))}
    </div>
  )
}

function Week({ d, onClose, open }) {
  return (
    <HomeSheet title="Посты на неделю" onClose={onClose}>
      <div className="nh-week">
        <div className="r h"><span />{d.week.map((iso, i) => <span key={iso} className={i ? '' : 'now'}>{DOW[dowOf(iso)]}<b>{dayOf(iso)}</b></span>)}</div>
        <div className="rows">
          {d.weekRows.map(p => (
            <button className="r" key={p.client.id} onClick={() => open(p.client.id)}>
              <strong>{p.client.name}</strong>
              {d.week.map((iso, i) => {
                const day = p.plan.days[iso]
                const out = i === 0 && p.done > 0 && !p.rest
                return <span key={iso}>{out ? <i className="out"><Check size={14} strokeWidth={2.4} /></i> : day ? <i className={day.extra ? 'x' : ''}>{i ? day.n : p.rest}</i> : null}</span>
              })}
            </button>
          ))}
          {d.weekRows.length === 0 && <p className="nh-lead">На неделю вперёд постов нет.</p>}
        </div>
        <div className="r f"><span>Всего</span>{d.totals.map((n, i) => <span key={i}>{n || ''}</span>)}</div>
      </div>
      <p className="nh-key"><span><i />по графику</span><span><i className="x" />добавлено, чтобы закрыть период</span></p>
    </HomeSheet>
  )
}
