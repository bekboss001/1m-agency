// Карточки помощника: сценарий, текст, идеи. Готовое для работы, с кнопками.

import { useState } from 'react'
import { Copy, FileText, Camera, Check, ChevronDown, ChevronRight, PencilLine } from 'lucide-react'
import { mmss, plain, splitGaps, gapsOf, scriptText, ideaText } from '../lib/assistant'
import { plural, TYPE } from './words'

export const Marked = ({ text }) => splitGaps(text).map((p, i) => (p.gap ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))
/* Текст, который пишется: каждое новое слово проявляется. Слова подальше от конца
   уже проявились и становятся обычным текстом. */
export function Flow({ text, live }) {
  if (!live) return <Marked text={text} />
  const words = splitGaps(text).flatMap(p => (p.gap ? [p] : (p.text.match(/\s*\S+|\s+$/g) || []).map(t => ({ text: t }))))
  const old = words.length - 36
  return words.map((w, i) => (w.gap ? <mark key={i} className="w">{w.text}</mark> : i < old ? w.text : <span key={i} className="w">{w.text}</span>))
}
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
 * @param fresh  её писали при нас: кнопки выезжают
 * @param old    ниже в разговоре есть такая же карточка новее: показываем строкой
 * @param on     { copy, plan, shoot, gaps, idea }; plan и shoot нет без клиента
 */
export default function Card({ name, data, draft, fresh, old, on }) {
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
  return Body ? <section className={`nh-card as-card${fresh ? ' fresh' : ''}`} aria-busy={draft || undefined}><Body data={data} draft={draft} on={on} /></section> : null
}

// Место под вторую строку есть сразу, иначе, появившись, она сдвинет весь текст.
const Head = ({ title, hint, draft, one }) => <header><strong>{title ? <Flow text={title} live={draft} /> : '\u00a0'}</strong>{(hint || (draft && !one)) && <span>{hint || '\u00a0'}</span>}</header>
const Tail = ({ children }) => <div className="tail"><div>{children}</div></div>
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
      <Head title={data.title} draft={draft} hint={[TYPE[data.format], sec > 0 && !draft && `${Math.round(sec)} сек`].filter(Boolean).join(', ')} />
      {lines.map((l, i) => (
        <div key={i} className="say">
          <div><b>{l.role}</b>{l.to > 0 && <span>{mmss(l.from)}–{mmss(l.to)}</span>}</div>
          <p><Flow text={l.text} live={draft} /></p>
        </div>
      ))}
      {!draft && <Tail><Ask name="script" data={data} on={on} /><Tip text={data.note} />
        <footer>
          <Act icon={Copy} label="Копировать" run={() => on.copy(scriptText(data))} />
          {on.plan && <Act icon={FileText} label="В план" done="В плане" run={() => on.plan({ title: data.title, type: data.format, notes: scriptText(data) })} />}
          {on.shoot && <Act icon={Camera} label="В съёмку" done="В съёмках" run={() => on.shoot(scriptText(data))} />}
        </footer></Tail>}
    </>
  )
}

function Text({ data, draft, on }) {
  const all = list(data.variants)
  const [pick, setPick] = useState(0)
  const at = Math.max(0, Math.min(pick, all.length - 1))
  const v = all[at]
  return (
    <>
      <Head title={data.title} draft={draft} hint={!draft && `${all.length} ${plural(all.length, 'вариант', 'варианта', 'вариантов')}`} />
      {all.length > 0 && (
        <div className="as-pick">{all.map((x, i) => <button key={i} aria-pressed={i === at} onClick={() => setPick(i)}>{x.label || `Вариант ${i + 1}`}</button>)}</div>
      )}
      {v && <p className="copy"><Flow key={at} text={v.text} live={draft} /></p>}
      {!draft && v && <Tail>{gapsOf('text', { variants: [v] }).length > 0 && <Ask name="text" data={data} on={on} />}<Tip text={data.note} />
        <footer>
          <Act icon={Copy} label="Копировать" run={() => on.copy(plain(v.text))} />
          {on.plan && <Act key={at} icon={FileText} label="В план" done="В плане" run={() => on.plan({ title: data.title, type: 'post', notes: plain(v.text) })} />}
        </footer></Tail>}
    </>
  )
}

function Ideas({ data, draft, on }) {
  return (
    <>
      <Head title={data.title} draft={draft} one />
      {list(data.items).map((x, i) => (
        <button key={i} className="idea" disabled={draft} onClick={() => on.idea(x)}>
          <span><strong><Flow text={x.title} live={draft} /></strong>{x.hook && <em><Flow text={`«${plain(x.hook).replace(/^[«"]|[»"]$/g, '')}${draft ? '' : '»'}`} live={draft} /></em>}{(x.why || !draft) && <small><Flow text={[TYPE[x.format], x.why].filter(Boolean).join('. ')} live={draft} /></small>}</span>
          <ChevronRight size={17} strokeWidth={1.7} style={draft ? { visibility: 'hidden' } : undefined} />
        </button>
      ))}
      {!draft && <Tail><Tip text={data.note} /><footer><Act icon={Copy} label="Копировать всё" run={() => on.copy(data.items.map((x, i) => `${i + 1}. ${plain(ideaText(x))}`).join('\n\n'))} /></footer></Tail>}
    </>
  )
}
