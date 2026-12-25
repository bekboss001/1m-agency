// Колокольчик рядом с аватаром и окно «Что нового» на главной.
//
// Что в списке, решают bell.js и patchNotes.js. Окно открывается само один раз:
// после заставки и только если на экране ничего не открыто.

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellRing, ChevronRight, Home, Sparkles, FileText, Camera, DoorOpen, Palette, QrCode, Clock, BarChart3, UserPlus, Calendar, Gift } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { usePush } from '../lib/usePush'
import { useTheme } from '../lib/ThemeContext'
import { addDaysIso } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import Logo from '../components/Logo'
import HomeSheet from './HomeSheet'
import Notifications from './Notifications'
import { SKINS } from './HomeThemes'
import { Note } from './Screen'
import { toBody, useToast } from './ui'
import { bellItems, readSeen, addSeen, unread } from './bell'
import { notesFor, missed } from './patchNotes'
import { dayMonth } from './words'
import './home.css'

const ICON = { home: Home, spark: Sparkles, file: FileText, camera: Camera, door: DoorOpen, palette: Palette, qr: QrCode, clock: Clock, bell: Bell, chart: BarChart3, user: UserPlus, calendar: Calendar }
const Icon = ({ name }) => { const I = ICON[name] || Gift; return <I size={21} strokeWidth={1.6} /> }

// Окно показываем одно за запуск, даже если описаний накопилось несколько.
let popped = false

/** Дата начала в офисе нужна всем, заявки и посты на проверке — владельцу. */
function useExtra(profile, admin) {
  const [x, setX] = useState(null)
  useEffect(() => {
    if (!profile) return
    let alive = true
    const load = async () => {
      const [r, a, b] = await Promise.all([
        supabase.from('office_rules').select('starts_on, start_time, days').maybeSingle(),
        ...(admin ? [supabase.from('profiles').select('id, full_name, email').eq('is_approved', false).order('created_at', { ascending: false }),
          supabase.from('posts').select('id, client_id').eq('status', 'review').gte('publish_date', addDaysIso(todayIso(), -31))] : []),
      ])
      if (alive) setX({ rules: r.data || null, ...(admin && { pending: a.data || [], review: b.data || [] }) })
    }
    load()
    const onShow = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onShow)
    return () => { alive = false; document.removeEventListener('visibilitychange', onShow) }
  }, [profile, admin])
  return x
}

/** act — что главная открывает сама: { themes, week }. */
export default function HomeBell({ profile, can, d, minutes, act }) {
  const navigate = useNavigate()
  const uid = profile?.id
  const admin = profile?.role === 'admin'
  const extra = useExtra(profile, admin)
  const [seen, setSeen] = useState(new Set())
  const [open, setOpen] = useState(null) // { list, fresh } | { push } | { note }
  const close = useCallback(() => setOpen(null), [])
  useEffect(() => { if (uid) setSeen(readSeen(uid)) }, [uid])

  const notes = useMemo(() => (extra ? notesFor({ admin, can, rules: extra.rules }) : []), [extra, admin]) // eslint-disable-line react-hooks/exhaustive-deps
  const items = extra ? bellItems({ d, admin, can, minutes, ...extra }) : []
  const isNew = n => !seen.has(n.key) && missed(n, profile?.created_at)
  const count = items.filter(i => unread(i, seen)).length + notes.filter(isNew).length

  // Самое старое из непрочитанного: рассказываем по порядку.
  const next = uid ? [...notes].reverse().find(n => !readSeen(uid).has(n.key) && missed(n, profile.created_at)) : null
  const nextKey = next?.key
  useEffect(() => {
    if (!nextKey || popped) return
    const id = setInterval(() => {
      const splash = document.getElementById('splash')
      if (popped || (splash && !splash.hidden) || document.querySelector('.nh-over')) return
      popped = true
      setOpen({ note: nextKey })
    }, 500)
    return () => clearInterval(id)
  }, [nextKey])

  const go = x => {
    setOpen(null)
    if (x.act) act[x.act]()
    else if (x.to) navigate(x.to)
  }
  const show = () => {
    const keys = [...items.flatMap(i => i.keys), ...notes.map(n => n.key)]
    setOpen({ list: true, fresh: seen })
    setSeen(addSeen(uid, keys))
  }
  const closeNote = useCallback(() => { setSeen(addSeen(uid, [open?.note])); setOpen(null) }, [uid, open])
  const note = open?.note && notes.find(n => n.key === open.note)

  return (
    <>
      <button className="nh-look" aria-label={count ? `Уведомления, новых: ${count}` : 'Уведомления'} onClick={show} disabled={!uid}>
        <Bell size={20} strokeWidth={1.6} />
        {count > 0 && <em className="nh-count">{count > 9 ? '9+' : count}</em>}
      </button>
      {open?.list && <BellSheet items={items} notes={notes} fresh={open.fresh} joined={profile.created_at} go={go} onClose={close}
        onNote={n => setOpen({ note: n.key })} onPush={() => setOpen({ push: true })} />}
      {open?.push && <PushSheet onClose={close} />}
      {note && <WhatsNew note={note} go={x => { setSeen(addSeen(uid, [note.key])); go(x) }} onClose={closeNote} />}
    </>
  )
}

function BellSheet({ items, notes, fresh, joined, go, onNote, onPush, onClose }) {
  const push = usePush()
  const row = (key, icon, title, text, isNew, onClick) => {
    const Tag = onClick ? 'button' : 'div'
    return (
      <Tag key={key} onClick={onClick}>
        {icon}
        <span className="txt"><strong>{title}</strong>{text && <span>{text}</span>}</span>
        {isNew && <i className="nh-fresh" role="img" aria-label="Новое" />}
        {onClick && <ChevronRight className="go" size={18} strokeWidth={1.7} />}
      </Tag>
    )
  }
  return (
    <HomeSheet title="Уведомления" onClose={onClose} cross>
      <div className="nh-lines nh-bell">
        {items.length === 0 && <p>Сейчас ничего срочного.</p>}
        {items.map(i => row(i.id, <Icon name={i.icon} />, i.title, i.text, unread(i, fresh), i.to || i.act ? () => go(i) : null))}
      </div>
      <h3>Приложение</h3>
      <div className="nh-lines nh-bell">
        {notes.map(n => row(n.key, <Gift size={21} strokeWidth={1.6} />, n.title, `Что нового, ${dayMonth(n.date)}`, !fresh.has(n.key) && missed(n, joined), () => onNote(n)))}
        {row('push', <BellRing size={21} strokeWidth={1.6} />, 'Присылать на телефон', push.loading ? 'Проверяем' : push.on ? 'Включено' : 'Выключено', false, onPush)}
      </div>
    </HomeSheet>
  )
}

function PushSheet({ onClose }) {
  const push = usePush()
  const [toast, flash] = useToast()
  return (
    <HomeSheet title="Присылать на телефон" onClose={onClose} cross>
      <Notifications push={push} flash={flash} />
      <Note text={toast} />
    </HomeSheet>
  )
}

function WhatsNew({ note, go, onClose }) {
  const { skin } = useTheme()
  const changed = note.items.filter(x => x.changed)
  const added = note.items.filter(x => !x.changed)
  useEffect(() => {
    const prev = document.body.style.overflow
    const onKey = e => { if (e.key === 'Escape') onClose() }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [onClose])
  return toBody(
    <div className="nh-over mid" onClick={onClose}>
      <div className="nh-sheet nh-pop" role="dialog" aria-modal="true" aria-label={note.title} onClick={e => e.stopPropagation()}>
        <div className="pic"><img src={SKINS[skin].bg} alt="" /><Logo /></div>
        <div className="body">
          <h2>{note.title}</h2>
          {[['Появилось', added], ['Поменялось', changed]].map(([name, items]) => items.length > 0 && (
            <section key={name}>
              {changed.length > 0 && <h3>{name}</h3>}
              <div className="nh-lines nh-bell">
                {items.map(x => {
                  const Tag = x.to || x.act ? 'button' : 'div'
                  return (
                    <Tag key={x.title} onClick={x.to || x.act ? () => go(x) : undefined}>
                      <Icon name={x.icon} />
                      <span className="txt"><strong>{x.title}</strong><span>{x.text}</span></span>
                      {(x.to || x.act) && <ChevronRight className="go" size={18} strokeWidth={1.7} />}
                    </Tag>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
        <button className="nh-cta" onClick={onClose}>Понятно</button>
      </div>
    </div>,
  )
}
