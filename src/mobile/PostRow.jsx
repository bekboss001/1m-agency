// Строка поста в списке: чем он будет, о чём и на какой стадии. Общая для
// контент-плана и карточки клиента.

import { Clapperboard, Images, CircleDashed, Image, Check } from 'lucide-react'
import { Avatar } from './Screen'
import { STATUS, TYPE } from './words'

const ICON = { reels: Clapperboard, carousel: Images, stories: CircleDashed, story: CircleDashed }

/** client — показать, чей пост; без него слева стоит значок формата. */
export default function PostRow({ post, client, logo, mark, onOpen }) {
  const Icon = ICON[post.post_type] || Image
  return (
    <button className="row nh-post" onClick={onOpen}>
      {client ? <Avatar name={client.name} src={logo} /> : <span className="nh-ava"><Icon size={18} strokeWidth={1.6} /></span>}
      <span className="txt">
        <strong>{post.title || 'Без темы'}</strong>
        <span>{[client?.name, TYPE[post.post_type] || 'Пост'].filter(Boolean).join(', ')}{mark && <>, <em>{mark}</em></>}</span>
      </span>
      <span className={`st ${post.status}`}>{post.status === 'published' && <Check size={14} strokeWidth={2.2} />}{STATUS[post.status] || STATUS.idea}</span>
    </button>
  )
}
