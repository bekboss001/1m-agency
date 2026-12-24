// Примитивы мобильного редизайна.
//
// Экраны собраны на inline-стилях, а CSS-переменные в них работают — поэтому
// вся тема держится на подмене значений здесь: ни один из одиннадцати экранов
// не пришлось править, чтобы он поехал в светлую тему.
//
// Единственное, чего так нельзя, — считать значение для вычислений вроде
// «цвет статуса + альфа 55». Такие места переведены на готовые токены линий.

import { useState, useRef, useCallback, useEffect } from "react"
import { createPortal } from "react-dom"

export const T = {
  bg: "var(--g-bg)",

  surface: "var(--g-glass-2)",   // карточка без стекла
  surface2: "var(--g-glass-3)",  // вложенная строка, поле ввода
  chip: "var(--g-chip)",
  avatar: "var(--g-chip)",

  glass: "var(--g-glass)",       // фон стеклянной панели
  line: "var(--g-line)",         // блик по краю стеклянной панели
  hair: "var(--g-line-2)",
  soft: "var(--g-edge)",         // рамка кнопки и поля: блик здесь не виден

  text: "var(--g-ink)",
  text2: "var(--g-ink-2)",
  muted: "var(--g-ink-3)",
  faint: "var(--g-ink-4)",

  accent: "var(--g-accent)",           // заливка кнопок — лимон в обеих темах
  accentText: "var(--g-accent-text)",  // акцент КАК ТЕКСТ: на светлом лимон нечитаем
  accentDim: "var(--g-accent-dim)",
  onAccent: "var(--g-accent-ink)",

  hot: "var(--g-alert)",          // alert как текст
  hotDot: "var(--g-alert-dot)",   // alert как точка или полоса
  warn: "var(--g-warn)",
  warnDot: "var(--g-warn-dot)",

  track: "var(--g-track)",
  shadow: "var(--g-shadow)",
  shadowS: "var(--g-shadow-s)",
}

// Классы стекла — в styles/glass.css. Здесь только имена, чтобы экраны не
// знали про CSS-файл. Стекло вешаем на карточки-листья: backdrop-filter
// делает элемент containing block для position: fixed внутри него.
export const GLASS = "g-glass"
export const GLASS_SM = "g-glass-sm"

export const MONO = "'IBM Plex Mono', ui-monospace, monospace"
export const SANS = "'IBM Plex Sans', system-ui, sans-serif"
export const OSW = "'Oswald', 'Arial Narrow', sans-serif"

export const mono = (w, size, ls = '.08em') => ({
  font: `${w} ${size}px ${MONO}`,
  letterSpacing: ls,
})

/* ---------------------------------------------------------------- Тост */

export function useToast() {
  const [toast, setToast] = useState(null)
  const timer = useRef(null)

  const flash = useCallback(msg => {
    clearTimeout(timer.current)
    setToast(msg)
    timer.current = setTimeout(() => setToast(null), 1900)
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])
  return [toast, flash]
}

// Всплывающее рисуем в document.body, а не там, где вызвали.
//
// Оболочка приложения задаёт <main> z-index, чтобы контент лёг поверх слоя
// градиентных пятен. Тем самым main становится контекстом наложения, и любой
// z-index внутри него меряется уже внутри первого слоя: лист с z-index 250
// оказывается ниже панели вкладок с её пятьюдесятью. Портал выносит узел из
// этого контекста, и числа снова сравниваются между собой.
export const toBody = node => (typeof document === 'undefined' ? node : createPortal(node, document.body))
