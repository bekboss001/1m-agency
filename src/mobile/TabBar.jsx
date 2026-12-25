// Плавающая нижняя панель: общая у телефона сотрудника и кабинета клиента.
//
// Подпись стоит только у открытого раздела. При переходе подложка скользит к новому
// разделу, иконки расступаются, подпись проявляется. Разметка сразу встаёт на новые
// места, а анимация ведёт к ним от старых, только сдвигом и прозрачностью: такое
// движение телефон рисует отдельно, и оно не дёргается, пока строится новый экран.
//
// Класс, а не функция: прежние места надо снять перед самым изменением разметки,
// в хуках такого момента нет.

import { Component, createRef } from 'react'
import './home.css'

const MOVE = { duration: 460, easing: 'cubic-bezier(.4,.1,.15,1)' }
const opened = tabs => tabs.find(t => t.on)

/** tabs: { key, icon, label, on, name, dot, expanded, size, onClick }. name — что прочтёт диктор вместо подписи. */
export default class TabBar extends Component {
  nav = createRef()
  runs = []

  // Места иконок и подложек внутри панели, как они видны сейчас, посреди движения тоже.
  places() {
    const left = this.nav.current.getBoundingClientRect().left
    return Object.fromEntries([...this.nav.current.children].map(tab => {
      const [pill, body] = tab.children
      const p = pill.getBoundingClientRect()
      return [tab.dataset.key, { pill, body, x: p.left - left, w: p.width, at: body.getBoundingClientRect().left - left }]
    }))
  }

  getSnapshotBeforeUpdate(prev) {
    const a = opened(prev.tabs), b = opened(this.props.tabs)
    return a?.key === b?.key && a?.label === b?.label ? null : this.places()
  }

  componentDidUpdate(prev, _, old) {
    if (!old) return
    this.runs.forEach(r => r.cancel())
    this.runs = []
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const now = this.places()
    const from = opened(prev.tabs)?.key, to = opened(this.props.tabs)?.key
    const run = (el, frames, how) => this.runs.push(el.animate(frames, { ...MOVE, ...how }))

    for (const key in now) {
      const shift = old[key] ? old[key].at - now[key].at : 0
      if (Math.abs(shift) > .5) run(now[key].body, [{ transform: `translateX(${shift}px)` }, { transform: 'none' }])
    }
    // Раздел без места в панели (карточка клиента): подложке некуда ехать, она тает
    // там, где стояла, и там же проявляется снова.
    const end = now[to || from], start = old[from || to]
    if (!end || !start) return
    const back = `translateX(${start.x - end.x}px) scaleX(${start.w / end.w})`
    if (from && to) run(end.pill, [{ transform: back }, { transform: 'none' }])
    else if (from) run(end.pill, [{ transform: back, opacity: 1 }, { transform: back, opacity: 0 }], { duration: 180 })
    else run(end.pill, [{ transform: 'scale(.7)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280 })
    // Иконка меняет цвет, когда подложка до неё доехала: чем дальше ехать, тем позже.
    const late = from ? Math.min(200, 60 + Math.abs(start.x - end.x) * .55) : 60
    if (to) run(end.body, [{ color: 'var(--h-ink)' }, { color: 'var(--h-on)' }], { duration: 90, delay: late, fill: 'backwards', easing: 'linear' })
    if (to) run(end.body.querySelector('b'), [{ opacity: 0 }, { opacity: 1 }], { duration: 190, delay: 230, fill: 'backwards', easing: 'ease' })
  }

  componentWillUnmount() { this.runs.forEach(r => r.cancel()) }

  render() {
    return (
      <nav className="nh-bar" aria-label="Разделы" ref={this.nav}>
        {this.props.tabs.map(({ key, icon: Icon, label, on, name, dot, expanded, size = 21, onClick }) => (
          <button key={key} data-key={key} className={`tab${on ? ' on' : ''}`} onClick={onClick}
            aria-label={name || label} aria-current={on && !name ? 'page' : undefined} aria-expanded={expanded}>
            <i />
            <span><Icon size={size} />{label && <b>{label}</b>}{dot && <em />}</span>
          </button>
        ))}
      </nav>
    )
  }
}
