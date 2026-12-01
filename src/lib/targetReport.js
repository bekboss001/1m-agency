// Отчёт по таргету: текст выгрузки по кампаниям.
//
// Один на всех: экспорт на экранах «Таргет» (телефон и компьютер) и команда
// /target в телеграм-боте. Поэтому в чат уходит ровно тот текст, что человек
// видит в экспорте, а не похожий пересказ.
//
// Каждая кампания описывается метриками своей цели (src/lib/adGoals.js):
// у трафика клики и цена клика, у лид-формы лиды, у охвата CPM и частота.

import {
  GOALS, accountAds, mergeSummaries, goalMetrics, goalLine, fmtMoney,
} from './adGoals.js'

// Что считается перепиской. Остаётся для старых мест (карточка клиента),
// которые пока читают одну метрику.
export const MESSAGING_TYPES = [
  'onsite_conversion.messaging_conversation_started_7d',
  'onsite_conversion.total_messaging_connection',
]

const LEAD_TYPES = ['lead', 'offsite_conversion.fb_pixel_lead']

export function pickAction(actions, types) {
  if (!Array.isArray(actions)) return 0
  const hit = actions.find(a => types.includes(a.action_type))
  return hit ? parseFloat(hit.value) || 0 : 0
}

/** Строка insights Meta → числа в старом виде (переписки и лиды). */
export function extractAds(stats) {
  if (!stats) return null
  const spend = parseFloat(stats.spend) || 0
  const messaging = pickAction(stats.actions, MESSAGING_TYPES)
  return {
    spend,
    reach: parseFloat(stats.reach) || 0,
    clicks: parseFloat(stats.clicks) || 0,
    ctr: parseFloat(stats.ctr) || 0,
    impressions: parseFloat(stats.impressions) || 0,
    messaging,
    cpm: messaging > 0 ? spend / messaging : null,
    cpl: pickAction(stats.cost_per_action_type, LEAD_TYPES) || null,
  }
}

/**
 * Текст отчёта по кампаниям.
 *
 * @param rows        [{ name, stats, campaigns, error }]: stats и campaigns
 *                    как их отдаёт Meta (кампании с insights внутри)
 * @param periodLabel «7 дней», «01.09 — 30.09»
 * @param dateLabel   дата составления
 */
export function targetReportText({ rows = [], periodLabel, dateLabel }) {
  const out = [`ТАРГЕТ · ${periodLabel} · ${dateLabel}`, '']
  let n = 0
  let spend = 0
  const summaries = []

  for (const r of rows) {
    const { m, camps, goals } = accountAds(r.stats, r.campaigns)
    spend += m?.spend || 0
    summaries.push(goals)

    if (camps.length === 0) {
      n += 1
      out.push(`${n}. ${r.name}: ${r.error ? `нет данных, ${r.error}` : 'нет активных кампаний за период'}`, '')
      continue
    }

    for (const c of camps) {
      n += 1
      out.push(
        `${n}. ${r.name} · ${c.name}`,
        `Цель: ${GOALS[c.goal].label}`,
        ...goalMetrics(c.goal, c.m)
          .filter(([, v]) => v !== '—')
          .slice(0, 6)
          .map(([label, value]) => `${label}: ${value}`),
        '',
      )
    }
  }

  const total = mergeSummaries(summaries)
  out.push('—', `ИТОГО ЗА ${periodLabel}`)
  for (const { goal, m } of total) out.push(`${GOALS[goal].label}: ${goalLine(goal, m)}`)
  out.push(`Затрачено всего: ${fmtMoney(spend)}`)
  return out.join('\n')
}
