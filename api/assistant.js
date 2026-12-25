// Помощник для сотрудников: разговор, карточки, память и недельные обзоры.
//
// POST action:
//   chat     сообщение сотрудника; ответ потоком (SSE);
//   context  обновить слепок Instagram и рекламы клиента;
//   weekly   пересобрать обзор трендов или опыт агентства, только владелец;
//   plan     прочитать готовый КП с фото, из PDF или текста (server/planRead.js).
// GET — то же недельное обновление и уборка старых картинок по расписанию
// Vercel, с CRON_SECRET.
//
// В базу функция ходит под токеном самого человека, поэтому чужого клиента,
// чужой чат и чужую память ему не отдаст сама база (db/assistant.sql).
//
// Ответ сохраняет сервер, а не приложение: человек может закрыть телефон, пока
// помощник думает, и найти ответ на месте, когда вернётся.
//
// Кадры потока: { chat }, { status }, { t }, { card }, { drop }, { plan }, { done }, { error }.

import Anthropic from '@anthropic-ai/sdk'
import { randomUUID } from 'node:crypto'
import { isStaff, isAdmin } from '../server/authz.js'
import { astanaToday } from '../server/contractPeriod.js'
import { parseBlocks, STYLE_DEFAULT } from '../server/scriptTool.js'
import { fetchMeta, fetchRival, cleanUsername, renderClient, pickPosts, postLine, todayLine } from '../server/assistantData.js'
import {
  CARDS, buildSystem, buildTools, webTools, buildMessages, picturesOf, renderShared, validCard, withoutClients,
  TRENDS_SYSTEM, EXPERIENCE_SYSTEM, EXPERIENCE_SCHEMA,
} from '../server/assistantPrompt.js'
import { drawImage } from '../server/assistantImage.js'
import { PLAN_READ_SYSTEM, PLAN_READ_SCHEMA, planContent } from '../server/planRead.js'
import { clip, whole, wholeDeep } from '../server/text.js'

const MODEL = 'claude-opus-5-6'
// Если модель откажется отвечать, Anthropic сам передаст запрос запасной.
const BETAS = ['server-side-fallback-2026-07-01']
// $ за миллион токенов и за один поиск в интернете.
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, search: 0.01 }

const HOURLY_LIMIT = 60
const MAX_ROUNDS = 8
const MAX_ROWS = 40       // сколько последних реплик помнит разговор
const MAX_IMAGES = 4      // сколько последних картинок прикладывать к запросу
const MAX_DRAWN = 3       // сколько картинок рисовать за один ответ
const KEEP_DAYS = 60      // сколько хранить картинки из переписки
const TIME_LIMIT = 280_000
const FRESH = 24 * 3600_000
const UUID = /^[0-9a-f-]{36}$/i

const CLIENT_COLUMNS = 'id,name,brief,brief_data,total_posts,published_posts,instagram_account_id,meta_account_id,package,period_plan'
const STATUS = {
  web_search: 'Ищу в интернете', web_fetch: 'Читаю источник', client_posts: 'Смотрю посты клиента',
  script: 'Пишу сценарий', text: 'Пишу текст', ideas: 'Придумываю идеи', plan: 'Собираю план', image: 'Рисую картинку, это около минуты',
  remember: 'Запоминаю', competitor: 'Смотрю конкурента',
}

/* ──────────────────────────────── Общее ──────────────────────────────── */

const day = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)

/** База под нужными правами. get при отказе отдаёт null, write — бросает ошибку. */
function database(url, headers) {
  return {
    async get(path) {
      const r = await fetch(`${url}/rest/v1/${path}`, { headers })
      return r.ok ? r.json() : null
    },
    async write(method, path, body, prefer = 'return=minimal') {
      const r = await fetch(`${url}/rest/v1/${path}`, {
        method, headers: { ...headers, 'Content-Type': 'application/json', Prefer: prefer },
        body: body === undefined ? undefined : JSON.stringify(wholeDeep(body)),
      })
      const text = await r.text()
      if (!r.ok) throw Object.assign(new Error(`Supabase ${r.status}: ${text.slice(0, 200)}`), { db: r.status, missing: /PGRST205|42P01/.test(text) })
      return text ? JSON.parse(text) : null
    },
  }
}

function openStream(res) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders?.()
  // Человек мог закрыть приложение: писать уже некуда, но ответ надо довести
  // до конца и сохранить.
  res.on?.('error', () => {})
  const write = s => { if (!res.writableEnded && !res.destroyed) res.write(s) }
  const beat = setInterval(() => write(': ping\n\n'), 12000)
  return {
    send: obj => write(`data: ${JSON.stringify(obj)}\n\n`),
    end: () => { clearInterval(beat); if (!res.writableEnded) res.end() },
  }
}

async function logUsage(db, { userId, clientId = null, kind, usage, extra = 0 }) {
  const sum = k => usage.reduce((s, u) => s + (u?.[k] || 0), 0)
  const searches = usage.reduce((s, u) => s + (u?.server_tool_use?.web_search_requests || 0), 0)
  const cost = (sum('input_tokens') * PRICE.input + sum('output_tokens') * PRICE.output +
    sum('cache_read_input_tokens') * PRICE.cacheRead + sum('cache_creation_input_tokens') * PRICE.cacheWrite) / 1e6 + searches * PRICE.search + extra
  if (!cost) return
  await db.write('POST', 'ai_usage', {
    user_id: userId, client_id: clientId, kind, model: MODEL,
    input_tokens: sum('input_tokens') + sum('cache_creation_input_tokens'), output_tokens: sum('output_tokens'),
    cache_read_tokens: sum('cache_read_input_tokens'), cost_usd: Number(cost.toFixed(5)),
  }).catch(e => console.error('assistant usage:', e.message))
}

function describeError(e) {
  if (e?.say) return e.say
  if (e?.missing) return 'Помощник ещё не подключён к базе. Владельцу нужно выполнить db/assistant.sql.'
  if (e?.db) return 'База не приняла запись. Обновите страницу и попробуйте ещё раз.'
  if (e?.name === 'APIUserAbortError' || e?.name === 'AbortError') return 'Ответ занял слишком много времени. Попробуйте задачу поменьше.'
  const detail = e?.error?.error?.message || e?.message || ''
  if (e?.status === 401) return 'Ключ Anthropic не принят. Проверьте ANTHROPIC_API_KEY в настройках Vercel.'
  if (e?.status === 429) return 'Сейчас слишком много запросов. Попробуйте через минуту.'
  if (e?.status === 529 || e?.status >= 500) return 'Модель перегружена. Попробуйте через минуту.'
  if (/credit balance/i.test(detail)) return 'На счёте Anthropic закончились деньги. Пополнить может владелец.'
  if (e?.status === 400) return 'Помощник не смог прочитать этот запрос. Попробуйте ещё раз, а если повторится, начните новый разговор.'
  return 'Не получилось получить ответ. Попробуйте ещё раз.'
}

/* ─────────────────────────────── Обработчик ──────────────────────────── */

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')

  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim()
  const metaToken = (process.env.META_ACCESS_TOKEN || '').trim().replace(/^["']|["']$/g, '')
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anon) return res.status(500).json({ error: 'Сервер не сконфигурирован: нет доступа к Supabase' })

  if (req.method === 'GET') {
    const secret = process.env.CRON_SECRET
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Не авторизован' })
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!service || !apiKey) return res.status(500).json({ error: 'Сервер не сконфигурирован' })
    const db = database(url, { apikey: service, Authorization: `Bearer ${service}` })
    const jobs = await Promise.allSettled([
      ...['trends', 'experience'].map(job => weekly(job, { db, apiKey, metaToken, userId: null })),
      cleanShots(db, url, { apikey: service, Authorization: `Bearer ${service}` }),
    ])
    jobs.forEach(j => j.reason && console.error('assistant weekly:', j.reason))
    return res.status(200).json({ results: jobs.map(j => j.status) })
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Метод не поддерживается' })

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return res.status(401).json({ error: 'Не авторизован' })
  const headers = { apikey: anon, Authorization: `Bearer ${token}` }
  const userRes = await fetch(`${url}/auth/v1/user`, { headers })
  if (!userRes.ok) return res.status(401).json({ error: 'Сессия закончилась, войдите заново' })
  const user = await userRes.json()

  const db = database(url, headers)
  const [me] = (await db.get(`profiles?select=role,is_approved&id=eq.${encodeURIComponent(user.id)}`)) || []
  if (!isStaff(me)) return res.status(403).json({ error: 'Недостаточно прав' })

  const body = req.body || {}
  const today = astanaToday()

  /* ── Слепок клиента ── */
  if (body.action === 'context') {
    if (!UUID.test(body.clientId || '')) return res.status(400).json({ error: 'Клиент не указан' })
    const client = await loadClient(db, body.clientId)
    if (!client) return res.status(403).json({ error: 'Этот клиент вам не открыт' })
    const { meta, at } = await clientMeta(db, client, metaToken, today, body.force === true)
    return res.status(200).json({
      at, username: meta.ig?.username || null, posts: meta.ig?.posts?.length ?? null,
      error: meta.ig?.error || null, ads: Boolean(meta.ads?.items?.length),
      rivals: (meta.rivals || []).map(r => ({ username: r.username, error: r.error || null })),
    })
  }

  if (!apiKey) return res.status(500).json({ error: 'Нет ключа ИИ: добавьте ANTHROPIC_API_KEY в настройках Vercel' })

  // Лимиты до начала потока: здесь ещё можно ответить обычной ошибкой.
  const hourAgo = new Date(Date.now() - 3600_000).toISOString()
  const [recent, budget] = await Promise.all([
    db.get(`ai_usage?select=id&user_id=eq.${encodeURIComponent(user.id)}&created_at=gte.${hourAgo}`),
    db.write('POST', 'rpc/ai_budget_ok', {}).catch(() => null),
  ])
  if (recent?.length >= HOURLY_LIMIT) return res.status(429).json({ error: 'Слишком много запросов за час. Попробуйте позже.' })
  if (budget === false) return res.status(402).json({ error: 'Лимит на ИИ в этом месяце закончился. Поднять его может владелец в настройках.' })

  if (body.action === 'weekly') {
    if (!isAdmin(me)) return res.status(403).json({ error: 'Обновлять обзоры может только владелец' })
    if (!['trends', 'experience'].includes(body.job)) return res.status(400).json({ error: 'Неизвестный обзор' })
    const out = openStream(res)
    try {
      const row = await weekly(body.job, { db, apiKey, metaToken, userId: user.id, send: out.send })
      out.send({ done: true, note: row })
    } catch (e) {
      console.error('assistant weekly:', e)
      out.send({ error: describeError(e) })
    }
    return out.end()
  }

  if (body.action === 'plan') {
    const content = planContent(body)
    if (!content) return res.status(400).json({ error: 'Файл не подошёл: слишком большой или в незнакомом формате' })
    const out = openStream(res)
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), TIME_LIMIT)
    try {
      out.send({ plan: await readPlan(content, { db, apiKey, userId: user.id, send: out.send, signal: abort.signal }) })
      out.send({ done: true })
    } catch (e) {
      console.error('assistant plan:', e)
      out.send({ error: describeError(e) })
    }
    clearTimeout(timer)
    return out.end()
  }

  if (body.action !== 'chat') return res.status(400).json({ error: 'Неизвестное действие' })

  /* ── Разговор ── */
  const text = typeof body.text === 'string' ? clip(body.text.trim(), 8000) : ''
  const shots = (Array.isArray(body.images) ? body.images : []).slice(0, MAX_IMAGES).map(s => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(s))
    return m && m[2].length < 2_000_000 ? { media_type: m[1], data: m[2] } : null
  })
  if (shots.includes(null)) return res.status(400).json({ error: 'Снимок не подошёл: нужен JPG или PNG поменьше' })
  if (!body.retry && !text && !shots.length) return res.status(400).json({ error: 'Пустое сообщение' })
  if (body.chatId && !UUID.test(body.chatId)) return res.status(400).json({ error: 'Чат не найден' })
  if (body.clientId && !UUID.test(body.clientId)) return res.status(400).json({ error: 'Клиент не найден' })

  const out = openStream(res)
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIME_LIMIT)
  try {
    // Подпись Vercel для картинок: действует, пока идёт этот запрос.
    await talk({ gatewayKey: req.headers['x-vercel-oidc-token'], body, text, shots, db, url, headers, user, apiKey, metaToken, today, send: out.send, signal: abort.signal })
  } catch (e) {
    console.error('assistant chat:', e)
    out.send({ error: describeError(e) })
  }
  clearTimeout(timer)
  out.end()
}

/* ──────────────────────────────── Данные ─────────────────────────────── */

const loadClient = async (db, id) => (await db.get(`clients?select=${CLIENT_COLUMNS}&id=eq.${id}`))?.[0] || null

/** Instagram, реклама и конкуренты клиента: из слепка, а раз в сутки заново. */
async function clientMeta(db, client, token, today, force) {
  const [saved] = (await db.get(`ai_client_context?select=data,updated_at&client_id=eq.${client.id}`)) || []
  if (!force && saved?.data?.v === 1 && Date.now() - Date.parse(saved.updated_at) < FRESH) return { meta: saved.data, at: saved.updated_at }
  if (!token) return { meta: saved?.data || { v: 1, ig: { error: 'нет доступа к Meta' }, ads: null, rivals: [] }, at: saved?.updated_at || null }

  const rivals = (await db.get(`ai_notes?select=text&kind=eq.competitor&client_id=eq.${client.id}&order=created_at`)) || []
  const meta = await fetchMeta(client, rivals.map(r => r.text), token, today)
  // Meta не ответила: вчерашние данные полезнее пустых.
  if (meta.ig?.error && saved?.data?.ig?.posts) meta.ig = saved.data.ig
  const at = new Date().toISOString()
  // Неудачу не запоминаем на сутки: следующий вопрос попробует снова.
  if (!meta.ig?.error) await saveMeta(db, client.id, meta, at)
  return { meta, at }
}
const saveMeta = (db, clientId, data, at = new Date().toISOString()) =>
  db.write('POST', 'ai_client_context?on_conflict=client_id', { client_id: clientId, data, updated_at: at }, 'resolution=merge-duplicates,return=minimal')
    .catch(e => console.error('assistant context:', e.message))

async function systemBlocks(db, client, meta, today) {
  const [settings, notes, posts, shoots] = await Promise.all([
    db.get('app_settings?select=key,value&key=in.(ai_script_prompt,ai_script_blocks)'),
    db.get(`ai_notes?select=kind,client_id,text,created_at&kind=neq.competitor&${client ? `or=(client_id.is.null,client_id.eq.${client.id})` : 'client_id=is.null'}&order=created_at.desc&limit=200`),
    client && db.get(`posts?select=title,post_type,status,publish_date&client_id=eq.${client.id}&publish_date=gte.${day(today, -21)}&publish_date=lte.${day(today, 45)}&order=publish_date&limit=60`),
    client && db.get(`shoots?select=shoot_date,time_start,notes&client_id=eq.${client.id}&shoot_date=gte.${today}&status=neq.cancelled&order=shoot_date&limit=10`),
  ])
  const set = Object.fromEntries((settings || []).map(r => [r.key, r.value]))
  const blocks = parseBlocks(set.ai_script_blocks)
  const custom = typeof set.ai_script_prompt === 'string' ? set.ai_script_prompt.trim() : ''
  const style = custom
    ? 'ПРАВИЛА ПИСЬМА ОТ ВЛАДЕЛЬЦА\nОни задают язык, тон и запреты. Если в них описана форма ответа или разметка сценария, её не используй: форму задают карточки.\n' + custom
    : STYLE_DEFAULT
  const all = notes || []
  const general = all.filter(n => !n.client_id)
  const shared = renderShared({
    trend: general.find(n => n.kind === 'trend'), experience: general.find(n => n.kind === 'experience'),
    finds: general.filter(n => n.kind === 'find').slice(0, 30), rules: general.filter(n => n.kind === 'memory').slice(0, 40),
  })
  const about = client
    ? renderClient({ client, meta, posts, shoots, notes: all.filter(n => n.client_id).slice(0, 60).reverse(), today })
    : `${todayLine(today)} Клиент не выбран: это общий вопрос. Если для ответа нужен конкретный клиент, предложи выбрать его в начале нового разговора.`
  // От постоянного к меняющемуся: так повторные запросы читаются из кэша.
  const cache = { type: 'ephemeral' }
  return {
    blocks,
    system: [
      { type: 'text', text: buildSystem(blocks, style), cache_control: cache },
      ...(shared ? [{ type: 'text', text: shared, cache_control: cache }] : []),
      { type: 'text', text: about, cache_control: cache },
    ],
  }
}

/* ─────────────────────────────── Снимки ──────────────────────────────── */

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

async function saveShot(url, headers, chatId, img) {
  const path = `${chatId}/${randomUUID()}.${EXT[img.media_type]}`
  const r = await fetch(`${url}/storage/v1/object/assistant/${path}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': img.media_type }, body: Buffer.from(img.data, 'base64'),
  })
  if (!r.ok) throw Object.assign(new Error('storage ' + r.status), { say: 'Снимок не сохранился. Попробуйте ещё раз или отправьте без него.' })
  return path
}
async function loadShot(url, headers, path) {
  const r = await fetch(`${url}/storage/v1/object/authenticated/assistant/${path}`, { headers }).catch(() => null)
  if (!r?.ok) return null
  return { media_type: r.headers.get('content-type') || 'image/jpeg', data: Buffer.from(await r.arrayBuffer()).toString('base64') }
}

/**
 * Уборка раз в неделю: картинки старше KEEP_DAYS и всё из удалённых чатов.
 * Место в хранилище не бесконечное, а сама переписка остаётся.
 */
async function cleanShots(db, url, headers) {
  const api = (method, path, body) => fetch(`${url}/storage/v1/object/${path}`, { method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const list = async (prefix, offset = 0) => {
    const r = await api('POST', 'list/assistant', { prefix, limit: 1000, offset })
    if (!r.ok) throw new Error('storage list ' + r.status)
    return r.json()
  }
  const folders = []
  for (let n = 0; ; n += 1000) {
    const page = await list('', n)
    folders.push(...page.map(x => x.name).filter(x => UUID.test(x)))
    if (page.length < 1000) break
  }
  const old = Date.now() - KEEP_DAYS * 86400000
  let gone = 0
  for (let i = 0; i < folders.length; i += 40) {
    const some = folders.slice(i, i + 40)
    const chats = await db.get(`ai_chats?select=id&id=in.(${some.join(',')})`)
    if (!chats) throw new Error('chats are not readable') // без списка чатов живое не отличить от лишнего
    const alive = new Set(chats.map(c => c.id))
    const files = (await Promise.all(some.map(async f => (await list(f)).filter(x => !alive.has(f) || Date.parse(x.created_at) < old).map(x => `${f}/${x.name}`)))).flat()
    if (!files.length) continue
    const r = await api('DELETE', 'assistant', { prefixes: files })
    if (!r.ok) throw new Error('storage delete ' + r.status)
    gone += files.length
  }
  console.log('assistant: старых картинок удалено', gone)
}

/* ─────────────────────────────── Разговор ────────────────────────────── */

async function talk({ gatewayKey, body, text, shots, db, url, headers, user, apiKey, metaToken, today, send, signal }) {
  /* Чат: свой или новый. Клиент у чата один и не меняется. */
  let chat
  if (body.chatId) {
    chat = (await db.get(`ai_chats?select=id,title,client_id&id=eq.${body.chatId}`))?.[0]
    if (!chat) throw Object.assign(new Error('no chat'), { say: 'Этот чат удалён или вам не открыт' })
  } else {
    const title = clip((text || 'Разбор снимка').replace(/\s+/g, ' '), 70)
    ;[chat] = await db.write('POST', 'ai_chats?select=id,title,client_id', { client_id: body.clientId || null, title, created_by: user.id }, 'return=representation')
  }
  const client = chat.client_id ? await loadClient(db, chat.client_id) : null
  if (chat.client_id && !client) throw Object.assign(new Error('no client'), { say: 'Этот клиент вам не открыт' })

  // Старый сценарий из архива становится началом нового разговора.
  if (!body.chatId && body.seed) {
    // Названия блоков у него свои: с тех пор их могли поменять в настройках.
    const roles = (Array.isArray(body.seed.lines) ? body.seed.lines : []).map(l => String(l?.role || '').slice(0, 40)).filter(Boolean)
    const data = validCard('script', body.seed, roles)
    if (data) await db.write('POST', 'ai_messages', { chat_id: chat.id, role: 'assistant', content: '', meta: { cards: [{ id: 'card_' + randomUUID().replace(/-/g, ''), name: 'script', data }] } })
  }
  const fresh = new Map()
  if (!body.retry) {
    const paths = await Promise.all(shots.map(s => saveShot(url, headers, chat.id, s)))
    paths.forEach((p, i) => fresh.set(p, shots[i]))
    await db.write('POST', 'ai_messages', { chat_id: chat.id, role: 'user', content: text, author_id: user.id, meta: paths.length ? { images: paths } : null })
  }
  send({ chat: { id: chat.id, title: chat.title, client_id: chat.client_id } })

  /* Всё, что нужно модели, собираем разом. */
  if (client) send({ status: `Смотрю, что с «${client.name}»` })
  const [{ meta }, rows] = await Promise.all([
    client ? clientMeta(db, client, metaToken, today, false) : { meta: null },
    db.get(`ai_messages?select=role,content,meta&chat_id=eq.${chat.id}&order=seq.desc&limit=${MAX_ROWS}`),
  ])
  const { blocks, system } = await systemBlocks(db, client, meta, today)
  const history = (rows || []).reverse()
  if (history[history.length - 1]?.role !== 'user') throw Object.assign(new Error('no question'), { say: 'Ответ на это сообщение уже есть, обновите чат' })

  const pictures = picturesOf(history)
  const paths = pictures.slice(-MAX_IMAGES)
  const images = new Map(fresh)
  await Promise.all(paths.filter(p => !images.has(p)).map(async p => { const i = await loadShot(url, headers, p); if (i) images.set(p, i) }))
  const messages = buildMessages(history, new Map([...images].filter(([p]) => paths.includes(p))))

  /* Ответ: модель может сходить в интернет, за постами и вернуться. */
  const anthropic = new Anthropic({ apiKey })
  const tools = buildTools(blocks)
  const cards = []
  const drawn = { n: 0, cost: 0, key: gatewayKey }
  const sources = new Map()
  const usage = []
  let answer = ''
  let cutShort = false
  send({ status: 'Думаю' })

  const save = async () => {
    const data = { ...(cards.length && { cards }), ...(sources.size && { sources: [...sources.values()].slice(0, 6) }), ...(cutShort && { cut: true }) }
    const [row] = await db.write('POST', 'ai_messages?select=id,role,content,meta,author_id,created_at,seq', {
      chat_id: chat.id, role: 'assistant', content: answer.trim(), meta: Object.keys(data).length ? data : null,
    }, 'return=representation')
    // У чата, который начался с карточки, понятнее имя карточки.
    const title = history.length === 1 && cards.length ? cards[0].data.title : chat.title
    await db.write('PATCH', `ai_chats?id=eq.${chat.id}`, { title, updated_at: new Date().toISOString() }).catch(() => {})
    send({ done: true, message: row, title })
  }

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const final = await oneRound({ anthropic, system, tools, messages, send, signal, gap: Boolean(answer) })
      usage.push(final.usage)
      const said = final.content.filter(b => b.type === 'text')
      answer += (answer && said.length ? '\n\n' : '') + said.map(b => b.text).join('')
      for (const b of said) for (const c of b.citations || []) if (c.url && !sources.has(c.url)) sources.set(c.url, { url: c.url, title: clip(c.title, 120) })

      if (final.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: final.content }); continue }
      if (final.stop_reason === 'refusal') {
        if (answer.trim() || cards.length) break
        throw Object.assign(new Error('refusal'), { say: 'На такой запрос помощник не отвечает. Попробуйте сформулировать иначе.' })
      }
      if (final.stop_reason === 'max_tokens') { cutShort = true; break }
      if (final.stop_reason !== 'tool_use') break

      const calls = final.content.filter(b => b.type === 'tool_use')
      const results = await Promise.all(calls.map(call => runTool(call, {
        blocks, client, meta, db, user, metaToken, cards, send, at: answer.length, today, signal, drawn, pictures,
        // Картинка по номеру: из приложенных к запросу, а старая — из хранилища.
        shot: async n => { const p = pictures[n - 1]; return p ? images.get(p) || loadShot(url, headers, p) : null },
        keep: img => saveShot(url, headers, chat.id, img),
      })))
      // Картинки рисуются разное время, а стоять должны так, как задумано.
      const order = calls.map(c => c.id)
      cards.sort((a, b) => a.at - b.at || order.indexOf(a.id) - order.indexOf(b.id))
      // Все карточки показаны, добавить к ним нечего: ещё один круг был бы пустой тратой.
      if (calls.every((c, i) => CARDS.has(c.name) && !results[i].is_error)) break
      messages.push({ role: 'assistant', content: final.content }, { role: 'user', content: results })
      send({ status: 'Думаю' })
    }
  } catch (e) {
    await logUsage(db, { userId: user.id, clientId: chat.client_id, kind: 'assistant', usage, extra: drawn.cost })
    // Сбой посреди ответа: готовые карточки не пропадают.
    if (!cards.length) throw e
    console.error('assistant chat, saved partly:', e)
    cutShort = true
    return save()
  }

  await logUsage(db, { userId: user.id, clientId: chat.client_id, kind: 'assistant', usage, extra: drawn.cost })
  if (!answer.trim() && !cards.length) throw Object.assign(new Error('empty'), { say: 'Помощник не ответил. Попробуйте ещё раз.' })
  await save()
}

async function oneRound({ anthropic, system, tools, messages, send, signal, gap }) {
  // Кэшируем и сам разговор: на втором круге прочитанное не оплачивается заново.
  const last = messages[messages.length - 1]
  const marked = [...messages.slice(0, -1), {
    ...last, content: last.content.map((b, i) => (i === last.content.length - 1 && last.role === 'user' ? { ...b, cache_control: { type: 'ephemeral' } } : b)),
  }]
  const stream = anthropic.beta.messages.stream({
    model: MODEL, max_tokens: 32000, betas: BETAS, fallbacks: 'default',
    output_config: { effort: 'high' }, system: wholeDeep(system), tools, messages: wholeDeep(marked),
  }, { signal })

  let first = gap
  stream.on('text', t => { send({ t: first ? '\n\n' + t : t }); first = false })

  // Карточка растёт на глазах: недописанную отдаём несколько раз в секунду.
  let open = null
  let sentAt = 0
  stream.on('streamEvent', e => {
    if (e.type !== 'content_block_start') return
    const b = e.content_block
    open = b.type === 'tool_use' ? b : null
    if ((b.type === 'tool_use' || b.type === 'server_tool_use') && STATUS[b.name]) send({ status: STATUS[b.name] })
  })
  stream.on('inputJson', (_, data) => {
    if (!open || !CARDS.has(open.name) || Date.now() - sentAt < 250) return
    sentAt = Date.now()
    send({ card: { id: open.id, name: open.name, data, draft: true } })
  })
  return stream.finalMessage()
}

/* ───────────────────────────── Инструменты ───────────────────────────── */

async function runTool(call, ctx) {
  const reply = (content, is_error) => ({ type: 'tool_result', tool_use_id: call.id, content, ...(is_error && { is_error: true }) })
  const input = call.input && typeof call.input === 'object' ? call.input : {}
  const { client, db, user, send } = ctx
  try {
    if (CARDS.has(call.name)) {
      const data = validCard(call.name, input, ctx.blocks, ctx.today)
      if (!data) { send({ drop: call.id }); return reply('Карточка не собралась: проверь обязательные поля, названия блоков и даты и вызови ещё раз.', true) }
      if (call.name === 'image') {
        const wrong = await draw(call.id, data, ctx)
        if (wrong) { send({ drop: call.id }); return reply(wrong, true) }
      }
      const card = { id: call.id, name: call.name, data }
      // at — место карточки в тексте ответа: текст после неё останется после неё.
      ctx.cards.push({ ...card, at: ctx.at })
      send({ card })
      return reply('Карточка показана сотруднику.')
    }
    if (call.name === 'client_posts') return client ? reply(pickPosts(ctx.meta?.ig, input)) : reply('Клиент в этом разговоре не выбран.', true)

    if (call.name === 'remember') {
      const text = String(input.text || '').trim().slice(0, 1500)
      const about = input.about
      if (!text || !['client', 'team', 'find'].includes(about)) return reply('Нечего запоминать.', true)
      if (about === 'client' && !client) return reply('Клиент не выбран, запомнить о нём нельзя.', true)
      await db.write('POST', 'ai_notes', {
        kind: about === 'find' ? 'find' : 'memory', client_id: about === 'client' ? client.id : null, text, created_by: user.id,
      })
      send({ kept: about })
      return reply('Запомнил.')
    }
    if (call.name === 'competitor') {
      if (!client) return reply('Клиент не выбран.', true)
      const name = cleanUsername(input.username)
      if (!name) return reply('Имя аккаунта написано неверно.', true)
      const mine = `ai_notes?kind=eq.competitor&client_id=eq.${client.id}`
      if (input.action === 'remove') {
        await db.write('DELETE', `${mine}&text=eq.${encodeURIComponent(name)}`)
        if (ctx.meta) await saveMeta(db, client.id, { ...ctx.meta, rivals: (ctx.meta.rivals || []).filter(r => r.username !== name) })
        return reply(`Больше не слежу за @${name}.`)
      }
      const now = (await db.get(`${mine}&select=text`)) || []
      if (now.length >= 5 && !now.some(r => r.text === name)) return reply('Уже пять конкурентов, это предел. Спроси, кого убрать.', true)
      if (!client.instagram_account_id || !ctx.metaToken) return reply('У клиента не подключён Instagram, а без него чужие аккаунты не посмотреть.', true)
      const rival = await fetchRival(client.instagram_account_id, name, ctx.metaToken)
      if (rival.error) return reply(`@${name}: ${rival.error}.`, true)
      if (!now.some(r => r.text === name)) await db.write('POST', 'ai_notes', { kind: 'competitor', client_id: client.id, text: name, created_by: user.id })
      if (ctx.meta) {
        ctx.meta.rivals = [...(ctx.meta.rivals || []).filter(r => r.username !== name), rival]
        await saveMeta(db, client.id, ctx.meta)
      }
      return reply(`Слежу за @${name}. Сильные посты:\n${rival.posts.map(p => postLine(p, 300)).join('\n') || 'постов не видно'}`)
    }
    return reply('Такого инструмента нет.', true)
  } catch (e) {
    console.error('assistant tool', call.name, e)
    return reply('Не получилось. Скажи об этом сотруднику.', true)
  }
}

/** Нарисовать картинку и положить её в хранилище. Возвращает, что пошло не так. */
async function draw(id, data, { send, signal, drawn, shot, keep }) {
  if (++drawn.n > MAX_DRAWN) return 'За один ответ не больше трёх картинок. Остальные предложи следующим сообщением.'
  send({ card: { id, name: 'image', data, draft: true } })
  const sources = await Promise.all(data.sources.map(shot))
  if (sources.includes(null)) return 'Картинки с таким номером нет, или она уже удалена. Попроси прислать её ещё раз.'
  const key = process.env.AI_GATEWAY_API_KEY || drawn.key
  try {
    const { cost, ...img } = await drawImage({ key, prompt: data.prompt, shape: data.shape, sources, signal })
    drawn.cost += cost
    data.path = await keep(img)
    return null
  } catch (e) {
    console.error('assistant image:', e.message)
    return `Картинка не получилась. ${e.say || 'Можно попробовать ещё раз.'} Скажи об этом сотруднику прямо и не пиши, что картинка готова.`
  }
}

/* ───────────────────────────── Готовый КП ────────────────────────────── */

async function readPlan(content, { db, apiKey, userId, send, signal }) {
  const anthropic = new Anthropic({ apiKey })
  send({ status: 'Читаю план' })
  const stream = anthropic.beta.messages.stream({
    model: MODEL, max_tokens: 32000, betas: BETAS, fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: PLAN_READ_SCHEMA } },
    system: PLAN_READ_SYSTEM, messages: [{ role: 'user', content }],
  }, { signal })
  // Сколько постов уже переписано: ждать со счётчиком спокойнее, чем с крутилкой.
  let said = '', seen = 0
  stream.on('text', t => {
    said += t
    const n = said.split('"title"').length - 1
    if (n > seen) { seen = n; send({ found: n }) }
  })
  const final = await stream.finalMessage()
  await logUsage(db, { userId, kind: 'plan', usage: [final.usage] })
  if (final.stop_reason === 'max_tokens') throw Object.assign(new Error('plan too long'), { say: 'План слишком длинный для одного раза. Загрузите его по частям.' })
  try {
    if (final.stop_reason !== 'end_turn') throw new Error(final.stop_reason)
    return JSON.parse(final.content.filter(b => b.type === 'text').map(b => b.text).join(''))
  } catch (e) {
    throw Object.assign(new Error('plan: ' + e.message), { say: 'Прочитать план не получилось. Попробуйте ещё раз или пришлите файл Word.' })
  }
}

/* ─────────────────────────── Недельные обзоры ────────────────────────── */

async function weekly(job, { db, apiKey, metaToken, userId, send = () => {} }) {
  const anthropic = new Anthropic({ apiKey })
  const today = astanaToday()
  const made = job === 'trends' ? await makeTrends(anthropic, today, send) : await makeExperience(anthropic, db, metaToken, today, send)
  await logUsage(db, { userId, kind: job, usage: made.usage })
  if (made.error) throw Object.assign(new Error(made.error), { say: made.error })
  const kind = job === 'trends' ? 'trend' : 'experience'
  const [row] = await db.write('POST', 'ai_notes?select=id,kind,text,meta,created_at', { kind, text: made.text, meta: made.meta, created_by: userId }, 'return=representation')
  // Прежний обзор больше не нужен. Убираем только после того, как лёг новый.
  await db.write('DELETE', `ai_notes?kind=eq.${kind}&id=neq.${row.id}`).catch(() => {})
  return row
}

async function makeTrends(anthropic, today, send) {
  const messages = [{ role: 'user', content: `Сегодня ${today}. Собери обзор.` }]
  const usage = []
  const sources = new Map()
  let text = ''
  send({ status: 'Ищу, что работает сейчас' })
  for (let i = 0; i < 5; i++) {
    const final = await anthropic.beta.messages.stream({
      model: MODEL, max_tokens: 20000, betas: BETAS, fallbacks: 'default', output_config: { effort: 'medium' },
      system: TRENDS_SYSTEM, messages: wholeDeep(messages),
      tools: webTools(8, 4),
    }).finalMessage()
    usage.push(final.usage)
    // Обзор — то, что написано после последнего поиска; раньше бывают ремарки.
    const from = final.content.findLastIndex(b => !['text', 'thinking', 'redacted_thinking'].includes(b.type))
    const said = final.content.slice(from + 1).filter(b => b.type === 'text')
    text = final.stop_reason === 'pause_turn' ? '' : said.map(b => b.text).join('').trim()
    for (const b of final.content) for (const c of b.citations || []) if (c.url) sources.set(c.url, { url: c.url, title: clip(c.title, 120) })
    if (final.stop_reason !== 'pause_turn') break
    messages.push({ role: 'assistant', content: final.content })
  }
  if (text.length < 400) return { usage, error: 'Обзор получился пустым. Попробуйте ещё раз.' }
  return { usage, text, meta: { sources: [...sources.values()].slice(0, 20) } }
}

async function makeExperience(anthropic, db, metaToken, today, send) {
  const clients = (await db.get(`clients?select=${CLIENT_COLUMNS}&is_active=eq.true&order=number`)) || []
  const names = (await db.get('clients?select=name')) || []
  send({ status: `Собираю посты и объявления, клиентов: ${clients.length}` })
  const seen = []
  const queue = clients.filter(c => c.instagram_account_id || c.meta_account_id)
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const c = queue.shift()
      try { seen.push({ c, ...(await clientMeta(db, c, metaToken, today, false)) }) } catch (e) { console.error('assistant experience:', e.message) }
    }
  }))
  const parts = seen.map(({ c, meta }, i) => {
    const rated = (meta.ig?.posts || []).filter(p => p.x !== null).sort((a, b) => b.x - a.x)
    const ads = (meta.ads?.items || []).filter(a => a.mark === 'сильнее' || a.mark === 'слабее').slice(0, 6)
    if (rated.length < 5 && !ads.length) return ''
    // Вместо названия порядковый номер: чего модель не видела, того и не напишет.
    return [`Проект ${i + 1}. ${String(c.brief_data?.product || c.brief || 'ниша не описана, определи по постам').replace(/\s+/g, ' ').slice(0, 250)}`,
      ...rated.slice(0, 4).map(p => 'сильный пост: ' + postLine(p, 260)), ...rated.slice(-2).map(p => 'слабый пост: ' + postLine(p, 140)),
      ...ads.map(a => `объявление (${a.goal.toLowerCase()}), ${a.mark} других: ${a.text.slice(0, 260)}`)].join('\n')
  }).filter(Boolean)
  if (parts.length < 2) return { usage: [], error: 'Пока мало данных: нужны посты хотя бы двух клиентов.' }

  send({ status: 'Ищу общее' })
  const final = await anthropic.beta.messages.stream({
    model: MODEL, max_tokens: 20000, betas: BETAS, fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: EXPERIENCE_SCHEMA } },
    system: EXPERIENCE_SYSTEM, messages: [{ role: 'user', content: whole(parts.join('\n\n')) }],
  }).finalMessage()
  const usage = [final.usage]
  let items = []
  try { items = JSON.parse(final.content.filter(b => b.type === 'text').map(b => b.text).join('')).items } catch { /* ниже скажем, что не вышло */ }
  const good = (Array.isArray(items) ? items : []).filter(i => i?.pattern)
  const known = [...names.map(n => ({ name: n.name })), ...seen.map(({ meta }) => ({ username: meta.ig?.username }))]
  const clean = withoutClients(good, known)
  if (!clean.length) return { usage, error: 'Опыт собрать не получилось. Попробуйте ещё раз.' }
  return {
    usage, meta: { projects: parts.length, dropped: good.length - clean.length },
    text: clean.map((i, k) => `${k + 1}. ${i.niche}: ${i.pattern}${i.example ? ` Например: ${i.example}` : ''}`).join('\n'),
  }
}
