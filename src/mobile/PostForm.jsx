// Новый пост или правка: клиент, тема, формат и день. Дни показаны неделей с
// числом постов клиента, поэтому видно, где пусто.

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { today as todayIso } from '../lib/tz'
import { duties } from '../lib/packages'
import { addDaysIso, dowOf } from '../lib/staffKpi'
import { requiredDays } from '../lib/postDays'
import HomeSheet from './HomeSheet'
import ClientPicker from './ClientPicker'
import { Avatar } from './Screen'
import Week from './Week'
import { TYPE, DOW, DOW_FULL, dayMonth, nPosts } from './words'

const TYPES = ['reels', 'carousel', 'post', 'stories']
const SHOWN = 5

export default function PostForm({ post, clientId, day, clients, emp, logos, onSave, onClose }) {
  const today = todayIso()
  const [form, setForm] = useState(() => (post
    ? { client_id: post.client_id, title: post.title || '', post_type: post.post_type || 'reels', publish_date: post.publish_date }
    : { client_id: clientId || '', title: '', post_type: 'reels', publish_date: day || today }))
  const [choosing, setChoosing] = useState(!post && !clientId)
  const [near, setNear] = useState([])
  const [state, setState] = useState({ busy: false, error: null })
  const set = patch => setForm(f => ({ ...f, ...patch }))

  useEffect(() => {
    if (!form.client_id) return
    let on = true
    supabase.from('posts').select('id, publish_date').eq('client_id', form.client_id)
      .gte('publish_date', addDaysIso(today, -31)).lte('publish_date', addDaysIso(today, 92))
      .then(({ data }) => { if (on) setNear((data || []).filter(p => p.id !== post?.id)) })
    return () => { on = false }
  }, [form.client_id, today, post?.id])

  const items = useMemo(() => {
    const own = c => Boolean(emp) && duties(c, emp).any
    return [...clients].sort((a, b) => own(b) - own(a)).map(c => ({ id: c.id, name: c.name, own: own(c) }))
  }, [clients, emp])

  if (choosing) {
    return (
      <ClientPicker title="Для кого пост" items={items} shown={Math.min(items.filter(x => x.own).length || SHOWN, SHOWN + 2)} logos={logos}
        empty="Клиенты ещё загружаются" onClose={onClose} onPick={id => { set({ client_id: id }); setChoosing(false) }} />
    )
  }

  const client = clients.find(c => c.id === form.client_id)
  async function submit(e) {
    e.preventDefault()
    setState({ busy: true, error: null })
    const error = await onSave(post, { ...form, title: form.title.trim() })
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

        {state.error && <p className="nh-busy" role="alert">Не удалось сохранить: {state.error}</p>}
        <button className="nh-cta" disabled={state.busy || !form.client_id || !form.title.trim()}>{state.busy ? 'Сохраняем' : post ? 'Сохранить' : 'Добавить пост'}</button>
      </form>
    </HomeSheet>
  )
}
