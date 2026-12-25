// Колокольчик на главной: что в нём лежит и что из этого человек уже видел.
//
// Уведомления нигде не хранятся: список каждый раз собирается из того, что сейчас
// есть в базе, поэтому сделанное исчезает само. Прочитанное помнит телефон
// (localStorage). У пункта несколько ключей, по одному на клиента, съёмку или пост:
// появился новый — пункт снова непрочитан, а убавилось — нет.

import { nPosts, dowMonth, hm } from './words.js'
import { addDaysIso, dowOf } from '../lib/staffKpi.js'

const FRESH_DAYS = 3

/**
 * @param d        данные главной (homeData)
 * @param pending  заявки на доступ, review — посты на проверке (только владельцу)
 * @returns [{ id, icon, title, text, keys, to | act }]
 */
export function bellItems({ d, admin, can, minutes, pending = [], review = [] }) {
  const out = []
  const add = (id, icon, title, text, keys, go) => out.push({ id, icon, title, text, keys, ...go })
  if (pending.length) {
    add('pending', 'user', pending.length === 1 ? 'Заявка на доступ' : `Заявки на доступ: ${pending.length}`,
      names(pending.map(p => p.full_name || p.email || 'Без имени')), pending.map(p => `pending:${p.id}`), { to: '/settings' })
  }
  if (d) {
    const name = s => d.clientOf.get(s.client_id)?.name || 'Клиент в архиве'
    const open = s => (can('shoots') ? { to: `/shoots?date=${s.shoot_date}` } : null)
    const line = (...a) => a.filter(Boolean).join(', ')
    const tomorrow = addDaysIso(d.today, 1)
    const now = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    for (const s of d.shootsAhead) {
      const t = hm(s.time_start)
      const key = `${s.id}:${s.shoot_date}:${t}`
      const gone = s.shoot_date === d.today && t && t < now
      if (admin) {
        // Владельцу все съёмки команды ни к чему: только те, где некому снимать.
        if (!gone && !s.operator_id && !s.smm_id) add(`nobody:${s.id}`, 'camera', 'На съёмку никто не назначен', line(name(s), dowMonth(s.shoot_date), t), [`nobody:${key}`], open(s))
      } else if (s.shoot_date <= tomorrow) {
        if (!gone) add(`shoot:${s.id}`, 'camera', `Съёмка ${s.shoot_date === d.today ? 'сегодня' : 'завтра'}${t ? ` в ${t}` : ''}`, line(name(s), s.location), [`shoot:${key}`], open(s))
      } else if (s.created_at && s.created_at.slice(0, 10) >= addDaysIso(d.today, -FRESH_DAYS)) {
        add(`new:${s.id}`, 'camera', 'Новая съёмка', line(name(s), dowMonth(s.shoot_date), t), [`new:${key}`], open(s))
      }
    }
    if (review.length) add('review', 'file', `На проверке: ${nPosts(review.length)}`, names([...new Set(review.map(name))]), review.map(p => `review:${p.id}`), { to: '/content' })
    // Неделя в ключе: не сняли за неделю — напомним ещё раз.
    const monday = addDaysIso(d.today, -((dowOf(d.today) + 6) % 7))
    if (d.needShoot.length) {
      add('need', 'camera', `Пора снимать: ${d.needShoot.length}`, names(d.needShoot.map(c => c.name)), d.needShoot.map(c => `need:${c.id}:${monday}`), can('shoots') ? { to: '/shoots?new=1' } : null)
    }
    if (d.tight.length) {
      add('tight', 'calendar', `Не успеваем по плану: ${d.tight.length}`, names(d.tight.map(p => p.client.name)),
        d.tight.map(p => `tight:${p.client.id}:${p.plan.endsOn}`), { act: 'week' })
    }
  }
  return out
}

/** Первые три имени, остальные числом. */
function names(list) {
  return list.slice(0, 3).join(', ') + (list.length > 3 ? ` и ещё ${list.length - 3}` : '')
}

/* ── Прочитанное ────────────────────────────────────────────────────────── */

const KEEP = 400 // ключей: старые вытесняются
const place = uid => `bell-seen:${uid}`

export function readSeen(uid) {
  try { return new Set(JSON.parse(localStorage.getItem(place(uid))) || []) } catch { return new Set() }
}
export function addSeen(uid, keys) {
  const all = readSeen(uid)
  // Удаляем и ставим заново: то, что ещё показываем, должно лежать в конце.
  keys.forEach(k => { all.delete(k); all.add(k) })
  try { localStorage.setItem(place(uid), JSON.stringify([...all].slice(-KEEP))) } catch { /* приватный режим */ }
  return all
}
export const unread = (item, seen) => item.keys.some(k => !seen.has(k))
