// Разбор KPI сотрудника ИИ: сбор фактов вокруг каждого пропуска.
//
// Модель сама в базу не ходит. Здесь для каждого пропущенного дня собирается
// то, что могло его объяснить: отменённая съёмка, пост, застрявший на
// согласовании у клиента, пропуск в тот же день у всей команды (значит, сбой,
// а не человек). По этим фактам модель предлагает, что зачесть, а решает
// всё равно владелец.

import { supabase } from './supabase'
import { addDaysIso, daysBetween, dowOf, lateBy, markTime } from './staffKpi'
import { duties } from './packages'

const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const dm = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`

const POST_STATUS = {
  idea: 'идея', planned: 'запланирован', in_progress: 'в работе',
  review: 'на проверке или согласовании', published: 'опубликован',
}

/**
 * Тело запроса к /api/ai (action: 'kpi') и карта пропусков для кнопок
 * «Зачесть»: { payload, misses }.
 */
export async function kpiReviewPayload({ emp, empName, role, kpi, base, month, monthData, monthLabel }) {
  const mine = base.clients.filter(c => duties(c, emp).any)
  const ids = mine.map(c => c.id)

  // Съёмки с запасом до начала месяца, вместе с отменёнными: на экране они
  // скрыты, а для разбора отмена съёмки это главный довод «не по вине».
  const [sRes, pRes] = ids.length ? await Promise.all([
    supabase.from('shoots').select('client_id, shoot_date, status')
      .in('client_id', ids).gte('shoot_date', addDaysIso(month.from, -14)).lte('shoot_date', month.to),
    supabase.from('posts').select('client_id, publish_date, status, post_type')
      .in('client_id', ids).gte('publish_date', month.from).lte('publish_date', month.to),
  ]) : [{ data: [] }, { data: [] }]
  const shoots = sRes.data || []
  const posts = pRes.data || []

  const key = new Map(mine.map((c, i) => [c.id, `К${i + 1}`]))

  // Сколько клиентов всего агентства пропустили тот же день: если почти все,
  // это сбой (Instagram, бот), а не конкретный человек.
  const postedAll = new Set(monthData.media.map(m => `${m.client_id}|${m.published_on}`))
  const posting = base.clients.filter(c => c.instagram_account_id && base.firstMedia[c.id])
  const teamOnTime = day => {
    const due = posting.filter(c => base.firstMedia[c.id] <= day)
    return { missed: due.filter(c => !postedAll.has(`${c.id}|${day}`)).length, total: due.length }
  }
  const teamStories = day => {
    const rows = monthData.stories.filter(r => r.day === day)
    return { missed: rows.filter(r => r.done < r.plan).length, total: rows.length }
  }

  function evidence(clientId, day, metric) {
    const out = []
    const before = shoots.filter(s => s.client_id === clientId && s.shoot_date <= day)
    const held = before.filter(s => s.status !== 'cancelled').map(s => s.shoot_date).sort()
    const lastHeld = held[held.length - 1]
    out.push(lastHeld
      ? `последняя съёмка ${dm(lastHeld)}, за ${daysBetween(lastHeld, day)} дн. до этого дня`
      : 'съёмок за две недели до этого дня не было')
    const cancelled = before.filter(s => s.status === 'cancelled' && daysBetween(s.shoot_date, day) <= 10)
    if (cancelled.length) out.push(`отменена съёмка ${cancelled.map(s => dm(s.shoot_date)).join(', ')}`)

    if (metric === 'onTime') {
      const planned = posts.filter(p => p.client_id === clientId && p.publish_date === day && p.post_type !== 'stories')
      out.push(planned.length
        ? `в контент-плане на этот день: ${planned.map(p => POST_STATUS[p.status] || p.status).join(', ')}`
        : 'в контент-плане на этот день поста нет')
      const t = teamOnTime(day)
      if (t.total) out.push(`у всего агентства в этот день без поста ${t.missed} из ${t.total} клиентов`)
    } else {
      const t = teamStories(day)
      if (t.total) out.push(`у всего агентства норму сторис не закрыли ${t.missed} из ${t.total} клиентов`)
    }
    return out
  }

  const misses = []
  const add = (metric, c, day, detail) => {
    const id = `П${misses.length + 1}`
    misses.push({
      id, metric, clientId: c.id, day,
      client: key.get(c.id), detail,
      evidence: evidence(c.id, day, metric),
    })
  }
  for (const c of kpi.stories?.byClient || []) for (const m of c.missed) add('stories', c, m.day, `сторис ${m.done} из ${m.plan}`)
  for (const c of kpi.onTime?.byClient || []) for (const d of c.missed) add('onTime', c, d, 'пост не вышел')

  // Приход в офис: клиента нет, довод один — опоздала ли в тот день вся команда.
  for (const d of kpi.office?.days || []) {
    if (d.state !== 'late' && d.state !== 'absent') continue
    const others = monthData.office.marks.filter(m => m.day === d.day && m.employee_id !== emp)
    const late = others.filter(m => lateBy(markTime(m.arrived_at), monthData.office.rules) > monthData.office.rules.grace_min).length
    misses.push({
      id: `П${misses.length + 1}`, metric: 'office', clientId: null, client: '', day: d.day,
      detail: d.state === 'late' ? `отметка в ${d.at}, опоздание ${d.late} мин` : 'отметки нет',
      evidence: [`из остальных отметились ${others.length}, с опозданием ${late}`],
    })
  }

  const metric = k => (k ? { pct: k.pct, auto: k.auto ?? null, hit: k.hit ?? k.done, total: k.total ?? k.plan, override: k.override?.reason || null } : null)

  const payload = {
    action: 'kpi',
    employee: empName,
    role,
    month: monthLabel,
    clients: mine.map(c => {
      const sh = shoots.filter(s => s.client_id === c.id && s.status !== 'cancelled' && s.shoot_date >= month.from).length
      return { key: key.get(c.id), name: c.name, package: c.package || '', shoots: sh }
    }),
    metrics: { stories: metric(kpi.stories), plan: metric(kpi.plan), onTime: metric(kpi.onTime), office: metric(kpi.office) },
    plan: (kpi.plan?.byClient || []).map(c => ({
      client: key.get(c.id), done: c.done, plan: c.plan, fullPlan: c.fullPlan,
      cut: c.cut?.reason || null, source: c.source,
    })),
    excused: [
      ...(kpi.stories?.byClient || []).flatMap(c => c.excused.map(e => ({ metric: 'stories', client: key.get(c.id), day: e.day, reason: e.reason }))),
      ...(kpi.onTime?.byClient || []).flatMap(c => c.excused.map(e => ({ metric: 'onTime', client: key.get(c.id), day: e.day, reason: e.reason }))),
      ...(kpi.office?.days || []).filter(d => d.state === 'excused').map(d => ({ metric: 'office', client: '', day: d.day, reason: d.excuse.reason })),
    ],
    misses: misses.slice(0, 80).map(m => ({
      id: m.id, metric: m.metric, client: m.client, day: m.day,
      weekday: DOW[dowOf(m.day)], detail: m.detail, evidence: m.evidence,
    })),
  }

  return { payload, misses: new Map(misses.map(m => [m.id, m])) }
}

