// Разговор с помощником: прокрутка и ответ, который пишется на глазах.
//
// Прокрутка. Шапка и строка ввода стоят, едет только переписка между ними.
// Отправленный вопрос плавно встаёт наверх, ответ пишется под ним, и экран сам
// не двигается: под ответом лежит пустое место ровно до низа экрана и убывает
// вместе с тем, как ответ растёт. Длиннее экрана — появляется кнопка «вниз».
//
// Текст. Сервер присылает его кусками, большими и неровными. Показываем не то,
// что пришло, а своим темпом: чем больше накопилось, тем быстрее, но без рывков.

import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { ArrowDown, Check, Copy } from 'lucide-react'
import Card, { Flow } from './AssistantCards'
import { Sources } from './AssistantSheets'
import Logo from '../components/Logo'
import { partsOf, sizeOf, reveal, plain, clean } from '../lib/assistant'

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * @param pin { id, jump } — сообщение, которое встаёт наверх. jump: разговор
 *   только что открыли, показываем сразу и без пустого места под ним.
 */
export function Room({ pin, children }) {
  const room = useRef(null)
  const flow = useRef(null)
  const tail = useRef(null)
  const now = useRef({ pin: null, hold: false, follow: false, atEnd: true, top: 0, tall: 0, raf: 0 }).current
  const [down, setDown] = useState(false)

  const api = useRef(null)
  if (!api.current) {
    const measure = () => {
      const r = room.current, css = getComputedStyle(r)
      const top = parseFloat(css.paddingTop), bottom = parseFloat(css.paddingBottom)
      return { r, top, view: r.clientHeight - top - bottom, end: flow.current.offsetTop + flow.current.offsetHeight }
    }
    const pinned = () => {
      if (!now.pin) return null
      const own = flow.current.querySelector(`[data-id="${CSS.escape(now.pin.id)}"]`)
      return own || [...flow.current.querySelectorAll('.me')].pop() || null
    }
    // Вопрос на пол-экрана целиком наверху не нужен: ответа не будет видно.
    const start = (el, view) => el.offsetTop + Math.max(0, el.offsetHeight - view * 0.45)
    const fit = () => {
      const { view, end } = measure(), el = pinned()
      tail.current.style.height = (el && !now.pin.jump ? Math.max(0, view - (end - start(el, view))) : 0) + 'px'
    }
    const toPin = () => { const { top, view } = measure(), el = pinned(); return el ? start(el, view) - top : 0 }
    const toEnd = () => { const { top, view, end } = measure(); return end - top - view }
    const look = () => {
      const gap = toEnd() - room.current.scrollTop
      now.top = room.current.scrollTop
      now.atEnd = gap < 8
      if (gap > 140 && !now.raf) now.follow = false
      setDown(gap > 56)
    }
    const stop = () => { cancelAnimationFrame(now.raf); now.raf = 0 }
    // Своя плавная прокрутка: встроенная обрывается, когда меняется содержимое.
    const move = (to, ms) => {
      stop()
      const r = room.current, from = r.scrollTop, t0 = performance.now()
      if (calm()) { r.scrollTop = to(); return }
      const step = t => {
        const k = Math.min(1, Math.max(0, (t - t0) / ms))
        r.scrollTop = from + (Math.max(0, to()) - from) * (1 - (1 - k) ** 3)
        now.raf = k < 1 ? requestAnimationFrame(step) : 0
        if (k === 1) look()
      }
      now.raf = requestAnimationFrame(step)
    }
    api.current = { fit, toPin, toEnd, look, stop, move }
  }
  const { fit, toPin, toEnd, look, stop, move } = api.current

  useLayoutEffect(() => {
    if (!pin) return
    now.pin = pin; now.follow = false; now.hold = !pin.jump
    fit()
    if (pin.jump) { stop(); room.current.scrollTop = toPin() } else move(toPin, 520)
    look()
  }, [pin]) // eslint-disable-line react-hooks/exhaustive-deps

  // Не useEffect: наблюдатель успевает сработать, когда экран уже убран.
  useLayoutEffect(() => {
    const r = room.current
    // Ответ растёт: пустое место убывает на столько же, прокрутка не трогается.
    const grown = new ResizeObserver(() => {
      const { top } = now, tall = flow.current.offsetHeight, shrunk = tall < now.tall
      now.tall = tall
      fit()
      // Убралась строка «Пишу»: на миг не хватило высоты, и браузер сдвинул экран.
      if (now.raf) { /* едем сами */ } else if (now.hold) r.scrollTop = Math.max(0, toPin())
      else if (shrunk && r.scrollTop < top) r.scrollTop = top
      if (now.follow && !now.raf) move(toEnd, 260)
      else look()
    })
    // Открылась или закрылась клавиатура, выросла строка ввода.
    const sized = new ResizeObserver(() => {
      const was = now.atEnd
      fit()
      if (now.hold && !now.raf) r.scrollTop = Math.max(0, toPin())
      if (was && !now.raf && toEnd() > r.scrollTop) r.scrollTop = toEnd()
      look()
    })
    grown.observe(flow.current)
    sized.observe(r)
    // Человек взялся за экран — дальше прокручивает он.
    const mine = () => { stop(); now.hold = false; now.follow = false }
    r.addEventListener('touchmove', mine, { passive: true })
    r.addEventListener('wheel', mine, { passive: true })
    r.addEventListener('keydown', mine)
    r.addEventListener('scroll', look, { passive: true })
    return () => {
      stop(); grown.disconnect(); sized.disconnect()
      r.removeEventListener('touchmove', mine); r.removeEventListener('wheel', mine); r.removeEventListener('keydown', mine); r.removeEventListener('scroll', look)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="as-room" ref={room}>
        <div className="as-talk" ref={flow}>{children}</div>
        <div ref={tail} />
      </div>
      <button className={`nh-look nh-card as-down${down ? ' on' : ''}`} aria-label="К концу ответа" tabIndex={down ? 0 : -1} aria-hidden={!down}
        onClick={() => { now.hold = false; now.follow = true; move(toEnd, 420) }}><ArrowDown size={19} strokeWidth={1.8} /></button>
    </>
  )
}

/* Сколько знаков показать сейчас. Infinity — всё, ответ дописан. */
function useTyping(total, run, ended, onEnd) {
  const [n, setN] = useState(run ? 0 : Infinity)
  const now = useRef({ pos: 0, speed: 0 }).current
  now.goal = total; now.ended = ended; now.onEnd = onEnd
  useEffect(() => {
    if (!run) return
    let raf = 0, last = performance.now(), drawn = 0
    const quick = calm()
    const step = t => {
      const dt = Math.min(0.05, Math.max(0, (t - last) / 1000))
      last = t
      const left = now.goal - now.pos
      if (left <= 0 && now.ended) { setN(Infinity); now.onEnd?.(); return }
      const want = left > 0 ? Math.max(45, left * (now.ended ? 2.6 : 1.7)) : 0
      now.speed += (want - now.speed) * Math.min(1, dt * 7)
      now.pos = quick ? now.goal : Math.min(now.goal, now.pos + now.speed * dt)
      if (t - drawn > 30) { drawn = t; setN(Math.floor(now.pos)) }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [run, now])
  return n
}

export const Busy = ({ text }) => <p className="as-busy" role="status"><Logo busy /><span key={text}>{text}</span></p>

/**
 * Ответ помощника: и тот, что пишется (live), и сохранённый (m). Это один и тот
 * же элемент, поэтому конец ответа не перерисовывает его заново.
 */
export function Answer({ m, live, on, folded, onTyped }) {
  const [fresh] = useState(Boolean(live))
  const parts = live ? live.parts : partsOf(m)
  const n = useTyping(fresh ? sizeOf(parts) : 0, fresh, !live, onTyped)
  const typing = n !== Infinity
  const status = useRef('Пишу')
  if (live?.status) status.current = live.status
  const seen = typing ? reveal(parts, n) : parts
  const cards = parts.some(p => p.card)
  return (
    <div className={`ai${fresh || m?.came ? ' fresh' : ''}`} data-id={m?.id}>
      {m?.meta?.edited && <small>Уточнения подставлены</small>}
      {seen.map(p => (p.card
        ? <Card key={p.id} name={p.card.name} data={p.card.data} draft={typing && (p.card.draft || !p.whole)} fresh={fresh} old={folded?.has(p.card.id)} on={on} />
        : <p key={p.id} className="said"><Flow text={p.text} live={typing} /></p>))}
      {typing ? <Busy text={status.current} /> : (
        <>
          {m?.meta?.cut && <small>Ответ оборвался. Напишите «продолжи», если чего-то не хватает.</small>}
          {m?.meta?.sources?.length > 0 && <Sources items={m.meta.sources} />}
          {m?.content && !cards && <CopyText run={() => on.copy(plain(clean(m.content)))} />}
        </>
      )}
    </div>
  )
}

function CopyText({ run }) {
  const [ok, setOk] = useState(false)
  return <button className="as-copy" onClick={async () => { if (await run()) { setOk(true); setTimeout(() => setOk(false), 1600) } }}>{ok ? <Check size={15} strokeWidth={2} /> : <Copy size={15} strokeWidth={1.7} />}Копировать</button>
}
