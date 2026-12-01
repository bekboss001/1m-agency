// Таргет (вариант 1a): собственный селектор клиента, независимый от
// контент-плана, и строки, раскрывающиеся в четыре метрики.
//
// Данные идут через /api/meta-insights — токен Meta на сервере, в браузер
// он не попадает.

import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { ymd } from '../lib/tz'
import { todayDate, addDays } from './todayTasks'
import { streamAi } from '../lib/streamAi'
import { targetReportText } from '../lib/targetReport'
import { GOALS, mergeSummaries, goalMetrics, goalLine, goalResult, fmtNum, fmtMoney, fmtCompact } from '../lib/adGoals'
import { loadAccounts, analysisPayload } from '../lib/targetAnalysis'
import { sendToTelegram, chatsFor } from '../lib/telegramBot'
import {
  T, SANS, OSW, MONO, mono, useToast, Toast, Sheet, SheetRow, ClientSelector, SectionTitle,
} from './ui'

const PERIODS = [
  ['yesterday', 'ВЧЕРА'],
  ['today', 'СЕГОДНЯ'],
  ['last_7d', '7 ДНЕЙ'],
  ['last_30d', '30 ДНЕЙ'],
  ['this_month', 'ЭТОТ МЕСЯЦ'],
]

// Готовые диапазоны для шторки: закрывают почти все реальные запросы,
// чтобы не выставлять две даты вручную ради «прошлого месяца».
const QUICK_RANGES = [
  ['14 ДНЕЙ', () => ({ since: ymd(addDays(todayDate(), -13)), until: ymd(todayDate()) })],
  ['ПРОШЛЫЙ МЕСЯЦ', () => {
    const t = todayDate()
    return {
      since: ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)),
      until: ymd(new Date(t.getFullYear(), t.getMonth(), 0)),
    }
  }],
  ['КВАРТАЛ', () => ({ since: ymd(addDays(todayDate(), -89)), until: ymd(todayDate()) })],
]

const money = fmtMoney

export default function MobileTarget() {
  const [toast, flash] = useToast()

  const [clients, setClients] = useState([])
  const [rows, setRows] = useState([])           // [{client, m, series}]
  const [period, setPeriod] = useState('last_7d')
  // Свой диапазон: пока он задан, пресет не используется.
  const [range, setRange] = useState(null)          // {since, until} | null
  const [rangeOpen, setRangeOpen] = useState(false)
  const [rangeDraft, setRangeDraft] = useState({ since: '', until: '' })
  const [targetClient, setTargetClient] = useState('all')
  const [picker, setPicker] = useState(false)
  const [openRow, setOpenRow] = useState(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportBody, setExportBody] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [updatedAt, setUpdatedAt] = useState(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const [analysis, setAnalysis] = useState('')

  useEffect(() => {
    supabase.from('clients').select('id, name, color, meta_account_id')
      .eq('is_active', true).order('number')
      .then(({ data }) => setClients(data || []))
  }, [])

  // Что уходит в функцию: либо пресет, либо диапазон.
  const windowBody = useMemo(
    () => (range ? { since: range.since, until: range.until } : { datePreset: period }),
    [range, period],
  )

  const load = useCallback(async () => {
    const connected = clients.filter(c => c.meta_account_id)
    if (connected.length === 0) { setRows([]); setLoading(false); return }

    setLoading(true)
    setError(null)

    const wanted = targetClient === 'all' ? connected : connected.filter(c => c.id === targetClient)
    // Кампании грузятся всегда, и по всем кабинетам тоже: без них не понять,
    // на какие цели ушли деньги, а сводка «переписки на весь бюджет» врёт.
    const { rows: results, error: fail } = await loadAccounts(wanted, windowBody)
    if (fail) { setError(fail); setLoading(false); return }

    const firstError = results.find(r => r.error)?.error
    if (firstError && results.every(r => !r.ads.m)) setError(firstError)

    setRows(results)
    setUpdatedAt(new Date())
    setLoading(false)
  }, [clients, windowBody, targetClient])

  useEffect(() => { load() }, [load])

  // Свод по выбранному срезу.
  const total = useMemo(() => ({
    spend: rows.reduce((s, r) => s + (r.ads.m?.spend || 0), 0),
    goals: mergeSummaries(rows.map(r => r.ads.goals)),
  }), [rows])

  // Спарклайн: суммируем ряды по датам, чтобы «все клиенты» тоже были кривой,
  // а не набором столбиков из ниоткуда.
  const series = useMemo(() => {
    const byDate = new Map()
    for (const r of rows) {
      for (const p of r.series) byDate.set(p.date, (byDate.get(p.date) || 0) + p.spend)
    }
    return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v).slice(-14)
  }, [rows])

  // Дельта считается по факту — последние сутки против предыдущих.
  const delta = useMemo(() => {
    if (series.length < 2) return null
    const [prev, last] = [series[series.length - 2], series[series.length - 1]]
    if (!prev) return null
    return Math.round(((last - prev) / prev) * 100)
  }, [series])

  const maxSpend = Math.max(...rows.map(r => r.ads.m?.spend || 0), 1)
  const maxBar = Math.max(...series, 1)
  const active = clients.find(c => c.id === targetClient)
  const dmy = s => (s ? s.slice(8, 10) + '.' + s.slice(5, 7) : '')
  const periodLabel = range
    ? `${dmy(range.since)} — ${dmy(range.until)}`
    : PERIODS.find(p => p[0] === period)?.[1] || ''

  // Разбор идёт по тем же числам, что уже на экране: текущий период в Meta
  // второй раз не запрашивается, догружается только прошлый, для сравнения.
  async function analyze() {
    if (analyzing || rows.length === 0) return
    setAnalyzing(true)
    setAnalysisOpen(true)
    setAnalysis('')

    const payload = await analysisPayload({
      rows, windowBody, periodLabel,
      scope: targetClient === 'all' ? 'все кабинеты' : (active?.name || ''),
    })

    const { text, error } = await streamAi(payload, partial => setAnalysis(partial))
    setAnalyzing(false)
    if (error) setAnalysis('Не удалось получить разбор.\n\n' + error)
    else if (!text.trim()) setAnalysis('Модель вернула пустой ответ. Попробуйте ещё раз.')
  }

  // Кампании уже загружены вместе со списком, догружать для выгрузки нечего.
  function exportText() {
    setExportOpen(true)
    setExportBody(targetReportText({
      rows: rows.map(r => ({ name: r.client.name, stats: r.stats, campaigns: r.campaigns, error: r.error })),
      periodLabel,
      dateLabel: new Date().toLocaleDateString('ru-RU'),
    }))
  }

  function copyExport() {
    navigator.clipboard?.writeText(exportBody).then(
      () => flash('СКОПИРОВАНО'),
      () => flash('НЕ УДАЛОСЬ СКОПИРОВАТЬ'),
    )
  }

  return (
    <div style={{ paddingBottom: 24 }}>

      <div className="g-topbar" style={{
        position: 'sticky', top: 0, zIndex: 20,
        padding: '8px 20px 12px',
        display: 'flex', flexDirection: 'column', gap: 14,
      }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <span style={{ font: `700 26px ${OSW}`, color: T.text }}>ТАРГЕТ</span>
          <span style={{ color: T.muted, ...mono(500, 10, '.1em') }}>
            {updatedAt
              ? `ОБНОВЛЕНО ${String(updatedAt.getHours()).padStart(2, '0')}:${String(updatedAt.getMinutes()).padStart(2, '0')}`
              : 'ОБНОВЛЯЕМ…'}
          </span>
        </div>

        <ClientSelector
          color={active?.color}
          name={active?.name || 'Все клиенты'}
          meta={targetClient === 'all'
            ? `${clients.filter(c => c.meta_account_id).length} КАБИНЕТОВ · ${periodLabel}`
            : `ОДИН КАБИНЕТ · ${periodLabel}`}
          onOpen={() => setPicker(true)}
        />

        <div className="m-hscroll" style={{ display: 'flex', gap: 6, margin: '0 -20px', padding: '0 20px' }}>
          {PERIODS.map(([id, label]) => {
            const on = !range && period === id
            return (
              <button
                key={id}
                onClick={() => { setRange(null); setPeriod(id) }}
                style={{
                  flex: 'none', padding: '9px 12px', borderRadius: 11, border: 'none', minHeight: 36,
                  background: on ? T.accent : T.surface2,
                  color: on ? T.onAccent : T.text2,
                  ...mono(600, 10.5, '.06em'),
                }}
              >
                {label}
              </button>
            )
          })}

          {/* Свой диапазон — последним в той же ленте, чтобы не заводить
              отдельную строку ради редкого действия. */}
          <button
            onClick={() => {
              setRangeDraft(range || { since: ymd(addDays(todayDate(), -6)), until: ymd(todayDate()) })
              setRangeOpen(true)
            }}
            style={{
              flex: 'none', display: 'flex', alignItems: 'center', gap: 6,
              padding: '9px 12px', borderRadius: 11, minHeight: 36,
              background: range ? T.accent : 'transparent',
              border: `1px dashed ${range ? T.accent : T.soft}`,
              color: range ? T.onAccent : T.text2,
              ...mono(600, 10.5, '.06em'),
            }}
          >
            {range ? periodLabel : 'СВОЙ ПЕРИОД'}
          </button>
        </div>
      </div>

      <div style={{ padding: '18px 20px 0', display: 'flex', flexDirection: 'column', gap: 22 }}>

        {error && (
          <div style={{
            background: 'var(--g-glass-3)', border: T.hair,
            borderRadius: 14, padding: '13px 16px', color: T.hot, font: `500 12px ${SANS}`,
          }}>
            {error}
          </div>
        )}

        {/* Сводка */}
        <div style={{ background: T.surface, borderRadius: 20, padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <div style={{ color: T.muted, ...mono(500, 9.5, '.14em') }}>ПОТРАЧЕНО · {periodLabel}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginTop: 6 }}>
              <span style={{ font: `700 42px ${OSW}`, color: T.text }}>
                {loading ? '···' : money(total.spend)}
              </span>
              {delta !== null && (
                <span style={{ color: delta >= 0 ? T.accentText : T.hot, ...mono(600, 12, '.04em') }}>
                  {delta >= 0 ? '↑' : '↓'} {Math.abs(delta)}% <span style={{ color: T.faint }}>ЗА СУТКИ</span>
                </span>
              )}
            </div>
          </div>

          {series.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 36 }}>
              {series.map((v, i) => (
                <span
                  key={i}
                  style={{
                    flex: 1, borderRadius: 2, minHeight: 2,
                    height: `${Math.max((v / maxBar) * 100, 5)}%`,
                    background: i >= series.length - 3 ? T.accent : T.track,
                  }}
                />
              ))}
            </div>
          )}

          {/* По целям: у каждой свой результат и своя цена. Переписки на весь
              бюджет, как раньше, считали и деньги трафика с охватом. */}
          <div style={{ borderTop: `1px solid ${T.hair}`, paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {loading ? (
              <span style={{ color: T.muted, ...mono(500, 10, '.08em') }}>·</span>
            ) : total.goals.length === 0 ? (
              <span style={{ color: T.muted, font: `400 12px ${SANS}` }}>За период кампаний не было.</span>
            ) : total.goals.map(({ goal, m, count }) => (
              <GoalSummaryRow key={goal} goal={goal} m={m} count={count} share={total.spend ? m.spend / total.spend : 0} />
            ))}
          </div>
        </div>

        {/* Разбор. Кнопка отдельной строкой, а не действием в заголовке
            секции: разбор это не «ещё один экспорт», он стоит денег и его
            ждут секунд десять. */}
        <button
          onClick={analyze}
          disabled={loading || rows.length === 0 || analyzing}
          style={{
            minHeight: 48, borderRadius: 14, border: 'none',
            background: rows.length && !loading ? T.accent : T.surface2,
            color: rows.length && !loading ? T.onAccent : T.muted,
            ...mono(700, 12, '.06em'),
          }}
        >
          {analyzing ? 'РАЗБИРАЕМ…' : 'РАЗБОР ИИ'}
        </button>

        {/* По клиентам */}
        <div>
          <SectionTitle action="ЭКСПОРТ" onAction={exportText}>
            {targetClient === 'all' ? 'ПО КЛИЕНТАМ · ПО РАСХОДУ' : `РАЗБИВКА · ${active?.name?.toUpperCase() || ''}`}
          </SectionTitle>

          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 30 }}>
              <div className="spinner" style={{ width: 26, height: 26 }} />
            </div>
          ) : rows.length === 0 ? (
            <div style={{ color: T.muted, font: `400 12px ${SANS}` }}>
              Ни у одного клиента не привязан рекламный кабинет.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {rows.map(({ client: c, ads, error: rowError }) => {
                const m = ads.m
                const open = openRow === c.id
                return (
                  <button
                    key={c.id}
                    onClick={() => setOpenRow(open ? null : c.id)}
                    style={{
                      display: 'flex', flexDirection: 'column', gap: 11, width: '100%', textAlign: 'left',
                      background: T.surface, borderRadius: 16, padding: '14px 16px',
                      border: 'none', color: T.text,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                      <span style={{ width: 10, height: 10, borderRadius: 3, background: c.color || T.muted, flex: 'none' }} />
                      <span style={{ flex: 1, minWidth: 0, font: `600 14px ${SANS}`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.name}
                      </span>
                      <span style={{ flex: 'none', ...mono(600, 14, '.02em') }}>{m ? money(m.spend) : '—'}</span>
                    </div>

                    <span style={{ height: 4, borderRadius: 3, background: T.track, overflow: 'hidden' }}>
                      <span style={{
                        display: 'block', height: '100%', borderRadius: 3,
                        width: `${((m?.spend || 0) / maxSpend) * 100}%`,
                        background: c.color || T.accent, opacity: .85,
                      }} />
                    </span>

                    <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {!m ? (
                        <span style={{ color: T.muted, ...mono(500, 10.5, '.08em') }}>{rowError ? rowError.toUpperCase() : 'ДАННЫЕ НЕДОСТУПНЫ'}</span>
                      ) : ads.goals.length === 0 ? (
                        <span style={{ color: T.muted, ...mono(500, 10.5, '.08em') }}>НЕТ КАМПАНИЙ ЗА ПЕРИОД</span>
                      ) : ads.goals.map(({ goal, m: gm }) => (
                        <span key={goal} style={{ color: T.muted, ...mono(500, 10.5, '.06em') }}>
                          <span style={{ color: T.text2 }}>{GOALS[goal].label.toUpperCase()}</span> · {goalLine(goal, gm).toUpperCase()}
                        </span>
                      ))}
                    </span>

                    {open && m && ads.goals.map(({ goal, m: gm }) => (
                      <div key={goal} style={{ borderTop: `1px solid ${T.hair}`, paddingTop: 11 }}>
                        <div style={{ color: T.muted, marginBottom: 8, ...mono(600, 9, '.12em') }}>{GOALS[goal].label.toUpperCase()}</div>
                        <MetricGrid items={goalMetrics(goal, gm).slice(0, 6)} />
                      </div>
                    ))}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Кампании — только при выбранном клиенте: по всем кабинетам список
            был бы на сотни строк и потребовал бы запроса на каждый кабинет. */}
        {targetClient !== 'all' && !loading && (
          <div>
            {(() => {
              // Только кампании, которые крутились за период: остальные
              // показывали бы пустые карточки.
              const camps = rows[0]?.ads.camps || []
              const running = camps.filter(c => c.status === 'ACTIVE')
              return (
                <>
                  <SectionTitle>
                    {`КАМПАНИИ ЗА ПЕРИОД · ${camps.length} · АКТИВНЫХ ${running.length}`}
                  </SectionTitle>
                  {camps.length === 0 ? (
                    <div style={{ color: T.muted, font: `400 12px ${SANS}` }}>
                      За выбранный период кампании не крутились.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {camps
                        .map(c => {
                          const cm = c.m
                          const on = c.status === 'ACTIVE'
                          return (
                            <div key={c.id || c.name} style={{
                              display: 'flex', flexDirection: 'column', gap: 8,
                              background: T.surface, borderRadius: 16, padding: '14px 16px',
                            }}>
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                                <span style={{ flex: 1, minWidth: 0, font: `600 13.5px/1.3 ${SANS}`, color: T.text }}>
                                  {c.name}
                                </span>
                                <span style={{
                                  flex: 'none', borderRadius: 7, padding: '4px 8px',
                                  background: on ? T.accent : T.surface2,
                                  color: on ? T.onAccent : T.text2,
                                  ...mono(600, 9, '.06em'),
                                }}>
                                  {on ? 'АКТИВНА' : 'ПАУЗА'}
                                </span>
                              </div>

                              <span style={{ color: T.muted, ...mono(500, 10, '.08em') }}>
                                ЦЕЛЬ: {GOALS[c.goal].label.toUpperCase()}
                              </span>

                              {cm && (
                                <div style={{ borderTop: `1px solid ${T.hair}`, paddingTop: 10 }}>
                                  <MetricGrid items={goalMetrics(c.goal, cm).slice(0, 6)} />
                                </div>
                              )}
                            </div>
                          )
                        })}
                    </div>
                  )}
                </>
              )
            })()}
          </div>
        )}
      </div>

      <Sheet open={rangeOpen} title="Свой период" onClose={() => setRangeOpen(false)}>
        <form
          onSubmit={e => {
            e.preventDefault()
            if (rangeDraft.since > rangeDraft.until) { flash('НАЧАЛО ПОЗЖЕ КОНЦА'); return }
            setRange({ ...rangeDraft })
            setRangeOpen(false)
            setOpenRow(null)
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', gap: 10 }}>
            {[['since', 'С'], ['until', 'ПО']].map(([key, label]) => (
              <label key={key} style={{ flex: 1 }}>
                <span style={{ display: 'block', marginBottom: 6, color: T.muted, ...mono(500, 9.5, '.12em') }}>{label}</span>
                <input
                  required
                  type="date"
                  max={ymd(todayDate())}
                  value={rangeDraft[key]}
                  onChange={e => setRangeDraft({ ...rangeDraft, [key]: e.target.value })}
                  style={{
                    width: '100%', minHeight: 44, padding: '11px 13px', borderRadius: 12,
                    background: T.surface2, border: `1px solid ${T.soft}`, color: T.text,
                    font: `500 14px ${SANS}`, outline: 'none',
                  }}
                />
              </label>
            ))}
          </div>

          {/* Быстрые заготовки: чаще всего нужен прошлый месяц для отчёта. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {QUICK_RANGES.map(([label, make]) => (
              <button
                key={label}
                type="button"
                onClick={() => setRangeDraft(make())}
                style={{
                  padding: '9px 12px', borderRadius: 11, border: 'none', minHeight: 36,
                  background: T.surface2, color: T.text2, ...mono(600, 10, '.04em'),
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <button type="submit" style={{
            marginTop: 4, minHeight: 48, borderRadius: 13, border: 'none',
            background: T.accent, color: T.onAccent, ...mono(700, 12, '.06em'),
          }}>
            ПОКАЗАТЬ
          </button>

          {range && (
            <button
              type="button"
              onClick={() => { setRange(null); setRangeOpen(false) }}
              style={{
                minHeight: 44, borderRadius: 13, background: 'none',
                border: `1px solid ${T.soft}`, color: T.text2, ...mono(600, 11, '.06em'),
              }}
            >
              ВЕРНУТЬСЯ К ПРЕСЕТАМ
            </button>
          )}
        </form>
      </Sheet>

      <Sheet open={analysisOpen} title="Разбор" onClose={() => setAnalysisOpen(false)}>
        <div style={{ color: T.muted, marginBottom: 10, ...mono(500, 9.5, '.12em') }}>
          {periodLabel} · {targetClient === 'all' ? 'ВСЕ КАБИНЕТЫ' : (active?.name || '').toUpperCase()}
        </div>

        {!analysis && analyzing ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '20px 0' }}>
            <div className="spinner" style={{ width: 22, height: 22 }} />
            <span style={{ color: T.muted, ...mono(500, 11, '.08em') }}>ЧИТАЕМ ЦИФРЫ…</span>
          </div>
        ) : (
          <div style={{
            background: T.surface, border: `1px solid ${T.hair}`, borderRadius: 16,
            padding: '14px 15px',
            font: `400 13px/1.6 ${SANS}`, color: T.text,
            whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          }}>
            {analysis}
          </div>
        )}

        {analysis && !analyzing && (
          <button
            onClick={async () => {
              try { await navigator.clipboard.writeText(analysis); flash('СКОПИРОВАНО') }
              catch { flash('НЕ УДАЛОСЬ СКОПИРОВАТЬ') }
            }}
            style={{
              marginTop: 10, minHeight: 46, borderRadius: 13, border: 'none',
              background: T.accent, color: T.onAccent, ...mono(700, 12, '.06em'),
            }}
          >
            СКОПИРОВАТЬ
          </button>
        )}

        {/* Разбор отправляется туда же, куда выгрузка: в чаты с включённым «Таргетом». */}
        {analysis && !analyzing && (
          <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <TgSend body={analysis} flash={flash} />
          </div>
        )}
      </Sheet>

      <Sheet open={exportOpen} title="Выгрузка" onClose={() => setExportOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <pre style={{
              margin: 0, padding: 14, borderRadius: 12, maxHeight: '46dvh', overflow: 'auto',
              background: T.surface2, border: `1px solid ${T.hair}`, color: T.text,
              font: `500 12px/1.55 ${MONO}`, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {exportBody}
            </pre>
            <button
              onClick={copyExport}
              style={{
                minHeight: 48, borderRadius: 13, border: 'none',
                background: T.accent, color: T.onAccent, ...mono(700, 12, '.06em'),
              }}
            >
              СКОПИРОВАТЬ
            </button>
            {exportOpen && exportBody && <TgSend body={exportBody} flash={flash} />}
        </div>
      </Sheet>

      <Sheet open={picker} title="Клиент в таргете" onClose={() => setPicker(false)}>
        <SheetRow
          name="Все клиенты"
          selected={targetClient === 'all'}
          onClick={() => { setTargetClient('all'); setPicker(false); setOpenRow(null); flash('КЛИЕНТ: ВСЕ') }}
        />
        {clients.filter(c => c.meta_account_id).map(c => (
          <SheetRow
            key={c.id}
            color={c.color}
            name={c.name}
            selected={targetClient === c.id}
            onClick={() => { setTargetClient(c.id); setPicker(false); setOpenRow(null); flash('КЛИЕНТ: ' + c.name.toUpperCase()) }}
          />
        ))}
      </Sheet>

      <Toast text={toast} />
    </div>
  )
}

// Отправка выгрузки в Telegram — в чаты, где владелец включил «Таргет». По
// кнопке на каждый чат: их обычно один-два, и выбор в одно касание проще
// списка с подтверждением.
function TgSend({ body, flash }) {
  const [tg, setTg] = useState(null)
  const [sending, setSending] = useState(null)

  useEffect(() => { chatsFor('target').then(setTg) }, [])

  if (!tg) return null
  if (!tg.chats.length) {
    return (
      <div style={{ font: `400 11.5px/1.5 ${SANS}`, color: T.muted }}>
        {tg.error || 'Отправить в Telegram можно в чат, где включён «Таргет»: Настройки → Бот.'}
      </div>
    )
  }

  return tg.chats.map(c => (
    <button
      key={c.chat_id}
      disabled={sending !== null}
      onClick={async () => {
        setSending(c.chat_id)
        const r = await sendToTelegram(c.chat_id, body, 'target')
        setSending(null)
        flash(r.error ? r.error.toUpperCase() : 'ОТПРАВЛЕНО В TELEGRAM')
      }}
      style={{
        minHeight: 48, borderRadius: 13, border: `1px solid ${T.hair}`,
        background: T.surface2, color: T.text, opacity: sending !== null ? 0.6 : 1,
        ...mono(700, 11.5, '.06em'),
      }}
    >
      {sending === c.chat_id ? 'ОТПРАВЛЯЕМ…' : `В TELEGRAM · ${(c.title || '').toUpperCase()}`}
    </button>
  ))
}

// Строка цели в сводке: название, главный результат крупно, цена справа,
// под ней тонкая полоска доли расхода.
function GoalSummaryRow({ goal, m, count, share }) {
  const g = GOALS[goal]
  const { value, cost } = goalResult(goal, m)
  const big = goal === 'other' ? fmtMoney(m.spend) : goal === 'reach' ? fmtCompact(value) : fmtNum(value)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span style={{ flex: 1, minWidth: 0, color: T.muted, ...mono(500, 9.5, '.1em') }}>
          {g.label.toUpperCase()}{count ? ` · ${count}` : ''}
        </span>
        <span style={{ font: `700 18px ${OSW}`, color: T.text }}>{big}</span>
        <span style={{ minWidth: 92, textAlign: 'right', color: goal === 'other' ? T.muted : T.accentText, ...mono(600, 11, '.02em') }}>
          {goal === 'other' ? '' : goal === 'reach' ? `CPM ${fmtMoney(cost)}` : cost ? `по ${fmtMoney(cost)}` : 'нет'}
        </span>
      </div>
      <span style={{ height: 3, borderRadius: 2, background: T.track, overflow: 'hidden' }}>
        <span style={{ display: 'block', height: '100%', width: `${Math.round(share * 100)}%`, background: T.accent, opacity: 0.7 }} />
      </span>
      <span style={{ color: T.faint, ...mono(500, 9, '.06em') }}>{fmtMoney(m.spend)} · {Math.round(share * 100)}% БЮДЖЕТА</span>
    </div>
  )
}

function MetricGrid({ items }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 10px' }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ minWidth: 0 }}>
          <div style={{ font: `700 15px ${OSW}`, color: T.text }}>{value}</div>
          <div style={{ marginTop: 2, color: T.muted, ...mono(500, 8.5, '.08em') }}>{label.toUpperCase()}</div>
        </div>
      ))}
    </div>
  )
}
