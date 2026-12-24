// Главная телефона: «Мой день» (24.12.2026).
//
// Отвечает на один вопрос: что сделать сейчас и по какому клиенту. Сверху одна
// панель с тремя цифрами сегодняшнего дня. Дальше сторис до 12:00 — кольцо вокруг
// клиента разбито на столько частей, сколько сторис в норме, — выкладка постов на
// сегодня и съёмки. Статистики за неделю и месяц здесь нет: она в профиле.
//
// Сотрудник видит своих клиентов, владелец всех. Кто сторис не ведёт, у того
// только посты и съёмки. Счёт в homeData.js.

import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, ChevronDown, Camera, Play, Check, Calendar, Palette } from 'lucide-react'
import { useProfile } from '../lib/useProfile'
import { useTheme } from '../lib/ThemeContext'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import { useHomeData, useMinutes } from './homeData'
import HomeBackdrop from './HomeBackdrop'
import HomeThemes, { SKINS } from './HomeThemes'
import './home.css'

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const DOW_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']
const DOW_ACC = ['В воскресенье', 'В понедельник', 'Во вторник', 'В среду', 'В четверг', 'В пятницу', 'В субботу']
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
  const { theme, skin } = useTheme()
  const { data: d, error, live, reload } = useHomeData(profile)
  const minutes = useMinutes()
  const isAdmin = profile?.role === 'admin'
  const [sheet, setSheet] = useState(null) // id клиента, 'week' или 'themes'
  const close = useCallback(() => setSheet(null), [])

  // Полоса с часами продолжает экран, на других экранах цвет прежний.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    const id = setTimeout(() => { meta.content = SKINS[skin].top }, 0)
    return () => { clearTimeout(id); meta.content = theme === 'light' ? '#EEF0F4' : '#08090B' }
  }, [theme, skin])

  const today = d?.today || todayIso()
  const first = (profile?.full_name || '').trim().split(/\s+/)[0]
  const props = { d, live, minutes, reload, navigate, can }

  return (
    <div className="nh">
      <HomeBackdrop skin={skin} src={SKINS[skin].bg} />
      <header className="nh-top">
        <div>
          <h1>{first ? `Привет, ${first}!` : 'Привет!'}</h1>
          <p>{DOW_FULL[dowOf(today)]}, {dayMonth(today)}</p>
        </div>
        <button className="nh-look" aria-label="Оформление" onClick={() => setSheet('themes')}><Palette size={20} strokeWidth={1.6} /></button>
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
          <Day {...props} openWeek={() => setSheet('week')} />
          {d.stories.length > 0 && !d.dayOff && <Stories {...props} open={setSheet} />}
          <Posts {...props} open={setSheet} openWeek={() => setSheet('week')} />
          <Shoots {...props} />
        </>
      )}

      {sheet === 'themes' && <HomeThemes onClose={close} />}
      {sheet === 'week' && d && <Week d={d} onClose={close} open={setSheet} />}
      {sheet && d?.clientOf.get(sheet) && <ClientDay {...props} client={d.clientOf.get(sheet)} onClose={close} />}
    </div>
  )
}

/* ────────────────────────────── Сегодня ─────────────────────────────── */

function Day({ d, live, navigate, can, openWeek }) {
  // Пока Instagram не ответил, «вышло 0» было бы неправдой.
  const blind = !live.data && (live.loading || live.error)
  return (
    <section className="nh-card nh-day">
      <h2>{d.dayOff ? 'Сегодня выходной' : 'Сегодня'}</h2>
      <div>
        {d.stories.length > 0 && !d.dayOff && (
          <Num label="Сторис" value={d.storiesKnown ? d.storiesDone : '–'} of={d.storiesPlan} part={d.storiesDone / d.storiesPlan} />
        )}
        {d.dayOff
          ? <Num label="Посты завтра" value={d.totals[1]} onClick={openWeek} />
          : <Num label="Посты" value={blind ? '–' : d.postsDone} of={d.postsDue} part={blind ? 0 : d.postsDone / d.postsDue} onClick={openWeek} />}
        <Num label="Съёмки" value={d.shootsToday} part={d.shootsDone / d.shootsToday} onClick={can('shoots') ? () => navigate('/shoots') : undefined} />
      </div>
    </section>
  )
}

// Полоска под цифрой — какая часть уже сделана. Нечего делать — полоска пустая.
function Num({ label, value, of, part, onClick }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className="num" onClick={onClick}>
      <span>{label}</span>
      <b>{value}{of != null && <small>из {of}</small>}</b>
      {part !== undefined && <i><u style={{ width: `${Math.min(1, part || 0) * 100}%` }} /></i>}
    </Tag>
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
            <span className="when">
              <small>{when(first.shoot_date)}</small>
              <b>{hm(first.time_start) || 'Без времени'}</b>
            </span>
            <span className="txt"><strong>{name(first)}</strong><span>{d.people.get(first.operator_id) || 'Оператор не назначен'}</span>{first.location && <span>{first.location}</span>}</span>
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
