// Новый пост или правка: клиент, тема, формат, день и как снимать. Дни показаны неделей с
// числом постов клиента, поэтому видно, где пусто.

import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { today as todayIso } from '../lib/tz'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { requiredDays } from '../lib/postDays'
import HomeSheet from './HomeSheet'
import ClientPicker from './ClientPicker'
import { Avatar } from './Screen'
import Week from './Week'
import { TYPE, DOW, DOW_FULL, dayMonth, nPosts } from './words'

const TYPES = ['reels', 'carousel', 'post', 'stories']
const SHOWN = 5

export default function PostForm({ post, clientId, day, clients, logos, onSave, onClose }) {
  const today = todayIso()
  const [form, setForm] = useState(() => (post
    ? { client_id: post.client_id, title: post.title || '', post_type: post.post_type || 'reels', publish_date: post.publish_date, notes: post.notes }
    : { client_id: clientId || '', title: '', post_type: 'reels', publish_date: day || today, notes: '' }))
  const [choosing, setChoosing] = useState(!post && !clientId)
  const [near, setNear] = useState([])
  const [state, setState] = useState({ busy: false, error: null })
  const set = patch => setForm(f => ({ ...f, ...patch }))

  // Из карточки клиента пост приходит без описания: дочитываем, чтобы не затереть.
  useEffect(() => {
    if (!post || post.notes !== undefined) return
    let on = true
    supabase.from('posts').select('notes').eq('id', post.id).single().then(({ data }) => { if (on && data) setForm(f => ({ ...f, notes: f.notes ?? (data.notes || '') })) })
    return () => { on = false }
  }, [post])

  useEffect(() => {
    if (!form.client_id) return
    let on = true
    supabase.from('posts').select('id, publish_date').eq('client_id', form.client_id)
      .gte('publish_date', addDaysIso(today, -31)).lte('publish_date', addDaysIso(today, 92))
      .then(({ data }) => { if (on) setNear((data || []).filter(p => p.id !== post?.id)) })
    return () => { on = false }
  }, [form.client_id, today, post?.id])

  if (choosing) {
    return (
      <ClientPicker title="Для кого пост" items={clients.map(c => ({ id: c.id, name: c.name }))} shown={clients.length <= SHOWN + 2 ? SHOWN + 2 : SHOWN} logos={logos}
        empty="За вами пока не закреплён ни один клиент" onClose={onClose} onPick={id => { set({ client_id: id }); setChoosing(false) }} />
    )
  }

  const client = clients.find(c => c.id === form.client_id)
  async function submit(e) {
    e.preventDefault()
    setState({ busy: true, error: null })
    // notes без значения — описание ещё не дочитано, и писать его нельзя.
    const { notes, ...rest } = form
    const error = await onSave(post, { ...rest, title: form.title.trim(), ...(notes !== undefined && { notes: notes?.trim() || null }) })
    if (error) setState({ busy: false, error })
  }

  return (
    <HomeSheet title={post ? 'Изменить пост' : 'Новый пост'} onClose={onClose} cross>
      <form onSubmit={submit}>
        <button type="button" className="nh-pick" onClick={() => setChoosing(true)}>
          <Avatar name={client?.name} src={logos[form.client_id]} />
          <span className="txt"><strong>{client?.name || 'Выберите клиента'}</strong>{client && <span>{client.package === 'tiktok' ? 'Каждый день, кроме среды' : `Выкладка: ${requiredDays(client).map(d => DOW[d]).join(', ')}`}</span>}</span>
          <small>Сменить</small>
        </button>

        <h3>О чём</h3>
        <input className="nh-in" aria-label="О чём пост" value={form.title} onChange={e => set({ title: e.target.value })} placeholder="Тема поста" />

        <h3>Формат</h3>
        <div className="nh-crew">
          {TYPES.map(t => <button key={t} type="button" aria-pressed={form.post_type === t} onClick={() => set({ post_type: t })}>{TYPE[t]}</button>)}
        </div>

        <h3>Когда выходит</h3>
        <div className="nh-cal">
          <Week picked={form.publish_date} today={today} unit={nPosts} countOf={iso => near.filter(p => p.publish_date === iso).length}
            onPick={iso => set({ publish_date: iso })} title={`${DOW_FULL[dowOf(form.publish_date)]}, ${dayMonth(form.publish_date)}`} />
        </div>

        <h3>Как снимать</h3>
        <textarea className="nh-in" aria-label="Как снимать и хук" rows={4} disabled={form.notes === undefined} value={form.notes || ''} onChange={e => set({ notes: e.target.value })} placeholder="Что в кадре и первая фраза. Вопрос клиенту пишите в [скобках]" />

        {state.error && <p className="nh-busy" role="alert">Не удалось сохранить: {state.error}</p>}
        <button className="nh-cta" disabled={state.busy || !form.client_id || !form.title.trim()}>{state.busy ? 'Сохраняем' : post ? 'Сохранить' : 'Добавить пост'}</button>
      </form>
    </HomeSheet>
  )
}
