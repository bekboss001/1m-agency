// Заставка с логотипом: одна на всё приложение, от открытия страницы до первого
// экрана. Её разметка лежит в index.html рядом с #root, поэтому запуск React её
// не перерисовывает и заполнение логотипа не сбивается.
//
//   showSplash   — ждём (экран «Loading full» появился);
//   releaseSplash — дождались. Заставка не обрывается: логотип сначала
//                  заполняется до конца, потом уходит.
//
// Уходит двумя путями. Открылось приложение — логотип летит на зрителя, и под
// ним появляется экран. Открылся вход — логотип перелетает на своё место над
// формой. Обратный путь тот же: после «Войти» логотип с формы летит в середину
// (leaveDoor), форма опускается, дальше обычная заставка.
//
// Движутся только transform и opacity, без React: в эти доли секунды
// приложение как раз строит первый экран.

// Круг заполнения, те же доли в nh-fill (home.css): к FULL логотип полон, до HOLD
// стоит полным, потом тает и начинает снова.
const LAP = 2000
const FULL = LAP * 0.6
const HOLD = LAP * 0.8

const FLY = 560        // перелёт между формой и серединой
const THROUGH = 760    // уход в приложение
const EASE = 'cubic-bezier(.5,0,.15,1)'

const root = document.documentElement
const box = () => document.getElementById('splash')
// Именно свой: в копии формы (.ghost) лежит ещё один логотип.
const logoOf = el => el.querySelector(':scope > .nh-logo')
const doorLogo = () => document.querySelector('#root .nh-welcome .mark .nh-logo')
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

let holds = 0
let busyTill = 0       // до этого момента логотип ещё летит с формы
let timers = []
const later = (fn, ms) => { timers.push(setTimeout(fn, ms)) }
const cancel = () => { timers.forEach(clearTimeout); timers = [] }

const fillOf = el => el?.getAnimations?.({ subtree: true }).find(a => a.animationName === 'nh-fill') || null

/** Сдвиг и размер, при которых логотип заставки ложится на место el. */
function over(el, logo) {
  const a = el.getBoundingClientRect()
  const b = logo.getBoundingClientRect()
  if (!a.width || !b.width) return null
  return `translate(${a.left + a.width / 2 - b.left - b.width / 2}px, ${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${a.width / b.width})`
}

export function showSplash() {
  holds += 1
  cancel()
  const el = box()
  if (!el) return
  root.classList.remove('nh-open', 'nh-landing')
  el.classList.remove('out', 'land')
  el.hidden = false
}

export function releaseSplash() {
  holds = Math.max(0, holds - 1)
  if (holds) return
  // Одна загрузка часто сменяет другую: сессия, профиль, карточка клиента.
  // Если следующая уже началась, showSplash отменит этот уход.
  cancel()
  later(finish, 40)
}

// Дать логотипу заполниться и уйти.
function finish() {
  const el = box()
  if (!el || el.hidden) return
  const wait = busyTill - performance.now()
  if (wait > 0) { later(finish, wait); return }
  const fill = fillOf(logoOf(el))
  if (!fill || calm()) { leave(el, null); return }
  const t = (Number(fill.currentTime) || 0) % LAP
  if (t < FULL) { later(() => leave(el, fill), FULL - t + 90); return }
  if (t <= HOLD) { leave(el, fill); return }
  // Застали, когда логотип уже таял: возвращаем его к полному.
  fill.playbackRate = -3
  later(() => leave(el, fill), (t - HOLD) / 3)
}

function leave(el, fill) {
  if (fill) { fill.pause(); fill.currentTime = (FULL + HOLD) / 2 }
  const logo = logoOf(el)
  const place = doorLogo()
  const to = place && over(place, logo)
  if (to && !calm()) {
    root.classList.add('nh-landing')
    el.classList.add('land')
    logo.animate([{ transform: 'none' }, { transform: to }], { duration: FLY, easing: EASE, fill: 'forwards' })
    later(done, FLY + 20)
    return
  }
  root.classList.add('nh-open')
  el.classList.add('out')
  later(done, calm() ? 300 : THROUGH)
}

function done() {
  const el = box()
  root.classList.remove('nh-landing')
  if (!el) return
  el.hidden = true
  el.classList.remove('out', 'land', 'door')
  el.querySelector('.ghost')?.remove()
  // Перелёт и пауза держатся на анимациях: снимаем, чтобы в следующий раз
  // логотип начал пустым и в середине.
  el.getAnimations?.({ subtree: true }).forEach(a => a.cancel())
  // Экран ещё доигрывает появление.
  setTimeout(() => { if (el.hidden) root.classList.remove('nh-open') }, 700)
}

/**
 * Экран входа закрывается, потому что человек вошёл. Вызывать, пока экран ещё в
 * странице: снимаем с него копию, логотип летит в середину, форма опускается.
 * stay — остаться на заставке: дальше страница перезагрузится сама.
 * Возвращает, сколько миллисекунд длится перелёт.
 */
export function leaveDoor(door, { stay } = {}) {
  const el = box()
  const from = door?.querySelector('.mark .nh-logo')
  if (!el || !from || calm()) return 0
  const played = Number(fillOf(from)?.currentTime) || 0

  const ghost = door.cloneNode(true)
  const typed = door.querySelectorAll('input')
  ghost.querySelectorAll('input').forEach((x, i) => { x.value = typed[i].value; x.removeAttribute('name') })
  ghost.classList.add('ghost')
  ghost.setAttribute('inert', '')
  ghost.style.setProperty('--up', `${-window.scrollY}px`)

  showSplash()
  el.querySelector('.ghost')?.remove()
  el.prepend(ghost)
  const logo = logoOf(el)
  // Заполнение продолжается с того места, где было на форме.
  const fill = fillOf(logoOf(el))
  if (fill) fill.currentTime = played % LAP
  const at = over(from, logo)
  el.classList.add('door')
  if (at) logo.animate([{ transform: at }, { transform: 'none' }], { duration: FLY, easing: EASE })
  busyTill = performance.now() + FLY
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('door')))
  setTimeout(() => ghost.remove(), FLY)
  if (!stay) releaseSplash()
  return FLY
}
