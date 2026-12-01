// Цели рекламных кампаний и то, чем меряется каждая.
//
// Раньше всё мерилось перепиской: кампания на трафик или охват показывалась
// с «0 переписок», общая цена переписки делилась на весь бюджет, включая
// чужие цели, а разбор ИИ ругал такие кампании за то, чего они и не должны
// давать. Здесь у каждой кампании определяется её цель, и судят её только
// по своей метрике.
//
// Модуль чистый, без браузерных зависимостей: его читают экраны, выгрузка,
// телеграм-бот и сервер разбора ИИ.

/* ─────────────────────────────── Цели ─────────────────────────────────── */

// unit: формы слова для 1, 2, 5.
export const GOALS = {
  messages: {
    label: 'Переписки', unit: ['переписка', 'переписки', 'переписок'],
    resultLabel: 'Переписки', costLabel: 'Цена переписки',
  },
  leads: {
    label: 'Лид-форма', unit: ['лид', 'лида', 'лидов'],
    resultLabel: 'Лиды', costLabel: 'Цена лида',
  },
  traffic: {
    label: 'Трафик', unit: ['клик по ссылке', 'клика по ссылке', 'кликов по ссылке'],
    resultLabel: 'Клики по ссылке', costLabel: 'Цена клика',
  },
  engagement: {
    label: 'Вовлечённость', unit: ['вовлечение', 'вовлечения', 'вовлечений'],
    resultLabel: 'Вовлечения', costLabel: 'Цена вовлечения',
  },
  reach: {
    label: 'Охват', unit: ['человек', 'человека', 'человек'],
    resultLabel: 'Охват', costLabel: 'CPM',
  },
  other: {
    label: 'Другие цели', unit: ['', '', ''],
    resultLabel: 'Результат', costLabel: '',
  },
}

// Порядок показа: сначала то, что приносит заявки.
export const GOAL_ORDER = ['messages', 'leads', 'traffic', 'engagement', 'reach', 'other']

// Цель группы объявлений важнее цели кампании: «Вовлечённость» в Meta это и
// переписки, и реакции на пост, и разделить их можно только по тому, на что
// оптимизирована группа и куда ведёт объявление.
const BY_OPTIMIZATION = {
  CONVERSATIONS: 'messages',
  REPLIES: 'messages',
  MESSAGING_PURCHASE_CONVERSION: 'messages',
  MESSAGING_APPOINTMENT_CONVERSION: 'messages',
  LEAD_GENERATION: 'leads',
  QUALITY_LEAD: 'leads',
  QUALITY_CALL: 'leads',
  LINK_CLICKS: 'traffic',
  LANDING_PAGE_VIEWS: 'traffic',
  VISIT_INSTAGRAM_PROFILE: 'traffic',
  PROFILE_VISIT: 'traffic',
  POST_ENGAGEMENT: 'engagement',
  THRUPLAY: 'engagement',
  TWO_SECOND_CONTINUOUS_VIDEO_VIEWS: 'engagement',
  PAGE_LIKES: 'engagement',
  EVENT_RESPONSES: 'engagement',
  PROFILE_AND_PAGE_ENGAGEMENT: 'engagement',
  REACH: 'reach',
  IMPRESSIONS: 'reach',
  AD_RECALL_LIFT: 'reach',
}

const MESSAGING_DESTINATIONS = new Set([
  'MESSENGER', 'INSTAGRAM_DIRECT', 'WHATSAPP',
  'MESSAGING_MESSENGER_WHATSAPP', 'MESSAGING_INSTAGRAM_DIRECT_MESSENGER',
  'MESSAGING_INSTAGRAM_DIRECT_WHATSAPP', 'MESSAGING_INSTAGRAM_DIRECT_MESSENGER_WHATSAPP',
])

const BY_OBJECTIVE = {
  MESSAGES: 'messages',
  OUTCOME_LEADS: 'leads', LEAD_GENERATION: 'leads',
  OUTCOME_TRAFFIC: 'traffic', LINK_CLICKS: 'traffic',
  OUTCOME_ENGAGEMENT: 'engagement', POST_ENGAGEMENT: 'engagement',
  VIDEO_VIEWS: 'engagement', PAGE_LIKES: 'engagement',
  OUTCOME_AWARENESS: 'reach', REACH: 'reach', BRAND_AWARENESS: 'reach',
}

function adsetGoal(s) {
  if (!s) return null
  if (MESSAGING_DESTINATIONS.has(s.destination_type) && s.optimization_goal !== 'LEAD_GENERATION') return 'messages'
  return BY_OPTIMIZATION[s.optimization_goal] || null
}

/**
 * Цель кампании.
 *
 * @param c кампания из Meta: objective и, если запрошены, adsets.data
 * @param m числа кампании (adNumbers): подсказка, когда групп объявлений нет
 */
export function campaignGoal(c, m = null) {
  const votes = {}
  for (const s of c?.adsets?.data || []) {
    const g = adsetGoal(s)
    if (g) votes[g] = (votes[g] || 0) + 1
  }
  const voted = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]
  if (voted) return voted[0]

  // Групп нет (старый ответ сервера или нет прав): угадываем по результату.
  const byObj = BY_OBJECTIVE[c?.objective]
  if ((c?.objective === 'OUTCOME_ENGAGEMENT' || c?.objective === 'OUTCOME_LEADS' || c?.objective === 'OUTCOME_SALES')
    && m?.messages > 0 && !(m.leads > 0)) return 'messages'
  return byObj || 'other'
}

/* ─────────────────────────────── Числа ────────────────────────────────── */

function action(actions, types) {
  if (!Array.isArray(actions)) return 0
  // Типы перечислены по приоритету: берём первый, у которого есть значение.
  for (const t of types) {
    const hit = actions.find(a => a.action_type === t)
    const v = hit ? parseFloat(hit.value) || 0 : 0
    if (v > 0) return v
  }
  return 0
}

// Поля, которые складываются между кампаниями и кабинетами. Остальное
// (частота, CPM, CTR) пересчитывается из сумм.
const ADDITIVE = [
  'spend', 'reach', 'impressions', 'clicks', 'linkClicks', 'landingViews',
  'messages', 'leads', 'engagement', 'reactions', 'comments', 'saves', 'shares', 'videoViews',
]

function derive(m) {
  m.frequency = m.reach > 0 ? m.impressions / m.reach : 0
  m.cpm = m.impressions > 0 ? (m.spend / m.impressions) * 1000 : 0
  m.ctr = m.impressions > 0 ? (m.clicks / m.impressions) * 100 : 0
  m.linkCtr = m.impressions > 0 ? (m.linkClicks / m.impressions) * 100 : 0
  return m
}

/** Строка insights Meta → все числа, какие могут понадобиться любой цели. */
export function adNumbers(st) {
  if (!st) return null
  const f = k => parseFloat(st[k]) || 0
  const a = st.actions
  const m = {
    spend: f('spend'),
    reach: f('reach'),
    impressions: f('impressions'),
    clicks: f('clicks'),
    linkClicks: f('inline_link_clicks') || action(a, ['link_click']),
    landingViews: action(a, ['landing_page_view', 'omni_landing_page_view']),
    messages: action(a, [
      'onsite_conversion.messaging_conversation_started_7d',
      'onsite_conversion.total_messaging_connection',
    ]),
    leads: action(a, ['lead', 'onsite_conversion.lead_grouped', 'leadgen_grouped', 'offsite_conversion.fb_pixel_lead']),
    engagement: action(a, ['post_engagement']),
    reactions: action(a, ['post_reaction']),
    comments: action(a, ['comment']),
    saves: action(a, ['onsite_conversion.post_save']),
    shares: action(a, ['post']),
    videoViews: action(a, ['video_view']),
  }
  derive(m)
  // Meta считает CPM, частоту и CTR сама, и её цифры точнее наших, когда есть.
  if (st.frequency) m.frequency = f('frequency')
  if (st.cpm) m.cpm = f('cpm')
  if (st.ctr) m.ctr = f('ctr')
  if (st.inline_link_click_ctr) m.linkCtr = f('inline_link_click_ctr')
  return m
}

export function sumNumbers(list) {
  const out = Object.fromEntries(ADDITIVE.map(k => [k, 0]))
  for (const m of list) {
    if (!m) continue
    for (const k of ADDITIVE) out[k] += m[k] || 0
  }
  return derive(out)
}

/** Главный результат цели и его цена. */
export function goalResult(goal, m) {
  if (!m) return { value: null, cost: null }
  const per = v => (v > 0 ? m.spend / v : null)
  switch (goal) {
    case 'messages': return { value: m.messages, cost: per(m.messages) }
    case 'leads': return { value: m.leads, cost: per(m.leads) }
    case 'traffic': return { value: m.linkClicks, cost: per(m.linkClicks) }
    case 'engagement': return { value: m.engagement, cost: per(m.engagement) }
    case 'reach': return { value: m.reach, cost: m.cpm || null }
    default: return { value: null, cost: null }
  }
}

/* ───────────────────────── Формат для людей ───────────────────────────── */

export function plural(n, [one, few, many]) {
  const a = Math.abs(Math.round(n))
  const m10 = a % 10
  const m100 = a % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

const isNum = n => n !== null && n !== undefined && !isNaN(n)
export const fmtNum = n => (isNum(n) ? Math.round(n).toLocaleString('ru-RU') : '—')
export const fmtCompact = n => (!isNum(n) ? '—' : n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'K' : fmtNum(n))
// Копеечные цены (вовлечение, клик) с тремя знаками: «$0.01» скрывало бы
// разницу между $0.006 и $0.014, а это вдвое.
export const fmtMoney = n => (!(isNum(n) && n > 0) ? '—'
  : '$' + (n >= 100 ? Math.round(n).toLocaleString('ru-RU') : n < 0.1 ? n.toFixed(3) : n.toFixed(2)))
export const fmtPct = n => (isNum(n) && n > 0 ? n.toFixed(2) + '%' : '—')
export const fmtFreq = n => (isNum(n) && n > 0 ? n.toFixed(2) : '—')

/** «45 переписок · $1.20» — главная строка цели. */
export function goalLine(goal, m) {
  const g = GOALS[goal]
  const { value, cost } = goalResult(goal, m)
  if (goal === 'other') return `потрачено ${fmtMoney(m?.spend)}`
  if (goal === 'reach') return `охват ${fmtCompact(value)} · CPM ${fmtMoney(cost)}`
  return `${fmtNum(value)} ${plural(value || 0, g.unit)} · ${cost ? 'по ' + fmtMoney(cost) : 'результата нет'}`
}

/**
 * Метрики, по которым судят цель, в порядке важности: [подпись, значение].
 * Первые две всегда результат и его цена.
 */
export function goalMetrics(goal, m) {
  if (!m) return []
  const g = GOALS[goal] || GOALS.other
  const { value, cost } = goalResult(goal, m)
  const reach = ['Охват', fmtNum(m.reach)]
  const freq = ['Частота', fmtFreq(m.frequency)]
  const cpm = ['CPM', fmtMoney(m.cpm)]
  const ctr = ['CTR', fmtPct(m.ctr)]
  const spend = ['Потрачено', fmtMoney(m.spend)]

  switch (goal) {
    case 'messages':
    case 'leads':
      return [[g.resultLabel, fmtNum(value)], [g.costLabel, fmtMoney(cost)], spend, ctr, cpm, reach, freq]
    case 'traffic':
      return [
        [g.resultLabel, fmtNum(value)], [g.costLabel, fmtMoney(cost)], spend,
        ['CTR по ссылке', fmtPct(m.linkCtr)],
        ['Просмотры страницы', fmtNum(m.landingViews)],
        ['Цена просмотра', fmtMoney(m.landingViews > 0 ? m.spend / m.landingViews : null)],
        cpm, reach,
      ]
    case 'engagement':
      return [
        [g.resultLabel, fmtNum(value)], [g.costLabel, fmtMoney(cost)], spend,
        ['Реакции', fmtNum(m.reactions)], ['Комментарии', fmtNum(m.comments)],
        ['Сохранения', fmtNum(m.saves)], ['Репосты', fmtNum(m.shares)],
        reach, cpm,
      ]
    case 'reach':
      return [reach, cpm, spend, freq, ['Показы', fmtNum(m.impressions)], ctr]
    default:
      return [spend, reach, ['Клики', fmtNum(m.clicks)], ctr, cpm]
  }
}

/* ─────────────────────── Кампании и сводка по целям ───────────────────── */

/**
 * Кампании из ответа Meta → [{ id, name, status, objective, goal, m }],
 * только те, что крутились за период, по убыванию расхода.
 */
export function prepareCampaigns(raw) {
  return (raw || [])
    .map(c => {
      const m = adNumbers(c.insights?.data?.[0])
      return {
        id: c.id, name: c.name, status: c.effective_status || c.status, objective: c.objective,
        goal: campaignGoal(c, m), m,
      }
    })
    .filter(c => c.m && (c.m.spend > 0 || c.m.impressions > 0))
    .sort((a, b) => b.m.spend - a.m.spend)
}

/**
 * Сводка по целям: { goal: { m, count } } в порядке GOAL_ORDER.
 *
 * accountSpend нужен, чтобы деньги, не попавшие ни в одну кампанию из
 * списка (удалённые кампании, обрезка по лимиту), не исчезли, а легли
 * в «другие цели».
 */
export function goalsSummary(camps, accountSpend = null) {
  const by = {}
  for (const c of camps) (by[c.goal] ||= []).push(c.m)
  const out = []
  for (const goal of GOAL_ORDER) {
    if (by[goal]) out.push({ goal, count: by[goal].length, m: sumNumbers(by[goal]) })
  }
  const listed = camps.reduce((s, c) => s + c.m.spend, 0)
  const rest = (accountSpend || 0) - listed
  if (rest > 0.5) {
    const other = out.find(x => x.goal === 'other')
    if (other) other.m = derive({ ...other.m, spend: other.m.spend + rest })
    else out.push({ goal: 'other', count: 0, m: derive({ ...sumNumbers([]), spend: rest }) })
  }
  return out
}

/** Сложить сводки нескольких кабинетов. */
export function mergeSummaries(summaries) {
  const by = {}
  for (const s of summaries) for (const x of s || []) (by[x.goal] ||= []).push(x)
  return GOAL_ORDER.filter(g => by[g]).map(goal => ({
    goal,
    count: by[goal].reduce((s, x) => s + x.count, 0),
    m: sumNumbers(by[goal].map(x => x.m)),
  }))
}

/** Кабинет целиком: числа, кампании, сводка по целям. */
export function accountAds(stats, rawCampaigns) {
  const m = adNumbers(stats)
  const camps = prepareCampaigns(rawCampaigns)
  return { m, camps, goals: m ? goalsSummary(camps, m.spend) : [] }
}

/* ───────────────────────────── Запрос к Meta ──────────────────────────── */

// Одни и те же поля у сервера экрана и у бота: иначе экран и /target
// однажды разойдутся в цифрах.
export const INSIGHT_FIELDS =
  'reach,impressions,frequency,cpm,clicks,ctr,inline_link_clicks,inline_link_click_ctr,spend,actions,cost_per_action_type'

/**
 * Поля кампаний. Группы объявлений нужны, чтобы отличить переписки от
 * вовлечённости публикации: у Meta это одна и та же цель кампании.
 *
 * @param insightsWindow 'insights.date_preset(last_7d)' или с time_range
 * @param withAdsets     false — запасной запрос, если вложенные группы не отдались
 */
export function campaignFields(insightsWindow, withAdsets = true) {
  return 'name,status,effective_status,objective,' +
    (withAdsets ? 'adsets.limit(25){optimization_goal,destination_type},' : '') +
    `${insightsWindow}{${INSIGHT_FIELDS}}`
}
