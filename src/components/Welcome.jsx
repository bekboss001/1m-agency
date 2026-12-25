// Экран до входа в приложение: вход, приглашение клиента, заявка на
// рассмотрении. Сверху логотип, снизу панель с формой, под большим пальцем.
// Пока ждём ответа, логотип заполняется, как при загрузке. Когда человек вошёл,
// логотип улетает в середину и становится заставкой (lib/splash.js).

import { useState, useRef, useLayoutEffect } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { useTheme } from '../lib/ThemeContext'
import { leaveDoor } from '../lib/splash'
import HomeBackdrop from '../mobile/HomeBackdrop'
import { SKINS } from '../mobile/HomeThemes'
import Logo from './Logo'

/** entered — «человек вошёл?», спрашиваем в момент закрытия экрана. */
export default function Welcome({ busy, title, lead, entered, children }) {
  const { skin } = useTheme()
  const door = useRef(null)
  const ask = useRef(entered)
  ask.current = entered
  // Снимок формы нужен до того, как React её уберёт: это и есть уборка layout-эффекта.
  useLayoutEffect(() => {
    const el = door.current
    return () => { if (ask.current?.()) leaveDoor(el) }
  }, [])
  return (
    <div ref={door}>
      <HomeBackdrop skin={skin} src={SKINS[skin].bg} />
      <main className="nh nh-welcome">
        <div className="mark"><Logo key={busy ? 'run' : 'still'} busy={busy} /></div>
        <section className="nh-card">
          {title && <h1>{title}</h1>}
          {lead && <p>{lead}</p>}
          {children}
        </section>
      </main>
    </div>
  )
}

export function Field({ label, type, ...props }) {
  const [shown, setShown] = useState(false)
  const secret = type === 'password'
  return (
    <label className="nh-field">
      <span>{label}</span>
      <input className="nh-in" type={secret && shown ? 'text' : type} {...props} />
      {secret && (
        <button type="button" aria-label={shown ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShown(v => !v)}>
          {shown ? <EyeOff size={19} strokeWidth={1.6} /> : <Eye size={19} strokeWidth={1.6} />}
        </button>
      )}
    </label>
  )
}

// Supabase отвечает по-английски. Переводим частое, остальное показываем как есть.
const SAY = [
  [/invalid login credentials/i, 'Неверная почта или пароль'],
  [/email not confirmed/i, 'Почта ещё не подтверждена. Откройте письмо от нас и нажмите на ссылку.'],
  [/already registered/i, 'Аккаунт с этой почтой уже есть. Войдите в него.'],
  [/password should be/i, 'Пароль слишком простой или короткий.'],
  [/rate limit|too many|security purposes/i, 'Слишком много попыток. Подождите минуту и повторите.'],
  [/failed to fetch|network|load failed/i, 'Нет связи. Проверьте интернет и повторите.'],
]
export const authError = err => SAY.find(([re]) => re.test(err?.message || ''))?.[1] || err?.message || 'Не получилось, попробуйте ещё раз'
