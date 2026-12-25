// Кого куда пускать после входа.
//
//   сотрудник      — рабочее приложение;
//   клиент         — свой кабинет (src/client/ClientPortal.jsx);
//   не одобренный  — экран «Заявка на рассмотрении».
//
// Права решает база (db/security.sql): до одобрения человек не прочитает ни
// одной рабочей строки. Этот экран — не защита, а объяснение: без него
// не одобренный пользователь видел бы пустые разделы и думал, что всё
// сломалось.

import { useEffect, useState } from 'react'
import { useProfile } from '../lib/useProfile'
import { supabase } from '../lib/supabase'
import { forgetPushDevice } from '../lib/usePush'
import { pendingInvite, acceptInvite, forgetInvite } from '../lib/clientPortal'
import ClientPortal from '../client/ClientPortal'
import { Loading } from './Logo'
import Welcome from './Welcome'

export default function AccessGate({ children }) {
  const { profile, loading } = useProfile()
  const approved = profile?.is_approved === true
  const [accepting, setAccepting] = useState(false)

  // Клиент подтвердил почту, когда страница приглашения была уже закрыта:
  // ссылка запомнена в браузере, принимаем её при первом входе.
  useEffect(() => {
    if (loading || !profile || approved) return
    const token = pendingInvite()
    if (!token) return
    setAccepting(true)
    acceptInvite(token).then(r => {
      if (r.error) { forgetInvite(); setAccepting(false); return }
      window.location.reload()
    })
  }, [loading, profile, approved])

  if (loading || accepting) {
    return <Loading full />
  }

  if (approved && profile.role === 'client') return <ClientPortal />
  if (approved && profile.role !== 'pending') return children

  return (
    <Welcome title="Заявка на рассмотрении"
      lead="Аккаунт создан. Приложение откроется, когда агентство подтвердит заявку. Если вы клиент агентства, откройте ссылку-приглашение, которую вам прислали.">
      <button className="nh-cta" onClick={() => window.location.reload()}>Проверить ещё раз</button>
      <button className="turn" onClick={async () => { await forgetPushDevice(); await supabase.auth.signOut() }}>
        Это не мой аккаунт, <b>выйти</b>
      </button>
    </Welcome>
  )
}
