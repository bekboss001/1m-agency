// Пост в шторке: стадия меняется одним нажатием, здесь же как снимать, вопросы к
// клиенту, сценарий с помощником, ссылка на публикацию, правка и удаление. Общая для контент-плана и карточки клиента.

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExternalLink, ChevronRight, Clapperboard, MessageCircleQuestion } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { logAction } from '../lib/auditLog'
import { dowOf } from '../lib/staffKpi'
import { asksOf, splitAsks } from '../lib/planItems'
import HomeSheet from './HomeSheet'
import { FLOW, STATUS, TYPE, DOW_FULL, dayMonth, nAsks } from './words'

/** Новая стадия поста в базе. Возвращает текст ошибки или null. */
export async function saveStatus(post, status) {
  const { data, error } = await supabase.from('posts')
    .update({ status, ...(status === 'published' ? { published_at: new Date().toISOString() } : {}) })
    .eq('id', post.id).select('id')
  if (error || !data?.length) return error?.message || 'база не разрешила'
  logAction(supabase, 'status_changed', 'post', post.title, { status })
  return null
}

/** onAsk(post) — открыть вопросы к клиенту; без него кнопки нет. */
export default function PostSheet({ post, client, onStatus, onEdit, onRemove, onAsk, onClose }) {
  const navigate = useNavigate()
  const [notes, setNotes] = useState(null)
  const [sure, setSure] = useState(false)
  useEffect(() => {
    let on = true
    supabase.from('posts').select('notes').eq('id', post.id).single().then(({ data }) => { if (on) setNotes(data?.notes || null) })
    return () => { on = false }
  }, [post.id])

  const asks = asksOf(notes).length
  const draft = [`Тема: ${post.title}.`, notes].filter(Boolean).join('\n')

  return (
    <HomeSheet title={post.title || 'Без темы'} onClose={onClose} cross>
      <p className="nh-lead">{[client?.name, TYPE[post.post_type] || 'Пост', `${DOW_FULL[dowOf(post.publish_date)].toLowerCase()}, ${dayMonth(post.publish_date)}`].filter(Boolean).join(', ')}</p>
      <h3>Стадия</h3>
      <div className="nh-crew">
        {FLOW.map(s => <button key={s} aria-pressed={post.status === s} onClick={() => post.status !== s && onStatus(s)}>{STATUS[s]}</button>)}
      </div>
      {notes && <><h3>Как снимать</h3><pre className="nh-text">{splitAsks(notes).map((p, i) => (p.ask ? <mark key={i}>{p.text}</mark> : p.text))}</pre></>}
      {(asks > 0 && onAsk || post.status !== 'published') && (
        <div className="nh-rows">
          {asks > 0 && onAsk && <button className="nh-row" onClick={() => onAsk({ ...post, notes })}><MessageCircleQuestion size={20} strokeWidth={1.6} /><span className="txt"><strong>Уточнить у клиента</strong><span>{nAsks(asks)}</span></span><ChevronRight size={16} strokeWidth={1.8} /></button>}
          {post.status !== 'published' && <button className="nh-row" onClick={() => navigate(`/chat?client=${post.client_id}&do=script`, { state: { draft } })}><Clapperboard size={20} strokeWidth={1.6} /><span className="txt"><strong>Написать сценарий</strong><span>Тема и описание перейдут к помощнику</span></span><ChevronRight size={16} strokeWidth={1.8} /></button>}
        </div>
      )}
      {post.ig_permalink && (
        <a className="nh-row nh-link" href={post.ig_permalink} target="_blank" rel="noreferrer">
          <ExternalLink size={20} strokeWidth={1.6} /><span className="txt"><strong>Открыть в Instagram</strong>{post.off_plan && <span>Вышел вне плана</span>}</span><ChevronRight size={16} strokeWidth={1.8} />
        </a>
      )}
      <button className="nh-cta" onClick={onEdit}>Изменить пост</button>
      <button className="nh-kill" onClick={() => (sure ? onRemove() : setSure(true))}>{sure ? 'Точно удалить?' : 'Удалить'}</button>
    </HomeSheet>
  )
}
