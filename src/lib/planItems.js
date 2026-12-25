// Готовый КП → посты по дням. И обратный вопрос: на какие дни тем ещё нет.
//
// Только счёт, без запросов и без браузера: проверяется отдельно от экрана.
//
// Правила раскладки (решения владельца, 25.12.2026):
//   • дата из файла остаётся как есть;
//   • среда — выходной, занятый день — занят: пост уходит на ближайший
//     свободный обязательный день, и это видно до добавления;
//   • без даты — по порядку на пустые дни периода; лишние ждут дня руками;
//   • такая тема уже есть в плане — второй раз не добавляем;
//   • дата прошла — не добавляем, пока человек сам не попросит.

import { spreadPosts, requiredDays, DAY_OFF } from './postDays.js'
import { addDaysIso, dowOf } from './staffKpi.js'
import { clip } from '../../server/text.js'

/* ───────────────────────────── Слова из файла ────────────────────────── */

const low = s => String(s ?? '').toLowerCase().replace(/ё/g, 'е')
const tidy = s => String(s ?? '').replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
/** Для сравнения тем: без регистра, кавычек и знаков. */
export const sameKey = s => low(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const COLUMN = [
  ['date', /^(дата|день|число|когда|date)/], ['title', /^(тема|назван|заголов|идея|о чем|title|topic)/], ['format', /^(формат|тип|вид( |$)|format)/],
  ['text', /^(как снимать|хук|сценар|описан|содержан|текст|контент|что в кадре|задач|комментар)/],
]
const NUMBER = /^(№|#|n|no|п\/п|№ ?п\/п|номер)?\.?$/

/** Строка заголовков таблицы: какой столбец что значит. null, если это не она. */
function headOf(row) {
  const used = new Set()
  const cols = row.map(cell => {
    const t = low(cell).trim()
    if (NUMBER.test(t)) return { is: 'no' }
    // Длинная ячейка — уже содержимое, а не название столбца.
    const hit = t.length < 30 && COLUMN.find(([is, re]) => re.test(t) && !used.has(is))
    if (!hit) return { is: 'more', name: tidy(cell) }
    used.add(hit[0])
    return { is: hit[0] }
  })
  return used.has('title') && used.size > 1 ? cols : null
}

const MON = ['янв(ар[ьяе])?', 'фев(рал[ьяе])?', 'март?[ае]?', 'апр(ел[ьяе])?', 'ма[йяе]', 'июн[ьяе]?', 'июл[ьяе]?', 'авг(уст[ае]?)?', 'сент?(ябр[ьяе])?', 'окт(ябр[ьяе])?', 'ноя(бр[ьяе])?', 'дек(абр[ьяе])?']
const monthIn = s => MON.findIndex(m => new RegExp(`(^|[^а-я])${m}([^а-я]|$)`).test(low(s)))
const WEEK = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const pad = n => String(n).padStart(2, '0')
const make = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null
}

/**
 * Дата из ячейки: «01.12, Вт», «1 декабря», «2026-12-01», число дней из Excel.
 * Года обычно нет: берём тот, где сходится день недели, а из них ближайший.
 * @param heading  заголовок документа: из него месяц и год для одиночного «5»
 */
export function dateOf(cell, { today, heading = '' }) {
  const s = low(cell).trim()
  if (!s) return null
  const iso = /(20\d\d)-(\d{1,2})-(\d{1,2})/.exec(s)
  if (iso) return make(+iso[1], +iso[2], +iso[3])
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000).toISOString().slice(0, 10)

  const said = /20\d\d/.exec(heading)?.[0]
  const dots = /(\d{1,2})\s*[./]\s*(\d{1,2})(?:\s*[./]\s*(\d{4}|\d{2}))?/.exec(s)
  const words = /(\d{1,2})\s*(?:-?го\s+)?([а-я]{3,})(?:\s+(20\d\d))?/.exec(s)
  let d, m, y
  if (dots) { d = +dots[1]; m = +dots[2]; y = dots[3] && (dots[3].length === 2 ? 2000 + +dots[3] : +dots[3]) }
  else if (words && monthIn(words[2]) >= 0) { d = +words[1]; m = monthIn(words[2]) + 1; y = words[3] && +words[3] }
  else if (/^\d{1,2}([^\d]|$)/.test(s) && monthIn(heading) >= 0) { d = parseInt(s, 10); m = monthIn(heading) + 1 }
  else return null
  if (y) return make(y, m, d)

  const now = +today.slice(0, 4)
  const far = x => Math.abs(Date.parse(x) - Date.parse(today))
  const options = [now - 1, now, now + 1].map(n => make(n, m, d)).filter(Boolean).sort((a, b) => far(a) - far(b))
  const dow = WEEK.findIndex(w => new RegExp(`(^|[^а-я])${w}([^а-я]|$)`).test(s))
  const right = dow < 0 ? [] : options.filter(x => dowOf(x) === dow)
  return (right.length ? right : options).find(x => said && x.startsWith(said)) || right[0] || options[0] || null
}

const FORMAT = [['stories', /стори|stor(y|ies)/], ['carousel', /карус|carousel|слайд/], ['reels', /ри[лд]|reel|видео|ролик|тик ?ток|tik ?tok/], ['post', /афиш|пост|фото|картин|баннер|статик|макет/]]
/** «Reels, эксперт» → reels. Афиша из нескольких слайдов — карусель. */
export function typeOf(format, text = '') {
  const is = FORMAT.find(([, re]) => re.test(low(format)))?.[0] || 'reels'
  return is === 'post' && /карусел|слайд/.test(low(text)) ? 'carousel' : is
}
// «Reels, эксперт»: слово сверх самого формата терять нельзя, это рубрика.
const plainFormat = f => !low(f).split(/[,;/+]| и /).some(p => p.trim() && !FORMAT.some(([, re]) => re.test(p)))

/**
 * Таблицы документа → посты в порядке файла.
 * @returns [{ title, type, notes, date }] — date может быть null
 */
export function itemsOfTables(tables, { heading = '', today }) {
  const out = []
  let cols = null, name = ''
  const nameOf = row => sameKey(row.join(' '))
  for (const rows of tables) {
    const top = rows.slice(0, 6).findIndex(headOf)
    // Таблица могла порваться на странице: продолжение идёт без заголовка.
    if (top >= 0) { cols = headOf(rows[top]); name = nameOf(rows[top]) }
    else if (!cols || rows[0]?.length !== cols.length) continue
    for (const row of rows.slice(top + 1)) {
      if (nameOf(row) === name) continue // заголовок, повторённый на новой странице
      const get = is => tidy(row.filter((_, i) => cols[i]?.is === is).join('\n'))
      const more = row.map((v, i) => (cols[i]?.is === 'more' && tidy(v) ? `${cols[i].name ? cols[i].name + ': ' : ''}${tidy(v)}` : '')).filter(Boolean)
      const [date, format, text] = ['date', 'format', 'text'].map(get)
      let title = get('title').replace(/\s+/g, ' ')
      const last = out[out.length - 1]
      // Строка без даты, темы и формата — хвост предыдущей ячейки.
      if (!title && !date && !format) { if (text && last) last.notes = tidy(`${last.notes}\n${text}`); continue }
      if (!title && !text) continue
      title = title || text.split('\n')[0]
      out.push({
        title: clip(title, 200), type: typeOf(format, text), date: dateOf(date, { today, heading }),
        notes: tidy([text, ...more, format && !plainFormat(format) && `Формат: ${format.replace(/\s+/g, ' ')}`].filter(Boolean).join('\n')),
      })
    }
  }
  return out
}

/* ─────────────────────────── Вопросы к клиенту ───────────────────────── */

// В шаблоне [в скобках] стоит то, что нужно уточнить у клиента. [N] — место
// для числа внутри фразы, сам по себе это не вопрос. Помощник ставит [[двойные]].
const ASK = /\[\[?([^[\]]{3,})\]\]?/g
export const asksOf = notes => [...new Set([...String(notes || '').matchAll(ASK)].map(m => m[1].replace(/\s+/g, ' ').trim()).filter(Boolean))]
/** Ответы встают на место вопросов. */
export const answerAsks = (notes, answers) => String(notes || '').replace(ASK, (all, q) => {
  const key = q.replace(/\s+/g, ' ').trim(), a = answers[key]?.trim()
  return a ? `${key[0].toUpperCase()}${key.slice(1).replace(/[?:]+$/, '')}: ${a}` : all
})
/** Куски текста: обычные и вопросы. */
export const splitAsks = notes => {
  const out = []
  let from = 0
  for (const m of String(notes || '').matchAll(ASK)) { out.push({ text: notes.slice(from, m.index) }, { text: m[1], ask: true }); from = m.index + m[0].length }
  return [...out, { text: String(notes || '').slice(from) }].filter(p => p.text)
}

/* ──────────────────────────────── Пустые дни ─────────────────────────── */

const count = posts => posts.reduce((m, p) => (p.post_type === 'stories' ? m : m.set(p.publish_date, (m.get(p.publish_date) || 0) + 1)), new Map())

/**
 * Дни периода, на которые нужны темы, с учётом долга.
 * @param posts  посты клиента за период (лишние не мешают)
 * @param next   период ещё не начался: план полный, долга нет
 * @returns { empty: [дата, …] (день повторяется, если нужно два поста), need, ready }
 */
export function emptyDays({ client, posts, today, period, next = false }) {
  const from = next ? period.startsOn : today
  const inside = posts.filter(p => p.publish_date >= from && p.publish_date < period.endsOn && p.post_type !== 'stories')
  const plan = next
    ? spreadPosts({ ...client, period_plan: client.total_posts, published_posts: 0, carry_posts: 0 }, from)
    // Вышедшее сегодня счётчик уже вычел, а день им занят.
    : spreadPosts(client, today, inside.filter(p => p.publish_date === today && p.status === 'published').length)
  const taken = count(inside)
  const holes = Object.entries(plan.days).filter(([d]) => d < period.endsOn).flatMap(([d, { n }]) => Array(Math.max(0, n - (taken.get(d) || 0))).fill(d))
  // Пост на необязательном дне тоже закрывает план: лишнего не просим.
  const empty = holes.slice(0, Math.max(0, plan.left - inside.length))
  return { empty, need: plan.left, ready: plan.left - empty.length }
}

/** Ближайший к near день, куда можно поставить пост. Сегодня уже не предлагаем. */
export function freeDay({ client, taken, today, near = today }) {
  const must = requiredDays(client)
  const ok = strict => d => d > today && dowOf(d) !== DAY_OFF && !taken.get(d) && (!strict || must.includes(dowOf(d)))
  const around = Array.from({ length: 93 }, (_, i) => addDaysIso(near, i % 2 ? (i + 1) / 2 : -i / 2))
  return around.slice(0, 29).find(ok(true)) || around.find(ok(true)) || around.find(ok(false)) || null
}
export const takenDays = count

/* ──────────────────────────────── Раскладка ──────────────────────────── */

/**
 * @param items    из itemsOfTables
 * @param existing посты клиента вокруг этих дат
 * @param empty    пустые дни периода, на который ставим посты без даты
 * @returns те же посты с днём и состоянием, в порядке файла:
 *   state  'ok' | 'moved' (was — дата из файла, why — 'off' | 'busy')
 *          | 'past' | 'same' | 'none' (день не нашёлся)
 */
export function placePlan(items, { client, existing, today, empty = [] }) {
  const have = new Set(existing.map(p => sameKey(p.title)))
  const old = count(existing), taken = new Map(old)
  const claim = d => taken.set(d, (taken.get(d) || 0) + 1)
  const rows = items.map((x, i) => ({ ...x, key: i, state: 'none' }))
  const at = (r, patch) => Object.assign(r, patch)

  for (const r of rows) {
    if (have.has(sameKey(r.title))) at(r, { state: 'same' })
    else if (r.date && r.date < today) at(r, { state: 'past', was: r.date, date: null })
    // Два поста на один день в самом файле — решение автора. Занятым день делают
    // только посты, которые уже стоят в плане.
    else if (r.date && r.type === 'stories') at(r, { state: 'ok' })
    else if (r.date && dowOf(r.date) !== DAY_OFF && !old.get(r.date)) { at(r, { state: 'ok' }); claim(r.date) }
  }
  for (const r of rows) {
    if (r.state !== 'none' || !r.date) continue
    const why = dowOf(r.date) === DAY_OFF ? 'off' : 'busy'
    const day = freeDay({ client, taken, today, near: r.date })
    at(r, { state: day ? 'moved' : 'none', was: r.date, why, date: day })
    if (day) claim(day)
  }
  // Пустые дни, которые уже заняли посты с датами, второй раз не раздаём.
  const left = empty.filter(d => d > today)
  for (const r of rows) if (r.date && r.type !== 'stories') { const i = left.indexOf(r.date); if (i >= 0) left.splice(i, 1) }
  for (const r of rows) {
    if (r.state !== 'none' || r.date || r.was) continue
    if (!left.length) break
    at(r, { state: 'ok', date: left.shift() })
  }
  return rows
}

/** Чей это КП: клиент, чьё имя стоит в заголовке документа. */
export function clientIn(heading, clients) {
  const text = ` ${sameKey(heading)} `
  return clients.filter(c => sameKey(c.name).length > 2 && text.includes(` ${sameKey(c.name)} `)).sort((a, b) => b.name.length - a.name.length)[0] || null
}
