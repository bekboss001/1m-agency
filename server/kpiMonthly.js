// Итог KPI команды за прошлый месяц: 1-го числа в чат с темой «KPI».
//
// Счёт тот же, что в профиле (src/lib/staffKpi.js), с поправками владельца.
// Сверху цифры по людям, ниже выводы модели. Если модель не ответила или
// ключа нет, сводка уходит без выводов: цифры важнее, чем текст про них.

import Anthropic from '@anthropic-ai/sdk'
import { staffKpi, monthBounds } from '../src/lib/staffKpi.js'
import { duties } from '../src/lib/packages.js'
import { esc } from './telegram.js'

const MODEL = 'claude-opus-5'
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']
const enc = encodeURIComponent

/** Прошлый месяц относительно даты 'YYYY-MM-DD'. */
export function previousMonth(dateIso) {
  const y = Number(dateIso.slice(0, 4))
  const m = Number(dateIso.slice(5, 7)) - 1
  return m === 0 ? monthBounds(y - 1, 11) : monthBounds(y, m - 1)
}

async function teamKpi(rest, month) {
  const [clients, employees, media, planPosts, stories, adjustments] = await Promise.all([
    rest('GET', `clients?select=${enc('id,name,color,package,smm_id,operator_id,instagram_account_id,total_posts')}&is_active=is.true`),
    rest('GET', 'employees?select=id,name,role'),
    rest('GET', `instagram_media?select=client_id,published_on&published_on=gte.${month.from}&published_on=lte.${month.to}&limit=5000`),
    rest('GET', `posts?select=client_id,publish_date,post_type&status=eq.published&publish_date=gte.${month.from}&publish_date=lte.${month.to}&limit=5000`),
    rest('GET', `stories_daily?select=client_id,day,plan,done,package,smm_id,operator_id&day=gte.${month.from}&day=lte.${month.to}&limit=5000`).catch(() => []),
    rest('GET', `kpi_adjustments?select=id,employee_id,kind,metric,client_id,day,month,amount,reason&month=eq.${month.from}`).catch(() => []),
  ])

  // Первая публикация клиента: до неё «Выкладка в срок» не считается.
  const firstMedia = {}
  await Promise.all((clients || []).filter(c => c.instagram_account_id).map(async c => {
    const r = await rest('GET', `instagram_media?select=published_on&client_id=eq.${c.id}&order=published_on&limit=1`)
    if (r?.[0]?.published_on) firstMedia[c.id] = r[0].published_on
  }))

  // Сводка про прошедший месяц, поэтому «сегодня» для счёта это день после
  // его конца: так «Выкладка в срок» учитывает и последний день месяца.
  const after = new Date(Date.parse(month.to + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)

  return (employees || [])
    .filter(e => e.role === 'smm' || e.role === 'operator')
    .map(e => {
      const k = staffKpi({
        emp: e.id, clients: clients || [], month, today: after,
        media: media || [], firstMedia, planPosts: planPosts || [],
        stories: stories || [], adjustments: adjustments || [],
      })
      const clientsCount = (clients || []).filter(c => duties(c, e.id).any).length
      const excused = (adjustments || []).filter(a => a.employee_id === e.id).length
      return { name: e.name, role: e.role, clients: clientsCount, excused, k }
    })
    .filter(r => r.clients > 0 || r.k.stories || r.k.plan || r.k.onTime)
}

const p = k => (!k ? '—' : k.pct === null || k.pct === undefined ? 'нет данных' : `${k.pct}%`)
const mark = k => (!k || k.pct === null || k.pct === undefined ? '' : k.pct >= 90 ? '🟢 ' : k.pct >= 70 ? '🟡 ' : '🔴 ')

function avg(k) {
  const v = [k.stories, k.plan, k.onTime].filter(x => x && x.pct !== null && x.pct !== undefined).map(x => x.pct)
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null
}

// Выводы модели: короткие, чтобы сводка читалась в чате с телефона.
async function conclusions(apiKey, rows, monthName) {
  if (!apiKey || !rows.length) return null
  const data = rows.map(r => {
    const part = (label, k, extra) => (k ? `${label} ${p(k)}${k.override ? ' (итог вручную)' : ''}${extra || ''}` : `${label} не относится`)
    return `${r.name} (${r.role === 'smm' ? 'SMM' : 'оператор'}, клиентов ${r.clients}, поправок владельца ${r.excused}): ` +
      [
        part('сторис', r.k.stories, r.k.stories ? `, ${r.k.stories.hit} из ${r.k.stories.total} дней` : ''),
        part('план постов', r.k.plan, r.k.plan ? `, ${r.k.plan.done} из ${r.k.plan.plan}` : ''),
        part('выкладка в срок', r.k.onTime, r.k.onTime ? `, ${r.k.onTime.hit} из ${r.k.onTime.total}` : ''),
      ].join('; ')
  }).join('\n')

  try {
    const anthropic = new Anthropic({ apiKey })
    const msg = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 3000,
      // low: сводка короткая, а у функции бота предел времени.
      output_config: { effort: 'low' },
      system: 'Ты руководитель SMM-агентства 1M.AGENCY. Тебе дают KPI команды за месяц: норма сторис, план постов, выкладка в срок (вт, пт, вс). ' +
        'Напиши выводы для владельца: 4-6 коротких пунктов, каждый с «• », с именами и цифрами. Кого похвалить, у кого проблема и в чём она, на что обратить внимание в следующем месяце. ' +
        'Без markdown, без звёздочек и решёток, без длинного и среднего тире. Не выдумывай фактов, которых нет в данных. Не больше 900 знаков.',
      messages: [{ role: 'user', content: `Месяц: ${monthName}.\n${data}` }],
    })
    if (msg.stop_reason === 'refusal') return null
    return msg.content.filter(b => b.type === 'text').map(b => b.text).join('').trim() || null
  } catch (e) {
    console.error('kpi monthly ai:', e?.message || e)
    return null
  }
}

/** Готовый HTML-текст сводки или null, если считать некого. */
export async function buildKpiMonthly(rest, dateIso, apiKey) {
  const month = previousMonth(dateIso)
  const rows = (await teamKpi(rest, month)).sort((a, b) => (avg(b.k) ?? -1) - (avg(a.k) ?? -1))
  if (!rows.length) return null
  const monthName = `${MONTHS[month.month]} ${month.year}`

  const lines = [`<b>KPI команды · ${esc(monthName)}</b>`, '']
  for (const r of rows) {
    lines.push(`<b>${esc(r.name)}</b>${r.excused ? ` <i>(поправок владельца: ${r.excused})</i>` : ''}`)
    // Метрики, которые к человеку не относятся, не показываем вовсе.
    const parts = [['сторис', r.k.stories], ['план', r.k.plan], ['в срок', r.k.onTime]]
      .filter(([, k]) => k)
      .map(([label, k]) => `${mark(k)}${label} ${p(k)}`)
    lines.push(parts.join(' · ') || 'нет метрик')
  }

  const ai = await conclusions(apiKey, rows, monthName)
  if (ai) lines.push('', '<b>Выводы</b>', esc(ai))
  lines.push('', '<i>Подробно и с коррекцией: Профиль → сотрудник.</i>')
  return lines.join('\n')
}
