/**
 * 引导旅途的打字回放：把一段预置剧本逐字「敲」进真实创作编辑器——不调模型。
 *
 * 走 store 的受控内容通道（setWorkbenchDocument 灌逐字增长的 document），编辑器经它正常的
 * controlled-content sync 渲染出来，是「真的写进编辑器」而非覆盖层障眼法；防回环 guard 在
 * useNomiRichTextEditor 里已处理。零额度、零网络、永不崩。
 */
import type { WorkbenchDocument } from '../workbenchTypes'
import { buildStoryDocument, storyContent } from '../library/tryNowExamples'

const CHAR_MS = 26
const NEWLINE_MS = 200

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

// 一次播放是一笔外部写入。让编辑器只把这一篇、这一轮的相邻片段并起来。
const active = new Map<string, { start: number; ready: boolean; before: WorkbenchDocument['contentJson'] }>()
export const typewriterStart = (documentId: string): number | undefined => active.get(documentId)?.start

/** 首次挂载与中途换实例都从同一篇空稿起步，不能把已写出的前缀当作原文。 */
export function takeTypewriterBaseline(documentId: string): WorkbenchDocument['contentJson'] | undefined {
  const playback = active.get(documentId)
  if (!playback) return undefined
  playback.ready = true
  return playback.before
}

export async function playTypewriter(options: {
  story: string
  title: string
  setDocument: (doc: WorkbenchDocument) => void
  shouldAbort: () => boolean
  charMs?: number
}): Promise<void> {
  const { story, title, setDocument, shouldAbort, charMs = CHAR_MS } = options
  if (!story || shouldAbort()) return
  const draft = buildStoryDocument('', title)
  const playback = { start: draft.updatedAt, ready: false, before: draft.contentJson }
  active.set(draft.id, playback)
  try {
    setDocument(draft)
    // 换篇和懒加载可能晚于若干帧，定时器只负责检查是否已经跳过。
    while (!playback.ready) {
      if (shouldAbort()) return
      await delay(CHAR_MS)
    }
    let text = ''
    for (const character of story) {
      if (shouldAbort()) return
      text += character
      setDocument({ ...draft, contentJson: storyContent(text), updatedAt: Date.now() })
      await delay(character === '\n' ? NEWLINE_MS : charMs)
    }
  } finally {
    active.delete(draft.id)
  }
}
