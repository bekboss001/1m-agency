// Коррекция KPI владельцем и разбор KPI ИИ, на компьютере.
//
// Окно коррекции открывается с карточки метрики: там видны все пропуски
// месяца, и любой можно зачесть с причиной; план постов можно снизить по
// клиенту; итоговый процент можно выставить руками. Всё пишется в
// kpi_adjustments и сразу пересчитывает KPI (src/lib/staffKpi.js).

import { useState } from 'react'
import { D, ARCHIVO, GROTESK, NUM } from './tokens'
import { Icon, LimeButton } from './ui'
import { excuseDay, cutPlan, overrideKpi, removeAdjustment } from '../lib/kpiAdjust'
import { kpiReviewPayload } from '../lib/kpiReview'
import { supabase } from '../lib/supabase'

const dm = iso => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '')

export const METRIC_TITLE = { stories: 'Норма сторис', plan: 'План постов', onTime: 'Выкладка в срок' }

// Частые причины одним нажатием: печатать одно и то же каждый раз долго.
const PRESETS = [
  'Клиент не согласовал вовремя',
  'Клиент не дал материал',
  'Отменили съёмку',
  'Сбой Instagram или бота',
  'Клиент на паузе',
]

const btn = (on = false) => ({
  height: 30, padding: '0 11px', borderRadius: 8, border: 'none', cursor: 'pointer',
  background: on ? D.lime : D.input3, color: on ? D.onLime : D.t3,
  fontFamily: GROTESK, fontSize: 12, fontWeight: on ? 700 : 500,
})

const field = {
  height: 32, borderRadius: 8, border: 'none', outline: 'none', padding: '0 10px',
  background: D.input2, color: D.t2, fontFamily: GROTESK, fontSize: 12.5,
}

/** Причина: заготовки и своё поле. onSubmit(reason). */
function ReasonForm({ submitLabel, onSubmit, onCancel, busy, extra = null }) {
  const [reason, setReason] = useState('')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px', borderRadius: 10, background: D.ctrl, marginTop: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {PRESETS.map(p => (
          <button key={p} type="button" onClick={() => setReason(p)} style={btn(reason === p)}>{p}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {extra}
        <input
          value={reason} onChange={e => setReason(e.target.value)} placeholder="Причина, её видите только вы"
          style={{ ...field, flex: 1 }} maxLength={300}
        />
        <LimeButton height={32} disabled={busy || !reason.trim()} onClick={() => onSubmit(reason)}>{busy ? '…' : submitLabel}</LimeButton>
        <button type="button" onClick={onCancel} style={btn()}>Отмена</button>
      </div>
    </div>
  )
}

/**
 * Окно коррекции одной метрики.
 *
 * @param k       KPI метрики из staffKpi (с byClient, override, auto)
 * @param month   { from, to }
 */
export function AdjustModal({ metric, k, emp, month, onClose, onChanged }) {
  const [open, setOpen] = useState(null)   // ключ строки, где открыта форма
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [pct, setPct] = useState('')
  const [cutN, setCutN] = useState('1')

  async function run(fn) {
    setBusy(true); setErr(null)
    const r = await fn()
    setBusy(false)
    if (r.error) { setErr(r.error); return }
    setOpen(null)
    onChanged()
  }

  const rows = k.byClient || []

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{
        width: 720, maxWidth: 'calc(100vw - 48px)', maxHeight: '84vh', display: 'flex', flexDirection: 'column',
        borderRadius: 14, background: D.card, boxShadow: `inset 0 0 0 1px ${D.b4}, 0 24px 60px rgba(0,0,0,.6)`,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px 20px', boxShadow: `inset 0 -1px 0 ${D.b2}`, flex: 'none' }}>
          <span style={{ flex: 1, fontFamily: ARCHIVO, fontWeight: 800, fontSize: 16, color: D.t1 }}>
            Коррекция · {METRIC_TITLE[metric]}
          </span>
          <span style={{ fontFamily: ARCHIVO, fontWeight: 800, fontSize: 18, color: D.t2, marginRight: 14, ...NUM }}>
            {k.pct === null ? '—' : `${k.pct}%`}
            {k.override && <span style={{ fontFamily: GROTESK, fontWeight: 500, fontSize: 11.5, color: D.mut2 }}> · авто {k.auto ?? '—'}%</span>}
          </span>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: D.mut, padding: 4 }}><Icon name="close" size={15} /></button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 18, fontFamily: GROTESK }}>
          {err && <div style={{ padding: '9px 12px', borderRadius: 9, background: D.errBg, color: D.err, fontSize: 12.5 }}>{err}</div>}

          <div style={{ fontSize: 12, color: D.mut2, lineHeight: 1.5 }}>
            {metric === 'plan'
              ? 'Если клиент не дал материал или поставил работу на паузу, план клиента на этот месяц можно снизить. KPI пересчитается от нового плана.'
              : 'Зачтённый день не учитывается вовсе: ни как выполненный, ни как пропуск. Сотрудник увидит только новый итог, без пометки о зачёте.'}
          </div>

          {/* Пропуски по клиентам */}
          {rows.map(c => (
            <div key={c.id}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: c.color || D.off }} />
                <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: D.t2 }}>{c.name}</span>
                <span style={{ fontSize: 12, color: D.mut2, ...NUM }}>
                  {metric === 'plan' ? `${c.done} из ${c.plan}${c.cut ? ` (было ${c.fullPlan})` : ''}` : `${c.hit} из ${c.total}`}
                </span>
              </div>

              {metric === 'plan' ? (
                c.cut ? (
                  <Line text={`План снижен на ${c.cut.amount}`} reason={c.cut.reason} onUndo={() => run(() => removeAdjustment(c.cut.id))} busy={busy} />
                ) : open === `plan|${c.id}` ? (
                  <ReasonForm
                    busy={busy} submitLabel="Снизить"
                    extra={<input type="number" min={1} max={c.plan} value={cutN} onChange={e => setCutN(e.target.value)} style={{ ...field, width: 64 }} title="На сколько постов" />}
                    onCancel={() => setOpen(null)}
                    onSubmit={reason => {
                      const n = Math.round(Number(cutN))
                      if (!(n >= 1 && n <= c.plan)) { setErr(`Снизить можно на 1–${c.plan}`); return }
                      run(() => cutPlan({ emp, clientId: c.id, month: month.from, amount: n, reason }))
                    }}
                  />
                ) : c.done < c.plan ? (
                  <button onClick={() => { setOpen(`plan|${c.id}`); setCutN(String(c.plan - c.done)) }} style={btn()}>Снизить план</button>
                ) : (
                  <div style={{ fontSize: 12, color: D.quiet }}>План выполнен</div>
                )
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {c.missed.length === 0 && c.excused.length === 0 && <div style={{ fontSize: 12, color: D.quiet }}>Пропусков нет</div>}
                  {c.missed.map(m => {
                    const day = metric === 'stories' ? m.day : m
                    const key = `${metric}|${c.id}|${day}`
                    return (
                      <div key={key}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span style={{ width: 52, fontSize: 12.5, color: D.t3, ...NUM }}>{dm(day)}</span>
                          <span style={{ flex: 1, fontSize: 12, color: D.mut2 }}>
                            {metric === 'stories' ? `сторис ${m.done} из ${m.plan}` : 'пост не вышел'}
                          </span>
                          {open !== key && <button onClick={() => setOpen(key)} style={btn()}>Не по вине</button>}
                        </div>
                        {open === key && (
                          <ReasonForm
                            busy={busy} submitLabel="Зачесть" onCancel={() => setOpen(null)}
                            onSubmit={reason => run(() => excuseDay({ emp, metric, clientId: c.id, day, reason }))}
                          />
                        )}
                      </div>
                    )
                  })}
                  {c.excused.map(e => (
                    <Line key={e.id} text={`${dm(e.day)} зачтено`} reason={e.reason} onUndo={() => run(() => removeAdjustment(e.id))} busy={busy} />
                  ))}
                </div>
              )}
            </div>
          ))}

          {/* Итог руками */}
          <div style={{ paddingTop: 14, boxShadow: `0 -1px 0 ${D.b2}` }}>
            <div style={{ fontSize: 10.5, letterSpacing: '0.14em', color: D.mut2, marginBottom: 8 }}>ИТОГ ВРУЧНУЮ</div>
            {k.override ? (
              <Line text={`Выставлено ${k.override.pct}% (по данным ${k.auto ?? '—'}%)`} reason={k.override.reason} onUndo={() => run(() => removeAdjustment(k.override.id))} busy={busy} />
            ) : open === 'override' ? (
              <ReasonForm
                busy={busy} submitLabel="Сохранить" onCancel={() => setOpen(null)}
                extra={<input type="number" min={0} max={100} value={pct} onChange={e => setPct(e.target.value)} placeholder="%" style={{ ...field, width: 64 }} />}
                onSubmit={reason => {
                  const n = Math.round(Number(pct))
                  if (pct === '' || !(n >= 0 && n <= 100)) { setErr('Процент от 0 до 100'); return }
                  run(() => overrideKpi({ emp, metric, month: month.from, pct: n, reason }))
                }}
              />
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1, fontSize: 12, color: D.mut2 }}>Когда разбирать по одному дню долго: процент за месяц ставится руками, расчёт остаётся рядом.</span>
                <button onClick={() => { setOpen('override'); setPct(k.pct ?? '') }} style={btn()}>Выставить %</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function Line({ text, reason, onUndo, busy }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', borderRadius: 8, background: D.okBg }}>
      <span style={{ fontSize: 12.5, color: D.ok, fontWeight: 700, ...NUM }}>✓ {text}</span>
      <span style={{ flex: 1, fontSize: 12, color: D.t4 }}>{reason}</span>
      <button onClick={onUndo} disabled={busy} style={btn()}>Отменить</button>
    </div>
  )
}

/* ─────────────────────────────── Разбор ИИ ─────────────────────────────── */

/**
 * Разбор месяца ИИ и подсказки «что зачесть» с кнопкой на каждой.
 * props — всё, что нужно kpiReviewPayload.
 */
export function KpiReview({ onChanged, ...props }) {
  const [state, setState] = useState(null)   // null | { loading } | { error } | { review, suggestions, misses }
  const [done, setDone] = useState(() => new Set())
  const [busy, setBusy] = useState(null)
  const [copied, setCopied] = useState(false)

  async function run() {
    setState({ loading: true }); setDone(new Set())
    const { payload, misses } = await kpiReviewPayload(props)
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) { setState({ error: 'Сессия истекла, войдите заново' }); return }
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) { setState({ error: body.error || `Ошибка ${res.status}` }); return }
      setState({ review: body.review, suggestions: body.suggestions.filter(s => misses.has(s.miss)), misses })
    } catch {
      setState({ error: 'Нет связи с сервером' })
    }
  }

  async function accept(s) {
    const m = state.misses.get(s.miss)
    setBusy(s.miss)
    const r = await excuseDay({ emp: props.emp, metric: m.metric, clientId: m.clientId, day: m.day, reason: s.reason })
    setBusy(null)
    if (r.error) { setState(st => ({ ...st, actionError: r.error })); return }
    setDone(d => new Set(d).add(s.miss))
    onChanged()
  }

  return (
    <div style={{ borderRadius: 14, background: D.card, boxShadow: `inset 0 0 0 1px ${D.b4}`, padding: '18px 20px', fontFamily: GROTESK }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 10.5, letterSpacing: '0.16em', color: D.mut2 }}>РАЗБОР ИИ</div>
          <div style={{ fontSize: 12, color: D.mut2, marginTop: 5 }}>
            Что получилось, где просело, что сказать сотруднику и какие пропуски похожи на «не по вине».
          </div>
        </div>
        {state?.review && (
          <button style={btn()} onClick={() => navigator.clipboard?.writeText(state.review).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}>
            {copied ? 'Скопировано' : 'Скопировать'}
          </button>
        )}
        <LimeButton onClick={run} disabled={state?.loading || !props.monthData}>
          {state?.loading ? 'Разбираем…' : state ? 'Ещё раз' : 'Разобрать месяц'}
        </LimeButton>
      </div>

      {state?.loading && <div style={{ fontSize: 12.5, color: D.mut2, marginTop: 14 }}>Собираем пропуски, съёмки и контент-план, это до минуты…</div>}
      {state?.error && <div style={{ marginTop: 14, padding: '9px 12px', borderRadius: 9, background: D.errBg, color: D.err, fontSize: 12.5 }}>{state.error}</div>}

      {state?.suggestions && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 10.5, letterSpacing: '0.14em', color: D.mut2, marginBottom: 8 }}>
            ПРЕДЛАГАЕТ ЗАЧЕСТЬ · {state.suggestions.length}
          </div>
          {state.suggestions.length === 0 ? (
            <div style={{ fontSize: 12.5, color: D.mut2 }}>Пропусков, похожих на «не по вине сотрудника», не нашёл.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {state.suggestions.map(s => {
                const m = state.misses.get(s.miss)
                const ok = done.has(s.miss)
                return (
                  <div key={s.miss} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 9, background: ok ? D.okBg : D.ctrl }}>
                    <span style={{ width: 150, flex: 'none', fontSize: 12.5, color: D.t3 }}>
                      {dm(m.day)} · {METRIC_TITLE[m.metric]}
                    </span>
                    <span style={{ width: 140, flex: 'none', fontSize: 12, color: D.t4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {props.base.clients.find(c => c.id === m.clientId)?.name || ''}
                    </span>
                    <span style={{ flex: 1, fontSize: 12, color: D.mut2 }}>{s.reason}</span>
                    {ok
                      ? <span style={{ fontSize: 12, fontWeight: 700, color: D.ok }}>✓ Зачтено</span>
                      : <button style={btn(true)} disabled={busy !== null} onClick={() => accept(s)}>{busy === s.miss ? '…' : 'Зачесть'}</button>}
                  </div>
                )
              })}
            </div>
          )}
          {state.actionError && <div style={{ marginTop: 8, fontSize: 12, color: D.err }}>{state.actionError}</div>}
        </div>
      )}

      {state?.review && (
        <pre style={{
          margin: '16px 0 0', padding: 14, borderRadius: 10, background: D.ctrl,
          fontFamily: GROTESK, fontSize: 13, lineHeight: 1.6, color: D.t3, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        }}>
          {state.review}
        </pre>
      )}
    </div>
  )
}
