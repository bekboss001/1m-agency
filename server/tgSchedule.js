// Что и когда бот отправляет в рабочий чат.
//
// Расписание живёт здесь, а не в кроне: крон дёргает нас раз в несколько минут,
// а решение «пора или нет» принимает код. Тогда время рассылки меняется правкой
// одного файла, а не SQL, и в одном месте остаётся вся арифметика UTC+5.
//
// Повторной отправки не бывает из-за журнала telegram_jobs: пара
// (ключ задания, дата) занимается до отправки. Здесь журнал не виден — функции
// чистые и говорят только «время этих заданий пришло».

const ASTANA_MS = 5 * 60 * 60 * 1000

// Опоздание, после которого задание уже не отправляется. Если сервер молчал в
// 10:30, в 10:35 напоминание ещё уместно, а в 23:00 — нет: оно только сбивает.
export const GRACE_MINUTES = 120

// За сколько до начала съёмки предупреждаем. Столько же обещает тумблер
// «Напоминание о съёмке» в настройках.
export const SHOOT_LEAD_HOURS = 12

// Съёмке без времени начала напоминание шлём накануне вечером: точки отсчёта
// нет, а знать о ней всё равно нужно заранее.
const NO_TIME_REMIND_AT = '19:00'

// С какого часа считаются сегодняшние сторис. Выкладка начинается в 9 утра, а
// вчерашние сторис висят в истории ещё сутки: без этой границы сводка в 10:30
// показывала бы вчерашний объём вместе с сегодняшним.
export const STORIES_START = '09:00'

// К этому часу норма сторис должна быть закрыта. По нему считается KPI «Норма
// сторис»: бот записывает, сколько вышло с 09:00 до 12:00 (db/stories_daily.sql).
export const STORIES_DEADLINE = '12:00'

// До какого часа бот пробует записать замер, если в полдень не вышло: Meta не
// ответила или сервер молчал. Окно режется по времени самих сторис, а живут
// они сутки, поэтому поздний замер считает то же самое. Предел нужен только,
// чтобы не опрашивать Meta до ночи, если она лежит.
const STORIES_RECORD_UNTIL = '20:00'

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
const EXCEPT_WED = [0, 1, 2, 4, 5, 6]
const MON_THU_SAT = [1, 4, 6]

// Дни выкладки: посты сдают на согласование в понедельник, четверг и субботу,
// выходят они на следующий день. Поэтому сводка «кто выложил» нужна именно
// здесь. Воскресенье в неделе нулевое.
const TUE_FRI_SUN = [2, 5, 0]

// Задания с постоянным временем. `kind` определяет, что делает api/telegram.js:
//   digest   — утренняя сводка дня;
//   ask      — напоминание с кнопками «Да / Ещё нет»;
//   posted   — сводка выкладки: у кого пост вышел, у кого нет;
//   stories  — сводка сторис: сколько вышло с 09:00 против нормы клиента;
//   deadline — вечерняя проверка, что посты дня вышли.
// `needs` — условие, которое проверяется по базе уже перед отправкой.
// `topic` — тема (src/lib/tgTopics.js): задание уходит только в те чаты, где
// она включена.
export const JOBS = [
  {
    key: 'digest', at: '09:00', days: EVERY_DAY, kind: 'digest', topic: 'digest',
  },
  {
    key: 'stories_post', at: '10:30', days: EXCEPT_WED, kind: 'ask', topic: 'stories',
    title: 'Выложить сторис', question: 'Сторис на сегодня выложили?',
  },
  {
    // Первый отчёт по сторис — сразу с напоминанием «выложили?». К 10:30 видно,
    // кто ещё не начал: считается с 09:00, значит за спиной полтора часа.
    key: 'stories_count', at: '10:30', days: EXCEPT_WED, kind: 'stories', topic: 'stories',
    label: 'первый отчёт',
  },
  {
    // Контрольный: к полудню норма должна быть закрыта.
    key: 'stories_check', at: '12:00', days: EXCEPT_WED, kind: 'stories', topic: 'stories',
    label: 'контрольный',
  },
  {
    key: 'stories_approve', at: '14:00', days: EXCEPT_WED, kind: 'ask', topic: 'stories',
    title: 'Сдать сторис на согласование', question: 'Сторис сдали на согласование?',
  },
  {
    // Срок — 17:00, напоминание в 16:00: в 17:00 напоминать уже поздно.
    key: 'posts_approve', at: '16:00', days: MON_THU_SAT, kind: 'ask', topic: 'posts',
    title: 'Сдать посты на согласование до 17:00', question: 'Посты сдали на согласование?',
  },
  {
    key: 'approve_tomorrow', at: '18:00', days: EVERY_DAY, kind: 'ask', topic: 'shoots',
    title: 'Согласовать съёмки и сценарии на завтра',
    question: 'Съёмки и сценарии на завтра согласованы?',
    needs: 'shoots_tomorrow',
  },
  {
    // Сводка выкладки за день. В 18:30, а не в 20:00 вместе с дедлайном:
    // в половине седьмого пост ещё успевают выложить, а в восемь уже нет.
    key: 'posted', at: '18:30', days: TUE_FRI_SUN, kind: 'posted', topic: 'posts',
  },
  {
    key: 'deadline', at: '20:00', days: EVERY_DAY, kind: 'deadline', topic: 'posts',
  },
  {
    // Итог KPI прошлого месяца. Только в чаты, где тема «KPI» включена явно:
    // это оценки людей, в общий рабочий чат им не место.
    key: 'kpi_month', at: '10:00', days: EVERY_DAY, monthDay: 1, kind: 'kpi', topic: 'kpi',
  },
]

export const toMinutes = hhmm => {
  const [h, m] = String(hhmm).split(':').map(Number)
  return h * 60 + m
}

// Дата, день недели и минуты с полуночи — всё в UTC+5.
export function astanaClock(now = Date.now()) {
  const d = new Date(now + ASTANA_MS)
  return {
    date: d.toISOString().slice(0, 10),
    dow: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    hhmm: d.toISOString().slice(11, 16),
  }
}

// Момент времени UTC для календарного дня и часа по Астане.
export const astanaMs = (dayIso, hhmm = '00:00') =>
  Date.parse(`${dayIso}T${hhmm.slice(0, 5)}:00Z`) - ASTANA_MS

/**
 * Сутки выкладки сторис: с 09:00 и до сейчас.
 *
 * До 09:00 идут ещё прошлые сутки — иначе сводка, запрошенная утром по команде,
 * вернула бы ноль у всех, хотя вчерашняя выкладка была.
 *
 * @returns { date, from } date — день, за который считаем; from — момент UTC,
 *   раньше которого сторис не наши.
 */
export function storiesWindow(now = Date.now()) {
  const c = astanaClock(now)
  const date = c.minutes >= toMinutes(STORIES_START)
    ? c.date
    : new Date(Date.parse(c.date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10)
  return { date, from: astanaMs(date, STORIES_START) }
}

/**
 * Пора ли записать дневной замер сторис.
 *
 * В среду сторис не выкладывают, и замера нет: иначе среда шла бы в KPI
 * проваленным днём.
 *
 * @returns null или { date, from, until } — день и окно, в котором сторис
 *   засчитываются: с 09:00 до 12:00 по Астане
 */
export function storiesRecordDue(now = Date.now()) {
  const c = astanaClock(now)
  if (!EXCEPT_WED.includes(c.dow)) return null
  if (c.minutes < toMinutes(STORIES_DEADLINE) || c.minutes > toMinutes(STORIES_RECORD_UNTIL)) return null
  return {
    date: c.date,
    from: astanaMs(c.date, STORIES_START),
    until: astanaMs(c.date, STORIES_DEADLINE),
  }
}

/**
 * Задания с постоянным временем, чей срок наступил и ещё не просрочен.
 * Возвращает копии с проставленным runOn — датой, под которой задание
 * записывается в журнал.
 */
export function dueFixed(now = Date.now(), grace = GRACE_MINUTES) {
  const c = astanaClock(now)
  return JOBS
    .filter(j => j.days.includes(c.dow))
    .filter(j => !j.monthDay || Number(c.date.slice(8, 10)) === j.monthDay)
    .filter(j => {
      const late = c.minutes - toMinutes(j.at)
      return late >= 0 && late <= grace
    })
    .map(j => ({ ...j, runOn: c.date }))
}

/**
 * Напоминания о съёмках, до которых осталось меньше SHOOT_LEAD_HOURS.
 *
 * runOn — дата съёмки, а не сегодняшняя: если съёмку перенесут на другой день,
 * напоминание по новой дате пройдёт как отдельное, а повтор по той же — нет.
 */
export function dueShoots(now = Date.now(), shoots = [], grace = GRACE_MINUTES) {
  const out = []
  for (const s of shoots) {
    if (!s?.shoot_date) continue
    const remindAt = s.time_start
      ? astanaMs(s.shoot_date, s.time_start) - SHOOT_LEAD_HOURS * 3600e3
      : astanaMs(s.shoot_date, NO_TIME_REMIND_AT) - 24 * 3600e3
    const late = now - remindAt
    if (late >= 0 && late <= grace * 60e3) {
      out.push({ key: `shoot:${s.id}`, kind: 'shoot', topic: 'shoots', runOn: s.shoot_date, shoot: s })
    }
  }
  return out
}
