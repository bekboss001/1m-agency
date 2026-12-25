// «Что нового»: что поменялось в приложении. Новое описание само откроется окном
// на главной, один раз каждому, и останется в колокольчике.
//
// Как добавить: поставить запись первой в RELEASES с новым id. Пишем для команды:
// что появилось и что поменялось, по одной короткой фразе. Настройки владельца
// и то, что изменилось внутри, сюда не попадают.
//
//   changed   пункт про старое, что стало другим; без него — «Появилось»
//   to        куда ведёт пункт (или act: 'themes', открыть оформление)
//   page      нужно право на раздел, иначе пункта не будет

import { DOW_FULL, dayMonth, hm } from './words.js'

export const RELEASES = [
  {
    id: '2026-12-team',
    date: '2026-12-25',
    title: 'Приложение обновилось',
    items: [
      { icon: 'spark', title: 'Помощник', text: 'Пишет сценарии, собирает контент-план и рисует картинки. Он вместо «Сценариста».', to: '/chat', page: 'content' },
      { icon: 'qr', title: 'Приход в офис', text: 'Просто отсканируйте QR-код у входа.', office: true },
      { icon: 'file', title: 'Загрузка КП', text: 'Загрузите готовый файл, и темы сами встанут по дням.', to: '/content', page: 'content' },
      { icon: 'bell', title: 'Уведомления', text: 'Колокольчик сверху: съёмки и клиенты, где не успеваем.' },
      { icon: 'palette', title: 'Три оформления', text: 'Светлое, тёмное и бургунди.', act: 'themes' },
      { icon: 'home', title: 'Главная', text: 'Сторис, посты и съёмки на сегодня. Профиль теперь по аватару сверху.', changed: true },
      { icon: 'camera', title: 'Съёмки', text: 'Кнопка «+» теперь внизу, а форма короче.', to: '/shoots', page: 'shoots', changed: true },
      { icon: 'user', title: 'Клиенты', text: 'У каждого в списках только свои проекты.', changed: true },
    ],
  },
]

const list = days => days.map(d => DOW_FULL[d].toLowerCase()).join(', ')

/** Объявление об отметке в офисе. Появляется, когда владелец назначил дату начала. */
export function officeNote(rules) {
  if (!rules?.starts_on) return null
  return {
    id: `office:${rules.starts_on}`,
    date: rules.starts_on,
    title: `С ${dayMonth(rules.starts_on)} отмечаемся в офисе`,
    items: [
      { icon: 'qr', title: 'Просто отсканируйте код', text: 'Он у входа. Кнопка «Отметиться в офисе» на главной.' },
      { icon: 'clock', title: `Начало в ${hm(rules.start_time)}`, text: `Дни: ${list(rules.days)}.` },
    ],
  }
}

/** Описания для этого человека, новые первыми, только с доступными ему пунктами. */
export function notesFor({ admin, can, rules }) {
  const fits = x => !x.page || can(x.page)
  // Пока дата не назначена, кнопки на главной ещё нет: говорим, что скоро.
  const say = x => (x.office && !rules?.starts_on ? { ...x, text: `${x.text} Когда начинаем, сообщим.` } : x)
  return [admin ? null : officeNote(rules), ...RELEASES].filter(Boolean)
    .map(n => ({ ...n, key: `note:${n.id}`, items: n.items.filter(fits).map(say) }))
    .filter(n => n.items.length > 0)
}

/** Кто пришёл после обновления, тому рассказывать о нём окном незачем. */
export const missed = (note, joined) => !joined || joined.slice(0, 10) <= note.date
