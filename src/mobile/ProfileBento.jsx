// Профиль владельца на телефоне: «бенто» (design_handoff_profile_bento, 1b).
//
// Помещается примерно в один экран: плитки-сводки, полные списки — в шторках
// по нажатию. Шрифты и цвета — нынешние токены приложения, поэтому вкладка
// работает и в светлой теме. Профиль сотрудника и просмотр чужого профиля
// остаются прежними (MobileProfile.jsx): макет нарисован для владельца.
//
// Цифры те же, что в остальном приложении: KPI команды — staffKpi, «нужна
// съёмка» — shootGaps, план постов по клиентам — clientsPlan (staffKpi.js).
//
// Действия:
//   «Назначить»       — создаёт съёмку в статусе «план» на выбранный день;
//   «Напомнить»       — бот пишет в чат, где включена тема «Посты», кто и
//                       сколько постов отстаёт от графика;
//   пуши и тема       — меняются прямо в плитках.

import { useState, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { nowAstana, parseYmd } from '../lib/tz'
import { duties } from '../lib/packages'
import { upcomingShoots, clientsPlan, grade, addDaysIso, SHOOT_GAP_DAYS, SHOOT_LOOKBACK_DAYS } from '../lib/staffKpi'
import { useTheme } from '../lib/ThemeContext'
import { usePush, forgetPushDevice } from '../lib/usePush'
import { chatsFor, sendToTelegram } from '../lib/telegramBot'
import { logAction } from '../lib/auditLog'
import Notifications, { PushSwitch, pushNote } from './Notifications'
import { T, SANS, OSW, mono, Sheet } from './ui'

const DOW = ['ВС', 'ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ']
const MONTHS_LOW = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']
const MONTHS_PREP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре']

const THEMES = [['light', 'СВЕТ'], ['dark', 'НОЧЬ'], ['burgundy', 'БУРГУНДИ'], ['system', 'СИСТЕМА']]
const GRADE = { ok: T.accentText, warn: T.warn, bad: T.hot, none: T.faint }
const GRADE_FILL = { ok: T.accent, warn: T.warnDot, bad: T.hotDot, none: T.chip }

// Полупрозрачные оттенки токенов: так плитки «горят» в обеих темах.
const tint = (v, p) => `color-mix(in srgb, ${v} ${p}%, transparent)`

const dm = iso => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '')
const hm = t => (t ? String(t).slice(0, 5) : '')
const toH = t => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return h + (m || 0) / 60 }
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

function plural(n, one, few, many) {
  const a = Math.abs(n)
  if (a % 10 === 1 && a % 100 !== 11) return one
  if (a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 12 || a % 100 > 14)) return few
  return many
}

// Кто отвечает за посты клиента: по пакету (duties), а если на проекте один
// человек — он.
function postsOwner(c, employees) {
  const id = [c.operator_id, c.smm_id].find(e => e && duties(c, e).posts)
  return employees.find(e => e.id === id) || null
}

// Где клиент относительно графика постов: идёт ровно, догоняет или отстаёт.
function planStatus(p) {
  if (!p.expected) return 'ok'
  const r = p.done / p.expected
  return r >= 1 ? 'ok' : r >= 0.5 ? 'mid' : 'lag'
}
const STATUS_FILL = { ok: T.accent, mid: T.warnDot, lag: T.hotDot }
const STATUS_TEXT = { ok: T.accentText, mid: T.warn, lag: T.hot }

const avgScore = k => {
  const v = [k.stories?.pct, k.plan?.pct, k.onTime?.pct].filter(x => x !== null && x !== undefined)
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null
}

export default function ProfileBento({
  base, monthData, month, ym, shiftMonth, isCurrentMonth, me, name, clientsCount,
  gaps, team, navigate, onOpenEmployee, can, isAdmin, flash, reload, savePersonal, uploadAvatar, saving,
}) {
  const [sheet, setSheet] = useState(null)       // shoots | need | debt | clients | team | push | me
  const [filter, setFilter] = useState('all')    // all | ok | mid | lag
  const [assigned, setAssigned] = useState({})   // clientId → дата новой съёмки
  const [reminded, setReminded] = useState({})   // clientId → true
  const [nameDraft, setNameDraft] = useState(null)

  const push = usePush()
  const { setting, setSetting } = useTheme()

  const today = base.today
  const now = nowAstana()
  const nowH = now.getHours() + now.getMinutes() / 60
  const nowHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const emp = id => base.employees.find(e => e.id === id) || null
  const clientOf = useMemo(() => new Map(base.clients.map(c => [c.id, c])), [base])

  /* ── Съёмки ── */
  const upcoming = useMemo(() => upcomingShoots(base.shoots, null, today, { all: true }), [base, today])
  const todayList = upcoming.filter(s => s.shoot_date === today)
  const weekEnd = addDaysIso(today, 6)
  const restWeek = upcoming.filter(s => s.shoot_date > today && s.shoot_date <= weekEnd)
  const next = todayList.find(s => !s.time_start || hm(s.time_start) >= nowHm) || restWeek[0] || null
  const sameTime = next ? upcoming.filter(s => s.id !== next.id && s.shoot_date === next.shoot_date && s.time_start && s.time_start === next.time_start) : []

  // Шкала дня 09–18; ранние и поздние съёмки её раздвигают.
  const hours = todayList.map(s => toH(s.time_start)).filter(h => h !== null)
  const hFrom = Math.max(0, Math.min(9, ...hours.map(Math.floor)))
  const hTo = Math.min(24, Math.max(18, ...hours.map(h => Math.ceil(h + 0.01))))
  const pos = h => `${Math.min(Math.max((h - hFrom) / (hTo - hFrom), 0), 1) * 100}%`
  const ticks = [0, 1, 2, 3].map(i => Math.round(hFrom + ((hTo - hFrom) * i) / 3))

  /* ── Нужна съёмка ── */
  const need = gaps.filter(g => g.needs)
  const needRows = gaps.filter(g => g.needs || assigned[g.client.id])

  /* ── План постов ── */
  const plans = useMemo(
    () => (monthData ? clientsPlan({ clients: base.clients, month, today, ...monthData }) : []),
    [base, monthData, month, today],
  )
  const debtors = plans.filter(p => p.debt > 0).sort((a, b) => b.debt - a.debt)
  const debtSum = debtors.reduce((n, p) => n + p.debt, 0)
  const planSum = plans.reduce((n, p) => n + p.plan, 0)
  const doneSum = plans.reduce((n, p) => n + Math.min(p.done, p.plan), 0)
  const planPct = planSum ? Math.round((doneSum / planSum) * 100) : 0
  const counts = { ok: 0, mid: 0, lag: 0 }
  for (const p of plans) counts[planStatus(p)] += 1

  /* ── Команда ── */
  const people = team.map(e => ({ ...e, score: avgScore(e.kpi) }))
  const scored = people.filter(e => e.score !== null)
  const teamAvg = scored.length ? Math.round(scored.reduce((n, e) => n + e.score, 0) / scored.length) : null
  const teamOk = scored.filter(e => grade(e.score) === 'ok').length

  /* ── Действия ── */

  async function createShoot(c, form) {
    const payload = {
      client_id: c.id, shoot_date: form.date, time_start: form.time || null, status: 'planned',
      ...(form.op ? { operator_id: form.op } : {}),
      ...(c.smm_id ? { smm_id: c.smm_id } : {}),
    }
    const { error } = await supabase.from('shoots').insert(payload)
    if (error) { flash('НЕ УДАЛОСЬ: ' + error.message.toUpperCase()); return false }
    await logAction(supabase, 'created', 'shoot', c.name)
    setAssigned(a => ({ ...a, [c.id]: form.date }))
    await reload()
    return true
  }

  async function remind(p) {
    const c = clientOf.get(p.id)
    const who = c ? postsOwner(c, base.employees) : null
    const r = await chatsFor('posts')
    const chat = r.chats?.[0]
    if (!chat) { flash((r.error || 'Нет чата с темой «Посты»').toUpperCase()); return }
    const text = [
      `Напоминание по постам: ${p.name}`,
      `Выложено ${p.done}, по графику к сегодня ${p.expected}, план на месяц ${p.plan}. Отставание ${p.debt} ${plural(p.debt, 'пост', 'поста', 'постов')}.`,
      who ? `Отвечает: ${who.name}` : null,
    ].filter(Boolean).join('\n')
    const res = await sendToTelegram(Number(chat.chat_id), text, 'posts')
    if (res.error) { flash(res.error.toUpperCase()); return }
    setReminded(m => ({ ...m, [p.id]: true }))
    flash(`ОТПРАВЛЕНО В «${chat.title}»`.toUpperCase())
  }

  async function logout() {
    const ok = window.confirm('Выйти из приложения?\n\nЧтобы вернуться, понадобится почта и пароль.')
    if (!ok) return
    await forgetPushDevice()
    await supabase.auth.signOut()
    navigate('/login')
  }

  const pushCan = push.support === 'ok' && push.permission !== 'denied' && !push.loading
  const theme = THEMES.find(t => t[0] === setting) || THEMES[1]

  /* ── Разметка ── */

  return (
    <div className="g-safe-top" style={{ display: 'flex', flexDirection: 'column', paddingBottom: 24 }}>

      {/* Верхняя строка */}
      <div style={{ padding: '12px 20px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ font: `600 16px ${OSW}`, letterSpacing: '.04em', color: T.text }}>
          1M<span style={{ color: T.accentText }}>.</span>AGENCY
        </span>
        <span style={{ color: T.muted, ...mono(700, 10.5, '.08em') }}>
          {DOW[parseYmd(today).getDay()]} · {dm(today)}
        </span>
      </div>

      {/* Шапка */}
      <button
        onClick={() => setSheet('me')}
        style={{ padding: '16px 20px 0', display: 'flex', gap: 12, alignItems: 'center', background: 'none', border: 'none', textAlign: 'left' }}
      >
        {me?.avatar_url ? (
          <img src={me.avatar_url} alt="" style={{ width: 46, height: 46, borderRadius: 15, objectFit: 'cover', flex: 'none' }} />
        ) : (
          <span style={{
            width: 46, height: 46, borderRadius: 15, flex: 'none', display: 'grid', placeItems: 'center',
            background: T.accentDim, border: `1px solid ${tint('var(--g-accent-text)', 30)}`,
            font: `500 20px ${OSW}`, color: T.accentText,
          }}>
            {(name || '—').slice(0, 1).toUpperCase()}
          </span>
        )}
        <span style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <span style={{ font: `600 24px/1 ${OSW}`, color: T.text, textTransform: 'uppercase', ...ellipsis }}>{name}</span>
          <span style={{ color: T.muted, ...mono(700, 10, '.08em') }}>
            ВЛАДЕЛЕЦ · {clientsCount} {plural(clientsCount, 'КЛИЕНТ', 'КЛИЕНТА', 'КЛИЕНТОВ')}
          </span>
        </span>
      </button>

      <div style={{ padding: '16px 16px 0', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>

        {/* Сегодня */}
        <Tile span onClick={() => setSheet('shoots')} style={{ padding: 16, gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: T.accentText, ...mono(700, 10, '.08em') }}>СЕГОДНЯ</span>
            <span style={{ color: T.muted, fontSize: 14 }}>↗</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14 }}>
            <span style={{ font: `500 68px/.85 ${OSW}`, color: todayList.length ? T.accentText : T.muted }}>{todayList.length}</span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 2, minWidth: 0 }}>
              <span style={{ font: `700 14px ${SANS}`, color: T.text }}>{plural(todayList.length, 'съёмка', 'съёмки', 'съёмок')}</span>
              <span style={{ font: `400 12px ${SANS}`, color: T.muted }}>
                {restWeek.length ? `ещё ${restWeek.length} — до ${dm(weekEnd)}` : `до ${dm(weekEnd)} больше нет`}
              </span>
            </span>
            {next && (
              <span style={{ marginLeft: 'auto', textAlign: 'right', display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, maxWidth: '46%' }}>
                <span style={{ color: T.muted, ...mono(700, 9.5, '.08em') }}>
                  ДАЛЕЕ · {next.shoot_date === today ? '' : dm(next.shoot_date) + ' '}{hm(next.time_start) || 'БЕЗ ВРЕМЕНИ'}
                </span>
                <span style={{ font: `700 13.5px ${SANS}`, color: T.text, ...ellipsis }}>{clientOf.get(next.client_id)?.name || 'Без клиента'}</span>
                <span style={{ font: `400 11.5px ${SANS}`, color: T.muted, ...ellipsis }}>
                  {[sameTime.length ? '+ ' + sameTime.map(s => clientOf.get(s.client_id)?.name).filter(Boolean).join(', ') : null,
                    emp(next.operator_id || next.smm_id)?.name || 'никто не назначен'].filter(Boolean).join(' · ')}
                </span>
              </span>
            )}
          </div>
          <div style={{ position: 'relative', height: 28 }}>
            <div style={{ position: 'absolute', left: 0, right: 0, top: 6, height: 2, borderRadius: 1, background: T.track }} />
            <div style={{ position: 'absolute', left: 0, top: 6, height: 2, borderRadius: 1, background: T.accent, width: pos(nowH) }} />
            {todayList.filter(s => s.time_start).map(s => (
              <span key={s.id} style={{
                position: 'absolute', top: 2, width: 10, height: 10, borderRadius: 4, marginLeft: -5,
                border: `2px solid var(--g-bg)`, left: pos(toH(s.time_start)),
                background: clientOf.get(s.client_id)?.color || T.muted,
              }} />
            ))}
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, display: 'flex', justifyContent: 'space-between', color: T.faint, ...mono(700, 9, '0') }}>
              {ticks.map(h => <span key={h}>{String(h).padStart(2, '0')}</span>)}
            </div>
          </div>
        </Tile>

        {/* Нужна съёмка */}
        <Tile
          onClick={() => setSheet('need')}
          style={need.length ? { background: tint('var(--g-alert-dot)', 10), border: `1px solid ${tint('var(--g-alert-dot)', 38)}` } : null}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            {need.length > 0 && <span className="pb-pulse" style={{ width: 7, height: 7, borderRadius: '50%', background: T.hotDot, flex: 'none' }} />}
            <span style={{ color: need.length ? T.hot : T.muted, ...mono(700, 9.5, '.08em') }}>НУЖНА СЪЁМКА</span>
          </div>
          {need.length === 1 ? (
            <>
              <span style={{ font: `600 28px/1 ${OSW}`, color: T.text, ...ellipsis }}>{need[0].client.name}</span>
              <span style={{ font: `400 12px ${SANS}`, color: T.hot }}>{gapText(need[0])} без съёмки</span>
            </>
          ) : need.length > 1 ? (
            <>
              <span style={{ font: `600 28px/1 ${OSW}`, color: T.text }}>
                {need.length} <span style={{ fontSize: 15 }}>{plural(need.length, 'проект', 'проекта', 'проектов')}</span>
              </span>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {need.slice(0, 12).map(g => <span key={g.client.id} style={{ width: 8, height: 8, borderRadius: 3, background: g.client.color || T.muted }} />)}
              </div>
              <span style={{ font: `400 12px ${SANS}`, color: T.hot, ...ellipsis }}>дольше всех — {need[0].client.name}, {gapText(need[0])}</span>
            </>
          ) : (
            <>
              <span style={{ font: `600 28px/1 ${OSW}`, color: T.accentText }}>✓</span>
              <span style={{ font: `400 12px ${SANS}`, color: T.muted }}>всем назначены</span>
            </>
          )}
        </Tile>

        {/* Долг по постам */}
        <Tile onClick={() => setSheet('debt')}>
          <span style={{ color: T.muted, ...mono(700, 9.5, '.08em') }}>ДОЛГ ПО ПОСТАМ</span>
          <span style={{ font: `600 28px/1 ${OSW}`, color: debtSum ? T.hot : T.accentText }}>
            {monthData ? debtSum : '…'} <span style={{ fontSize: 15, color: T.text }}>{plural(debtSum, 'пост', 'поста', 'постов')}</span>
          </span>
          <span style={{ font: `400 12px/1.35 ${SANS}`, color: T.muted, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {debtors.length ? debtors.map(d => d.name).join(', ') : 'все идут по графику'}
          </span>
        </Tile>

        {/* Клиенты */}
        <Tile span onClick={() => setSheet('clients')} style={{ padding: '14px 16px', flexDirection: 'row', gap: 16, alignItems: 'center' }}>
          <span style={{
            width: 62, height: 62, borderRadius: '50%', flex: 'none', display: 'grid', placeItems: 'center',
            background: `conic-gradient(var(--g-warn-dot) ${planPct}%, var(--g-track) 0)`,
          }}>
            <span style={{ width: 48, height: 48, borderRadius: '50%', background: T.bg, display: 'grid', placeItems: 'center', font: `500 17px ${OSW}`, color: T.text }}>
              {planPct}%
            </span>
          </span>
          <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ font: `700 15px ${SANS}`, color: T.text }}>Клиенты · {clientsCount}</span>
              <span style={{ color: T.muted, fontSize: 14 }}>↗</span>
            </span>
            <span style={{ font: `400 12px ${SANS}`, color: T.muted }}>План постов в {MONTHS_PREP[ym[1]]}</span>
            <span style={{ display: 'flex', gap: 3, height: 6 }}>
              {['ok', 'mid', 'lag'].filter(k => counts[k]).map(k => (
                <span key={k} style={{ flex: counts[k], borderRadius: 3, background: STATUS_FILL[k] }} />
              ))}
              {!plans.length && <span style={{ flex: 1, borderRadius: 3, background: T.track }} />}
            </span>
            <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap', color: T.muted, ...mono(700, 9, '.02em') }}>
              <span>{counts.ok} В ГРАФИКЕ</span><span>{counts.mid} ДОГОНЯЮТ</span><span>{counts.lag} ОТСТАЮТ</span>
            </span>
          </span>
        </Tile>

        {/* Команда */}
        <Tile span onClick={() => setSheet('team')} style={{ padding: '14px 16px', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span style={{ font: `700 15px ${SANS}`, color: T.text }}>Команда · {MONTHS_LOW[ym[1]]}</span>
            <span style={{ font: `500 18px ${OSW}`, color: GRADE[grade(teamAvg)] }}>{teamAvg === null ? '—' : `${teamAvg}%`}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', paddingRight: 8, minWidth: 0, overflow: 'hidden' }}>
              {people.map(e => {
                const g = grade(e.score)
                return (
                  <span key={e.id} style={{
                    width: 32, height: 32, marginRight: -8, borderRadius: '50%', flex: 'none',
                    border: `2px solid var(--g-bg)`, display: 'grid', placeItems: 'center',
                    background: GRADE_FILL[g], color: g === 'none' ? T.muted : 'var(--g-accent-ink)', ...mono(700, 11, '0'),
                  }}>
                    {e.name.slice(0, 1).toUpperCase()}
                  </span>
                )
              })}
            </div>
            <span style={{ flex: 'none', color: T.muted, ...mono(700, 9.5, '.05em') }}>
              {teamOk} В НОРМЕ · {scored.length - teamOk} ОТСТАЮТ
            </span>
          </div>
        </Tile>

        {/* Пуши */}
        <Tile onClick={() => setSheet('push')} style={{ gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ font: `700 14px ${SANS}`, color: T.text }}>Пуши</span>
            {pushCan && (
              <PushSwitch
                on={push.on}
                disabled={push.busy}
                onChange={async v => {
                  const ok = await (v ? push.enable() : push.disable())
                  if (ok) flash(v ? 'Уведомления включены' : 'Уведомления выключены')
                }}
              />
            )}
          </div>
          <span style={{ font: `400 12px/1.35 ${SANS}`, color: T.muted }}>
            {push.loading ? 'Проверяем…' : pushNote(push) ? 'Не включить здесь — подробнее' : `${push.on ? 'Включены' : 'Выключены'} на этом устройстве`}
          </span>
        </Tile>

        {/* Тема */}
        <Tile onClick={() => setSetting(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length][0])} style={{ gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 28 }}>
            <span style={{ font: `700 14px ${SANS}`, color: T.text }}>Тема</span>
            <span style={{ display: 'flex', gap: 4 }}>
              {THEMES.map(t => <span key={t[0]} style={{ width: 8, height: 8, borderRadius: '50%', background: t === theme ? T.accent : T.track }} />)}
            </span>
          </div>
          <span style={{ color: T.accentText, ...mono(700, 11, '.08em') }}>{theme[1]} ↻</span>
        </Tile>

        {/* Нижний ряд */}
        <div style={{ gridColumn: 'span 2', display: 'grid', gridTemplateColumns: [can('clients') && '1fr', isAdmin && '1fr', 'auto'].filter(Boolean).join(' '), gap: 10 }}>
          {can('clients') && <SmallBtn onClick={() => navigate('/clients')}>Клиенты и цвета</SmallBtn>}
          {isAdmin && <SmallBtn onClick={() => navigate('/settings')}>Настройки</SmallBtn>}
          <button
            onClick={logout}
            style={{
              height: 46, padding: '0 16px', borderRadius: 16, background: 'transparent',
              border: `1px solid ${tint('var(--g-alert-dot)', 50)}`, color: T.hot, ...mono(700, 10, '.08em'),
            }}
          >
            ВЫЙТИ
          </button>
        </div>
      </div>

      {/* ── Шторки ── */}

      <Sheet open={sheet === 'shoots'} title="Расписание · 2 недели" onClose={() => setSheet(null)}>
        {upcoming.length === 0 && <Note>Съёмок в ближайшие две недели нет.</Note>}
        {groupByDay(upcoming).map(g => (
          <div key={g.date} style={{ marginBottom: 10 }}>
            <div style={{ margin: '0 4px 4px', color: g.date === today ? T.accentText : T.muted, ...mono(700, 10, '.08em') }}>
              {g.date === today ? 'СЕГОДНЯ' : g.date === addDaysIso(today, 1) ? 'ЗАВТРА' : DOW[parseYmd(g.date).getDay()]} · {dm(g.date)}
            </div>
            {g.items.map((s, i) => {
              const c = clientOf.get(s.client_id)
              return (
                <button
                  key={s.id}
                  onClick={() => navigate(`/shoots?date=${s.shoot_date}`)}
                  style={{
                    width: '100%', display: 'grid', gridTemplateColumns: '44px minmax(0,1fr) auto', gap: 10, alignItems: 'center',
                    padding: '10px 4px', background: 'none', border: 'none', textAlign: 'left',
                    borderTop: i ? '1px solid var(--g-line-2)' : 'none',
                  }}
                >
                  <span style={{ color: T.text, ...mono(700, 12, '0') }}>{hm(s.time_start) || '—'}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span style={{ width: 8, height: 8, borderRadius: 3, flex: 'none', background: c?.color || T.muted }} />
                    <span style={{ font: `700 14px ${SANS}`, color: T.text, ...ellipsis }}>{c?.name || 'Без клиента'}</span>
                  </span>
                  <span style={{ color: s.operator_id ? T.muted : T.hot, ...mono(700, 9.5, '.04em') }}>
                    {(emp(s.operator_id)?.name || 'никто').toUpperCase()}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </Sheet>

      <Sheet open={sheet === 'need'} title={`Нужна съёмка · ${need.length}`} onClose={() => setSheet(null)}>
        <Note>Не снимали дольше {SHOOT_GAP_DAYS} дней, и съёмка ещё не назначена. Сначала самые давние.</Note>
        {needRows.length === 0 ? (
          <Note>Всем клиентам съёмка назначена.</Note>
        ) : (
          <Box>
            {needRows.map((g, i) => (
              <NeedRow
                key={g.client.id}
                first={i === 0}
                gap={g}
                done={assigned[g.client.id]}
                today={today}
                team={base.employees.filter(e => e.role === 'operator' || e.role === 'smm')}
                onCreate={form => createShoot(g.client, form)}
              />
            ))}
          </Box>
        )}
      </Sheet>

      <Sheet open={sheet === 'debt'} title={`Долг по постам · ${debtSum}`} onClose={() => setSheet(null)}>
        <Note>Клиенты, у которых в {MONTHS_PREP[ym[1]]} выложено меньше постов, чем положено по графику на сегодня. «Напомнить» — бот напишет в чат с темой «Посты».</Note>
        {debtors.length === 0 && <Note>Все идут по графику.</Note>}
        {debtors.map(p => {
          const c = clientOf.get(p.id)
          const who = c ? postsOwner(c, base.employees) : null
          const sent = reminded[p.id]
          return (
            <div key={p.id} style={{
              padding: 14, borderRadius: 18, display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 4,
              background: tint('var(--g-alert-dot)', 7), border: `1px solid ${tint('var(--g-alert-dot)', 30)}`,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, flex: 'none', background: p.color || T.muted }} />
                  <span style={{ font: `800 15px ${SANS}`, color: T.text, ...ellipsis }}>{p.name}</span>
                </span>
                <span style={{ font: `500 22px/1 ${OSW}`, color: T.hot }}>−{p.debt}</span>
              </div>
              <span style={{ color: T.muted, ...mono(700, 9.5, '.05em') }}>
                ВЫЛОЖЕНО {p.done} · ПО ГРАФИКУ {p.expected} · ПЛАН {p.plan}{who ? ` · ${who.name.toUpperCase()}` : ''}
              </span>
              <div style={{ display: 'flex', gap: 3, height: 5 }}>
                {p.done > 0 && <span style={{ flex: p.done, borderRadius: 3, background: T.accent }} />}
                <span style={{ flex: p.debt, borderRadius: 3, background: T.hotDot }} />
                {p.plan - p.expected > 0 && <span style={{ flex: p.plan - p.expected, borderRadius: 3, background: T.track }} />}
              </div>
              <ActionBtn done={sent} onClick={() => !sent && remind(p)} height={40}>
                {sent ? 'НАПОМИНАНИЕ ОТПРАВЛЕНО ✓' : `НАПОМНИТЬ${who ? ' · ' + who.name.toUpperCase() : ''}`}
              </ActionBtn>
            </div>
          )
        })}
      </Sheet>

      <Sheet open={sheet === 'clients'} title="Клиенты · план постов" onClose={() => setSheet(null)}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
          {[['all', 'Все', T.muted], ['ok', 'В графике', T.accent], ['mid', 'Догоняют', T.warnDot], ['lag', 'Отстают', T.hotDot]].map(([k, label, dot]) => {
            const on = filter === k
            const n = k === 'all' ? plans.length : counts[k]
            return (
              <button
                key={k}
                onClick={() => setFilter(k)}
                style={{
                  height: 32, padding: '0 11px', borderRadius: 10, display: 'flex', gap: 6, alignItems: 'center',
                  border: `1px solid ${on ? T.accentText : T.hair}`, background: on ? T.accentDim : T.surface,
                  color: on ? T.accentText : T.text2, font: `700 12px ${SANS}`,
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: dot }} />
                {label}
                <span style={{ opacity: 0.65, ...mono(500, 10, '0') }}>{n}</span>
              </button>
            )
          })}
        </div>
        {plans
          .filter(p => filter === 'all' || planStatus(p) === filter)
          .sort((a, b) => (a.expected ? a.done / a.expected : 9) - (b.expected ? b.done / b.expected : 9))
          .map((p, i) => {
            const g = gaps.find(x => x.client.id === p.id)
            const st = planStatus(p)
            const hot = p.debt > 0 || g?.needs
            const meta = p.debt > 0
              ? `ДОЛГ ${p.debt} · ${p.done}/${p.expected} ПО ГРАФИКУ`
              : shootNote(g)
            const w = p.plan ? Math.max(Math.round((Math.min(p.done, p.plan) / p.plan) * 100), 3) : 3
            return (
              <button
                key={p.id}
                onClick={() => navigate(`/client/${p.id}`)}
                style={{
                  width: '100%', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 64px', gap: 12, alignItems: 'center',
                  padding: '12px 4px', background: 'none', border: 'none', textAlign: 'left',
                  borderTop: i ? '1px solid var(--g-line-2)' : 'none',
                }}
              >
                <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 3, flex: 'none', background: p.color || T.muted }} />
                  <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ font: `700 14px ${SANS}`, color: T.text, ...ellipsis }}>{p.name}</span>
                    <span style={{ color: hot ? T.hot : T.faint, ...mono(700, 9.5, '.02em'), ...ellipsis }}>{meta}</span>
                  </span>
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                  <span style={{ color: T.text, ...mono(700, 11, '0') }}>{p.done}/{p.plan}</span>
                  <span style={{ width: '100%', height: 4, borderRadius: 2, background: T.track }}>
                    <span style={{ display: 'block', height: '100%', borderRadius: 2, width: `${w}%`, background: STATUS_FILL[st] }} />
                  </span>
                </span>
              </button>
            )
          })}
        <Note>«В графике» — выложено не меньше, чем положено к сегодня; «догоняют» — хотя бы половина; «отстают» — меньше половины.</Note>
      </Sheet>

      <Sheet open={sheet === 'team'} title={`Команда · ${MONTHS_LOW[ym[1]]}`} onClose={() => setSheet(null)}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
          <MonthBtn onClick={() => shiftMonth(-1)} aria="Предыдущий месяц">‹</MonthBtn>
          <MonthBtn onClick={() => shiftMonth(1)} aria="Следующий месяц" disabled={isCurrentMonth}>›</MonthBtn>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) repeat(3,34px)', gap: 6, padding: '0 4px', color: T.faint, ...mono(700, 9, '.06em') }}>
          <span /><span style={{ textAlign: 'center' }}>С</span><span style={{ textAlign: 'center' }}>П</span><span style={{ textAlign: 'center' }}>В</span>
        </div>
        {people.map((e, i) => (
          <button
            key={e.id}
            onClick={() => onOpenEmployee(e.id)}
            style={{
              width: '100%', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) repeat(3,34px)', gap: 6, alignItems: 'center',
              padding: '10px 4px', background: 'none', border: 'none', textAlign: 'left',
              borderTop: i ? '1px solid var(--g-line-2)' : 'none',
            }}
          >
            <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
              <span style={{ font: `700 13.5px ${SANS}`, color: T.text, ...ellipsis }}>{e.name}</span>
              <span style={{ color: T.faint, ...mono(700, 9, '.04em') }}>
                {e.role === 'smm' ? 'SMM' : 'ОПЕР.'} · {e.clients} {plural(e.clients, 'КЛИЕНТ', 'КЛИЕНТА', 'КЛИЕНТОВ')}
              </span>
            </span>
            {[e.kpi.stories, e.kpi.plan, e.kpi.onTime].map((k, j) => (
              <span key={j} style={{ textAlign: 'center', color: k && k.pct !== null ? GRADE[grade(k.pct)] : T.faint, ...mono(700, 12, '0') }}>
                {k && k.pct !== null ? k.pct : '—'}
              </span>
            ))}
          </button>
        ))}
        <Note>С — норма сторис, П — план постов, В — выкладка в срок, в процентах. Нажмите на человека, чтобы открыть его профиль.</Note>
      </Sheet>

      <Sheet open={sheet === 'push'} title="Уведомления" onClose={() => setSheet(null)}>
        <Notifications flash={flash} push={push} titled={false} />
      </Sheet>

      <Sheet open={sheet === 'me'} title="Личные данные" onClose={() => { setSheet(null); setNameDraft(null) }}>
        {me ? (
          <Box>
            <label style={{ ...row(true), cursor: 'pointer' }}>
              <span style={{ font: `500 13.5px ${SANS}`, color: T.text }}>Фото профиля</span>
              <span style={{ marginLeft: 'auto', color: T.accentText, ...mono(600, 10.5, '.06em') }}>{me.avatar_url ? 'ЗАМЕНИТЬ' : 'ЗАГРУЗИТЬ'}</span>
              <input type="file" accept="image/*" onChange={e => { uploadAvatar(e.target.files?.[0]); e.target.value = '' }} style={{ display: 'none' }} />
            </label>
            {nameDraft === null ? (
              <button onClick={() => setNameDraft(me.name || '')} style={{ ...row(false), width: '100%', background: 'none', textAlign: 'left' }}>
                <span style={{ font: `500 13.5px ${SANS}`, color: T.text }}>Имя в приложении</span>
                <span style={{ marginLeft: 'auto', color: T.muted, ...mono(500, 10.5, '.06em') }}>{(me.name || '—').toUpperCase()} →</span>
              </button>
            ) : (
              <form
                onSubmit={async e => { e.preventDefault(); if (await savePersonal({ p_name: nameDraft })) setNameDraft(null) }}
                style={{ ...row(false), flexDirection: 'column', alignItems: 'stretch', gap: 10 }}
              >
                <input
                  autoFocus value={nameDraft} maxLength={24} onChange={e => setNameDraft(e.target.value)}
                  style={{ width: '100%', minHeight: 44, padding: '11px 13px', borderRadius: 12, background: T.surface2, border: `1px solid ${T.soft}`, color: T.text, font: `500 14px ${SANS}`, outline: 'none' }}
                />
                <ActionBtn height={44} disabled={saving}>{saving ? 'СОХРАНЯЕМ…' : 'СОХРАНИТЬ'}</ActionBtn>
              </form>
            )}
          </Box>
        ) : (
          <Note>Профиль не связан с карточкой сотрудника: фото и имя здесь не меняются.</Note>
        )}
      </Sheet>

      <style>{`
        @keyframes pb-pulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--g-alert-dot) 60%, transparent) } 100% { box-shadow: 0 0 0 6px transparent } }
        .pb-pulse { animation: pb-pulse 2s infinite }
        .pb-tile:active { filter: brightness(1.15) }
      `}</style>
    </div>
  )
}

/* ── Части ── */

function gapText(g) {
  return g.gap === null ? `${SHOOT_LOOKBACK_DAYS}+ дн.` : `${g.gap} дн.`
}

function shootNote(g) {
  if (!g) return ''
  if (g.next) return `СЪЁМКА ${dm(g.next)}`
  if (g.gap === null) return 'СЪЁМОК НЕ БЫЛО'
  if (g.gap === 0) return 'СНИМАЛИ СЕГОДНЯ'
  return `СЪЁМКА ${g.gap} ДН. НАЗАД`
}

function groupByDay(list) {
  const out = []
  for (const s of list) {
    const last = out[out.length - 1]
    if (last && last.date === s.shoot_date) last.items.push(s)
    else out.push({ date: s.shoot_date, items: [s] })
  }
  return out
}

function Tile({ span = false, onClick, style, children }) {
  return (
    <div
      role="button"
      tabIndex={0}
      className="pb-tile"
      onClick={onClick}
      onKeyDown={e => { if (e.key === 'Enter') onClick?.() }}
      style={{
        gridColumn: span ? 'span 2' : undefined, minWidth: 0,
        padding: 14, borderRadius: 22, background: T.surface, border: `1px solid ${T.hair}`,
        display: 'flex', flexDirection: 'column', gap: 8, cursor: 'pointer',
        ...style,
      }}
    >
      {children}
    </div>
  )
}

function SmallBtn({ onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{ height: 46, borderRadius: 16, background: T.surface, border: `1px solid ${T.hair}`, color: T.text, font: `700 12.5px ${SANS}`, minWidth: 0 }}
    >
      {children}
    </button>
  )
}

function ActionBtn({ done = false, onClick, height = 34, disabled = false, children }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        height, padding: '0 12px', borderRadius: height > 36 ? 13 : 11, flex: 'none',
        border: done ? `1px solid ${tint('var(--g-accent-text)', 40)}` : 'none',
        background: done ? 'transparent' : T.accent, color: done ? T.accentText : T.onAccent,
        opacity: disabled ? 0.6 : 1, ...mono(700, 10, '.06em'),
      }}
    >
      {children}
    </button>
  )
}

function MonthBtn({ onClick, aria, disabled, children }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={aria}
      style={{ width: 30, height: 30, borderRadius: 10, border: 'none', background: T.surface2, color: disabled ? T.faint : T.text, opacity: disabled ? 0.5 : 1, ...mono(700, 14, '0') }}
    >
      {children}
    </button>
  )
}

function Box({ children }) {
  return <div style={{ background: T.surface, border: `1px solid ${T.hair}`, borderRadius: 18, overflow: 'hidden' }}>{children}</div>
}

function Note({ children }) {
  return <p style={{ margin: '0 4px 8px', font: `400 12.5px/1.5 ${SANS}`, color: T.muted }}>{children}</p>
}

const row = first => ({
  display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '14px 15px',
  border: 'none', borderTop: first ? 'none' : '1px solid var(--g-line-2)',
})

// Строка «Нужна съёмка»: «Назначить» раскрывает день, время и того, кто
// снимает; «Создать» ставит съёмку в расписание со статусом «план».
function NeedRow({ first, gap: g, done, today, team, onCreate }) {
  const c = g.client
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ date: addDaysIso(today, 1), time: '', op: c.operator_id || c.smm_id || '' })
  const days = g.gap === null ? null : g.gap

  const field = { minHeight: 40, padding: '8px 10px', borderRadius: 11, background: T.surface2, border: `1px solid ${T.soft}`, color: T.text, font: `500 13px ${SANS}`, outline: 'none', minWidth: 0 }

  return (
    <div style={{ borderTop: first ? 'none' : '1px solid var(--g-line-2)', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 12, alignItems: 'center' }}>
        <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
          <span style={{ width: 9, height: 9, borderRadius: 3, flex: 'none', background: c.color || T.muted }} />
          <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ font: `700 14px ${SANS}`, color: T.text, ...ellipsis }}>{c.name}</span>
            <span style={{ color: days === null || days >= 8 ? T.hot : T.warn, ...mono(700, 9.5, '.05em') }}>
              {days === null ? `${SHOOT_LOOKBACK_DAYS}+ ДН. · СЪЁМОК НЕ БЫЛО` : `${days} ДН. · БЫЛА ${dm(g.last)}`}
            </span>
          </span>
        </span>
        {done ? (
          <ActionBtn done>{dm(done)} ✓</ActionBtn>
        ) : (
          <ActionBtn done={open} onClick={() => setOpen(v => !v)}>{open ? 'ОТМЕНА' : 'НАЗНАЧИТЬ'}</ActionBtn>
        )}
      </div>
      {open && !done && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 92px', gap: 8 }}>
          <input type="date" value={form.date} min={today} onChange={e => setForm({ ...form, date: e.target.value })} style={field} />
          <input type="time" value={form.time} onChange={e => setForm({ ...form, time: e.target.value })} style={field} />
          <select value={form.op} onChange={e => setForm({ ...form, op: e.target.value })} style={{ ...field, gridColumn: 'span 2' }}>
            <option value="">Кто снимает — не выбран</option>
            {team.map(e => <option key={e.id} value={e.id}>{e.name} · {e.role === 'smm' ? 'SMM' : 'оператор'}</option>)}
          </select>
          <div style={{ gridColumn: 'span 2', display: 'flex' }}>
            <button
              disabled={busy || !form.date}
              onClick={async () => { setBusy(true); const ok = await onCreate(form); setBusy(false); if (ok) setOpen(false) }}
              style={{ flex: 1, height: 40, borderRadius: 12, border: 'none', background: T.accent, color: T.onAccent, opacity: busy ? 0.6 : 1, ...mono(700, 11, '.06em') }}
            >
              {busy ? 'СОЗДАЁМ…' : `ПОСТАВИТЬ СЪЁМКУ НА ${dm(form.date)}`}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
