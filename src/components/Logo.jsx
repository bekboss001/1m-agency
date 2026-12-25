// Логотип «1M» и загрузка: логотип заполняется снизу вверх, пока ждём.
//
// Форма лежит в home.css (маска .nh-logo). Загрузка на весь экран — заставка из
// index.html, ей управляет lib/splash.js: сама она логотип не рисует, чтобы
// заполнение не начиналось заново.

import { useLayoutEffect } from 'react'
import { showSplash, releaseSplash } from '../lib/splash'
import '../mobile/home.css'

export default function Logo({ busy }) {
  return <span className={`nh-logo${busy ? ' run' : ''}`} aria-hidden="true" />
}

function Splash() {
  useLayoutEffect(() => { showSplash(); return releaseSplash }, [])
  return null
}

/** full — на весь экран, при открытии приложения. Без него — внутри страницы. */
export const Loading = ({ full }) => (full
  ? <Splash />
  : <div className="nh-load" role="status" aria-label="Загружаем"><Logo busy /></div>
)
