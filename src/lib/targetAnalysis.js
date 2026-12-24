// Загрузка статистики кабинетов и сборка данных для разбора ИИ.
//
// Общая для экранов «Таргет» на телефоне и компьютере: раньше каждый держал
// свою копию запроса, и разбор был только на телефоне.

import { supabase } from './supabase'
import { today, parseYmd, ymd } from './tz'
import { accountAds } from './adGoals'

async function token() {
  const { data: { session } } = await supabase.auth.getSession()
  return session?.access_token || null
}

/**
 * Статистика одного кабинета: { stats, campaigns, series } или { error }.
 * Кампании нужны всегда: без них не понять, на какие цели ушли деньги.
 */
export async function fetchAccount(accountId, windowBody, { withSeries = false, accessToken } = {}) {
  const t = accessToken || await token()
  if (!t) return { error: 'Сессия истекла, войдите заново' }
  try {
    const res = await fetch('/api/meta-insights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ accountId, ...windowBody, withCampaigns: true, withSeries }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { error: data.error || `Ошибка ${res.status}` }
    return { stats: data.stats || null, campaigns: data.campaigns || [], series: data.series || [] }
  } catch {
    return { error: 'Нет связи с сервером' }
  }
}

/** Строки экрана для списка клиентов: статистика, кампании и сводка по целям. */
export async function loadAccounts(clients, windowBody) {
  const t = await token()
  if (!t) return { error: 'Сессия истекла, войдите заново', rows: [] }
  const rows = await Promise.all(clients.map(async c => {
    const r = await fetchAccount(c.meta_account_id, windowBody, { withSeries: true, accessToken: t })
    if (r.error) return { client: c, stats: null, campaigns: [], series: [], ads: accountAds(null, []), error: r.error }
    return { client: c, ...r, ads: accountAds(r.stats, r.campaigns) }
  }))
  rows.sort((a, b) => (b.ads.m?.spend || 0) - (a.ads.m?.spend || 0))
  return { rows }
}

/* ──────────────────────────── Периоды ─────────────────────────────────── */

const shift = (iso, n) => {
  const d = parseYmd(iso)
  return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n))
}
const dm = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`

/** Даты выбранного периода. Пресеты Meta считаются без сегодняшнего дня. */
export function periodDates(windowBody) {
  if (windowBody.since) return { since: windowBody.since, until: windowBody.until }
  const t = today()
  switch (windowBody.datePreset) {
    case 'today': return { since: t, until: t }
    case 'yesterday': return { since: shift(t, -1), until: shift(t, -1) }
    case 'last_7d': return { since: shift(t, -7), until: shift(t, -1) }
    case 'last_30d': return { since: shift(t, -30), until: shift(t, -1) }
    case 'this_month': return { since: t.slice(0, 8) + '01', until: t }
    default: return null
  }
}

/** Такой же по длине период прямо перед выбранным. */
export function previousPeriod({ since, until }) {
  const days = Math.round((parseYmd(until) - parseYmd(since)) / 86400000) + 1
  const prevUntil = shift(since, -1)
  return { since: shift(prevUntil, -(days - 1)), until: prevUntil }
}

/* ───────────────────────────── Разбор ─────────────────────────────────── */

/**
 * Тело запроса к /api/ai для разбора.
 *
 * Прошлый период догружается здесь, по нажатию: на каждом переключении
 * экрана он не нужен, а для разбора без него нельзя сказать «стало хуже».
 *
 * prevOf — прошлый период, если экран его уже загрузил: Map id клиента → ответ
 * fetchAccount. Тогда второй раз Meta не спрашиваем.
 */
export async function analysisPayload({ rows, windowBody, periodLabel, scope, prevOf = null }) {
  const live = rows.filter(r => r.ads?.m)
  const dates = periodDates(windowBody)
  const prevDates = dates ? previousPeriod(dates) : null

  const t = prevOf ? null : await token()
  const prev = prevOf ? live.map(r => prevOf.get(r.client.id) || null) : prevDates && t
    ? await Promise.all(live.map(r => fetchAccount(r.client.meta_account_id, prevDates, { accessToken: t })))
    : live.map(() => null)

  return {
    action: 'analyze',
    period: !dates ? periodLabel
      : windowBody.since ? `с ${dm(dates.since)} по ${dm(dates.until)}`
      : `${periodLabel.toLowerCase()}, с ${dm(dates.since)} по ${dm(dates.until)}`,
    compare: prevDates ? `с ${dm(prevDates.since)} по ${dm(prevDates.until)}` : null,
    scope,
    rows: live.map((r, i) => {
      const p = prev[i] && !prev[i].error ? accountAds(prev[i].stats, prev[i].campaigns) : null
      const prevById = new Map((p?.camps || []).map(c => [c.id, c.m]))
      return {
        name: r.client.name,
        spend: r.ads.m.spend,
        goals: r.ads.goals.map(g => ({ goal: g.goal, m: g.m })),
        campaigns: r.ads.camps.map(c => ({
          name: c.name, status: c.status, goal: c.goal, m: c.m,
          prev: prevById.get(c.id) || null,
        })),
        prev: p?.m ? { spend: p.m.spend, goals: p.goals.map(g => ({ goal: g.goal, m: g.m })) } : null,
      }
    }),
  }
}
