// «Уточнить у клиента»: всё, что в КП стоит в [скобках], одним списком.
//
// Список копируется одним сообщением для клиента, а ответы встают в пост на
// место вопросов: искать их потом в переписке не нужно.

import { useState } from 'react'
import { Copy } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { asksOf, answerAsks } from '../lib/planItems'
import HomeSheet from './HomeSheet'
import { dayMonth } from './words'

/** «такой вопрос» → «Такой вопрос?» */
const say = q => `${q[0].toUpperCase()}${q.slice(1)}${/[?!.]$/.test(q) ? '' : '?'}`
const letter = posts => ['Здравствуйте! Чтобы подготовить публикации, подскажите, пожалуйста:', ...posts.flatMap(p => asksOf(p.notes).map(q => ({ p, q })))
  .map(({ p, q }, i) => `${i + 1}. ${say(q)} (публикация «${p.title}», ${dayMonth(p.publish_date)})`)].join('\n')

export default function PostAsks({ posts, flash, onSaved, onClose }) {
  const [answers, setAnswers] = useState({}) // { [post.id]: { вопрос: ответ } }
  const [state, setState] = useState({ busy: false, error: null })
  const written = posts.filter(p => Object.values(answers[p.id] || {}).some(a => a.trim()))

  const copy = async () => {
    try { await navigator.clipboard.writeText(letter(posts)); flash('Скопировано, можно отправлять клиенту') } catch { flash('Не получилось скопировать') }
  }
  async function submit(e) {
    e.preventDefault()
    setState({ busy: true, error: null })
    const done = await Promise.all(written.map(async p => {
      const notes = answerAsks(p.notes, answers[p.id])
      const { data, error } = await supabase.from('posts').update({ notes }).eq('id', p.id).select('id')
      return !error && data?.length ? { id: p.id, notes } : null
    }))
    onSaved(done.filter(Boolean))
    if (done.includes(null)) { setState({ busy: false, error: 'Часть ответов не сохранилась. Нажмите ещё раз.' }); return }
    flash('Ответы сохранены')
    onClose()
  }

  return (
    <HomeSheet title="Уточнить у клиента" onClose={onClose} cross>
      <p className="nh-lead">Скопируйте вопросы одним сообщением. Ответы впишите сюда, они встанут в пост.</p>
      <button className="nh-row nh-link" onClick={copy}><Copy size={19} strokeWidth={1.6} /><span className="txt"><strong>Скопировать вопросы</strong></span></button>
      <form onSubmit={submit} className="nh-asks">
        {posts.map(p => (
          <section key={p.id}>
            <h3>{dayMonth(p.publish_date)}, {p.title}</h3>
            {asksOf(p.notes).map(q => (
              <label key={q}>
                <span>{say(q)}</span>
                <input className="nh-in" value={answers[p.id]?.[q] || ''} placeholder="Ответ клиента" enterKeyHint="next"
                  onChange={e => setAnswers(a => ({ ...a, [p.id]: { ...a[p.id], [q]: e.target.value } }))} />
              </label>
            ))}
          </section>
        ))}
        {state.error && <p className="nh-busy" role="alert">{state.error}</p>}
        <button className="nh-cta" disabled={state.busy || !written.length}>{state.busy ? 'Сохраняем' : 'Сохранить ответы'}</button>
      </form>
    </HomeSheet>
  )
}
