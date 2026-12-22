// Контент-план (вариант 1a): один селектор клиента вместо облака чипов,
// статус двигается тапом по чипу без открытия карточки.

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { logAction } from '../lib/auditLog'
import { planStateRow, PLAN_COLUMNS } from '../lib/postPlan'
import { planPeriod } from '../lib/instagram'
import { planWindow, shiftWindow, windowTitle, windowDays, lastDayOf } from '../lib/planWindow'
import { parseYmd, today } from '../lib/tz'
import {
  T, SANS, OSW, mono, useToast, Toast, Sheet, SheetRow, ClientSelector,
  StatusChip, Fab, EmptyState, nextStatus, FLOW, STATUS_LABEL, TYPE_MARK,
} from './ui'

const MONTHS = ['ЯНВАРЬ', 'ФЕВРАЛЬ', 'МАРТ', 'АПРЕЛЬ', 'МАЙ', 'ИЮНЬ', 'ИЮЛЬ', 'АВГУСТ', 'СЕНТЯБРЬ', 'ОКТЯБРЬ', 'НОЯБРЬ', 'ДЕКАБРЬ']
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const DOW_HEAD = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС']
const TYPES = [['reels', 'Reels'], ['carousel', 'Карусель'], ['stories', 'Stories'], ['post', 'Пост']]

export default function MobileContent() {
  const { profile } = useProfile()
  const [toast, flash] = useToast()

  const [clients, setClients] = useState([])
  const [posts, setPosts] = useState([])
  const [shoots, setShoots] = useState([])
  const [loading, setLoading] = useState(true)
  const [client, setClient] = useState('all')
  const [view, setView] = useState('list')
  const [statusFilter, setStatusFilter] = useState('all')
  const [picker, setPicker] = useState(false)
  // ?new=1 приходит с главной, с кнопки «+»: форма открыта сразу. Метку убираем,
  // иначе форма открывалась бы и при обновлении страницы.
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState(() => params.get('new') === '1')
  useEffect(() => {
    if (params.get('new')) setParams({}, { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [form, setForm] = useState({ title: '', post_type: 'reels', publish_date: '', client_id: '' })
  const [saving, setSaving] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)

  const isClient = profile?.role === 'client'
  // Окно плана, которое смотрим: 0 — текущее, -1 — предыдущее.
  //
  // Границы задаёт договор выбранного клиента: «договор до 14-го» означает
  // план с 14-го по 14-е. Раньше здесь был календарный месяц, и выгрузка для
  // клиента расходилась с планом, который ему считают. См. lib/planWindow.js.
  //
  // У «всех клиентов» общего договора нет, поэтому там окно остаётся
  // календарным месяцем: это свод, а не чей-то план.
  const [shift, setShift] = useState(0)

  // Пользователь-клиент видит только свою компанию и не может её сменить.
  useEffect(() => {
    if (isClient && profile?.client_id) setClient(profile.client_id)
  }, [isClient, profile?.client_id])

  // Клиент приходит из той же загрузки, поэтому первое окно считается без
  // договора — календарным месяцем, а как только список пришёл, окно
  // пересчитывается и посты перечитываются по его границам.
  const active = clients.find(c => c.id === client) || null
  const period = useMemo(
    () => shiftWindow(planWindow(active?.contract_end, today()), shift),
    [active?.contract_end, shift],
  )
  // last — последний день окна включительно: в запросах ниже стоит lte.
  const first = period.startsOn
  const last = lastDayOf(period)

  const load = useCallback(async () => {
    setLoading(true)
    const [cRes, pRes, sRes] = await Promise.all([
      supabase.from('clients').select(`id, name, color, contract_end, instagram_account_id, ${PLAN_COLUMNS}`).eq('is_active', true).order('number'),
      supabase.from('posts').select('id, client_id, title, status, post_type, publish_date, ig_permalink, off_plan')
        .gte('publish_date', first).lte('publish_date', last)
        .order('publish_date'),
      supabase.from('shoots').select('id, client_id, shoot_date')
        .gte('shoot_date', first).lte('shoot_date', last).neq('status', 'cancelled'),
    ])
    setClients(cRes.data || [])
    setPosts(pRes.data || [])
    setShoots(sRes.data || [])
    setLoading(false)
  }, [first, last])

  useEffect(() => { load() }, [load])

  const scoped = useMemo(
    () => (client === 'all' ? posts : posts.filter(p => p.client_id === client)),
    [posts, client],
  )

  const counts = useMemo(() => {
    const c = { all: scoped.length }
    for (const s of FLOW) c[s] = scoped.filter(p => p.status === s).length
    return c
  }, [scoped])

  const visible = statusFilter === 'all' ? scoped : scoped.filter(p => p.status === statusFilter)

  // Группировка по дню публикации — заголовок «6 сентября · сегодня».
  const groups = useMemo(() => {
    const map = new Map()
    for (const p of visible) {
      if (!map.has(p.publish_date)) map.set(p.publish_date, [])
      map.get(p.publish_date).push(p)
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [visible])

  async function advance(post) {
    const next = nextStatus(post.status)
    setPosts(ps => ps.map(p => (p.id === post.id ? { ...p, status: next } : p)))
    const { error } = await supabase
      .from('posts')
      .update({ status: next, ...(next === 'published' ? { published_at: new Date().toISOString() } : {}) })
      .eq('id', post.id)
    if (error) {
      setPosts(ps => ps.map(p => (p.id === post.id ? { ...p, status: post.status } : p)))
      flash('НЕ УДАЛОСЬ СОХРАНИТЬ')
      return
    }
    await logAction(supabase, 'status_changed', 'post', post.title, { status: next })
    flash('СТАТУС → ' + STATUS_LABEL[next].toUpperCase())
  }

  async function createPost(e) {
    e.preventDefault()
    const clientId = client === 'all' ? form.client_id : client
    if (!clientId || !form.title.trim() || !form.publish_date) return
    setSaving(true)
    const { error } = await supabase.from('posts').insert({
      client_id: clientId,
      title: form.title.trim(),
      post_type: form.post_type,
      publish_date: form.publish_date,
      status: 'idea',
    })
    setSaving(false)
    if (error) { flash('НЕ УДАЛОСЬ СОЗДАТЬ'); return }
    await logAction(supabase, 'created', 'post', form.title.trim())
    setCreating(false)
    setForm({ title: '', post_type: 'reels', publish_date: '', client_id: '' })
    flash('ПОСТ СОЗДАН')
    load()
  }

  // Документ уходит клиенту, поэтому он всегда про одного клиента и одно
  // окно плана: свод по всем пятнадцати согласовывать не с кем.
  async function exportPdf() {
    if (pdfBusy) return
    if (client === 'all') { flash('СНАЧАЛА ВЫБЕРИТЕ КЛИЕНТА'); return }
    setPdfBusy(true)
    try {
      const { exportContentPlanPdf } = await import('../lib/contentPlanPdf')
      await exportContentPlanPdf({ clientId: client, period })
      flash('PDF СОБРАН')
    } catch (e) {
      flash('НЕ УДАЛОСЬ: ' + String(e?.message || e).toUpperCase().slice(0, 40))
    }
    setPdfBusy(false)
  }

  // Считаем по сохранённому published_posts, как во вкладке «Клиенты»:
  // контент-план заполнен не для всех, и подсчёт записей давал бы 0 из 12
  // там, где план на деле закрыт.
  const periodTitle = windowTitle(period).toUpperCase()
  const selMeta = client === 'all'
    ? `${clients.length} КЛИЕНТОВ · ${periodTitle}`
    : `${planStateRow(active).planDone} ИЗ ${planStateRow(active).plan} ПОСТОВ${planStateRow(active).debt ? ` · ДОЛГ ${planStateRow(active).debtDone}/${planStateRow(active).debt}` : ''} · ${periodTitle}`

  function dayTitle(dateStr) {
    const d = parseYmd(dateStr)
    const isToday = dateStr === today()
    return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]} · ${isToday ? 'сегодня' : DOW[d.getDay()]}`
  }

  return (
    <div style={{ paddingBottom: 24 }}>

      {/* Sticky-хедер */}
      <div className="g-topbar" style={{
        position: 'sticky', top: 0, zIndex: 20,
        padding: '8px 20px 12px',
        display: 'flex', flexDirection: 'column', gap: 14,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span style={{ font: `700 26px ${OSW}`, color: T.text }}>КОНТЕНТ-ПЛАН</span>
          <div style={{ display: 'flex', gap: 3, background: T.surface2, borderRadius: 11, padding: 3, flex: 'none' }}>
            {[['list', 'СПИСОК'], ['cal', 'КАЛЕНДАРЬ']].map(([id, label]) => (
              <button
                key={id}
                onClick={() => setView(id)}
                style={{
                  border: 'none', borderRadius: 9, padding: '7px 10px', minHeight: 32,
                  background: view === id ? T.text : 'transparent',
                  color: view === id ? T.bg : T.text2,
                  ...mono(600, 10, '.06em'),
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!isClient && (
          <ClientSelector
            color={active?.color}
            name={active?.name || 'Все клиенты'}
            meta={selMeta}
            onOpen={() => setPicker(true)}
          />
        )}

        {/* Переключение периодов плана */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <MonthArrow label="‹" onClick={() => setShift(m => m - 1)} title="Предыдущий период" />
          <button
            onClick={() => setShift(0)}
            style={{
              flex: 1, minHeight: 36, borderRadius: 11, border: 'none', background: 'none',
              color: shift === 0 ? T.muted : T.accent, ...mono(600, 10.5, '.12em'),
            }}
          >
            {periodTitle}
            {shift !== 0 && ' · К ТЕКУЩЕМУ'}
          </button>
          <MonthArrow label="›" onClick={() => setShift(m => m + 1)} title="Следующий период" />
          <button
            onClick={exportPdf}
            aria-label="Экспорт плана в PDF"
            style={{
              flex: 'none', height: 36, padding: '0 12px', borderRadius: 11,
              background: T.surface2, border: `1px solid ${T.hair}`,
              // Кнопка остаётся на месте и при «всех клиентах»: спрятанную
              // никто не найдёт, а приглушённая объясняет себя нажатием.
              color: client === 'all' ? T.faint : T.text,
              opacity: pdfBusy ? .6 : 1,
              ...mono(700, 10, '.1em'),
            }}
          >
            {pdfBusy ? '…' : 'PDF'}
          </button>
        </div>

        <div className="m-hscroll" style={{ display: 'flex', flexWrap: 'nowrap', gap: 6, margin: '0 -20px', padding: '0 20px' }}>
          {[['all', 'ВСЕ'], ...FLOW.map(s => [s, STATUS_LABEL[s].toUpperCase()])].map(([id, label]) => {
            const on = statusFilter === id
            return (
              <button
                key={id}
                onClick={() => setStatusFilter(id)}
                style={{
                  flex: 'none', display: 'flex', alignItems: 'center', gap: 6,
                  padding: '9px 12px', borderRadius: 11, border: 'none', minHeight: 36,
                  background: on ? T.text : T.surface2,
                  color: on ? T.bg : T.text2,
                  ...mono(600, 10.5, '.06em'),
                }}
              >
                {label}
                <span style={{ opacity: .5 }}>{counts[id] ?? 0}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div style={{ padding: '18px 20px 0' }}>
        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
            <div className="spinner" style={{ width: 26, height: 26 }} />
          </div>
        ) : view === 'cal' ? (
          <CalendarGrid
            posts={scoped}
            shoots={client === 'all' ? shoots : shoots.filter(s => s.client_id === client)}
            period={period}
          />
        ) : groups.length === 0 ? (
          <EmptyState
            title="Здесь пусто"
            hint={statusFilter === 'all' ? 'В этом периоде постов нет.' : 'Нет постов с таким статусом — смените фильтр.'}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {groups.map(([date, items]) => (
              <div key={date}>
                <div style={{ color: T.muted, marginBottom: 10, ...mono(600, 10.5, '.14em') }}>
                  {dayTitle(date).toUpperCase()}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {items.map(p => {
                    const c = clients.find(x => x.id === p.client_id)
                    return (
                      <div key={p.id} style={{
                        display: 'flex', gap: 12, background: T.surface,
                        border: `1px solid ${T.hair}`, borderRadius: 16, padding: 14,
                      }}>
                        <span style={{
                          width: 40, height: 40, flex: 'none', borderRadius: 13, background: T.chip,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          color: T.text2, ...mono(600, 11, '.04em'),
                        }}>
                          {TYPE_MARK[p.post_type] || 'PO'}
                        </span>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <span style={{ font: `600 14px/1.25 ${SANS}`, color: T.text }}>{p.title}</span>
                          <span style={{ color: T.muted, ...mono(500, 10.5, '.1em') }}>
                            {[c?.name?.toUpperCase(), (p.post_type || '').toUpperCase()].filter(Boolean).join(' · ')}
                          </span>
                          <InstagramMarks post={p} client={c} />
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <StatusChip status={p.status} onAdvance={() => advance(p)} />
                            <span style={{ color: T.faint, ...mono(500, 10, '.06em') }}>ТАП — ДАЛЬШЕ</span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {!isClient && <Fab label="+ ПОСТ" onClick={() => setCreating(true)} />}

      <Sheet open={picker} title="Выбор клиента" onClose={() => setPicker(false)}>
        <SheetRow
          name="Все клиенты"
          count={`${posts.length}`}
          selected={client === 'all'}
          onClick={() => { setClient('all'); setPicker(false); flash('КЛИЕНТ: ВСЕ') }}
        />
        {clients.map(c => {
          return (
            <SheetRow
              key={c.id}
              color={c.color}
              name={c.name}
              count={`${planStateRow(c).planDone}/${planStateRow(c).plan}`}
              selected={client === c.id}
              onClick={() => { setClient(c.id); setPicker(false); flash('КЛИЕНТ: ' + c.name.toUpperCase()) }}
            />
          )
        })}
      </Sheet>

      <Sheet open={creating} title="Новый пост" onClose={() => setCreating(false)}>
        <form onSubmit={createPost} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {client === 'all' && (
            <Field label="КЛИЕНТ">
              <select
                required
                value={form.client_id}
                onChange={e => setForm({ ...form, client_id: e.target.value })}
                style={inputStyle}
              >
                <option value="">Выберите клиента</option>
                {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="ЗАГОЛОВОК">
            <input
              required
              value={form.title}
              onChange={e => setForm({ ...form, title: e.target.value })}
              placeholder="О чём пост"
              style={inputStyle}
            />
          </Field>
          <Field label="ТИП">
            <div style={{ display: 'flex', gap: 6 }}>
              {TYPES.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setForm({ ...form, post_type: id })}
                  style={{
                    flex: 1, minHeight: 40, borderRadius: 11, border: 'none',
                    background: form.post_type === id ? T.text : T.surface2,
                    color: form.post_type === id ? T.bg : T.text2,
                    ...mono(600, 10, '.04em'),
                  }}
                >
                  {label.toUpperCase()}
                </button>
              ))}
            </div>
          </Field>
          <Field label="ДАТА ПУБЛИКАЦИИ">
            <input
              required
              type="date"
              value={form.publish_date}
              onChange={e => setForm({ ...form, publish_date: e.target.value })}
              style={inputStyle}
            />
          </Field>
          <button
            type="submit"
            disabled={saving}
            style={{
              marginTop: 4, minHeight: 48, borderRadius: 13, border: 'none',
              background: T.accent, color: T.onAccent, opacity: saving ? .6 : 1,
              ...mono(700, 12, '.06em'),
            }}
          >
            {saving ? 'СОХРАНЯЕМ…' : 'СОЗДАТЬ ПОСТ'}
          </button>
        </form>
      </Sheet>

      <Toast text={toast} />
    </div>
  )
}

// Отметки сверки с Instagram под постом: ссылка на публикацию, «вне плана»,
// а если пост отмечен опубликованным, но в ленте его нет, «нет в Instagram».
function InstagramMarks({ post, client }) {
  const synced = Boolean(client?.instagram_account_id) && client?.carry_posts !== null && client?.carry_posts !== undefined
  let missing = false
  if (synced && !post.ig_permalink && post.status === 'published' && post.post_type !== 'stories' && client.contract_end) {
    const { since } = planPeriod(client.contract_end, today())
    const age = Math.round((parseYmd(today()) - parseYmd(post.publish_date)) / 86400000)
    missing = post.publish_date >= since && age >= 2
  }
  if (!post.ig_permalink && !missing) return null

  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      {post.ig_permalink && (
        <a href={post.ig_permalink} target="_blank" rel="noreferrer" style={{ color: T.accentText, textDecoration: 'none', ...mono(700, 10, '.08em') }}>
          INSTAGRAM ↗
        </a>
      )}
      {post.off_plan && <span style={{ color: T.warn, ...mono(700, 10, '.08em') }}>ВНЕ ПЛАНА</span>}
      {missing && <span style={{ color: T.hot, ...mono(700, 10, '.08em') }}>НЕТ В INSTAGRAM</span>}
    </span>
  )
}

const inputStyle = {
  width: '100%', minHeight: 44, padding: '11px 13px', borderRadius: 12,
  background: T.surface2, border: `1px solid ${T.soft}`, color: T.text,
  font: `500 14px ${SANS}`, outline: 'none',
}

function MonthArrow({ label, onClick, title }) {
  return (
    <button
      onClick={onClick}
      aria-label={title}
      style={{
        width: 44, height: 36, flex: 'none', borderRadius: 11,
        background: T.surface2, border: `1px solid ${T.hair}`, color: T.text,
        font: `600 16px ${OSW}`,
      }}
    >
      {label}
    </button>
  )
}

function Field({ label, children }) {
  return (
    <label style={{ display: 'block' }}>
      <span style={{ display: 'block', marginBottom: 6, color: T.muted, ...mono(500, 9.5, '.12em') }}>{label}</span>
      {children}
    </label>
  )
}

// Вид «Календарь»: сетка 7×N, под числом — точки постов.
//
// Дни идут сплошь от начала окна до его конца, поэтому период с 14 сентября
// по 13 октября рисуется одной сеткой. Первое число месяца подписано: иначе
// в такой сетке не видно, где сентябрь кончился.
function CalendarGrid({ posts, shoots = [], period }) {
  const days = windowDays(period)
  const lead = (parseYmd(days[0]).getDay() + 6) % 7
  const cells = [...Array(lead).fill(null), ...days]
  const todayStr = today()

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 5, marginBottom: 6 }}>
        {DOW_HEAD.map(d => (
          <span key={d} style={{ textAlign: 'center', color: T.muted, ...mono(500, 9.5, '.06em') }}>{d}</span>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 5 }}>
        {cells.map((key, i) => {
          if (key === null) return <span key={`e${i}`} />
          const day = Number(key.slice(8, 10))
          const dayPosts = posts.filter(p => p.publish_date === key)
          const dayShoots = shoots.filter(s => s.shoot_date === key)
          const isToday = key === todayStr
          return (
            <div key={key} style={{
              aspectRatio: '1', borderRadius: 10, padding: 4,
              background: isToday ? T.accent : T.surface,
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3,
            }}>
              <span style={{ color: isToday ? T.onAccent : T.text, ...mono(500, 11, '.02em') }}>
                {day}
                {day === 1 && key !== period.startsOn && (
                  <span style={{ opacity: .55, ...mono(500, 8, '.04em') }}>
                    {' ' + MONTHS[Number(key.slice(5, 7)) - 1].slice(0, 3)}
                  </span>
                )}
              </span>
              <span style={{ display: 'flex', gap: 2 }}>
                {dayPosts.slice(0, 3).map(p => (
                  <span key={p.id} style={{
                    width: 4, height: 4, borderRadius: '50%',
                    background: isToday ? T.onAccent : T.accent,
                  }} />
                ))}
                {dayShoots.slice(0, 2).map(s => (
                  <span key={s.id} style={{ width: 4, height: 4, borderRadius: '50%', background: T.hot }} />
                ))}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
