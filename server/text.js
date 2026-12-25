// Обрезка текста, которая не ломает смайлики.
//
// Смайлик в JavaScript занимает две ячейки строки. Обычный slice может оставить
// от него половину, а такую строку не принимают ни Anthropic, ни Supabase: весь
// запрос падает с ошибкой «invalid JSON» из-за одного символа в подписи к посту.

const HALF = /\p{Surrogate}/gu // с флагом u находит только половинки без пары

/** Текст без половинок смайликов. */
export const whole = s => String(s ?? '').replace(HALF, '')

/** Первые n знаков. Если граница пришлась на смайлик, он убирается целиком. */
export const clip = (s, n) => whole(String(s ?? '').slice(0, n))

/** То же для любого объекта: последняя проверка перед отправкой наружу. */
export function wholeDeep(x) {
  if (typeof x === 'string') return x.isWellFormed?.() ? x : whole(x)
  if (Array.isArray(x)) return x.map(wholeDeep)
  if (x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, wholeDeep(v)]))
  return x
}
