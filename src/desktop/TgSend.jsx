// Кнопка «В Telegram»: готовый текст уходит в чат, где включена тема.
// Список чатов и отправка — только у админа. С quietError тем, кому бот
// недоступен, не показываем ни кнопку, ни ошибку.

import { useState, useEffect } from 'react'
import { D, GROTESK } from './tokens'
import { LimeButton } from './ui'
import { sendToTelegram, chatsFor } from '../lib/telegramBot'
import { TOPICS } from '../lib/tgTopics'

export default function TgSend({ body, topic, quietError = false }) {
  const [tg, setTg] = useState(null)
  const [chatId, setChatId] = useState('')
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState(null)
  const topicName = TOPICS.find(t => t.key === topic)?.label || topic

  useEffect(() => {
    chatsFor(topic).then(r => {
      setTg(r)
      if (r.chats?.length) setChatId(String(r.chats[0].chat_id))
    })
  }, [topic])

  if (!tg) return null
  const chats = tg.chats || []
  if (!chats.length) {
    if (quietError && tg.error) return null
    return <span style={{ fontFamily: GROTESK, fontSize: 11.5, color: D.quiet, lineHeight: 1.45 }}>{tg.error || `В Telegram можно отправить в чат, где включено «${topicName}».`}</span>
  }

  async function send() {
    setSending(true); setNote(null)
    const r = await sendToTelegram(Number(chatId), body, topic)
    setSending(false)
    setNote(r.error ? { bad: true, text: r.error } : { text: 'Отправлено' })
  }

  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      {chats.length > 1 && (
        <select value={chatId} onChange={e => setChatId(e.target.value)} style={{ height: 36, flex: 1, minWidth: 0, padding: '0 8px', borderRadius: 10, border: 'none', outline: 'none', background: D.active, color: D.t3, fontFamily: GROTESK, fontSize: 12.5 }}>
          {chats.map(c => <option key={c.chat_id} value={String(c.chat_id)}>{c.title}</option>)}
        </select>
      )}
      <LimeButton onClick={send} disabled={sending} style={{ flex: chats.length > 1 ? 'none' : 1 }}>
        {sending ? 'Отправляем…' : chats.length > 1 ? 'В Telegram' : `В Telegram · ${chats[0].title}`}
      </LimeButton>
      {note && <span style={{ fontFamily: GROTESK, fontSize: 11.5, color: note.bad ? D.err : D.okSoft }}>{note.text}</span>}
    </div>
  )
}
