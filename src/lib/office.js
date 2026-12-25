// Отметка в офисе: данные, место телефона и чтение кода.
//
// Счёт (вовремя, опоздание, не считаем) в staffKpi.js, правила и сама отметка в
// базе (db/office.sql): время ставит она, а не телефон.

import { supabase } from './supabase'
import { teamSince } from './staffKpi'

/** Что написано в QR у входа. По началу строки отличаем свой код от чужого. */
const PREFIX = '1M-OFFICE:'
export const codeText = code => PREFIX + code
export const codeOf = text => (text?.startsWith(PREFIX) ? text.slice(PREFIX.length).trim() : null)

/**
 * Правила, отметки и утренние съёмки за дни from…to, или null, если отметки ещё не
 * заведены в базе. Сотруднику база отдаёт только его отметки.
 */
export async function loadOffice(from, to) {
  const [rules, marks, team, shoots] = await Promise.all([
    supabase.from('office_rules').select('starts_on, start_time, grace_min, days, closed').maybeSingle(),
    supabase.from('office_marks').select('employee_id, day, arrived_at, place, distance_m').gte('day', from).lte('day', to),
    supabase.from('employees').select('*').order('name'),
    supabase.from('shoots').select('shoot_date, time_start, status, operator_id, smm_id')
      .gte('shoot_date', from).lte('shoot_date', to).neq('status', 'cancelled').lte('time_start', '11:00:00'),
  ])
  if ([rules, marks, team, shoots].some(r => r.error) || !rules.data) return null
  const people = team.data || []
  return { rules: rules.data, marks: marks.data || [], shoots: shoots.data || [], team: people, since: teamSince(people) }
}

/** Ответ базы: { arrived_at, repeat, place } или { error, distance }. */
export async function checkIn(code, spot) {
  const { data, error } = await supabase.rpc('office_check_in', {
    p_code: code, p_lat: spot?.lat ?? null, p_lon: spot?.lon ?? null, p_accuracy: spot?.accuracy ?? null,
  })
  return error || !data ? { error: 'net' } : data
}

export async function saveRules(patch) {
  const { data, error } = await supabase.from('office_rules').update(patch).eq('id', true).select('id')
  return error?.message || (data?.length ? null : 'база не разрешила')
}
export async function savePoint(patch) {
  const { data, error } = await supabase.from('office_point').update(patch).eq('id', true).select('id')
  return error?.message || (data?.length ? null : 'база не разрешила')
}

/* ── Место ──────────────────────────────────────────────────────────────── */

const GOOD = 40 // метров: точнее внутри здания почти не бывает

/**
 * Где телефон. Первый ответ часто грубый, поэтому слушаем несколько секунд и
 * берём самый точный.
 * @returns { lat, lon, accuracy } или { error: 'denied' | 'none' }
 */
export function locate(wait = 9000) {
  if (!navigator.geolocation) return Promise.resolve({ error: 'none' })
  return new Promise(done => {
    let best = null
    let id = null
    let timer = null
    const finish = r => {
      clearTimeout(timer)
      if (id !== null) navigator.geolocation.clearWatch(id)
      done(r)
    }
    // Пока открыт вопрос о доступе, время не идёт: человек читает.
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(best || { error: 'none' }), wait) }
    timer = setTimeout(() => finish(best || { error: 'none' }), wait + 20000)
    id = navigator.geolocation.watchPosition(p => {
      const spot = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }
      if (!best) arm()
      if (!best || spot.accuracy < best.accuracy) best = spot
      if (best.accuracy <= GOOD) finish(best)
    }, e => { if (e.code === 1) finish({ error: 'denied' }); else if (!best) finish({ error: 'none' }) },
    { enableHighAccuracy: true, maximumAge: 0, timeout: wait + 10000 })
  })
}

/** Метры между двумя точками: та же формула, что в базе. */
export function metres(a, b) {
  const rad = x => (x * Math.PI) / 180
  const h = Math.sin(rad(a.lat - b.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(a.lon - b.lon) / 2) ** 2
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))))
}
export const far = m => (m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} км` : `${m} м`)

/* ── Чтение кода ────────────────────────────────────────────────────────── */

// Android читает код сам, у iPhone такого нет: там работает библиотека. Она
// грузится, только когда открыли сканер.
let reader = null
async function makeReader() {
  try {
    if ((await window.BarcodeDetector?.getSupportedFormats())?.includes('qr_code')) {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
      return async source => (await detector.detect(source))[0]?.rawValue || null
    }
  } catch { /* заявлено, но не работает: читаем библиотекой */ }
  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  return async source => {
    const w = source.videoWidth || source.width
    const h = source.videoHeight || source.height
    if (!w || !h) return null
    const k = Math.min(1, 720 / Math.max(w, h))
    canvas.width = Math.round(w * k)
    canvas.height = Math.round(h * k)
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return jsQR(data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })?.data || null
  }
}
/** Текст кода в кадре видео или на снимке, null — кода не видно. */
export async function readCode(source) {
  reader = reader || makeReader()
  try { return await (await reader)(source) } catch { return null }
}
/** Код на снимке: запасной путь, когда камера внутри приложения закрыта. */
export async function readPhoto(file) {
  try {
    const image = await createImageBitmap(file)
    try { return await readCode(image) } finally { image.close?.() }
  } catch { return null }
}
