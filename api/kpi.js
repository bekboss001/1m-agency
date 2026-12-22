// KPI сотрудника за месяц для его собственного профиля.
//
//   GET ?month=2026-12
//
// Считает сервер, а не браузер: в счёт входят поправки владельца, и человек не
// должен видеть ни их, ни причин (staffView в src/lib/staffKpi.js). Отдаётся
// только KPI того, кто спрашивает: чужого сотрудника запросить нельзя.
// Владелец считает у себя в браузере, ему поправки видны (useStaffProfile.js).

import { isStaff } from '../server/authz.js'
import { buildOwnKpi } from '../server/kpiMonthly.js'
import { astanaClock } from '../server/tgSchedule.js'
import { monthBounds } from '../src/lib/staffKpi.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Метод не поддерживается' })

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !anonKey || !serviceKey) return res.status(500).json({ error: 'сервер не настроен' })

  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(req.query?.month || ''))
  if (!m) return res.status(400).json({ error: 'неверный месяц' })

  const jwt = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!jwt) return res.status(401).json({ error: 'войдите заново' })

  try {
    // Кто спрашивает, решает его токен, а не параметр запроса.
    const mine = { apikey: anonKey, Authorization: `Bearer ${jwt}` }
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: mine })
    if (!userRes.ok) return res.status(401).json({ error: 'войдите заново' })
    const user = await userRes.json()

    const rest = async (method, path) => {
      const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
        method, headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      })
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 200)}`)
      return r.json()
    }

    const [me] = await rest('GET', `profiles?select=role,is_approved,employee_id&id=eq.${encodeURIComponent(user.id)}`)
    if (!isStaff(me)) return res.status(403).json({ error: 'недостаточно прав' })
    if (!me.employee_id) return res.status(200).json({ kpi: null })

    const kpi = await buildOwnKpi(rest, {
      emp: me.employee_id, month: monthBounds(Number(m[1]), Number(m[2]) - 1), today: astanaClock().date,
    })
    return res.status(200).json({ kpi })
  } catch (e) {
    console.error('own kpi:', e?.message || e)
    return res.status(502).json({ error: 'не удалось посчитать' })
  }
}
