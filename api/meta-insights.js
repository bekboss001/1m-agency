// Serverless-прокси к Meta Marketing API.
//
// Токен живёт здесь и в браузер не попадает: переменная называется
// META_ACCESS_TOKEN без префикса VITE_, поэтому Vite её в бандл не вшивает.
//
// Это не сквозной прокси: наружу торчат ровно два GET-запроса статистики,
// параметры которых валидируются ниже. Записать что-либо в рекламный кабинет
// через эту функцию нельзя.

import { isAdmin, isClient } from '../server/authz.js'
import { INSIGHT_FIELDS, campaignFields } from '../src/lib/adGoals.js'

const GRAPH = 'https://graph.facebook.com/v19.0'
const FIELDS = INSIGHT_FIELDS
const DATE_PRESETS = new Set(['yesterday', 'today', 'last_7d', 'last_30d', 'this_month'])

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Метод не поддерживается' })
  }

  // Токен часто копируют из .env вместе с переносом строки или кавычками —
  // Meta на такое отвечает «Cannot parse access token». Чистим на входе.
  const metaToken = (process.env.META_ACCESS_TOKEN || '').trim().replace(/^["']|["']$/g, '')

  // Адрес и anon-ключ Supabase публичны by design — они и так лежат в клиентском
  // бандле, поэтому переиспользуем уже заведённые VITE_-переменные, а не заводим
  // их вторыми копиями. Префикс VITE_ ограничивает только сборку клиента; на
  // сервере читается любая переменная. С токеном Meta так нельзя: у него префикса
  // быть не должно, иначе Vite вошьёт его в бандл — ровно так он и утёк.
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY

  if (!metaToken) {
    console.error('meta-insights: не задан META_ACCESS_TOKEN')
    return res.status(500).json({ error: 'Сервер не сконфигурирован: нет META_ACCESS_TOKEN' })
  }
  if (!supabaseUrl || !supabaseAnonKey) {
    console.error('meta-insights: не заданы переменные Supabase')
    return res.status(500).json({ error: 'Сервер не сконфигурирован: нет доступа к Supabase' })
  }

  const accessToken = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!accessToken) return res.status(401).json({ error: 'Не авторизован' })

  const sbHeaders = { apikey: supabaseAnonKey, Authorization: `Bearer ${accessToken}` }

  // Кто зовёт. Токен сессии проверяет сам Supabase — своей проверки подписи здесь нет.
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: sbHeaders })
  if (!userRes.ok) return res.status(401).json({ error: 'Сессия недействительна' })
  const user = await userRes.json()

  // Кто зовёт: администратор (страница «Таргет») или клиент (свой кабинет).
  const profileRes = await fetch(
    `${supabaseUrl}/rest/v1/profiles?select=role,is_approved,client_id&id=eq.${encodeURIComponent(user.id)}`,
    { headers: sbHeaders },
  )
  const [profile] = profileRes.ok ? await profileRes.json() : []
  const asClient = isClient(profile)
  if (!isAdmin(profile) && !asClient) return res.status(403).json({ error: 'Недостаточно прав' })

  const { datePreset, since, until } = req.body || {}
  let { accountId } = req.body || {}

  // Клиенту кабинет не доверяем из запроса: берём из его карточки сами,
  // сервисным ключом — саму таблицу клиентов ему читать нельзя. Так он
  // видит только свою рекламу, что бы ни прислал.
  if (asClient) {
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!serviceKey) return res.status(500).json({ error: 'Сервер не сконфигурирован: нет SUPABASE_SERVICE_ROLE_KEY' })
    const ownRes = await fetch(
      `${supabaseUrl}/rest/v1/clients?select=meta_account_id&id=eq.${encodeURIComponent(profile.client_id)}`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
    )
    const [own] = ownRes.ok ? await ownRes.json() : []
    if (!own?.meta_account_id) return res.status(404).json({ error: 'Реклама для вашего аккаунта не подключена' })
    accountId = own.meta_account_id
  }
  // Мобильному экрану кампании не нужны, зато нужен ряд по дням для спарклайна;
  // десктопному — наоборот. Оба флага только включают/выключают наши же запросы.
  const withCampaigns = req.body?.withCampaigns !== false
  const withSeries = req.body?.withSeries === true

  if (!/^\d{1,32}$/.test(String(accountId ?? ''))) {
    return res.status(400).json({ error: 'Некорректный accountId' })
  }

  // Период задаётся либо пресетом, либо своим диапазоном — второе Meta
  // принимает как time_range. Даты проверяем сами: они уходят в URL запроса.
  const isRange = since !== undefined || until !== undefined
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

  if (isRange) {
    if (!DATE_RE.test(String(since ?? '')) || !DATE_RE.test(String(until ?? ''))) {
      return res.status(400).json({ error: 'Некорректные даты периода' })
    }
    if (since > until) {
      return res.status(400).json({ error: 'Начало периода позже конца' })
    }
    // Год с запасом: более длинные выборки Meta всё равно режет, а запрос
    // становится тяжёлым для всех кабинетов сразу.
    if ((Date.parse(until) - Date.parse(since)) / 86400000 > 366) {
      return res.status(400).json({ error: 'Диапазон больше года' })
    }
  } else if (!DATE_PRESETS.has(datePreset)) {
    return res.status(400).json({ error: 'Некорректный период' })
  }

  // Окно для обычного запроса и то же окно внутри фильтра insights у кампаний.
  const windowParams = isRange
    ? { time_range: JSON.stringify({ since, until }) }
    : { date_preset: datePreset }
  const campaignWindow = isRange
    ? `insights.time_range(${encodeURIComponent(JSON.stringify({ since, until }))})`
    : `insights.date_preset(${datePreset})`

  // Токен видит все кабинеты бизнес-менеджера, а приложению нужны только те,
  // что привязаны к клиентам — иначе любой админ мог бы вытащить чужую статистику.
  // Кабинет клиента уже взят из его же карточки.
  if (!asClient) {
    const clientRes = await fetch(
      `${supabaseUrl}/rest/v1/clients?select=id&meta_account_id=eq.${encodeURIComponent(accountId)}&limit=1`,
      { headers: sbHeaders },
    )
    const [client] = clientRes.ok ? await clientRes.json() : []
    if (!client) {
      return res.status(403).json({ error: 'Рекламный кабинет не привязан ни к одному клиенту' })
    }
  }

  const base = `${GRAPH}/act_${accountId}`
  const insightsParams = new URLSearchParams({
    fields: FIELDS,
    ...windowParams,
    access_token: metaToken,
  })

  const seriesParams = new URLSearchParams({
    fields: 'spend',
    ...windowParams,
    time_increment: '1',
    access_token: metaToken,
  })

  const campaignsUrl = withAdsets =>
    `${base}/campaigns?fields=${campaignFields(campaignWindow, withAdsets)}` +
    `&limit=100&access_token=${encodeURIComponent(metaToken)}`

  try {
    const [insightsRes, firstCampaignsRes, seriesRes] = await Promise.all([
      fetch(`${base}/insights?${insightsParams}`),
      withCampaigns ? fetch(campaignsUrl(true)) : null,
      withSeries ? fetch(`${base}/insights?${seriesParams}`) : null,
    ])

    // Группы объявлений нужны только чтобы точнее понять цель кампании. Если
    // Meta их не отдала, лучше кампании без них, чем экран без кампаний.
    const campaignsRes = firstCampaignsRes && !firstCampaignsRes.ok
      ? await fetch(campaignsUrl(false))
      : firstCampaignsRes

    if (!insightsRes.ok) {
      const body = await insightsRes.json().catch(() => null)
      const meta = body?.error

      // 190 — проблема с самим токеном. Отвечаем так, чтобы было понятно, где
      // чинить: сообщение Meta про «cannot parse» ничего не говорит о том, что
      // виновата переменная окружения.
      if (meta?.code === 190) {
        console.error('meta-insights: токен отклонён Meta —', meta.message)
        return res.status(502).json({
          error: 'Токен Meta не принят. Проверьте META_ACCESS_TOKEN в настройках Vercel: значение должно быть без кавычек, пробелов и переносов строки.',
        })
      }

      // Наружу отдаём только текст ошибки Meta — не тело запроса и не URL с токеном.
      return res.status(502).json({ error: meta?.message || 'Ошибка Meta API' })
    }

    const insights = await insightsRes.json()
    const campaigns = campaignsRes?.ok ? await campaignsRes.json() : { data: [] }
    const series = seriesRes?.ok ? await seriesRes.json() : { data: [] }

    return res.status(200).json({
      stats: insights.data?.[0] || null,
      campaigns: campaigns.data || [],
      series: (series.data || []).map(d => ({ date: d.date_start, spend: parseFloat(d.spend) || 0 })),
    })
  } catch (e) {
    console.error('meta-insights: запрос к Meta не удался', e)
    return res.status(502).json({ error: 'Meta API недоступен' })
  }
}
