// Свой аватар в правом верхнем углу: на каждом экране телефона, открывает профиль.
//
// Рисует его DashboardLayout, а не сами экраны: при переходе он стоит на месте и не
// мигает. Место под него держит шапка экрана (.nh-app .nh-top), её собственные
// кнопки встают слева.

import { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Avatar } from './Screen'

const FACE = 'my-face'
/** Фото или имя сменили в профиле: перечитать. */
export const faceChanged = () => window.dispatchEvent(new Event(FACE))

export default function Me({ profile }) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const [me, setMe] = useState(null)
  const id = profile?.employee_id || null

  useEffect(() => {
    if (!id) { setMe(null); return }
    let turn = 0
    const load = async () => {
      const n = ++turn
      const { data } = await supabase.from('employees').select('name, avatar_url').eq('id', id).maybeSingle()
      if (n === turn && data) setMe(data)
    }
    load()
    window.addEventListener(FACE, load)
    return () => { turn = -1; window.removeEventListener(FACE, load) }
  }, [id])

  if (!profile) return null
  const here = pathname === '/profile' && !new URLSearchParams(search).get('emp')
  return (
    <button className="nh-me" aria-label="Мой профиль" aria-current={here ? 'page' : undefined}
      onClick={() => (here ? window.scrollTo({ top: 0, behavior: 'smooth' }) : navigate('/profile'))}>
      <Avatar name={me?.name || profile.full_name || profile.email} src={me?.avatar_url} />
    </button>
  )
}
