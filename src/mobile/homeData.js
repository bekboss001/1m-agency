// Данные главной телефона «Мой день»: запросы и счёт.
//
// Счёт отделён от запросов (summarize), чтобы его можно было проверить без базы.
// Показатели за прошедшие дни считает homeStats.js.
// Сколько постов нужно сегодня, решает spreadPosts (lib/postDays.js), съёмки
// считают shootGaps и upcomingShoots (lib/staffKpi.js), норму сторис задаёт пакет.
//
// Источников два. База отвечает сразу, и страница рисуется по ней. Instagram
// (сторис и посты за сегодня с картинками) отвечает несколько секунд и
// дорисовывается потом; если не ответил, остаётся то, что знает база.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { today as todayIso, nowAstana } from '../lib/tz'
import { duties, storiesPlan } from '../lib/packages'
import { PLAN_COLUMNS } from '../lib/postPlan'
import { spreadPosts, DAY_OFF } from '../lib/postDays'
import { fetchInstagramDay, cachedInstagramDay, SYNC_EVENT } from '../lib/instagram'
import { homeStats, HISTORY_DAYS } from './homeStats'
import { shootGaps, upcomingShoots, addDaysIso, dowOf, SHOOT_LOOKBACK_DAYS } from '../lib/staffKpi'

const SHOOTS_DAYS = 7
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0)

/**
 * @param raw   { clients, shoots, media, planPosts, stories } из базы
 * @param live  { [clientId]: { avatar, stories, posts } } из Instagram или null
 * @returns всё, что рисует главная
 */
export function summarize(raw, live, { isAdmin, emp, today }) {
  const clients = isAdmin ? raw.clients : raw.clients.filter(c => duties(c, emp).any)
  const dayOff = dowOf(today) === DAY_OFF

  /* Сторис */
  const measured = new Map(raw.stories.filter(r => r.day === today).map(r => [r.client_id, r]))
  const stories = clients
    .filter(c => storiesPlan(c.package) !== null && (isAdmin || duties(c, emp).stories))
    .map(client => {
      const items = live?.[client.id]?.stories || null
      const plan = storiesPlan(client.package)
      // Без ответа Instagram годится полуденный замер бота, если он уже есть.
      const done = items ? items.length : measured.get(client.id)?.done ?? null
      return { client, plan, done, items: items || [], linked: Boolean(client.instagram_account_id) }
    })
    // Сначала те, кому не хватает больше всего; закрывшие норму и неизвестные в конце.
    .sort((a, b) => share(a) - share(b))

  /* Посты */
  const synced = countBy(raw.media.filter(m => m.published_on === today))
  const planned = countBy(raw.planPosts.filter(p => p.publish_date === today && p.post_type !== 'stories'))
  const posts = clients.map(client => {
    const ig = Boolean(client.instagram_account_id)
    const counted = ig ? synced.get(client.id) || 0 : 0
    const plan = spreadPosts(client, today, counted)
    const answer = live?.[client.id]?.posts
    const items = answer || []
    const done = ig ? Math.max(counted, items.length) : planned.get(client.id) || 0
    const due = plan.days[today]?.n || 0
    // togo — сколько осталось до конца периода уже с учётом вышедшего сегодня.
    return { client, plan, due, done, rest: Math.max(0, due - done), togo: Math.max(0, plan.left - (ig ? done : 0)), items, silent: ig && Boolean(live) && !answer }
  })
  const todayPosts = posts
    .filter(p => p.due > 0 || p.done > 0)
    // Сначала невышедшие, среди них те, кому обязательных дней уже не хватает, а
    // между ними — у кого больше постов приходится на рабочий день.
    .sort((a, b) => (b.rest > 0) - (a.rest > 0) || b.plan.tight - a.plan.tight || perDay(b) - perDay(a))

  const week = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i))
  const totals = week.map(d => sum(posts, p => p.plan.days[d]?.n || 0))
  const shoots = upcomingShoots(raw.shoots, emp, today, { days: SHOOTS_DAYS, all: isAdmin }).filter(s => s.status !== 'done')

  return {
    today,
    dayOff,
    clients,
    stories,
    storiesPlan: sum(stories, s => (s.linked ? s.plan : 0)),
    storiesDone: sum(stories, s => Math.min(s.done || 0, s.plan)),
    storiesLeft: sum(stories, s => (s.done === null ? 0 : Math.max(0, s.plan - s.done))),
    storiesKnown: stories.filter(s => s.done !== null).length,
    posts: todayPosts,
    postsLeft: sum(todayPosts, p => p.rest),
    postsDue: sum(todayPosts, p => p.due),
    postsDone: sum(todayPosts, p => Math.min(p.done, p.due)),
    week,
    totals,
    stats: homeStats(raw, clients, { isAdmin, emp, today }),
    weekRows: posts.filter(p => p.done > 0 || week.some(d => p.plan.days[d])).sort((a, b) => b.plan.tight - a.plan.tight),
    shoots,
    // Вместе со снятыми: это число дня, а не остаток.
    shootsToday: upcomingShoots(raw.shoots, emp, today, { days: 0, all: isAdmin }).length,
    shootsByDay: week.map(d => shoots.filter(s => s.shoot_date === d).length),
    needShoot: shootGaps({ clients, shoots: raw.shoots, today }).filter(g => g.needs).map(g => g.client),
  }
}

const perDay = p => p.plan.left / Math.max(p.plan.workdays, 1)
const share = s => (!s.linked ? 3 : s.done === null ? 2 : Math.min(1, s.done / s.plan))

function countBy(rows) {
  const m = new Map()
  for (const r of rows) m.set(r.client_id, (m.get(r.client_id) || 0) + 1)
  return m
}

// База отдаёт не больше тысячи строк за раз, а месяц истории может быть длиннее.
const PAGE = 1000
async function allRows(query) {
  const rows = []
  for (;;) {
    const { data, error } = await query().range(rows.length, rows.length + PAGE - 1)
    if (error) return { data: null, error }
    rows.push(...data)
    if (data.length < PAGE) return { data: rows, error: null }
  }
}

export function useHomeData(profile) {
  const [base, setBase] = useState({ raw: null, today: null, error: null })
  const [live, setLive] = useState({ data: null, error: null, loading: true })
  const ready = Boolean(profile)
  const isAdmin = profile?.role === 'admin'
  const emp = profile?.employee_id || null
  // Ответы приходят вразнобой: применяем только последний запрос.
  const run = useRef(0)

  const load = useCallback(async (force = false) => {
    if (!ready) return
    const turn = ++run.current
    const today = todayIso()
    const since = addDaysIso(today, -HISTORY_DAYS)
    const res = await Promise.all([
      supabase.from('clients')
        .select(`id, name, color, package, smm_id, operator_id, instagram_account_id, contract_end, period_day, created_at, ${PLAN_COLUMNS}`)
        .eq('is_active', true).order('number'),
      supabase.from('employees').select('id, name, avatar_url'),
      supabase.from('shoots')
        .select('id, client_id, shoot_date, time_start, location, status, operator_id, smm_id')
        .gte('shoot_date', addDaysIso(today, -SHOOT_LOOKBACK_DAYS))
        // Дальше недели съёмки на экран не идут, но гасят «пора снимать».
        .lte('shoot_date', addDaysIso(today, 30))
        .neq('status', 'cancelled'),
      allRows(() => supabase.from('instagram_media').select('client_id, published_on')
        .gte('published_on', since).order('published_on').order('id')),
      allRows(() => supabase.from('posts').select('client_id, publish_date, post_type')
        .eq('status', 'published').gte('publish_date', since).lte('publish_date', today).order('publish_date').order('id')),
      allRows(() => supabase.from('stories_daily').select('client_id, day, plan, done, package, smm_id, operator_id')
        .gte('day', since).order('day').order('client_id')),
    ])
    if (turn !== run.current) return
    // Замер сторис можно не прочитать, остальное меняет цифры: лучше сказать.
    const failed = res.slice(0, 5).find(r => r.error)
    if (failed) { setBase(b => ({ ...b, error: failed.error.message })); return }
    const [clients, employees, shoots, media, planPosts, stories] = res.map(r => r.data || [])
    setBase({ raw: { clients, employees, shoots, media, planPosts, stories }, today, error: null })

    const ids = clients
      .filter(c => c.instagram_account_id && (isAdmin || duties(c, emp).any))
      .map(c => c.id)
    if (!ids.length) { setLive({ data: null, error: null, loading: false }); return }
    // Прошлый ответ показываем сразу, пока идёт новый.
    const old = cachedInstagramDay(ids.join())
    setLive({ data: old?.clients || null, error: null, loading: true })
    const { data, error } = await fetchInstagramDay(ids, { force })
    if (turn !== run.current) return
    setLive({ data: data?.clients || old?.clients || null, error: error?.message || null, loading: false })
  }, [ready, isAdmin, emp])

  useEffect(() => { load() }, [load])

  // Приложение на домашнем экране живёт в фоне днями: вернулись — освежаем.
  // Сверка поменяла счётчики — тоже.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === 'visible') load() }
    const onSync = () => load()
    document.addEventListener('visibilitychange', onShow)
    window.addEventListener(SYNC_EVENT, onSync)
    return () => {
      document.removeEventListener('visibilitychange', onShow)
      window.removeEventListener(SYNC_EVENT, onSync)
    }
  }, [load])

  const data = useMemo(() => {
    if (!base.raw) return null
    return {
      ...summarize(base.raw, live.data, { isAdmin, emp, today: base.today }),
      people: new Map(base.raw.employees.map(e => [e.id, e.name])),
      clientOf: new Map(base.raw.clients.map(c => [c.id, c])),
      me: base.raw.employees.find(e => e.id === emp) || null,
      ig: live.data || {},
    }
  }, [base, live.data, isAdmin, emp])

  return { data, error: base.error, live, reload: () => load(true) }
}

/** Минуты с полуночи по Астане, обновляются сами: на экране обратный отсчёт. */
export function useMinutes() {
  const read = () => { const n = nowAstana(); return n.getHours() * 60 + n.getMinutes() }
  const [min, setMin] = useState(read)
  useEffect(() => {
    const id = setInterval(() => setMin(read()), 15000)
    return () => clearInterval(id)
  }, [])
  return min
}
