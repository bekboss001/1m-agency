// KPI сотрудника за месяц и то, что требует его внимания.
//
// Только счёт, без запросов: данные грузит useStaffProfile. Так одни и те же
// цифры видят телефон и компьютер, а проверить счёт можно без базы.
//
// Четыре KPI. Первые три засчитываются тому, чья это работа по пакету клиента
// (duties в packages.js): в Standart и Ultra сторис на SMM, посты на
// операторе; в Mini и TikTok всё на одном человеке.
//
//   Норма сторис     — в сколько дней норма пакета закрыта к 12:00. Считается
//                      по замерам бота (stories_daily): Instagram задним числом
//                      сторис не отдаёт, поэтому история идёт с первого замера.
//   План постов      — сколько вышло за месяц против плана клиента.
//   Выкладка в срок  — в сколько вторников, пятниц и воскресений пост вышел.
//   Приход вовремя   — в сколько рабочих дней человек отметился в офисе не
//               позже начала дня с запасом (db/office.sql). Клиентов здесь нет.
//
// Поправки владельца (db/kpi_adjustments.sql) применяются здесь же:
//   excuse    — пропущенный день не учитывается вовсе, ни в числителе, ни в
//               знаменателе: задержка не по вине человека не должна ни
//               снижать, ни повышать KPI;
//   plan_cut  — план постов клиента на месяц меньше;
//   override  — итоговый процент выставлен руками, автоматический остаётся
//               рядом, чтобы было видно, от чего ушли.
//
// Все даты — строки 'YYYY-MM-DD' по Астане. Арифметика через UTC, чтобы
// браузер в другом поясе не сдвигал дни.

// С расширением: этот файл импортирует и сервер (server/push.js), а Node без
// него модуль не найдёт.
import { duties, hasPostDays } from './packages.js'

// Съёмки не было дольше этого — пора снимать.
export const SHOOT_GAP_DAYS = 6

// Насколько назад смотрим в поисках последней съёмки. Дальше «давно», и точное
// число уже ничего не меняет.
export const SHOOT_LOOKBACK_DAYS = 60

// Дни выкладки постов: вторник, пятница, воскресенье (воскресенье нулевое).
export const POST_DAYS = [2, 5, 0]

const DAY = 86400000
const toMs = iso => Date.parse(iso + 'T00:00:00Z')
const toIso = ms => new Date(ms).toISOString().slice(0, 10)

export const addDaysIso = (iso, n) => toIso(toMs(iso) + n * DAY)
export const daysBetween = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY)
export const dowOf = iso => new Date(toMs(iso)).getUTCDay()

/** Первый и последний день месяца. month — с нуля, как у Date. */
export function monthBounds(year, month) {
  return {
    year,
    month,
    from: toIso(Date.UTC(year, month, 1)),
    to: toIso(Date.UTC(year, month + 1, 0)),
  }
}

export const pct = (a, b) => (b ? Math.round((a / b) * 100) : null)

/**
 * KPI сотрудника за месяц.
 *
 * Возвращает по каждому KPI объект или null, если этот KPI к человеку не
 * относится (например, у SMM в Standart нет постов). Объект с total = 0 —
 * KPI его, но считать пока нечего: месяц только начался или замеров ещё нет.
 *
 * @param emp         id сотрудника
 * @param clients     активные клиенты: { id, name, color, package, smm_id,
 *                    operator_id, total_posts, instagram_account_id }
 * @param month       { from, to } из monthBounds
 * @param today       'YYYY-MM-DD'
 * @param media       публикации Instagram за месяц: { client_id, published_on }
 * @param firstMedia  { client_id: 'YYYY-MM-DD' } — первая известная публикация
 * @param planPosts   выпущенные посты КП за месяц: { client_id, publish_date, post_type }
 * @param stories     замеры сторис за месяц: строки stories_daily
 * @param adjustments поправки владельца за месяц: строки kpi_adjustments
 * @param office      { rules, marks, shoots, since } или null, пока отметки не
 *                    включены; since — { employee_id: 'YYYY-MM-DD' }, с какого
 *                    дня человек в команде
 */
export function staffKpi({ emp, clients = [], month, today, media = [], firstMedia = {}, planPosts = [], stories = [], adjustments = [], office = null }) {
  const adj = adjustmentsFor(adjustments, emp, month)
  return {
    stories: withOverride(storiesKpi({ emp, clients, month, stories, adj }), adj.override.stories),
    plan: withOverride(planKpi({ emp, clients, month, today, media, planPosts, adj }), adj.override.plan),
    onTime: withOverride(onTimeKpi({ emp, clients, month, today, media, firstMedia, adj }), adj.override.onTime),
    office: withOverride(officeKpi({ emp, month, today, office, adj }), adj.override.office),
  }
}

/* ── Поправки владельца ─────────────────────────────────────────────────── */

/** Поправки человека за месяц, разложенные для быстрого поиска. */
export function adjustmentsFor(rows, emp, month) {
  const out = { excuse: new Map(), planCut: new Map(), override: {} }
  for (const r of rows || []) {
    if (r.employee_id !== emp) continue
    if (r.kind === 'excuse' && r.day >= month.from && r.day <= month.to) {
      out.excuse.set(`${r.metric}|${r.client_id}|${r.day}`, r)
    } else if (r.kind === 'plan_cut' && r.month === month.from) {
      out.planCut.set(r.client_id, r)
    } else if (r.kind === 'override' && r.month === month.from) {
      out.override[r.metric] = r
    }
  }
  return out
}

// Итог руками: процент заменяется, автоматический остаётся в auto.
function withOverride(k, o) {
  if (!k || !o) return k
  return { ...k, auto: k.pct, pct: o.amount, override: { id: o.id, pct: o.amount, reason: o.reason } }
}

/**
 * Тот же KPI без следов поправок: таким его видит сам сотрудник и чат бота.
 * Итог остаётся с поправкой, но что он поправлен, на сколько и почему, знает
 * только владелец.
 *
 * Если итог метрики выставлен руками, счёт («7 из 10») и строки по клиентам
 * тоже уходят: рядом с другим процентом они выдали бы правку. Вместо них null.
 */
export function staffView(kpi) {
  const days = k => (!k ? null : k.override
    ? { hit: null, total: null, pct: k.pct, byClient: [] }
    : { hit: k.hit, total: k.total, pct: k.pct, byClient: k.byClient.map(({ excused, ...c }) => ({ ...c, excused: [] })) })
  const posts = k => (!k ? null : k.override
    ? { done: null, plan: null, expected: null, pct: k.pct, byClient: [] }
    : { done: k.done, plan: k.plan, expected: k.expected, pct: k.pct, byClient: k.byClient.map(({ cut, fullPlan, ...c }) => c) })
  // Зачтённый день из списка пропадает: сам человек увидел бы пометку.
  const office = k => (!k ? null : k.override
    ? { hit: null, total: null, pct: k.pct, days: [] }
    : { hit: k.hit, total: k.total, pct: k.pct, days: k.days.filter(d => d.state !== 'excused') })
  return { stories: days(kpi.stories), plan: posts(kpi.plan), onTime: days(kpi.onTime), office: office(kpi.office) }
}

const excuseOf = (adj, metric, clientId, day) => adj?.excuse.get(`${metric}|${clientId}|${day}`) || null

/* ── Норма сторис ───────────────────────────────────────────────────────── */

// Чья это работа, решает сама строка замера: в ней записаны пакет и люди на
// тот день. Клиента могли передать другому, и прошлый месяц не должен
// переехать на нового человека.
function storiesKpi({ emp, clients, month, stories, adj }) {
  const rows = stories.filter(r => r.day >= month.from && r.day <= month.to && duties(r, emp).stories)
  const mine = clients.some(c => duties(c, emp).stories)
  if (!rows.length && !mine) return null

  const names = new Map(clients.map(c => [c.id, c]))
  const by = new Map()
  for (const r of rows) {
    const c = names.get(r.client_id)
    const acc = by.get(r.client_id) || {
      id: r.client_id, name: c?.name || 'Клиент в архиве', color: c?.color || null,
      hit: 0, total: 0, missed: [], excused: [],
    }
    const ex = r.done >= r.plan ? null : excuseOf(adj, 'stories', r.client_id, r.day)
    if (ex) acc.excused.push({ day: r.day, done: r.done, plan: r.plan, id: ex.id, reason: ex.reason })
    else {
      acc.total += 1
      if (r.done >= r.plan) acc.hit += 1
      else acc.missed.push({ day: r.day, done: r.done, plan: r.plan })
    }
    by.set(r.client_id, acc)
  }

  const byClient = [...by.values()].sort((a, b) => ratio(a) - ratio(b))
  const hit = byClient.reduce((n, c) => n + c.hit, 0)
  const total = byClient.reduce((n, c) => n + c.total, 0)
  return { hit, total, pct: pct(hit, total), byClient }
}

/* ── План постов ────────────────────────────────────────────────────────── */

// Вышедшее считается по ленте Instagram, а у клиента без неё — по
// опубликованным постам контент-плана: больше о нём ничего не известно.
//
// Перевыполнение у одного клиента не закрывает недобор у другого: в общий
// процент идёт не больше плана каждого.
function planKpi({ emp, clients, month, today, media, planPosts, adj }) {
  const mine = clients.filter(c => duties(c, emp).posts)
  if (!mine.length) return null

  const igCount = countBy(media.filter(m => m.published_on >= month.from && m.published_on <= month.to), 'client_id')
  const kpCount = countBy(
    planPosts.filter(p => p.publish_date >= month.from && p.publish_date <= month.to && p.post_type !== 'stories'),
    'client_id',
  )

  // Сколько должно было выйти к сегодняшнему дню, если идти ровно. Для
  // прошедшего месяца это весь план, для будущего — ноль.
  const monthDays = daysBetween(month.from, month.to) + 1
  const passed = today > month.to ? monthDays : today < month.from ? 0 : daysBetween(month.from, today) + 1

  const byClient = mine.map(c => {
    const full = Number(c.total_posts) || 0
    const cut = adj?.planCut.get(c.id) || null
    const plan = Math.max(full - (cut?.amount || 0), 0)
    const done = c.instagram_account_id ? (igCount.get(c.id) || 0) : (kpCount.get(c.id) || 0)
    return {
      id: c.id, name: c.name, color: c.color || null,
      done, plan, fullPlan: full,
      cut: cut ? { id: cut.id, amount: cut.amount, reason: cut.reason } : null,
      expected: Math.floor((plan * passed) / monthDays),
      source: c.instagram_account_id ? 'instagram' : 'plan',
    }
  }).sort((a, b) => ratio({ hit: a.done, total: a.plan }) - ratio({ hit: b.done, total: b.plan }))

  const plan = byClient.reduce((n, c) => n + c.plan, 0)
  const done = byClient.reduce((n, c) => n + Math.min(c.done, c.plan), 0)
  const expected = byClient.reduce((n, c) => n + c.expected, 0)
  return { done, plan, expected, pct: pct(done, plan), byClient }
}

/**
 * План постов за месяц по каждому клиенту агентства, без привязки к человеку
 * и без поправок владельца: для сводки в профиле владельца.
 *
 * @returns [{ id, name, color, done, plan, expected, debt }]
 *   expected  сколько должно было выйти к сегодня, если идти ровно
 *   debt      насколько вышедшее отстаёт от expected (не меньше нуля)
 */
export function clientsPlan({ clients = [], month, today, media = [], planPosts = [] }) {
  const igCount = countBy(media.filter(m => m.published_on >= month.from && m.published_on <= month.to), 'client_id')
  const kpCount = countBy(
    planPosts.filter(p => p.publish_date >= month.from && p.publish_date <= month.to && p.post_type !== 'stories'),
    'client_id',
  )
  const monthDays = daysBetween(month.from, month.to) + 1
  const passed = today > month.to ? monthDays : today < month.from ? 0 : daysBetween(month.from, today) + 1
  return clients.map(c => {
    const plan = Number(c.total_posts) || 0
    const done = c.instagram_account_id ? (igCount.get(c.id) || 0) : (kpCount.get(c.id) || 0)
    const expected = Math.floor((plan * passed) / monthDays)
    return { id: c.id, name: c.name, color: c.color || null, done, plan, expected, debt: Math.max(0, expected - done) }
  })
}

/* ── Выкладка в срок ────────────────────────────────────────────────────── */

// Слот — вторник, пятница или воскресенье у клиента, чья выкладка на человеке.
// Считаются только прошедшие дни: лента сверяется ночью, и про сегодня база
// ещё не знает. И только с первой известной публикации клиента: до неё в
// базе нет его ленты, и пустые дни были бы не пропуском, а отсутствием данных.
function onTimeKpi({ emp, clients, month, today, media, firstMedia, adj }) {
  const mine = clients.filter(c => duties(c, emp).posts && c.instagram_account_id && hasPostDays(c.package))
  if (!mine.length) return null

  const posted = new Set(media.map(m => `${m.client_id}|${m.published_on}`))
  const last = today <= month.to ? addDaysIso(today, -1) : month.to

  const byClient = mine.map(c => {
    const start = firstMedia[c.id] && firstMedia[c.id] > month.from ? firstMedia[c.id] : month.from
    const acc = { id: c.id, name: c.name, color: c.color || null, hit: 0, total: 0, missed: [], excused: [] }
    if (!firstMedia[c.id]) return acc
    for (let d = start; d <= last; d = addDaysIso(d, 1)) {
      if (!POST_DAYS.includes(dowOf(d))) continue
      const hit = posted.has(`${c.id}|${d}`)
      const ex = hit ? null : excuseOf(adj, 'onTime', c.id, d)
      if (ex) { acc.excused.push({ day: d, id: ex.id, reason: ex.reason }); continue }
      acc.total += 1
      if (hit) acc.hit += 1
      else acc.missed.push(d)
    }
    return acc
  }).sort((a, b) => ratio(a) - ratio(b))

  const hit = byClient.reduce((n, c) => n + c.hit, 0)
  const total = byClient.reduce((n, c) => n + c.total, 0)
  return { hit, total, pct: pct(hit, total), byClient }
}

/* ── Приход в офис ──────────────────────────────────────────────────────── */

// Съёмка, начавшаяся не позже этого часа, отменяет опоздание (решение владельца).
const EARLY_SHOOT = '11:00'

/** Утренняя съёмка человека в этот день или null. Снимает и оператор, и СММ. */
export function earlyShoot(shoots = [], emp, day) {
  return shoots.find(s => s.shoot_date === day && s.status !== 'cancelled' && s.time_start
    && s.time_start.slice(0, 5) <= EARLY_SHOOT && (s.operator_id === emp || s.smm_id === emp)) || null
}

const minutesOf = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
/** Время отметки по Астане: 'ЧЧ:ММ'. */
export const markTime = iso => new Date(Date.parse(iso) + 5 * 3600e3).toISOString().slice(11, 16)
/** На сколько минут позже начала дня. Запас сюда не входит: он решает, опоздание ли это. */
export const lateBy = (hhmm, rules) => Math.max(0, minutesOf(hhmm) - minutesOf(rules.start_time))

/** Ждут ли в этот день в офисе вообще. */
export const officeDay = (rules, day) => Boolean(rules?.starts_on) && day >= rules.starts_on
  && rules.days.includes(dowOf(day)) && !(rules.closed || []).includes(day)

/**
 * Один рабочий день человека: { day, state, at, late, place, shoot, excuse }.
 *   ontime / late  отметка есть
 *   absent         отметки нет, а день прошёл
 *   wait           отметки нет, но день ещё идёт
 *   shoot          утром съёмка, день в счёт не идёт
 *   excused        владелец решил не считать
 */
export function officeState({ emp, day, today, rules, mark, shoots, excuse }) {
  const at = mark ? markTime(mark.arrived_at) : null
  const late = at ? lateBy(at, rules) : 0
  const base = { day, at, late, place: mark?.place || null }
  const shoot = earlyShoot(shoots, emp, day)
  if (shoot) return { ...base, state: 'shoot', shoot: shoot.time_start.slice(0, 5) }
  if (at && late <= rules.grace_min) return { ...base, state: 'ontime' }
  if (excuse) return { ...base, state: 'excused', excuse: { id: excuse.id, reason: excuse.reason } }
  return { ...base, state: at ? 'late' : day < today ? 'absent' : 'wait' }
}

/** С какого дня человек в команде: раньше его в офисе и не ждали. */
export const teamSince = employees => Object.fromEntries(employees.filter(e => e.created_at)
  .map(e => [e.id, new Date(Date.parse(e.created_at) + 5 * 3600e3).toISOString().slice(0, 10)]))

function officeKpi({ emp, month, today, office, adj }) {
  const { rules, marks = [], shoots = [], since = {} } = office || {}
  if (!rules?.starts_on || rules.starts_on > month.to || rules.starts_on > today) return null
  const from = [month.from, rules.starts_on, since[emp] || ''].sort().pop()
  const to = today < month.to ? today : month.to
  const mine = new Map(marks.filter(m => m.employee_id === emp).map(m => [m.day, m]))
  const days = []
  for (let d = from; d <= to; d = addDaysIso(d, 1)) {
    if (!officeDay(rules, d)) continue
    days.push(officeState({ emp, day: d, today, rules, mark: mine.get(d), shoots, excuse: adj?.excuse.get(`office|null|${d}`) }))
  }
  const hit = days.filter(d => d.state === 'ontime').length
  const total = hit + days.filter(d => d.state === 'late' || d.state === 'absent').length
  return { hit, total, pct: pct(hit, total), days }
}

/* ── Съёмки ─────────────────────────────────────────────────────────────── */

/**
 * Когда клиента снимали в последний раз и когда снимают в следующий.
 *
 * Прошедшая съёмка считается состоявшейся, если её не отменили: статус
 * «снято» ставят не всегда, а отменённую убирают из расписания.
 *
 * @param shoots  не отменённые съёмки: { client_id, shoot_date }
 * @returns [{ client, last, next, gap, needs, planned }], сначала те, кому
 *   пора снимать
 *   gap      дней с последней съёмки; null — не было за SHOOT_LOOKBACK_DAYS
 *   needs    съёмки не было дольше SHOOT_GAP_DAYS, и новая не назначена
 *   planned  тоже давно, но следующая уже стоит в расписании
 */
export function shootGaps({ clients = [], shoots = [], today }) {
  return clients.map(client => {
    let last = null
    let next = null
    for (const s of shoots) {
      if (s.client_id !== client.id || s.status === 'cancelled') continue
      if (s.shoot_date <= today) { if (!last || s.shoot_date > last) last = s.shoot_date }
      else if (!next || s.shoot_date < next) next = s.shoot_date
    }
    const gap = last ? daysBetween(last, today) : null
    const late = gap === null || gap > SHOOT_GAP_DAYS
    return { client, last, next, gap, needs: late && !next, planned: late && Boolean(next) }
  }).sort((a, b) => rank(b) - rank(a))
}

const rank = g => (g.needs ? 1e6 : g.planned ? 1e5 : 0) + (g.gap === null ? 9999 : g.gap)

/* ── Задачи и съёмки впереди ────────────────────────────────────────────── */

/**
 * Съёмки впереди, где человек оператор или SMM. all — все съёмки агентства:
 * так видит свой профиль владелец.
 */
export function upcomingShoots(shoots = [], emp, today, { days = 14, all = false } = {}) {
  const until = addDaysIso(today, days)
  return shoots
    .filter(s => s.status !== 'cancelled' && s.shoot_date >= today && s.shoot_date <= until)
    .filter(s => all || s.operator_id === emp || s.smm_id === emp)
    .sort((a, b) => (a.shoot_date + (a.time_start || '99')).localeCompare(b.shoot_date + (b.time_start || '99')))
}

/* ── Мелочи ─────────────────────────────────────────────────────────────── */

function countBy(rows, key) {
  const m = new Map()
  for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + 1)
  return m
}

// Для сортировки «сначала худшие»: у кого считать нечего — в конец.
const ratio = ({ hit, total }) => (total ? hit / total : 2)

/** Цвет оценки: хорошо, терпимо, плохо. */
export function grade(p) {
  if (p === null || p === undefined) return 'none'
  if (p >= 90) return 'ok'
  if (p >= 70) return 'warn'
  return 'bad'
}
