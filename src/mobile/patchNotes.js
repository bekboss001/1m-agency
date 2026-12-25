// «Что нового»: что поменялось в приложении. Новое описание само откроется окном
// на главной, один раз каждому, и останется в колокольчике.
//
// Как добавить: поставить запись первой в RELEASES с новым id. Писать для
// сотрудника: что теперь можно сделать, а не что изменили в коде. Пяти пунктов
// достаточно, длинное окно закрывают не читая.
//
//   to        куда ведёт пункт (или act: 'themes', открыть оформление)
//   page      нужно право на раздел, иначе пункта не будет
//   only      'admin' или 'staff': пункт только для владельца или только для команды

import { DOW_FULL, dayMonth, hm } from './words.js'

export const RELEASES = [
  {
    id: '2026-12-big',
    date: '2026-12-25',
    title: 'Приложение обновилось',
    items: [
      { icon: 'home', title: 'Главная «Мой день»', text: 'Сторис, посты и съёмки на сегодня: сразу видно, что осталось сделать.' },
      { icon: 'spark', title: 'Помощник', text: 'Пишет сценарии, собирает контент-план, рисует картинки и отвечает по вашим клиентам.', to: '/chat', page: 'content' },
      { icon: 'file', title: 'Контент-план из файла', text: 'Загрузите готовый КП, и темы сами встанут на дни выкладки.', to: '/content', page: 'content' },
      { icon: 'camera', title: 'Съёмки', text: 'Новая форма: клиент, день и время в несколько касаний. Кнопка «+» теперь внизу.', to: '/shoots', page: 'shoots', only: 'staff' },
      { icon: 'door', title: 'Приход в офис', text: 'Напечатайте код для входа и выберите дату начала. Команда узнает об этом сама.', to: '/office', only: 'admin' },
      { icon: 'palette', title: 'Три оформления', text: 'Светлое, тёмное и бургунди.', act: 'themes' },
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
      { icon: 'qr', title: 'Как отметиться', text: 'У входа нажмите на главной «Отметиться в офисе» и наведите камеру на код.' },
      { icon: 'clock', title: `Начало в ${hm(rules.start_time)}`, text: `Дни: ${list(rules.days)}.` },
      { icon: 'camera', title: 'Утром съёмка', text: 'Если она в 11:00 или раньше, день в опоздания не идёт.' },
      { icon: 'chart', title: 'Приход вовремя', text: 'Новый показатель в KPI. Свои дни видно в профиле.', to: '/profile' },
    ],
  }
}

/** Описания для этого человека, новые первыми, только с доступными ему пунктами. */
export function notesFor({ admin, can, rules }) {
  const fits = x => (!x.only || (x.only === 'admin') === admin) && (!x.page || can(x.page))
  return [admin ? null : officeNote(rules), ...RELEASES].filter(Boolean)
    .map(n => ({ ...n, key: `note:${n.id}`, items: n.items.filter(fits) }))
    .filter(n => n.items.length > 0)
}

/** Кто пришёл после обновления, тому рассказывать о нём окном незачем. */
export const missed = (note, joined) => !joined || joined.slice(0, 10) <= note.date
