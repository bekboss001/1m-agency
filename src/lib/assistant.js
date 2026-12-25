// Помощник: переписка, память и поток ответа от /api/assistant.
//
// Сообщения записывает сервер. Отсюда в базу уходит только то, что сотрудник
// сделал руками: подставил уточнения, забыл заметку, отправил карточку в работу.

import { supabase } from './supabase'

const CHAT = 'id, title, client_id, created_by, updated_at'
const MESSAGE = 'id, role, content, meta, author_id, created_at, seq'

/* ──────────────────────────────── Чтение ─────────────────────────────── */

export async function fetchChats(limit = 100) {
  const { data, error } = await supabase.from('ai_chats').select(CHAT).order('updated_at', { ascending: false }).limit(limit)
  return { data: data || [], error }
}
/** Сценарии, написанные до помощника: их видно в истории, править можно в новом чате. */
export async function fetchOldScripts() {
  const { data } = await supabase.from('ai_scripts').select('id, title, client_id, format, created_by, updated_at').order('updated_at', { ascending: false }).limit(100)
  return data || []
}
const OLD_ROLE = { hook: 'Хук', core: 'Суть', argument: 'Аргумент', cta: 'Призыв' }
export async function openOldScript(row) {
  const { data } = await supabase.from('ai_script_versions').select('title, lines, version').eq('script_id', row.id).order('version', { ascending: false }).limit(1)
  const v = data?.[0]
  return v ? { title: v.title || row.title || 'Сценарий', format: row.format || 'reels', lines: v.lines.map(l => ({ ...l, role: OLD_ROLE[l.role] || l.role })), note: '' } : null
}
export async function fetchChat(id) {
  const [chat, rows] = await Promise.all([
    supabase.from('ai_chats').select(CHAT).eq('id', id).maybeSingle(),
    supabase.from('ai_messages').select(MESSAGE).eq('chat_id', id).order('seq'),
  ])
  return { chat: chat.data, messages: rows.data || [], error: chat.error || rows.error }
}
/** Заметки: о клиенте, общие, находки, тренды и опыт. */
export async function fetchNotes() {
  const { data, error } = await supabase.from('ai_notes').select('id, kind, client_id, text, meta, created_by, created_at').order('created_at', { ascending: false }).limit(300)
  return { data: data || [], error }
}
export async function fetchShots(paths) {
  if (!paths.length) return {}
  const { data } = await supabase.storage.from('assistant').createSignedUrls(paths, 3600)
  return Object.fromEntries((data || []).filter(x => x.signedUrl).map(x => [x.path, x.signedUrl]))
}

/* ──────────────────────────────── Запись ─────────────────────────────── */

// При запрете база отвечает успехом и нулём строк, поэтому смотрим, что удалилось.
const removed = async q => {
  const { data, error } = await q.select('id')
  return !error && data?.length > 0
}
export const deleteChat = id => removed(supabase.from('ai_chats').delete().eq('id', id))
export const deleteNote = id => removed(supabase.from('ai_notes').delete().eq('id', id))

export async function saveEdited(chatId, name, data) {
  const card = { id: 'card_' + crypto.randomUUID().replace(/-/g, ''), name, data }
  const { data: row, error } = await supabase.from('ai_messages')
    .insert({ chat_id: chatId, role: 'assistant', content: '', meta: { edited: true, cards: [card] } }).select(MESSAGE).single()
  return error ? null : row
}

/* ───────────────────────────────── Поток ─────────────────────────────── */

async function ask(body) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { error: 'Сессия истекла, войдите заново' }
  try {
    const res = await fetch('/api/assistant', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(body),
    })
    if (res.headers.get('content-type')?.includes('text/event-stream')) return { res }
    const json = await res.json().catch(() => ({}))
    return res.ok ? { json } : { error: json.error || 'Ошибка сервера' }
  } catch {
    return { error: 'Нет связи', lost: true }
  }
}

/** Обновить данные Instagram клиента. Без force сервер отдаёт сегодняшние. */
export async function refreshClient(clientId, force = false) {
  const { json, error } = await ask({ action: 'context', clientId, force })
  return json || { error }
}

/**
 * Поток ответа. on получает кадры сервера по одному.
 * @returns { error, lost } lost — связь оборвалась: сервер, возможно, ещё
 *   отвечает, и ответ появится в базе.
 */
export async function stream(body, on) {
  const { res, error, lost } = await ask(body)
  if (!res) return { error: error || 'Сервер не вернул ответ', lost }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let done = false
  let failed = null
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      buffer += decoder.decode(part.value, { stream: true })
      const frames = buffer.split('\n\n')
      buffer = frames.pop() || ''
      for (const f of frames) {
        if (!f.startsWith('data:')) continue
        let e
        try { e = JSON.parse(f.slice(5)) } catch { continue }
        if (e.done) done = true
        if (e.error) failed = e.error
        else on(e)
      }
    }
  } catch { /* связь оборвалась посреди ответа */ }
  if (failed) return { error: failed }
  return done ? {} : { error: 'Связь оборвалась', lost: true }
}

/* ──────────────────────────────── Снимок ─────────────────────────────── */

// Снимок экрана телефона весит мегабайты, а прочитать его можно и в 1400 точек.
export async function shrink(file) {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth * k))
    c.height = Math.max(1, Math.round(img.naturalHeight * k))
    const g = c.getContext('2d')
    g.fillStyle = '#fff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.8)
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

/* ──────────────────────────── Карточка текстом ───────────────────────── */

export const mmss = s => `${Math.floor((s || 0) / 60)}:${String(Math.round((s || 0) % 60)).padStart(2, '0')}`
/** Метка в копии остаётся видимой, но в одинарных скобках. */
export const plain = t => String(t ?? '').replace(/\[\[(.+?)\]\]/g, '[$1]')

export function splitGaps(text) {
  return String(text ?? '').split(/(\[\[.+?\]\])/).filter(Boolean)
    .map(t => (/^\[\[.+\]\]$/.test(t) ? { gap: true, text: t.slice(2, -2) } : { gap: false, text: t }))
}
const texts = (name, d) => (name === 'script' ? d.lines.map(l => l.text) : name === 'text' ? d.variants.map(v => v.text) : [])
/** Чего не хватает в карточке: без повторов, в порядке появления. */
export const gapsOf = (name, d) => [...new Set(texts(name, d).flatMap(t => splitGaps(t).filter(p => p.gap).map(p => p.text)))]

export function fillGaps(name, d, answers) {
  const put = t => String(t).replace(/\[\[(.+?)\]\]/g, (all, k) => answers[k]?.trim() || all)
  if (name === 'text') return { ...d, variants: d.variants.map(v => ({ ...v, text: put(v.text) })) }
  return { ...d, lines: d.lines.map(l => { const text = put(l.text); return { ...l, text, gaps: splitGaps(text).filter(p => p.gap).map(p => p.text) } }) }
}

export const scriptText = d => [d.title, ...d.lines.map(l => `${l.role}, ${mmss(l.from)}–${mmss(l.to)}\n${plain(l.text)}`)].join('\n\n')
export const ideaText = i => [i.title, i.hook && `Хук: ${i.hook}`, i.why].filter(Boolean).join('\n')

/* ───────────────────────────── Ответ по частям ───────────────────────── */

/** Разметку модель иногда ставит, а показывать её негде. */
export const clean = t => String(t ?? '').replace(/\*\*/g, '').replace(/^#{1,4}(\s+|$)/gm, '')

/** Ответ по порядку: текст и карточки так, как их писали (at — место карточки в тексте). */
export function partsOf(m) {
  const text = m.content || '', out = []
  let from = 0
  const say = to => { const t = clean(text.slice(from, to)).trim(); if (t) out.push({ id: 't' + from, text: t }); from = to }
  for (const c of m.meta?.cards || []) {
    say(Math.max(from, Math.min(c.at ?? text.length, text.length)))
    out.push({ id: c.id, card: c })
  }
  say(text.length)
  return out
}
/** Кадр потока добавляется к тому, что уже пришло. */
export function addFrame(parts, e) {
  const last = parts[parts.length - 1]
  if (e.t) {
    if (last && !last.card) return [...parts.slice(0, -1), { ...last, raw: last.raw + e.t, text: clean(last.raw + e.t).trimStart() }]
    const text = clean(e.t).trimStart()
    return [...parts, { id: 'l' + parts.length, raw: e.t, text }]
  }
  if (e.drop) return parts.filter(p => p.id !== e.drop)
  if (e.card) return parts.some(p => p.id === e.card.id) ? parts.map(p => (p.id === e.card.id ? { ...p, card: e.card } : p)) : [...parts, { id: e.card.id, card: e.card }]
  return parts
}

const some = x => (Array.isArray(x) ? x.filter(Boolean) : [])
// Проходит карточку в том порядке, в каком её читают. cut получает каждый
// текст и возвращает его видимую часть. У вариантов считаем только первый:
// остальные человек откроет сам.
function walk({ name, data }, cut) {
  const d = data || {}
  if (name === 'script') return { ...d, title: cut(d.title), lines: some(d.lines).map(l => ({ ...l, text: cut(l.text) })).filter(l => l.text) }
  if (name === 'text') return { ...d, title: cut(d.title), variants: some(d.variants).map((v, i) => (i ? v : { ...v, text: cut(v.text) })).filter(v => v.text) }
  if (name === 'ideas') return { ...d, title: cut(d.title), items: some(d.items).map(x => ({ ...x, title: cut(x.title), hook: cut(x.hook), why: cut(x.why) })).filter(x => x.title) }
  return d
}
export function sizeOf(parts) {
  let n = 0
  const cut = t => { n += (t || '').length; return t }
  for (const p of parts) p.card ? walk(p.card, cut) : cut(p.text)
  return n
}
/** Начало текста не длиннее n: по целым словам и без половины метки. */
export function begin(text, n) {
  let s = text
  if (n < text.length) { s = text.slice(0, n); if (!/\s/.test(text[n])) s = s.slice(0, Math.max(0, s.search(/\S*$/))) }
  const open = s.lastIndexOf('[[')
  if (open >= 0 && s.indexOf(']]', open) < 0) s = s.slice(0, open)
  return s.replace(/\[$/, '')
}
/** Первые n знаков ответа. whole — часть показана до конца. */
export function reveal(parts, n) {
  const out = []
  let left = n
  const cut = t => { const s = t || '', now = left > 0 ? begin(s, left) : ''; left -= s.length; return now }
  for (const p of parts) {
    if (left <= 0) break
    if (p.card) { const data = walk(p.card, cut); out.push({ ...p, card: { ...p.card, data }, whole: left >= 0 }) }
    else { const text = cut(p.text); if (text) out.push({ ...p, text, whole: left >= 0 }) }
  }
  // Дописанную карточку показываем целиком: с заметкой и кнопками.
  return out.map(p => (p.card && p.whole && !p.card.draft ? { ...p, card: parts.find(x => x.id === p.id).card } : p))
}

/* ───────────────────────────── В работу ──────────────────────────────── */

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// Ближайший день, где у клиента ещё нет ни поста, ни съёмки. С завтрашнего:
// ставить на сегодня значило бы назначать задним числом.
async function freeDay(clientId) {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  const from = iso(d)
  const end = new Date(d)
  end.setDate(end.getDate() + 60)
  const [posts, shoots] = await Promise.all([
    supabase.from('posts').select('publish_date').eq('client_id', clientId).gte('publish_date', from).lte('publish_date', iso(end)),
    supabase.from('shoots').select('shoot_date').eq('client_id', clientId).gte('shoot_date', from).lte('shoot_date', iso(end)).neq('status', 'cancelled'),
  ])
  const taken = new Set([...(posts.data || []).map(p => p.publish_date), ...(shoots.data || []).map(s => s.shoot_date)])
  for (let i = 0; i < 60; i++) {
    if (!taken.has(iso(d))) return iso(d)
    d.setDate(d.getDate() + 1)
  }
  return from
}

const put = async (table, row) => {
  const { data, error } = await supabase.from(table).insert(row).select('id')
  return !error && data?.length > 0
}
/** @returns день, на который встало, или null, если база не приняла */
export async function toPlan(clientId, { title, type, notes }) {
  const day = await freeDay(clientId)
  return (await put('posts', { client_id: clientId, title: title.slice(0, 200), post_type: type, publish_date: day, status: 'idea', notes })) ? day : null
}
export async function toShoot(clientId, notes) {
  const day = await freeDay(clientId)
  return (await put('shoots', { client_id: clientId, shoot_date: day, status: 'planned', notes })) ? day : null
}
