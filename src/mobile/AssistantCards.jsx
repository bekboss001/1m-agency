// Карточки помощника: сценарий, текст, идеи. Готовое для работы, с кнопками.

import { useState } from 'react'
import { Copy, FileText, Camera, Check, ChevronDown, ChevronRight, PencilLine } from 'lucide-react'
import { mmss, plain, splitGaps, gapsOf, scriptText, ideaText } from '../lib/assistant'
import { plural, TYPE } from './words'

export const Marked = ({ text }) => splitGaps(text).map((p, i) => (p.gap ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))
const list = x => (Array.isArray(x) ? x.filter(Boolean) : [])

/* Кнопка один раз отработала — галочка: второй раз тот же пост в план не нужен. */
function Act({ icon: Icon, label, done, run }) {
  const [state, setState] = useState(null)
  return (
    <button disabled={state === 'wait' || (done && state === 'ok')} onClick={async () => { setState('wait'); setState((await run()) ? 'ok' : null) }}>
      {state === 'ok' && done ? <Check size={17} strokeWidth={2} /> : <Icon size={17} strokeWidth={1.7} />}{state === 'ok' && done ? done : label}
    </button>
  )
}

/**
 * @param draft  карточка ещё пишется: кнопок нет
 * @param old    ниже в разговоре есть такая же карточка новее: показываем строкой
 * @param on     { copy, plan, shoot, gaps, idea }; plan и shoot нет без клиента
 */
export default function Card({ name, data, draft, old, on }) {
  const [open, setOpen] = useState(false)
  if (!data) return null
  if (old && !open) {
    return (
      <button className="nh-card as-old" onClick={() => setOpen(true)}>
        <span className="txt"><strong>{data.title}</strong><span>Развернуть</span></span><ChevronDown size={17} strokeWidth={1.7} />
      </button>
    )
  }
  const Body = { script: Script, text: Text, ideas: Ideas }[name]
  return Body ? <section className="nh-card as-card" aria-busy={draft || undefined}><Body data={data} draft={draft} on={on} /></section> : null
}

const Head = ({ title, hint }) => <header><strong>{title || 'Пишем'}</strong>{hint && <span>{hint}</span>}</header>
const Tip = ({ text }) => (text ? <p className="tip">{plain(text)}</p> : null)
const Ask = ({ name, data, on }) => {
  const n = gapsOf(name, data).length
  return n > 0 ? <button className="ask" onClick={() => on.gaps(name, data)}><PencilLine size={16} strokeWidth={1.7} />Дописать {n} {plural(n, 'уточнение', 'уточнения', 'уточнений')}</button> : null
}

function Script({ data, draft, on }) {
  const lines = list(data.lines)
  const sec = lines[lines.length - 1]?.to
  return (
    <>
      <Head title={data.title} hint={[TYPE[data.format], sec > 0 && !draft && `${Math.round(sec)} сек`].filter(Boolean).join(', ')} />
      {lines.map((l, i) => (
        <div key={i} className="say">
          <div><b>{l.role}</b>{l.to > 0 && <span>{mmss(l.from)}–{mmss(l.to)}</span>}</div>
          <p><Marked text={l.text} /></p>
        </div>
      ))}
      {!draft && <><Ask name="script" data={data} on={on} /><Tip text={data.note} />
        <footer>
          <Act icon={Copy} label="Копировать" run={() => on.copy(scriptText(data))} />
          {on.plan && <Act icon={FileText} label="В план" done="В плане" run={() => on.plan({ title: data.title, type: data.format, notes: scriptText(data) })} />}
          {on.shoot && <Act icon={Camera} label="В съёмку" done="В съёмках" run={() => on.shoot(scriptText(data))} />}
        </footer></>}
    </>
  )
}

function Text({ data, draft, on }) {
  const all = list(data.variants)
  const [pick, setPick] = useState(0)
  const at = draft ? all.length - 1 : Math.min(pick, all.length - 1)
  const v = all[at]
  return (
    <>
      <Head title={data.title} hint={!draft && all.length > 1 && `${all.length} ${plural(all.length, 'вариант', 'варианта', 'вариантов')}`} />
      {all.length > 1 && (
        <div className="as-pick">{all.map((x, i) => <button key={i} aria-pressed={i === at} disabled={draft} onClick={() => setPick(i)}>{x.label || `Вариант ${i + 1}`}</button>)}</div>
      )}
      {v && <p className="copy"><Marked text={v.text} /></p>}
      {!draft && v && <>{gapsOf('text', { variants: [v] }).length > 0 && <Ask name="text" data={data} on={on} />}<Tip text={data.note} />
        <footer>
          <Act icon={Copy} label="Копировать" run={() => on.copy(plain(v.text))} />
          {on.plan && <Act key={at} icon={FileText} label="В план" done="В плане" run={() => on.plan({ title: data.title, type: 'post', notes: plain(v.text) })} />}
        </footer></>}
    </>
  )
}

function Ideas({ data, draft, on }) {
  return (
    <>
      <Head title={data.title} />
      {list(data.items).map((x, i) => (
        <button key={i} className="idea" disabled={draft} onClick={() => on.idea(x)}>
          <span><strong>{x.title}</strong>{x.hook && <em>«{plain(x.hook).replace(/^[«"]|[»"]$/g, '')}»</em>}<small>{[TYPE[x.format], x.why].filter(Boolean).join('. ')}</small></span>
          {!draft && <ChevronRight size={17} strokeWidth={1.7} />}
        </button>
      ))}
      {!draft && <><Tip text={data.note} /><footer><Act icon={Copy} label="Копировать всё" run={() => on.copy(data.items.map((x, i) => `${i + 1}. ${plain(ideaText(x))}`).join('\n\n'))} /></footer></>}
    </>
  )
}
