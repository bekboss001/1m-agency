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
const HERO = { light: '#574EDD', dark: '#29256B' }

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
            {theme === 'dark' ? <Sun size={19} strokeWidth={1.6} /> : <Moon size={19} strokeWidth={1.6} />}
          </button>
        </div>

        <div className="nh-main">
          <p>{isAdmin ? 'Вышло постов за месяц' : 'Вышло постов у ваших клиентов'}</p>
          <div className="nh-num" aria-label={d ? `${d.done} из ${d.plan}` : undefined}>
            {d ? d.done : '–'}{d && d.plan > 0 && <span>/{d.plan}</span>}
          </div>
          <p className="sub">{!d ? (error ? 'Нет данных' : 'Загружаем…') : d.plan === 0 ? 'План постов не задан' : <><b>{d.pct}%</b> плана, {daysLeft(d.daysLeft)}</>}</p>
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
        <small>{!d ? '' : !list.length ? 'свободный день' : next ? `в ${hm(next.time_start)}` : untimed ? 'есть без времени' : 'все прошли'}</small>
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

// Гладкая линия через точки, которая нигде не идёт вниз: наклон в точке не
// больше утроенного меньшего из соседних (правило Фрича и Карлсона).
function smooth(p) {
  if (p.length < 2) return ''
  const k = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]))
  const m = p.map((_, i) => {
    const a = k[i - 1] ?? k[i]
    const b = k[i] ?? k[i - 1]
    if (a * b <= 0) return 0
    return Math.sign(a) * Math.min(Math.abs(a + b) / 2, 3 * Math.min(Math.abs(a), Math.abs(b)))
  })
  return p.slice(1).reduce((s, [x1, y1], i) => {
    const [x0, y0] = p[i]
    const h = (x1 - x0) / 3
    return `${s}C${x0 + h} ${y0 + m[i] * h} ${x1 - h} ${y1 - m[i + 1] * h} ${x1} ${y1}`
  }, `M${p[0][0]} ${p[0][1]}`)
}

function Pace({ d }) {
  const { days, points } = d.pace
  const W = 320
  const H = 104
  const top = Math.max(d.plan, 1)
  const x = i => (i / Math.max(days - 1, 1)) * W
  const y = v => H - 3 - (v / top) * (H - 9)
  // Берём значение раз в три дня и сегодняшнее: посты выходят по определённым
  // дням, и линия по каждому дню превращалась в мелкую лесенку.
  const knots = points.map((v, i) => [x(i), y(v)]).filter((_, i) => i % 3 === 0 || i === points.length - 1)
  const line = smooth(knots)
  const last = points.length - 1
  const onPace = d.behind <= d.plan * 0.02
  const t = onPace ? 'ok' : d.behind / top > 0.15 ? 'lag' : 'mid'
  const ticks = [1, Math.round(days * 0.25), Math.round(days * 0.5), Math.round(days * 0.75), days]
  return (
    <section className="nh-card nh-chart">
      <header>
        <h2>Темп месяца</h2>
        <span className={`nh-tag ${t}`}>{onPace ? 'по графику' : 'ниже плана'}</span>
      </header>
      <div className="nh-key"><span>Вышло <b>{d.done}</b></span><span>План на сегодня <b>{d.expected}</b></span></div>
      <div className="nh-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
          aria-label={`Вышло ${d.done} из ${d.plan} за ${points.length} дней месяца`}>
          <defs>
            <linearGradient id="nh-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--h-brand)" stopOpacity=".16" /><stop offset="1" stopColor="var(--h-brand)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`M0 ${y(0)}L${W} ${y(d.plan)}`} stroke="var(--h-mut)" strokeOpacity=".55" strokeWidth="1.2" strokeDasharray="3 4" fill="none" vectorEffect="non-scaling-stroke" />
          {last > 0 && <path d={`${line} L${x(last)} ${H} L0 ${H}Z`} fill="url(#nh-fill)" />}
          {last > 0 && <path d={line} stroke="var(--h-brand)" strokeWidth="2" strokeLinecap="round" fill="none" vectorEffect="non-scaling-stroke" />}
        </svg>
        {last >= 0 && <i style={{ left: `${(x(last) / W) * 100}%`, top: `${(y(points[last]) / H) * 100}%` }} />}
      </div>
      <div className="nh-axis" aria-hidden="true">{ticks.map(n => <span key={n}>{n}</span>)}</div>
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
            <span className="nh-ico ok"><Check size={20} strokeWidth={1.8} /></span>
            <span className="txt"><strong>Всё под контролем</strong><span>Съёмки назначены, на проверке пусто</span></span>
          </div>
        )}
        {rows.map(({ key, t, icon: Icon, title, hint, n, to }) => (
          <button key={key} className="nh-row" onClick={() => { if (to) navigate(to) }}>
            <span className={`nh-ico ${t}`}><Icon size={20} strokeWidth={1.6} /></span>
            <span className="txt"><strong>{title}</strong><span>{hint}</span></span>
            <b className={t}>{n}</b>
            {to && <ChevronRight size={16} strokeWidth={1.8} />}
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
      <div className="nh-card nh-rows nh-shoots">
        {shown.length === 0 && <div className="nh-empty">{isAdmin ? 'На неделю вперёд съёмок не назначено.' : 'У вас нет съёмок на неделю вперёд.'}</div>}
        {shown.map(s => (
          <button key={s.id} className="nh-row" onClick={() => { if (can('shoots')) navigate(`/shoots?date=${s.shoot_date}`) }}>
            <span className={`nh-when${s.shoot_date === d.today ? ' now' : ''}`}>
              <b>{hm(s.time_start) || '–'}</b><small>{when(s.shoot_date)}</small>
            </span>
            <span className="txt">
              <strong>{d.clientOf.get(s.client_id)?.name || 'Клиент в архиве'}</strong>
              <span>{[d.people.get(s.operator_id) || 'Оператор не назначен', s.location].filter(Boolean).join(', ')}</span>
            </span>
            <ChevronRight size={16} strokeWidth={1.8} />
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
            <span className="nm">{p.name}</span>
            <span className="n">{p.done}</span>
            <span className="bar"><i style={{ width: `${p.pct}%` }} /></span>
            <span className="st"><em>{p.debt ? `отстаёт на ${p.debt}` : p.done >= p.plan ? 'план закрыт' : 'по графику'}</em>из {p.plan}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
