// Текст, который отправляют в Telegram: по кнопке на каждый чат, где включена
// тема, и «Скопировать». Общий для отчёта, разбора ИИ и напоминания о постах.

import { useEffect, useState } from 'react'
import { sendToTelegram, chatsFor } from '../lib/telegramBot'
import { topicLabel } from '../lib/tgTopics'

export default function Outgoing({ text, topic, flash, tall, onSent }) {
  const [tg, setTg] = useState(null)
  const [sending, setSending] = useState(null)
  useEffect(() => { let on = true; chatsFor(topic).then(x => { if (on) setTg(x) }); return () => { on = false } }, [topic])
  const copy = () => {
    if (!navigator.clipboard) { flash('Не удалось скопировать'); return }
    navigator.clipboard.writeText(text).then(() => flash('Скопировано'), () => flash('Не удалось скопировать'))
  }
  async function send(c) {
    setSending(c.chat_id)
    const r = await sendToTelegram(c.chat_id, text, topic)
    setSending(null)
    flash(r.error || 'Отправлено в Telegram')
    if (!r.error) onSent?.()
  }
  const chats = tg?.chats || []
  return (
    <>
      <pre className={`nh-text${tall ? ' tall' : ''}`}>{text}</pre>
      {chats.map(c => <button key={c.chat_id} className="nh-cta" disabled={sending !== null} onClick={() => send(c)}>{sending === c.chat_id ? 'Отправляем' : `Отправить в «${c.title || 'Telegram'}»`}</button>)}
      <button className={chats.length ? 'close' : 'nh-cta'} onClick={copy}>Скопировать</button>
      {tg && !chats.length && <p className="nh-lead" style={{ margin: '10px 0 0' }}>{tg.error || `Чтобы отправлять в Telegram, включите «${topicLabel(topic)}» у чата: Настройки, Бот.`}</p>}
    </>
  )
}
