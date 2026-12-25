// Даты, время и числительные новых экранов телефона (главная, съёмки).

export const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
export const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
export const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
export const DOW_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']
export const DOW_ACC = ['В воскресенье', 'В понедельник', 'Во вторник', 'В среду', 'В четверг', 'В пятницу', 'В субботу']

export function plural(n, one, few, many) {
  const a = Math.abs(n)
  if (a % 10 === 1 && a % 100 !== 11) return one
  if (a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 12 || a % 100 > 14)) return few
  return many
}
export const nPosts = n => `${n} ${plural(n, 'пост', 'поста', 'постов')}`
export const nThemes = n => `${n} ${plural(n, 'тема', 'темы', 'тем')}`
export const nAsks = n => `${n} ${plural(n, 'вопрос', 'вопроса', 'вопросов')}`
export const nShoots = n => `${n} ${plural(n, 'съёмка', 'съёмки', 'съёмок')}`
export const nDays = n => `${n} ${plural(n, 'день', 'дня', 'дней')}`

export const hm = t => (t || '').slice(0, 5)
export const dayOf = iso => Number(iso.slice(8, 10))
export const dayMonth = iso => `${dayOf(iso)} ${MONTHS_GEN[Number(iso.slice(5, 7)) - 1]}`
/** Минуты словами: «1 ч 20 мин». */
export function span(min) {
  const h = Math.floor(min / 60)
  const m = min % 60
  return [h && `${h} ч`, m && `${m} мин`].filter(Boolean).join(' ')
}
/**
 * Кто на съёмке. Оператора может не быть: тогда снимает СММ, и это не «никто
 * не назначен» (решение владельца). Поэтому имена идут вместе, без ролей.
 */
export const crew = (operator, smm) => [...new Set([operator, smm].filter(Boolean))]
export const nClients = n => `${n} ${plural(n, 'клиент', 'клиента', 'клиентов')}`
/** «пт, 26 декабря». */
export const dowMonth = iso => `${DOW[new Date(iso + 'T00:00:00Z').getUTCDay()]}, ${dayMonth(iso)}`
/** «28 дек»: где два полных названия месяцев не помещаются. */
export const dayMon = iso => dayMonth(iso).replace(/(\S+ \S{3}).*/, '$1')

/* Посты: ключи как в базе, подписи одни на всех экранах телефона. */
export const FLOW = ['idea', 'in_progress', 'review', 'published']
export const STATUS = { idea: 'Идея', in_progress: 'В работе', review: 'На проверке', published: 'Вышел' }
export const TYPE = { reels: 'Reels', carousel: 'Карусель', stories: 'Сторис', story: 'Сторис', post: 'Пост' }

/** «ЗАЯВКИ» → «Заявки»: подписи сценариста хранятся капсом. */
export const cap = s => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : '')
