// «Общий показатель» и «Аналитика» на главной телефона. Только счёт, без запросов.
//
// Всё считается по законченным дням, сегодня не входит: утром показатель иначе
// каждый день падал бы, а к вечеру возвращался.
//
//   сторис  сколько вышло к 12:00 от нормы пакета (замеры бота stories_daily);
//   посты   сколько вышло от числа обязательных дней (lib/postDays.js).
//
// Сверх нормы не засчитываем: иначе один клиент с лишними постами закрывал бы
// другого, у которого пусто. Общий показатель — среднее двух процентов, а если
// человек ведёт только посты, то один процент постов. Это не KPI из профиля.

import { duties } from '../lib/packages'
import { planStateRow } from '../lib/postPlan'
import { requiredDays } from '../lib/postDays'
import { addDaysIso, dowOf } from '../lib/staffKpi'

/** Сколько дней истории нужно: месяц аналитики длиннее всего остального. */
export const HISTORY_DAYS = 30
const CHART_DAYS = 14
const WEEK = 7

const sum = (list, f) => list.reduce((n, x) => n + f(x), 0)
const pct = ({ done, plan }) => (plan ? (done / plan) * 100 : null)
const daysTo = (end, n) => Array.from({ length: n }, (_, i) => addDaysIso(end, i - n + 1))

/**
 * @param raw      { shoots, media, planPosts, stories } за HISTORY_DAYS дней
 * @param clients  клиенты, которых видит человек
 * @returns { index, periods }
 *   index    { value, delta, points, from, to, stories, posts, before } или null
 *   periods  { week, month }: { stories, posts, shoots } с итогами и рядом по дням
 */
export function homeStats(raw, clients, { isAdmin, emp, today }) {
  const last = addDaysIso(today, -1)

  const storyRows = raw.stories.filter(r => r.plan > 0 && (isAdmin || duties(r, emp).stories))
  // Клиент, у которого план периода уже закрыт, никому ничего не должен.
  const owing = clients.filter(c => (c.period_plan ?? c.total_posts) > 0 && planStateRow(c).left > 0)
  const out = new Map() // клиент → день → сколько постов вышло
  const add = (id, day) => {
    if (!out.has(id)) out.set(id, new Map())
    out.get(id).set(day, (out.get(id).get(day) || 0) + 1)
  }
  const linked = new Map(clients.map(c => [c.id, Boolean(c.instagram_account_id)]))
  for (const m of raw.media) if (linked.get(m.client_id)) add(m.client_id, m.published_on)
  for (const p of raw.planPosts) if (linked.get(p.client_id) === false && p.post_type !== 'stories') add(p.client_id, p.publish_date)
  const shoots = raw.shoots.filter(s => s.status !== 'cancelled' && (isAdmin || s.operator_id === emp || s.smm_id === emp))

  const storiesIn = days => {
    const rows = storyRows.filter(r => r.day >= days[0] && r.day <= days[days.length - 1])
    return { done: sum(rows, r => Math.min(r.done, r.plan)), plan: sum(rows, r => r.plan) }
  }
  const postsIn = days => {
    let done = 0
    let plan = 0
    for (const c of owing) {
      const need = requiredDays(c)
      const since = (c.created_at || '').slice(0, 10)
      const norm = Math.min(c.period_plan ?? c.total_posts, days.filter(d => d >= since && need.includes(dowOf(d))).length)
      plan += norm
      done += Math.min(norm, sum(days, d => out.get(c.id)?.get(d) || 0))
    }
    return { done, plan }
  }

  const at = end => {
    const days = daysTo(end, WEEK)
    const stories = storiesIn(days)
    const posts = postsIn(days)
    const parts = [pct(stories), pct(posts)]
    const known = parts.filter(p => p !== null)
    return { stories, posts, parts, value: known.length ? sum(known, p => p) / known.length : null, from: days[0], to: end }
  }

  const now = at(last)
  const before = at(addDaysIso(last, -WEEK))
  // Сравниваем одинаковое с одинаковым: если неделю назад сторис ещё не
  // замеряли, разница показала бы не работу, а начало замеров.
  const same = now.value !== null && now.parts.every((p, i) => (p === null) === (before.parts[i] === null))
  const points = daysTo(last, CHART_DAYS).map(d => at(d).value).filter(v => v !== null)

  const period = n => {
    const days = daysTo(last, n)
    const past = shoots.filter(s => s.shoot_date >= days[0] && s.shoot_date <= last)
    return {
      from: days[0],
      to: last,
      stories: { ...storiesIn(days), days: days.map(d => { const r = storiesIn([d]); return r.plan ? r.done / r.plan : 0 }) },
      posts: { ...postsIn(days), days: days.map(d => sum(clients, c => out.get(c.id)?.get(d) || 0)) },
      shoots: { done: past.length, days: days.map(d => past.filter(s => s.shoot_date === d).length) },
    }
  }

  return {
    index: now.value === null ? null : {
      ...now,
      value: Math.round(now.value),
      before: same ? Math.round(before.value) : null,
      delta: same ? Math.round(now.value) - Math.round(before.value) : null,
      points,
    },
    periods: { week: period(WEEK), month: period(HISTORY_DAYS) },
  }
}
