// Отметка в офисе: карточка на главной, сканер кода и дни месяца.
//
// Карточка видна сотруднику в рабочий день, пока он не отметился. Утром съёмка до
// 11:00 — карточки нет: день в счёт не идёт. Владелец на том же месте видит, кто
// пришёл. Счёт в lib/staffKpi.js, время ставит база (db/office.sql).

import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, ChevronDown, QrCode, DoorOpen, Check, Camera } from 'lucide-react'
import { loadOffice, checkIn, codeOf, locate, readCode, readPhoto, far } from '../lib/office'
import { officeDay, officeState, markTime } from '../lib/staffKpi'
import { today as todayIso } from '../lib/tz'
import HomeSheet from './HomeSheet'
import { dowMonth, hm, span } from './words'
import './home.css'

// После этого часа отмечать приход уже незачем.
const DAY_END = 19 * 60
const isStaff = e => e.role === 'smm' || e.role === 'operator'

/* ─────────────────────────── Карточка на главной ─────────────────────── */

export function OfficeCard({ profile, minutes }) {
  const navigate = useNavigate()
  const [office, setOffice] = useState(null)
  const [scan, setScan] = useState(false)
  const today = todayIso()
  const isAdmin = profile?.role === 'admin'
  const emp = profile?.employee_id

  const load = useCallback(() => { loadOffice(today, today).then(setOffice) }, [today])
  useEffect(() => {
    if (!profile) return
    load()
    const onShow = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [profile, load])
  const close = useCallback(() => { setScan(false); load() }, [load])

  if (!office || (!scan && !officeDay(office.rules, today))) return null
  const { rules, marks, shoots, team } = office
  const state = id => officeState({ emp: id, day: today, today, rules, mark: marks.find(m => m.employee_id === id), shoots }).state

  if (isAdmin) {
    const all = team.filter(isStaff).map(e => state(e.id)).filter(s => s !== 'shoot')
    const n = s => all.filter(x => x === s).length
    if (!all.length) return null
    const late = n('late')
    const wait = n('wait')
    return (
      <button className="nh-card nh-ai" onClick={() => navigate('/office')}>
        <DoorOpen size={21} strokeWidth={1.6} />
        <span className="txt"><strong>В офисе {all.length - wait} из {all.length}</strong>
          <span>{[late > 0 && `${late} с опозданием`, wait > 0 && `${wait} без отметки`].filter(Boolean).join(', ') || 'Все пришли вовремя'}</span></span>
        <ChevronRight size={18} strokeWidth={1.7} />
      </button>
    )
  }

  if (scan) return <Scanner onClose={close} onCode={(code, spot) => checkIn(code, spot)} done={r => <Done r={r} rules={rules} emp={emp} shoots={shoots} />} />
  if (!emp || minutes >= DAY_END || state(emp) !== 'wait') return null
  const start = hm(rules.start_time)
  const past = minutes - (Number(start.slice(0, 2)) * 60 + Number(start.slice(3)))
  return (
    <button className="nh-card nh-ai nh-door" onClick={() => setScan(true)}>
      <QrCode size={22} strokeWidth={1.6} />
      <span className="txt"><strong>Отметиться в офисе</strong>
        <span>{past < 0 ? `Начало в ${start}, осталось ${span(-past)}` : past <= rules.grace_min ? `Начало в ${start}` : `Начало было в ${start}`}</span></span>
      <span className="pill">Скан</span>
    </button>
  )
}

function Done({ r, rules, emp, shoots }) {
  const day = todayIso()
  const s = officeState({ emp, day, today: day, rules, mark: r, shoots })
  const counted = officeDay(rules, day) && s.state !== 'shoot'
  return (
    <div className="nh-came">
      <i className={s.state === 'late' && counted ? 'late' : ''}><Check size={30} strokeWidth={2.2} /></i>
      <b>{markTime(r.arrived_at)}</b>
      <p>{r.repeat ? 'Отметка за сегодня уже стоит' : 'Отметка поставлена'}{!counted ? ', день в счёт не идёт' : s.state === 'late' ? `, опоздание ${span(s.late)}` : ', вовремя'}</p>
      {r.place === 'unknown' && !r.repeat && <p>Телефон не подтвердил место, поэтому у владельца будет пометка. Проверьте, что приложению разрешена геопозиция.</p>}
    </div>
  )
}

/* ──────────────────────────────── Сканер ──────────────────────────────── */

const SETTINGS = 'в настройках телефона: приложение или браузер, затем «Камера»'
const FAIL = {
  code: () => 'Код устарел или это другой код. Попросите владельца проверить лист у входа.',
  far: r => `Телефон показывает, что до офиса ${far(r.distance)}. Подойдите ко входу. Если вы уже в офисе, включите «Точную геопозицию» и повторите.`,
  no_employee: () => 'Ваш аккаунт не привязан к карточке сотрудника. Это делает владелец в настройках.',
  net: () => 'Нет связи, отметка не поставлена. Повторите.',
}

/**
 * onCode(code, spot) — что сделать с кодом, ответ { error } или данные для done.
 * needSpot — без места продолжать нельзя (проверка владельца).
 */
export function Scanner({ title = 'Код у входа', onCode, done, onClose, fail = FAIL }) {
  const video = useRef(null)
  const spot = useRef(null) // обещание: место ищем, пока человек наводит камеру
  const act = useRef(onCode)
  act.current = onCode
  // { step: 'look' | 'send' | 'done' | 'fail' | 'nocam', result, hint }
  const [st, setSt] = useState({ step: 'look' })
  const [turn, setTurn] = useState(0)

  const send = useCallback(async text => {
    const code = codeOf(text)
    if (!code) { setSt(s => ({ ...s, hint: 'Это другой код. Нужен тот, что висит у входа.' })); return false }
    setSt({ step: 'send' })
    const place = await (spot.current ||= locate())
    const result = await act.current(code, place.error ? null : place, place.error)
    setSt({ step: result.error ? 'fail' : 'done', result })
    return true
  }, [])

  useEffect(() => {
    let on = true
    let stream = null
    let timer = null
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
      } catch (e) {
        if (on) setSt({ step: 'nocam', denied: e?.name === 'NotAllowedError' })
        return
      }
      if (!on || !video.current) { stream.getTracks().forEach(t => t.stop()); return }
      video.current.srcObject = stream
      video.current.play().catch(() => {})
      // Второй вопрос о доступе задаём после первого, а не вместе с ним.
      spot.current ||= locate()
      const look = async () => {
        if (!on) return
        const text = video.current?.readyState >= 2 ? await readCode(video.current) : null
        if (!on) return
        if (text && await send(text)) { stream.getTracks().forEach(t => t.stop()); return }
        timer = setTimeout(look, 160)
      }
      look()
    })()
    return () => { on = false; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()) }
  }, [turn, send])

  const again = () => { spot.current = null; setSt({ step: 'look' }); setTurn(n => n + 1) }
  const photo = async file => {
    const text = await readPhoto(file)
    if (!text) { setSt(s => ({ ...s, hint: 'На снимке кода не видно. Снимите его ближе и ровнее.' })); return }
    send(text)
  }
  const look = st.step === 'look' || st.step === 'send'

  return (
    <HomeSheet title={title} onClose={onClose} cross>
      {look && (
        <div className="nh-cam">
          <video ref={video} playsInline muted autoPlay />
          <span aria-hidden="true" />
          {st.step === 'send' && <p role="status">Проверяем место</p>}
        </div>
      )}
      {look && <p className="nh-camtip">{st.hint || 'Наведите камеру на код, он прочитается сам'}</p>}
      {st.step === 'nocam' && (
        <>
          <p className="nh-lead">{st.denied ? `Доступ к камере закрыт. Разрешите его ${SETTINGS}. Или снимите код обычной фотографией.` : 'Камера не открылась. Снимите код обычной фотографией.'}</p>
          {st.hint && <p className="nh-busy" role="alert">{st.hint}</p>}
          <label className="nh-cta nh-shot"><Camera size={19} strokeWidth={1.7} />Снять код
            <input type="file" accept="image/*" capture="environment" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) photo(f) }} />
          </label>
        </>
      )}
      {st.step === 'fail' && (
        <>
          <p className="nh-lead" role="alert">{(fail[st.result.error] || FAIL.net)(st.result)}</p>
          <button className="nh-cta" onClick={again}>Повторить</button>
        </>
      )}
      {st.step === 'done' && (
        <>
          <div role="status">{done(st.result)}</div>
          <button className="nh-cta" onClick={onClose}>Готово</button>
        </>
      )}
    </HomeSheet>
  )
}

/* ─────────────────────────────── Дни месяца ───────────────────────────── */

/** Что сказать про день: одинаково у владельца и у сотрудника. */
export function dayText(d) {
  const place = d.at && d.place === 'unknown' ? ', место не подтверждено' : ''
  return {
    ontime: `Вовремя${place}`, late: `Опоздание ${span(d.late)}${place}`, absent: 'Отметки нет', wait: 'Пока без отметки',
    shoot: `Съёмка в ${d.shoot}, день не считается`, excused: `Не считается: ${d.excuse?.reason}`,
  }[d.state]
}

export function OfficeDays({ days, onPick }) {
  const [all, setAll] = useState(false)
  const list = [...days].reverse()
  const seen = all ? list : list.slice(0, 7)
  return (
    <div className="nh-lines">
      {seen.map(d => {
        const Tag = onPick ? 'button' : 'div'
        return (
          <Tag key={d.day} onClick={onPick ? () => onPick(d) : undefined}>
            <span className="txt"><strong>{dowMonth(d.day)}</strong><span>{dayText(d)}</span></span>
            <b className={d.state === 'late' || d.state === 'absent' ? 'up' : ''}>{d.at || '–'}</b>
          </Tag>
        )
      })}
      {list.length > seen.length && <button className="more" onClick={() => setAll(true)}>Остальные: {list.length - seen.length}<ChevronDown size={16} strokeWidth={1.8} /></button>}
    </div>
  )
}
