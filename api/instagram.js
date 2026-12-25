// Instagram через Graph API. Токен Meta живёт на сервере, как и в meta-insights.
//
// Действия:
//   accounts  — перечислить бизнес-аккаунты Instagram, доступные токену;
//   stats     — посчитать посты одного аккаунта за период;
//   analytics — статистика аккаунта за период;
//   day       — сегодняшние сторис и посты клиентов с картинками, для главной;
//   preview   — проверка сверки без записи.
//
// Считаются посты, карусели и reels — всё, что попадает в /media. Сторис туда
// не входят: у них отдельная точка и время жизни сутки, суточный пересчёт их
// всё равно не поймал бы. По решению заказчика сторис в план не входят.

import { anchorDay, periodOf, previousPeriod, astanaToday } from '../server/contractPeriod.js'
import { buildLedger } from '../server/ledger.js'
import { GRAPH, collect, fetchFeed, fetchDay } from '../server/igMedia.js'
import { astanaClock, astanaMs, STORIES_START } from '../server/tgSchedule.js'
import { computeSync, rowIssues, feedStart } from '../server/syncEngine.js'
import { contentWindow, planContentSync } from '../server/contentSync.js'
import { clip } from '../server/text.js'
import { isAdmin, isStaff } from '../server/authz.js'

async function getJson(url) {
  const res = await fetch(url)
  return res.json()
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')

  if (req.method !== 'POST') return res.status(405).json({ error: 'Метод не поддерживается' })

  const metaToken = (process.env.META_ACCESS_TOKEN || '').trim().replace(/^["']|["']$/g, '')
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY

  if (!metaToken) return res.status(500).json({ error: 'Сервер не сконфигурирован: нет META_ACCESS_TOKEN' })
  if (!supabaseUrl || !supabaseAnonKey) return res.status(500).json({ error: 'Сервер не сконфигурирован: нет доступа к Supabase' })

  const accessToken = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!accessToken) return res.status(401).json({ error: 'Не авторизован' })

  const sbHeaders = { apikey: supabaseAnonKey, Authorization: `Bearer ${accessToken}` }

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: sbHeaders })
  if (!userRes.ok) return res.status(401).json({ error: 'Сессия недействительна' })
  const user = await userRes.json()

  const action = req.body?.action

  // Права проверяем не одинаково для всех действий. Перечисление аккаунтов —
  // это обход всех бизнес-портфолио агентства, он остаётся за администратором.
  // Статистику по одному аккаунту смотрит любой сотрудник: её открывают из
  // карточки клиента, в том числе со своих телефонов, но только по своим
  // клиентам (проверка ниже). Проверка сверки с КП
  // тоже админская: она читает план и ленту всех клиентов подряд. Вошедший,
  // но не одобренный — не сотрудник и не получает ничего (server/authz.js).
  const profileRes = await fetch(
    `${supabaseUrl}/rest/v1/profiles?select=role,is_approved&id=eq.${encodeURIComponent(user.id)}`,
    { headers: sbHeaders },
  )
  const [profile] = profileRes.ok ? await profileRes.json() : []
  if (!isStaff(profile)) return res.status(403).json({ error: 'Недостаточно прав' })
  if ((action === 'accounts' || action === 'preview') && !isAdmin(profile)) {
    return res.status(403).json({ error: 'Недостаточно прав' })
  }

  /* ─────────────────────────── Список аккаунтов ─────────────────────────── */

  if (action === 'accounts') {
    try {
      const found = new Map()
      const fields = 'name,instagram_business_account%7Bid,username%7D'

      // Страницы, где админ сам пользователь.
      const own = await collect(`${GRAPH}/me/accounts?fields=${fields}&limit=100&access_token=${metaToken}`)
      for (const p of own.out) {
        if (p.instagram_business_account) {
          found.set(p.instagram_business_account.id, {
            id: p.instagram_business_account.id,
            username: p.instagram_business_account.username,
            page_name: p.name,
            business_name: null,
          })
        }
      }

      // Страницы клиентов лежат в их собственных портфолио, а не в нашем —
      // через /me/accounts они не видны, только через обход бизнесов.
      const biz = await collect(`${GRAPH}/me/businesses?fields=id,name&limit=100&access_token=${metaToken}`)
      if (biz.error) {
        return res.status(502).json({
          error: biz.error.code === 100
            ? 'Токену не хватает разрешения business_management'
            : biz.error.message,
        })
      }

      for (const b of biz.out) {
        for (const edge of ['owned_pages', 'client_pages']) {
          const r = await collect(`${GRAPH}/${b.id}/${edge}?fields=${fields}&limit=100&access_token=${metaToken}`)
          for (const p of r.out) {
            if (!p.instagram_business_account) continue
            const ig = p.instagram_business_account
            if (!found.has(ig.id)) {
              found.set(ig.id, { id: ig.id, username: ig.username, page_name: p.name, business_name: b.name })
            }
          }
        }
      }

      const list = [...found.values()].sort((a, b) => a.username.localeCompare(b.username))
      return res.status(200).json({ accounts: list, portfolios: biz.out.length })
    } catch (e) {
      console.error('instagram accounts:', e)
      return res.status(502).json({ error: 'Не удалось получить список аккаунтов' })
    }
  }

  // Сотрудник смотрит только аккаунты своих клиентов. Спрашиваем базу под его
  // же токеном: чужого клиента она не отдаст (db/staff_own_clients.sql).
  if ((action === 'stats' || action === 'analytics') && !isAdmin(profile)) {
    const id = String(req.body?.accountId ?? '')
    const own = /^\d{5,32}$/.test(id) && await fetch(
      `${supabaseUrl}/rest/v1/clients?select=id&instagram_account_id=eq.${id}&limit=1`, { headers: sbHeaders },
    ).then(r => (r.ok ? r.json() : []))
    if (!own?.length) return res.status(403).json({ error: 'Это не ваш клиент' })
  }

  /* ──────────────────────── Статистика по аккаунту ──────────────────────── */

  // Два режима счёта:
  //   after         — публикации строго позже указанного момента (доборный
  //                   пересчёт, которым пользуется кнопка «Подтянуть»);
  //   since + until — публикации внутри окна (первая сверка, когда точки
  //                   отсчёта ещё нет).
  if (action === 'stats') {
    const { accountId, since, until, after } = req.body || {}
    const DATE = /^\d{4}-\d{2}-\d{2}$/

    if (!/^\d{5,32}$/.test(String(accountId ?? ''))) {
      return res.status(400).json({ error: 'Некорректный accountId' })
    }

    const afterMs = after ? Date.parse(after) : null
    if (after && Number.isNaN(afterMs)) {
      return res.status(400).json({ error: 'Некорректный момент отсчёта' })
    }
    if (!after && (!DATE.test(String(since ?? '')) || !DATE.test(String(until ?? '')))) {
      return res.status(400).json({ error: 'Некорректные даты периода' })
    }

    try {
      // Лента отсортирована от свежих к старым, поэтому обход можно прервать,
      // как только записи ушли за нижнюю границу.
      const url = `${GRAPH}/${accountId}/media?fields=id,timestamp,media_type&limit=100&access_token=${metaToken}`
      const { out, error } = await collect(url, items => {
        const last = items[items.length - 1]
        if (!last) return false
        return afterMs !== null
          ? Date.parse(last.timestamp) <= afterMs
          : last.timestamp.slice(0, 10) < since
      })

      if (error) {
        return res.status(502).json({
          error: error.code === 190
            ? 'Токен Meta не принят. Проверьте META_ACCESS_TOKEN в настройках Vercel.'
            : error.message,
        })
      }

      const picked = afterMs !== null
        ? out.filter(m => Date.parse(m.timestamp) > afterMs)
        : out.filter(m => {
            const d = m.timestamp.slice(0, 10)
            return d >= since && d <= until
          })

      // Последняя публикация — по всей ленте, а не только по выборке: если за
      // период не публиковали, важно знать, когда публиковали в прошлый раз.
      const lastPost = out.length ? out[0].timestamp.slice(0, 10) : null

      return res.status(200).json({
        count: picked.length,
        lastPost,
        // Точный момент самой свежей публикации в ленте — он становится новой
        // точкой отсчёта. Именно момент, а не дата: если за день вышло два
        // поста, по дате их не различить и один потерялся бы.
        lastAt: out.length ? out[0].timestamp : null,
        byType: {
          image: picked.filter(m => m.media_type === 'IMAGE').length,
          video: picked.filter(m => m.media_type === 'VIDEO').length,
          carousel: picked.filter(m => m.media_type === 'CAROUSEL_ALBUM').length,
        },
      })
    } catch (e) {
      console.error('instagram stats:', e)
      return res.status(502).json({ error: 'Не удалось получить статистику' })
    }
  }

  /* ─────────────────────── Сегодняшний день клиентов ─────────────────────── */

  // Номера аккаунтов берём из базы, а не из запроса: приложение называет
  // клиентов, и посмотреть этим путём посторонний аккаунт нельзя.
  if (action === 'day') {
    const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
    const ids = Array.isArray(req.body?.clientIds) ? [...new Set(req.body.clientIds)] : []
    if (!ids.length || ids.length > 200 || !ids.every(id => UUID.test(String(id)))) {
      return res.status(400).json({ error: 'Некорректный список клиентов' })
    }

    try {
      const listRes = await fetch(
        `${supabaseUrl}/rest/v1/clients?select=id,instagram_account_id&is_active=is.true&instagram_account_id=not.is.null&id=in.(${ids.join(',')})`,
        { headers: sbHeaders },
      )
      if (!listRes.ok) return res.status(502).json({ error: 'Не удалось прочитать клиентов' })
      const queue = await listRes.json()

      const { date } = astanaClock()
      const from = astanaMs(date, STORIES_START)
      const clients = {}
      const worker = async () => {
        while (queue.length) {
          const c = queue.shift()
          clients[c.id] = await fetchDay(c.instagram_account_id, { from, today: date }, metaToken)
        }
      }
      await Promise.all(Array.from({ length: 10 }, worker))

      const failed = Object.values(clients).filter(c => c.error)
      if (failed.length) console.warn(`instagram day: без ответа ${failed.length}, первая ошибка: ${failed[0].error}`)
      return res.status(200).json({ date, clients })
    } catch (e) {
      console.error('instagram day:', e)
      return res.status(502).json({ error: 'Не удалось получить сегодняшние публикации' })
    }
  }

  /* ─────────────────────── Аналитика по аккаунту ───────────────────────── */

  if (action === 'analytics') {
    const { accountId, since, until } = req.body || {}
    const DATE = /^\d{4}-\d{2}-\d{2}$/

    if (!/^\d{5,32}$/.test(String(accountId ?? ''))) {
      return res.status(400).json({ error: 'Некорректный accountId' })
    }
    if (!DATE.test(String(since ?? '')) || !DATE.test(String(until ?? ''))) {
      return res.status(400).json({ error: 'Некорректные даты периода' })
    }

    try {
      const profile = await getJson(
        `${GRAPH}/${accountId}?fields=username,followers_count,media_count&access_token=${metaToken}`,
      )
      if (profile.error) {
        return res.status(502).json({
          error: profile.error.code === 190
            ? 'Токен Meta не принят. Проверьте META_ACCESS_TOKEN в настройках Vercel.'
            : profile.error.message,
        })
      }

      // Каждую метрику запрашиваем отдельно: в одном запросе достаточно одного
      // неизвестного имени, чтобы Meta отклонила весь вызов, а состав метрик у
      // неё периодически меняется между версиями API.
      //
      // Два вида ответа. Ряд по дням (values) Meta отдаёт уже не для всех
      // метрик: profile_views, accounts_engaged, total_interactions теперь
      // только одним числом за период (metric_type=total_value), а старый
      // запрос по ним возвращает ошибку. Поэтому для каждой метрики свой
      // порядок попыток: охвату нужен ряд — по нему считается тренд, — прочим
      // хватает суммы.
      const from = Math.floor(Date.parse(since + 'T00:00:00Z') / 1000)
      const to = Math.floor(Date.parse(until + 'T23:59:59Z') / 1000)
      const base = `${GRAPH}/${accountId}/insights?period=day&since=${from}&until=${to}&access_token=${metaToken}`

      const asSeries = async metric => {
        const r = await getJson(`${base}&metric=${metric}`)
        const values = !r.error && r.data?.[0]?.values
        if (!values?.length) return null
        return {
          total: values.reduce((s, v) => s + (v.value || 0), 0),
          series: values.map(v => ({ date: v.end_time.slice(0, 10), value: v.value || 0 })),
        }
      }
      const asTotal = async metric => {
        const r = await getJson(`${base}&metric=${metric}&metric_type=total_value`)
        const tv = !r.error && r.data?.[0]?.total_value
        return tv && typeof tv.value === 'number' ? { total: tv.value } : null
      }
      const metric = async (name, order) => {
        for (const get of order) {
          const v = await get(name)
          if (v) return v
        }
        return null
      }

      const METRICS = {
        reach: [asSeries, asTotal],
        profile_views: [asTotal, asSeries],
        total_interactions: [asTotal],
        accounts_engaged: [asTotal, asSeries],
      }
      const insights = {}
      await Promise.all(Object.entries(METRICS).map(async ([name, order]) => {
        const v = await metric(name, order)
        if (v) insights[name] = v
      }))

      // Лента за период — обход прерывается, как только записи стали старше начала.
      const media = await collect(
        `${GRAPH}/${accountId}/media?fields=id,timestamp,media_type,media_product_type,like_count,comments_count,permalink,caption&limit=100&access_token=${metaToken}`,
        items => {
          const last = items[items.length - 1]
          return last && last.timestamp.slice(0, 10) < since
        },
      )

      const posts = (media.out || []).filter(m => {
        const d = m.timestamp.slice(0, 10)
        return d >= since && d <= until
      })

      // Если у публикации скрыт счётчик лайков (так часто делают с reels),
      // лента не отдаёт like_count вовсе, и такая публикация считалась бы
      // нулём. Владельцу аккаунта лайки при этом видны в статистике самой
      // публикации — добираем их оттуда.
      await Promise.all(posts.filter(p => typeof p.like_count !== 'number').map(async p => {
        const r = await getJson(`${GRAPH}/${p.id}/insights?metric=likes&access_token=${metaToken}`)
        const row = !r.error && r.data?.[0]
        const v = row?.total_value?.value ?? row?.values?.[0]?.value
        if (typeof v === 'number') p.like_count = v
        else p.likesHidden = true
      }))

      const likes = posts.reduce((s, p) => s + (p.like_count || 0), 0)
      const comments = posts.reduce((s, p) => s + (p.comments_count || 0), 0)

      // Разбивка по форматам: без неё нельзя ответить на главный вопрос
      // контент-плана — что снимать больше, а что не окупает съёмку. Reels
      // отделены от прочего видео по media_product_type: media_type у них
      // тот же VIDEO.
      const byType = {}
      for (const p of posts) {
        const t = p.media_product_type === 'REELS' ? 'REELS' : (p.media_type || 'OTHER')
        const b = byType[t] || (byType[t] = { count: 0, likes: 0, comments: 0 })
        b.count++
        b.likes += p.like_count || 0
        b.comments += p.comments_count || 0
      }
      for (const b of Object.values(byType)) {
        b.avgEngagement = Math.round((b.likes + b.comments) / b.count)
      }

      const top = [...posts]
        .sort((a, b) => ((b.like_count || 0) + (b.comments_count || 0)) - ((a.like_count || 0) + (a.comments_count || 0)))
        .slice(0, 3)
        .map(p => ({
          date: p.timestamp.slice(0, 10),
          type: p.media_product_type === 'REELS' ? 'REELS' : p.media_type,
          likes: p.like_count || 0,
          comments: p.comments_count || 0,
          permalink: p.permalink,
          caption: clip(p.caption, 90),
        }))

      return res.status(200).json({
        profile: {
          username: profile.username,
          followers: profile.followers_count ?? null,
          mediaCount: profile.media_count ?? null,
        },
        insights,
        posts: {
          count: posts.length,
          likes,
          comments,
          avgLikes: posts.length ? Math.round(likes / posts.length) : 0,
          // Публикации, чьих лайков не отдали ни лента, ни статистика: они
          // в сумме нулём, и интерфейс об этом предупреждает.
          likesHidden: posts.filter(p => p.likesHidden).length,
          avgComments: posts.length ? Math.round((comments / posts.length) * 10) / 10 : 0,
          lastPost: media.out?.[0]?.timestamp.slice(0, 10) || null,
          byType,
        },
        top,
      })
    } catch (e) {
      console.error('instagram analytics:', e)
      return res.status(502).json({ error: 'Не удалось получить аналитику' })
    }
  }

  /* ─────────────── Сверка с контент-планом: проверка без записи ─────────────── */

  // Показывает то же, что запишет сверка (api/sync.js), но ничего не пишет:
  // расчёт счётчиков один, server/syncEngine.js, решения по контент-плану
  // тоже одни, server/contentSync.js. Для уже разобранных публикаций отчёт
  // показывает записанное решение, для остальных то, что сверка сделает.
  if (action === 'preview') {
    const clientId = String(req.body?.clientId ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(clientId)) {
      return res.status(400).json({ error: 'Некорректный clientId' })
    }

    const sb = async path => {
      const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers: sbHeaders })
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 200)}`)
      return r.json()
    }

    try {
      const [client] = await sb(
        `clients?select=id,name,is_active,total_posts,published_posts,carry_posts,posts_adjust,period_plan,period_day,last_post_date,contract_end,instagram_synced_at,instagram_account_id,instagram_username&id=eq.${clientId}`,
      )
      if (!client) return res.status(404).json({ error: 'Клиент не найден' })

      const head = {
        clientId,
        name: client.name,
        account: client.instagram_username || null,
        // Очередь: таблицу ещё ведут руками; периоды: её уже ведёт сверка.
        state: client.carry_posts === null ? 'queue' : 'periods',
        table: {
          planned: client.total_posts || 0,
          counted: client.published_posts || 0,
          carry: client.carry_posts,
          deadline: client.contract_end || null,
          lastPost: client.last_post_date || null,
        },
      }

      if (!client.is_active) return res.status(200).json({ ...head, skipped: 'stopped' })
      if (!client.instagram_account_id) return res.status(200).json({ ...head, skipped: 'no_account' })

      const today = astanaToday()
      const HISTORY = 12
      const issues = rowIssues(client, today)

      // Дни периодов: из сохранённого дня, иначе из «Договор до», иначе календарь.
      const anchor = client.period_day || anchorDay(client.contract_end)
      const monthNow = periodOf(anchor, today)
      let oldest = monthNow
      for (let i = 0; i < HISTORY; i++) oldest = previousPeriod(anchor, oldest)
      const since = issues.length
        ? oldest.startsOn
        : [oldest.startsOn, feedStart(client, today)].sort()[0]

      const w = contentWindow(anchor, today)
      const [{ media, error: feedError }, posts, mediaState, linkedRows] = await Promise.all([
        fetchFeed(client.instagram_account_id, [since, w.mediaFrom].sort()[0], metaToken),
        sb(
          `posts?select=id,title,publish_date,post_type,status&client_id=eq.${clientId}`
          + `&publish_date=gte.${w.postsFrom}&publish_date=lte.${w.postsTo}&order=publish_date`,
        ),
        sb(`instagram_media?select=id,link,post_id&client_id=eq.${clientId}&published_on=gte.${w.mediaFrom}`),
        sb(`instagram_media?select=post_id&client_id=eq.${clientId}&post_id=not.is.null`),
      ])
      if (feedError) return res.status(502).json({ error: feedError })

      const sync = issues.length ? null : computeSync({ row: client, media, today })

      // Текущий период: из расчёта записи, а если писать нельзя, только факт.
      const current = sync
        ? sync.current
        : { ...monthNow, planned: client.total_posts || 0, carryIn: null, due: null, done: media.filter(m => m.date >= monthNow.startsOn && m.date < monthNow.endsOn).length, carryOut: null }

      // История: итог каждого месяца отдельно. Перенос между прошлыми месяцами
      // хранится в client_months и показывается в карточке клиента.
      const history = buildLedger({
        planned: client.total_posts || 0, anchor, today, pubs: media.map(m => m.date), baseline: null, depth: HISTORY,
      }).history

      // Контент-план: записанные решения и то, что сверка сделает с остальным.
      const stateById = new Map(mediaState.map(r => [r.id, r]))
      const linkedPosts = new Set(linkedRows.map(r => String(r.post_id)))
      const postsById = new Map(posts.map(p => [String(p.id), p]))
      const windowMedia = media.filter(m => m.date >= w.mediaFrom)
      const openMedia = windowMedia.filter(m => !stateById.get(m.id)?.link)
      const candidates = posts.filter(p => p.post_type !== 'stories' && !linkedPosts.has(String(p.id)))
      const plan = planContentSync({ media: openMedia, posts: candidates, period: w.current, today })

      const decided = new Map()
      for (const l of plan.link) decided.set(l.media.id, { state: 'link', post: l.post, shift: l.shift, sameType: l.sameType, tie: l.tie })
      for (const m of plan.create) decided.set(m.id, { state: 'create' })
      for (const m of plan.skip) decided.set(m.id, { state: 'skip' })
      for (const m of plan.wait) decided.set(m.id, { state: 'wait' })

      const clock = ms => new Date(ms + 5 * 3600 * 1000).toISOString().slice(11, 16)
      const brief = p => ({ id: p.id, title: p.title, date: p.publish_date, type: p.post_type, status: p.status })
      const shiftOf = (m, post) => post ? Math.round((Date.parse(m.date) - Date.parse(post.publish_date)) / 86400000) : null

      const links = windowMedia.map(m => {
        const saved = stateById.get(m.id)
        const d = saved?.link
          ? (() => {
              const post = saved.post_id ? postsById.get(String(saved.post_id)) || null : null
              return { state: saved.link, post, shift: shiftOf(m, post), sameType: post ? post.post_type === m.kind : false, tie: false }
            })()
          : decided.get(m.id) || { state: 'wait' }
        return {
          date: m.date,
          time: clock(m.ms),
          kind: m.kind,
          permalink: m.permalink,
          caption: m.caption,
          state: d.state,
          post: d.post ? brief(d.post) : null,
          sameType: d.sameType ?? false,
          shift: d.shift ?? null,
          tie: d.tie ?? false,
        }
      })

      const willLink = new Set(plan.link.map(l => String(l.post.id)))
      const periodPosts = posts.filter(p => p.publish_date >= current.startsOn && p.publish_date < current.endsOn)
      const periodPlan = periodPosts.filter(p => p.post_type !== 'stories')
      const unmatched = periodPlan.filter(p => !linkedPosts.has(String(p.id)) && !willLink.has(String(p.id)))

      return res.status(200).json({
        ...head,
        today,
        anchor,
        planned: current.planned,
        issues,
        patch: sync?.patch || null,
        closed: sync?.closed || [],
        lastPost: media.length ? media[media.length - 1].date : null,
        current: {
          ...current,
          kpCount: periodPlan.length,
          kpStories: periodPosts.length - periodPlan.length,
          links,
          unmatched: unmatched.map(p => ({
            ...brief(p),
            // Отмечен руками, но в Instagram пары нет; не вышел в срок; ещё впереди.
            state: p.status === 'published' ? 'manual' : p.publish_date < today ? 'overdue' : 'upcoming',
          })),
        },
        history,
      })
    } catch (e) {
      console.error('instagram preview:', e)
      return res.status(502).json({ error: 'Не удалось построить отчёт: ' + e.message })
    }
  }

  return res.status(400).json({ error: 'Неизвестное действие' })
}
