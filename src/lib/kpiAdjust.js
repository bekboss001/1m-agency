// Поправки KPI владельцем: запись и удаление строк kpi_adjustments.
//
// Права проверяет база (RLS: пишет только is_admin()), здесь только удобные
// обёртки, чтобы экраны не собирали строки сами.

import { supabase } from './supabase'

const firstOfMonth = iso => iso.slice(0, 8) + '01'

function result({ error }) {
  if (!error) return {}
  if (error.code === '42P01') return { error: 'Таблицы поправок нет: выполните db/kpi_adjustments.sql' }
  if (error.code === '23505') return { error: 'Такая поправка уже есть' }
  return { error: error.message }
}

/** Зачесть пропущенный день: metric 'stories', 'onTime' или 'office' (там без клиента). */
export async function excuseDay({ emp, metric, clientId = null, day, reason }) {
  return result(await supabase.from('kpi_adjustments').insert({
    employee_id: emp, kind: 'excuse', metric, client_id: clientId,
    day, month: firstOfMonth(day), reason: reason.trim(),
  }))
}

/** Снизить план постов клиента на месяц. */
export async function cutPlan({ emp, clientId, month, amount, reason }) {
  return result(await supabase.from('kpi_adjustments').insert({
    employee_id: emp, kind: 'plan_cut', metric: 'plan', client_id: clientId,
    month, amount, reason: reason.trim(),
  }))
}

/** Выставить итоговый процент метрики за месяц (заменяет прежний). */
export async function overrideKpi({ emp, metric, month, pct, reason }) {
  const del = await supabase.from('kpi_adjustments').delete()
    .eq('employee_id', emp).eq('kind', 'override').eq('metric', metric).eq('month', month)
  if (del.error) return result(del)
  return result(await supabase.from('kpi_adjustments').insert({
    employee_id: emp, kind: 'override', metric, month, amount: pct, reason: reason.trim(),
  }))
}

export async function removeAdjustment(id) {
  return result(await supabase.from('kpi_adjustments').delete().eq('id', id))
}
