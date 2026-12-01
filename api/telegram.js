// Телеграм-бот агентства: отчёты, напоминания и дайджесты в рабочий чат.
//
// Одна функция на три входа — на тарифе Vercel Hobby их всего 12, и заводить
// под каждый вход свою расточительно:
//   POST с заголовком X-Telegram-Bot-Api-Secret-Token — обновление от Telegram
//        (команды и нажатия кнопок);
//   GET  с Bearer CRON_SECRET — тик расписания, его дёргает pg_cron в Supabase
//        раз в несколько минут (db/telegram_cron.sql);
//   POST с токеном вошедшего администратора — подключение и проверка из
//        раздела «Настройки».
//
// Что и когда отправляется — в server/tgSchedule.js, как выглядит сообщение —
// в server/tgFormat.js. Здесь только запросы к базе, отправка и учёт.

import { astanaClock, dueFixed, dueShoots, storiesWindow, storiesRecordDue, JOBS, SHOOT_LEAD_HOURS, STORIES_START }
  from '../server/tgSchedule.js'
import * as F from '../server/tgFormat.js'
import { sendMessage, editMessageText, answerCallback, yesNoKeyboard, parseCallback, tg, esc }
  from '../server/telegram.js'
import { planStateRow, PLAN_COLUMNS } from '../src/lib/postPlan.js'
import { fetchFeed, fetchStories } from '../server/igMedia.js'
import { storiesPlan, packageLabel } from '../src/lib/packages.js'
import { pushTick } from '../server/push.js'
import { isAdmin } from '../server/authz.js'
import { chatHas, topicLabel } from '../src/lib/tgTopics.js'
import { parseTargetArgs, buildTargetReport, reportMessages } from '../server/targetReport.js'
import { buildKpiMonthly, buildKpiReport } from '../server/kpiMonthly.js'

const SHOOT_FIELDS = 'id,shoot_date,time_start,location,status,' +
  'client:client_id(name),operator:operator_id(name),smm:smm_id(name)'
const POST_FIELDS = 'id,title,post_type,publish_date,status,client:client_id(name)'
const TASK_FIELDS = 'id,title,assignee:assignee_id(name),client:client_id(name)'

// Сколько лент Instagram опрашиваем разом. Клиентов десятки, запрос к Meta
// один на клиента, а у функции есть предел времени: последовательно сводка
// собиралась бы дольше, чем живёт запрос.
const FEED_PARALLEL = 6

// Команды бота. Telegram считает командой только латиницу, поэтому в группе
// работают левые написания; русские — в личной переписке с ботом.
const COMMANDS = {
  start: 'start', старт: 'start',
  help: 'help', помощь: 'help',
  today: 'today', сегодня: 'today',
  shoots: 'shoots', съёмки: 'shoots', съемки: 'shoots',
  plan: 'plan', план: 'plan',
  posted: 'posted', выложено: 'posted', выложили: 'posted',
  stories: 'stories', сторис: 'stories', сториз: 'stories',
  ask: 'ask', вопрос: 'ask',
  target: 'target', таргет: 'target', реклама: 'target',
  // В меню бота (setMyCommands) и в /help её нет намеренно: оценки людей не
  // для общего чата, команду знает только владелец.
  kpi: 'kpi', кпи: 'kpi',
}

// Тема, к которой относится команда. Чат отвечает только на команды своих
// тем (src/lib/tgTopics.js); /start, /help и /ask — везде.
const COMMAND_TOPIC = {
  today: 'digest',
  shoots: 'shoots',
  plan: 'posts',
  posted: 'posts',
  stories: 'stories',
  target: 'target',
  kpi: 'kpi',
}

// Какой тумблер в «Настройках» отвечает за какой вид рассылки.
const SWITCH = {
  digest: 'notif_digest',
  // Сводка выкладки и вечерняя проверка — про одно и то же, про посты дня.
  // Поэтому их гасит один тумблер, а не два похожих.
  posted: 'notif_deadline',
  stories: 'notif_stories',
  ask: 'notif_reminders',
  deadline: 'notif_deadline',
  shoot: 'notif_shoot',
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')

  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim().replace(/^["']|["']$/g, '')
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!token) return res.status(500).json({ error: 'Сервер не сконфигурирован: нет TELEGRAM_BOT_TOKEN' })
  if (!supabaseUrl || !anonKey) return res.status(500).json({ error: 'Сервер не сконфигурирован: нет доступа к Supabase' })

  const restWith = headers => async (method, path, body, prefer) => {
    const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      method,
      headers: {
        ...headers,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await r.text()
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 200)}`)
    return text ? JSON.parse(text) : null
  }
  const serviceRest = () => {
    if (!serviceKey) throw new Error('нет SUPABASE_SERVICE_ROLE_KEY')
    return restWith({ apikey: serviceKey, Authorization: `Bearer ${serviceKey}` })
  }

  /* ── 1. Обновление от Telegram ─────────────────────────────────────── */
  const hookHeader = req.headers['x-telegram-bot-api-secret-token']
  if (req.method === 'POST' && hookHeader !== undefined) {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET
    if (!secret || hookHeader !== secret) return res.status(401).json({ error: 'Не авторизован' })
    // Telegram шлёт обновление заново, пока не получит 200, и одна наша ошибка
    // превратилась бы в бесконечный поток повторов. Поэтому отвечаем 200
    // всегда, а неудачу оставляем в логе.
    try {
      await handleUpdate(req.body, token, serviceRest())
    } catch (e) {
      console.error('telegram update:', e)
    }
    return res.status(200).json({ ok: true })
  }

  /* ── 2. Тик расписания ─────────────────────────────────────────────── */
  if (req.method === 'GET') {
    const cronSecret = process.env.CRON_SECRET
    if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: 'Не авторизован' })
    }
    try {
      return res.status(200).json(await tick(token, serviceRest()))
    } catch (e) {
      console.error('telegram tick:', e)
      return res.status(502).json({ error: 'Рассылка не выполнена: ' + e.message })
    }
  }

  /* ── 3. Из приложения, от администратора ───────────────────────────── */
  if (req.method !== 'POST') return res.status(405).json({ error: 'Метод не поддерживается' })

  const jwt = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!jwt) return res.status(401).json({ error: 'Не авторизован' })
  const userHeaders = { apikey: anonKey, Authorization: `Bearer ${jwt}` }
  const rest = restWith(userHeaders)

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: userHeaders })
  if (!userRes.ok) return res.status(401).json({ error: 'Сессия недействительна' })
  const user = await userRes.json()
  const [profile] = await rest('GET', `profiles?select=role,is_approved&id=eq.${encodeURIComponent(user.id)}`)
  if (!isAdmin(profile)) return res.status(403).json({ error: 'Недостаточно прав' })

  try {
    const action = req.body?.action || 'status'

    if (action === 'connect') {
      // Адрес вебхука берём из самого запроса: это и есть адрес приложения,
      // и при переезде на другой домен менять ничего не нужно.
      const host = req.headers['x-forwarded-host'] || req.headers.host
      const secret = process.env.TELEGRAM_WEBHOOK_SECRET
      if (!secret) return res.status(500).json({ error: 'Сервер не сконфигурирован: нет TELEGRAM_WEBHOOK_SECRET' })
      await tg(token, 'setWebhook', {
        url: `https://${host}/api/telegram`,
        secret_token: secret,
        allowed_updates: ['message', 'callback_query', 'my_chat_member'],
        drop_pending_updates: true,
      })
      await tg(token, 'setMyCommands', {
        commands: [
          { command: 'today', description: 'Сводка на сегодня' },
          { command: 'shoots', description: 'Съёмки сегодня и завтра' },
          { command: 'plan', description: 'План и долг по клиентам' },
          { command: 'posted', description: 'Кто выложил пост сегодня' },
          { command: 'stories', description: 'Сколько сторис вышло с 09:00' },
          { command: 'target', description: 'Отчёт по таргету: /target 7 имя' },
          { command: 'ask', description: 'Задать чату вопрос' },
          { command: 'help', description: 'Что я умею' },
        ],
      })
      return res.status(200).json({ ok: true, ...(await status(token, rest)) })
    }

    if (action === 'test') {
      const chats = await rest('GET', 'telegram_chats?select=chat_id,title&is_active=is.true')
      if (!chats?.length) return res.status(200).json({ ok: false, error: 'Бот ещё не добавлен ни в один чат' })
      const sent = []
      for (const c of chats) {
        await sendMessage(token, c.chat_id, '🤖 Проверка связи: бот на месте и пишет сюда.')
        sent.push(c.title || String(c.chat_id))
      }
      return res.status(200).json({ ok: true, sent })
    }

    // Готовый текст отчёта из приложения (экспорт на экране «Таргет»): в чат
    // уходит ровно то, что админ видит перед отправкой. Тема проверяется и
    // здесь — чат, где таргет выключен, его не получит и по кнопке.
    if (action === 'send') {
      const { chatId, text, topic } = req.body || {}
      if (!/^-?\d{1,20}$/.test(String(chatId ?? ''))) return res.status(400).json({ error: 'Не выбран чат' })
      if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Пустой отчёт' })
      if (text.length > 60000) return res.status(400).json({ error: 'Отчёт слишком длинный' })
      const [chat] = await rest('GET', `telegram_chats?select=chat_id,title,topics,is_active&chat_id=eq.${chatId}`)
      if (!chat?.is_active) return res.status(404).json({ error: 'Бот не состоит в этом чате' })
      if (!chatHas(chat, topic)) {
        return res.status(403).json({ error: `В чате «${chat.title}» не включён «${topicLabel(topic)}»` })
      }
      const parts = reportMessages(text)
      for (const part of parts) await sendMessage(token, chat.chat_id, part)
      return res.status(200).json({ ok: true, chat: chat.title, messages: parts.length })
    }

    return res.status(200).json(await status(token, rest))
  } catch (e) {
    console.error('telegram admin:', e)
    return res.status(502).json({ error: e.message })
  }
}

/* ══ Состояние для раздела «Настройки» ═══════════════════════════════ */

async function status(token, rest) {
  const [me, hook, chats] = await Promise.all([
    tg(token, 'getMe', {}).catch(e => ({ error: e.message })),
    tg(token, 'getWebhookInfo', {}).catch(e => ({ error: e.message })),
    rest('GET', 'telegram_chats?select=chat_id,title,is_active,topics&order=added_at'),
  ])
  return {
    bot: me?.username ? `@${me.username}` : null,
    webhook: Boolean(hook?.url),
    webhookError: hook?.last_error_message || null,
    chats: chats || [],
  }
}

/* ══ Обновления от Telegram ══════════════════════════════════════════ */

async function handleUpdate(update, token, rest) {
  if (!update) return

  // Бота добавили в чат или убрали из него.
  if (update.my_chat_member) {
    const chat = update.my_chat_member.chat
    const inside = ['member', 'administrator', 'creator']
      .includes(update.my_chat_member.new_chat_member?.status)
    await rest('POST', 'telegram_chats', {
      chat_id: chat.id,
      title: chat.title || chat.username || String(chat.id),
      chat_type: chat.type,
      is_active: inside,
    }, 'resolution=merge-duplicates')
    if (inside) {
      await sendMessage(token, chat.id,
        'Здравствуйте. Я буду присылать сюда сводку дня, напоминания и предупреждения о съёмках.\n\n' + F.HELP)
    }
    return
  }

  if (update.callback_query) return handleCallback(update.callback_query, token, rest)
  if (update.message) return handleMessage(update.message, token, rest)
}

async function handleMessage(msg, token, rest) {
  const text = (msg.text || '').trim()
  if (!text.startsWith('/')) return

  // «/plan@agency_bot остальное» → имя команды и всё, что после неё.
  const words = text.split(/\s+/)
  const name = words[0].slice(1).split('@')[0].toLowerCase()
  const cmd = COMMANDS[name]
  if (!cmd) return
  const arg = words.slice(1).join(' ').trim()
  const chatId = msg.chat.id

  if (cmd === 'start') {
    await rest('POST', 'telegram_chats', {
      chat_id: chatId,
      title: msg.chat.title || msg.chat.username || String(chatId),
      chat_type: msg.chat.type,
      is_active: true,
    }, 'resolution=merge-duplicates')
    return sendMessage(token, chatId, 'Готово, этот чат подключён.\n\n' + F.HELP)
  }

  if (cmd === 'help') return sendMessage(token, chatId, F.HELP)

  if (cmd === 'ask') {
    if (!arg) {
      return sendMessage(token, chatId,
        'Напишите вопрос после команды: <code>/ask Все выложили сторис?</code>')
    }
    return ask(token, rest, chatId, arg)
  }

  // Команда чужой для этого чата темы. Чат, который бот ещё не запомнил,
  // живёт по умолчанию — всё, кроме таргета: расходы на рекламу не уходят
  // туда, где их явно не включили, даже по прямой просьбе.
  const topic = COMMAND_TOPIC[cmd]
  const [chat] = await rest('GET', `telegram_chats?select=chat_id,topics,is_active&chat_id=eq.${chatId}`)
  // Таргет и KPI — только где тема включена явно, даже по прямой просьбе.
  const explicit = cmd === 'target' || cmd === 'kpi'
  const allowed = explicit ? Boolean(chat?.is_active) && chatHas(chat, topic) : chatHas(chat, topic)
  if (!allowed) {
    return sendMessage(token, chatId,
      `«${topicLabel(topic)}» в этом чате не включён. Владелец включает его в приложении: Настройки → Телеграм-бот.`)
  }

  if (cmd === 'target') return sendTarget(token, rest, chatId, arg)

  if (cmd === 'kpi') {
    // Сводка с выводами ИИ собирается несколько секунд.
    await tg(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {})
    const text = await buildKpiReport(rest, {
      dateIso: astanaClock().date, arg, apiKey: (process.env.ANTHROPIC_API_KEY || '').trim(),
    })
    return sendMessage(token, chatId, text)
  }

  const day = astanaClock().date

  if (cmd === 'today') {
    const digest = await buildDigest(rest, day)
    return sendMessage(token, chatId, digest || `На ${F.dayLabel(day)} дел не запланировано.`)
  }

  if (cmd === 'shoots') {
    const tomorrow = addDays(day, 1)
    const rows = await rest('GET',
      `shoots?select=${enc(SHOOT_FIELDS)}&shoot_date=gte.${day}&shoot_date=lte.${tomorrow}` +
      '&status=neq.cancelled&order=shoot_date,time_start')
    return sendMessage(token, chatId, F.shootsText({
      today: rows.filter(s => s.shoot_date === day),
      tomorrow: rows.filter(s => s.shoot_date === tomorrow),
    }))
  }

  if (cmd === 'plan') return sendMessage(token, chatId, await buildPlan(rest))

  if (cmd === 'posted') return sendMessage(token, chatId, await buildPosted(rest, day))

  if (cmd === 'stories') return sendMessage(token, chatId, await buildStories(rest))
}

/* ══ Таргет по запросу ═══════════════════════════════════════════════ */

async function sendTarget(token, rest, chatId, arg) {
  const metaToken = (process.env.META_ACCESS_TOKEN || '').trim().replace(/^["']|["']$/g, '')
  if (!metaToken) return sendMessage(token, chatId, 'Отчёт по таргету недоступен: на сервере не задан токен Meta.')

  const clients = await rest('GET', 'clients?select=id,name,meta_account_id&is_active=is.true&order=number')
  const parsed = parseTargetArgs(arg, clients || [])
  if (parsed.error) return sendMessage(token, chatId, esc(parsed.error))
  if (!parsed.clients.length) return sendMessage(token, chatId, 'Ни у одного клиента не подключён рекламный кабинет.')

  // Кабинетов может быть полтора десятка, и отчёт собирается несколько
  // секунд. «Печатает…» показывает, что команда услышана.
  await tg(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {})

  const text = await buildTargetReport({ metaToken, clients: parsed.clients, preset: parsed.preset })
  let last = null
  for (const part of reportMessages(text)) last = await sendMessage(token, chatId, part)
  return last
}

async function handleCallback(q, token, rest) {
  const parsed = parseCallback(q.data)
  if (!parsed) return answerCallback(token, q.id, '')

  const who = [q.from?.first_name, q.from?.last_name].filter(Boolean).join(' ')
    || q.from?.username || 'кто-то'

  await rest('POST', 'telegram_answers', {
    poll_id: parsed.pollId,
    tg_user_id: q.from.id,
    name: who,
    answer: parsed.answer,
    answered_at: new Date().toISOString(),
  }, 'resolution=merge-duplicates')

  const [poll] = await rest('GET',
    `telegram_polls?select=id,chat_id,message_id,question&id=eq.${parsed.pollId}`)
  if (!poll) return answerCallback(token, q.id, 'Вопрос не найден')

  const answers = await rest('GET',
    `telegram_answers?select=name,answer&poll_id=eq.${parsed.pollId}&order=answered_at`)

  try {
    await editMessageText(token, poll.chat_id, poll.message_id,
      F.askText({ question: poll.question, answers }),
      { reply_markup: yesNoKeyboard(poll.id) })
  } catch (e) {
    // Повторное нажатие той же кнопки ничего не меняет, и Telegram отвечает
    // ошибкой. Это не сбой: подтверждение человеку всё равно нужно.
    if (!/message is not modified/i.test(e.message)) throw e
  }

  return answerCallback(token, q.id, parsed.answer === 'yes' ? 'Записал: да' : 'Записал: ещё нет')
}

/* ══ Вопрос с кнопками ═══════════════════════════════════════════════ */

// Строка вопроса заводится до отправки: её id несут кнопки, а сообщение живёт
// дольше запуска функции, и нажатие потом разбирается с чистого листа.
async function ask(token, rest, chatId, question, job) {
  const [poll] = await rest('POST', 'telegram_polls', {
    chat_id: chatId,
    question,
    job_key: job?.key || null,
    run_on: job?.runOn || null,
  }, 'return=representation')

  const msg = await sendMessage(token, chatId, F.askText({ question }),
    { reply_markup: yesNoKeyboard(poll.id) })

  await rest('PATCH', `telegram_polls?id=eq.${poll.id}`, { message_id: msg.message_id })
  return msg
}

/* ══ Тик расписания ══════════════════════════════════════════════════ */

async function tick(token, rest, now = Date.now()) {
  // Замер сторис для KPI — до всех проверок Telegram: это учёт, и выключенная
  // рассылка не должна оставлять месяц без данных. Его сбой (например, ещё не
  // выполнена миграция stories_daily) рассылку тоже не останавливает.
  let stories = null
  try {
    stories = await recordStories(rest, now)
  } catch (e) {
    console.error('stories record:', e)
    stories = { error: e.message }
  }

  // Личные push-уведомления — тоже мимо тумблеров бота: их включает каждый
  // сам в профиле (server/push.js).
  let push = null
  try {
    push = await pushTick(rest, now)
  } catch (e) {
    console.error('push:', e)
    push = { error: e.message }
  }

  const settings = Object.fromEntries(
    ((await rest('GET', 'app_settings?select=key,value')) || []).map(r => [r.key, r.value]))
  if (settings.integration_tg === false) {
    return { skipped: 'интеграция Telegram выключена в настройках', stories, push }
  }

  const chats = await rest('GET', 'telegram_chats?select=chat_id,topics&is_active=is.true')
  if (!chats?.length) return { skipped: 'бот ещё не добавлен ни в один чат', stories, push }

  const clock = astanaClock(now)
  const jobs = dueFixed(now)

  // Съёмки берём на трое суток вперёд: напоминание уходит за 12 часов, и с
  // запасом на пропущенные тики этого хватает.
  const shootRows = await rest('GET',
    `shoots?select=${enc(SHOOT_FIELDS)}&shoot_date=gte.${clock.date}` +
    `&shoot_date=lte.${addDays(clock.date, 3)}&status=neq.cancelled&order=shoot_date,time_start`)
  jobs.push(...dueShoots(now, shootRows))

  const stats = { date: clock.date, time: clock.hhmm, sent: [], quiet: [], failed: [], stories, push }

  for (const job of jobs) {
    if (settings[SWITCH[job.kind]] === false) {
      stats.quiet.push(`${job.key}: выключено в настройках`)
      continue
    }

    for (const chat of chats) {
      // Тема задания в этом чате выключена — сюда не пишем, и в журнал
      // ничего не заносим: включат тему — заработает со следующего раза.
      if (!chatHas(chat, job.topic)) continue

      // Занимаем пару (задание, дата) до отправки. Тик приходит каждые
      // несколько минут, и без этого одно напоминание ушло бы десяток раз.
      //
      // on_conflict обязателен: без него PostgREST гасит столкновение только по
      // первичному ключу, а он здесь новый uuid и не конфликтует никогда.
      // Столкновение у нас по этой тройке, и без указания тик падал целиком.
      const claimed = await rest('POST', 'telegram_jobs?on_conflict=job_key,run_on,chat_id', {
        job_key: job.key, run_on: job.runOn, chat_id: chat.chat_id,
      }, 'resolution=ignore-duplicates,return=representation')
      const claim = claimed?.[0]
      if (!claim) continue

      try {
        const msg = await runJob(job, token, rest, chat.chat_id, clock, shootRows, now)
        if (msg) {
          await rest('PATCH', `telegram_jobs?id=eq.${claim.id}`,
            { sent_at: new Date().toISOString(), message_id: msg.message_id })
          stats.sent.push(job.key)
        } else {
          // Говорить нечего — пустой день, ни одного просроченного поста.
          // Занятую строку оставляем: повторять проверку весь день незачем,
          // а сообщения «ничего нет» чат не просил.
          await rest('PATCH', `telegram_jobs?id=eq.${claim.id}`,
            { sent_at: new Date().toISOString(), quiet: true })
          stats.quiet.push(job.key)
        }
      } catch (e) {
        // Отпускаем занятую пару, чтобы следующий тик попробовал снова.
        await rest('DELETE', `telegram_jobs?id=eq.${claim.id}`)
        stats.failed.push(`${job.key}: ${e.message}`)
      }
    }
  }

  return stats
}

// Возвращает отправленное сообщение или null, если отправлять нечего.
async function runJob(job, token, rest, chatId, clock, shootRows, now) {
  if (job.kind === 'digest') {
    const digest = await buildDigest(rest, clock.date)
    return digest ? sendMessage(token, chatId, digest) : null
  }

  if (job.kind === 'stories') {
    return sendMessage(token, chatId, await buildStories(rest, job.label, now))
  }

  if (job.kind === 'posted') {
    // Отправляем всегда, даже если выложили все: сводка за день нужна и
    // хорошая. Молчание здесь читалось бы как «бот сломался».
    return sendMessage(token, chatId, await buildPosted(rest, clock.date))
  }

  if (job.kind === 'deadline') {
    const posts = await rest('GET',
      `posts?select=${enc(POST_FIELDS)}&publish_date=eq.${clock.date}&status=neq.published&order=client_id`)
    const text = F.deadlineText({ date: clock.date, posts })
    return text ? sendMessage(token, chatId, text) : null
  }

  if (job.kind === 'shoot') {
    return sendMessage(token, chatId, F.shootText({ shoot: job.shoot, hours: SHOOT_LEAD_HOURS }))
  }

  if (job.kind === 'kpi') {
    const text = await buildKpiMonthly(rest, clock.date, (process.env.ANTHROPIC_API_KEY || '').trim())
    return text ? sendMessage(token, chatId, text) : null
  }

  if (job.kind === 'ask') {
    // «Согласовать съёмки на завтра» имеет смысл, только если они есть.
    if (job.needs === 'shoots_tomorrow') {
      const tomorrow = addDays(clock.date, 1)
      if (!shootRows.some(s => s.shoot_date === tomorrow)) return null
    }
    return ask(token, rest, chatId, job.question, job)
  }

  return null
}

/**
 * План публикаций по клиентам — теми же цифрами, что в таблице «Клиенты».
 *
 * Считает planStateRow, общая с приложением: план периода, погашенный долг и
 * аванс. Время последней сверки идёт в подпись — по нему видно, на какой
 * момент цифры верны.
 */
async function buildPlan(rest) {
  const cols = PLAN_COLUMNS.replace(/\s/g, '')
  const rows = await rest('GET',
    `clients?select=${enc('name,instagram_synced_at,' + cols)}&is_active=is.true&order=number`)
  const syncedAt = (rows || [])
    .map(r => r.instagram_synced_at)
    .filter(Boolean)
    .sort()
    .pop() || null
  return F.planText({
    rows: (rows || []).map(r => ({ name: r.name, ...planStateRow(r) })),
    syncedAt,
  })
}

/**
 * Кто выложил пост на указанный день, а кто нет — по всем активным проектам.
 *
 * Считается по живой ленте Instagram, а не по статусу в контент-плане. Статус
 * там ставят руками, и к 18:30 он обычно не расставлен: сводка по нему
 * сообщала бы «не опубликован» о посте, который вышел час назад. Сверка с
 * лентой идёт раз в сутки и для этого тоже не годится. Лента же отвечает на
 * момент отправки, а это единственное, что здесь имеет смысл.
 *
 * Лента берётся тем же fetchFeed, которым считает сверка: сторис отброшены,
 * reels, карусели и обычные посты считаются.
 *
 * Клиент без подключённого Instagram проверяется по контент-плану — это всё,
 * что о нём известно; в сноске сказано, о ком речь. Если Meta не ответил,
 * у клиента стоит ⚠️, а не крест: «не проверили» и «не выложил» — разное.
 */
async function buildPosted(rest, date) {
  const clients = await rest('GET',
    'clients?select=id,name,instagram_account_id&is_active=is.true&order=number')

  const rows = (clients || []).map(c => ({
    id: c.id,
    name: c.name,
    account: c.instagram_account_id || null,
    done: 0,
    failed: false,
  }))

  const token = metaToken()
  const live = token ? rows.filter(r => r.account) : []
  const fromPlan = rows.filter(r => !live.includes(r))
  const errors = new Set()

  const queue = [...live]
  const worker = async () => {
    while (queue.length) {
      const r = queue.shift()
      const { media, error } = await fetchFeed(r.account, date, token)
      if (error) {
        r.failed = true
        errors.add(error)
        continue
      }
      r.done = media.filter(m => m.date === date).length
    }
  }
  await Promise.all(Array.from({ length: FEED_PARALLEL }, worker))

  if (fromPlan.length) {
    const posts = await rest('GET',
      `posts?select=client_id,post_type&publish_date=eq.${date}&status=eq.published`)
    const counts = new Map()
    for (const p of posts || []) {
      if (!p.client_id || isStory(p.post_type)) continue
      counts.set(p.client_id, (counts.get(p.client_id) || 0) + 1)
    }
    for (const r of fromPlan) r.done = counts.get(r.id) || 0
  }

  const notes = []
  if (!token) {
    notes.push('Instagram не опрошен: не задан META_ACCESS_TOKEN. Считано по контент-плану.')
  } else if (fromPlan.length) {
    notes.push('Instagram не подключён, считано по контент-плану: '
      + fromPlan.map(r => r.name).join(', ') + '.')
  }
  for (const e of errors) notes.push('Instagram не ответил: ' + e)

  return F.postedText({ date, rows, notes })
}

/**
 * Сколько сторис вышло у каждого клиента с начала выкладки и сходится ли это с
 * его нормой.
 *
 * Край /stories отдаёт только живые сторис — за последние сутки, — и задним
 * числом их не получить. Но у каждой есть точное время, поэтому окно режется по
 * нему: с 09:00 и до сейчас. Иначе утром считались бы и вчерашние, которые ещё
 * висят в истории, и объём выходил бы двойным.
 *
 * Норма сторис берётся из пакета клиента (src/lib/packages.js): Mini — 3,
 * Standart — 5, Ultra — 7. В пакете TikTok сторис нет вовсе, и такой клиент в
 * счёт не идёт. Клиента без подключённого Instagram посчитать нечем: отдельные
 * сторис в контент-плане не ведутся, поэтому он тоже показан прочерком, а не
 * нулём.
 */
async function buildStories(rest, label = null, now = Date.now()) {
  const { date, from } = storiesWindow(now)
  const rows = storyRows(await rest('GET', `clients?select=${STORY_CLIENT_FIELDS}&is_active=is.true&order=number`))

  const notes = []
  const token = metaToken()
  if (!token) {
    for (const r of rows) { r.noIg = false; r.failed = true }
    notes.push('Instagram не опрошен: не задан META_ACCESS_TOKEN.')
  } else {
    for (const e of await pollStories(rows, token, from, now)) notes.push('Instagram не ответил: ' + e)
  }

  return F.storiesText({
    date,
    label,
    from: STORIES_START,
    at: astanaClock(now).hhmm,
    rows,
    notes,
  })
}

const STORY_CLIENT_FIELDS = 'id,name,package,smm_id,operator_id,instagram_account_id'

// Строки сводки сторис из клиентов. Норма — из пакета; у TikTok она null.
function storyRows(clients) {
  return (clients || []).map(c => ({
    id: c.id,
    name: c.name,
    account: c.instagram_account_id || null,
    package: c.package || null,
    smmId: c.smm_id || null,
    operatorId: c.operator_id || null,
    pkg: packageLabel(c.package),
    plan: storiesPlan(c.package),
    done: 0,
    failed: false,
    noIg: !c.instagram_account_id,
  }))
}

/**
 * Считает сторис каждого клиента в окне [from, until] и пишет в строки done
 * или failed. TikTok не спрашиваем: сторис в этот пакет не входят.
 *
 * @returns ошибки Meta без повторов — для сноски
 */
async function pollStories(rows, token, from, until) {
  const errors = new Set()
  const queue = rows.filter(r => r.account && r.plan !== null)
  const worker = async () => {
    while (queue.length) {
      const r = queue.shift()
      const { stories, error } = await fetchStories(r.account, token)
      if (error) {
        r.failed = true
        errors.add(error)
        continue
      }
      r.done = stories.filter(s => s.ms >= from && s.ms <= until).length
    }
  }
  await Promise.all(Array.from({ length: FEED_PARALLEL }, worker))
  return [...errors]
}

/**
 * Дневной замер сторис для KPI: сколько вышло с 09:00 до 12:00.
 *
 * Пишется в stories_daily первым тиком после полудня. Клиенты, которых Meta в
 * этот раз не отдала, остаются без строки, и следующий тик спросит только их:
 * одна неудача не должна стоить человеку проваленного дня, а уже записанных
 * опрашивать заново незачем.
 *
 * Вместе с числом записаны пакет и люди на клиенте: KPI за прошлые дни
 * засчитывается тем, кто вёл клиента тогда, а не сейчас.
 *
 * Не зависит от тумблеров Telegram: это учёт, а не рассылка.
 */
async function recordStories(rest, now = Date.now()) {
  const due = storiesRecordDue(now)
  if (!due) return null
  const token = metaToken()
  if (!token) return { error: 'не задан META_ACCESS_TOKEN' }

  const [clients, have] = await Promise.all([
    rest('GET', `clients?select=${STORY_CLIENT_FIELDS}&is_active=is.true&order=number`),
    rest('GET', `stories_daily?select=client_id&day=eq.${due.date}`),
  ])
  const recorded = new Set((have || []).map(r => r.client_id))
  const rows = storyRows(clients).filter(r => r.account && r.plan !== null && !recorded.has(r.id))
  if (!rows.length) return null

  const errors = await pollStories(rows, token, due.from, due.until)
  const out = rows.filter(r => !r.failed).map(r => ({
    client_id: r.id,
    day: due.date,
    plan: r.plan,
    done: r.done,
    package: r.package,
    smm_id: r.smmId,
    operator_id: r.operatorId,
    checked_at: new Date(now).toISOString(),
  }))
  if (out.length) {
    await rest('POST', 'stories_daily?on_conflict=client_id,day', out, 'resolution=merge-duplicates,return=minimal')
  }
  return { date: due.date, recorded: out.length, failed: rows.length - out.length, errors }
}

async function buildDigest(rest, date) {
  const tomorrow = addDays(date, 1)
  // Съёмки берём сразу за два дня: завтрашние в сводку не идут, но по ним
  // видно, наступит ли сегодня в 18:00 «согласовать съёмки на завтра».
  const [shoots, tasks, posts] = await Promise.all([
    rest('GET', `shoots?select=${enc(SHOOT_FIELDS)}&shoot_date=gte.${date}&shoot_date=lte.${tomorrow}` +
      '&status=neq.cancelled&order=shoot_date,time_start'),
    rest('GET', `tasks?select=${enc(TASK_FIELDS)}&deadline=eq.${date}&status=neq.done`),
    rest('GET', `posts?select=${enc(POST_FIELDS)}&publish_date=eq.${date}&order=client_id`),
  ])
  const dow = new Date(Date.parse(date + 'T00:00:00Z')).getUTCDay()
  const hasShootsTomorrow = shoots.some(s => s.shoot_date === tomorrow)
  const recurring = JOBS
    .filter(j => j.kind === 'ask' && j.title && j.days.includes(dow))
    // Условные дела обещать с утра нельзя: если съёмок завтра нет, в 18:00
    // напоминание не придёт, и строка в сводке оказалась бы пустым обещанием.
    .filter(j => j.needs !== 'shoots_tomorrow' || hasShootsTomorrow)
    .map(j => ({ at: j.at, title: j.title }))
  return F.digestText({
    date, tasks, posts, recurring,
    shoots: shoots.filter(s => s.shoot_date === date),
  })
}

/* ══ Мелочи ══════════════════════════════════════════════════════════ */

const enc = s => encodeURIComponent(s)
// Токен Meta читается здесь, а не в handler: через него он прошёл бы четырьмя
// параметрами сквозь обработку обновлений и тик, нужен же он одной сводке.
const metaToken = () => (process.env.META_ACCESS_TOKEN || '').trim().replace(/^["']|["']$/g, '')
// В базе встречаются оба написания — 'story' и 'stories'.
const isStory = t => String(t || '').startsWith('stor')
const addDays = (iso, n) =>
  new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
