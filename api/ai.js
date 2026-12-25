// ИИ приложения: разбор таргета и разбор KPI. Помощник для сотрудников живёт
// отдельно, в api/assistant.js.
//
// Ключ Anthropic живёт здесь и только здесь — в браузерный бандл он не попадает
// ни при каких условиях. Это тот же урок, что с токеном Meta: любая переменная
// с префиксом VITE_ оказывается в исходниках страницы.
//
// Ответ отдаётся потоком (SSE). Разбор пишется секунд десять, и без потока
// человек всё это время смотрит на пустой экран, а запрос рискует упереться
// в таймаут функции.

import Anthropic from '@anthropic-ai/sdk'
import { isStaff, isAdmin } from '../server/authz.js'
import { clip } from '../server/text.js'
import { TARGET_SYSTEM, renderTargetData } from '../server/targetPrompt.js'
import { KPI_SYSTEM, KPI_SCHEMA, renderKpiData } from '../server/kpiPrompt.js'
import { STYLE_DEFAULT, DEFAULT_BLOCKS } from '../server/scriptTool.js'

const MODEL = 'claude-opus-5'

// Тарифы Claude Opus 5, $ за миллион токенов. Нужны, чтобы писать в журнал
// расхода живые деньги, а не абстрактные токены.
const PRICE = { input: 5, output: 25, cacheRead: 0.5 }

// Потолок реплик в час на человека. Не про экономию — про защиту от цикла,
// в котором интерфейс шлёт запрос сам себе.
const HOURLY_LIMIT = 80

async function sbGet(url, headers) {
  const res = await fetch(url, { headers })
  if (!res.ok) return null
  return res.json()
}

/* ─────────────────────── Общее для всех действий ──────────────────────── */

function startStream(res) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders?.()
}

// Расход в долларах, а не в токенах: токены сами по себе владельцу ничего не
// говорят. Пишется без await и без права уронить ответ: человек своё уже
// получил, и сбой журнала не повод показывать ему ошибку.
function logUsage({ supabaseUrl, sb, user, kind, clientId = null, usage }) {
  const u = usage || {}
  const cost =
    ((u.input_tokens || 0) * PRICE.input +
     (u.output_tokens || 0) * PRICE.output +
     (u.cache_read_input_tokens || 0) * PRICE.cacheRead) / 1_000_000

  fetch(`${supabaseUrl}/rest/v1/ai_usage`, {
    method: 'POST',
    headers: { ...sb, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      user_id: user.id,
      client_id: clientId,
      kind,
      model: MODEL,
      input_tokens: u.input_tokens || 0,
      output_tokens: u.output_tokens || 0,
      cache_read_tokens: u.cache_read_input_tokens || 0,
      cost_usd: Number(cost.toFixed(5)),
    }),
  }).catch(() => {})

  return Number(cost.toFixed(4))
}

// Заголовки к этому моменту уже ушли, обычный res.status(500) не годится.
// Настоящий текст ошибки лежит в error.error.message; e.message это строка
// целиком с кодом и JSON, читать её человеку тяжело.
function describeError(e) {
  const detail = e?.error?.error?.message || e?.message || ''
  if (e?.status === 401) return 'Ключ Anthropic не принят. Проверьте ANTHROPIC_API_KEY в настройках Vercel.'
  if (e?.status === 429) return 'Anthropic ограничил частоту. Попробуйте через минуту.'
  if (e?.status === 400) return `Запрос отклонён: ${detail}`
  return detail || 'Не удалось получить ответ'
}

/* ──────────────────────────────── Обработчик ──────────────────────────── */

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Метод не поддерживается' })

  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim()
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY

  if (!apiKey) {
    return res.status(500).json({ error: 'Сервер не сконфигурирован: нет ANTHROPIC_API_KEY в настройках Vercel' })
  }
  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(500).json({ error: 'Сервер не сконфигурирован: нет доступа к Supabase' })
  }

  const accessToken = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!accessToken) return res.status(401).json({ error: 'Не авторизован' })

  // Ходим в базу под токеном самого пользователя, а не сервисным ключом:
  // так RLS работает как обычно и сотрудник не вытянет чужого клиента.
  const sb = { apikey: supabaseAnonKey, Authorization: `Bearer ${accessToken}` }

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: sb })
  if (!userRes.ok) return res.status(401).json({ error: 'Сессия недействительна' })
  const user = await userRes.json()

  // Модель стоит денег, а зарегистрироваться может кто угодно: пускаем
  // только сотрудников, одобренных администратором (server/authz.js).
  const [me] = (await sbGet(
    `${supabaseUrl}/rest/v1/profiles?select=role,is_approved&id=eq.${encodeURIComponent(user.id)}`, sb,
  )) || []
  if (!isStaff(me)) return res.status(403).json({ error: 'Недостаточно прав' })

  if (req.body?.action === 'prompt') {
    return res.status(200).json({
      default: STYLE_DEFAULT,
      defaultBlocks: DEFAULT_BLOCKS.join('\n'),
    })
  }

  // Ограничение по частоте общее для всех действий: оно про защиту от цикла,
  // а циклу всё равно, что именно он шлёт.
  const hourAgo = new Date(Date.now() - 3600_000).toISOString()
  const recent = await sbGet(
    `${supabaseUrl}/rest/v1/ai_usage?select=id&user_id=eq.${encodeURIComponent(user.id)}&created_at=gte.${hourAgo}`,
    sb,
  )
  if (Array.isArray(recent) && recent.length >= HOURLY_LIMIT) {
    return res.status(429).json({ error: 'Слишком много запросов за час. Попробуйте позже.' })
  }

  /* ───────────────────────── Разбор рекламы ──────────────────────────── */

  /* ───────────────────────── Разбор KPI ──────────────────────────────── */

  // Только владелец: это оценка человека, и в выгрузке KPI всей его работы.
  // Ответ не потоком, а JSON по схеме: кроме текста нужны пропуски, которые
  // модель предлагает зачесть, и их экран превращает в кнопки.
  if (req.body?.action === 'kpi') {
    if (!isAdmin(me)) return res.status(403).json({ error: 'Разбор KPI доступен только владельцу' })
    const data = renderKpiData(req.body || {})
    try {
      const anthropic = new Anthropic({ apiKey })
      const msg = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 16000,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: KPI_SCHEMA } },
        system: [{ type: 'text', text: KPI_SYSTEM, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: data }],
      })
      logUsage({ supabaseUrl, sb, user, kind: 'kpi', usage: msg.usage })

      if (msg.stop_reason === 'refusal') return res.status(502).json({ error: 'Модель отказалась отвечать. Попробуйте ещё раз.' })
      if (msg.stop_reason === 'max_tokens') return res.status(502).json({ error: 'Разбор оборвался на середине. Попробуйте ещё раз.' })
      const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('')
      let out
      try { out = JSON.parse(text) } catch { return res.status(502).json({ error: 'Модель вернула ответ не в том виде. Попробуйте ещё раз.' }) }
      return res.status(200).json({
        review: String(out.review || ''),
        suggestions: (Array.isArray(out.suggestions) ? out.suggestions : [])
          .map(s => ({ miss: String(s.miss || ''), reason: clip(s.reason, 300) }))
          .filter(s => s.miss && s.reason),
      })
    } catch (e) {
      console.error('ai kpi:', e)
      return res.status(502).json({ error: describeError(e) })
    }
  }

  if (req.body?.action === 'analyze') {
    const { period, compare, scope, rows } = req.body || {}
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'Нет данных для разбора' })
    }

    const data = renderTargetData({ period, compare, scope, rows })

    startStream(res)
    const send = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`)

    try {
      const anthropic = new Anthropic({ apiKey })
      const stream = anthropic.messages.stream({
        model: MODEL,
        // Разбор длинный (итог, каждая кампания, план, тесты), а модель ещё и
        // думает перед ответом: с прежними 4000 его обрезало бы на середине.
        max_tokens: 16000,
        // medium, а не high: на high модель думает заметно дольше, и разбор
        // по всем кабинетам рискует упереться в предел времени функции.
        output_config: { effort: 'medium' },
        // Инструкция стабильна, а выгрузка меняется каждый раз, поэтому кэш
        // ставим на инструкцию: иначе он не попадал бы ни разу.
        system: [{ type: 'text', text: TARGET_SYSTEM, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: data }],
      })

      stream.on('text', t => send({ t }))
      const final = await stream.finalMessage()

      logUsage({ supabaseUrl, sb, user, kind: 'target', usage: final.usage })
      send({ done: true })
      res.end()
    } catch (e) {
      console.error('ai analyze:', e)
      send({ error: describeError(e) })
      res.end()
    }
    return
  }

  // Сценарии и тексты теперь пишет помощник: api/assistant.js.
  return res.status(400).json({ error: 'Неизвестное действие' })
}
