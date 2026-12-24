// Главная телефона: «Мой день» (24.12.2026).
//
// Отвечает на один вопрос: что сделать сейчас и по какому клиенту. Сверху общий
// показатель за последние 7 дней и цифры сегодняшнего дня, под ними аналитика за
// неделю или месяц. Дальше сторис до 12:00 — кольцо вокруг клиента разбито на
// столько частей, сколько сторис в норме, — выкладка постов на сегодня и съёмки.
//
// Сотрудник видит своих клиентов, владелец всех. Кто сторис не ведёт, у того
// показатели только постов и съёмок. Счёт дня в homeData.js, показателя и
// аналитики в homeStats.js.

import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, ChevronDown, ChevronUp, Camera, Video, Eye, Layers, Info, Play, Check, Calendar } from 'lucide-react'
import { useProfile } from '../lib/useProfile'
import { useTheme } from '../lib/ThemeContext'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import { useHomeData, useMinutes } from './homeData'
import camera from './camera.jpg'
import './home.css'

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const DOW_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']
const DOW_ACC = ['В воскресенье', 'В понедельник', 'Во вторник', 'В среду', 'В четверг', 'В пятницу', 'В субботу']
const BG = '#0B0C0D'
const NOON = 12 * 60
const START = 9 * 60
// Сколько клиентов видно в выкладке сразу, остальные под кнопкой.
const ROWS_SHOWN = 4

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
  const [sheet, setSheet] = useState(null) // id клиента, 'week' или 'index'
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
      <svg className="nh-defs" aria-hidden="true"><defs>
        <linearGradient id="nh-gold" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#F9CB71" /><stop offset="1" stopColor="#8A6428" /></linearGradient>
        <linearGradient id="nh-area" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#E5B256" stopOpacity=".62" /><stop offset="1" stopColor="#E5B256" stopOpacity="0" /></linearGradient>
      </defs></svg>
      <header className="nh-top">
        <div>
          <h1>{first ? <>Привет, <em>{first}!</em></> : 'Привет!'}</h1>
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
          <Hero {...props} openWeek={() => setSheet('week')} openIndex={() => setSheet('index')} />
          <Analytics d={d} />
          {d.stories.length > 0 && !d.dayOff && <Stories {...props} open={setSheet} />}
          <Posts {...props} open={setSheet} openWeek={() => setSheet('week')} />
          <Shoots {...props} />
        </>
      )}

      {sheet === 'week' && d && <Week d={d} onClose={close} open={setSheet} />}
      {sheet === 'index' && d && <IndexInfo index={d.stats.index} onClose={close} />}
      {sheet && d?.clientOf.get(sheet) && <ClientDay {...props} client={d.clientOf.get(sheet)} onClose={close} />}
    </div>
  )
}

/* ───────────────────────────── Показатели ───────────────────────────── */

function Hero({ d, live, navigate, can, openWeek, openIndex }) {
  // Пока Instagram не ответил, «вышло 0» было бы неправдой.
  const blind = !live.data && (live.loading || live.error)
  const { index } = d.stats
  const up = index?.delta > 0
  return (
    <section className="nh-card nh-hero">
      <button className="top" onClick={openIndex} aria-label={index ? `Общий показатель ${index.value}%, как он считается` : 'Как считается общий показатель'}>
        {index?.points.length > 1 && <Chart values={index.points} />}
        <span className="cap">Общий показатель<Info size={14} strokeWidth={1.6} /></span>
        <span className="big">
          <b>{index ? `${index.value}%` : '–'}</b>
          {Boolean(index?.delta) && <i className={up ? 'up' : ''}>{up ? <ChevronUp size={13} strokeWidth={2.4} /> : <ChevronDown size={13} strokeWidth={2.4} />}{up ? '+' : '−'}{Math.abs(index.delta)}%</i>}
        </span>
        <span className="sub">{index ? 'Эффективность за 7 дней' : 'Появится, когда накопятся данные'}</span>
      </button>
      <div className="strip">
        <p>{d.dayOff ? 'Сегодня выходной' : 'Сегодня'}</p>
        <div>
        {d.stories.length > 0 && !d.dayOff && <Mini icon={Eye} label="Сторис" value={d.storiesKnown ? d.storiesDone : '–'} of={d.storiesPlan} />}
        <Mini icon={Layers} label={d.dayOff ? 'Посты завтра' : 'Посты'} value={d.dayOff ? d.totals[1] : blind ? '–' : d.postsDone} of={d.dayOff ? null : d.postsDue} onClick={openWeek} />
        <Mini icon={Video} label="Съёмки" value={d.shootsToday} onClick={can('shoots') ? () => navigate('/shoots') : undefined} />
        </div>
      </div>
    </section>
  )
}

function Mini({ icon: Icon, label, value, of, onClick }) {
  const Tag = onClick ? 'button' : 'div'
  return <Tag className="mini" onClick={onClick}><Icon size={21} strokeWidth={1.5} /><span>{label}<b>{value}{of != null && <small> / {of}</small>}</b></span></Tag>
}

// Плавная линия без выбросов: между двумя точками она не выходит за их высоту.
function smooth(p) {
  const slope = i => (p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x)
  const m = p.map((_, i) => {
    if (i === 0) return slope(0)
    if (i === p.length - 1) return slope(i - 1)
    const [a, b] = [slope(i - 1), slope(i)]
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  })
  return p.slice(1).reduce((s, q, i) => {
    const o = p[i]
    const h = (q.x - o.x) / 3
    return `${s}C${o.x + h} ${o.y + m[i] * h} ${q.x - h} ${q.y - m[i + 1] * h} ${q.x} ${q.y}`
  }, `M${p[0].x} ${p[0].y}`)
}

// Показатель за последние две недели. Шкала не уже 30 пунктов, чтобы разница в
// один процент не выглядела обвалом, а низкий показатель не рисовался у потолка.
function Chart({ values }) {
  const low = Math.max(0, Math.min(Math.min(...values) - 10, 70))
  const top = Math.min(100, Math.max(...values, low + 30))
  const p = values.map((v, i) => ({ x: (i / (values.length - 1)) * 100, y: 6 + (1 - (v - low) / (top - low)) * 74 }))
  const line = smooth(p)
  return (
    <span className="chart" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d={`${line}V100H0Z`} fill="url(#nh-area)" />
        {p.slice(1).map(q => <path key={q.x} d={`M${q.x} ${q.y}V100`} className="v" />)}
        <path d={line} className="l" />
      </svg>
      <i style={{ top: `${p[p.length - 1].y}%` }} />
    </span>
  )
}

const PERIODS = { week: 'Неделя', month: 'Месяц' }

function Analytics({ d }) {
  const [period, setPeriod] = useState('week')
  const { stories, posts, shoots } = d.stats.periods[period]
  return (
    <section>
      <div className="nh-head">
        <h2>Аналитика</h2>
        <label className="nh-chip">
          <Calendar size={15} strokeWidth={1.7} />{PERIODS[period]}<ChevronDown size={15} strokeWidth={1.9} />
          <select value={period} onChange={e => setPeriod(e.target.value)} aria-label="Период аналитики">
            {Object.entries(PERIODS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
      </div>
      <div className="nh-stats">
        {d.stories.length > 0 && <Stat label="Сторис" {...stories}><Bars values={stories.days} /></Stat>}
        <Stat label="Посты" {...posts}><Curve values={posts.days} /></Stat>
        <Stat label="Съёмки" {...shoots}><Curve values={shoots.days} step /></Stat>
      </div>
    </section>
  )
}

function Stat({ label, done, plan, children }) {
  const counted = plan === undefined || plan > 0
  return (
    <div className="nh-card nh-stat">
      <span>{label}</span>
      {plan > 0 && done >= plan && <em aria-label="Норма закрыта"><Check size={12} strokeWidth={3} /></em>}
      <b>{counted ? done : '–'}{plan > 0 && <small> из {plan}</small>}</b>
      {children}
    </div>
  )
}

// Столбик на день: какая доля нормы сторис вышла. В среду нормы нет.
function Bars({ values }) {
  const W = 100 / values.length
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      {values.map((v, i) => {
        const h = 2 + v * 38
        return <rect key={i} x={i * W + W * 0.16} y={40 - h} width={W * 0.68} height={h} fill={v ? 'url(#nh-gold)' : '#3A342B'} />
      })}
    </svg>
  )
}

// Прошедшие дни: посты плавной линией, съёмки ступенями.
function Curve({ values, step }) {
  const top = Math.max(...values, 1)
  const w = 100 / values.length
  const y = v => 37 - (v / top) * 33
  const line = step
    ? values.map((v, i) => `${i ? 'V' : 'M0 '}${y(v)}H${(i + 1) * w}`).join('')
    : smooth(values.map((v, i) => ({ x: (i / (values.length - 1)) * 100, y: y(v) })))
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <path d={`${line}V40H0Z`} fill="url(#nh-area)" opacity=".6" />
      <path d={line} className="l" />
    </svg>
  )
}

/* ─────────────────────────────── Сторис ─────────────────────────────── */

function storiesLine(d, live, minutes) {
  if (!d.storiesKnown) return live.loading ? 'Считаем' : null
  if (!d.storiesLeft) return <>Норма закрыта<i className="nh-ok"><Check size={12} strokeWidth={3} /></i></>
  if (minutes < START) return 'Считаем с 9:00'
  return minutes < NOON ? `Ещё ${d.storiesLeft}, осталось ${span(NOON - minutes)}` : `Не хватает ${d.storiesLeft}`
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
            <span>{!s.linked ? 'Не подключён' : s.done === null ? (live.loading ? 'Считаем' : 'Нет ответа') : s.done >= s.plan ? 'Готово' : `${s.done} из ${s.plan}`}</span>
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

// Сколько постов до конца периода. Дата — та же, что «Договор до» в карточке.
const periodEnd = p => `${p.plan.endsOn.slice(8)}.${p.plan.endsOn.slice(5, 7)}`
function why(p) {
  if (p.silent && p.rest) return 'Instagram не ответил'
  return p.togo ? `Ещё ${nPosts(p.togo)} до ${periodEnd(p)}` : 'План периода закрыт'
}

function nextPosts(d) {
  const i = d.totals.findIndex((n, k) => k > 0 && n > 0)
  if (i < 0) return 'На неделю вперёд постов нет'
  return `${i === 1 ? 'Завтра' : DOW_ACC[dowOf(d.week[i])]} ${nPosts(d.totals[i])}`
}

// Первыми идут те, у кого обязательных дней уже не хватает (порядок в homeData).
// Видны четверо, остальные под кнопкой. Счёт справа открывает неделю.
function Posts({ d, live, reload, open, openWeek }) {
  const [all, setAll] = useState(false)
  // Пока Instagram не ответил, «вышло 0» было бы неправдой.
  const blind = !live.data && (live.loading || live.error)
  const shown = all ? d.posts : d.posts.slice(0, ROWS_SHOWN)
  const hidden = d.posts.length - ROWS_SHOWN
  const count = !d.postsDue ? 'Неделя' : blind && live.loading ? 'Считаем' : d.postsLeft ? `Ещё ${nPosts(d.postsLeft)}` : 'Все вышли'
  return (
    <section>
      <div className="nh-head"><h2>Выкладка сегодня</h2><button className="nh-side" onClick={openWeek} aria-label={`${count}, посты на неделю`}>{count}</button></div>
      {blind && live.error && (
        <p className="nh-lead">Instagram не ответил, вышедшие сегодня посты могут быть не видны. <button className="nh-more" onClick={reload}>Повторить</button></p>
      )}
      {d.posts.length === 0 && <div className="nh-card nh-note">{d.dayOff ? 'В среду посты не выкладываем.' : 'Сегодня выкладывать нечего.'} {nextPosts(d)}.</div>}
      {d.posts.length > 0 && (
        <div className="nh-card nh-list">
          {shown.map(p => <PostRow key={p.client.id} p={p} d={d} onClick={() => open(p.client.id)} />)}
          {hidden > 0 && (
            <button className="more" aria-expanded={all} onClick={() => setAll(v => !v)}>
              {all ? 'Свернуть' : `Остальные: ${hidden}`}
              <ChevronDown size={16} strokeWidth={1.8} style={all ? { transform: 'rotate(180deg)' } : undefined} />
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function PostRow({ p, d, onClick }) {
  return (
    <button className="row" onClick={onClick}>
      <Avatar name={p.client.name} src={d.ig[p.client.id]?.avatar} />
      <span className="txt"><strong>{p.client.name}</strong><span><Calendar size={13} strokeWidth={1.6} />{why(p)}</span></span>
      {p.rest > 0
        ? <span className="pill">{nPosts(p.rest)}</span>
        : <span className="out"><Check size={15} strokeWidth={2} />{p.done > 1 ? 'Вышли' : 'Вышел'}</span>}
      <ChevronRight className="go" size={18} strokeWidth={1.7} />
    </button>
  )
}

/* ─────────────────────────────── Съёмки ─────────────────────────────── */

function Shoots({ d, navigate, can }) {
  const now = d.shoots.filter(s => s.shoot_date === d.today)
  // Сегодня съёмок нет — показываем ближайшую, чтобы она не стала сюрпризом.
  const [first, ...others] = now.length ? now : d.shoots.slice(0, 1)
  const when = iso => (iso === d.today ? 'Сегодня' : iso === addDaysIso(d.today, 1) ? 'Завтра' : `${DOW_FULL[dowOf(iso)]}, ${dayMonth(iso)}`)
  const need = d.needShoot
  if (!first && !need.length) return null
  const go = s => { if (can('shoots')) navigate(`/shoots?date=${s.shoot_date}`) }
  const name = s => d.clientOf.get(s.client_id)?.name || 'Клиент в архиве'
  const place = s => [d.people.get(s.operator_id) || 'Оператор не назначен', s.location].filter(Boolean).join(', ')
  return (
    <section>
      <div className="nh-head"><h2>Съёмки</h2><span>{d.shoots.length ? `${nShoots(d.shoots.length)} за неделю` : ''}</span></div>
      <div className="nh-shoots">
        {first && (
          <button className="nh-card nh-next" onClick={() => go(first)}>
            <img src={camera} alt="" />
            <span className="in">
              <small><Calendar size={14} strokeWidth={1.6} />{when(first.shoot_date)}</small>
              <b>{hm(first.time_start) || 'Без времени'}</b>
              <span className="txt"><strong>{name(first)}</strong><span>{place(first)}</span></span>
            </span>
          </button>
        )}
        {others.map(s => (
          <button key={s.id} className="nh-card nh-shoot" onClick={() => go(s)}>
            <span className="t">{hm(s.time_start) || '–:–'}</span>
            <span className="txt"><strong>{name(s)}</strong><span>{place(s)}</span></span>
            <ChevronRight size={18} strokeWidth={1.7} />
          </button>
        ))}
        {need.length > 0 && (
          <button className="nh-card nh-shoot dash" onClick={() => { if (can('shoots')) navigate('/shoots?new=1') }}>
            <Camera size={22} strokeWidth={1.5} />
            <span className="txt"><strong>Пора снимать: {need.length}</strong><span>{need.map(c => c.name).join(', ')}</span></span>
            {can('shoots') && <ChevronRight size={18} strokeWidth={1.7} />}
          </button>
        )}
      </div>
    </section>
  )
}

/* ─────────────────────────────── Шторки ─────────────────────────────── */

// Из чего сложился общий показатель.
function IndexInfo({ index, onClose }) {
  const short = iso => `${iso.slice(8)}.${iso.slice(5, 7)}`
  const row = (name, { done, plan }) => plan > 0 && (
    <div className="nh-line"><span>{name}</span><b>{done} из {plan}, {Math.round((done / plan) * 100)}%</b></div>
  )
  return (
    <HomeSheet title="Общий показатель" onClose={onClose}>
      {index && (
        <>
          <div className="nh-line"><span>За 7 дней, {short(index.from)}–{short(index.to)}</span><b className="hot">{index.value}%</b></div>
          {row('Сторис до 12:00', index.stories)}
          {row('Посты', index.posts)}
          {index.before !== null && <div className="nh-line"><span>Неделей раньше</span><b>{index.before}%</b></div>}
        </>
      )}
      <p className="nh-lead">Это среднее двух процентов: сколько сторис вышло от нормы и сколько постов вышло от обязательных дней. Сегодняшний день не входит, лишнее сверх нормы не засчитывается. С KPI в профиле цифра не совпадает: там свои правила.</p>
    </HomeSheet>
  )
}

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
      {p && <div className="nh-line"><span>До конца периода, {periodEnd(p)}</span><b>{p.togo ? nPosts(p.togo) : 'План закрыт'}</b></div>}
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
