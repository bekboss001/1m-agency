// Push на этом устройстве. Включает каждый сам: браузер всё равно спросит
// разрешение, и спрашивать его без нажатия человека нельзя.
//
// Общий для профиля сотрудника и шторки «Уведомления» в профиле владельца.

import { usePush, PUSH_PREFS } from '../lib/usePush'
import { T, SANS, mono, SectionTitle } from './ui'

/** Почему включить нельзя, или null, если можно. */
export function pushNote(p) {
  if (p.support === 'ios-install') return 'На iPhone уведомления приходят только в приложении с экрана «Домой». Откройте сайт в Safari → «Поделиться» → «На экран „Домой“», запустите приложение оттуда и включите здесь.'
  if (p.support === 'unsupported') return 'Этот браузер не умеет push-уведомления. Откройте приложение в Chrome или Safari.'
  if (p.permission === 'denied') return 'Уведомления запрещены для приложения. Разрешите их в настройках телефона и вернитесь сюда.'
  return null
}

export default function Notifications({ flash, push, titled = true }) {
  const own = usePush()
  const p = push || own
  const note = pushNote(p)

  return (
    <div>
      {titled && <SectionTitle>УВЕДОМЛЕНИЯ</SectionTitle>}
      <div style={{ background: T.surface, borderRadius: 16, overflow: 'hidden' }}>
        <div style={{ ...rowStyle(true), gap: 12 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', font: `500 13.5px ${SANS}`, color: T.text }}>На этом устройстве</span>
            <span style={{ display: 'block', marginTop: 3, font: `400 11.5px/1.4 ${SANS}`, color: T.muted }}>
              {p.loading ? 'Проверяем…' : p.on ? 'Включены' : 'Выключены'}
            </span>
          </span>
          {p.support === 'ok' && p.permission !== 'denied' && !p.loading && (
            <PushSwitch
              on={p.on}
              disabled={p.busy}
              onChange={async v => {
                const ok = await (v ? p.enable() : p.disable())
                if (ok) flash(v ? 'Уведомления включены' : 'Уведомления выключены')
              }}
            />
          )}
        </div>

        {p.on && PUSH_PREFS.map(pref => (
          <div key={pref.key} style={{ ...rowStyle(false), gap: 12 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', font: `500 13.5px ${SANS}`, color: T.text }}>{pref.label}</span>
              <span style={{ display: 'block', marginTop: 3, font: `400 11.5px/1.4 ${SANS}`, color: T.muted }}>{pref.hint}</span>
            </span>
            <PushSwitch on={p.prefs[pref.key]} disabled={p.busy} onChange={v => p.setPref(pref.key, v)} />
          </div>
        ))}

        {p.on && (
          <button
            onClick={async () => { if (await p.test()) flash('Отправили пробное уведомление') }}
            style={{ ...rowStyle(false), width: '100%', justifyContent: 'center', background: 'none', color: T.accentText, ...mono(700, 10, '.08em') }}
          >
            ПРОВЕРИТЬ
          </button>
        )}
      </div>
      {(p.error || note) && (
        <div style={{ marginTop: 8, font: `400 11px/1.5 ${SANS}`, color: p.error ? T.hot : T.faint }}>
          {p.error || note}
        </div>
      )}
    </div>
  )
}

export function PushSwitch({ on, onChange, disabled }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={e => { e.stopPropagation(); onChange(!on) }}
      style={{
        width: 46, height: 28, borderRadius: 14, border: 'none', flex: 'none', padding: 3,
        background: on ? T.accent : T.track, opacity: disabled ? 0.6 : 1,
        display: 'flex', justifyContent: on ? 'flex-end' : 'flex-start',
        transition: 'background 140ms ease',
      }}
    >
      <span style={{ width: 22, height: 22, borderRadius: '50%', display: 'block', background: on ? T.onAccent : T.faint }} />
    </button>
  )
}

const rowStyle = first => ({
  display: 'flex', alignItems: 'center', gap: 10,
  minHeight: 44, padding: '14px 15px',
  border: 'none', borderTop: first ? 'none' : '1px solid var(--g-line-2)',
})
