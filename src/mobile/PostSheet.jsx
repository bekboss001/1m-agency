// Пост в шторке: стадия меняется одним нажатием, здесь же текст сценария, ссылка
// на публикацию, правка и удаление. Общая для контент-плана и карточки клиента.

import { useEffect, useState } from 'react'
import { ExternalLink, ChevronRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { logAction } from '../lib/auditLog'
import { dowOf } from '../lib/staffKpi'
import HomeSheet from './HomeSheet'
import { FLOW, STATUS, TYPE, DOW_FULL, dayMonth } from './words'

/** Новая стадия поста в базе. Возвращает текст ошибки или null. */
export async function saveStatus(post, status) {
  const { data, error } = await supabase.from('posts')
    .update({ status, ...(status === 'published' ? { published_at: new Date().toISOString() } : {}) })
    .eq('id', post.id).select('id')
  if (error || !data?.length) return error?.message || 'база не разрешила'
  logAction(supabase, 'status_changed', 'post', post.title, { status })
  return null
}

export default function PostSheet({ post, client, onStatus, onEdit, onRemove, onClose }) {
  const [notes, setNotes] = useState(null)
  const [sure, setSure] = useState(false)
  useEffect(() => {
    let on = true
    supabase.from('posts').select('notes').eq('id', post.id).single().then(({ data }) => { if (on) setNotes(data?.notes || null) })
    return () => { on = false }
  }, [post.id])

  return (
    <HomeSheet title={post.title || 'Без темы'} onClose={onClose} cross>
      <p className="nh-lead">{[client?.name, TYPE[post.post_type] || 'Пост', `${DOW_FULL[dowOf(post.publish_date)].toLowerCase()}, ${dayMonth(post.publish_date)}`].filter(Boolean).join(', ')}</p>
      <h3>Стадия</h3>
      <div className="nh-crew">
        {FLOW.map(s => <button key={s} aria-pressed={post.status === s} onClick={() => post.status !== s && onStatus(s)}>{STATUS[s]}</button>)}
      </div>
      {notes && <><h3>Сценарий и заметки</h3><pre className="nh-text">{notes}</pre></>}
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
