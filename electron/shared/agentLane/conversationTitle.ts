import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { parsePromptSegments } from '../storyboard/promptMentions'
import { isLaneInputMessage } from './laneInputMessage'

/** 列表一行只露得出二十来个字；多带只是让投影变胖。 */
const TITLE_CHARS = 80

/** 他说的一句话拿来当对话的名字：去掉引用的地址，留他写的字。只贴了东西没写字 = 空串，列表照「图片」写。 */
export function conversationTitle(text: string, hasAttachments: boolean): string | undefined {
  const segments = parsePromptSegments(text)
  const words = segments.flatMap((segment) => segment.type === 'text' ? [segment.value] : []).join(' ').replace(/\s+/g, ' ').trim()
  if (words) return [...words].slice(0, TITLE_CHARS).join('')
  return hasAttachments || segments.length > 0 ? '' : undefined
}

/** 会话文件里的一条消息 → 名字；不是他说的话就没有。 */
export function titleOfMessage(message: AgentMessage): string | undefined {
  if (isLaneInputMessage(message)) return conversationTitle(message.details?.displayText ?? message.content, Boolean(message.details?.attachments?.length))
  if (message.role !== 'user') return undefined
  const { content } = message
  if (typeof content === 'string') return conversationTitle(content, false)
  return conversationTitle(content.flatMap((part) => part.type === 'text' ? [part.text] : []).join(' '), content.some((part) => part.type !== 'text'))
}
