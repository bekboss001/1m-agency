// Push на этом устройстве, содержимое шторки «Уведомления» в профиле. Включает
// каждый сам: браузер всё равно спросит разрешение, и спрашивать его без нажатия
// человека нельзя.

import { PUSH_PREFS } from '../lib/usePush'

/** Почему включить нельзя, или null, если можно. */
export function pushNote(p) {
  if (p.support === 'ios-install') return 'На iPhone уведомления приходят только в приложении с экрана «Домой». Откройте сайт в Safari, нажмите «Поделиться», затем «На экран „Домой“». Запустите приложение оттуда и включите уведомления здесь.'
  if (p.support === 'unsupported') return 'Этот браузер не умеет присылать уведомления. Откройте приложение в Chrome или Safari.'
  if (p.permission === 'denied') return 'Уведомления запрещены для приложения. Разрешите их в настройках телефона и вернитесь сюда.'
  return null
}

const Switch = ({ on, label, disabled, onChange }) => (
  <button role="switch" className="nh-switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}><i /></button>
)

/** push — результат usePush, общий с экраном: там видно, включены ли уведомления. */
export default function Notifications({ push: p, flash }) {
  const note = pushNote(p)
  return (
    <>
      {note ? <p className="nh-lead" style={{ marginTop: 14 }}>{note}</p> : (
        <div className="nh-lines">
          <div>
            <span className="txt"><strong>На этом устройстве</strong><span>{p.loading ? 'Проверяем' : p.on ? 'Включены' : 'Выключены'}</span></span>
            {!p.loading && (
              <Switch on={p.on} label="Уведомления на этом устройстве" disabled={p.busy} onChange={async v => {
                if (await (v ? p.enable() : p.disable())) flash(v ? 'Уведомления включены' : 'Уведомления выключены')
              }} />
            )}
          </div>
          {p.on && PUSH_PREFS.map(x => (
            <div key={x.key}>
              <span className="txt"><strong>{x.label}</strong><span>{x.hint}</span></span>
              <Switch on={p.prefs[x.key]} label={x.label} disabled={p.busy} onChange={v => p.setPref(x.key, v)} />
            </div>
          ))}
        </div>
      )}
      {p.error && <p className="nh-busy" role="alert">{p.error}</p>}
      {p.on && <button className="nh-cta" disabled={p.busy} onClick={async () => { if (await p.test()) flash('Отправили пробное уведомление') }}>Прислать пробное</button>}
    </>
  )
}
