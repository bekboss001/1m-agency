// Данные новой главной телефона: запросы и счёт.
//
// Счёт отделён от запросов (summarize), чтобы его можно было проверить без базы.
// Цифры те же, что в профиле и KPI: план постов за календарный месяц считает
// clientsPlan, съёмки shootGaps и upcomingShoots (lib/staffKpi.js). Своих формул
// здесь нет, иначе главная и профиль однажды показали бы разное.

import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { today as todayIso, nowAstana } from '../lib/tz'
import { duties, storiesPlan } from '../lib/packages'
import {
  clientsPlan, shootGaps, upcomingShoots, monthBounds, addDaysIso, daysBetween, SHOOT_LOOKBACK_DAYS,
} from '../lib/staffKpi'

// Бот замеряет сторис в полдень (server/tgSchedule.js, STORIES_DEADLINE).
const STORIES_HOUR = 12
const SHOOTS_DAYS = 7

/**
 * @param raw { clients, employees, shoots, media, planPosts, stories, review }
 * @returns всё, что рисует главная
 */
export function summarize(raw, { isAdmin, emp, today, month, hour }) {
  const clients = isAdmin ? raw.clients : raw.clients.filter(c => duties(c, emp).any)
  const mine = new Map(clients.map(c => [c.id, c]))

  /* Посты месяца */
  const plans = clientsPlan({ clients, month, today, media: raw.media, planPosts: raw.planPosts })
    .filter(p => p.plan > 0)
    .map(p => ({ ...p, pct: Math.min(100, Math.round((p.done / p.plan) * 100)) }))
    // Сначала те, кто сильнее отстал, при равенстве — у кого меньше сделано.
    .sort((a, b) => b.debt - a.debt || a.pct - b.pct)
  const sum = (list, f) => list.reduce((n, x) => n + f(x), 0)
  const plan = sum(plans, p => p.plan)
  const done = sum(plans, p => Math.min(p.done, p.plan))

  return {
    clients,
    plans,
    plan,
    done,
    pct: plan ? Math.round((done / plan) * 100) : 0,
    debt: sum(plans, p => p.debt),
    // Для графика: насколько общий итог ниже ровного темпа. Меньше, чем debt:
    // там каждый клиент сам за себя, а здесь опережение одних закрывает других.
    expected: sum(plans, p => p.expected),
    behind: Math.max(0, sum(plans, p => p.expected) - done),
    lagging: plans.filter(p => p.debt > 0).length,
    daysLeft: daysBetween(today, month.to),
    pace: paceOf({ plans, mine, month, today, media: raw.media, planPosts: raw.planPosts }),
    stories: storiesOf(raw.stories, { clients, mine, isAdmin, emp, hour }),
    todayShoots: upcomingShoots(raw.shoots, emp, today, { days: 0, all: isAdmin }),
    shoots: upcomingShoots(raw.shoots, emp, today, { days: SHOOTS_DAYS, all: isAdmin }),
    needShoot: shootGaps({ clients, shoots: raw.shoots, today }).filter(g => g.needs).map(g => g.client),
    review: raw.review.filter(p => mine.has(p.client_id)).length,
  }
}

// Сколько вышло нарастающим итогом по дням. Больше плана клиента не считаем,
// как и в общей цифре: перевыполнение у одного не закрывает недобор другого.
function paceOf({ plans, mine, month, today, media, planPosts }) {
  const left = new Map(plans.map(p => [p.id, p.plan]))
  const perDay = new Map()
  const add = (id, day) => {
    if (!left.has(id) || left.get(id) <= 0 || day < month.from || day > month.to) return
    left.set(id, left.get(id) - 1)
    perDay.set(day, (perDay.get(day) || 0) + 1)
  }
  const ig = id => Boolean(mine.get(id)?.instagram_account_id)
  for (const m of media) if (ig(m.client_id)) add(m.client_id, m.published_on)
  for (const p of planPosts) if (!ig(p.client_id) && p.post_type !== 'stories') add(p.client_id, p.publish_date)

  const days = daysBetween(month.from, month.to) + 1
  const last = today > month.to ? days : daysBetween(month.from, today) + 1
  const points = []
  let acc = 0
  for (let i = 0; i < days; i++) {
    acc += perDay.get(addDaysIso(month.from, i)) || 0
    if (i < last) points.push(acc)
  }
  // Запись с датой вперёд (пост отмечен опубликованным заранее) в общей цифре
  // уже есть: докладываем её в последнюю точку, чтобы линия с ней сходилась.
  if (points.length) points[points.length - 1] = acc
  return { days, points }
}

function storiesOf(rows, { clients, mine, isAdmin, emp, hour }) {
  const relevant = clients.some(c => storiesPlan(c.package) !== null && (isAdmin || duties(c, emp).stories))
  if (!relevant) return null
  const list = rows.filter(r => mine.has(r.client_id) && (isAdmin || duties(r, emp).stories))
  return {
    total: list.length,
    hit: list.filter(r => r.done >= r.plan).length,
    missed: list.filter(r => r.done < r.plan).map(r => mine.get(r.client_id)),
    waiting: !list.length && hour < STORIES_HOUR,
  }
}

export function useHomeData(profile) {
  const [state, setState] = useState({ data: null, error: null })
  const ready = Boolean(profile)
  const isAdmin = profile?.role === 'admin'
  const emp = profile?.employee_id || null

  const load = useCallback(async () => {
    if (!ready) return
    const today = todayIso()
    const now = nowAstana()
    const month = monthBounds(now.getFullYear(), now.getMonth())
    const res = await Promise.all([
      supabase.from('clients')
        .select('id, name, color, package, smm_id, operator_id, instagram_account_id, total_posts')
        .eq('is_active', true).order('number'),
      supabase.from('employees').select('id, name, avatar_url'),
      supabase.from('shoots')
        .select('id, client_id, shoot_date, time_start, location, status, operator_id, smm_id')
        .gte('shoot_date', addDaysIso(today, -SHOOT_LOOKBACK_DAYS))
        // Дальше недели съёмки на экран не идут, но гасят «нужна съёмка».
        .lte('shoot_date', addDaysIso(today, 30))
        .neq('status', 'cancelled'),
      supabase.from('instagram_media').select('client_id, published_on')
        .gte('published_on', month.from).lte('published_on', month.to),
      supabase.from('posts').select('client_id, publish_date, post_type')
        .eq('status', 'published').gte('publish_date', month.from).lte('publish_date', month.to),
      supabase.from('stories_daily').select('client_id, plan, done, package, smm_id, operator_id').eq('day', today),
      supabase.from('posts').select('client_id').eq('status', 'review'),
    ])
    // Без этих таблиц цифры были бы неверными, а не неполными: лучше сказать.
    const failed = res.slice(0, 5).find(r => r.error)
    if (failed) { setState(s => ({ ...s, error: failed.error.message })); return }
    const [clients, employees, shoots, media, planPosts, stories, review] = res.map(r => r.data || [])
    setState({
      error: null,
      data: {
        today, month,
        people: new Map(employees.map(e => [e.id, e.name])),
        avatar: employees.find(e => e.id === emp)?.avatar_url || null,
        clientOf: new Map(clients.map(c => [c.id, c])),
        ...summarize(
          { clients, employees, shoots, media, planPosts, stories, review },
          { isAdmin, emp, today, month, hour: now.getHours() },
        ),
      },
    })
  }, [ready, isAdmin, emp])

  useEffect(() => { load() }, [load])

  // Приложение на домашнем экране живёт в фоне днями: вернулись — освежаем.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [load])

  return { ...state, reload: load }
}
