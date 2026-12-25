// По каким дням клиенту выкладывать посты, чтобы закрыть период договора.
//
// Обязательные дни зависят от плана в месяц (правило агентства, 24.12.2026):
//   12 постов — вторник, пятница, воскресенье;
//   15 постов — вторник, пятница, суббота, воскресенье;
//   18 постов — вторник, четверг, пятница, суббота, воскресенье;
//   TikTok    — каждый день, кроме среды.
// Среда — выходной: постов в этот день не ставим никогда, даже при долге.
//
// Остаток берётся вместе с долгом (planStateRow). Хватает обязательных дней —
// идём по ним. Не хватает — добавляем остальные рабочие дни, ближайшие первыми.
// Не хватает и их — в какие-то дни выходит больше одного поста, и лишние
// ложатся сначала на обязательные дни.
//
// Только счёт, без запросов. Даты — строки 'YYYY-MM-DD' по Астане.

import { periodOf, anchorDay } from '../../server/contractPeriod.js'
import { planStateRow } from './postPlan.js'
import { addDaysIso, dowOf } from './staffKpi.js'

export const DAY_OFF = 3

const THREE = [2, 5, 0]
const FOUR = [2, 5, 6, 0]
const FIVE = [2, 4, 5, 6, 0]
const SIX = [1, 2, 4, 5, 6, 0]

/** Обязательные дни недели клиента. Воскресенье нулевое. */
export function requiredDays(client) {
  if (client?.package === 'tiktok') return SIX
  const plan = client?.period_plan ?? client?.total_posts ?? 0
  return plan >= 18 ? FIVE : plan >= 15 ? FOUR : THREE
}

/**
 * @param client       строка clients с PLAN_COLUMNS, package, contract_end, period_day
 * @param today        с какого дня раскладываем, включительно
 * @param countedToday сколько сегодняшних публикаций уже учтено в published_posts:
 *                     иначе вышедший утром пост снял бы норму с сегодняшнего дня
 * @returns { left, endsOn, lastDay, workdays, days, tight, daily }
 *   days     { 'YYYY-MM-DD': { n, extra } } — extra: день или количество сверх графика
 *   tight    обязательных дней не хватает
 *   daily    заняты все рабочие дни до конца периода
 */
export function spreadPosts(client, today, countedToday = 0) {
  const { left: rest } = planStateRow(client)
  const left = rest + countedToday
  const { endsOn } = periodOf(client.period_day || anchorDay(client.contract_end), today)

  const required = requiredDays(client)
  const work = []
  for (let d = today; d < endsOn; d = addDaysIso(d, 1)) if (dowOf(d) !== DAY_OFF) work.push(d)
  const must = work.filter(d => required.includes(dowOf(d)))
  const other = work.filter(d => !required.includes(dowOf(d)))

  const base = work.length ? Math.floor(left / work.length) : 0
  const more = work.length ? left % work.length : 0
  const bonus = new Set([...must, ...other].slice(0, more))

  const days = {}
  for (const d of work) {
    const n = base + (bonus.has(d) ? 1 : 0)
    if (n) days[d] = { n, extra: n > 1 || !required.includes(dowOf(d)) }
  }
  const tight = left > must.length
  return {
    left,
    endsOn,
    lastDay: work[work.length - 1] || null,
    workdays: work.length,
    days,
    tight,
    daily: tight && left >= work.length,
  }
}
