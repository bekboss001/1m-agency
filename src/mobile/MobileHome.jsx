// Главная телефона, вторая версия (22.12.2026).
//
// Порядок сверху вниз отвечает на вопросы по важности: успеваем ли месяц, что
// сегодня, где нужна рука, когда съёмки, что с каждым клиентом. Списка задач
// больше нет: он занимал пол-экрана одинаковыми каждый день строками.
//
// Сотрудник видит своих клиентов, владелец всё агентство. Счёт в homeData.js.

import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Sun, Moon, Camera, CircleDashed, Eye, ChevronRight, Check } from 'lucide-react'
import { useProfile } from '../lib/useProfile'
import { useTheme } from '../lib/ThemeContext'
import { nowAstana, parseYmd } from '../lib/tz'
import { addDaysIso } from '../lib/staffKpi'
import InstallHint from './InstallHint'
import { useHomeData } from './homeData'
import './home.css'

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const HERO = { light: '#4338D4', dark: '#2F27A0' }

function plural(n, one, few, many) {
  const a = Math.abs(n)
  if (a % 10 === 1 && a % 100 !== 11) return one
  if (a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 12 || a % 100 > 14)) return few
  return many
}
const posts = n => `${n} ${plural(n, 'пост', 'поста', 'постов')}`
const hm = t => (t || '').slice(0, 5)
const names = list => list.map(c => c.name).join(', ')
// Отстал меньше чем наполовину от графика — жёлтый, сильнее — красный.
const tone = p => (p.debt === 0 ? 'ok' : p.done >= p.expected / 2 ? 'mid' : 'lag')

export default function MobileHome() {
  const navigate = useNavigate()
  const { profile, can } = useProfile()
  const { theme, toggle } = useTheme()
  const { data: d, error, reload } = useHomeData(profile)
  const isAdmin = profile?.role === 'admin'
  const now = nowAstana()

  // Полоса с часами продолжает шапку, на других экранах цвет прежний.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    const id = setTimeout(() => { meta.content = HERO[theme] }, 0)
    return () => { clearTimeout(id); meta.content = theme === 'light' ? '#EEF0F4' : '#08090B' }
  }, [theme])

  const name = profile?.full_name || profile?.email || ''

  return (
    <div className="nh">
      <header className="nh-hero">
        <div className="nh-top">
          <button className="nh-ava" aria-label="Мой профиль" onClick={() => navigate('/profile')}
            style={{ textAlign: 'center' }}>
            {d?.avatar ? <img src={d.avatar} alt="" /> : (name.trim()[0] || '·').toUpperCase()}
          </button>
          <span className="nh-month">{MONTHS[now.getMonth()]} {now.getFullYear()}</span>
          <button className="nh-ava" onClick={toggle} aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}>
            {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>

        <div className="nh-main">
          <p>{isAdmin ? 'Вышло постов за месяц' : 'Вышло постов у ваших клиентов'}</p>
          <div className="nh-num">{d ? d.done : '–'}{d && d.plan > 0 && <span>из {d.plan}</span>}</div>
          <div className="nh-meter"><i style={{ width: `${d?.pct || 0}%` }} /></div>
          <p>{!d ? (error ? 'Нет данных' : 'Загружаем…') : d.plan === 0 ? 'План постов не задан' : `${d.pct}% плана, ${daysLeft(d.daysLeft)}`}</p>
        </div>

        <Trio d={d} navigate={navigate} can={can} now={now} />
      </header>

      <div className="nh-body">
        <InstallHint />
        {error && (
          <div className="nh-card nh-empty">
            Не удалось загрузить данные. <button className="nh-more" onClick={reload}>Повторить</button>
          </div>
        )}
        {d && d.clients.length === 0 && (
          <div className="nh-card nh-empty">
            {isAdmin ? 'Активных клиентов пока нет.' : 'За вами пока не закреплён ни один клиент. Это делает владелец в карточке клиента.'}
          </div>
        )}
        {d && d.plan > 0 && <Pace d={d} />}
        {d && d.clients.length > 0 && <Attention d={d} navigate={navigate} can={can} />}
        {d && <Shoots d={d} navigate={navigate} can={can} isAdmin={isAdmin} />}
        {d && d.plans.length > 0 && <Clients d={d} navigate={navigate} can={can} />}
      </div>
    </div>
  )
}

const daysLeft = n => (n === 0 ? 'сегодня последний день' : `${plural(n, 'остался', 'осталось', 'осталось')} ${n} ${plural(n, 'день', 'дня', 'дней')}`)

/* ─────────────────────── Три показателя в шапке ─────────────────────── */

function Trio({ d, navigate, can, now }) {
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const list = d?.todayShoots || []
  const next = list.find(s => s.status !== 'done' && s.time_start && hm(s.time_start) >= hhmm)
  const untimed = list.some(s => s.status !== 'done' && !s.time_start)
  const st = d?.stories
  const go = (page, to) => () => { if (can(page)) navigate(to) }
  return (
    <div className="nh-trio">
      <button onClick={go('shoots', '/shoots')}>
        <span>Съёмки сегодня</span><b>{d ? list.length : '–'}</b>
        <small>{!d ? '' : !list.length ? 'свободный день' : next ? `ближняя в ${hm(next.time_start)}` : untimed ? 'есть без времени' : 'все прошли'}</small>
      </button>
      {!d || st ? (
        <button onClick={go('clients', '/clients')}>
          <span>Сторис</span><b>{!d ? '–' : st.total ? `${st.hit} из ${st.total}` : '–'}</b>
          <small>{!d ? '' : st.total ? (st.hit === st.total ? 'норма закрыта' : 'норма к 12:00') : st.waiting ? 'замер в 12:00' : 'замера нет'}</small>
        </button>
      ) : (
        <button onClick={go('shoots', '/shoots')}>
          <span>Нужна съёмка</span><b>{d.needShoot.length}</b>
          <small>{d.needShoot.length ? plural(d.needShoot.length, 'клиенту', 'клиентам', 'клиентам') : d.clients.length ? 'всех снимаем' : 'нет клиентов'}</small>
        </button>
      )}
      <button onClick={go('clients', '/clients')}>
        <span>Отстают</span><b>{d ? d.lagging : '–'}</b>
        <small>{!d ? '' : d.lagging ? `на ${posts(d.debt)}` : d.clients.length ? 'все в графике' : 'нет клиентов'}</small>
      </button>
    </div>
  )
}

/* ───────────────────────────── Темп месяца ──────────────────────────── */

function Pace({ d }) {
  const { days, points } = d.pace
  const W = 320
  const H = 104
  const top = Math.max(d.plan, 1)
  const x = i => (i / Math.max(days - 1, 1)) * W
  const y = v => H - 3 - (v / top) * (H - 9)
  // Кривая без выбросов: между точками касательные горизонтальны, поэтому
  // нарастающий итог на рисунке нигде не идёт вниз.
  const line = points.map((v, i) => {
    if (!i) return `M0 ${y(v)}`
    const m = (x(i - 1) + x(i)) / 2
    return `C${m} ${y(points[i - 1])} ${m} ${y(v)} ${x(i)} ${y(v)}`
  }).join(' ')
  const last = points.length - 1
  const t = d.behind === 0 ? 'ok' : d.behind / top > 0.15 ? 'lag' : 'mid'
  const ticks = [1, Math.round(days * 0.25), Math.round(days * 0.5), Math.round(days * 0.75), days]
  return (
    <section className="nh-card nh-chart">
      <header>
        <h2>Темп месяца</h2>
        <span className={`nh-tag ${t}`}>{d.behind ? 'ниже плана' : 'идём по графику'}</span>
      </header>
      <div className="nh-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
          aria-label={`Вышло ${d.done} из ${d.plan} за ${points.length} дней месяца`}>
          <defs>
            <linearGradient id="nh-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--h-brand)" stopOpacity=".26" /><stop offset="1" stopColor="var(--h-brand)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`M0 ${y(0)}L${W} ${y(d.plan)}`} stroke="var(--h-mut)" strokeOpacity=".7" strokeWidth="1.5" strokeDasharray="4 5" fill="none" vectorEffect="non-scaling-stroke" />
          {last > 0 && <path d={`${line} L${x(last)} ${H} L0 ${H}Z`} fill="url(#nh-fill)" />}
          {last > 0 && <path d={line} stroke="var(--h-brand)" strokeWidth="3" strokeLinecap="round" fill="none" vectorEffect="non-scaling-stroke" />}
        </svg>
        {last >= 0 && <i style={{ left: `${(x(last) / W) * 100}%`, top: y(points[last]) }} />}
      </div>
      <div className="nh-axis" aria-hidden="true">{ticks.map(n => <span key={n}>{n}</span>)}</div>
      <div className="nh-key"><span>вышло</span><span>план</span></div>
    </section>
  )
}

/* ────────────────────────── Требует внимания ────────────────────────── */

function Attention({ d, navigate, can }) {
  const one = list => (list.length === 1 ? `/client/${list[0].id}` : null)
  const missed = d.stories?.missed || []
  const rows = [
    missed.length && {
      key: 'st', t: 'lag', icon: CircleDashed, title: 'Сторис не закрыты', hint: names(missed), n: missed.length,
      to: one(missed) || (can('clients') && '/clients'),
    },
    d.needShoot.length && {
      key: 'sh', t: 'mid', icon: Camera, title: 'Пора назначить съёмку', hint: names(d.needShoot), n: d.needShoot.length,
      to: can('shoots') && '/shoots?new=1',
    },
    d.review > 0 && {
      key: 'rv', t: '', icon: Eye, title: 'Посты на проверке', hint: 'Ждут согласования', n: d.review,
      to: can('content') && '/content',
    },
  ].filter(Boolean)
  return (
    <section>
      <div className="nh-head"><h2>Требует внимания</h2></div>
      <div className="nh-card nh-rows">
        {rows.length === 0 && (
          <div className="nh-row">
            <span className="nh-ico ok"><Check size={20} strokeWidth={2.6} /></span>
            <span className="txt"><strong>Всё под контролем</strong><span>Съёмки назначены, на проверке пусто</span></span>
          </div>
        )}
        {rows.map(({ key, t, icon: Icon, title, hint, n, to }) => (
          <button key={key} className="nh-row" onClick={() => { if (to) navigate(to) }}>
            <span className={`nh-ico ${t}`}><Icon size={20} strokeWidth={2.1} /></span>
            <span className="txt"><strong>{title}</strong><span>{hint}</span></span>
            <b>{n}</b>
            {to && <ChevronRight size={18} />}
          </button>
        ))}
      </div>
    </section>
  )
}

/* ─────────────────────────── Ближайшие съёмки ───────────────────────── */

function Shoots({ d, navigate, can, isAdmin }) {
  const tomorrow = addDaysIso(d.today, 1)
  // Снятое сегодня уже не «ближайшее».
  const list = d.shoots.filter(s => s.status !== 'done')
  const shown = list.slice(0, 4)
  const when = iso => {
    if (iso === d.today) return 'сегодня'
    if (iso === tomorrow) return 'завтра'
    const dt = parseYmd(iso)
    return `${DOW[dt.getDay()]}, ${dt.getDate()}`
  }
  return (
    <section>
      <div className="nh-head">
        <h2>Ближайшие съёмки</h2>
        {can('shoots') && <button className="nh-more" onClick={() => navigate('/shoots')}>{list.length > shown.length ? `Все ${list.length}` : 'Расписание'}</button>}
      </div>
      <div className="nh-card nh-rows">
        {shown.length === 0 && <div className="nh-empty">{isAdmin ? 'На неделю вперёд съёмок не назначено.' : 'У вас нет съёмок на неделю вперёд.'}</div>}
        {shown.map(s => (
          <button key={s.id} className="nh-row" onClick={() => { if (can('shoots')) navigate(`/shoots?date=${s.shoot_date}`) }}>
            <span className={`nh-when${s.shoot_date === d.today ? ' now' : ''}`}>
              <b>{hm(s.time_start) || '–'}</b><small>{when(s.shoot_date)}</small>
            </span>
            <span className="txt">
              <strong>{d.clientOf.get(s.client_id)?.name || 'Клиент в архиве'}</strong>
              <span>{[s.location, d.people.get(s.operator_id) || 'оператор не назначен'].filter(Boolean).join(', ')}</span>
            </span>
            <ChevronRight size={18} />
          </button>
        ))}
      </div>
    </section>
  )
}

/* ─────────────────────────────── Клиенты ────────────────────────────── */

function Clients({ d, navigate, can }) {
  return (
    <section>
      <div className="nh-head">
        <h2>Клиенты</h2>
        {can('clients') && <button className="nh-more" onClick={() => navigate('/clients')}>Все {d.clients.length}</button>}
      </div>
      <div className="nh-strip">
        {d.plans.slice(0, 10).map(p => (
          <button key={p.id} className={`nh-client ${tone(p)}`} onClick={() => navigate(`/client/${p.id}`)}>
            <span className="nm"><i style={{ background: p.color || 'var(--h-mut)' }} /><span>{p.name}</span></span>
            <span className="n">{p.done} <small>из {p.plan}</small></span>
            <span className="bar"><i style={{ width: `${p.pct}%` }} /></span>
            <span className="st">{p.debt ? `отстаёт на ${p.debt}` : p.done >= p.plan ? 'план закрыт' : 'в графике'}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
