// Проверка сверки с Instagram.
//
// Показывает, что сверка запишет в таблицу клиентов (долг, аванс, закрытые
// периоды), историю месяцев за год и то, как публикации текущего периода
// связались бы с контент-планом. Сам отчёт ничего не пишет; запись делает
// кнопка «Записать сейчас» или сверка при открытии приложения и по расписанию.
//
// Экран один на телефон и компьютер: он служебный и открывается редко.

import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronLeft, RefreshCw, Copy } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { SYNC_ISSUE as ISSUE } from '../lib/syncIssues'
import { fetchSyncPreview, runSync, fetchAvatars, knownAvatars } from '../lib/instagram'
import { useTopColor, goBack, Avatar, Note as Toast } from './Screen'
import { useToast } from './ui'
import './home.css'

const KIND = { reels: 'Reels', carousel: 'Карусель', post: 'Пост', stories: 'Stories' }
// Что сверка сделала или сделает с публикацией в контент-плане.
const LINK_STATE = {
  auto: { text: 'связан' },
  manual: { text: 'связан вручную' },
  created: { text: 'в КП создан пост вне плана' },
  none: { text: 'пропущен' },
  link: { text: 'свяжется при сверке' },
  create: { text: 'при сверке создастся пост вне плана' },
  skip: { text: 'до начала периода, будет пропущен' },
  wait: { text: 'ждёт 2 дня: вдруг пост заведут в КП' },
}
const STATE = {
  upcoming: 'впереди',
  overdue: 'не вышел в срок',
  manual: 'отмечен вручную, в Instagram не найден',
}

// Одновременно опрашиваем трёх клиентов: так отчёт по всем собирается быстро и
// не упирается в ограничения Meta на частоту запросов.
const PARALLEL = 3

const dm = d => (d ? d.slice(8, 10) + '.' + d.slice(5, 7) : '')
const carryText = n => (n < 0 ? `долг ${-n}` : n > 0 ? `аванс ${n}` : 'без переноса')

const SKIPPED = {
  stopped: 'Не ведём',
  no_account: 'Instagram не привязан',
}

function warnings(report) {
  const cur = report?.current
  if (!cur) return 0
  let n = 0
  for (const l of cur.links) {
    if (l.tie || (l.post && !l.sameType)) n++
  }
  for (const u of cur.unmatched) if (u.state !== 'upcoming') n++
  n += report.issues.length
  return n
}

export default function SyncCheck() {
  useTopColor()
  const navigate = useNavigate()
  const [toast, flash] = useToast()
  const [clients, setClients] = useState([])
  const [state, setState] = useState('wait') // wait | ok | error: пришёл ли список клиентов
  const [reports, setReports] = useState({})   // id → { data } | { error } | { loading }
  const [open, setOpen] = useState(null)
  const [logos, setLogos] = useState(knownAvatars)
  const run = useRef(0)

  const start = useCallback(async list => {
    const token = ++run.current
    setReports(Object.fromEntries(list.map(c => [c.id, { loading: true }])))

    const queue = [...list]
    const worker = async () => {
      while (queue.length) {
        const c = queue.shift()
        const { data, error } = await fetchSyncPreview(c.id)
        // Запуск перезапустили: результаты старого прогона не показываем.
        if (token !== run.current) return
        setReports(r => ({ ...r, [c.id]: error ? { error: error.message } : { data } }))
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
  }, [])

  const load = useCallback(() => {
    setState('wait')
    supabase
      .from('clients')
      .select('id, name, instagram_account_id')
      .eq('is_active', true)
      .order('number')
      .then(({ data, error }) => {
        setState(error ? 'error' : 'ok')
        const list = data || []
        setClients(list)
        start(list)
        fetchAvatars(list.filter(c => c.instagram_account_id).map(c => c.id)).then(setLogos)
      })
  }, [start])
  useEffect(() => { load() }, [load])

  const done = clients.filter(c => reports[c.id] && !reports[c.id].loading).length
  const [writing, setWriting] = useState(false)
  // Итог последней записи по клиентам: сколько связано и создано в КП и почему не вышло.
  const [written, setWritten] = useState({})

  async function writeNow() {
    if (writing) return
    setWriting(true)
    const { data, error } = await runSync()
    setWriting(false)
    if (error) { flash('Не записано: ' + error.message.slice(0, 80)); return }
    const results = data.results || []
    setWritten(Object.fromEntries(results.map(x => [x.id, x])))
    const blocked = results.filter(x => x.issues?.length || x.error || x.content?.error || x.content?.failed).length
    const sum = k => results.reduce((n, x) => n + (x.content?.[k] || 0), 0)
    flash(`Записано. Связано постов ${sum('linked')}, создано ${sum('created')}${blocked ? `, с ошибками ${blocked}` : ''}`)
    start(clients)
  }

  async function copyAll() {
    const text = clients.map(c => reportText(c, reports[c.id], written[c.id])).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      flash('Отчёт скопирован')
    } catch {
      flash('Не удалось скопировать')
    }
  }

  const counting = done < clients.length
  const toCheck = clients.filter(c => reports[c.id]?.error || warnings(reports[c.id]?.data) > 0).length
  return (
    <div className="nh">
      <header className="nh-top">
        <button className="nh-look" aria-label="Назад" onClick={() => goBack(navigate, '/settings')}><ChevronLeft size={21} strokeWidth={1.7} /></button>
        <div><h1>Сверка</h1><p>{state === 'wait' ? 'Загружаем' : state === 'error' ? 'Нет связи с базой' : clients.length === 0 ? 'Клиентов пока нет' : counting ? `Готово ${done} из ${clients.length}` : toCheck ? `Проверить: ${toCheck}` : 'Всё сходится'}</p></div>
        <button className="nh-look" aria-label="Скопировать отчёт" disabled={counting} onClick={copyAll}><Copy size={18} strokeWidth={1.6} /></button>
        <button className="nh-look" aria-label="Обновить отчёт" disabled={counting} onClick={() => start(clients)}><RefreshCw className={counting ? 'nh-spin' : ''} size={18} strokeWidth={1.6} /></button>
      </header>

      <div className="nh-card nh-note">
        Сравнивает Instagram с таблицей и контент-планом. Записывает сама при открытии приложения и по расписанию.
        <button className="nh-cta" disabled={writing} onClick={writeNow}>{writing ? 'Записываем' : 'Записать сейчас'}</button>
      </div>

      {state === 'error' && <div className="nh-card nh-note" style={{ marginTop: 10 }}>Не удалось загрузить клиентов. <button className="nh-more" onClick={load}>Повторить</button></div>}
      {clients.length > 0 && <section className="nh-card nh-list nh-sync">
        {clients.map(c => (
          <ClientRow key={c.id} client={c} logo={logos[c.id]} state={reports[c.id]} written={written[c.id]}
            open={open === c.id} onToggle={() => setOpen(o => (o === c.id ? null : c.id))} />
        ))}
      </section>}
      <Toast text={toast} />
    </div>
  )
}

function ClientRow({ client, logo, state, written, open, onToggle }) {
  const r = state?.data
  const cur = r?.current
  const warn = warnings(r)

  let meta
  if (!state || state.loading) meta = 'Считаем'
  else if (state.error) meta = state.error
  else if (r.skipped) meta = SKIPPED[r.skipped]
  else if (cur.due === null) meta = `Долг не посчитан, вышло ${cur.done}`
  else {
    const left = Math.max(0, -cur.carryOut)
    meta = left > 0 ? `Осталось ${left} до ${dm(cur.endsOn)}` : `План закрыт, ${carryText(cur.carryOut)}`
  }

  return (
    <div className={`one${r?.skipped ? ' off' : ''}`}>
      <button className="row" aria-expanded={cur ? open : undefined} disabled={!cur} onClick={onToggle}>
        <Avatar name={client.name} src={logo} />
        <span className={`txt${state?.error ? ' two' : ''}`}><strong>{client.name}</strong><span className={state?.error ? 'up' : ''}>{meta}</span></span>
        {warn > 0 && <span className="st review">Проверить: {warn}</span>}
        {cur && !warn && cur.due !== null && <span className="cost"><b>{cur.done} из {cur.due}</b></span>}
        {cur && <ChevronDown className="go" size={18} strokeWidth={1.7} style={open ? { transform: 'rotate(180deg)' } : undefined} />}
      </button>
      {written && <WrittenLine result={written} />}
      {open && cur && <Details report={r} />}
    </div>
  )
}

// Что сделала последняя запись: без этой строки неудачу в КП не отличить от
// клиента, у которого разбирать было нечего.
export function writtenText(w) {
  if (!w) return ''
  if (w.skipped === 'no_account') return 'Instagram не привязан, в КП ничего не пишется'
  if (w.error) return `не записан: ${w.error}`
  if (w.issues?.length) return `не записан: ${w.issues.map(i => ISSUE[i] || i).join(' ')}`
  const c = w.content
  if (!c) return 'счётчики записаны, КП не разбирался'
  if (c.error) return `счётчики записаны, КП не разобран: ${c.error}`
  const parts = [`связано ${c.linked}`, `создано вне плана ${c.created}`]
  if (c.waiting) parts.push(`ждут 2 дня ${c.waiting}`)
  if (c.skipped) parts.push(`пропущено ${c.skipped}`)
  let text = 'КП: ' + parts.join(', ')
  if (c.failed) text += `; ошибок ${c.failed}: ${(c.errors || []).join('; ')}`
  return text
}

function WrittenLine({ result }) {
  const bad = result.error || result.issues?.length || result.content?.error || result.content?.failed
  return <p className={`say${bad ? ' up' : ''}`}>{writtenText(result)}</p>
}

function Details({ report: r }) {
  const t = r.table
  const cur = r.current
  return (
    <div className="more-in">
      <div className="nh-line"><span>{r.state === 'queue' ? 'В таблице, руками' : 'В таблице'}</span><b>{t.counted} до {dm(t.deadline) || '–'}{t.carry < 0 ? `, долг ${-t.carry}` : t.carry > 0 ? `, аванс ${t.carry}` : ''}</b></div>
      <div className="nh-line"><span>Последняя в Instagram</span><b>{r.account ? `@${r.account}, ` : ''}{dm(r.lastPost) || 'нет'}</b></div>

      {r.issues.map(i => <p key={i} className="up">{ISSUE[i]} Сверка этого клиента не запишет, пока ячейку не поправят.</p>)}
      {r.state === 'queue' && r.patch && (
        <p>Первая сверка переведёт строку в периоды: выпущено {r.patch.published_posts}, {carryText(r.patch.carry_posts)}, «Договор до» {dm(r.patch.contract_end)}.</p>
      )}
      {r.closed.length > 0 && (
        <p>Закроется {r.closed.map(c => `период до ${dm(c.endsOn)}: вышло ${c.done} из ${Math.max(0, c.planned - c.carryIn)}, ${carryText(c.carryOut)}`).join('; ')}.</p>
      )}

      <Period period={cur} planned={r.planned} />
      <History rows={r.history} />
    </div>
  )
}

function Period({ period: p, planned }) {
  const short = planned - p.kpCount
  return (
    <>
      <h3>Текущий период, {dm(p.startsOn)}–{dm(p.endsOn)}</h3>
      <p>
        {p.due === null ? `План ${planned}, вышло ${p.done}. `
          : `План ${planned}, ${carryText(p.carryIn)} с прошлого периода, нужно ${p.due}. Вышло ${p.done}, ${-p.carryOut > 0 ? `осталось ${-p.carryOut}` : `план закрыт, ${carryText(p.carryOut)}`}. `}
        В контент-плане постов {p.kpCount}{p.kpStories ? ` и сторис ${p.kpStories}` : ''}{short > 0 ? `, до плана договора не хватает ${short}` : ''}.
      </p>
      {p.links.length === 0 && p.unmatched.length === 0 && <p>Ни публикаций, ни постов в контент-плане.</p>}
      {p.links.map((l, i) => <LinkRow key={i} link={l} />)}

      {p.unmatched.length > 0 && <h3>Посты плана без публикации</h3>}
      {p.unmatched.map(u => (
        <div key={u.id} className="pair">
          <time>{dm(u.date)}</time>
          <span><b>{u.title}</b><span>{KIND[u.type] || u.type}, <em className={u.state === 'upcoming' ? '' : 'up'}>{STATE[u.state]}</em></span></span>
        </div>
      ))}
    </>
  )
}

const cap = s => s.replace(/^./, x => x.toUpperCase())
const resultText = n => (n < 0 ? `недобор ${-n}` : n > 0 ? `сверх плана ${n}` : 'ровно по плану')

function History({ rows }) {
  if (!rows.length) return null
  const isolated = rows.some(h => h.beforeBaseline && h.carryOut === null)
  return (
    <>
      <h3>История</h3>
      {isolated && <p>До первой сверки долг из месяца в месяц не переносится, показан итог каждого месяца отдельно.</p>}
      {rows.map(h => {
        const carried = h.carryOut !== null
        return (
          <div key={h.startsOn} className="nh-line">
            <span>{dm(h.startsOn)}–{dm(h.endsOn)}, вышло {h.done} из {h.due ?? h.planned}</span>
            <b className={(carried ? h.carryOut : h.result) < 0 ? 'hot' : ''}>{carried ? carryText(h.carryOut) : resultText(h.result)}</b>
          </div>
        )
      })}
    </>
  )
}

function LinkRow({ link: l }) {
  const shift = l.shift === 0 ? 'в срок' : l.shift > 0 ? `позже на ${l.shift}\u00a0дн` : `раньше на ${-l.shift}\u00a0дн`
  const odd = [l.post && !l.sameType && 'другой формат', l.tie && 'спорно: две равные пары'].filter(Boolean).join(', ')
  return (
    <div className="pair">
      <time>{dm(l.date)}<small>{l.time}</small></time>
      <span>
        <b>{KIND[l.kind]}{l.caption && `: ${l.caption}`}</b>
        <span>{l.post ? `В плане ${dm(l.post.date)}: ${l.post.title}, ${KIND[l.post.type] || l.post.type}, ${shift}` : 'В плане такого поста нет'}</span>
        <span>{odd && <em className="up">{odd}. </em>}{LINK_STATE[l.state] && cap(LINK_STATE[l.state].text)}</span>
      </span>
      {l.permalink && <a href={l.permalink} target="_blank" rel="noreferrer">Открыть</a>}
    </div>
  )
}

// Текст отчёта для копирования. Нужен, чтобы результат можно было переслать
// целиком и разобрать спорные места без скриншотов по одному клиенту.
function reportText(client, state, written) {
  const head = `■ ${client.name}${written ? `\n  последняя запись: ${writtenText(written)}` : ''}`
  if (!state || state.loading) return `${head}\n  не досчитано`
  if (state.error) return `${head}\n  ошибка: ${state.error}`
  const r = state.data
  if (r.skipped) return `${head}\n  ${SKIPPED[r.skipped].toLowerCase()}`

  const t = r.table
  const c = r.current
  const lines = [`${head} (@${r.account})`]

  lines.push(`  таблица (${r.state === 'queue' ? 'ведётся руками' : 'ведёт сверка'}): выпущено ${t.counted}, план ${t.planned}, `
    + `договор до ${dm(t.deadline) || 'пусто'}, ${t.carry === null ? 'долг ещё не считался' : carryText(t.carry)}, `
    + `последняя выкладка ${dm(t.lastPost) || 'пусто'}`)
  if (r.state === 'queue' && r.patch) {
    lines.push(`  первая сверка запишет: выпущено ${r.patch.published_posts}, ${carryText(r.patch.carry_posts)}, договор до ${dm(r.patch.contract_end)}`)
  }
  for (const c of r.closed) {
    lines.push(`  закроется период до ${dm(c.endsOn)}: вышло ${c.done}, ${carryText(c.carryOut)}`)
  }
  for (const i of r.issues) lines.push(`  ! ${ISSUE[i]}`)

  lines.push(c.due === null
    ? `  ТЕКУЩИЙ с ${dm(c.startsOn)} до ${dm(c.endsOn)}: план ${r.planned}, вышло ${c.done}; в КП ${c.kpCount}`
    : `  ТЕКУЩИЙ с ${dm(c.startsOn)} до ${dm(c.endsOn)}: план ${r.planned}, ${carryText(c.carryIn)} на входе, `
      + `к выполнению ${c.due}, вышло ${c.done}, `
      + (-c.carryOut > 0 ? `осталось ${-c.carryOut}` : `план закрыт, ${carryText(c.carryOut)}`)
      + `; в КП ${c.kpCount}; последняя в Instagram ${dm(r.lastPost) || 'нет'}`)

  for (const l of c.links) {
    const marks = [
      l.post && !l.sameType ? 'другой тип' : '',
      l.tie ? 'спорно' : '',
      LINK_STATE[l.state] ? LINK_STATE[l.state].text : '',
    ].filter(Boolean).join(', ')
    const target = l.post
      ? `${dm(l.post.date)} «${l.post.title}» ${KIND[l.post.type] || l.post.type} (сдвиг ${l.shift})`
      : 'нет пары'
    lines.push(`    ${dm(l.date)} ${l.time} ${KIND[l.kind]} → ${target}${marks ? ' [' + marks + ']' : ''}`)
  }
  for (const u of c.unmatched) {
    lines.push(`    КП ${dm(u.date)} «${u.title}» ${KIND[u.type] || u.type}: ${STATE[u.state]}`)
  }

  if (r.history.length) {
    lines.push('  ИСТОРИЯ:')
    for (const h of r.history) {
      lines.push(`    ${dm(h.startsOn)} до ${dm(h.endsOn)}: вышло ${h.done} из ${h.due ?? h.planned}, `
        + (h.carryOut !== null ? carryText(h.carryOut) : `${resultText(h.result)} (без переноса)`))
    }
  }
  return lines.join('\n')
}
