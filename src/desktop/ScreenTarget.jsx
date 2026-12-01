// Экран «Таргет» на компьютере (редизайн 02.12.2026, design_handoff_1m_agency_redesign).
//
// Расход крупно с графиком по дням, цели карточками (клик фильтрует
// клиентов), таблица клиентов и панель «Разбор ИИ» справа.
//
// Шрифты и лаймовый — нынешние десктопные (решение владельца). Цифры и
// расчёты прежние: цели кампаний из src/lib/adGoals.js, загрузка и разбор из
// src/lib/targetAnalysis.js. Данные идут через /api/meta-insights.

import { useState, useEffect, useMemo, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { today, parseYmd } from '../lib/tz'
import { D, ARCHIVO, GROTESK, NUM } from './tokens'
import { Icon, LimeButton } from './ui'
import { targetReportText } from '../lib/targetReport'
import { GOALS, mergeSummaries, goalMetrics, goalResult, plural, fmtNum, fmtMoney, fmtCompact } from '../lib/adGoals'
import { loadAccounts, analysisPayload } from '../lib/targetAnalysis'
import { streamAi } from '../lib/streamAi'
import { sendToTelegram, chatsFor } from '../lib/telegramBot'

const PERIODS = [
  ['yesterday', 'Вчера'],
  ['today', 'Сегодня'],
  ['last_7d', '7 дней'],
  ['last_30d', '30 дней'],
  ['this_month', 'Этот месяц'],
]

// Цвета целей из макета.
const GOAL_COLOR = {
  messages: '#6aa8ff', leads: '#b78cff', traffic: '#4ade80',
  engagement: '#ff9f43', reach: '#ff7ac6', other: '#8a8a85',
}

const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const LABEL = { fontFamily: GROTESK, fontSize: 10.5, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: D.quiet }
const COLS = '170px minmax(110px,1fr) 150px 118px 80px 92px'

const money = fmtMoney
const dmy = s => (s ? s.slice(8, 10) + '.' + s.slice(5, 7) : '')

function addDays(iso, n) {
  const d = parseYmd(iso)
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

const resultText = (goal, m) => {
  const { value } = goalResult(goal, m)
  if (goal === 'other') return money(m.spend)
  if (goal === 'reach') return `${fmtCompact(value)} охват`
  return `${fmtNum(value)} ${plural(value || 0, GOALS[goal].unit)}`
}

// Главная цель клиента: где больше всего денег. «Другие цели» — только если
// больше ничего нет.
function mainGoal(goals, filter) {
  if (filter) return goals.find(g => g.goal === filter) || null
  const real = goals.filter(g => g.goal !== 'other')
  return [...(real.length ? real : goals)].sort((a, b) => b.m.spend - a.m.spend)[0] || null
}

export default function ScreenTarget() {
  const [clients, setClients] = useState([])
  const [rows, setRows] = useState([])
  const [period, setPeriod] = useState('last_7d')
  const [range, setRange] = useState(null)
  const [rangeOpen, setRangeOpen] = useState(false)
  const [draft, setDraft] = useState({ since: addDays(today(), -6), until: today() })
  const [client, setClient] = useState('all')
  const [openRow, setOpenRow] = useState(null)
  const [goalFilter, setGoalFilter] = useState(null)
  const [hoverBar, setHoverBar] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(null)
  const [updatedAt, setUpdatedAt] = useState(null)

  const [exportOpen, setExportOpen] = useState(false)
  const [exportBody, setExportBody] = useState('')
  const [showAI, setShowAI] = useState(true)
  const [analysis, setAnalysis] = useState('')
  const [analyzing, setAnalyzing] = useState(false)

  useEffect(() => {
    supabase.from('clients').select('id, name, color, meta_account_id')
      .eq('is_active', true).order('number')
      .then(({ data }) => setClients(data || []))
  }, [])

  const windowBody = useMemo(
    () => (range ? { since: range.since, until: range.until } : { datePreset: period }),
    [range, period],
  )

  const periodLabel = range
    ? `${dmy(range.since)} — ${dmy(range.until)}`
    : PERIODS.find(p => p[0] === period)?.[1] || ''

  const load = useCallback(async () => {
    const connected = clients.filter(c => c.meta_account_id)
    if (connected.length === 0) { setRows([]); setLoading(false); return }

    setLoading(true)
    setErr(null)

    const wanted = client !== 'all' ? connected.filter(c => c.id === client) : connected
    // Кампании грузятся всегда: без них не понять, на какие цели ушли деньги.
    const { rows: results, error: fail } = await loadAccounts(wanted, windowBody)
    if (fail) { setErr(fail); setLoading(false); return }

    const firstError = results.find(r => r.error)?.error
    if (firstError && results.every(r => !r.ads.m)) setErr(firstError)

    setRows(results)
    setUpdatedAt(new Date())
    setLoading(false)
  }, [clients, windowBody, client])

  useEffect(() => { load() }, [load])

  const total = useMemo(() => ({
    spend: rows.reduce((s, r) => s + (r.ads.m?.spend || 0), 0),
    goals: mergeSummaries(rows.map(r => r.ads.goals)),
  }), [rows])

  // Ряд расхода по дням, сложенный по всем кабинетам.
  const days = useMemo(() => {
    const by = new Map()
    for (const r of rows) for (const p of r.series) by.set(p.date, (by.get(p.date) || 0) + p.spend)
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-31).map(([date, v]) => ({ date, v }))
  }, [rows])

  const delta = useMemo(() => {
    if (days.length < 2) return null
    const prev = days[days.length - 2].v
    const last = days[days.length - 1].v
    if (!prev) return null
    return Math.round(((last - prev) / prev) * 100)
  }, [days])

  const perDay = days.length ? total.spend / days.length : 0
  const t = parseYmd(today())
  const monthDays = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()

  // Средняя цена результата по каждой цели: с ней сравнивается клиент.
  const avgCost = useMemo(() => Object.fromEntries(total.goals.map(g => [g.goal, goalResult(g.goal, g.m).cost])), [total])

  const shown = goalFilter ? rows.filter(r => r.ads.goals.some(g => g.goal === goalFilter)) : rows
  const maxSpend = Math.max(...rows.map(r => r.ads.m?.spend || 0), 1)
  const active = clients.find(c => c.id === client)

  function buildExport() {
    setExportOpen(true)
    setExportBody(targetReportText({
      rows: rows.map(r => ({ name: r.client.name, stats: r.stats, campaigns: r.campaigns, error: r.error })),
      periodLabel,
      dateLabel: new Date().toLocaleDateString('ru-RU'),
    }))
  }

  // Разбор по тем же числам, что на экране; прошлый период для сравнения
  // догружается по нажатию. Модель стоит денег, поэтому сама не запускается.
  async function analyze() {
    if (analyzing || rows.length === 0) return
    setShowAI(true)
    setAnalyzing(true)
    setAnalysis('')
    const payload = await analysisPayload({
      rows, windowBody, periodLabel,
      scope: client === 'all' ? 'все кабинеты' : (active?.name || ''),
    })
    const { text, error } = await streamAi(payload, partial => setAnalysis(partial))
    setAnalyzing(false)
    if (error) setAnalysis('Не удалось получить разбор.\n\n' + error)
    else if (!text.trim()) setAnalysis('Модель вернула пустой ответ. Попробуйте ещё раз.')
  }

  const maxDay = Math.max(...days.map(d => d.v), 1)
  const dense = days.length > 10

  return (
    <div style={{ height: '100%', display: 'flex', minHeight: 0 }}>
      <main style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '26px 28px 32px', display: 'flex', flexDirection: 'column', gap: 18 }}>

        {/* Тулбар */}
        <div style={{ flex: 'none', display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h1 style={{ margin: 0, fontFamily: ARCHIVO, fontSize: 32, fontWeight: 900, letterSpacing: '-0.02em', color: D.t1 }}>Таргет</h1>
            <span style={{ fontFamily: GROTESK, fontSize: 12.5, color: D.quiet }}>
              {updatedAt
                ? `Обновлено ${String(updatedAt.getHours()).padStart(2, '0')}:${String(updatedAt.getMinutes()).padStart(2, '0')} · ${clients.filter(c => c.meta_account_id).length} кабинетов`
                : 'Обновляем…'}
            </span>
          </div>
          <div style={{ flex: 1 }} />

          <div style={{ display: 'flex', padding: 4, borderRadius: 12, background: '#141414', gap: 2 }}>
            {PERIODS.map(([id, label]) => {
              const on = !range && period === id
              return (
                <button
                  key={id}
                  onClick={() => { setRange(null); setPeriod(id) }}
                  style={{
                    border: 'none', height: 32, padding: '0 12px', borderRadius: 9, cursor: 'pointer',
                    background: on ? D.lime : 'transparent', color: on ? D.onLime : D.t4,
                    fontFamily: GROTESK, fontSize: 13, fontWeight: 700,
                  }}
                >
                  {label}
                </button>
              )
            })}
            <button
              onClick={() => { setDraft(range || draft); setRangeOpen(v => !v) }}
              style={{
                border: 'none', height: 32, padding: '0 12px', borderRadius: 9, cursor: 'pointer',
                background: range ? D.lime : 'transparent', color: range ? D.onLime : D.t4,
                fontFamily: GROTESK, fontSize: 13, fontWeight: 700,
              }}
            >
              {range ? periodLabel : 'Свой'}
            </button>
          </div>

          <div style={{ position: 'relative', display: 'inline-flex' }}>
            <select
              value={client}
              onChange={e => { setClient(e.target.value); setOpenRow(null); setGoalFilter(null) }}
              style={{
                height: 40, appearance: 'none', WebkitAppearance: 'none', padding: '0 30px 0 14px', maxWidth: 200,
                borderRadius: 12, border: 'none', outline: 'none', background: '#141414',
                color: D.t1, fontFamily: GROTESK, fontSize: 13, fontWeight: 600, cursor: 'pointer',
              }}
            >
              <option value="all">Все клиенты</option>
              {clients.filter(c => c.meta_account_id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <span style={{ position: 'absolute', right: 11, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: D.mut }}>
              <Icon name="chevron" size={12} />
            </span>
          </div>

          <ToolBtn onClick={load}>Обновить</ToolBtn>
          <ToolBtn onClick={buildExport} disabled={loading || rows.length === 0}>Экспорт</ToolBtn>
          <button
            onClick={() => setShowAI(v => !v)}
            style={{
              height: 40, padding: '0 16px', borderRadius: 12, border: 'none', cursor: 'pointer',
              background: showAI ? D.limeBg : D.lime, color: showAI ? D.lime : D.onLime,
              fontFamily: GROTESK, fontSize: 13, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8,
            }}
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: showAI ? D.lime : D.onLime }} />
            Разбор ИИ
          </button>
        </div>

        {rangeOpen && (
          <div style={{
            flex: 'none', padding: 14, borderRadius: 14, background: '#101010', border: `1px solid ${D.b5}`,
            display: 'flex', alignItems: 'flex-end', gap: 10,
          }}>
            {[['since', 'С'], ['until', 'По']].map(([k, label]) => (
              <label key={k}>
                <span style={{ ...LABEL, display: 'block', marginBottom: 5 }}>{label}</span>
                <input
                  type="date" max={today()} value={draft[k]}
                  onChange={e => setDraft({ ...draft, [k]: e.target.value })}
                  style={{
                    height: 36, borderRadius: 9, border: 'none', outline: 'none', padding: '0 10px',
                    background: D.input2, color: D.t2, fontFamily: GROTESK, fontSize: 13, colorScheme: 'dark',
                  }}
                />
              </label>
            ))}
            <LimeButton onClick={() => {
              if (draft.since > draft.until) { setErr('Начало периода позже конца'); return }
              setRange({ ...draft }); setRangeOpen(false); setOpenRow(null)
            }}>
              Показать
            </LimeButton>
            {range && <ToolBtn onClick={() => { setRange(null); setRangeOpen(false) }} height={36}>Сбросить</ToolBtn>}
          </div>
        )}

        {err && (
          <div style={{ flex: 'none', padding: '10px 14px', borderRadius: 10, background: D.errBg, color: D.err, fontFamily: GROTESK, fontSize: 13 }}>
            {err}
          </div>
        )}

        {/* Расход */}
        <section style={{
          flex: 'none', display: 'grid', gridTemplateColumns: '300px 1fr', gap: 28,
          background: '#101010', border: `1px solid ${D.b5}`, borderRadius: 18, padding: '22px 24px',
        }}>
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 18 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={LABEL}>Потрачено · {periodLabel}</span>
              <span style={{ fontFamily: ARCHIVO, fontSize: 64, fontWeight: 900, letterSpacing: '-0.04em', lineHeight: 0.95, color: D.white, ...NUM }}>
                {loading ? '···' : money(total.spend)}
              </span>
              {delta !== null && !loading && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontFamily: GROTESK, fontSize: 13 }}>
                  <span style={{
                    padding: '3px 8px', borderRadius: 6, fontWeight: 700,
                    background: delta >= 0 ? D.limeBg : '#2a1512', color: delta >= 0 ? D.lime : '#ff7a5c',
                  }}>
                    {delta >= 0 ? '↑' : '↓'} {Math.abs(delta)}%
                  </span>
                  <span style={{ color: D.mut2 }}>за сутки</span>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontFamily: GROTESK, fontSize: 12.5, color: D.mut2 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>В среднем в день</span><b style={{ color: D.t1, ...NUM }}>{money(perDay)}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Прогноз на месяц</span><b style={{ color: D.t1, ...NUM }}>{money(perDay * monthDays)}</b></div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
            <div style={{ position: 'relative', height: 170, display: 'flex', gap: dense ? 4 : 10, alignItems: 'stretch' }} onMouseLeave={() => setHoverBar(null)}>
              {days.length > 1 && (
                <div style={{
                  position: 'absolute', left: 0, right: 0, bottom: `calc(18px + (100% - 18px) * ${perDay / maxDay} * 0.82)`,
                  borderTop: '1px dashed #3a3a3a', pointerEvents: 'none',
                }}>
                  <span style={{ position: 'absolute', right: 0, top: -18, fontFamily: GROTESK, fontSize: 10, color: D.quiet, ...NUM }}>ср. {money(perDay)}</span>
                </div>
              )}
              {days.map((d, i) => {
                const hot = hoverBar === i || (hoverBar === null && i === days.length - 1)
                return (
                  <div
                    key={d.date}
                    onMouseEnter={() => setHoverBar(i)}
                    style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: 6 }}
                  >
                    <span style={{
                      fontFamily: GROTESK, fontSize: 11, fontWeight: 600, textAlign: 'center', whiteSpace: 'nowrap',
                      color: hot ? D.lime : D.quiet, visibility: !dense || hoverBar === i ? 'visible' : 'hidden', ...NUM,
                    }}>
                      {money(d.v)}
                    </span>
                    <div style={{
                      height: `calc((100% - 18px) * ${Math.max(d.v / maxDay, 0.02)} * 0.82)`,
                      borderRadius: dense ? 4 : 8, background: hot ? D.lime : '#232323', transition: 'background 150ms ease',
                    }} />
                  </div>
                )
              })}
              {days.length === 0 && !loading && (
                <div style={{ alignSelf: 'center', margin: '0 auto', fontFamily: GROTESK, fontSize: 13, color: D.quiet }}>Расхода за период нет</div>
              )}
            </div>
            <div style={{ display: 'flex', gap: dense ? 4 : 10 }}>
              {days.map((d, i) => {
                const dt = parseYmd(d.date)
                const show = !dense || i % 5 === 0 || i === days.length - 1 || hoverBar === i
                return (
                  <span key={d.date} style={{
                    flex: 1, minWidth: 0, textAlign: 'center', fontFamily: GROTESK, fontSize: 10.5, fontWeight: 500, whiteSpace: 'nowrap',
                    color: hoverBar === i ? D.t1 : D.quiet2, visibility: show ? 'visible' : 'hidden', ...NUM,
                  }}>
                    {dense ? dmy(d.date) : `${DOW[dt.getDay()]} ${String(dt.getDate()).padStart(2, '0')}`}
                  </span>
                )
              })}
            </div>
          </div>
        </section>

        {/* Цели */}
        {total.goals.length > 0 && (
          <section style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={LABEL}>Цели · нажмите, чтобы отфильтровать клиентов</span>
              {goalFilter && (
                <button onClick={() => setGoalFilter(null)} style={{ border: 'none', background: 'none', color: D.lime, fontFamily: GROTESK, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                  Сбросить фильтр ×
                </button>
              )}
            </div>
            <div style={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', gap: 2 }}>
              {total.goals.map(({ goal, m }) => (
                <div key={goal} style={{
                  width: `${(m.spend / (total.spend || 1)) * 100}%`, minWidth: 4, background: GOAL_COLOR[goal],
                  opacity: goalFilter && goalFilter !== goal ? 0.3 : 1, transition: 'opacity 150ms ease',
                }} />
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(total.goals.length, 6)}, minmax(0,1fr))`, gap: 10 }}>
              {total.goals.map(g => (
                <GoalCard
                  key={g.goal} g={g} share={total.spend ? g.m.spend / total.spend : 0}
                  on={goalFilter === g.goal} dim={goalFilter && goalFilter !== g.goal}
                  onClick={() => setGoalFilter(f => (f === g.goal ? null : g.goal))}
                />
              ))}
            </div>
          </section>
        )}

        {/* Клиенты */}
        <section style={{ flex: 'none', background: '#101010', border: `1px solid ${D.b5}`, borderRadius: 18, overflow: 'hidden' }}>
          <div style={{
            display: 'grid', gridTemplateColumns: COLS, gap: 14, padding: '12px 20px', borderBottom: `1px solid ${D.b4}`,
            ...LABEL, fontSize: 10, color: D.quiet2,
          }}>
            <span>Клиент</span><span>Расход</span><span>Результат</span><span>Цена vs ср.</span><span>По дням</span><span>Статус</span>
          </div>

          {loading ? (
            <div style={{ padding: '18px 20px', fontFamily: GROTESK, fontSize: 13, color: D.quiet }}>Загрузка…</div>
          ) : rows.length === 0 ? (
            <div style={{ padding: '18px 20px', fontFamily: GROTESK, fontSize: 13, color: D.quiet }}>
              Ни у одного клиента не привязан рекламный кабинет. ID добавляется в карточке клиента во вкладке «Таблица».
            </div>
          ) : shown.length === 0 ? (
            <div style={{ padding: '18px 20px', fontFamily: GROTESK, fontSize: 13, color: D.quiet }}>У клиентов нет кампаний с этой целью.</div>
          ) : (
            shown.map(r => (
              <ClientRow
                key={r.client.id} r={r} max={maxSpend} filter={goalFilter} avgCost={avgCost}
                open={openRow === r.client.id}
                onToggle={() => setOpenRow(openRow === r.client.id ? null : r.client.id)}
              />
            ))
          )}
        </section>

        {client !== 'all' && !loading && <Campaigns rows={rows} filter={goalFilter} />}
      </main>

      {showAI && (
        <AiPanel
          text={analysis} running={analyzing} disabled={loading || rows.length === 0}
          scope={client === 'all' ? 'все кабинеты' : active?.name || ''} periodLabel={periodLabel}
          onRun={analyze} onClose={() => setShowAI(false)}
        />
      )}

      {exportOpen && <ExportModal title="Выгрузка по кампаниям" body={exportBody} onClose={() => setExportOpen(false)} />}
    </div>
  )
}

/* ─────────────────────────────── Части ─────────────────────────────── */

function ToolBtn({ onClick, disabled, children, height = 40 }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        height, padding: '0 14px', borderRadius: 12, border: 'none', background: '#141414', cursor: 'pointer',
        color: D.t1, fontFamily: GROTESK, fontSize: 13, fontWeight: 600, opacity: disabled ? 0.5 : 1,
      }}
    >
      {children}
    </button>
  )
}

function GoalCard({ g, share, on, dim, onClick }) {
  const [h, setH] = useState(false)
  const c = GOAL_COLOR[g.goal]
  const { value, cost } = goalResult(g.goal, g.m)
  const big = g.goal === 'other' ? money(g.m.spend) : g.goal === 'reach' ? fmtCompact(value) : fmtNum(value)
  const costText = g.goal === 'other' ? '' : g.goal === 'reach' ? `CPM ${money(cost)}` : cost ? `по ${money(cost)}` : 'результата нет'
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        textAlign: 'left', borderRadius: 16, cursor: 'pointer', padding: '14px 16px', minWidth: 0,
        border: `1px solid ${on ? c : h ? '#3a3a3a' : D.b5}`, background: on ? '#141414' : '#101010',
        display: 'flex', flexDirection: 'column', gap: 8, opacity: dim ? 0.45 : 1, transition: 'all 150ms ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <span style={{ width: 8, height: 8, borderRadius: 3, background: c, flex: 'none' }} />
        <span style={{ fontFamily: GROTESK, fontSize: 12, fontWeight: 700, color: '#c8c8c2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{GOALS[g.goal].label}</span>
        {g.count > 0 && <span style={{ fontFamily: GROTESK, fontSize: 11, color: D.quiet2, marginLeft: 'auto', flex: 'none' }}>{g.count} камп.</span>}
      </div>
      <span style={{ fontFamily: ARCHIVO, fontSize: 28, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1, color: D.t1, ...NUM }}>{big}</span>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontFamily: GROTESK, fontSize: 12, ...NUM }}>
        <span style={{ color: c, fontWeight: 700, whiteSpace: 'nowrap' }}>{costText}</span>
        <span style={{ color: D.quiet, whiteSpace: 'nowrap' }}>{money(g.m.spend)} · {Math.round(share * 100)}%</span>
      </div>
    </button>
  )
}

function ClientRow({ r, max, filter, avgCost, open, onToggle }) {
  const [h, setH] = useState(false)
  const { ads } = r
  const m = ads.m
  const main = m ? mainGoal(ads.goals, filter) : null
  const others = main ? ads.goals.filter(g => g.goal !== main.goal && g.goal !== 'other') : []
  const cost = main ? goalResult(main.goal, main.m).cost : null
  const avg = main ? avgCost[main.goal] : null
  const diff = cost && avg ? Math.round(((cost - avg) / avg) * 100) : null
  const badge = diff === null ? null : diff <= 0 ? [D.okBg, D.ok] : diff <= 20 ? ['#24180b', '#ff9f43'] : [D.errBg, D.err]

  const trend = (r.series || []).slice(-7)
  const tMax = Math.max(...trend.map(p => p.spend), 1)
  const running = ads.camps.some(c => c.status === 'ACTIVE')
  const status = r.error ? ['Ошибка', D.errBg, D.err]
    : running ? ['Активна', D.okBg, D.ok]
      : ads.camps.length ? ['Пауза', D.active, D.mut] : ['Нет кампаний', D.active, D.quiet]

  return (
    <div style={{ borderBottom: `1px solid ${D.b2}` }}>
      <div
        onClick={onToggle}
        onMouseEnter={() => setH(true)}
        onMouseLeave={() => setH(false)}
        style={{
          display: 'grid', gridTemplateColumns: COLS, gap: 14, alignItems: 'center', padding: '0 20px', minHeight: 54,
          background: h || open ? '#141414' : 'transparent', cursor: 'pointer', transition: 'background 150ms ease',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span style={{ width: 8, height: 8, borderRadius: 3, background: r.client.color || D.off, flex: 'none' }} />
          <span style={{ fontFamily: GROTESK, fontSize: 14, fontWeight: 700, color: D.t1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.client.name}</span>
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <div style={{ flex: 1, height: 8, borderRadius: 999, background: D.b4, display: 'flex', overflow: 'hidden', gap: 2 }}>
            {(ads.goals || []).map(g => (
              <div key={g.goal} style={{
                width: `${(g.m.spend / max) * 100}%`, background: GOAL_COLOR[g.goal],
                opacity: filter && filter !== g.goal ? 0.3 : 1,
              }} />
            ))}
          </div>
          <span style={{ width: 64, textAlign: 'right', fontFamily: ARCHIVO, fontWeight: 800, fontSize: 14, color: D.t1, ...NUM }}>{m ? money(m.spend) : '—'}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25, minWidth: 0 }}>
          <span style={{ fontFamily: GROTESK, fontSize: 13.5, fontWeight: 700, color: D.t1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...NUM }}>
            {main ? resultText(main.goal, main.m) : r.error ? 'нет данных' : '—'}
          </span>
          <span style={{ fontFamily: GROTESK, fontSize: 11, color: D.quiet, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {main ? [GOALS[main.goal].label, ...others.map(g => GOALS[g.goal].label.toLowerCase())].join(' + ') : ''}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span style={{ fontFamily: GROTESK, fontSize: 13.5, fontWeight: 700, color: D.t1, ...NUM }}>
            {main && main.goal !== 'other' ? (main.goal === 'reach' ? `CPM ${money(cost)}` : money(cost)) : '—'}
          </span>
          {badge && main.goal !== 'other' && (
            <span style={{ fontFamily: GROTESK, fontSize: 11, fontWeight: 700, padding: '2px 6px', borderRadius: 5, background: badge[0], color: badge[1], ...NUM }}>
              {diff > 0 ? '+' : ''}{diff}%
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 26 }}>
          {trend.map((p, i) => (
            <div key={p.date} title={`${dmy(p.date)}: ${money(p.spend)}`} style={{
              flex: 1, height: `${Math.max((p.spend / tMax) * 100, 6)}%`, borderRadius: 2,
              background: i === trend.length - 1 ? D.t3 : '#3a3a3a',
            }} />
          ))}
        </div>

        <span style={{ justifySelf: 'start', fontFamily: GROTESK, fontSize: 11.5, fontWeight: 700, padding: '4px 8px', borderRadius: 6, background: status[1], color: status[2], whiteSpace: 'nowrap' }}>
          {status[0]}
        </span>
      </div>

      {open && m && (
        <div style={{ padding: '4px 20px 16px 36px', display: 'flex', flexDirection: 'column', gap: 12, background: '#121212' }}>
          {ads.goals.map(({ goal, m: gm }) => (
            <div key={goal}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8, paddingTop: 10 }}>
                <span style={{ width: 8, height: 8, borderRadius: 3, background: GOAL_COLOR[goal] }} />
                <span style={{ ...LABEL, fontSize: 10, color: D.mut2 }}>{GOALS[goal].label}</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', gap: 14 }}>
                {goalMetrics(goal, gm).slice(0, 7).map(([label, value]) => (
                  <div key={label} style={{ minWidth: 0 }}>
                    <div style={{ fontFamily: ARCHIVO, fontWeight: 800, fontSize: 15, color: D.t2, ...NUM }}>{value}</div>
                    <div style={{ fontFamily: GROTESK, fontSize: 10.5, color: D.mut2, marginTop: 2 }}>{label}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Campaigns({ rows, filter }) {
  const all = rows[0]?.ads.camps || []
  const camps = filter ? all.filter(c => c.goal === filter) : all
  const running = all.filter(c => c.status === 'ACTIVE')
  const cols = 'minmax(0,1fr) 140px 90px 130px 100px 90px'

  return (
    <section style={{ flex: 'none', background: '#101010', border: `1px solid ${D.b5}`, borderRadius: 18, overflow: 'hidden' }}>
      <div style={{ padding: '14px 20px 10px', ...LABEL }}>
        Кампании за период · {all.length} · активных {running.length}
      </div>
      {camps.length === 0 ? (
        <div style={{ padding: '0 20px 16px', fontFamily: GROTESK, fontSize: 13, color: D.quiet }}>
          {all.length ? 'Кампаний с этой целью нет.' : 'За выбранный период кампании не крутились.'}
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 16, padding: '8px 20px', borderTop: `1px solid ${D.b4}`, ...LABEL, fontSize: 10, color: D.quiet2 }}>
            <span>Кампания</span><span>Цель</span><span>Статус</span><span>Результат</span><span>Цена</span><span style={{ textAlign: 'right' }}>Расход</span>
          </div>
          {camps.map(c => {
            const [[resLabel, resValue] = [], [, costValue] = []] = goalMetrics(c.goal, c.m)
            const on = c.status === 'ACTIVE'
            return (
              <div key={c.id || c.name} style={{ display: 'grid', gridTemplateColumns: cols, gap: 16, alignItems: 'center', padding: '0 20px', minHeight: 48, borderTop: `1px solid ${D.b2}` }}>
                <span style={{ fontFamily: GROTESK, fontSize: 13, fontWeight: 600, color: D.t3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontFamily: GROTESK, fontSize: 12, color: D.t4 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 3, background: GOAL_COLOR[c.goal] }} />{GOALS[c.goal].label}
                </span>
                <span style={{ justifySelf: 'start', fontFamily: GROTESK, fontSize: 11, fontWeight: 700, padding: '3px 7px', borderRadius: 6, background: on ? D.okBg : D.active, color: on ? D.ok : D.mut }}>
                  {on ? 'Активна' : 'Пауза'}
                </span>
                <span style={{ fontFamily: GROTESK, fontSize: 13, fontWeight: 700, color: D.t1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...NUM }} title={resLabel}>
                  {c.goal === 'other' ? '—' : resValue}
                </span>
                <span style={{ fontFamily: GROTESK, fontSize: 13, color: GOAL_COLOR[c.goal], fontWeight: 700, ...NUM }}>{c.goal === 'other' ? '—' : costValue}</span>
                <span style={{ textAlign: 'right', fontFamily: ARCHIVO, fontWeight: 800, fontSize: 14, color: D.t1, ...NUM }}>{money(c.m.spend)}</span>
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}

/* ─────────────────────────────── Разбор ИИ ────────────────────────────── */

// Разделы разбора — заголовки заглавными на своей строке (так велит
// инструкция модели, server/targetPrompt.js). Каждый раздел — карточка.
function splitSections(text) {
  const out = []
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = line.length < 40 && !line.startsWith('•') && /^[A-ZА-ЯЁ0-9 ,.:!?-]+$/.test(line) && /[А-ЯЁA-Z]{3}/.test(line)
    if (heading) out.push({ title: line.replace(/[:.]$/, ''), lines: [] })
    else {
      if (!out.length) out.push({ title: '', lines: [] })
      out[out.length - 1].lines.push(line)
    }
  }
  return out
}

const SECTION_TONE = [
  [/ИТОГ/, D.lime, D.limeBg],
  [/КАМПАН/, '#6aa8ff', '#0f1826'],
  [/СДЕЛАТЬ/, '#4ade80', '#11200f'],
  [/ПРОТЕСТ|ТЕСТ/, '#b78cff', '#1a1326'],
]
const VERDICT = [
  [/выключить/i, D.err], [/тревожно/i, '#ff9f43'], [/нормально/i, D.mut], [/работает/i, D.ok],
]

function Verdict({ line }) {
  // «• Клиент, Кампания (цель): оценка» — оценку подсвечиваем.
  const m = line.match(/^(.*):\s*(работает|нормально|тревожно|выключить)\s*$/i)
  if (!m) return line
  const color = VERDICT.find(([re]) => re.test(m[2]))?.[1] || D.t3
  return <>{m[1]}: <b style={{ color }}>{m[2]}</b></>
}

function AiPanel({ text, running, disabled, scope, periodLabel, onRun, onClose }) {
  const sections = splitSections(text)
  const [copied, setCopied] = useState(false)

  return (
    <aside style={{
      width: 340, flex: 'none', borderLeft: `1px solid ${D.b4}`, display: 'flex', flexDirection: 'column', minHeight: 0,
      background: 'linear-gradient(180deg, #11140a 0, #0b0b0b 260px)',
    }}>
      <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '24px 20px 12px' }}>
        <span style={{ width: 10, height: 10, borderRadius: '50%', background: D.lime, boxShadow: `0 0 14px ${D.lime}` }} />
        <span style={{ fontFamily: ARCHIVO, fontSize: 17, fontWeight: 900, color: D.t1 }}>Разбор ИИ</span>
        <span style={{ marginLeft: 'auto', fontFamily: GROTESK, fontSize: 11.5, color: D.quiet }}>
          {sections.filter(s => s.title).length ? `${sections.filter(s => s.title).length} ${plural(sections.filter(s => s.title).length, ['раздел', 'раздела', 'разделов'])}` : ''}
        </span>
        <button onClick={onClose} title="Скрыть" style={{ border: 'none', background: 'none', color: D.mut, padding: 2, cursor: 'pointer' }}>
          <Icon name="close" size={14} />
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {!text && !running && (
          <div style={{ flex: 'none', borderRadius: 16, background: '#121212', border: `1px solid ${D.b6}`, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontFamily: GROTESK, fontSize: 15, fontWeight: 700, color: D.t1, lineHeight: 1.35 }}>
              Что происходит с рекламой и что делать
            </span>
            <span style={{ fontFamily: GROTESK, fontSize: 12.5, color: D.mut2, lineHeight: 1.45 }}>
              Срез: {scope}, {periodLabel.toLowerCase()}. Каждая кампания по метрике своей цели, сравнение с прошлым таким же периодом, план на неделю и идеи для тестов.
            </span>
            <LimeButton onClick={onRun} disabled={disabled} style={{ alignSelf: 'flex-start' }}>Разобрать</LimeButton>
          </div>
        )}

        {running && !text && (
          <div style={{ fontFamily: GROTESK, fontSize: 13, color: D.mut2, padding: '6px 0' }}>Читаем цифры и сравниваем с прошлым периодом…</div>
        )}

        {sections.map((s, i) => {
          const tone = SECTION_TONE.find(([re]) => re.test(s.title)) || [null, D.t4, D.active]
          return (
            <div key={i} style={{ flex: 'none', borderRadius: 16, background: '#121212', border: `1px solid ${D.b6}`, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {s.title && (
                <span style={{
                  alignSelf: 'flex-start', fontFamily: GROTESK, fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase',
                  padding: '3px 7px', borderRadius: 5, background: tone[2], color: tone[1],
                }}>
                  {s.title}
                </span>
              )}
              {s.lines.map((l, j) => {
                const bullet = l.startsWith('•')
                const body = bullet ? l.slice(1).trim() : l
                return bullet ? (
                  <div key={j} style={{ display: 'flex', gap: 8, fontFamily: GROTESK, fontSize: 12.5, lineHeight: 1.45, color: D.t3 }}>
                    <span style={{ color: tone[1], flex: 'none' }}>•</span>
                    <span style={{ textWrap: 'pretty' }}><Verdict line={body} /></span>
                  </div>
                ) : (
                  <span key={j} style={{ fontFamily: GROTESK, fontSize: 12.5, lineHeight: 1.45, color: D.mut2, textWrap: 'pretty' }}>{body}</span>
                )
              })}
            </div>
          )
        })}
      </div>

      {text && (
        <div style={{ flex: 'none', borderTop: `1px solid ${D.b4}`, padding: '12px 20px 16px', display: 'flex', flexDirection: 'column', gap: 8, background: '#0d0d0d' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              disabled={running}
              onClick={() => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}
              style={{ flex: 1, height: 36, borderRadius: 10, border: 'none', background: D.active, color: D.t1, fontFamily: GROTESK, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', opacity: running ? 0.5 : 1 }}
            >
              {copied ? 'Скопировано' : 'Скопировать'}
            </button>
            <button
              onClick={onRun}
              disabled={running || disabled}
              style={{ flex: 1, height: 36, borderRadius: 10, border: 'none', background: D.active, color: D.t1, fontFamily: GROTESK, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', opacity: running ? 0.5 : 1 }}
            >
              {running ? 'Разбираем…' : 'Ещё раз'}
            </button>
          </div>
          {!running && <TgSend body={text} />}
        </div>
      )}
    </aside>
  )
}

// Отправка в чаты, где включён «Таргет».
function TgSend({ body }) {
  const [tg, setTg] = useState(null)
  const [chatId, setChatId] = useState('')
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState(null)

  useEffect(() => {
    chatsFor('target').then(r => {
      setTg(r)
      if (r.chats?.length) setChatId(String(r.chats[0].chat_id))
    })
  }, [])

  if (!tg) return null
  const chats = tg.chats || []
  if (!chats.length) {
    return <span style={{ fontFamily: GROTESK, fontSize: 11.5, color: D.quiet, lineHeight: 1.45 }}>{tg.error || 'В Telegram можно отправить в чат, где включён «Таргет».'}</span>
  }

  async function send() {
    setSending(true); setNote(null)
    const r = await sendToTelegram(Number(chatId), body, 'target')
    setSending(false)
    setNote(r.error ? { bad: true, text: r.error } : { text: 'Отправлено' })
  }

  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      {chats.length > 1 && (
        <select value={chatId} onChange={e => setChatId(e.target.value)} style={{ height: 36, flex: 1, minWidth: 0, padding: '0 8px', borderRadius: 10, border: 'none', outline: 'none', background: D.active, color: D.t3, fontFamily: GROTESK, fontSize: 12.5 }}>
          {chats.map(c => <option key={c.chat_id} value={String(c.chat_id)}>{c.title}</option>)}
        </select>
      )}
      <LimeButton onClick={send} disabled={sending} style={{ flex: chats.length > 1 ? 'none' : 1 }}>
        {sending ? 'Отправляем…' : chats.length > 1 ? 'В Telegram' : `В Telegram · ${chats[0].title}`}
      </LimeButton>
      {note && <span style={{ fontFamily: GROTESK, fontSize: 11.5, color: note.bad ? D.err : D.okSoft }}>{note.text}</span>}
    </div>
  )
}

function ExportModal({ title, body, onClose }) {
  const [copied, setCopied] = useState(false)
  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: 680, maxWidth: 'calc(100vw - 48px)', maxHeight: '78vh', display: 'flex', flexDirection: 'column',
          borderRadius: 18, background: '#101010', border: `1px solid ${D.b5}`, boxShadow: '0 24px 60px rgba(0,0,0,.6)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px 20px', borderBottom: `1px solid ${D.b4}`, flex: 'none' }}>
          <span style={{ flex: 1, fontFamily: ARCHIVO, fontWeight: 900, fontSize: 17, color: D.t1 }}>{title}</span>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: D.mut, padding: 4, cursor: 'pointer' }}>
            <Icon name="close" size={15} />
          </button>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 20 }}>
          <pre style={{ margin: 0, fontFamily: GROTESK, fontSize: 12.5, lineHeight: 1.6, color: D.t3, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {body}
          </pre>
        </div>
        <div style={{ padding: '14px 20px', borderTop: `1px solid ${D.b4}`, flex: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <TgSend body={body} />
          <LimeButton
            onClick={() => navigator.clipboard?.writeText(body).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}
            style={{ alignSelf: 'flex-end' }}
          >
            {copied ? 'Скопировано' : 'Скопировать'}
          </LimeButton>
        </div>
      </div>
    </div>
  )
}

