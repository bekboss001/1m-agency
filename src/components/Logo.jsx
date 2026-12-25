// Логотип «1M» и загрузка: логотип заполняется снизу вверх, пока ждём.
//
// Форма лежит в home.css (маска .nh-logo), поэтому тот же логотип рисует и
// index.html, ещё до запуска React. Обе загрузки берут место в круге от общих
// часов страницы: когда одна сменяет другую, заполнение идёт без скачка.

import { useState } from 'react'
import '../mobile/home.css'

const LAP = 2000 // длина круга, та же в home.css и index.html

/** fresh — начать с пустого логотипа: ожидание началось по нажатию, а не при загрузке. */
export default function Logo({ busy, fresh }) {
  const [at] = useState(() => (fresh ? '0ms' : `-${Math.round(performance.now() % LAP)}ms`))
  return <span className={`nh-logo${busy ? ' run' : ''}`} style={{ '--at': at }} aria-hidden="true" />
}

/** full — на весь экран, при открытии приложения. Без него — внутри страницы. */
export const Loading = ({ full }) => (
  <div className={`nh-load${full ? ' full' : ''}`} role="status" aria-label="Загружаем"><Logo busy /></div>
)
