// Общее для экранов телефона: короткое сообщение и вывод шторок поверх страницы.

import { useState, useRef, useCallback, useEffect } from "react"
import { createPortal } from "react-dom"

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
