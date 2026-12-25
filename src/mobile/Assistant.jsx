// Помощник: ИИ для сотрудников.
//
// /chat — начало: клиент, быстрые задачи, строка ввода над нижней панелью.
// /chat/<id> — разговор: панель убрана (HomeTabBar.jsx), ввод внизу экрана.
// /chat/new — разговор, у которого номера ещё нет: сервер заводит чат, когда
// получает первое сообщение.
//
// Ответ пишет и сохраняет сервер. Если связь оборвалась или телефон закрыли,
// экран не показывает ошибку, а ждёт, когда ответ появится в базе.

import { useState, useEffect, useCallback, useRef, useLayoutEffect, forwardRef } from 'react'
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom'
import {
  ChevronLeft, ChevronDown, ChevronRight, History as HistoryIcon, SquarePen, Clapperboard, TextQuote, Lightbulb, Flame,
  Image as ImageIcon, CalendarDays, Plus, ArrowUp, X, Sparkles, TrendingUp,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { canSee } from '../lib/packages'
import { fetchAvatars, knownAvatars } from '../lib/instagram'
import { fetchChat, fetchChats, fetchNotes, fetchShots, openOldScript, refreshClient, saveEdited, fillGaps, shotsOf, shrink, stream, toPlan, allToPlan, ideaNotes, toShoot, addFrame } from '../lib/assistant'
import ClientPicker from './ClientPicker'
import { Room, Answer, Busy } from './AssistantRoom'
import { History, Memory, Digest, Gaps, IdeaSheet, PlusSheet, localDay } from './AssistantSheets'
import { Viewer, savePicture } from './AssistantImage'
import { Avatar, Note } from './Screen'
import { useToast } from './ui'
import { dayMonth, nPosts } from './words'
import './home.css'
import './assistant.css'

// Задача, выбранная кнопкой: что подставить перед словами сотрудника.
const MODES = {
  script: { label: 'Сценарий', hint: 'О чём ролик?', say: t => `Напиши сценарий. ${t || 'Тему выбери сам.'}` },
  text: { label: 'Подпись', hint: 'К какому посту или рекламе?', say: t => `Напиши подпись. ${t || 'К ближайшему посту из контент-плана.'}` },
  image: { label: 'Картинка', hint: 'Что нарисовать?', say: t => `Сделай картинку. ${t}`.trim(), needs: true },
  edit: { label: 'Правка картинки', hint: 'Что поменять?', say: (t, name) => `Измени картинку${name ? ` «${name}»` : ''}. ${t}`, needs: true },
  find: { label: 'Находка', hint: 'Что понравилось и почему?', say: t => `Сохрани как находку для команды. ${t}`.trim(), needs: true },
  rival: { label: 'Конкурент', hint: 'Имя аккаунта', say: t => `Следи за конкурентом ${t}`, needs: true },
}
const ASK = {
  ideas: 'Предложи идеи контента на ближайшую неделю. То, чего у клиента ещё не было.',
  plan: 'Составь контент-план на ближайшие две недели на пустые обязательные дни. Темы не повторяй.',
  best: 'Разбери, что у клиента зашло за последнее время и почему, а что нет. Что повторить и что поменять?',
  trends: 'Предложи идеи по свежим трендам: что можно снять уже на этой неделе.',
}
const NEXT = {
  script: ['Короче', 'Сильнее хук', 'Другой заход', 'Обложка к ролику'],
  text: ['Короче', 'Живее', 'На казахском', 'Картинка к тексту'],
  ideas: ['Ещё идеи', 'Смелее', 'Разложи по датам'],
  plan: ['Смелее темы', 'Больше продаж', 'Ещё неделя'],
  image: ['Другой вариант', 'Без текста', 'Спокойнее цвета'],
  answer: ['Короче', 'Подробнее', 'С чего начать?'],
}
const WAIT_MS = 6 * 60_000 // дольше сервер не отвечает: предел функции пять минут
const KEEP = 'assistant-client'
const keep = id => { try { id ? sessionStorage.setItem(KEEP, id) : sessionStorage.removeItem(KEEP) } catch { /* частный режим */ } }
const kept = () => { try { return sessionStorage.getItem(KEEP) } catch { return null } }

/* Клавиатура закрывает низ экрана, а iPhone ещё и сдвигает страницу под ней.
   Возвращает видимую часть экрана или null, если клавиатуры нет. */
function useKeyboard() {
  const [seen, setSeen] = useState(null)
  useEffect(() => {
    const v = window.visualViewport
    if (!v) return
    const on = () => {
      const top = Math.round(v.offsetTop), height = Math.round(v.height), gap = window.innerHeight - height - top
      const next = v.scale > 1.05 || window.innerHeight - height < 80 ? null : { top, height, gap }
      setSeen(s => (s?.top === next?.top && s?.height === next?.height ? s : next))
    }
    v.addEventListener('resize', on)
    v.addEventListener('scroll', on)
    return () => { v.removeEventListener('resize', on); v.removeEventListener('scroll', on) }
  }, [])
  return seen
}

export default function Assistant() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { state: passed } = useLocation()
  const [params, setParams] = useSearchParams()
  const { profile } = useProfile()
  const [toast, flash] = useToast()
  const kb = useKeyboard()

  const [clients, setClients] = useState(null)
  const [logos, setLogos] = useState(knownAvatars)
  const [people, setPeople] = useState({})
  const [clientId, setClientId] = useState(kept)
  const [trend, setTrend] = useState(null)
  const [recent, setRecent] = useState([])

  const [chat, setChat] = useState(null)          // { id, title, client_id }
  const [messages, setMessages] = useState([])
  const [shots, setShots] = useState({})          // путь снимка → ссылка
  const [live, setLive] = useState(null)          // { key, status, parts } — ответ, который пишется сейчас
  const [typing, setTyping] = useState(false)     // пришёл, но на экране ещё дописывается
  const [pin, setPin] = useState(null)            // сообщение, вставшее наверх: см. Room
  const [folded, setFolded] = useState(null)      // карточки, у которых ниже есть версия новее
  const [waiting, setWaiting] = useState(false)   // ответ пишет сервер, а мы ждём его из базы
  const [failed, setFailed] = useState(null)
  const [missing, setMissing] = useState(false)
  const [loading, setLoading] = useState(false)

  const [text, setText] = useState('')
  const [mode, setMode] = useState(null)
  const [pics, setPics] = useState([])
  const [sheet, setSheet] = useState(null)        // { type, ... }
  const [view, setView] = useState(null)          // картинка на весь экран: { src, title, mine }
  const unview = useCallback(() => setView(null), [])
  const close = useCallback(() => setSheet(null), [])

  const field = useRef(null)
  const editing = useRef('')  // какую картинку правим
  const run = useRef(0)       // номер текущего ответа: кадры прежнего уже не наши
  const shown = useRef(null)  // чат, который сейчас на экране

  const talking = Boolean(id)
  const busy = Boolean(live) || waiting

  /* ── Клиенты, люди, тренды ── */
  useEffect(() => {
    supabase.from('clients').select('id, name, package, smm_id, operator_id, instagram_account_id').eq('is_active', true).order('number').then(({ data }) => {
      setClients(data || [])
      fetchAvatars((data || []).filter(c => c.instagram_account_id).map(c => c.id)).then(setLogos)
    })
    supabase.from('profiles').select('id, full_name').then(({ data }) => setPeople(Object.fromEntries((data || []).map(p => [p.id, p.full_name]))))
    fetchNotes().then(({ data }) => setTrend(data.find(n => n.kind === 'trend') || null))
  }, [])
  // Недавние разговоры перечитываем при каждом возвращении на старт.
  useEffect(() => {
    if (id) return
    let alive = true
    fetchChats(3).then(({ data }) => alive && setRecent(data))
    return () => { alive = false }
  }, [id])
  const mine = (clients || []).filter(c => canSee(c, profile))
  const client = mine.find(c => c.id === (talking ? chat?.client_id : clientId)) || null
  const canWork = Boolean(client)

  // Слепок клиента готовим заранее, пока сотрудник печатает.
  const warm = useRef(new Set())
  useEffect(() => {
    if (!client?.instagram_account_id || warm.current.has(client.id)) return
    warm.current.add(client.id)
    refreshClient(client.id)
  }, [client])

  // Ссылка из карточки клиента, контент-плана и из «плюса»: ?client=…&do=script.
  // state.draft — с чего начать строку, do=plan сразу просит план.
  const [start, setStart] = useState(null)
  useEffect(() => {
    if (talking) return
    const c = params.get('client'), todo = params.get('do')
    if (!c && !todo) return
    if (c) { setClientId(c); keep(c) }
    if (MODES[todo]) setMode(todo)
    setParams({}, { replace: true })
    if (todo === 'plan' && c) setStart(c)
  }, [params, setParams, talking])
  useEffect(() => {
    if (!start) return
    setStart(null)
    send(ASK.plan, { to: start })
  }, [start]) // eslint-disable-line react-hooks/exhaustive-deps

  const see = useCallback(paths => { if (paths.length) fetchShots(paths).then(s => setShots(x => ({ ...x, ...s }))) }, [])
  const pickClient = c => { setClientId(c); keep(c); close() }

  /* ── Открыть разговор ── */
  const show = useCallback((c, rows) => {
    const same = shown.current === c.id
    shown.current = c.id
    setChat(c)
    // Ответ дождались из базы: он появляется под вопросом, экран не двигаем.
    setMessages(old => (same ? rows.map((m, i) => (i >= old.length ? { ...m, came: true } : m)) : rows))
    if (!same) {
      const from = [...rows].reverse().find(m => m.role === 'user') || rows[rows.length - 1]
      setPin(from ? { id: from.id, jump: true } : null)
      // Сворачиваем только при открытии: посреди разговора это дёрнуло бы экран.
      const later = {}, fold = new Set()
      for (const m of [...rows].reverse()) for (const x of m.meta?.cards || []) { if (later[x.name] && x.name !== 'ideas') fold.add(x.id); later[x.name] = true }
      setFolded(fold)
    }
    see(shotsOf(rows))
    const last = rows[rows.length - 1]
    const open = last?.role === 'user'
    const old = open && Date.now() - Date.parse(last.created_at) > WAIT_MS
    setWaiting(open && !old)
    setFailed(old ? { text: 'Помощник не ответил' } : null)
  }, [see])

  useEffect(() => {
    // Разговор уже на экране: он только что начался или получил номер.
    if (id && id === shown.current) return
    if (id === 'new' && passed?.going && run.current) return
    // Ушли из разговора: его ответ допишет сервер, а здесь начинается другое.
    run.current++
    setLive(null); setTyping(false); setPin(null); setFolded(null); setWaiting(false); setSheet(null); setView(null); setMissing(false); setLoading(false)
    const back = !id && passed?.unsent // не отправилось: текст возвращаем в строку
    setText(back?.text || passed?.draft || ''); setPics(back?.pics || []); setFailed(back ? { text: back.error } : null)
    if (id) setMode(null)
    if (!id || id === 'new') {
      shown.current = null
      setChat(id && passed?.seed ? { id: null, title: passed.seed.title, client_id: passed.clientId } : null)
      setMessages(id && passed?.seed ? [{ id: 'seed', role: 'assistant', content: '', meta: { cards: [{ id: 'seed', name: 'script', data: passed.seed }] } }] : [])
      if (id && !passed?.seed) navigate('/chat', { replace: true })
      return
    }
    let alive = true
    shown.current = null
    setChat(null); setMessages([]); setLoading(true)
    fetchChat(id).then(r => {
      if (!alive) return
      setLoading(false)
      if (r.chat) show(r.chat, r.messages)
      else setMissing(true)
    })
    return () => { alive = false }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Ответ пишется без нас: заглядываем в базу, пока он не появится.
  useEffect(() => {
    if (!waiting || !chat?.id) return
    const look = async () => {
      const r = await fetchChat(chat.id)
      if (r.chat && shown.current === r.chat.id) show(r.chat, r.messages)
    }
    const t = setInterval(look, 4000)
    return () => clearInterval(t)
  }, [waiting, chat, show])

  useEffect(() => { if (!talking) window.scrollTo(0, 0) }, [talking])
  // Аватар рисует DashboardLayout: под клавиатурой он сдвигается вместе с шапкой.
  useEffect(() => {
    const s = document.documentElement.style
    s.setProperty('--h-shift', (talking && kb ? kb.top : 0) + 'px')
    return () => s.removeProperty('--h-shift')
  }, [talking, kb])

  /* ── Отправка ── */
  async function go(body, mineMsg) {
    const no = ++run.current
    const ours = () => run.current === no
    const key = 'answer' + no
    setFailed(null); setWaiting(false); setTyping(true)
    setLive({ key, status: 'Думаю', parts: [] })
    if (mineMsg) setMessages(m => [...m, mineMsg])
    setPin({ id: mineMsg?.id || messages[messages.length - 1]?.id })
    let chatId = body.chatId || null

    const { error, lost } = await stream({ action: 'chat', ...body }, e => {
      if (e.chat) {
        chatId = e.chat.id
        if (!ours()) return
        shown.current = e.chat.id
        setChat(e.chat)
        if (!body.chatId) navigate(`/chat/${e.chat.id}`, { replace: true })
      }
      if (!ours()) return
      if (e.done) {
        setMessages(m => [...m, { ...e.message, key }])
        setChat(c => c && { ...c, title: e.title })
        setLive(null)
        return
      }
      if (e.card?.data?.path) see([e.card.data.path])
      if (e.kept) flash(e.kept === 'client' ? 'Запомнил о клиенте' : 'Сохранено для команды')
      setLive(l => l && { ...l, status: e.status || (e.t ? 'Пишу' : l.status), parts: addFrame(l.parts, e) })
    })
    if (!error || !ours()) return
    setLive(null); setTyping(false)
    if (chatId && lost) { setWaiting(true); return }
    if (chatId) { setFailed({ text: error }); return }
    // До чата не дошло: возвращаем написанное в строку, чтобы не набирать заново.
    if (!body.seed) { navigate('/chat', { replace: true, state: { unsent: { text: mineMsg.content, pics: body.images, error } } }); return }
    setFailed({ text: error })
    setMessages(m => m.filter(x => x !== mineMsg)); setText(mineMsg.content); setPics(body.images)
  }

  function send(raw, { as = null, to } = {}) {
    if (busy) return
    const typed = raw.trim()
    const m = MODES[as]
    if (m?.needs && !typed && !pics.length) { field.current?.focus(); return }
    if (!m && !typed && !pics.length) return
    const say = m ? m.say(typed, editing.current) : typed
    const target = talking ? chat?.client_id : to !== undefined ? to : client?.id
    const seed = !chat?.id && passed?.seed
    const msg = { id: 'local' + Date.now(), role: 'user', content: say, author_id: profile?.id, created_at: new Date().toISOString(), local: pics }
    const body = { chatId: chat?.id || undefined, clientId: target || undefined, text: say, images: pics, ...(seed && { seed }) }
    setText(''); setPics([]); setMode(null)
    // На телефоне прячем клавиатуру: за ней не видно ответа.
    if (matchMedia('(pointer: coarse)').matches) field.current?.blur()
    if (!talking) {
      shown.current = null
      setMessages([]); setChat({ id: null, title: say, client_id: target || null })
      navigate('/chat/new', { state: { going: true } })
    }
    go(body, msg)
  }
  const retry = () => go({ chatId: chat.id, retry: true })

  // Быстрая задача о клиенте: если он не выбран, сначала спрашиваем о ком.
  const quick = key => (client || key === 'trends' ? send(ASK[key]) : setSheet({ type: 'client', then: key }))
  const choose = c => {
    const then = sheet?.then
    pickClient(c)
    if (then) send(ASK[then], { to: c })
  }

  const take = m => { setMode(m); field.current?.focus() }
  const edit = title => { editing.current = title || ''; setView(null); take('edit'); return true }
  const save = async (src, title) => { const say = await savePicture(src, title); if (say) flash(say); return !say }

  async function addShots(files) {
    close()
    const free = 4 - pics.length
    if (files.length > free) flash('Не больше четырёх снимков')
    const made = await Promise.all(files.slice(0, free).map(f => shrink(f)))
    if (made.includes(null)) flash('Этот файл не открылся')
    setPics(p => [...p, ...made.filter(Boolean)].slice(0, 4))
    field.current?.focus()
  }

  /* ── Действия карточек ── */
  const copy = async t => {
    try { await navigator.clipboard.writeText(t); flash('Скопировано'); return true } catch { flash('Не получилось скопировать'); return false }
  }
  const planned = async item => {
    const day = await toPlan(client.id, item)
    flash(day ? `В контент-плане на ${dayMonth(day)}` : 'Не получилось добавить')
    return Boolean(day)
  }
  const on = {
    copy,
    gaps: (name, data) => setSheet({ type: 'gaps', name, data }),
    idea: idea => setSheet({ type: 'idea', idea }),
    src: path => shots[path], look: setView, save, edit,
    ...(canWork && {
      plan: planned,
      plans: async items => { const ok = await allToPlan(client.id, items); flash(ok ? `В контент-плане: ${nPosts(items.length)}` : 'Не получилось добавить'); return ok },
      shoot: async notes => { const day = await toShoot(client.id, notes); flash(day ? `Съёмка поставлена на ${dayMonth(day)}` : 'Не получилось добавить'); return Boolean(day) },
    }),
  }
  async function saveGaps(name, data, answers) {
    const next = fillGaps(name, data, answers)
    const row = chat?.id ? await saveEdited(chat.id, name, next) : null
    if (!row) { flash('Не сохранилось'); return }
    setMessages(m => [...m, row]); setPin({ id: row.id })
    close()
  }

  // Под сколько строк выросло поле, столько места держит под ним переписка.
  const root = useRef(null)
  const writing = useRef(null)
  useLayoutEffect(() => {
    if (!talking || !writing.current) return
    const o = new ResizeObserver(([e]) => root.current?.style.setProperty('--write', Math.round(e.target.offsetHeight) + 'px'))
    o.observe(writing.current)
    return () => o.disconnect()
  }, [talking, missing])

  const admin = profile?.role === 'admin'
  const compose = (
    <form className="as-write" ref={writing} style={kb ? { bottom: talking ? 8 : kb.gap + 8 } : undefined} onSubmit={e => { e.preventDefault(); send(text, { as: mode }) }}>
      {(mode || pics.length > 0) && (
        <div className="with">
          {mode && <button type="button" aria-label={`Убрать: ${MODES[mode].label}`} onClick={() => setMode(null)}>{MODES[mode].label}<X size={14} strokeWidth={2} /></button>}
          {pics.map((p, i) => <span key={i}><img src={p} alt="" /><button type="button" aria-label="Убрать снимок" onClick={() => setPics(x => x.filter((_, k) => k !== i))}><X size={13} strokeWidth={2.2} /></button></span>)}
        </div>
      )}
      <div className="line">
        <button type="button" className="plus" aria-label="Добавить фото, находку или конкурента" onClick={() => setSheet({ type: 'plus' })}><Plus size={21} strokeWidth={1.7} /></button>
        <Field ref={field} value={text} onChange={setText} onSend={() => send(text, { as: mode })} placeholder={mode ? MODES[mode].hint : talking ? 'Ответить' : 'Спросите что угодно'} />
        <button className="go" aria-label="Отправить" disabled={busy || (!text.trim() && !pics.length && (!mode || MODES[mode].needs))}><ArrowUp size={20} strokeWidth={2} /></button>
      </div>
    </form>
  )

  const last = messages[messages.length - 1]
  const next = !busy && !typing && !failed && last?.role === 'assistant' && NEXT[last.meta?.cards?.[last.meta.cards.length - 1]?.name || 'answer']
  const first = (profile?.full_name || '').trim().split(/\s+/)[0]

  return (
    <div className={`nh as${talking ? ' talk' : ''}`} ref={root} style={talking && kb ? { top: kb.top, height: kb.height } : undefined}>
      {!talking ? (
        <>
          <header className="nh-top">
            <div><h1>{first ? `${first}, что делаем?` : 'Что делаем?'}</h1></div>
            <button className="nh-look" aria-label="История" onClick={() => setSheet({ type: 'history' })}><HistoryIcon size={20} strokeWidth={1.6} /></button>
          </header>

          <div className="nh-card nh-chosen">
            <button className="who" onClick={() => setSheet({ type: 'client' })}>
              {client ? <Avatar name={client.name} src={logos[client.id]} /> : <span className="nh-ava"><Sparkles size={17} strokeWidth={1.7} /></span>}
              <span className="txt"><strong>{client ? client.name : 'Без клиента'}</strong></span>
              <small>{client ? 'Сменить' : 'Выбрать'}</small><ChevronDown size={16} strokeWidth={1.8} />
            </button>
          </div>

          <div className="as-quick">
            {[[Clapperboard, 'Сценарий', () => take('script')], [TextQuote, 'Подпись', () => take('text')], [ImageIcon, 'Картинка', () => take('image')],
              [Lightbulb, 'Идеи', () => quick('ideas')], [CalendarDays, 'План', () => quick('plan')], [Flame, 'Что зашло', () => quick('best')]].map(([Icon, t, act]) => (
              <button key={t} className="nh-card" onClick={act}>
                <Icon size={21} strokeWidth={1.6} /><strong>{t}</strong>
              </button>
            ))}
          </div>

          {trend && (
            <button className="nh-card nh-ai" onClick={() => setSheet({ type: 'digest', title: 'Тренды недели', note: trend, ask: true })}>
              <TrendingUp size={20} strokeWidth={1.6} /><span className="txt"><strong>Тренды недели</strong><span>{dayMonth(localDay(trend.created_at))}</span></span><ChevronRight size={18} strokeWidth={1.7} />
            </button>
          )}
          {failed && <div className="nh-card nh-note" role="alert">{failed.text}</div>}
          {recent.length > 0 && (
            <section>
              <div className="nh-head"><h2>Недавнее</h2><button className="nh-more" onClick={() => setSheet({ type: 'history' })}>Вся история</button></div>
              <div className="nh-card nh-list">
                {recent.slice(0, 3).map(r => {
                  const c = (clients || []).find(x => x.id === r.client_id)
                  return (
                    <button key={r.id} className="row" onClick={() => navigate(`/chat/${r.id}`)}>
                      {r.client_id ? <Avatar name={c?.name} src={logos[r.client_id]} /> : <span className="nh-ava"><Sparkles size={17} strokeWidth={1.7} /></span>}
                      <span className="txt"><strong>{r.title}</strong><span>{r.client_id ? c?.name || 'Клиент' : 'Без клиента'}</span></span>
                      <ChevronRight className="go" size={18} strokeWidth={1.7} />
                    </button>
                  )
                })}
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          <Room pin={pin} writing={busy || typing}>
            {loading && <div className="nh-wait" role="status" aria-label="Загружаем"><i /></div>}
            {missing && <div className="nh-card nh-note">Этого разговора нет или он вам не открыт.</div>}
            {[...messages, ...(live ? [live] : [])].map(m => (m.role === 'user'
              ? <Mine key={m.id} m={m} shots={shots} name={m.author_id && m.author_id !== profile?.id ? people[m.author_id] : null} look={setView} />
              : <Answer key={m.key || m.id} m={m === live ? null : m} live={m === live ? live : null} on={on} folded={folded} onTyped={() => setTyping(false)} />))}
            {waiting && <div className="ai"><Busy text="Помощник отвечает" /></div>}
            {failed && <div className="nh-card nh-note" role="alert">{failed.text.replace(/\.$/, '')}. {chat?.id && last?.role === 'user' && <button className="nh-more" onClick={retry}>Повторить</button>}</div>}
            {next && <div className="as-next">{next.map(t => <button key={t} onClick={() => send(t)}>{t}</button>)}</div>}
          </Room>
          <header className="nh-top">
            <button className="nh-look" aria-label="Назад" onClick={() => navigate('/chat', { replace: true })}><ChevronLeft size={21} strokeWidth={1.7} /></button>
            <div><h1>{client?.name || (chat || !loading ? 'Помощник' : '')}</h1>{chat?.title && <p>{chat.title}</p>}</div>
            <button className="nh-look" aria-label="Новый разговор" onClick={() => navigate('/chat')}><SquarePen size={19} strokeWidth={1.6} /></button>
          </header>
        </>
      )}

      {!missing && compose}

      {sheet?.type === 'client' && (
        <ClientPicker title={sheet.then ? 'О каком клиенте?' : 'Клиент'} items={mine.map(c => ({ id: c.id, name: c.name }))} shown={6} logos={logos}
          whole={sheet.then ? undefined : 'Без клиента'} value={client?.id} empty="За вами пока нет клиентов" onPick={choose} onClose={close} />
      )}
      {sheet?.type === 'plus' && <PlusSheet client={client} onShots={addShots} onMode={m => { setMode(m); close(); setTimeout(() => field.current?.focus(), 60) }} onMemory={() => setSheet({ type: 'memory' })} onClose={close} />}
      {sheet?.type === 'history' && (
        <History clients={clients || []} logos={logos} admin={admin} me={profile?.id} current={chat?.id} flash={flash} onClose={close} onGone={() => navigate('/chat')}
          onOpen={x => navigate(`/chat/${x}`)}
          onOld={async r => { const seed = await openOldScript(r); if (seed) navigate('/chat/new', { state: { seed, clientId: r.client_id } }); else flash('Сценарий не открылся') }} />
      )}
      {sheet?.type === 'memory' && <Memory client={client} flash={flash} onDigest={(title, note) => setSheet({ type: 'digest', title, note })} onClose={close} />}
      {sheet?.type === 'digest' && <Digest title={sheet.title} note={sheet.note} onAsk={sheet.ask ? () => { close(); quick('trends') } : null} onClose={close} />}
      {sheet?.type === 'gaps' && <Gaps name={sheet.name} data={sheet.data} onSave={saveGaps} onClose={close} />}
      {sheet?.type === 'idea' && (
        <IdeaSheet idea={sheet.idea} onClose={close}
          onScript={() => { close(); send(`Напиши сценарий по идее «${sheet.idea.title}»`) }}
          onText={() => { close(); send(`Напиши подпись по идее «${sheet.idea.title}»`) }}
          onImage={() => { close(); send(`Нарисуй обложку к идее «${sheet.idea.title}»`) }}
          onPlan={canWork ? async () => { close(); planned({ title: sheet.idea.title, type: sheet.idea.format, date: sheet.idea.date, notes: ideaNotes(sheet.idea) }) } : null} />
      )}
      {view && <Viewer {...view} onClose={unview} onSave={() => save(view.src, view.title)} onEdit={busy ? null : () => edit(view.mine ? view.title : '')} />}
      <Note text={toast} />
    </div>
  )
}

function Mine({ m, shots, name, look }) {
  const pics = m.local?.length ? m.local : (m.meta?.images || []).map(p => shots[p] || null)
  return (
    <div className={`me${m.local ? ' sent' : ''}`} data-id={m.id}>
      {name && <small>{name}</small>}
      {pics.length > 0 && <div className="pics">{pics.map((p, i) => (p ? <button key={i} aria-label="Открыть снимок" onClick={() => look({ src: p, title: 'Снимок' })}><img src={p} alt="" /></button> : <span key={i} />))}</div>}
      {m.content && <p>{m.content}</p>}
    </div>
  )
}

/* Поле растёт вместе с текстом, но не больше шести строк. */
const Field = forwardRef(function Field({ value, onChange, onSend, placeholder }, ref) {
  const size = useCallback(el => { if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 152) + 'px' } }, [])
  useLayoutEffect(() => { size(ref.current) }, [value, placeholder, ref, size])
  // На компьютере Enter отправляет, на телефоне переносит строку.
  const wide = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches
  return (
    <textarea ref={ref} rows={1} aria-label="Сообщение помощнику" value={value} placeholder={placeholder} maxLength={8000}
      onChange={e => onChange(e.target.value)}
      onKeyDown={e => { if (wide && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend() } }} />
  )
})
