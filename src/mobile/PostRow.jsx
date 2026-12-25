// Строка поста в списке: чем он будет, о чём и на какой стадии. Общая для
// контент-плана и карточки клиента.

import { Clapperboard, Images, CircleDashed, Image, Check } from 'lucide-react'
import { dowOf } from '../lib/staffKpi'
import { Avatar } from './Screen'
import { STATUS, TYPE, DOW, dayOf } from './words'

const ICON = { reels: Clapperboard, carousel: Images, stories: CircleDashed, story: CircleDashed }

/** Число и день недели слева в строке. */
export const Day = ({ date, today }) => <span className={`day${date === today ? ' now' : ''}`}><b>{dayOf(date)}</b><small>{DOW[dowOf(date)]}</small></span>

/**
 * client — показать, чей пост; day — на какой день (тогда «идея» не пишем: пока
 * с постом ничего не делали, говорить не о чем); без них слева значок формата.
 */
export default function PostRow({ post, client, logo, day, today, mark, onOpen, children }) {
  const Icon = ICON[post.post_type] || Image
  const quiet = day && (post.status || 'idea') === 'idea'
  return (
    <button className="row nh-post" onClick={onOpen}>
      {client ? <Avatar name={client.name} src={logo} /> : day ? <Day date={day} today={today} /> : <span className="nh-ava"><Icon size={18} strokeWidth={1.6} /></span>}
      <span className="txt">
        <strong>{post.title || 'Без темы'}</strong>
        <span>{[client?.name, TYPE[post.post_type] || 'Пост'].filter(Boolean).join(', ')}{mark && <>, <em>{mark}</em></>}</span>
      </span>
      {children || (!quiet && <span className={`st ${post.status}`}>{post.status === 'published' && <Check size={14} strokeWidth={2.2} />}{STATUS[post.status] || STATUS.idea}</span>)}
    </button>
  )
}
