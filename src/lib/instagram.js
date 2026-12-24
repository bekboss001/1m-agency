// Instagram: вызовы серверной функции и хранение замеров.
//
// Лежит в lib, а не в desktop/data.js, потому что этими же данными пользуется
// мобильная карточка клиента. Токен Meta сюда не попадает — он остаётся на
// сервере, в api/instagram.js.

import { supabase } from './supabase'
import { today } from './tz'
import { periodOf, anchorDay } from '../../server/contractPeriod.js'

async function callInstagram(body) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { data: null, error: { message: 'Сессия истекла — войдите заново' } }

  const res = await fetch('/api/instagram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) return { data: null, error: { message: data.error || 'Ошибка Instagram API' } }
  return { data, error: null }
}

export async function fetchInstagramAccounts() {
  const { data, error } = await supabase
    .from('instagram_accounts')
    .select('id, username, page_name, business_name, updated_at')
    .order('username')
  return { data: data || [], error }
}

// Обход 97 портфолио занимает около двух минут, поэтому список складывается
// в таблицу и потом читается оттуда мгновенно.
export async function refreshInstagramAccounts() {
  const { data, error } = await callInstagram({ action: 'accounts' })
  if (error) return { data: null, error }

  const rows = (data.accounts || []).map(a => ({ ...a, updated_at: new Date().toISOString() }))
  if (rows.length) {
    const { error: upErr } = await supabase.from('instagram_accounts').upsert(rows, { onConflict: 'id' })
    if (upErr) return { data: null, error: upErr }
  }
  return { data: rows, error: null }
}

export async function fetchInstagramStats(accountId, since, until) {
  return callInstagram({ action: 'stats', accountId, since, until })
}

// Сегодняшние сторис и посты с картинками, для главной. Главную открывают много
// раз в день, поэтому ответ живёт две минуты; на другой день он не годится.
const DAY_FRESH_MS = 2 * 60 * 1000
let dayCache = null

// Логотипы клиентов, какие уже приходили: одни и те же нужны на разных экранах.
const avatars = new Map()
function keepAvatars(clients) {
  for (const [id, day] of Object.entries(clients || {})) if (day?.avatar) avatars.set(id, day.avatar)
}
export const knownAvatars = () => Object.fromEntries(avatars)

/** Догружает логотипы, которых ещё нет. Кэш главной не трогает. */
const asked = new Set()
export async function fetchAvatars(clientIds) {
  const need = clientIds.filter(id => !avatars.has(id) && !asked.has(id))
  if (!need.length) return knownAvatars()
  // Второй раз за открытие приложения не спрашиваем: у кого логотипа нет, того
  // опрашивали бы при каждом переходе.
  need.forEach(id => asked.add(id))
  const { data } = await callInstagram({ action: 'day', clientIds: need }).catch(() => ({ data: null }))
  if (!data?.clients) need.forEach(id => asked.delete(id))
  keepAvatars(data?.clients)
  return knownAvatars()
}

/** Последний сохранённый ответ за сегодня, пусть и несвежий, или null. */
export const cachedInstagramDay = key =>
  (dayCache && dayCache.key === key && dayCache.data.date === today() ? dayCache.data : null)

export async function fetchInstagramDay(clientIds, { force = false } = {}) {
  const key = clientIds.join()
  const have = cachedInstagramDay(key)
  if (!force && have && Date.now() - dayCache.at < DAY_FRESH_MS) return { data: have, error: null }
  const res = await callInstagram({ action: 'day', clientIds }).catch(() => ({ data: null, error: { message: 'Нет связи' } }))
  if (res.data?.clients) { dayCache = { key, at: Date.now(), data: res.data }; keepAvatars(res.data.clients) }
  return res.data && !res.data.clients ? { data: null, error: { message: 'Пустой ответ' } } : res
}

// Период плана привязан ко дню окончания договора: договор до 9 числа означает
// месяц с 9-го по 9-е, а не календарный.
// Само определение общее с сервером, см. server/contractPeriod.js.
export function planPeriod(endIso, todayIso) {
  const { startsOn, endsOn } = periodOf(anchorDay(endIso), todayIso)
  return { since: startsOn, until: todayIso, endsOn }
}

// Сверка с записью: пересчитывает клиентов по Instagram и пишет в таблицу.
// Без clientId пересчитывает всех. Экраны со счётчиками слушают SYNC_EVENT и
// перечитывают данные, когда сверка что-то поменяла.
export const SYNC_EVENT = 'clients:synced'

export async function runSync(clientId) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { data: null, error: { message: 'Сессия истекла — войдите заново' } }

  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(clientId ? { clientId } : {}),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) return { data: null, error: { message: data.error || 'Сверка не выполнена' } }

  if ((data.results || []).some(r => r.changed?.length)) {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: data }))
  }
  return { data, error: null }
}

// Сверка при открытии приложения, не чаще раза в 15 минут с одного устройства.
// Отметка времени в localStorage: это удобство устройства, а не данные,
// и если хранилище недоступно, сверка просто запустится ещё раз.
const AUTO_KEY = 'sync:last-run'
const AUTO_EVERY_MS = 15 * 60 * 1000

export async function autoSync() {
  try {
    const last = Number(localStorage.getItem(AUTO_KEY) || 0)
    if (Date.now() - last < AUTO_EVERY_MS) return null
    localStorage.setItem(AUTO_KEY, String(Date.now()))
  } catch {
    // хранилище недоступно: запускаем без отметки
  }
  return runSync()
}

// Проверка сверки с контент-планом: что с чем связалось бы. В базу не пишет.
export async function fetchSyncPreview(clientId) {
  return callInstagram({ action: 'preview', clientId })
}

export async function fetchInstagramAnalytics(accountId, since, until) {
  return callInstagram({ action: 'analytics', accountId, since, until })
}

// Замер профиля на сегодня. Meta истории не хранит, поэтому рост подписчиков
// можно получить только собственными ежедневными замерами.
export async function saveInstagramSnapshot(accountId, followers, mediaCount) {
  // День берём по Астане, как везде в приложении: иначе вечерние замеры
  // ложились бы в UTC-дату и путали график.
  const takenOn = today()
  const { error } = await supabase
    .from('instagram_snapshots')
    .upsert(
      { account_id: accountId, taken_on: takenOn, followers, media_count: mediaCount },
      { onConflict: 'account_id,taken_on' },
    )
  return { error }
}

export async function fetchInstagramSnapshots(accountId, limit = 60) {
  const { data, error } = await supabase
    .from('instagram_snapshots')
    .select('taken_on, followers')
    .eq('account_id', accountId)
    .order('taken_on', { ascending: false })
    .limit(limit)
  return { data: (data || []).reverse(), error }
}
