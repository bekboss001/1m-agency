// Бот в настройках телефона: состояние, темы каждого чата и что рассылать.
//
// Ключи в app_settings те же, что на компьютере: выключатель один на оба экрана,
// иначе включённое на телефоне выглядело бы выключенным там.

import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { botStatus, botConnect, botTest, botStateText, saveChatTopics } from '../lib/telegramBot'
import { TOPICS, chatTopics } from '../lib/tgTopics'

const SENDS = [
  ['notif_digest', 'Утренняя сводка', 'В 09:00: съёмки и выкладка дня'],
  ['notif_reminders', 'Напоминания по расписанию', 'Сторис 10:30, согласование 14:00, посты 16:00'],
  ['notif_shoot', 'Съёмка', 'За 12 часов до начала'],
  ['notif_stories', 'Сводка сторис', 'В 10:30 и 12:00, кроме среды'],
  ['notif_deadline', 'Выкладка дня', 'Вт, пт и вс: в 18:30 кто выложил, в 20:00 что не вышло'],
]

export default function BotSettings({ flash }) {
  const [state, setState] = useState(null)
  const [settings, setSettings] = useState(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    const [s, { data }] = await Promise.all([botStatus(), supabase.from('app_settings').select('key, value')])
    setState(s)
    setSettings(Object.fromEntries((data || []).map(r => [r.key, r.value])))
  }, [])
  useEffect(() => { refresh() }, [refresh])

  const put = async (key, value) => {
    const before = settings[key]
    setSettings(s => ({ ...s, [key]: value }))
    const { error } = await supabase.from('app_settings').upsert({ key, value }, { onConflict: 'key' })
    if (error) { setSettings(s => ({ ...s, [key]: before })); flash('Не сохранилось') }
  }
  const run = async (fn, done) => {
    setBusy(true)
    const r = await fn()
    setBusy(false)
    flash(r.error || done)
    if (!r.error) refresh()
  }

  if (!settings) return <div className="nh-wait" role="status" aria-label="Загружаем"><i /><i /></div>
  const chats = (state?.chats || []).filter(c => c.is_active)
  const toggle = (key, title, hint) => {
    const on = settings[key] !== false
    return (
      <div key={key} className="row">
        <span className="txt two"><strong>{title}</strong><span>{hint}</span></span>
        <button className="nh-switch" role="switch" aria-checked={on} aria-label={title} onClick={() => put(key, !on)}><i /></button>
      </div>
    )
  }

  return (
    <>
      <section className="nh-card nh-list">
        {toggle('integration_tg', 'Бот включён', botStateText(state))}
        {state?.webhookError && <p className="nh-lead in up">Telegram жалуется: {state.webhookError}</p>}
        <div className="nh-two">
          <button disabled={busy} onClick={() => run(botConnect, 'Бот подключён')}>{state?.webhook ? 'Подключить заново' : 'Подключить'}</button>
          <button disabled={busy || !chats.length} onClick={() => run(botTest, 'Проверка ушла в чат')}>Проверить</button>
        </div>
      </section>

      {chats.length > 0 && (
        <section>
          <div className="nh-head"><h2>Что в какой чат</h2></div>
          <div className="nh-card nh-list">{chats.map(c => <Chat key={c.chat_id} chat={c} flash={flash} />)}</div>
        </section>
      )}

      <section>
        <div className="nh-head"><h2>Что рассылать</h2></div>
        <div className="nh-card nh-list">{SENDS.map(x => toggle(...x))}</div>
      </section>
      <p className="nh-lead tail">Чтобы добавить чат, добавьте в него бота. Вопрос команде задают прямо в чате: /ask Все выложили сторис?</p>
    </>
  )
}

function Chat({ chat, flash }) {
  const [topics, setTopics] = useState(() => chatTopics(chat))
  async function flip(key) {
    const before = topics
    const next = before.includes(key) ? before.filter(k => k !== key) : [...before, key]
    setTopics(next)
    const { error } = await saveChatTopics(chat.chat_id, next)
    if (error) { setTopics(before); flash('Не сохранилось') }
  }
  return (
    <div className="chat">
      <strong>{chat.title}</strong>
      <div className="nh-crew">{TOPICS.map(t => <button key={t.key} aria-pressed={topics.includes(t.key)} onClick={() => flip(t.key)}>{t.label}</button>)}</div>
    </div>
  )
}
