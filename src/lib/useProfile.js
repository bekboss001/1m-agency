import { useState, useEffect } from 'react'
import { supabase } from './supabase'

// Профиль один на всё приложение. Запоминаем его до выхода из аккаунта, чтобы
// экраны открывались сразу, а не с загрузки. Свежий всё равно спрашиваем каждый
// раз: права могли поменять.
let saved = null
let exits = 0 // ответ, запрошенный до выхода, не запоминаем: войти мог уже другой человек
supabase.auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') { saved = null; exits++ } })
/** Профиль вошедшего, если он уже загружен: для кода вне компонентов. */
export const knownProfile = () => saved?.profile || null
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function useProfile() {
  const [profile, setProfile] = useState(saved?.profile || null)
  const [permissions, setPermissions] = useState(saved?.permissions || {})
  const [loading, setLoading] = useState(!saved)

  useEffect(() => {
    let alive = true
    const before = exits
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { if (alive) setLoading(false); return }

      const { data: prof } = await supabase.from('profiles').select('*').eq('id', user.id).single()
      if (!prof) { if (alive) setLoading(false); return }

      // Load role permissions
      const { data: role } = await supabase.from('roles').select('permissions').eq('name', prof.role).single()
      const rights = role?.permissions || saved?.permissions || {}
      if (before !== exits) return
      saved = { profile: prof, permissions: rights }
      if (!alive) return
      // Ничего не поменялось — оставляем прежний объект, чтобы экраны не
      // перечитывали данные второй раз.
      setProfile(p => (same(p, prof) ? p : prof))
      setPermissions(p => (same(p, rights) ? p : rights))
      setLoading(false)
    }
    load()
    return () => { alive = false }
  }, [])

  function can(page) {
    if (profile?.role === 'admin') return true
    return !!permissions[page]
  }

  return { profile, permissions, loading, can }
}