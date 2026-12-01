// Карточка клиента — новый экран редизайна. Открывается из блока
// «требуют внимания» на главной. Всё по одному клиенту в одном месте.

import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { today } from '../lib/tz'
import { adMetrics } from '../lib/insights'
import {
  T, SANS, OSW, mono, useToast, Toast, SectionTitle,
  StatusChip, nextStatus, STATUS_LABEL, TYPE_MARK,
} from './ui'
import ClientStats from './ClientStats'
import { planStateRow } from '../lib/postPlan'
import { planWindow, windowTitle, lastDayOf } from '../lib/planWindow'
import { packageLabel, storiesPlan } from '../lib/packages'
import DebtRow from './DebtRow'
import { fetchAccess, createInvite, revokeInvite, disconnectPerson } from '../lib/clientPortal'

// Склонение: 1 съёмка, 2 съёмки, 5 съёмок.
function plural(n, one, few, many) {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

export default function MobileClientCard() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { profile } = useProfile()
  const [toast, flash] = useToast()

  const [client, setClient] = useState(null)
  const [posts, setPosts] = useState([])
  const [shoots, setShoots] = useState([])
  const [ads, setAds] = useState(null)
  const [loading, setLoading] = useState(true)

  // Посты берутся за период договора, а не за календарный месяц: счётчик
  // «7 из 12» над ними считается именно по периоду, и месяц под ним показывал
  // бы другие публикации. Границы даёт lib/planWindow.js.
  //
  // Клиента поэтому читаем первым: пока не известна дата договора, неизвестны
  // и границы. Съёмка ближайшая, от периода не зависит и идёт параллельно.
  const load = useCallback(async () => {
    setLoading(true)
    const cRes = await supabase.from('clients').select('*').eq('id', id).single()
    const period = planWindow(cRes.data?.contract_end, today())

    const [pRes, sRes] = await Promise.all([
      supabase.from('posts').select('id, title, status, post_type, publish_date')
        .eq('client_id', id)
        .gte('publish_date', period.startsOn).lte('publish_date', lastDayOf(period))
        .order('publish_date', { ascending: false }),
      supabase.from('shoots').select('id, shoot_date, time_start, location, status')
        .eq('client_id', id).gte('shoot_date', today()).neq('status', 'cancelled')
        .order('shoot_date').order('time_start').limit(1),
    ])

    setClient(cRes.data || null)
    setPosts(pRes.data || [])
    setShoots(sRes.data || [])
    setLoading(false)
    return cRes.data
  }, [id])

  useEffect(() => { load() }, [load])

  // Расход по таргету тянем только для админа и только если кабинет привязан:
  // запрос идёт через свою функцию, которая всё равно отказала бы остальным.
  useEffect(() => {
    if (!client?.meta_account_id || profile?.role !== 'admin') return
    let cancelled = false
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch('/api/meta-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ accountId: client.meta_account_id, datePreset: 'last_30d' }),
      }).catch(() => null)
      if (!res || !res.ok || cancelled) return
      const data = await res.json().catch(() => null)
      if (data?.stats && !cancelled) setAds(adMetrics(data.stats, data.campaigns))
    })()
    return () => { cancelled = true }
  }, [client?.meta_account_id, profile?.role])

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
    flash('СТАТУС → ' + STATUS_LABEL[next].toUpperCase())
  }

  if (loading || !client) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}>
        <div className="spinner" style={{ width: 28, height: 28 }} />
      </div>
    )
  }

  // Тот же источник, что во вкладке «Клиенты» и в блоке «требуют внимания»:
  // сохранённое число, а не подсчёт записей в контент-плане.
  // План месяца и долг раздельно: «0 из 12 постов» и отдельно «3/4 долг».
  const plan = planStateRow(client)
  const periodTitle = windowTitle(planWindow(client.contract_end, today())).toUpperCase()
  const total = plan.plan
  const done = plan.planDone
  const pct = total ? Math.min(Math.round((done / total) * 100), 100) : 0
  const remaining = plan.left
  const nextShoot = shoots[0]
  const color = client.color || T.accent

  return (
    <div style={{ maxWidth: 430, margin: '0 auto', paddingBottom: 24 }}>

      {/* Шапка в цвете клиента */}
      <div style={{
        background: color, color: T.onAccent,
        borderRadius: '0 0 28px 28px', padding: '14px 20px 20px',
        paddingTop: 'calc(14px + env(safe-area-inset-top))',
        display: 'flex', flexDirection: 'column', gap: 16,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <button
            onClick={() => navigate('/')}
            style={{ background: 'none', border: 'none', color: T.onAccent, minHeight: 32, padding: 0, ...mono(600, 11, '.1em') }}
          >
            ← НАЗАД
          </button>
          {/* Пакет виден сразу: от него зависит и план постов, и норма сторис,
              по которой бот считает сводку. */}
          <span style={{ opacity: .65, ...mono(600, 11, '.1em') }}>
            ПАКЕТ {packageLabel(client.package).toUpperCase()}
          </span>
        </div>

        <div style={{ font: `700 40px/.92 ${OSW}`, textTransform: 'uppercase' }}>{client.name}</div>

        <div>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ opacity: .7, ...mono(500, 10.5, '.12em') }}>
              {done} ИЗ {total} ПОСТОВ · {periodTitle}
              {plan.extra > 0 ? ` · +${plan.extra}` : ''}
            </span>
            <span style={{ font: `700 20px ${OSW}` }}>{pct}%</span>
          </div>
          <div style={{ marginTop: 8, height: 8, borderRadius: 4, background: 'rgba(10,10,11,.2)', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', borderRadius: 4, background: T.onAccent }} />
          </div>
          <DebtRow done={plan.debtDone} total={plan.debt} onColor />
        </div>
      </div>

      <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 22 }}>

        <div style={{ color: T.muted, font: `400 12px/1.45 ${SANS}` }}>
          {storiesPlan(client.package) === null
            ? `Пакет ${packageLabel(client.package)}: сторис не входят — в сводке бота клиент идёт прочерком.`
            : `Пакет ${packageLabel(client.package)}: ${storiesPlan(client.package)} сторис в день, по этой норме бот считает сводку в 10:30 и 12:00.`}
        </div>

        {/* Плитки */}
        <div style={{ display: 'flex', gap: 8 }}>
          {[
            [remaining, `ОСТАЛОСЬ ${plural(remaining, 'ПОСТ', 'ПОСТА', 'ПОСТОВ')}`, false],
            [shoots.length, `${plural(shoots.length, 'СЪЁМКА', 'СЪЁМКИ', 'СЪЁМОК')} В ПЛАНЕ`, false],
            [ads === null ? '—' : `$${Math.round(ads.spend)}`, 'ТАРГЕТ · 30 ДН', true],
          ].map(([value, label, accent]) => (
            <div key={label} style={{ flex: 1, minWidth: 0, background: T.surface, borderRadius: 14, padding: '12px 14px' }}>
              <div style={{ font: `700 22px ${OSW}`, color: accent ? T.accentText : T.text }}>{value}</div>
              <div style={{ marginTop: 2, color: T.muted, ...mono(500, 8.5, '.1em') }}>{label}</div>
            </div>
          ))}
        </div>

        {/* Действия */}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => navigate('/content')}
            style={{ flex: 1, minHeight: 46, borderRadius: 13, border: 'none', background: T.accent, color: T.onAccent, ...mono(700, 12, '.06em') }}
          >
            + ПОСТ
          </button>
          <button
            onClick={() => navigate('/shoots')}
            style={{ flex: 1, minHeight: 46, borderRadius: 13, border: `1px solid ${T.soft}`, background: 'none', color: T.text, ...mono(600, 12, '.06em') }}
          >
            + СЪЁМКА
          </button>
        </div>

        <ClientStats client={client} ads={ads} />

        {/* Ближайшая съёмка */}
        <div>
          <SectionTitle>БЛИЖАЙШАЯ СЪЁМКА</SectionTitle>
          <div style={{ background: T.surface, border: `1px solid ${T.hair}`, borderRadius: 16, padding: '14px 16px' }}>
            {nextShoot ? (
              <span style={{ color: T.text, ...mono(500, 11.5, '.08em') }}>
                {nextShoot.shoot_date.split('-').reverse().slice(0, 2).join('.')}
                {nextShoot.time_start ? ` · ${nextShoot.time_start.slice(0, 5)}` : ''}
                {nextShoot.location ? ` · ${nextShoot.location.toUpperCase()}` : ''}
              </span>
            ) : (
              <span style={{ color: T.muted, ...mono(500, 11.5, '.08em') }}>СЪЁМОК В ПЛАНЕ НЕТ</span>
            )}
          </div>
        </div>

        {/* Контент клиента */}
        <div>
          <SectionTitle action="ВЕСЬ ПЛАН →" onAction={() => navigate('/content')}>
            КОНТЕНТ КЛИЕНТА
          </SectionTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {posts.slice(0, 4).map(p => (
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
                  <StatusChip status={p.status} onAdvance={() => advance(p)} />
                </div>
              </div>
            ))}
            {posts.length === 0 && (
              <div style={{ color: T.muted, font: `400 12px ${SANS}` }}>В этом периоде постов ещё нет.</div>
            )}
          </div>
        </div>

        {profile?.role === 'admin' && <ClientAccess clientId={client.id} flash={flash} />}
      </div>

      <Toast text={toast} />
    </div>
  )
}

// Кто из клиента входит в его кабинет — только администратору. Ссылка видна
// один раз, сразу после создания: в базе от неё остаётся только хэш.
function ClientAccess({ clientId, flash }) {
  const [state, setState] = useState(null)
  const [link, setLink] = useState(null)

  const load = useCallback(() => fetchAccess(clientId).then(setState), [clientId])
  useEffect(() => { setLink(null); load() }, [load])

  const run = async (fn, after) => {
    const r = await fn()
    if (r.error) { flash(r.error.toUpperCase()); return }
    after?.(r)
    load()
  }

  const ddmm = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
  const row = { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderTop: `1px solid ${T.hair}` }

  return (
    <div>
      <SectionTitle>ДОСТУП КЛИЕНТА</SectionTitle>
      <div style={{ background: T.surface, border: `1px solid ${T.hair}`, borderRadius: 16, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', color: T.muted, font: `400 12px/1.5 ${SANS}` }}>
          Кабинет только для просмотра: контент-план, съёмки, пакет и реклама. Ссылка одноразовая, живёт 7 дней.
        </div>
        {(state?.people || []).map(p => (
          <div key={p.id} style={row}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', font: `600 13.5px ${SANS}`, color: T.text }}>{p.full_name || p.email}</span>
              <span style={{ display: 'block', marginTop: 2, color: T.muted, ...mono(500, 9.5, '.06em') }}>{(p.email || '').toUpperCase()}</span>
            </span>
            <button
              onClick={() => window.confirm(`Отключить ${p.full_name || p.email}?`) && run(() => disconnectPerson(p.id), () => flash('ОТКЛЮЧЁН'))}
              style={{ minHeight: 32, padding: '0 10px', borderRadius: 10, border: 'none', background: T.surface2, color: T.hot, ...mono(600, 10, '.06em') }}
            >
              ОТКЛЮЧИТЬ
            </button>
          </div>
        ))}
        {(state?.invites || []).map(i => (
          <div key={i.id} style={row}>
            <span style={{ flex: 1, color: T.muted, font: `400 12px ${SANS}` }}>Ссылка до {ddmm(i.expires_at)}</span>
            <button
              onClick={() => run(() => revokeInvite(i.id), () => flash('ССЫЛКА ОТОЗВАНА'))}
              style={{ minHeight: 32, padding: '0 10px', borderRadius: 10, border: 'none', background: 'none', color: T.muted, ...mono(600, 10, '.06em') }}
            >
              ОТОЗВАТЬ
            </button>
          </div>
        ))}
        <div style={{ ...row, flexDirection: 'column', alignItems: 'stretch' }}>
          {link ? (
            <>
              <div style={{ font: `500 12px/1.4 ${SANS}`, color: T.text2, wordBreak: 'break-all' }}>{link}</div>
              <button
                onClick={async () => {
                  // На телефоне удобнее сразу открыть «Поделиться», если он есть.
                  if (navigator.share) { try { await navigator.share({ title: 'Кабинет клиента 1M', url: link }); return } catch { /* закрыли */ } }
                  navigator.clipboard?.writeText(link).then(() => flash('ССЫЛКА СКОПИРОВАНА'))
                }}
                style={{ minHeight: 44, borderRadius: 12, border: 'none', background: T.accent, color: T.onAccent, ...mono(700, 11.5, '.06em') }}
              >
                ОТПРАВИТЬ ССЫЛКУ
              </button>
              <div style={{ color: T.faint, font: `400 11px/1.4 ${SANS}` }}>Видно только сейчас — потом можно создать новую.</div>
            </>
          ) : (
            <button
              onClick={() => run(() => createInvite(clientId), r => setLink(r.link))}
              style={{ minHeight: 44, borderRadius: 12, border: 'none', background: T.accent, color: T.onAccent, ...mono(700, 11.5, '.06em') }}
            >
              ПРИГЛАСИТЬ В КАБИНЕТ
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
