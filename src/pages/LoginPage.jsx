import { useState, useRef } from 'react'
import { supabase } from '../lib/supabase'
import Welcome, { Field, authError } from '../components/Welcome'

export default function LoginPage() {
  const [mode, setMode] = useState('login') // 'login' | 'register'
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)
  const register = mode === 'register'
  const entered = useRef(false)

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))
  const turn = to => { setMode(to); setError(''); setDone('') }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setDone('')
    // Сессия и ответ приходят почти разом: экран может закрыться и до ответа, и
    // сразу после. Поэтому «вошёл» снимаем, только если войти не вышло.
    entered.current = true
    const email = form.email.trim()
    const { data, error: err } = register
      ? await supabase.auth.signUp({ email, password: form.password, options: { data: { full_name: form.name.trim() } } })
      : await supabase.auth.signInWithPassword({ email, password: form.password })
    setBusy(false)
    entered.current = !err && Boolean(data?.session || !register)
    if (err) { setError(authError(err)); return }
    if (register && !data?.session) { setMode('login'); setDone('Аккаунт создан. Откройте письмо, чтобы подтвердить почту, и войдите.') }
  }

  return (
    <Welcome busy={busy} title={register ? 'Новый аккаунт' : 'Вход'} entered={() => entered.current}>
      <form onSubmit={submit}>
        {done && <p className="say" role="status">{done}</p>}
        {register && <Field label="Имя" type="text" autoComplete="name" value={form.name} onChange={set('name')} required />}
        <Field label="Почта" type="email" autoComplete="email" autoCapitalize="none" value={form.email} onChange={set('email')} required />
        <Field label={register ? 'Пароль, не короче 6 символов' : 'Пароль'} type="password" autoComplete={register ? 'new-password' : 'current-password'}
          value={form.password} onChange={set('password')} required minLength={6} />
        {error && <p className="say bad" role="alert">{error}</p>}
        <button className="nh-cta" type="submit" disabled={busy}>
          {busy ? (register ? 'Создаём…' : 'Входим…') : register ? 'Создать аккаунт' : 'Войти'}
        </button>
      </form>
      <button className="turn" type="button" onClick={() => turn(register ? 'login' : 'register')}>
        {register ? 'Уже есть аккаунт? ' : 'Нет аккаунта? '}<b>{register ? 'Войти' : 'Зарегистрироваться'}</b>
      </button>
    </Welcome>
  )
}
