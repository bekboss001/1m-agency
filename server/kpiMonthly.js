// Итог KPI команды за прошлый месяц: 1-го числа в чат с темой «KPI».
// Та же сводка по запросу: команда /kpi (в меню бота её нет намеренно).
//
// Счёт тот же, что в профиле (src/lib/staffKpi.js), с поправками владельца. Но
// самих поправок в тексте нет: в чате могут быть сотрудники, а знать о правках
// должен только владелец. За этим следит staffView.
// Сверху цифры по людям, ниже выводы модели. Если модель не ответила или
// ключа нет, сводка уходит без выводов: цифры важнее, чем текст про них.

import Anthropic from '@anthropic-ai/sdk'
import { staffKpi, staffView, monthBounds, teamSince } from '../src/lib/staffKpi.js'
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

// Всё, из чего считается KPI месяца, сразу по всему агентству.
async function loadMonth(rest, month) {
  const [clients, employees, media, planPosts, stories, adjustments, rules, marks, shoots] = await Promise.all([
    rest('GET', `clients?select=${enc('id,name,color,package,smm_id,operator_id,instagram_account_id,total_posts')}&is_active=is.true`),
    rest('GET', 'employees?select=id,name,role,created_at'),
    rest('GET', `instagram_media?select=client_id,published_on&published_on=gte.${month.from}&published_on=lte.${month.to}&limit=5000`),
    rest('GET', `posts?select=client_id,publish_date,post_type&status=eq.published&publish_date=gte.${month.from}&publish_date=lte.${month.to}&limit=5000`),
    rest('GET', `stories_daily?select=client_id,day,plan,done,package,smm_id,operator_id&day=gte.${month.from}&day=lte.${month.to}&limit=5000`).catch(() => []),
    rest('GET', `kpi_adjustments?select=id,employee_id,kind,metric,client_id,day,month,amount,reason&month=eq.${month.from}`),
    // До миграции db/office.sql таблиц нет: метрики прихода просто не будет.
    rest('GET', 'office_rules?select=starts_on,start_time,grace_min,days,closed').catch(() => []),
    rest('GET', `office_marks?select=employee_id,day,arrived_at,place&day=gte.${month.from}&day=lte.${month.to}&limit=5000`).catch(() => []),
    rest('GET', `shoots?select=shoot_date,time_start,status,operator_id,smm_id&status=neq.cancelled&time_start=lte.11:00:00&shoot_date=gte.${month.from}&shoot_date=lte.${month.to}&limit=5000`),
  ])

  // Первая публикация клиента: до неё «Выкладка в срок» не считается.
  const firstMedia = {}
  await Promise.all((clients || []).filter(c => c.instagram_account_id).map(async c => {
    const r = await rest('GET', `instagram_media?select=published_on&client_id=eq.${c.id}&order=published_on&limit=1`)
    if (r?.[0]?.published_on) firstMedia[c.id] = r[0].published_on
  }))

  return {
    employees: employees || [],
    clients: clients || [], month, media: media || [], firstMedia, planPosts: planPosts || [],
    stories: stories || [], adjustments: adjustments || [],
    office: { rules: rules?.[0] || null, marks: marks || [], shoots: shoots || [], since: teamSince(employees || []) },
  }
}

/** KPI одного сотрудника для него самого: с поправками, но без их следов. */
export async function buildOwnKpi(rest, { emp, month, today }) {
  return staffView(staffKpi({ ...(await loadMonth(rest, month)), emp, today }))
}

// today — «сегодня» для счёта. Для прошедшего месяца это день после его
// конца: так «Выкладка в срок» учитывает и последний день месяца.
async function teamKpi(rest, month, today) {
  const data = await loadMonth(rest, month)
  return data.employees
    .filter(e => e.role === 'smm' || e.role === 'operator')
    .map(e => {
      const k = staffView(staffKpi({ ...data, emp: e.id, today }))
      const clientsCount = data.clients.filter(c => duties(c, e.id).any).length
      return { id: e.id, name: e.name, role: e.role, clients: clientsCount, k }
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
async function conclusions(apiKey, rows, monthName, partial = false) {
  if (!apiKey || !rows.length) return null
  const data = rows.map(r => {
    const part = (label, k, extra) => (k ? `${label} ${p(k)}${extra || ''}` : `${label} не относится`)
    return `${r.name} (${r.role === 'smm' ? 'SMM' : 'оператор'}, клиентов ${r.clients}): ` +
      [
        part('сторис', r.k.stories, r.k.stories?.total ? `, ${r.k.stories.hit} из ${r.k.stories.total} дней` : ''),
        part('план постов', r.k.plan, r.k.plan?.plan ? `, ${r.k.plan.done} из ${r.k.plan.plan}` : ''),
        part('выкладка в срок', r.k.onTime, r.k.onTime?.total ? `, ${r.k.onTime.hit} из ${r.k.onTime.total}` : ''),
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
      messages: [{ role: 'user', content: `Месяц: ${monthName}${partial ? ', ещё не закончился, цифры на сегодня' : ''}.\n${data}` }],
    })
    if (msg.stop_reason === 'refusal') return null
    return msg.content.filter(b => b.type === 'text').map(b => b.text).join('').trim() || null
  } catch (e) {
    console.error('kpi monthly ai:', e?.message || e)
    return null
  }
}

const dayAfter = iso => new Date(Date.parse(iso + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
const dm = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`

/** Готовый HTML-текст сводки за прошлый месяц или null, если считать некого. */
export async function buildKpiMonthly(rest, dateIso, apiKey) {
  const month = previousMonth(dateIso)
  return teamText(rest, month, dayAfter(month.to), apiKey, false)
}

async function teamText(rest, month, today, apiKey, partial) {
  const rows = (await teamKpi(rest, month, today)).sort((a, b) => (avg(b.k) ?? -1) - (avg(a.k) ?? -1))
  if (!rows.length) return null
  const monthName = `${MONTHS[month.month]} ${month.year}`

  const lines = [`<b>KPI команды · ${esc(monthName)}</b>${partial ? ` <i>(на ${dm(today)})</i>` : ''}`, '']
  for (const r of rows) {
    lines.push(`<b>${esc(r.name)}</b>`)
    // Метрики, которые к человеку не относятся, не показываем вовсе.
    const parts = [['сторис', r.k.stories], ['план', r.k.plan], ['в срок', r.k.onTime]]
      .filter(([, k]) => k)
      .map(([label, k]) => `${mark(k)}${label} ${p(k)}`)
    lines.push(parts.join(' · ') || 'нет метрик')
  }

  const ai = await conclusions(apiKey, rows, monthName, partial)
  if (ai) lines.push('', '<b>Выводы</b>', esc(ai))
  lines.push('', '<i>Подробно: Профиль → сотрудник.</i>')
  return lines.join('\n')
}

/* ─────────────────────────── Команда /kpi ─────────────────────────────── */

const PREV_WORDS = new Set(['прошлый', 'прошлого', 'прошлом', 'предыдущий', 'last', 'prev'])

/**
 * «/kpi», «/kpi прошлый», «/kpi Айгерим», «/kpi прошлый Айгерим».
 * Без слова «прошлый» — текущий месяц на сегодня.
 */
export function parseKpiArgs(arg, dateIso) {
  const words = String(arg || '').trim().split(/\s+/).filter(Boolean)
  const prev = words.some(w => PREV_WORDS.has(w.toLowerCase()))
  const who = words.filter(w => !PREV_WORDS.has(w.toLowerCase()) && w.toLowerCase() !== 'месяц').join(' ')
  const month = prev ? previousMonth(dateIso) : monthBounds(Number(dateIso.slice(0, 4)), Number(dateIso.slice(5, 7)) - 1)
  return { month, partial: !prev, who }
}

/** Ответ на /kpi: сводка команды или подробно по одному человеку. */
export async function buildKpiReport(rest, { dateIso, arg, apiKey }) {
  const { month, partial, who } = parseKpiArgs(arg, dateIso)
  // Текущий месяц считается «на сегодня»: сегодняшний пост ещё может выйти,
  // поэтому staffKpi смотрит выкладку по вчерашний день.
  const today = partial ? dateIso : dayAfter(month.to)

  if (!who) {
    return (await teamText(rest, month, today, apiKey, partial)) || 'Сотрудников с клиентами нет: считать некого.'
  }

  const rows = await teamKpi(rest, month, today)
  const q = who.toLowerCase()
  const found = rows.filter(r => r.name.toLowerCase().includes(q))
  if (!found.length) return `Не нашёл сотрудника «${esc(who)}». Есть: ${esc(rows.map(r => r.name).join(', '))}.`
  if (found.length > 1) return `Под «${esc(who)}» подходят несколько: ${esc(found.map(r => r.name).join(', '))}. Уточните имя.`
  return personText(found[0], month, today, partial)
}

function personText(r, month, today, partial) {
  const monthName = `${MONTHS[month.month]} ${month.year}`
  const out = [`<b>KPI · ${esc(r.name)} · ${esc(monthName)}</b>${partial ? ` <i>(на ${dm(today)})</i>` : ''}`]

  const head = (label, k, sub) => {
    out.push('', `<b>${label}</b> ${mark(k)}${p(k)}${sub ? ` <i>(${sub})</i>` : ''}`)
  }

  const { stories, plan, onTime } = r.k
  if (stories) {
    head('Норма сторис', stories, stories.total ? `${stories.hit} из ${stories.total} дней` : '')
    for (const c of stories.byClient) {
      const miss = c.missed.map(m => `${dm(m.day)} (${m.done}/${m.plan})`).join(', ')
      out.push(`${esc(c.name)}: ${c.hit}/${c.total}${miss ? `, пропуски ${miss}` : ''}`)
    }
  }
  if (plan) {
    head('План постов', plan, plan.plan === null ? '' : `${plan.done} из ${plan.plan}${partial ? `, по графику к сегодня ${plan.expected}` : ''}`)
    for (const c of plan.byClient) {
      out.push(`${esc(c.name)}: ${c.done}/${c.plan}`)
    }
  }
  if (onTime) {
    head('Выкладка в срок', onTime, onTime.total ? `${onTime.hit} из ${onTime.total} дней` : '')
    for (const c of onTime.byClient) {
      out.push(`${esc(c.name)}: ${c.hit}/${c.total}${c.missed.length ? `, нет поста ${c.missed.map(dm).join(', ')}` : ''}`)
    }
  }
  if (!stories && !plan && !onTime) out.push('', 'Метрик за этот месяц нет.')
  return out.join('\n')
}
