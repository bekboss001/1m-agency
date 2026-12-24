// Instagram клиента в его карточке: подписчики, цифры периода, выводы, лучшее.
//
// Порядок от «что происходит» к «что с этим делать». Выводы считает
// lib/insights.js по правилам, поэтому любую фразу можно повторить клиенту.

import { useState, useEffect } from 'react'
import { ExternalLink } from 'lucide-react'
import { today } from '../lib/tz'
import { addDaysIso } from '../lib/staffKpi'
import { fetchInstagramAnalytics, saveInstagramSnapshot, fetchInstagramSnapshots } from '../lib/instagram'
import { buildInsights, secondMetric, likesByFormat } from '../lib/insights'
import { RowList } from './Screen'
import { dayMonth, dayMon } from './words'

const PERIODS = [7, 14, 30]
const num = n => (n == null ? '–' : Math.round(n).toLocaleString('ru-RU'))
const compact = n => (n == null ? '–' : n >= 10000 ? `${(n / 1000).toFixed(1).replace('.', ',')}К` : num(n))
const cap = s => s.replace(/^./, x => x.toUpperCase())

export default function ClientStats({ client, ads }) {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null) // { key, a, error }
  const [history, setHistory] = useState([])
  const [turn, setTurn] = useState(0)

  const accountId = client?.instagram_account_id
  const until = today()
  const since = addDaysIso(until, 1 - days)
  const key = `${accountId} ${since} ${until}`

  useEffect(() => {
    if (!accountId) return
    let on = true
    setData(null)
    ;(async () => {
      const { data: a, error } = await fetchInstagramAnalytics(accountId, since, until)
      if (!on) return
      setData({ a, error: error?.message })
      if (error) return
      // Замер за сегодня пишем при каждом просмотре: уникальный индекс не даст
      // размножиться, а история подписчиков копится сама, без расписания.
      if (a.profile?.followers != null) await saveInstagramSnapshot(accountId, a.profile.followers, a.profile.mediaCount)
      const { data: h } = await fetchInstagramSnapshots(accountId)
      if (on) setHistory((h || []).filter(x => x.followers != null))
    })()
    return () => { on = false }
  }, [key, turn]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!accountId) return null
  const a = data?.a
  const second = secondMetric(a)
  const grown = history.length > 1 ? history[history.length - 1].followers - history[0].followers : 0
  const insights = a ? buildInsights({ analytics: a, snapshots: history, ads, client, days }) : []
  const formats = a?.posts.count > 0 ? likesByFormat(a.posts).split(' · ').filter(Boolean).join(', ') : ''

  return (
    <>
      <section>
        <div className="nh-head"><h2>Instagram</h2></div>
        <div className="nh-seg">
          {PERIODS.map(p => <button key={p} aria-pressed={days === p} onClick={() => setDays(p)}>{p} дней</button>)}
        </div>
        {!data && <div className="nh-wait" style={{ marginTop: 10 }} role="status" aria-label="Считаем"><i /></div>}
        {data?.error && <div className="nh-card nh-note" style={{ marginTop: 10 }}>Instagram не ответил: {data.error}. <button className="nh-more" onClick={() => setTurn(t => t + 1)}>Повторить</button></div>}
        {a && (
          <div className="nh-card nh-spend nh-insta">
            <h3>Подписчики</h3>
            <div className="sum"><b>{num(a.profile.followers)}</b><span>{grown !== 0 ? `${grown > 0 ? '+' : '−'}${num(Math.abs(grown))} с ${dayMonth(history[0].taken_on)}` : history.length > 1 ? `без изменений с ${dayMonth(history[0].taken_on)}` : 'история копится'}</span></div>
            {history.length > 2 && <Spark history={history} />}
            <dl className="nh-metrics">
              {[['Охват', compact(a.insights.reach?.total)], [cap(second.label), compact(second.value)], ['Публикаций', a.posts.count], ['Лайков', compact(a.posts.likes)], ['Лайков на пост', num(a.posts.avgLikes)], ['Комментариев', num(a.posts.comments)]]
                .filter(([k], i, all) => all.findIndex(x => x[0] === k) === i)
                .map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
            {(formats || a.posts.likesHidden > 0) && <p>{formats && `Лайки по форматам: ${formats}.`}{a.posts.likesHidden > 0 && ` У ${a.posts.likesHidden} публ. лайки скрыты и в сумму не вошли.`}</p>}
          </div>
        )}
      </section>

      {insights.length > 0 && (
        <section>
          <div className="nh-head"><h2>Что говорят цифры</h2></div>
          <div className="nh-card nh-says">
            {insights.map(i => <p key={i.id} className={i.tone}>{i.text}</p>)}
          </div>
        </section>
      )}

      {a?.top.length > 0 && (
        <section>
          <div className="nh-head"><h2>Лучшие публикации</h2><span>лайки и комментарии</span></div>
          <RowList items={a.top} shown={3}>
            {(p, i) => (
              <a key={p.permalink || i} className="row" href={p.permalink} target="_blank" rel="noreferrer">
                <span className="txt two"><strong>{p.caption || 'Без подписи'}</strong><span>{p.date && dayMon(p.date.slice(0, 10))}</span></span>
                <span className="cost"><b>{num(p.likes + p.comments)}</b></span>
                <ExternalLink className="go" size={16} strokeWidth={1.7} />
              </a>
            )}
          </RowList>
        </section>
      )}
    </>
  )
}

// Шкала от минимума, а не от нуля: у аккаунта на восемь тысяч подписчиков
// прирост в полсотни на полной шкале был бы неразличим.
function Spark({ history }) {
  const vals = history.map(h => h.followers)
  const min = Math.min(...vals)
  const span = Math.max(...vals) - min || 1
  return (
    <div className="nh-days" aria-hidden="true">
      <div className="plot">{history.map(h => <i key={h.taken_on}><u style={{ height: `${((h.followers - min) / span) * 84 + 16}%` }} /></i>)}</div>
      <p><span>{dayMonth(history[0].taken_on)}</span><span>{dayMonth(history[history.length - 1].taken_on)}</span></p>
    </div>
  )
}
