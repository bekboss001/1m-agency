// Экспорт расписания съёмок на компьютере: день, неделя или месяц.
// Текстом (скопировать или отправить в Telegram, как на телефоне) и файлом
// CSV для Excel. Отменённые съёмки в расписание не входят.

import { useState, useEffect } from 'react'
import { parseYmd } from '../lib/tz'
import { D, ARCHIVO, GROTESK, SHOOT_STATUS } from './tokens'
import { Icon, LimeButton } from './ui'
import { fetchShoots } from './data'
import TgSend from './TgSend'

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const DOW_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота']

const SCOPES = [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц']]

const ymdOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hm = t => (t ? String(t).slice(0, 5) : '')

// Границы периода: неделя с понедельника, месяц — тот, что открыт на экране.
function range(scope, selected, year, month) {
  if (scope === 'day') return [selected, selected]
  if (scope === 'week') {
    const d = parseYmd(selected)
    const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
    return [ymdOf(mon), ymdOf(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6))]
  }
  return [ymdOf(new Date(year, month, 1)), ymdOf(new Date(year, month + 1, 0))]
}

function title(scope, from, to, year, month) {
  const a = parseYmd(from)
  const b = parseYmd(to)
  if (scope === 'day') return `${a.getDate()} ${MONTHS_GEN[a.getMonth()]}, ${DOW_FULL[a.getDay()].toLowerCase()}`
  if (scope === 'week') {
    return a.getMonth() === b.getMonth()
      ? `${a.getDate()}–${b.getDate()} ${MONTHS_GEN[b.getMonth()]}`
      : `${a.getDate()} ${MONTHS_GEN[a.getMonth()]} – ${b.getDate()} ${MONTHS_GEN[b.getMonth()]}`
  }
  return `${MONTHS[month]} ${year}`
}

const timeOf = s => (s.time_start ? `${hm(s.time_start)}${s.time_end ? '–' + hm(s.time_end) : ''}` : '—')

function scheduleText(list, head, name) {
  if (!list.length) return `Съёмки · ${head}\n\nСъёмок нет`
  const days = []
  for (const s of list) {
    const last = days[days.length - 1]
    if (last && last.date === s.shoot_date) last.items.push(s)
    else days.push({ date: s.shoot_date, items: [s] })
  }
  const blocks = days.map(({ date, items }) => {
    const d = parseYmd(date)
    const body = items.map(s => [
      `${timeOf(s)} ${s.client?.name || 'Без клиента'}`,
      `Снимает: ${name(s.operator_id) || 'не назначен'}`,
      s.smm_id ? `SMM: ${name(s.smm_id)}` : null,
      s.location ? `Локация: ${s.location}` : null,
    ].filter(Boolean).join('\n')).join('\n\n')
    return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]} · ${DOW_FULL[d.getDay()]}\n\n${body}`
  })
  return `Съёмки · ${head}\n\n${blocks.join('\n\n———\n\n')}`
}

// CSV через точку с запятой: так его открывает Excel с русскими настройками.
function csvOf(list, name) {
  const cell = v => {
    const s = String(v ?? '')
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const rows = [['Дата', 'День', 'Начало', 'Конец', 'Клиент', 'Статус', 'Снимает', 'SMM', 'Локация']]
  for (const s of list) {
    const d = parseYmd(s.shoot_date)
    rows.push([
      `${s.shoot_date.slice(8, 10)}.${s.shoot_date.slice(5, 7)}.${s.shoot_date.slice(0, 4)}`,
      DOW_FULL[d.getDay()], hm(s.time_start), hm(s.time_end), s.client?.name || '',
      (SHOOT_STATUS[s.status] || SHOOT_STATUS.planned).label, name(s.operator_id), name(s.smm_id), s.location || '',
    ])
  }
  return '﻿' + rows.map(r => r.map(cell).join(';')).join('\r\n')
}

export default function ShootsExport({ selected, year, month, employees, onClose }) {
  const [scope, setScope] = useState('week')
  const [list, setList] = useState(null)
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)

  const [from, to] = range(scope, selected, year, month)
  const head = title(scope, from, to, year, month)
  const name = id => employees.find(e => e.id === id)?.name || ''

  useEffect(() => {
    let live = true
    setList(null); setError(null)
    fetchShoots(from, to).then(({ data, error: e }) => {
      if (!live) return
      if (e) { setError(e.message); return }
      setList(data
        .filter(s => s.status !== 'cancelled')
        .sort((a, b) => a.shoot_date.localeCompare(b.shoot_date) || (a.time_start || '99').localeCompare(b.time_start || '99')))
    })
    return () => { live = false }
  }, [from, to])

  const text = list ? scheduleText(list, head, name) : ''

  function download() {
    const blob = new Blob([csvOf(list, name)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `shoots_${from === to ? from : from + '_' + to}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: 640, maxWidth: 'calc(100vw - 48px)', maxHeight: '82vh', display: 'flex', flexDirection: 'column',
          borderRadius: 18, background: '#101010', border: `1px solid ${D.b5}`, boxShadow: '0 24px 60px rgba(0,0,0,.6)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 20px', borderBottom: `1px solid ${D.b4}`, flex: 'none' }}>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontFamily: ARCHIVO, fontWeight: 900, fontSize: 17, color: D.t1 }}>Экспорт съёмок</span>
            <span style={{ fontFamily: GROTESK, fontSize: 12, color: D.quiet }}>
              {head}{list ? ` · ${list.length} шт.` : ''} · без отменённых
            </span>
          </div>
          <div style={{ display: 'flex', padding: 3, borderRadius: 10, background: '#151515', gap: 2 }}>
            {SCOPES.map(([k, l]) => (
              <button
                key={k}
                onClick={() => setScope(k)}
                style={{
                  height: 30, padding: '0 12px', borderRadius: 8, border: 'none', cursor: 'pointer',
                  background: scope === k ? D.t1 : 'transparent', color: scope === k ? D.onLime : D.t4,
                  fontFamily: GROTESK, fontSize: 12.5, fontWeight: 700,
                }}
              >
                {l}
              </button>
            ))}
          </div>
          <button onClick={onClose} aria-label="Закрыть" style={{ background: 'none', border: 'none', color: D.mut, padding: 4, cursor: 'pointer' }}>
            <Icon name="close" size={15} />
          </button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 20 }}>
          {error ? (
            <span style={{ fontFamily: GROTESK, fontSize: 13, color: D.err }}>{error}</span>
          ) : !list ? (
            <span style={{ fontFamily: GROTESK, fontSize: 13, color: D.quiet }}>Загружаем…</span>
          ) : (
            <pre style={{ margin: 0, fontFamily: GROTESK, fontSize: 12.5, lineHeight: 1.6, color: D.t3, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {text}
            </pre>
          )}
        </div>

        <div style={{ padding: '14px 20px', borderTop: `1px solid ${D.b4}`, flex: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {list && list.length > 0 && <TgSend body={text} topic="shoots" quietError />}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button
              onClick={download}
              disabled={!list || !list.length}
              style={{
                height: 40, padding: '0 16px', borderRadius: 12, border: 'none', background: D.active, color: D.t1, cursor: 'pointer',
                fontFamily: GROTESK, fontSize: 13, fontWeight: 600, opacity: list && list.length ? 1 : 0.5,
              }}
            >
              Скачать для Excel
            </button>
            <LimeButton
              onClick={() => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}
              disabled={!list}
            >
              {copied ? 'Скопировано' : 'Скопировать текст'}
            </LimeButton>
          </div>
        </div>
      </div>
    </div>
  )
}
