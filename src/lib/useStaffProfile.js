// Данные профиля сотрудника: клиенты, команда, съёмки и всё, из чего
// считается KPI месяца.
//
// Грузится сразу по всему агентству, а не по одному человеку: владелец видит
// в своём профиле KPI всей команды, и отдельный запрос на каждого был бы тем же
// объёмом, только медленнее. Считает staffKpi.js.
//
// Поправки KPI видит только владелец (db/kpi_adjustments_private.sql), поэтому
// сырьё месяца грузится только ему. Сотруднику готовый KPI считает сервер
// (api/kpi.js): в его браузер не попадает ни сама поправка, ни причина.
//
// Данные месяца грузятся отдельно от остального: при листании месяцев
// меняются только они, а клиенты и съёмки остаются прежними.

import { useState, useEffect, useCallback } from 'react'
import { supabase } from './supabase'
import { PLAN_COLUMNS } from './postPlan'
import { today as todayIso } from './tz'
import { addDaysIso, SHOOT_LOOKBACK_DAYS } from './staffKpi'
import { loadOffice } from './office'

const SHOOTS_AHEAD_DAYS = 30

// Готовый KPI вошедшего сотрудника за месяц.
async function fetchOwnKpi(month) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { error: 'войдите заново' }
  try {
    const r = await fetch(`/api/kpi?month=${month.from.slice(0, 7)}`, {
      headers: { Authorization: `Bearer ${session.access_token}` },
    })
    const data = await r.json().catch(() => null)
    if (!r.ok || !data) return { error: data?.error || `сервер ответил ${r.status}` }
    return data
  } catch {
    return { error: 'нет связи' }
  }
}

/** profile — из useProfile; пока он не загружен, месяц не запрашивается. */
export function useStaffProfile(month, profile) {
  const isAdmin = profile?.role === 'admin'
  const employeeId = profile?.employee_id || null
  const ready = Boolean(profile)
  const [base, setBase] = useState(null)
  const [monthData, setMonthData] = useState(null)
  const [error, setError] = useState(null)

  const loadBase = useCallback(async () => {
    const day = todayIso()
    const [cRes, eRes, sRes] = await Promise.all([
      supabase.from('clients')
        .select(`id, number, name, color, package, smm_id, operator_id, instagram_account_id, ${PLAN_COLUMNS}`)
        .eq('is_active', true).order('number'),
      // Все колонки: avatar_url появился миграцией profile_2a, и явный список
      // с ней уронил бы запрос в базе, где её ещё не выполнили.
      supabase.from('employees').select('*').order('role').order('name'),
      supabase.from('shoots')
        .select('id, client_id, shoot_date, time_start, location, status, operator_id, smm_id')
        .gte('shoot_date', addDaysIso(day, -SHOOT_LOOKBACK_DAYS))
        .lte('shoot_date', addDaysIso(day, SHOOTS_AHEAD_DAYS))
        .neq('status', 'cancelled'),
    ])

    const clients = cRes.data || []

    // Первая публикация каждого клиента: с неё начинается «Выкладка в срок».
    // Запрос на клиента, а не выборка всей ленты — лента за полгода легко
    // упирается в предел строк PostgREST, а здесь одна строка на клиента.
    const firstRows = await Promise.all(clients.filter(c => c.instagram_account_id).map(c =>
      supabase.from('instagram_media').select('published_on')
        .eq('client_id', c.id).order('published_on').limit(1)
        .then(({ data }) => [c.id, data?.[0]?.published_on || null]),
    ))

    setError(cRes.error || eRes.error || null)
    setBase({
      today: day,
      clients,
      employees: eRes.data || [],
      shoots: sRes.data || [],
      firstMedia: Object.fromEntries(firstRows.filter(([, d]) => d)),
    })
  }, [])

  const loadMonth = useCallback(async () => {
    if (!month || !ready) return
    // Перезагрузка того же месяца (после поправки владельца) не гасит экран:
    // старые цифры стоят, пока не придут новые.
    setMonthData(d => (d && d.key === month.from ? d : null))
    if (!isAdmin) {
      const own = employeeId ? await fetchOwnKpi(month) : {}
      setMonthData({ key: month.from, ownKpi: own.kpi || null, kpiError: own.error || null })
      return
    }
    const [mRes, pRes, sRes, aRes, office] = await Promise.all([
      supabase.from('instagram_media').select('client_id, published_on')
        .gte('published_on', month.from).lte('published_on', month.to),
      supabase.from('posts').select('client_id, publish_date, post_type')
        .eq('status', 'published').gte('publish_date', month.from).lte('publish_date', month.to),
      supabase.from('stories_daily').select('client_id, day, plan, done, package, smm_id, operator_id')
        .gte('day', month.from).lte('day', month.to),
      supabase.from('kpi_adjustments')
        .select('id, employee_id, kind, metric, client_id, day, month, amount, reason, created_at')
        .eq('month', month.from),
      loadOffice(month.from, month.to),
    ])
    setMonthData({
      key: month.from,
      media: mRes.data || [],
      planPosts: pRes.data || [],
      stories: sRes.data || [],
      // Таблицы замеров нет, пока не выполнен db/stories_daily.sql. Это не
      // ошибка экрана: KPI сторис просто скажет, что замеров ещё нет.
      storiesMissing: Boolean(sRes.error),
      adjustments: aRes.data || [],
      // До миграции db/kpi_adjustments.sql таблицы нет: KPI считается как
      // раньше, а кнопки поправок не показываются.
      adjustmentsMissing: Boolean(aRes.error),
      office,
    })
  }, [month?.from, month?.to, ready, isAdmin, employeeId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadBase() }, [loadBase])
  useEffect(() => { loadMonth() }, [loadMonth])

  return {
    base,
    // Пока грузится новый месяц, прежние цифры не показываем: они были бы
    // подписаны чужим месяцем.
    monthData: monthData && month && monthData.key === month.from ? monthData : null,
    error,
    reload: loadBase,
    reloadMonth: loadMonth,
  }
}
