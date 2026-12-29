// 没连模型时他说的话：一个字都不丢，换项目、换对话不串，连上了一起放回输入框。
import { beforeEach, expect, it } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import type { ComposerAttachment } from './composer/composerAttachmentTypes'
import { askNewShotForHeldSentence, holdProjectAgentDraft, isHeldSentence, takeHeldSentences } from './projectAgentDraftRecovery'

const HERE = { laneName: '冬禾护手霜', sessionId: 's1' }
const photo: ComposerAttachment = { id: 'a1', fileName: '热可可.jpg', contentType: 'image/jpeg', sizeBytes: 1, kind: 'image', status: 'ready' }
const composer = () => useWorkbenchStore.getState().projectAgentDraft
const held = () => useWorkbenchStore.getState().projectAgentRecoveredDrafts.filter(isHeldSentence)
const type = (projectAgentDraft: string, projectAgentAttachments: ComposerAttachment[] = []) =>
  useWorkbenchStore.setState({ projectAgentDraft, projectAgentAttachments })

beforeEach(() => useWorkbenchStore.setState({ projectAgentDraft: '', projectAgentAttachments: [], projectAgentRecoveredDrafts: [], projectAgentAdmissionId: null }))

it('按了发送：整句连图留下来，输入框腾空；空着按不留', () => {
  type('店门口在下雪', [photo])
  holdProjectAgentDraft('p1', HERE, 'new-shot')
  holdProjectAgentDraft('p1', HERE, 'new-shot')
  expect(composer()).toBe('')
  expect(useWorkbenchStore.getState().projectAgentAttachments).toEqual([])
  expect(held()).toMatchObject([{ text: '店门口在下雪', attachments: [photo], awaitingModel: 'new-shot' }])
})

it('指完字他还是要拍：只改那一句的回法，字不动', () => {
  type('把字改成我的')
  holdProjectAgentDraft('p1', HERE, 'words')
  askNewShotForHeldSentence(held()[0].id)
  expect(held()).toMatchObject([{ text: '把字改成我的', awaitingModel: 'words-then-new-shot' }])
})

it('连上了：按先后并成一条放回输入框，正在写的接在后面', () => {
  for (const [text, files] of [['店门口在下雪', [photo]], ['窗里亮着灯', []]] as const) {
    type(text, [...files])
    holdProjectAgentDraft('p1', HERE, 'new-shot')
  }
  type('镜头慢慢推进')
  expect(takeHeldSentences('p1', HERE)).toBe('店门口在下雪\n窗里亮着灯\n镜头慢慢推进')
  expect(composer()).toBe('店门口在下雪\n窗里亮着灯\n镜头慢慢推进')
  expect(useWorkbenchStore.getState().projectAgentAttachments).toEqual([photo])
  expect(held()).toEqual([])
  expect(takeHeldSentences('p1', HERE)).toBeNull()
})

it('别的项目、别的对话拿不到这一句', () => {
  type('店门口在下雪')
  holdProjectAgentDraft('p1', HERE, 'new-shot')
  expect(takeHeldSentences('p2', HERE)).toBeNull()
  expect(takeHeldSentences('p1', { ...HERE, laneName: '新对话 2' })).toBeNull()
  expect(held()).toHaveLength(1)
  expect(composer()).toBe('')
})
