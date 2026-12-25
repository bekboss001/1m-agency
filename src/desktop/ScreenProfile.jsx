// Профиль на компьютере (редизайн 02.12.2026, design_handoff_1m_agency_redesign).
//
// Владелец в своём профиле видит агентство: KPI сводкой, команду, всех
// клиентов, кому нужна съёмка (с кнопкой «Назначить») и съёмки на две недели.
// По нажатию на человека открывается его профиль (?emp=id): там KPI по
// клиентам с коррекцией и разбор ИИ. Сотрудник видит то же о себе.
//
// Счёт тот же, что в телефоне (lib/staffKpi.js), данные — lib/useStaffProfile.js.
// Шрифты и лаймовый — нынешние десктопные (решение владельца).

import { useState, useEffect, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/useProfile'
import { nowAstana, parseYmd } from '../lib/tz'
import { planStateRow } from '../lib/postPlan'
import { duties, dutyLabel, packageLabel } from '../lib/packages'
import {
  staffKpi, shootGaps, upcomingShoots, monthBounds, grade, addDaysIso,
  SHOOT_GAP_DAYS, SHOOT_LOOKBACK_DAYS,
} from '../lib/staffKpi'
import { useStaffProfile } from '../lib/useStaffProfile'
import { D, FONT, NUM, SHOOT_STATUS } from './tokens'
import { Icon, LimeButton, Input, Toggle } from './ui'
import { createShoot } from './data'
import { usePush, forgetPushDevice, PUSH_PREFS } from '../lib/usePush'
import { AdjustModal, KpiReview } from './KpiAdjust'

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб']
const ROLE_LABEL = { admin: 'Владелец', smm: 'SMM-менеджер', operator: 'Оператор', client: 'Клиент' }
const ROLE_COLOR = { smm: '#b78cff', operator: D.lime }

const GRADE_COLOR = { ok: D.ok, warn: D.warn, bad: D.err, none: D.mut }
const RED = '#ff6a55'
const LABEL = { fontFamily: FONT, fontSize: 12, fontWeight: 600, color: D.quiet }
const teamCols = office => `200px 64px repeat(${office ? 4 : 3}, minmax(0,1fr)) 96px`

const dm = iso => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '')
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

function plural(n, one, few, many) {
  const a = Math.abs(n)
  if (a % 10 === 1 && a % 100 !== 11) return one
  if (a % 10 >= 2 && a % 10 <= 4 && (a % 100 < 12 || a % 100 > 14)) return few
  return many
}

function initials(name) {
  if (!name) return '—'
  const p = name.trim().split(/\s+/)
  return (p[0][0] + (p[1]?.[0] || '')).toUpperCase()
}

// Сводка KPI по команде: складываем дни и посты, а не средние проценты, иначе
// человек с двумя днями весил бы столько же, сколько человек с тридцатью.
function sumKpi(team) {
  const acc = { stories: [0, 0], plan: [0, 0, 0], onTime: [0, 0], office: [0, 0] }
  for (const e of team) {
    if (e.kpi.stories) { acc.stories[0] += e.kpi.stories.hit; acc.stories[1] += e.kpi.stories.total }
    if (e.kpi.plan) { acc.plan[0] += e.kpi.plan.done; acc.plan[1] += e.kpi.plan.plan; acc.plan[2] += e.kpi.plan.expected }
    if (e.kpi.office) { acc.office[0] += e.kpi.office.hit; acc.office[1] += e.kpi.office.total }
    if (e.kpi.onTime) { acc.onTime[0] += e.kpi.onTime.hit; acc.onTime[1] += e.kpi.onTime.total }
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : null)
  return {
    stories: { hit: acc.stories[0], total: acc.stories[1], pct: pct(...acc.stories) },
    plan: { done: acc.plan[0], plan: acc.plan[1], expected: acc.plan[2], pct: pct(acc.plan[0], acc.plan[1]) },
    onTime: { hit: acc.onTime[0], total: acc.onTime[1], pct: pct(...acc.onTime) },
    office: team.some(e => e.kpi.office) ? { hit: acc.office[0], total: acc.office[1], pct: pct(...acc.office) } : null,
  }
}

export default function ScreenProfile() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { profile } = useProfile()

  const isAdmin = profile?.role === 'admin'
  const viewing = isAdmin ? params.get('emp') : null
  const own = !viewing
  const empId = viewing || profile?.employee_id || null
  const seeAll = own && isAdmin

  const [ym, setYm] = useState(() => {
    const n = nowAstana()
    return [n.getFullYear(), n.getMonth()]
  })
  const month = useMemo(() => monthBounds(ym[0], ym[1]), [ym])
  const { base, monthData, reload, reloadMonth } = useStaffProfile(month, profile)
  const [adjusting, setAdjusting] = useState(null)
  const [roleFilter, setRoleFilter] = useState('all')

  const [uid, setUid] = useState(null)
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setUid(data?.user?.id || null)) }, [])

  const [nameDraft, setNameDraft] = useState(null)
  const [msg, setMsg] = useState(null)

  const today = base?.today
  const me = base?.employees.find(e => e.id === empId) || null
  const role = viewing ? me?.role : profile?.role

  const myClients = useMemo(() => {
    if (!base) return []
    return seeAll ? base.clients : base.clients.filter(c => duties(c, empId).any)
  }, [base, seeAll, empId])

  const kpi = useMemo(() => {
    if (!base || !monthData || !empId || seeAll) return null
    // Сотруднику KPI уже посчитал сервер, без следов поправок (api/kpi.js).
    if (!isAdmin) return monthData.ownKpi
    return staffKpi({ emp: empId, clients: base.clients, month, today, firstMedia: base.firstMedia, ...monthData })
  }, [base, monthData, empId, seeAll, month, today, isAdmin])

  const gaps = useMemo(
    () => (base ? shootGaps({ clients: myClients, shoots: base.shoots, today }) : []),
    [base, myClients, today],
  )
  const gapOf = useMemo(() => new Map(gaps.map(g => [g.client.id, g])), [gaps])
  const alarm = gaps.filter(g => g.needs)

  const shoots = useMemo(
    () => (base ? upcomingShoots(base.shoots, empId, today, { all: seeAll }) : []),
    [base, empId, today, seeAll],
  )
  const clientRow = useMemo(() => new Map((base?.clients || []).map(c => [c.id, c])), [base])
  const empName = useMemo(() => new Map((base?.employees || []).map(e => [e.id, e.name])), [base])

  const team = useMemo(() => {
    if (!seeAll || !base || !monthData) return []
    return base.employees
      .filter(e => e.role === 'smm' || e.role === 'operator')
      .map(e => {
        const list = base.clients.filter(c => duties(c, e.id).any)
        return {
          ...e,
          clients: list.length,
          needShoot: shootGaps({ clients: list, shoots: base.shoots, today }).filter(g => g.needs).length,
          kpi: staffKpi({ emp: e.id, clients: base.clients, month, today, firstMedia: base.firstMedia, ...monthData }),
        }
      })
  }, [seeAll, base, monthData, month, today])

  function flash(text) {
    setMsg(text)
    setTimeout(() => setMsg(null), 3500)
  }

  async function savePersonal(patch) {
    const { error } = await supabase.rpc('update_my_profile', patch)
    if (error) { flash(error.message); return false }
    await reload()
    flash('Сохранено')
    return true
  }

  async function uploadAvatar(file) {
    if (!file || !uid) return
    if (file.size > 2 * 1024 * 1024) { flash('Файл больше 2 МБ'); return }
    const path = `${uid}/avatar.${(file.name.split('.').pop() || 'jpg').toLowerCase()}`
    const { error } = await supabase.storage.from('avatars').upload(path, file, { upsert: true })
    if (error) { flash('Не удалось загрузить: ' + error.message); return }
    const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path)
    await savePersonal({ p_avatar_url: `${pub.publicUrl}?v=${Date.now()}` })
  }

  function shiftMonth(delta) {
    const d = new Date(ym[0], ym[1] + delta, 1)
    setYm([d.getFullYear(), d.getMonth()])
  }

  const now = nowAstana()
  const isCurrentMonth = ym[0] === now.getFullYear() && ym[1] === now.getMonth()

  if (!base) {
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: D.mut, fontFamily: FONT }}>
        Загружаем профиль…
      </div>
    )
  }

  const name = me?.name || (own ? profile?.full_name || profile?.email?.split('@')[0] : '') || ''
  const joined = me?.created_at ? new Date(me.created_at) : null
  const linked = Boolean(empId) || seeAll
  // Поправлять KPI может только владелец и только в чужом профиле, и только
  // когда таблица поправок уже создана миграцией.
  const canAdjust = isAdmin && Boolean(viewing) && Boolean(monthData) && !monthData.adjustmentsMissing

  // Сводка KPI наверху: у владельца по всей команде, у сотрудника своя.
  const summary = seeAll ? (monthData ? sumKpi(team) : null) : kpi
  const staffCount = base.employees.filter(e => e.role === 'smm' || e.role === 'operator').length
  const subline = seeAll
    ? `${ROLE_LABEL.admin} · ${myClients.length} ${plural(myClients.length, 'клиент', 'клиента', 'клиентов')} · ${staffCount} ${plural(staffCount, 'сотрудник', 'сотрудника', 'сотрудников')}`
    : [
      ROLE_LABEL[role] || '—',
      myClients.length ? `${myClients.length} ${plural(myClients.length, 'клиент', 'клиента', 'клиентов')}` : '',
      joined ? `в команде с ${MONTHS_GEN[joined.getMonth()]} ${joined.getFullYear()}` : '',
    ].filter(Boolean).join(' · ')

  const teamShown = team.filter(e => roleFilter === 'all' || e.role === roleFilter)
  const working = teamShown.filter(e => e.clients > 0)
  const idle = teamShown.filter(e => e.clients === 0)
  const operators = base.employees.filter(e => e.role === 'operator')

  // Съёмки на две недели — группами по дням.
  const byDay = []
  for (const s of shoots) {
    const last = byDay[byDay.length - 1]
    if (last && last.date === s.shoot_date) last.items.push(s)
    else byDay.push({ date: s.shoot_date, items: [s] })
  }

  return (
    <div style={{ height: '100%', overflowY: 'auto' }}>
      <div style={{ maxWidth: 1320, margin: '0 auto', padding: '28px 28px 40px', display: 'flex', flexDirection: 'column', gap: 18 }}>

        {!own && (
          <button
            onClick={() => setParams({}, { replace: true })}
            style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, color: D.lime, fontFamily: FONT, fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}
          >
            ← Мой профиль
          </button>
        )}

        {/* Шапка */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <label style={{ position: 'relative', flex: 'none', cursor: own && me ? 'pointer' : 'default' }}>
            {me?.avatar_url ? (
              <img src={me.avatar_url} alt="" style={{ width: 64, height: 64, borderRadius: 18, objectFit: 'cover', display: 'block' }} />
            ) : (
              <span style={{
                width: 64, height: 64, borderRadius: 18, background: D.lime, color: D.onLime,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontFamily: FONT, fontWeight: 700, fontSize: 24,
              }}>
                {initials(name)}
              </span>
            )}
            {own && me && (
              <>
                <span style={{
                  position: 'absolute', right: -5, bottom: -5, width: 24, height: 24, borderRadius: 8,
                  background: D.t1, color: D.onLime, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  boxShadow: `0 0 0 3px ${D.bg}`,
                }}>
                  <Icon name="plus" size={12} stroke={2.4} />
                </span>
                <input type="file" accept="image/*" style={{ display: 'none' }}
                  onChange={e => { uploadAvatar(e.target.files?.[0]); e.target.value = '' }} />
              </>
            )}
          </label>

          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {nameDraft === null ? (
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                <h1 style={{ margin: 0, fontFamily: FONT, fontWeight: 700, fontSize: 30, letterSpacing: '-0.02em', color: D.t1 }}>
                  {name || 'Без имени'}
                </h1>
                {own && me && (
                  <button onClick={() => setNameDraft(me.name || '')}
                    style={{ background: 'none', border: 'none', padding: 0, color: D.mut, fontFamily: FONT, fontSize: 12, cursor: 'pointer' }}>
                    изменить
                  </button>
                )}
              </div>
            ) : (
              <form
                onSubmit={async e => { e.preventDefault(); if (await savePersonal({ p_name: nameDraft })) setNameDraft(null) }}
                style={{ display: 'flex', gap: 8, maxWidth: 420 }}
              >
                <Input value={nameDraft} onChange={setNameDraft} maxLength={24} autoFocus />
                <LimeButton type="submit" height={38}>Сохранить</LimeButton>
                <button type="button" onClick={() => setNameDraft(null)}
                  style={{ height: 38, padding: '0 12px', borderRadius: 9, border: 'none', background: D.ctrl, color: D.mut, fontFamily: FONT, fontSize: 13 }}>
                  Отмена
                </button>
              </form>
            )}
            <span style={{ fontFamily: FONT, fontSize: 13, color: D.quiet }}>{subline}</span>
          </div>

          {(kpi || seeAll) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 'none' }}>
              <span style={LABEL}>KPI за</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <NavButton dir={-1} onClick={() => shiftMonth(-1)} />
                <span style={{ minWidth: 124, textAlign: 'center', fontFamily: FONT, fontWeight: 700, fontSize: 15, color: D.t1 }}>
                  {MONTHS[ym[1]]} {ym[0]}
                </span>
                <NavButton dir={1} onClick={() => shiftMonth(1)} disabled={isCurrentMonth} />
              </div>
            </div>
          )}
        </div>

        {msg && (
          <div style={{ padding: '10px 14px', borderRadius: 10, background: D.ctrl, color: D.t3, fontFamily: FONT, fontSize: 13 }}>{msg}</div>
        )}

        {!linked && (
          <Card>
            <div style={{ fontFamily: FONT, fontSize: 13, color: D.mut2 }}>
              Профиль не связан с карточкой сотрудника, поэтому съёмки и KPI не считаются. Это делает владелец в настройках.
            </div>
          </Card>
        )}

        {monthData?.kpiError && (
          <Card>
            <div style={{ fontFamily: FONT, fontSize: 13, color: D.mut2 }}>KPI не загрузился: {monthData.kpiError}. Обновите страницу.</div>
          </Card>
        )}

        {/* Сводка KPI. total и plan пустые, когда показывать можно только итог (staffView). */}
        {summary && (summary.stories || summary.plan || summary.onTime || summary.office) && (
          <div style={{ display: 'grid', gridTemplateColumns: `1.6fr repeat(${summary.office ? 5 : 4}, minmax(0,1fr))`, gap: 10 }}>
            <ReleaseTile plan={summary.plan} isCurrentMonth={isCurrentMonth} />
            <KpiTile label="Норма сторис" k={summary.stories} sub={summary.stories?.total ? `${summary.stories.hit} из ${summary.stories.total} дней` : summary.stories?.total === null ? 'за месяц' : 'замеров нет'} />
            <KpiTile label="План постов" k={summary.plan} sub={!summary.plan ? '' : summary.plan.plan === null ? 'за месяц' : `${summary.plan.done} из ${summary.plan.plan}`} />
            <KpiTile label="Выкладка в срок" k={summary.onTime} sub={summary.onTime?.total ? `${summary.onTime.hit} из ${summary.onTime.total} · вт, пт, вс` : summary.onTime?.total === null ? 'за месяц' : 'дней выкладки не было'} />
            {summary.office && <KpiTile label="Приход вовремя" k={summary.office} sub={summary.office.total ? `${summary.office.hit} из ${summary.office.total} дней` : summary.office.total === null ? 'за месяц' : 'рабочих дней не было'} />}
            <div style={tileStyle}>
              <span style={LABEL}>Нужна съёмка</span>
              <span style={{ fontFamily: FONT, fontSize: 34, fontWeight: 700, lineHeight: 1, color: alarm.length ? RED : D.ok, ...NUM }}>{alarm.length}</span>
              <span style={{ fontFamily: FONT, fontSize: 12, color: D.quiet }}>не снимали дольше {SHOOT_GAP_DAYS} дн.</span>
            </div>
          </div>
        )}

        {linked && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 380px', gap: 18, alignItems: 'start' }}>

            {/* Левая колонка */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>

              {seeAll && (
                <section style={{ ...sectionStyle, padding: 0, overflow: 'hidden' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '18px 20px 14px' }}>
                    <span style={titleStyle}>Команда</span>
                    <button onClick={() => navigate('/office')} style={{ ...linkStyle, marginLeft: 0, order: 1 }}>Отметки в офисе</button>
                    <span
                      title="Сторис засчитываются тому, кто их делает по пакету: в Standart и Ultra SMM, в Mini и TikTok ведущему проект. Посты оператору, в Mini и TikTok ему же. Если на проекте один человек, он делает всё."
                      style={{ width: 20, height: 20, borderRadius: '50%', background: D.active, color: D.mut2, fontFamily: FONT, fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center', cursor: 'help' }}
                    >
                      ?
                    </span>
                    <div style={{ flex: 1 }} />
                    <div style={{ display: 'flex', padding: 3, borderRadius: 10, background: D.ctrl2, gap: 2 }}>
                      {[['all', 'Все'], ['operator', 'Операторы'], ['smm', 'SMM']].map(([k, l]) => (
                        <button
                          key={k}
                          onClick={() => setRoleFilter(k)}
                          style={{
                            border: 'none', height: 28, padding: '0 12px', borderRadius: 8, cursor: 'pointer',
                            background: roleFilter === k ? D.lime : 'transparent', color: roleFilter === k ? D.onLime : D.t4,
                            fontFamily: FONT, fontSize: 12.5, fontWeight: 700,
                          }}
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: teamCols(summary?.office), gap: 18, padding: '10px 20px', borderTop: `1px solid ${D.b4}`, borderBottom: `1px solid ${D.b4}`, ...LABEL, fontSize: 12, color: D.quiet2 }}>
                    <span>Сотрудник</span><span>Клиенты</span><span>Норма сторис</span><span>План постов</span><span>Выкладка в срок</span>{summary?.office && <span>Приход вовремя</span>}<span>Нужна съёмка</span>
                  </div>
                  {!monthData ? (
                    <div style={{ padding: '14px 20px', fontFamily: FONT, fontSize: 13, color: D.quiet }}>Считаем…</div>
                  ) : (
                    working.map(e => <TeamRow key={e.id} e={e} office={Boolean(summary?.office)} onOpen={() => setParams({ emp: e.id })} />)
                  )}
                  <div style={{ padding: '12px 20px', fontFamily: FONT, fontSize: 12.5, color: D.quiet2 }}>
                    {idle.length ? `Без клиентов: ${idle.map(e => e.name).join(', ')} · ` : ''}отметка на шкале постов — сколько должно выйти к сегодня
                  </div>
                </section>
              )}

              {/* KPI по клиентам: в профиле конкретного человека */}
              {kpi && monthData && (kpi.stories || kpi.plan || kpi.onTime || kpi.office) && (
                <div style={{ display: 'grid', gridTemplateColumns: kpi.office ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
                  {kpi.stories && (
                    <KpiCard
                      title="Норма сторис"
                      value={kpi.stories.pct}
                      override={kpi.stories.override} auto={kpi.stories.auto}
                      onAdjust={canAdjust ? () => setAdjusting('stories') : null}
                      sub={kpi.stories.total
                        ? `${kpi.stories.hit} из ${kpi.stories.total} ${plural(kpi.stories.total, 'дня', 'дней', 'дней')} норма закрыта к 12:00`
                        : kpi.stories.total === null ? 'Итог за месяц' : monthData.storiesMissing ? 'Замеры ещё не включены' : 'Замеров за месяц нет: бот делает их в 12:00'}
                      rows={kpi.stories.byClient.map(c => ({
                        ...c, value: `${c.hit}/${c.total}`, p: c.total ? Math.round((c.hit / c.total) * 100) : null,
                        note: c.missed.slice(-3).map(m => `${dm(m.day)}: ${m.done} из ${m.plan}`).join(' · '),
                        excused: c.excused.map(e => `${dm(e.day)}: ${e.reason}`),
                      }))}
                    />
                  )}
                  {kpi.plan && (
                    <KpiCard
                      title="План постов"
                      value={kpi.plan.pct}
                      override={kpi.plan.override} auto={kpi.plan.auto}
                      onAdjust={canAdjust ? () => setAdjusting('plan') : null}
                      sub={kpi.plan.plan === null ? 'Итог за месяц' : `${kpi.plan.done} из ${kpi.plan.plan}` + (isCurrentMonth ? ` · по графику к сегодня ${kpi.plan.expected}` : '')}
                      rows={kpi.plan.byClient.map(c => ({
                        ...c, value: `${c.done}/${c.plan}`, p: c.plan ? Math.min(100, Math.round((c.done / c.plan) * 100)) : null,
                        note: c.source === 'plan' ? 'Instagram не подключён, по контент-плану' : '',
                        excused: c.cut ? [`план снижен с ${c.fullPlan} до ${c.plan}: ${c.cut.reason}`] : [],
                      }))}
                    />
                  )}
                  {kpi.onTime && (
                    <KpiCard
                      title="Выкладка в срок"
                      value={kpi.onTime.pct}
                      override={kpi.onTime.override} auto={kpi.onTime.auto}
                      onAdjust={canAdjust ? () => setAdjusting('onTime') : null}
                      sub={kpi.onTime.total ? `${kpi.onTime.hit} из ${kpi.onTime.total} дней выкладки · вт, пт, вс` : kpi.onTime.total === null ? 'Итог за месяц' : 'Дней выкладки в месяце ещё не было'}
                      rows={kpi.onTime.byClient.map(c => ({
                        ...c, value: `${c.hit}/${c.total}`, p: c.total ? Math.round((c.hit / c.total) * 100) : null,
                        note: c.missed.length ? 'нет поста: ' + c.missed.slice(-5).map(dm).join(', ') : '',
                        excused: c.excused.map(e => `${dm(e.day)}: ${e.reason}`),
                      }))}
                    />
                  )}
                  {kpi.office && (
                    <KpiCard
                      title="Приход вовремя"
                      value={kpi.office.pct}
                      override={kpi.office.override} auto={kpi.office.auto}
                      onAdjust={canAdjust ? () => setAdjusting('office') : null}
                      sub={kpi.office.total ? `${kpi.office.hit} из ${kpi.office.total} дней вовремя` : kpi.office.total === null ? 'Итог за месяц' : 'Рабочих дней в офисе ещё не было'}
                      rows={[...kpi.office.days].reverse().filter(d => ['late', 'absent', 'excused'].includes(d.state)).slice(0, 5).map(d => ({
                        id: d.day, name: dm(d.day), value: d.at || 'нет', p: d.state === 'excused' ? null : 0,
                        note: d.state === 'late' ? `опоздание ${d.late} мин` : d.state === 'absent' ? 'отметки нет' : '',
                        excused: d.excuse ? [d.excuse.reason] : [],
                      }))}
                    />
                  )}
                </div>
              )}

              {/* Разбор ИИ: только владелец, в профиле сотрудника. Держится
                  смонтированным при перезагрузке месяца, чтобы не терять ответ. */}
              {isAdmin && viewing && (kpi?.stories || kpi?.plan || kpi?.onTime || kpi?.office) && (
                <KpiReview
                  emp={empId} empName={me?.name || ''} role={ROLE_LABEL[role] || role || ''}
                  kpi={kpi} base={base} month={month} monthData={monthData}
                  monthLabel={`${MONTHS[ym[1]]} ${ym[0]}`}
                  onChanged={reloadMonth}
                />
              )}

              {/* Клиенты */}
              <section style={{ ...sectionStyle, padding: '18px 20px 8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
                  <span style={titleStyle}>{seeAll ? 'Клиенты' : 'Мои клиенты'} · {myClients.length}</span>
                  <button onClick={() => navigate('/')} style={linkStyle}>Открыть таблицу →</button>
                </div>
                {myClients.length === 0 ? (
                  <div style={{ fontFamily: FONT, fontSize: 12.5, color: D.mut2, padding: '8px 0 12px' }}>Клиенты за вами не закреплены.</div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', columnGap: 28 }}>
                    {myClients.map(c => (
                      <ClientItem key={c.id} c={c} g={gapOf.get(c.id)} duty={seeAll ? '' : dutyLabel(duties(c, empId))} onOpen={() => navigate(`/?client=${c.id}`)} />
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Правая колонка */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
              <NeedShoot alarm={alarm} operators={operators} today={today} onCreated={reload} />

              <section style={{ ...sectionStyle, padding: '18px 18px 10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
                  <span style={titleStyle}>Съёмки · 2 недели</span>
                  <button onClick={() => navigate('/shoots')} style={linkStyle}>Расписание →</button>
                </div>
                {byDay.length === 0 && (
                  <div style={{ fontFamily: FONT, fontSize: 12.5, color: D.mut2, padding: '8px 0 10px' }}>Съёмок в ближайшие две недели нет.</div>
                )}
                {byDay.map(g => {
                  const d = parseYmd(g.date)
                  const isToday = g.date === today
                  return (
                    <div key={g.date} style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 0 6px', borderTop: `1px solid ${D.b4}` }}>
                      <span style={{ ...LABEL, fontSize: 12, color: isToday ? D.lime : D.quiet, marginBottom: 4 }}>
                        {isToday ? 'Сегодня' : g.date === addDaysIso(today, 1) ? 'Завтра' : DOW[d.getDay()]} · {dm(g.date)}
                      </span>
                      {g.items.map(s => {
                        const c = clientRow.get(s.client_id)
                        const st = SHOOT_STATUS[s.status] || SHOOT_STATUS.planned
                        const who = seeAll
                          ? empName.get(s.operator_id || s.smm_id) || 'никто не назначен'
                          : s.operator_id === empId ? 'оператор' : s.smm_id === empId ? 'SMM' : ''
                        return (
                          <button
                            key={s.id}
                            onClick={() => navigate(`/shoots?date=${s.shoot_date}`)}
                            style={{ display: 'grid', gridTemplateColumns: '48px 8px minmax(0,1fr) auto', gap: 10, alignItems: 'center', padding: '5px 0', border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer' }}
                          >
                            <span style={{ fontFamily: FONT, fontSize: 12, fontWeight: 600, color: D.t4, ...NUM }}>{(s.time_start || '').slice(0, 5) || '—'}</span>
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: st.color }} />
                            <span style={{ fontFamily: FONT, fontSize: 13.5, fontWeight: 700, color: D.t2, ...ellipsis }}>{c?.name || 'Без клиента'}</span>
                            <span style={{ fontFamily: FONT, fontSize: 11.5, color: D.quiet }}>{who}</span>
                          </button>
                        )
                      })}
                    </div>
                  )
                })}
              </section>

              {own && <PushPanel />}

              {own && (
                <button
                  onClick={async () => {
                    if (!window.confirm('Выйти из аккаунта?')) return
                    await forgetPushDevice()
                    await supabase.auth.signOut()
                    navigate('/login')
                  }}
                  style={{
                    alignSelf: 'flex-start', height: 36, padding: '0 16px', borderRadius: 10, border: 'none', cursor: 'pointer',
                    background: D.errBg, color: D.err, fontFamily: FONT, fontSize: 13, fontWeight: 700,
                  }}
                >
                  Выйти из аккаунта
                </button>
              )}
            </div>
          </div>
        )}

        {adjusting && kpi?.[adjusting] && (
          <AdjustModal
            metric={adjusting} k={adjusting === 'office' ? officeRows(kpi.office) : kpi[adjusting]} emp={empId} month={month}
            onClose={() => setAdjusting(null)} onChanged={reloadMonth}
          />
        )}
      </div>
    </div>
  )
}

// Окно коррекции рисует строки по клиентам, а у прихода в офис клиентов нет.
function officeRows(k) {
  const days = [...k.days].reverse()
  return { ...k, byClient: [{
    id: null, name: 'Рабочие дни', hit: k.hit, total: k.total,
    missed: days.filter(d => d.state === 'late' || d.state === 'absent'),
    excused: days.filter(d => d.state === 'excused').map(d => ({ day: d.day, id: d.excuse.id, reason: d.excuse.reason })),
  }] }
}

/* ─────────────────────────────── Стили ─────────────────────────────── */

const sectionStyle = { background: '#101010', border: `1px solid ${D.b5}`, borderRadius: 18 }
const tileStyle = { borderRadius: 16, background: '#101010', border: `1px solid ${D.b5}`, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }
const titleStyle = { fontFamily: FONT, fontSize: 18, fontWeight: 700, color: D.t1 }
const linkStyle = { marginLeft: 'auto', border: 'none', background: 'none', color: D.lime, fontFamily: FONT, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', padding: 0 }

/* ─────────────────────────────── Части ─────────────────────────────── */

function Card({ children }) {
  return <div style={{ ...sectionStyle, padding: '18px 20px' }}>{children}</div>
}

function ReleaseTile({ plan, isCurrentMonth }) {
  if (!plan) return <div style={tileStyle}><span style={LABEL}>Выпуск за месяц</span><span style={{ fontFamily: FONT, fontSize: 13, color: D.quiet }}>постов за человеком нет</span></div>
  if (plan.plan === null) {
    return (
      <div style={{ ...tileStyle, gap: 10 }}>
        <span style={LABEL}>Выпуск за месяц</span>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ fontFamily: FONT, fontSize: 34, fontWeight: 700, lineHeight: 1, color: D.t1, ...NUM }}>{plan.pct}%</span>
          <span style={{ fontFamily: FONT, fontSize: 14, color: D.quiet }}>плана</span>
        </div>
        <div style={{ height: 8, borderRadius: 999, background: D.b6 }}>
          <div style={{ width: `${Math.min(100, plan.pct)}%`, height: '100%', borderRadius: 999, background: D.lime }} />
        </div>
      </div>
    )
  }
  const behind = plan.done - plan.expected
  const w = plan.plan ? Math.min(100, (plan.done / plan.plan) * 100) : 0
  const mark = plan.plan ? Math.min(100, (plan.expected / plan.plan) * 100) : 0
  return (
    <div style={{ ...tileStyle, gap: 10 }}>
      <span style={LABEL}>Выпуск за месяц</span>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ fontFamily: FONT, fontSize: 34, fontWeight: 700, lineHeight: 1, color: D.t1, ...NUM }}>{plan.done}</span>
        <span style={{ fontFamily: FONT, fontSize: 14, color: D.quiet, ...NUM }}>из {plan.plan}</span>
        {isCurrentMonth && (
          <span style={{ marginLeft: 'auto', fontFamily: FONT, fontSize: 12.5, fontWeight: 700, color: behind < 0 ? '#ff9f43' : D.ok, ...NUM }}>
            {behind < 0 ? `−${-behind} от графика` : behind > 0 ? `+${behind} к графику` : 'по графику'}
          </span>
        )}
      </div>
      <div style={{ position: 'relative', height: 8, borderRadius: 999, background: D.b6 }}>
        <div style={{ width: `${w}%`, height: '100%', borderRadius: 999, background: D.lime }} />
        {isCurrentMonth && <div title={`по графику к сегодня ${plan.expected}`} style={{ position: 'absolute', left: `${mark}%`, top: -4, bottom: -4, width: 2, background: D.t1 }} />}
      </div>
    </div>
  )
}

function KpiTile({ label, k, sub }) {
  return (
    <div style={tileStyle}>
      <span style={LABEL}>{label}</span>
      <span style={{ fontFamily: FONT, fontSize: 34, fontWeight: 700, lineHeight: 1, color: k ? GRADE_COLOR[grade(k.pct)] : D.off, ...NUM }}>
        {!k || k.pct === null || k.pct === undefined ? '—' : `${k.pct}%`}
      </span>
      <span style={{ fontFamily: FONT, fontSize: 12, color: D.quiet, ...ellipsis }}>{k?.override ? 'итог выставлен владельцем' : sub}</span>
    </div>
  )
}

// Полоса KPI: ≥90 зелёная, ≥60 жёлтая, ниже красная (как в макете).
function Bar({ k, mark = null }) {
  if (!k) return <span style={{ fontFamily: FONT, fontSize: 12.5, color: D.off }}>—</span>
  const p = k.pct
  const color = p === null || p === undefined ? D.mut : p >= 90 ? D.ok : p >= 60 ? '#ffd84a' : D.err
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      <div style={{ position: 'relative', flex: 1, height: 6, borderRadius: 999, background: D.b6 }}>
        <div style={{ width: `${Math.min(p || 0, 100)}%`, height: '100%', borderRadius: 999, background: color }} />
        {mark !== null && <div style={{ position: 'absolute', left: `${Math.min(mark, 100)}%`, top: -4, bottom: -4, width: 2, background: D.quiet2 }} />}
      </div>
      <span style={{ width: 44, textAlign: 'right', fontFamily: FONT, fontSize: 13, fontWeight: 700, color, ...NUM }}>
        {p === null || p === undefined ? '·' : `${p}%`}
      </span>
    </div>
  )
}

function TeamRow({ e, office, onOpen }) {
  const [h, setH] = useState(false)
  const rc = ROLE_COLOR[e.role] || D.t3
  const plan = e.kpi.plan
  return (
    <div
      onClick={onOpen}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        display: 'grid', gridTemplateColumns: teamCols(office), gap: 18, alignItems: 'center', padding: '0 20px', height: 62,
        borderBottom: `1px solid ${D.b2}`, background: h ? '#141414' : 'transparent', cursor: 'pointer', transition: 'background 150ms ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
        {e.avatar_url ? (
          <img src={e.avatar_url} alt="" style={{ width: 34, height: 34, borderRadius: 10, objectFit: 'cover', flex: 'none' }} />
        ) : (
          <div style={{ width: 34, height: 34, borderRadius: 10, background: D.active, flex: 'none', display: 'grid', placeItems: 'center', fontFamily: FONT, fontSize: 12, fontWeight: 700, color: rc }}>
            {initials(e.name)}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25, minWidth: 0 }}>
          <span style={{ fontFamily: FONT, fontSize: 14, fontWeight: 700, color: D.t1, ...ellipsis }}>{e.name}</span>
          <span style={{ fontFamily: FONT, fontSize: 11.5, color: rc }}>{e.role === 'smm' ? 'SMM' : 'оператор'}</span>
        </div>
      </div>
      <span style={{ fontFamily: FONT, fontSize: 15, fontWeight: 700, color: D.t1, ...NUM }}>{e.clients}</span>
      <Bar k={e.kpi.stories} />
      <Bar k={plan} mark={plan && plan.plan ? (plan.expected / plan.plan) * 100 : null} />
      <Bar k={e.kpi.onTime} />
      {office && <Bar k={e.kpi.office} />}
      <span style={{
        justifySelf: 'start', fontFamily: FONT, fontSize: 12.5, fontWeight: 700, padding: '3px 9px', borderRadius: 6,
        background: e.needShoot ? D.errBg : 'transparent', color: e.needShoot ? D.err : D.off, ...NUM,
      }}>
        {e.needShoot || '—'}
      </span>
    </div>
  )
}

function shootNote(g) {
  if (!g) return ''
  if (g.next) return `съёмка ${dm(g.next)}`
  if (g.gap === null) return 'съёмок не было'
  if (g.gap === 0) return 'снимали сегодня'
  return `съёмка ${g.gap} дн. назад`
}

function ClientItem({ c, g, duty, onOpen }) {
  const [h, setH] = useState(false)
  const st = planStateRow(c)
  const p = st.plan ? Math.min(100, Math.round((st.planDone / st.plan) * 100)) : 0
  const debt = st.debt > st.debtDone ? st.debt - st.debtDone : 0
  const dot = debt || g?.needs ? D.err : p < 40 ? '#ff9f43' : D.ok
  return (
    <div
      onClick={onOpen}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        display: 'grid', gridTemplateColumns: '10px minmax(0,1fr) 96px', gap: 12, alignItems: 'center',
        padding: '11px 6px', margin: '0 -6px', borderRadius: 8, borderTop: `1px solid ${D.b4}`,
        background: h ? '#141414' : 'transparent', cursor: 'pointer',
      }}
    >
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <span style={{ fontFamily: FONT, fontSize: 13.5, fontWeight: 700, color: D.t1, ...ellipsis }}>{c.name}</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>
          <span style={{ fontFamily: FONT, fontSize: 11.5, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: D.active, color: D.t4, flex: 'none' }}>
            {packageLabel(c.package)}
          </span>
          {duty && <span style={{ fontFamily: FONT, fontSize: 9.5, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: '#1d1624', color: D.smm, flex: 'none' }}>{duty}</span>}
          <span style={{ fontFamily: FONT, fontSize: 11, color: g?.needs ? D.err : D.quiet, ...ellipsis }}>{shootNote(g)}</span>
          {debt > 0 && (
            <span style={{ fontFamily: FONT, fontSize: 9.5, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: '#2a1512', color: D.err, flex: 'none' }}>
              Долг {debt}
            </span>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-end' }}>
        <span style={{ fontFamily: FONT, fontSize: 13, fontWeight: 700, color: D.t1, ...NUM }}>{st.planDone}/{st.plan}</span>
        <div style={{ width: '100%', height: 4, borderRadius: 999, background: D.b6 }}>
          <div style={{ width: `${p}%`, height: '100%', borderRadius: 999, background: D.lime }} />
        </div>
      </div>
    </div>
  )
}

// «Нужна съёмка» с кнопкой «Назначить»: дата (по умолчанию завтра), время и
// оператор — и съёмка встаёт в расписание со статусом «План».
function NeedShoot({ alarm, operators, today, onCreated }) {
  const [open, setOpen] = useState(null)
  const [form, setForm] = useState({ date: '', time: '', operator: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [done, setDone] = useState({})   // client_id → дата назначенной съёмки

  function start(id) {
    setOpen(id); setErr(null)
    setForm({ date: addDaysIso(today, 1), time: '', operator: '' })
  }

  async function create(client) {
    if (!form.date) return
    setBusy(true); setErr(null)
    const { error } = await createShoot({
      client_id: client.id, shoot_date: form.date, time_start: form.time || null,
      operator_id: form.operator || null, status: 'planned',
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setDone(d => ({ ...d, [client.id]: form.date }))
    setOpen(null)
    onCreated()
  }

  const rows = alarm.length ? alarm : []
  const doneOnly = Object.keys(done).filter(id => !alarm.some(g => g.client.id === id))

  return (
    <section style={{ borderRadius: 18, background: 'linear-gradient(180deg, #1d0f0c, #120c0b)', border: '1px solid #3a1a14', padding: '18px 18px 8px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span style={{ fontFamily: FONT, fontSize: 18, fontWeight: 700, color: RED }}>Нужна съёмка</span>
        <span style={{ fontFamily: FONT, fontSize: 18, fontWeight: 700, color: RED, ...NUM }}>{alarm.length}</span>
      </div>
      <span style={{ fontFamily: FONT, fontSize: 12, color: '#a8766c' }}>Не снимали больше {SHOOT_GAP_DAYS} дней, новая не назначена</span>
      <div style={{ marginTop: 10 }}>
        {rows.length === 0 && doneOnly.length === 0 && (
          <div style={{ fontFamily: FONT, fontSize: 12.5, color: '#a8766c', padding: '10px 0 12px', borderTop: '1px solid #2a1612' }}>Всех клиентов снимают вовремя.</div>
        )}
        {rows.map(g => (
          <div key={g.client.id} style={{ padding: '11px 0', borderTop: '1px solid #2a1612' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 10, alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.3, minWidth: 0 }}>
                <span style={{ fontFamily: FONT, fontSize: 14, fontWeight: 700, color: D.t1, ...ellipsis }}>{g.client.name}</span>
                <span style={{ fontFamily: FONT, fontSize: 11.5, color: '#a8766c' }}>
                  {g.last ? `последняя ${dm(g.last)} · ` : ''}
                  <b style={{ color: RED }}>{g.gap === null ? `${SHOOT_LOOKBACK_DAYS}+ дн.` : `${g.gap} дн.`}</b>
                </span>
              </div>
              {open !== g.client.id && (
                <button
                  onClick={() => start(g.client.id)}
                  style={{ height: 32, padding: '0 12px', borderRadius: 9, border: 'none', background: '#ff5b4a', color: '#0b0b0b', fontFamily: FONT, fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}
                >
                  Назначить
                </button>
              )}
            </div>
            {open === g.client.id && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 86px', gap: 8 }}>
                  <input type="date" min={today} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} style={{ ...redField, colorScheme: 'dark' }} />
                  <input type="time" value={form.time} onChange={e => setForm({ ...form, time: e.target.value })} style={{ ...redField, colorScheme: 'dark' }} />
                </div>
                <select value={form.operator} onChange={e => setForm({ ...form, operator: e.target.value })} style={{ ...redField, color: form.operator ? D.t2 : '#a8766c' }}>
                  <option value="">Оператор — потом</option>
                  {operators.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                {err && <span style={{ fontFamily: FONT, fontSize: 12, color: D.err }}>{err}</span>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => create(g.client)} disabled={busy || !form.date}
                    style={{ flex: 1, height: 34, borderRadius: 9, border: 'none', background: '#ff5b4a', color: '#0b0b0b', fontFamily: FONT, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', opacity: busy ? 0.6 : 1 }}
                  >
                    {busy ? 'Ставим…' : 'Поставить в расписание'}
                  </button>
                  <button onClick={() => setOpen(null)} style={{ height: 34, padding: '0 12px', borderRadius: 9, border: 'none', background: '#2a1612', color: '#e8b0a6', fontFamily: FONT, fontSize: 12.5, cursor: 'pointer' }}>
                    Отмена
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {doneOnly.map(id => (
          <div key={id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '11px 0', borderTop: '1px solid #2a1612', fontFamily: FONT }}>
            <span style={{ fontSize: 13, color: D.mut2 }}>Съёмка назначена</span>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: D.ok }}>✓ {DOW[parseYmd(done[id]).getDay()]} {dm(done[id])}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

const redField = {
  height: 34, borderRadius: 9, border: '1px solid #3a1a14', outline: 'none', padding: '0 10px', minWidth: 0,
  background: '#160c0a', color: D.t2, fontFamily: FONT, fontSize: 13,
}

// Push в этом браузере. Настройки «о чём присылать» общие для всех устройств
// человека, включение — у каждого браузера своё.
function PushPanel() {
  const p = usePush()
  const [done, setDone] = useState(null)

  const note = p.support === 'unsupported'
    ? 'Этот браузер не умеет push-уведомления.'
    : p.permission === 'denied'
      ? 'Уведомления запрещены для сайта. Разрешите их в настройках браузера (значок замка у адреса) и обновите страницу.'
      : 'Приходят только вам: о ваших съёмках и клиентах, которых пора снимать. На телефоне включаются отдельно, в профиле приложения.'

  const row = { display: 'flex', alignItems: 'center', gap: 11, padding: '10px 0', borderTop: `1px solid ${D.b4}`, fontFamily: FONT }

  return (
    <section style={{ ...sectionStyle, padding: '18px 18px 10px' }}>
      <span style={titleStyle}>Уведомления</span>
      <div style={{ fontFamily: FONT, fontSize: 12, color: D.mut2, margin: '4px 0 10px', lineHeight: 1.5 }}>{note}</div>
      <div style={row}>
        <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: D.t2 }}>В этом браузере</span>
        <span style={{ fontSize: 12, color: D.mut2 }}>{p.loading ? 'проверяем…' : p.on ? 'включены' : 'выключены'}</span>
        {p.support === 'ok' && p.permission !== 'denied' && !p.loading && (
          <Toggle on={p.on} onChange={async v => { setDone(null); await (v ? p.enable() : p.disable()) }} />
        )}
      </div>
      {p.on && PUSH_PREFS.map(pref => (
        <div key={pref.key} style={row}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: D.t2 }}>{pref.label}</span>
            <span style={{ display: 'block', fontSize: 11.5, color: D.mut2, marginTop: 2 }}>{pref.hint}</span>
          </span>
          <Toggle on={p.prefs[pref.key]} onChange={v => p.setPref(pref.key, v)} />
        </div>
      ))}
      {p.on && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0 6px', fontFamily: FONT }}>
          <button
            disabled={p.busy}
            onClick={async () => { setDone(null); if (await p.test()) setDone('Отправили — уведомление появится через пару секунд.') }}
            style={{ height: 30, padding: '0 14px', borderRadius: 8, border: 'none', background: D.ctrl2, color: D.t2, fontFamily: FONT, fontSize: 12.5, fontWeight: 700, opacity: p.busy ? 0.6 : 1, cursor: 'pointer' }}
          >
            Проверить
          </button>
          {done && <span style={{ fontSize: 12, color: D.lime }}>{done}</span>}
        </div>
      )}
      {p.error && <div style={{ paddingTop: 10, fontFamily: FONT, fontSize: 12, color: D.err, lineHeight: 1.5 }}>{p.error}</div>}
    </section>
  )
}

function NavButton({ dir, onClick, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={dir < 0 ? 'Предыдущий месяц' : 'Следующий месяц'}
      style={{
        width: 30, height: 30, borderRadius: 8, border: 'none', background: D.ctrl2, color: D.t4,
        display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.35 : 1, cursor: disabled ? 'default' : 'pointer',
      }}
    >
      <span style={{ display: 'inline-flex', transform: `rotate(${dir < 0 ? 90 : -90}deg)` }}><Icon name="chevron" size={13} /></span>
    </button>
  )
}

function KpiCard({ title, value, sub, rows, override, auto, onAdjust }) {
  const color = GRADE_COLOR[grade(value)]
  return (
    <div style={{ ...sectionStyle, borderRadius: 16, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={LABEL}>{title}</div>
          <div style={{ fontFamily: FONT, fontSize: 12, color: D.mut2, marginTop: 6, lineHeight: 1.45 }}>{sub}</div>
          {override && (
            <div style={{ fontFamily: FONT, fontSize: 11.5, color: D.warn, marginTop: 6, lineHeight: 1.45 }}>
              Итог выставлен владельцем (по данным {auto ?? '—'}%): {override.reason}
            </div>
          )}
          {onAdjust && (
            <button onClick={onAdjust} style={{
              marginTop: 8, height: 28, padding: '0 10px', borderRadius: 8, border: 'none', cursor: 'pointer',
              background: D.active, color: D.t3, fontFamily: FONT, fontSize: 12,
            }}>
              Коррекция
            </button>
          )}
        </div>
        <div style={{ fontFamily: FONT, fontWeight: 700, fontSize: 34, lineHeight: 1, color, ...NUM }}>
          {value === null ? '—' : `${value}%`}
        </div>
      </div>
      {rows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: `1px solid ${D.b4}` }}>
          {rows.map(r => (
            <div key={r.id} style={{ fontFamily: FONT }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: 3, background: r.color || D.off, flex: 'none' }} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: D.t3, ...ellipsis }}>{r.name}</span>
                <span style={{ fontSize: 12, fontWeight: 700, color: GRADE_COLOR[grade(r.p)], ...NUM }}>{r.value}</span>
              </div>
              {r.note && <div style={{ fontSize: 11, color: D.quiet, marginTop: 2, paddingLeft: 16 }}>{r.note}</div>}
              {r.excused?.map(t => (
                <div key={t} style={{ fontSize: 11, color: D.okSoft, marginTop: 2, paddingLeft: 16 }}>✓ зачтено {t}</div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
