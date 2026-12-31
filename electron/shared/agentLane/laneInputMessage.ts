import type { AgentMessage } from '@earendil-works/pi-agent-core'
import type { LaneComposerContext, LaneInputMessage } from './laneDesktopContracts'
import type { LaneDraftInput } from './laneContracts'
import { pointedAsSent, type PointedAsSent } from '../pointedContext'
import { parsePromptSegments } from '../storyboard/promptMentions'
import { parseThingUrl, thingMark } from '../thingLink'

declare module '@earendil-works/pi-agent-core' {
  interface CustomAgentMessages {
    nomiInput: LaneInputMessage
  }
}

export const LANE_INPUT_TYPE = 'nomi.input'

export function laneInputMessage(content: string, details: LaneComposerContext): LaneInputMessage {
  return { role: 'custom', customType: LANE_INPUT_TYPE, content, display: true, details, timestamp: Date.now() }
}

export function isLaneInputMessage(message: AgentMessage): message is LaneInputMessage {
  return message.role === 'custom' && message.customType === LANE_INPUT_TYPE
}

/** 重开以后接着跑：pi 要有一句话才肯开一轮。这一句创作者没说过，所以不进请求、不进摘要、不上屏。 */
export const LANE_RESUME_MESSAGE_TYPE = 'nomi.resume'

export function isLaneResumeMessage(message: AgentMessage): boolean {
  return message.role === 'custom' && (message.customType as string) === LANE_RESUME_MESSAGE_TYPE
}

/** 整理完紧跟着放回去的片子现状：从项目里现读的，只给模型看，不上屏，也不进下一次的要点。 */
export const LANE_FILM_STATE_TYPE = 'nomi.ctx.film-state'

export function isLaneFilmStateMessage(message: AgentMessage): boolean {
  return message.role === 'custom' && (message.customType as string) === LANE_FILM_STATE_TYPE
}

/** Both queue cancellation and stop return the input captured by pi, including attachment identities. */
export function draftInputFromMessage(message: AgentMessage): LaneDraftInput {
  const content = 'content' in message ? message.content : undefined
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.flatMap((part) => part.type === 'text' ? [part.text] : []).join('') : ''
  const attachments = isLaneInputMessage(message) ? message.details.attachments : undefined
  const context = isLaneInputMessage(message) ? message.details : undefined
  const intent = context && Object.fromEntries(['documentId', 'target', 'preconditions', 'contextSnapshot', 'systemPrompt', 'storyboardTarget']
    .filter(key => context[key as keyof typeof context] !== undefined)
    .map(key => [key, structuredClone(context[key as keyof typeof context])]))
  return { text,
    ...(intent && Object.keys(intent).length ? { intent } : {}),
    ...(context?.displayText ? { displayText: context.displayText } : {}),
    ...(context?.skillKey ? { skillKey: context.skillKey } : {}),
    ...(context?.skillSnapshot ? { skillSnapshot: structuredClone(context.skillSnapshot) } : {}),
    ...(attachments?.length ? { attachments: structuredClone(attachments) } : {}) }
}

/** 列表一行只露得出二十来个字；多带只是让投影变胖。 */
const TITLE_CHARS = 80

/** 他说的一句话拿来当对话的名字：去掉引用的地址，留他写的字；指的东西写它的名字，没名字才留号。只贴了东西没写字 = 空串，列表照「图片」写。 */
export function conversationTitle(text: string, hasAttachments: boolean, asSent: PointedAsSent = {}): string | undefined {
  const segments = parsePromptSegments(text)
  const pointed = (url: string): string => { const n = parseThingUrl(url)?.n; return asSent[url]?.name || (n ? thingMark(n) : '') }
  const words = segments.map((segment) => segment.type === 'text' ? segment.value : pointed(segment.url)).join(' ').replace(/\s+/g, ' ').trim()
  if (words) return [...words].slice(0, TITLE_CHARS).join('')
  return hasAttachments || segments.length > 0 ? '' : undefined
}

/** 会话文件里的一条消息 → 名字；不是他说的话就没有。 */
export function titleOfMessage(message: AgentMessage): string | undefined {
  if (isLaneInputMessage(message)) return conversationTitle(message.details?.displayText ?? message.content, Boolean(message.details?.attachments?.length), pointedAsSent(message.details?.contextSnapshot))
  if (message.role !== 'user') return undefined
  const { content } = message
  if (typeof content === 'string') return conversationTitle(content, false)
  return conversationTitle(content.flatMap((part) => part.type === 'text' ? [part.text] : []).join(' '), content.some((part) => part.type !== 'text'))
}
