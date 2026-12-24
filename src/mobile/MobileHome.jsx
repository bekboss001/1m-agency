// Главная телефона: «Мой день» (24.12.2026).
//
// Отвечает на один вопрос: что сделать сейчас и по какому клиенту. В шапке
// сторис до 12:00 — кольцо вокруг клиента разбито на столько частей, сколько
// сторис в норме. Ниже посты на сегодня, съёмки и те, кого пора снимать.
// Статистики месяца здесь нет: она в профиле.
//
// Сотрудник видит своих клиентов, владелец всех. Кто сторис не ведёт, у того
// в кольцах посты. Счёт в homeData.js.

import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Sun, Moon, ChevronRight, Camera, Play, Check } from 'lucide-react'
import { useProfile } from '../lib/useProfile'
import { useTheme } from '../lib/ThemeContext'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import InstallHint from './InstallHint'
import HomeSheet from './HomeSheet'
import { useHomeData, useMinutes } from './homeData'
import './home.css'

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const DOW_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']
const HERO = '#2B2927'
const NOON = 12 * 60
const START = 9 * 60
const POSTS_SHOWN = 6

function plural(n, one, few, many) {
  const a = Math.abs(n)
  if (a % 10 === 1 && a % 100 !== 11) return one
  if (a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 12 || a % 100 > 14)) return few
  return many
}
const nPosts = n => `${n} ${plural(n, 'пост', 'поста', 'постов')}`
const nShoots = n => `${n} ${plural(n, 'съёмка', 'съёмки', 'съёмок')}`
const nClients = n => `${n} ${plural(n, 'клиента', 'клиентов', 'клиентов')}`
const hm = t => (t || '').slice(0, 5)
const dayOf = iso => Number(iso.slice(8, 10))
const dayMonth = iso => `${dayOf(iso)} ${MONTHS_GEN[Number(iso.slice(5, 7)) - 1]}`
const clock = ms => new Date(ms + 5 * 3600e3).toISOString().slice(11, 16)
function span(min) {
  const h = Math.floor(min / 60)
  const m = min % 60
  return [h && `${h} ч`, m && `${m} мин`].filter(Boolean).join(' ')
}

export default function MobileHome() {
  const navigate = useNavigate()
  const { profile, can } = useProfile()
  const { theme, toggle } = useTheme()
  const { data: d, error, live, reload } = useHomeData(profile)
  const minutes = useMinutes()
  const isAdmin = profile?.role === 'admin'
  const [sheet, setSheet] = useState(null) // { kind: 'stories', id } | { kind: 'week' }
  const close = useCallback(() => setSheet(null), [])

  // Полоса с часами продолжает шапку, на других экранах цвет прежний.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    const id = setTimeout(() => { meta.content = HERO }, 0)
    return () => { clearTimeout(id); meta.content = theme === 'light' ? '#EEF0F4' : '#08090B' }
  }, [theme])

  const hero = heroOf({ d, live, error, minutes })
  const opened = sheet?.kind === 'stories' ? d?.stories.find(s => s.client.id === sheet.id) : null

  return (
    <div className="nh">
      <header className="nh-hero">
        <div className="nh-top">
          <span>{d ? `${DOW_FULL[dowOf(d.today)]}, ${dayMonth(d.today)}` : ' '}</span>
          <button className="nh-theme" onClick={toggle} aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}>
            {theme === 'dark' ? <Sun size={19} strokeWidth={1.6} /> : <Moon size={19} strokeWidth={1.6} />}
          </button>
        </div>
        <h1>{hero.title}</h1>
        <p>{hero.sub}{hero.retry && <button onClick={reload}>Повторить</button>}</p>
        {hero.rings && (
          <div className={`nh-rings${hero.rings.length > 5 ? ' many' : ''}`}>
            {hero.rings.map(r => (
              <button key={r.client.id}
                onClick={() => (hero.kind === 'stories' ? setSheet({ kind: 'stories', id: r.client.id }) : navigate(`/client/${r.client.id}`))}>
                <Ring total={r.total} done={r.done} pending={r.pending}>
                  <Avatar client={r.client} src={d.avatars[r.client.id]?.avatar} />
                </Ring>
                <b>{r.client.name}</b><span>{r.note}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      <div className="nh-body">
        <InstallHint />
        {error && (
          <div className="nh-box nh-empty">Не удалось загрузить данные. <button className="nh-more" onClick={reload}>Повторить</button></div>
        )}
        {d && d.clients.length === 0 && (
          <div className="nh-box nh-empty">
            {isAdmin ? 'Активных клиентов пока нет.' : 'За вами пока не закреплён ни один клиент. Это делает владелец в карточке клиента.'}
          </div>
        )}
        {d && d.clients.length > 0 && <Posts d={d} live={live} reload={reload} navigate={navigate} openWeek={() => setSheet({ kind: 'week' })} />}
        {d && d.clients.length > 0 && <Shoots d={d} navigate={navigate} can={can} />}
      </div>

      {opened && <Stories s={opened} loading={live.loading} minutes={minutes} onClose={close} navigate={navigate} />}
      {sheet?.kind === 'week' && d && <Week d={d} onClose={close} navigate={navigate} />}
    </div>
  )
}

/* ─────────────────────────────── Шапка ──────────────────────────────── */

// Что сказать первым. Порядок веток и есть порядок важности.
function heroOf({ d, live, error, minutes }) {
  if (!d) return { title: error ? 'Нет данных' : 'Загружаем день…', sub: ' ' }
  if (!d.clients.length) return { title: 'Клиентов пока нет', sub: ' ' }

  if (d.dayOff) {
    const next = addDaysIso(d.today, 1)
    const shoots = d.shoots.filter(s => s.shoot_date === next).length
    const what = [d.totals[1] && nPosts(d.totals[1]), shoots && nShoots(shoots)].filter(Boolean).join(' и ')
    return { title: 'Сегодня выходной', sub: `Завтра ${what || 'ничего не запланировано'}` }
  }

  if (d.stories.length) {
    const rings = d.stories.map(s => ({
      client: s.client, total: s.plan, done: s.done || 0, pending: s.done === null && live.loading && s.linked,
      note: !s.linked ? 'не подключён' : s.done === null ? (live.loading ? 'считаем' : 'нет ответа') : s.done >= s.plan ? 'готово' : `${s.done} из ${s.plan}`,
    }))
    const base = { kind: 'stories', rings }
    if (!d.storiesKnown) {
      return live.loading
        ? { ...base, title: 'Сторис до 12:00', sub: 'Считаем, сколько уже вышло' }
        : { ...base, title: 'Сторис до 12:00', sub: live.error ? 'Instagram не ответил.' : 'Нет ответа от Instagram.', retry: true }
    }
    if (!d.storiesLeft) return { ...base, title: 'Все сторис вышли', sub: `Норма закрыта у ${nClients(d.storiesKnown)}` }
    if (minutes < NOON) {
      return { ...base, title: `Сторис: ещё ${d.storiesLeft} до 12:00`, sub: minutes < START ? 'Считаем с 9:00' : `Осталось ${span(NOON - minutes)}` }
    }
    return { ...base, title: `Сторис: не хватает ${d.storiesLeft}`, sub: 'Норма была до 12:00' }
  }

  if (!d.posts.length) return { title: 'Сегодня постов нет', sub: nextPosts(d) }
  return {
    kind: 'posts',
    title: d.postsLeft ? `Посты: ещё ${d.postsLeft} сегодня` : 'Все посты вышли',
    sub: !live.data && live.loading ? 'Считаем, сколько уже вышло'
      : !live.data && live.error ? 'Instagram не ответил, вышедшие могут быть не видны'
        : d.postsLeft ? `Вышло ${d.postsDone} из ${d.postsDue}` : nextPosts(d),
    rings: d.posts.map(p => ({
      client: p.client, total: Math.max(p.due, 1), done: Math.min(p.done, Math.max(p.due, 1)),
      note: p.rest ? nPosts(p.rest) : 'готово',
    })),
  }
}

function nextPosts(d) {
  const i = d.totals.findIndex((n, k) => k > 0 && n > 0)
  if (i < 0) return 'На неделю вперёд постов нет'
  return `${i === 1 ? 'Завтра' : `В ${['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу'][dowOf(d.week[i])]}`} ${nPosts(d.totals[i])}`.replace('В вторник', 'Во вторник')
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

// Аватарка из Instagram, а без неё буква. Ссылка живёт недолго: не открылась —
// тоже буква.
function Avatar({ client, src }) {
  const [broken, setBroken] = useState(null)
  return (
    <span className="nh-ava">
      {src && broken !== src
        ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(src)} />
        : (client.name.replace(/^[^\p{L}\p{N}]+/u, '')[0] || '·').toUpperCase()}
    </span>
  )
}

/* ─────────────────────────── Посты сегодня ──────────────────────────── */

function why(p, today) {
  const { plan } = p
  if (!p.due) return 'Вне графика'
  if (!plan.tight) return 'По графику'
  if (plan.lastDay === today) return 'Сегодня последний день периода'
  if (plan.left === plan.workdays) return `Каждый день до ${dayMonth(plan.lastDay)}`
  return `${nPosts(plan.left)} за ${plan.workdays} ${plural(plan.workdays, 'день', 'дня', 'дней')}`
}

function Posts({ d, live, reload, navigate, openWeek }) {
  const [all, setAll] = useState(false)
  const shown = all ? d.posts : d.posts.slice(0, POSTS_SHOWN)
  // Пока Instagram не ответил, «вышло 0» было бы неправдой.
  const blind = !live.data && (live.loading || live.error)
  const count = !d.postsDue ? 'неделя' : blind ? (live.loading ? 'считаем' : `нужно ${d.postsDue}`) : `вышло ${d.postsDone} из ${d.postsDue}`
  return (
    <section>
      <button className="nh-head" onClick={openWeek}>
        <h2>Посты сегодня</h2>
        <span>{count}<ChevronRight size={16} strokeWidth={1.8} /></span>
      </button>
      {blind && live.error && (
        <div className="nh-empty flat">Instagram не ответил, вышедшие сегодня посты могут быть не видны. <button className="nh-more" onClick={reload}>Повторить</button></div>
      )}
      {d.posts.length === 0 && <div className="nh-empty flat">{d.dayOff ? 'В среду посты не выкладываем.' : `Сегодня выкладывать нечего. ${nextPosts(d)}.`}</div>}
      {shown.map(p => {
        const cover = p.items.find(m => m.image) || p.items[0]
        return (
          <div className="nh-post" key={p.client.id}>
            <button className="main" onClick={() => navigate(`/client/${p.client.id}`)}>
              <Avatar client={p.client} src={d.avatars[p.client.id]?.avatar} />
              <span className="txt"><strong>{p.client.name}</strong><span className={p.plan.tight && p.rest ? 'late' : ''}>{p.silent && p.rest ? 'Instagram не ответил' : why(p, d.today)}</span></span>
              {p.rest > 0
                ? <span className={`nh-pill${p.plan.tight ? ' hot' : ''}`}>{nPosts(p.rest)}</span>
                : <span className="nh-done">{p.done > 1 ? 'Вышли' : 'Вышел'}</span>}
            </button>
            {cover?.permalink && <Cover m={cover} className="nh-cover" label={`Открыть в Instagram: ${p.client.name}`} />}
          </div>
        )
      })}
      {d.posts.length > POSTS_SHOWN && (
        <button className="nh-all" onClick={() => setAll(v => !v)}>{all ? 'Свернуть' : `Ещё ${d.posts.length - POSTS_SHOWN}`}</button>
      )}
    </section>
  )
}

// Картинка публикации, по нажатию сама публикация в Instagram.
function Cover({ m, className, label, children }) {
  const [broken, setBroken] = useState(false)
  return (
    <a className={className} href={m.permalink || undefined} target="_blank" rel="noreferrer" aria-label={label}>
      {m.image && !broken
        ? <img src={m.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : <Play size={16} strokeWidth={1.6} />}
      {children}
    </a>
  )
}

/* ─────────────────────────────── Съёмки ─────────────────────────────── */

function Shoots({ d, navigate, can }) {
  const today = d.shoots.filter(s => s.shoot_date === d.today)
  // Сегодня съёмок нет — показываем ближайшую, чтобы она не стала сюрпризом.
  const list = today.length ? today : d.shoots.slice(0, 1)
  const when = iso => (iso === d.today ? '' : iso === addDaysIso(d.today, 1) ? 'завтра' : `${DOW[dowOf(iso)]}, ${dayOf(iso)}`)
  const need = d.needShoot
  if (!list.length && !need.length) return null
  return (
    <section className="nh-shoots">
      {list.map(s => (
        <button key={s.id} className="nh-box nh-shoot" onClick={() => { if (can('shoots')) navigate(`/shoots?date=${s.shoot_date}`) }}>
          <span className="t">{hm(s.time_start) || 'Время?'}{when(s.shoot_date) && <small>{when(s.shoot_date)}</small>}</span>
          <span className="txt">
            <strong>Съёмка, {d.clientOf.get(s.client_id)?.name || 'клиент в архиве'}</strong>
            <span>{[d.people.get(s.operator_id) || 'Оператор не назначен', s.location].filter(Boolean).join(', ')}</span>
          </span>
        </button>
      ))}
      {need.length > 0 && (
        <button className="nh-box nh-shoot" onClick={() => { if (can('shoots')) navigate('/shoots?new=1') }}>
          <Camera size={21} strokeWidth={1.6} />
          <span className="txt"><strong>Пора снимать: {need.length}</strong><span>{need.map(c => c.name).join(', ')}</span></span>
          {can('shoots') && <ChevronRight size={16} strokeWidth={1.8} />}
        </button>
      )}
    </section>
  )
}

/* ─────────────────────────────── Шторки ─────────────────────────────── */

function Stories({ s, loading, minutes, onClose, navigate }) {
  const rest = s.done === null ? null : Math.max(0, s.plan - s.done)
  const line = !s.linked ? 'Instagram не подключён, посчитать сторис нечем.'
    : rest === null ? (loading ? 'Считаем, сколько уже вышло…' : 'Instagram не ответил.')
      : rest === 0 ? `Норма закрыта: ${s.done} из ${s.plan}.`
        : `Вышло ${s.done} из ${s.plan}, ${minutes < NOON ? `нужно ещё ${rest} до 12:00` : `не хватает ${rest}`}.`
  return (
    <HomeSheet title={s.client.name} onClose={onClose}>
      <p className="nh-lead">{line}</p>
      {s.items.length > 0 && (
        <div className="nh-reel">
          {s.items.map(m => (
            <Cover key={m.id} m={m} className="nh-story" label={`Сторис в ${clock(m.ms)}, открыть в Instagram`}><span>{clock(m.ms)}</span></Cover>
          ))}
        </div>
      )}
      <button className="nh-cta" onClick={() => navigate(`/client/${s.client.id}`)}>Карточка клиента</button>
    </HomeSheet>
  )
}

function Week({ d, onClose, navigate }) {
  return (
    <HomeSheet title="Посты на неделю" onClose={onClose}>
      <div className="nh-week">
        <div className="r h"><span />{d.week.map((iso, i) => <span key={iso} className={i ? '' : 'now'}>{DOW[dowOf(iso)]}<b>{dayOf(iso)}</b></span>)}</div>
        <div className="rows">
          {d.weekRows.map(p => (
            <button className="r" key={p.client.id} onClick={() => navigate(`/client/${p.client.id}`)}>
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
