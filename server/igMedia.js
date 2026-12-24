// Лента Instagram: постраничный обход и приведение публикаций к виду для сверки.
//
// Общая для отчёта и для записи: если бы каждая выбирала публикации по-своему,
// отчёт показывал бы одно, а в базу записывалось другое.
//
// Сторис живут отдельным краем Graph API (fetchStories) и в /media не приходят.

import { astanaDate, parseIgTime } from './contractPeriod.js'
import { mediaKind } from './matchPosts.js'

export const GRAPH = 'https://graph.facebook.com/v19.0'

async function getJson(url) {
  const res = await fetch(url)
  return res.json()
}

// Постраничный обход с ограничением: у некоторых клиентов лента на тысячи
// записей, и выкачивать её целиком незачем.
export async function collect(url, stopAt) {
  const out = []
  let next = url
  while (next) {
    const page = await getJson(next)
    if (page.error) return { out, error: page.error }
    out.push(...(page.data || []))
    if (stopAt && stopAt(out)) break
    next = page.paging?.next
    if (out.length > 2000) break
  }
  return { out }
}

export function graphError(error) {
  return error.code === 190
    ? 'Токен Meta не принят. Проверьте META_ACCESS_TOKEN в настройках Vercel.'
    : error.message
}

/**
 * Сторис, активные прямо сейчас: { id, ms, date, permalink }.
 *
 * Край /stories отдаёт только живые сторис, то есть выложенные за последние
 * сутки, — истории задним числом Graph API не помнит. Зато у каждой есть точное
 * время публикации, и по нему вызывающая сторона отрезает нужное окно. Без
 * такого отреза утром в ленте лежал бы двойной объём: вчерашние сторис ещё не
 * истекли, а сегодняшние уже вышли.
 *
 * Обход без stopAt: живых сторис у аккаунта единицы, это одна страница.
 */
export async function fetchStories(accountId, token) {
  const { out, error } = await collect(
    `${GRAPH}/${accountId}/stories?fields=id,timestamp,permalink&limit=100&access_token=${token}`,
  )
  if (error) return { stories: null, error: graphError(error) }

  const stories = out
    .filter(m => m.timestamp)
    .map(m => ({
      id: m.id,
      ms: parseIgTime(m.timestamp),
      date: astanaDate(m.timestamp),
      permalink: m.permalink || null,
    }))
    .sort((a, b) => a.ms - b.ms)

  return { stories, error: null }
}

/**
 * Публикации аккаунта с дня `since` (по Астане), без сторис, по возрастанию
 * времени: { id, ms, date, kind, permalink, caption }.
 */
export async function fetchFeed(accountId, since, token) {
  // Лента идёт от свежих к старым: обход прерывается, как только записи ушли
  // раньше нужного начала.
  const { out, error } = await collect(
    `${GRAPH}/${accountId}/media?fields=id,timestamp,media_type,media_product_type,permalink,caption&limit=100&access_token=${token}`,
    items => {
      const last = items[items.length - 1]
      return last && astanaDate(last.timestamp) < since
    },
  )
  if (error) return { media: null, error: graphError(error) }

  const media = out
    .map(m => ({
      id: m.id,
      ms: parseIgTime(m.timestamp),
      date: astanaDate(m.timestamp),
      kind: mediaKind(m),
      permalink: m.permalink || null,
      caption: String(m.caption || '').split('\n')[0].trim().slice(0, 90),
    }))
    .filter(m => m.kind)
    // Порядок считаем сами: закреплённые посты лента отдаёт вне хронологии.
    .sort((a, b) => a.ms - b.ms)

  return { media, error: null }
}

// Картинка публикации. У видео это обложка: сам файл Meta не отдаёт, если в
// ролике музыка из библиотеки Instagram, а обложка есть почти всегда.
const imageOf = m => m.thumbnail_url || (m.media_type === 'VIDEO' ? null : m.media_url) || null

// Экран ждёт ответа, поэтому один зависший аккаунт не должен держать остальных.
async function quick(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
    return await res.json()
  } catch {
    return { error: { message: 'Instagram не ответил вовремя' } }
  }
}

/**
 * Сегодняшний день аккаунта для главной: аватарка, сторис с начала выкладки и
 * вышедшие сегодня посты, с картинками.
 *
 * Ссылки на картинки временные, хранить их нельзя: каждый раз берём свежие.
 *
 * @param from   момент UTC, с которого считаются сторис (09:00 по Астане)
 * @param today  день по Астане
 * @returns { avatar, last, stories, posts, error } — stories или posts равны null,
 *   если именно их Meta не отдала
 */
export async function fetchDay(accountId, { from, today }, token) {
  const [st, acc] = await Promise.all([
    quick(`${GRAPH}/${accountId}/stories?fields=id,timestamp,media_type,media_url,thumbnail_url,permalink&limit=100&access_token=${token}`),
    quick(`${GRAPH}/${accountId}?fields=profile_picture_url,media.limit(15)%7Bid,timestamp,media_type,media_product_type,media_url,thumbnail_url,permalink%7D&access_token=${token}`),
  ])
  const error = st.error || acc.error
  // Самая свежая публикация с картинкой, пусть и не сегодняшняя: ею подписана
  // плитка клиента. Закреплённые посты лента отдаёт первыми, поэтому по времени.
  const last = (acc.media?.data || [])
    .filter(m => m.timestamp && mediaKind(m) && imageOf(m))
    .sort((a, b) => parseIgTime(b.timestamp) - parseIgTime(a.timestamp))[0]
  return {
    avatar: acc.profile_picture_url || null,
    last: last ? { ms: parseIgTime(last.timestamp), date: astanaDate(last.timestamp), image: imageOf(last) } : null,
    stories: st.error ? null : (st.data || [])
      .filter(m => m.timestamp && parseIgTime(m.timestamp) >= from)
      .map(m => ({ id: m.id, ms: parseIgTime(m.timestamp), video: m.media_type === 'VIDEO', image: imageOf(m), permalink: m.permalink || null }))
      .sort((a, b) => a.ms - b.ms),
    posts: acc.error ? null : (acc.media?.data || [])
      .filter(m => m.timestamp && mediaKind(m) && astanaDate(m.timestamp) === today)
      .map(m => ({ id: m.id, ms: parseIgTime(m.timestamp), kind: mediaKind(m), image: imageOf(m), permalink: m.permalink || null }))
      .sort((a, b) => a.ms - b.ms),
    error: error ? graphError(error) : null,
  }
}
