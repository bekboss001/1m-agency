// Страница приглашения в кабинет клиента: /invite/:token.
//
// Открывается и без входа. Клиент создаёт аккаунт или входит в существующий,
// после чего приглашение принимается само: аккаунт привязан к карточке
// клиента и одобрен (db/client_portal.sql).
//
// Если почту нужно подтвердить, письмо ведёт обратно сюда же, а ссылка ещё и
// запомнена в браузере: если письмо откроют, когда эта страница закрыта,
// приглашение примет первый вход (AccessGate).

import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { leaveDoor } from '../lib/splash'
import { Loading } from '../components/Logo'
import Welcome, { Field, authError } from '../components/Welcome'
import { inviteInfo, acceptInvite, rememberInvite, pendingInvite } from '../lib/clientPortal'

const BAD = {
  unknown: 'Ссылка не найдена. Проверьте, что скопировали её целиком, или попросите у агентства новую.',
  used: 'По этой ссылке уже вошли. Если это были не вы — попросите у агентства новую ссылку.',
  expired: 'Срок ссылки истёк. Попросите у агентства новую.',
  revoked: 'Ссылку отозвали. Попросите у агентства новую.',
}

export default function InvitePage({ session }) {
  const { token } = useParams()
  const navigate = useNavigate()
  const [info, setInfo] = useState(null)
  const [mode, setMode] = useState('register')
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(null)
  const autoTried = useRef(false)

  useEffect(() => { inviteInfo(token).then(setInfo) }, [token])

  async function accept() {
    setBusy(true)
    setError('')
    const r = await acceptInvite(token)
    if (r.error) { setBusy(false); setError(r.error); return }
    // Полная перезагрузка: профиль читается при входе в приложение, и
    // новая роль должна подхватиться сразу.
    const ms = leaveDoor(document.querySelector('#root .nh-welcome')?.parentElement, { stay: true })
    setTimeout(() => window.location.assign('/'), ms)
  }

  // Вернулись из письма подтверждения уже вошедшими — принимаем сами.
  useEffect(() => {
    if (session && info?.status === 'ok' && pendingInvite() === token && !autoTried.current) {
      autoTried.current = true
      accept()
    }
  }, [session, info]) // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    rememberInvite(token)

    if (mode === 'login') {
      const { error: err } = await supabase.auth.signInWithPassword({ email: form.email.trim(), password: form.password })
      if (err) { setBusy(false); setError(authError(err)); return }
      return accept()
    }

    const { data, error: err } = await supabase.auth.signUp({
      email: form.email.trim(),
      password: form.password,
      options: {
        data: { full_name: form.name.trim() },
        emailRedirectTo: `${window.location.origin}/invite/${token}`,
      },
    })
    if (err) { setBusy(false); setError(authError(err)); return }
    // Подтверждение почты выключено — сессия уже есть, принимаем сразу.
    if (data.session) return accept()
    setBusy(false)
    setSent(form.email.trim())
  }

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))

  let body = null
  let lead = null
  if (info && info.status !== 'ok') {
    lead = BAD[info.status] || info.error || BAD.unknown
  } else if (info && sent) {
    lead = <>Мы отправили письмо на <b>{sent}</b>. Откройте его и подтвердите почту, кабинет откроется сам.</>
  } else if (info && session) {
    lead = <>Вы вошли как <b>{session.user.email}</b>. Подключить этот аккаунт к кабинету?</>
    body = (
      <>
        <button className="nh-cta" disabled={busy} onClick={accept}>{busy ? 'Подключаем…' : 'Подключить'}</button>
        <button className="turn" onClick={async () => { await supabase.auth.signOut(); navigate(`/invite/${token}`, { replace: true }) }}>
          Это не мой аккаунт, <b>выйти</b>
        </button>
      </>
    )
  } else if (info) {
    lead = 'Контент-план, съёмки и отчёты агентства 1M в одном месте.'
    body = (
      <form onSubmit={submit}>
        <div className="nh-seg">
          {[['register', 'Новый аккаунт'], ['login', 'Аккаунт уже есть']].map(([k, label]) => (
            <button key={k} type="button" aria-pressed={mode === k} onClick={() => { setMode(k); setError('') }}>{label}</button>
          ))}
        </div>
        {mode === 'register' && <Field label="Имя" type="text" autoComplete="name" value={form.name} onChange={set('name')} required />}
        <Field label="Почта" type="email" autoComplete="email" autoCapitalize="none" value={form.email} onChange={set('email')} required />
        <Field label={mode === 'register' ? 'Пароль, не короче 8 символов' : 'Пароль'} type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          value={form.password} onChange={set('password')} required minLength={mode === 'register' ? 8 : undefined} />
        <button className="nh-cta" type="submit" disabled={busy}>
          {busy ? 'Подождите…' : mode === 'register' ? 'Создать и войти' : 'Войти'}
        </button>
      </form>
    )
  }

  // Пока проверяем ссылку, на экране только логотип.
  if (!info) return <Loading full />
  return (
    <Welcome busy={busy} title={info.status === 'ok' ? `Кабинет «${info.client_name}»` : 'Приглашение'} lead={lead}>
      {error && <p className="say bad" role="alert">{error}</p>}
      {body}
    </Welcome>
  )
}
