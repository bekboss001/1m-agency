// Подсказка «поставьте на домашний экран».
//
// Android и десктоп показывают системное приглашение сами, а iOS — нет:
// добавить сайт на домашний экран там можно только вручную через «Поделиться»,
// и без подсказки об этом просто не догадываются. Поэтому показываем её только
// на iOS и только в браузере — в уже установленном приложении она бессмысленна.
//
// Закрывается навсегда: напоминать о том, от чего человек отказался, — верный
// способ, чтобы приложением перестали пользоваться.

import { useState } from 'react'
import { X } from 'lucide-react'
import { isIOS, isStandalone } from '../lib/pwa'

const KEY = 'install-hint-dismissed'

export default function InstallHint() {
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(KEY) === '1' } catch { return true }
  })

  if (hidden || !isIOS() || isStandalone()) return null

  function dismiss() {
    try { localStorage.setItem(KEY, '1') } catch { /* приватный режим */ }
    setHidden(true)
  }

  return (
    <div className="nh-card nh-install">
      <span>Поставьте на домашний экран: <b>Поделиться</b>, затем <b>На экран «Домой»</b>. Откроется как обычное приложение.</span>
      <button onClick={dismiss} aria-label="Скрыть подсказку"><X size={18} strokeWidth={1.7} /></button>
    </div>
  )
}
