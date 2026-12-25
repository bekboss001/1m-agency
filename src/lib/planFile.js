// Чтение готового КП из файла: Word, Excel, вставленный текст.
//
// Таблицу по шаблону агентства (№, дата, тема, формат, «как снимать / хук»)
// приложение читает само: мгновенно, бесплатно и слово в слово. Файл при этом
// никуда не уходит. Всё, что не таблица (PDF, фото, свободный текст), разбирает
// ИИ на сервере (api/assistant.js, action: plan).
//
// Word и Excel — это ZIP с XML внутри. Распаковать его умеет сам браузер, поэтому
// отдельной библиотеки здесь нет.

import { supabase } from './supabase'
import { shrink, stream } from './assistant'
import { itemsOfTables } from './planItems'

const fail = say => Object.assign(new Error(say), { say })
const kids = (node, name) => [...node.children].filter(x => x.localName === name)

/* ───────────────────────────────── ZIP ───────────────────────────────── */

async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw fail('Этот телефон не умеет открывать такие файлы. Обновите систему или пришлите КП в PDF.')
  const out = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Response(out).text()
}

/** Файлы архива: { путь: () => текст }. */
function unzip(buffer) {
  const v = new DataView(buffer)
  let end = buffer.byteLength - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw fail('Файл повреждён или это не Word и не Excel.')
  const files = {}
  let at = v.getUint32(end + 16, true)
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true)
    const [name, extra, comment] = [28, 30, 32].map(n => v.getUint16(at + n, true))
    const head = v.getUint32(at + 42, true)
    const path = new TextDecoder().decode(new Uint8Array(buffer, at + 46, name))
    files[path] = () => {
      const from = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true)
      const bytes = new Uint8Array(buffer, from, size)
      return method === 8 ? inflate(bytes) : new TextDecoder().decode(bytes)
    }
    at += 46 + name + extra + comment
  }
  return files
}
const xml = text => new DOMParser().parseFromString(text, 'application/xml').documentElement

/* ───────────────────────────────── Word ──────────────────────────────── */

// Текст абзаца или ячейки. Удалённое в режиме правок лежит в w:del, его пропускаем.
function wordText(node) {
  let out = ''
  for (const x of node.children) {
    if (x.localName === 't') out += x.textContent
    else if (x.localName === 'br' || x.localName === 'cr') out += '\n'
    else if (x.localName === 'tab') out += ' '
    else if (x.localName === 'noBreakHyphen') out += '-'
    else if (!['del', 'instrText', 'pPr', 'rPr', 'tbl', 'Fallback'].includes(x.localName)) out += wordText(x) + (x.localName === 'p' ? '\n' : '')
  }
  return out
}
// Ближайшие вложенные элементы с этим именем: внутрь найденных не заходим.
const inside = (node, name) => [...node.children].flatMap(x => (x.localName === name ? [x] : ['tbl', 'del'].includes(x.localName) ? [] : inside(x, name)))

async function readWord(files) {
  const body = kids(xml(await files['word/document.xml']()), 'body')[0]
  const tables = inside(body, 'tbl').map(t => inside(t, 'tr').map(r => inside(r, 'tc').map(c => wordText(c).trim())))
  const lines = wordText(body).split('\n').map(s => s.trim()).filter(Boolean)
  const all = [...lines, ...tables.flatMap(t => t.map(r => r.join(' | ')))].join('\n')
  return { heading: lines.slice(0, 3).join('\n'), tables, text: all }
}

/* ───────────────────────────────── Excel ─────────────────────────────── */

async function readExcel(files) {
  const words = s => inside(s, 't').map(t => t.textContent).join('')
  const shared = files['xl/sharedStrings.xml'] ? kids(xml(await files['xl/sharedStrings.xml']()), 'si').map(words) : []
  const sheets = Object.keys(files).filter(f => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const tables = []
  for (const f of sheets) {
    const data = kids(xml(await files[f]()), 'sheetData')[0]
    if (!data) continue
    tables.push(kids(data, 'row').map(r => {
      const row = []
      for (const c of kids(r, 'c')) {
        const col = [...(c.getAttribute('r') || '').replace(/\d/g, '')].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1
        const v = kids(c, 'v')[0]?.textContent ?? ''
        row[col < 0 ? row.length : col] = (c.getAttribute('t') === 's' ? shared[Number(v)] || '' : c.getAttribute('t') === 'inlineStr' ? words(c) : v).trim()
      }
      return Array.from(row, x => x || '')
    }))
  }
  const all = tables.map(t => t.map(r => r.filter(Boolean).join(' | ')).filter(Boolean).join('\n')).join('\n\n')
  return { heading: all.split('\n').slice(0, 3).join('\n'), tables, text: all }
}

/* ─────────────────────────── Вставленный текст ───────────────────────── */

/** Таблица, скопированная из Word или Google Документов: браузер отдаёт её как HTML. */
export function readHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('br').forEach(b => b.replaceWith('\n'))
  const tables = [...doc.querySelectorAll('table')].map(t => [...t.rows].map(r => [...r.cells].map(c => (
    [...(c.querySelectorAll('p').length ? c.querySelectorAll('p') : [c])].map(p => p.textContent.replace(/[^\S\n]+/g, ' ').trim()).join('\n')
  ))))
  const first = doc.querySelector('table')
  const above = first && [...doc.querySelectorAll('h1,h2,p')].filter(x => x.compareDocumentPosition(first) & 4 && !first.contains(x))
  return { heading: (above || []).slice(0, 3).map(x => x.textContent.trim()).join('\n'), tables }
}
const readTabs = text => ({ heading: text.split('\n').filter(l => l.trim() && !l.includes('\t')).slice(0, 3).join('\n'), tables: [text.split('\n').map(l => l.split('\t'))] })

/* ──────────────────────────────── Всё вместе ─────────────────────────── */

const LIMIT = 3_000_000 // больше Vercel не примет одним запросом
const PAGES = 6

const base64 = file => new Promise((ok, no) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1])
  r.onerror = () => no(fail('Файл не открылся.'))
  r.readAsDataURL(file)
})

/** Разбор на сервере. on получает кадры со словами, что происходит. */
async function askAi(body, today, on) {
  let found = null
  const { error } = await stream({ action: 'plan', ...body }, e => { if (e.plan) found = e.plan; else on?.(e) })
  if (error) throw fail(error)
  if (!found?.items?.length) throw fail('В файле не нашлось ни одного поста. Проверьте, тот ли это файл.')
  return { heading: found.heading || '', items: itemsOfTables([[['Дата', 'Тема', 'Формат', 'Как снимать'], ...found.items.map(x => [x.date, x.title, x.format, x.text])]], { heading: found.heading, today }) }
}
const table = (read, today) => {
  const items = itemsOfTables(read.tables, { heading: read.heading, today })
  return items.length ? { heading: read.heading, items } : null
}

/**
 * Файл или несколько снимков → посты.
 * @returns { heading, items } — items как в planItems.js; бросает ошибку с полем say
 */
export async function readPlan(files, { today, on }) {
  const list = [...files]
  const file = list[0]
  const name = file.name.toLowerCase()
  if (list.every(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name))) {
    if (list.length > PAGES) throw fail(`Не больше ${PAGES} снимков за раз.`)
    const shots = await Promise.all(list.map(f => shrink(f, 2000)))
    if (shots.includes(null)) throw fail('Снимок не открылся. Нужен JPG или PNG.')
    if (shots.reduce((n, s) => n + s.length, 0) > LIMIT * 1.35) throw fail('Снимки слишком тяжёлые. Пришлите поменьше или файлом.')
    return askAi({ images: shots }, today, on)
  }
  if (list.length > 1) throw fail('Документ выбирайте один. Вместе можно только снимки.')
  if (name.endsWith('.doc') || name.endsWith('.xls')) throw fail('Это старый формат. Сохраните файл как .docx, .xlsx или PDF.')
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    if (file.size > LIMIT) throw fail('PDF больше 3 МБ. Пришлите Word или снимки страниц.')
    return askAi({ pdf: await base64(file) }, today, on)
  }
  if (/\.(txt|csv|tsv)$/.test(name)) return readPasted({ text: await file.text() }, { today, on })
  const inner = unzip(await file.arrayBuffer())
  const read = inner['word/document.xml'] ? await readWord(inner) : inner['xl/workbook.xml'] ? await readExcel(inner) : null
  if (!read) throw fail('Такой файл не прочитать. Подойдут Word, Excel, PDF, фото или текст.')
  if (!read.text.trim()) throw fail('Файл пустой, или план в нём вставлен картинкой. Пришлите снимок страницы.')
  return table(read, today) || askAi({ text: read.text }, today, on)
}

/** Вставленный текст. html — то же с разметкой, если браузер её отдал. */
export async function readPasted({ text, html }, { today, on }) {
  return (html && table(readHtml(html), today)) || (text.includes('\t') && table(readTabs(text), today)) || askAi({ text }, today, on)
}

/* ───────────────────────────────── Запись ────────────────────────────── */

/** @returns ids новых постов или null, если база не приняла */
export async function addPosts(clientId, rows) {
  const { data, error } = await supabase.from('posts')
    .insert(rows.map(r => ({ client_id: clientId, title: r.title, post_type: r.type, publish_date: r.date, status: 'idea', notes: r.notes || null }))).select('id')
  return error || !data?.length ? null : data.map(x => x.id)
}
