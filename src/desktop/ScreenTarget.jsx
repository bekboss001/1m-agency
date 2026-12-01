// Экран «Таргет» на десктопе.
//
// В десктопном хендоффе этого экрана нет — собран на тех же паттернах, что и
// остальные: панель фильтров сверху, карточки без линий сетки, inset-рамки.
// Логика метрик та же, что в мобильной версии, она уже согласована.
//
// Данные идут через /api/meta-insights: токен Meta живёт на сервере.

import { useState, useEffect, useMemo, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { today, parseYmd } from '../lib/tz'
import { D, ARCHIVO, GROTESK, NUM } from './tokens'
import { Icon, Pill, LimeButton, Divider } from './ui'
import { targetReportText } from '../lib/targetReport'
import { GOALS, mergeSummaries, goalMetrics, goalLine, goalResult, fmtNum, fmtMoney, fmtCompact } from '../lib/adGoals'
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

const money = fmtMoney
const dmy = s => (s ? s.slice(8, 10) + '.' + s.slice(5, 7) : '')

function addDays(iso, n) {
  const d = parseYmd(iso)
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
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
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(null)
  const [updatedAt, setUpdatedAt] = useState(null)

  const [exportOpen, setExportOpen] = useState(false)
  const [exportBody, setExportBody] = useState('')
  const [analysisOpen, setAnalysisOpen] = useState(false)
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

  const series = useMemo(() => {
    const by = new Map()
    for (const r of rows) for (const p of r.series) by.set(p.date, (by.get(p.date) || 0) + p.spend)
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v).slice(-30)
  }, [rows])

  const delta = useMemo(() => {
    if (series.length < 2) return null
    const [prev, last] = [series[series.length - 2], series[series.length - 1]]
    if (!prev) return null
    return Math.round(((last - prev) / prev) * 100)
  }, [series])

  const maxSpend = Math.max(...rows.map(r => r.ads.m?.spend || 0), 1)
  const maxBar = Math.max(...series, 1)
  const active = clients.find(c => c.id === client)

  // Кампании уже загружены вместе со списком, догружать для выгрузки нечего.
  function buildExport() {
    setExportOpen(true)
    setExportBody(targetReportText({
      rows: rows.map(r => ({ name: r.client.name, stats: r.stats, campaigns: r.campaigns, error: r.error })),
      periodLabel,
      dateLabel: new Date().toLocaleDateString('ru-RU'),
    }))
  }

  // Разбор по тем же числам, что на экране; прошлый период для сравнения
  // догружается по нажатию.
  async function analyze() {
    if (analyzing || rows.length === 0) return
    setAnalyzing(true)
    setAnalysisOpen(true)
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

  return (
    <div style={{ height: '100%', overflowY: 'auto' }}>
      <div style={{ padding: '22px 26px 0', display: 'flex', alignItems: 'flex-start', gap: 20 }}>
        <div style={{ flex: 1 }}>
          <h1 style={{ margin: 0, fontFamily: ARCHIVO, fontWeight: 800, fontSize: 26, letterSpacing: '-0.02em', color: D.t1 }}>
            Таргет
          </h1>
          <div style={{ fontFamily: GROTESK, fontSize: 12, color: D.mut2, marginTop: 5 }}>
            {updatedAt
              ? `Обновлено ${String(updatedAt.getHours()).padStart(2, '0')}:${String(updatedAt.getMinutes()).padStart(2, '0')} · ${clients.filter(c => c.meta_account_id).length} кабинетов`
              : 'Обновляем…'}
          </div>
        </div>
      </div>

      {/* Фильтры */}
      <div style={{ padding: '18px 26px 14px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {PERIODS.map(([id, label]) => (
          <Pill key={id} active={!range && period === id} onClick={() => { setRange(null); setPeriod(id) }}>
            {label}
          </Pill>
        ))}

        <button
          onClick={() => { setDraft(range || draft); setRangeOpen(v => !v) }}
          style={{
            height: 36, padding: '0 13px', borderRadius: 9,
            background: range ? D.lime : 'transparent',
            border: `1px dashed ${range ? D.lime : D.b6}`,
            color: range ? D.onLime : D.t4,
            fontFamily: GROTESK, fontSize: 12.5, fontWeight: range ? 700 : 500,
          }}
        >
          {range ? periodLabel : 'Свой период'}
        </button>

        <Divider />

        <div style={{ position: 'relative', display: 'inline-flex' }}>
          <select
            value={client}
            onChange={e => { setClient(e.target.value); setOpenRow(null) }}
            style={{
              height: 36, appearance: 'none', WebkitAppearance: 'none', padding: '0 28px 0 12px',
              borderRadius: 9, border: 'none', outline: 'none', background: D.ctrl,
              color: D.t3, fontFamily: GROTESK, fontSize: 13, cursor: 'pointer',
            }}
          >
            <option value="all">Все клиенты</option>
            {clients.filter(c => c.meta_account_id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: D.mut }}>
            <Icon name="chevron" size={12} />
          </span>
        </div>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            onClick={load}
            style={{
              height: 36, padding: '0 13px', borderRadius: 9, border: 'none', background: D.ctrl,
              color: D.t4, fontFamily: GROTESK, fontSize: 12.5,
            }}
          >
            Обновить
          </button>
          <button
            onClick={buildExport}
            disabled={loading || rows.length === 0}
            style={{
              height: 36, padding: '0 13px', borderRadius: 9, border: 'none', background: D.ctrl,
              color: D.t4, fontFamily: GROTESK, fontSize: 12.5,
            }}
          >
            Экспорт
          </button>
          <LimeButton onClick={analyze} disabled={loading || rows.length === 0 || analyzing}>
            {analyzing ? 'Разбираем…' : 'Разбор ИИ'}
          </LimeButton>
        </div>
      </div>

      {rangeOpen && (
        <div style={{
          margin: '0 26px 14px', padding: 14, borderRadius: 12, background: D.card,
          boxShadow: `inset 0 0 0 1px ${D.b4}`, display: 'flex', alignItems: 'flex-end', gap: 10,
        }}>
          {[['since', 'С'], ['until', 'По']].map(([k, label]) => (
            <label key={k}>
              <span style={{ display: 'block', marginBottom: 5, fontFamily: GROTESK, fontSize: 10.5, letterSpacing: '0.12em', color: D.mut2 }}>
                {label}
              </span>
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
          {range && (
            <button
              onClick={() => { setRange(null); setRangeOpen(false) }}
              style={{ height: 36, padding: '0 13px', borderRadius: 9, border: 'none', background: D.input3, color: D.t4, fontFamily: GROTESK, fontSize: 12.5 }}
            >
              Сбросить
            </button>
          )}
        </div>
      )}

      {err && (
        <div style={{ margin: '0 26px 14px', padding: '10px 14px', borderRadius: 9, background: D.errBg, color: D.err, fontFamily: GROTESK, fontSize: 12.5 }}>
          {err}
        </div>
      )}

      {/* Сводка */}
      <div style={{ padding: '0 26px 14px' }}>
        <div style={{ borderRadius: 14, background: D.card, boxShadow: `inset 0 0 0 1px ${D.b4}`, padding: 20, display: 'flex', gap: 26 }}>
          <div style={{ flex: '0 0 auto' }}>
            <div style={{ fontFamily: GROTESK, fontSize: 10.5, letterSpacing: '0.14em', color: D.mut2 }}>
              ПОТРАЧЕНО · {periodLabel.toUpperCase()}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 8 }}>
              <span style={{ fontFamily: ARCHIVO, fontWeight: 900, fontSize: 40, lineHeight: 0.9, letterSpacing: '-0.03em', color: D.white, ...NUM }}>
                {loading ? '···' : money(total.spend)}
              </span>
              {delta !== null && (
                <span style={{ fontFamily: GROTESK, fontSize: 12, fontWeight: 700, color: delta >= 0 ? D.lime : D.alert }}>
                  {delta >= 0 ? '↑' : '↓'} {Math.abs(delta)}%
                  <span style={{ color: D.quiet, fontWeight: 400 }}> за сутки</span>
                </span>
              )}
            </div>
          </div>

          {series.length > 1 && (
            <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-end', gap: 3, height: 62 }}>
              {series.map((v, i) => (
                <span key={i} style={{
                  flex: 1, borderRadius: 2, minHeight: 2,
                  height: `${Math.max((v / maxBar) * 100, 4)}%`,
                  background: i >= series.length - 3 ? D.lime : 'rgba(255,255,255,.16)',
                }} />
              ))}
            </div>
          )}

        </div>

        {/* По целям: у каждой свой результат и своя цена. Раньше переписки
            делились на весь бюджет, включая деньги трафика и охвата. */}
        {!loading && total.goals.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8, marginTop: 8 }}>
            {total.goals.map(({ goal, m, count }) => (
              <GoalTile key={goal} goal={goal} m={m} count={count} share={total.spend ? m.spend / total.spend : 0} />
            ))}
          </div>
        )}
      </div>

      {/* Клиенты */}
      <div style={{ padding: '0 26px 26px' }}>
        <div style={{
          fontFamily: GROTESK, fontSize: 9.5, letterSpacing: '0.16em', color: D.mut2,
          padding: '8px 12px 10px',
        }}>
          {client === 'all' ? 'ПО КЛИЕНТАМ · ПО РАСХОДУ' : `РАЗБИВКА · ${active?.name?.toUpperCase() || ''}`}
        </div>

        {loading ? (
          <div style={{ fontFamily: GROTESK, fontSize: 13, color: D.mut2, padding: '0 12px' }}>Загрузка…</div>
        ) : rows.length === 0 ? (
          <div style={{ fontFamily: GROTESK, fontSize: 13, color: D.mut2, padding: '0 12px' }}>
            Ни у одного клиента не привязан рекламный кабинет. ID добавляется в карточке клиента во вкладке «Таблица».
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {rows.map(({ client: c, ads, error: rowError }) => (
              <ClientRow
                key={c.id}
                c={c} ads={ads} error={rowError}
                max={maxSpend}
                open={openRow === c.id}
                onToggle={() => setOpenRow(openRow === c.id ? null : c.id)}
              />
            ))}
          </div>
        )}

        {/* Кампании */}
        {client !== 'all' && !loading && (
          <Campaigns rows={rows} />
        )}
      </div>

      {exportOpen && (
        <ExportModal
          title="Выгрузка по кампаниям"
          body={exportBody}
          onClose={() => setExportOpen(false)}
        />
      )}

      {analysisOpen && (
        <ExportModal
          title={`Разбор ИИ · ${periodLabel} · ${client === 'all' ? 'все кабинеты' : active?.name || ''}`}
          body={analysis}
          loading={analyzing && !analysis}
          loadingText="Читаем цифры и сравниваем с прошлым периодом…"
          busy={analyzing}
          onClose={() => setAnalysisOpen(false)}
        />
      )}
    </div>
  )
}

function ClientRow({ c, ads, error, max, open, onToggle }) {
  const [h, setH] = useState(false)
  const m = ads.m
  return (
    <div
      onClick={onToggle}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        borderRadius: 11, background: h || open ? D.rowHover : D.card, padding: '12px 14px',
        cursor: 'pointer', transition: 'background 120ms ease',
        boxShadow: `inset 3px 0 0 ${c.color || D.off}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <span style={{
          width: 190, flex: 'none', fontFamily: GROTESK, fontSize: 13.5, fontWeight: 700, color: D.t2,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {c.name}
        </span>

        <span style={{ flex: 1, minWidth: 60, height: 5, borderRadius: 3, background: 'rgba(255,255,255,.09)', overflow: 'hidden' }}>
          <span style={{
            display: 'block', height: '100%', borderRadius: 3,
            width: `${((m?.spend || 0) / max) * 100}%`, background: c.color || D.lime, opacity: 0.85,
          }} />
        </span>

        <span style={{ width: 90, textAlign: 'right', flex: 'none', fontFamily: ARCHIVO, fontWeight: 800, fontSize: 15, color: D.t1, ...NUM }}>
          {m ? money(m.spend) : '—'}
        </span>

        <span style={{ width: 290, flex: 'none', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, fontFamily: GROTESK, fontSize: 11.5, color: D.mut2, ...NUM }}>
          {!m ? (error || 'данные недоступны')
            : ads.goals.length === 0 ? 'нет кампаний за период'
              : ads.goals.map(({ goal, m: gm }) => (
                <span key={goal} style={{ whiteSpace: 'nowrap' }}>
                  <span style={{ color: D.t4 }}>{GOALS[goal].label}</span> · {goalLine(goal, gm)}
                </span>
              ))}
        </span>
      </div>

      {open && m && ads.goals.map(({ goal, m: gm }) => (
        <div key={goal} style={{ marginTop: 12, paddingTop: 12, boxShadow: `inset 0 1px 0 ${D.b3}` }}>
          <div style={{ fontFamily: GROTESK, fontSize: 9.5, letterSpacing: '0.14em', color: D.mut2, marginBottom: 8 }}>
            {GOALS[goal].label.toUpperCase()}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 14 }}>
            {goalMetrics(goal, gm).slice(0, 7).map(([label, value]) => (
              <div key={label}>
                <div style={{ fontFamily: ARCHIVO, fontWeight: 800, fontSize: 15, color: D.t2, ...NUM }}>{value}</div>
                <div style={{ fontFamily: GROTESK, fontSize: 10.5, color: D.mut2, marginTop: 2 }}>{label}</div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

// Плитка цели в сводке: главный результат, его цена и доля бюджета.
function GoalTile({ goal, m, count, share }) {
  const g = GOALS[goal]
  const { value, cost } = goalResult(goal, m)
  const big = goal === 'other' ? fmtMoney(m.spend) : goal === 'reach' ? fmtCompact(value) : fmtNum(value)
  const costText = goal === 'other' ? '' : goal === 'reach' ? `CPM ${fmtMoney(cost)}` : cost ? `по ${fmtMoney(cost)}` : 'результата нет'
  return (
    <div style={{ borderRadius: 12, background: D.card, boxShadow: `inset 0 0 0 1px ${D.b4}`, padding: '14px 16px' }}>
      <div style={{ fontFamily: GROTESK, fontSize: 10, letterSpacing: '0.14em', color: D.mut2 }}>
        {g.label.toUpperCase()}{count ? ` · ${count} камп.` : ''}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 8 }}>
        <span style={{ fontFamily: ARCHIVO, fontWeight: 800, fontSize: 24, color: D.white, ...NUM }}>{big}</span>
        <span style={{ fontFamily: GROTESK, fontSize: 12.5, fontWeight: 700, color: goal === 'other' ? D.mut2 : D.lime, ...NUM }}>{costText}</span>
      </div>
      <div style={{ height: 3, borderRadius: 2, background: 'rgba(255,255,255,.09)', overflow: 'hidden', marginTop: 10 }}>
        <span style={{ display: 'block', height: '100%', width: `${Math.round(share * 100)}%`, background: D.lime, opacity: 0.7 }} />
      </div>
      <div style={{ fontFamily: GROTESK, fontSize: 10.5, color: D.mut2, marginTop: 5, ...NUM }}>
        {fmtMoney(m.spend)} · {Math.round(share * 100)}% бюджета
      </div>
    </div>
  )
}

function Campaigns({ rows }) {
  // Только кампании, которые крутились за период.
  const camps = rows[0]?.ads.camps || []
  const running = camps.filter(c => c.status === 'ACTIVE')

  return (
    <div style={{ marginTop: 22 }}>
      <div style={{ fontFamily: GROTESK, fontSize: 9.5, letterSpacing: '0.16em', color: D.mut2, padding: '0 12px 10px' }}>
        КАМПАНИИ ЗА ПЕРИОД · {camps.length} · АКТИВНЫХ {running.length}
      </div>

      {camps.length === 0 ? (
        <div style={{ fontFamily: GROTESK, fontSize: 13, color: D.mut2, padding: '0 12px' }}>
          За выбранный период кампании не крутились.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {camps
            .map(c => {
              const m = c.m
              const on = c.status === 'ACTIVE'
              return (
                <div key={c.id || c.name} style={{
                  borderRadius: 11, background: D.card, padding: '12px 14px',
                  display: 'flex', alignItems: 'center', gap: 14,
                }}>
                  <span style={{
                    flex: 1, minWidth: 0, fontFamily: GROTESK, fontSize: 13, fontWeight: 500, color: D.t3,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {c.name}
                  </span>
                  <span style={{ width: 120, flex: 'none', fontFamily: GROTESK, fontSize: 11.5, color: D.mut2 }}>
                    {GOALS[c.goal].label}
                  </span>
                  <span style={{
                    flex: 'none', padding: '3px 7px', borderRadius: 5,
                    fontFamily: GROTESK, fontSize: 9, fontWeight: 700, letterSpacing: '0.1em',
                    background: on ? D.limeBg : D.input3, color: on ? D.lime : D.mut,
                  }}>
                    {on ? 'АКТИВНА' : 'ПАУЗА'}
                  </span>
                  {m && goalMetrics(c.goal, m).slice(0, 3).map(([label, value], i) => (
                    <span key={label} style={{ width: 110, textAlign: 'right', flex: 'none', ...NUM }}>
                      <span style={{ display: 'block', fontFamily: i === 2 ? ARCHIVO : GROTESK, fontWeight: i === 2 ? 800 : 600, fontSize: i === 2 ? 14 : 12.5, color: i === 0 ? D.t2 : i === 1 ? D.lime : D.t1 }}>
                        {value}
                      </span>
                      <span style={{ display: 'block', fontFamily: GROTESK, fontSize: 10, color: D.mut2, marginTop: 1 }}>{label}</span>
                    </span>
                  ))}
                </div>
              )
            })}
        </div>
      )}
    </div>
  )
}

function ExportModal({ title, body, loading = false, loadingText = 'Собираем кампании…', busy = false, onClose }) {
  const [copied, setCopied] = useState(false)
  // Чаты, где включён таргет. Не грузим, пока не нужны: окно экспорта
  // открывают и просто чтобы скопировать.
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

  async function send() {
    setSending(true); setNote(null)
    const r = await sendToTelegram(Number(chatId), body, 'target')
    setSending(false)
    setNote(r.error ? { bad: true, text: r.error } : { text: 'Отправлено в Telegram' })
  }

  const chats = tg?.chats || []

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: 680, maxWidth: 'calc(100vw - 48px)', maxHeight: '78vh', display: 'flex', flexDirection: 'column',
          borderRadius: 14, background: D.card, boxShadow: `inset 0 0 0 1px ${D.b4}, 0 24px 60px rgba(0,0,0,.6)`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px 20px', boxShadow: `inset 0 -1px 0 ${D.b2}`, flex: 'none' }}>
          <span style={{ flex: 1, fontFamily: ARCHIVO, fontWeight: 800, fontSize: 16, color: D.t1 }}>{title}</span>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: D.mut, padding: 4 }}>
            <Icon name="close" size={15} />
          </button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 20 }}>
          {loading ? (
            <div style={{ fontFamily: GROTESK, fontSize: 13, color: D.mut2 }}>{loadingText}</div>
          ) : (
            <pre style={{
              margin: 0, fontFamily: GROTESK, fontSize: 12.5, lineHeight: 1.6, color: D.t3,
              whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {body}
            </pre>
          )}
        </div>

        <div style={{ padding: '14px 20px', boxShadow: `inset 0 1px 0 ${D.b2}`, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, fontFamily: GROTESK }}>
          {tg === null ? null : chats.length === 0 ? (
            <span style={{ flex: 1, fontSize: 12, color: D.mut2, lineHeight: 1.5 }}>
              {tg.error || 'Отправить в Telegram можно в чат, где включён «Таргет»: Настройки → Телеграм-бот.'}
            </span>
          ) : (
            <>
              {chats.length > 1 && (
                <select
                  value={chatId}
                  onChange={e => setChatId(e.target.value)}
                  style={{ height: 36, padding: '0 10px', borderRadius: 9, border: 'none', outline: 'none', background: D.ctrl, color: D.t3, fontFamily: GROTESK, fontSize: 13 }}
                >
                  {chats.map(c => <option key={c.chat_id} value={String(c.chat_id)}>{c.title}</option>)}
                </select>
              )}
              <button
                onClick={send}
                disabled={busy || loading || sending || !body}
                style={{
                  height: 36, padding: '0 14px', borderRadius: 9, border: 'none', background: D.input3,
                  color: D.t2, fontSize: 13, fontWeight: 700, opacity: loading || sending ? 0.5 : 1,
                }}
              >
                {sending ? 'Отправляем…' : chats.length > 1 ? 'В Telegram' : `В Telegram · ${chats[0].title}`}
              </button>
              <span style={{ flex: 1, fontSize: 12, color: note?.bad ? D.err : D.okSoft }}>{note?.text}</span>
            </>
          )}
          <LimeButton
            onClick={() => {
              navigator.clipboard?.writeText(body).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 2000)
              })
            }}
            disabled={busy || loading}
          >
            {copied ? 'Скопировано' : 'Скопировать'}
          </LimeButton>
        </div>
      </div>
    </div>
  )
}
