import type { LaneUnsentClient, LaneUnsentDraft, LaneUnsentOpen } from '../../../electron/shared/agentLane/laneUnsentContracts'
import i18n from '../../i18n'
import { useWorkbenchStore } from '../workbenchStore'
import type { ComposerAttachment } from './composer/composerAttachmentTypes'
import {
  bufferPatch, currentBuffer, occupied, restoreProjectAgentInputs, type DraftBuffer, type RecoveredAgentDraft,
} from './projectAgentDraftRecovery'

/**
 * 把盘上留下的话摆回界面，之后界面手里每变一次就整份交给主进程。
 * 这里不存任何东西，也不发任何一句：摆出来是他的事。返回停止函数——关这个项目的对话前先停，
 * 免得离开时清空输入框的那一下被当成「他删掉了」。
 */
export function startUnsentSync(projectUuid: string, unsent: LaneUnsentOpen, send: (client: LaneUnsentClient) => void): () => void {
  restore(projectUuid, unsent)
  let last = ''
  const push = () => {
    const client = snapshot(projectUuid)
    const key = JSON.stringify(client)
    if (key === last) return
    last = key
    send(client)
  }
  const watched = () => {
    const state = useWorkbenchStore.getState()
    return [state.projectAgentDraft, state.projectAgentDraftDisplayText, state.creationActiveSkill, state.selectedLibraryPrompt,
      state.projectAgentAttachments, state.projectAgentReferences, state.projectAgentDraftIntent, state.projectAgentRecoveredDrafts]
  }
  let seen = watched()
  push()
  return useWorkbenchStore.subscribe(() => {
    const next = watched()
    if (next.every((value, index) => value === seen[index])) return
    seen = next
    push()
  })
}

/** 没传完的附件重开后传不完了：照样摆着，标明要重新加。临时预览地址随窗口一起没了。 */
function storable(attachments: readonly ComposerAttachment[]): ComposerAttachment[] {
  return attachments.map(({ previewUrl: _gone, ...item }) => item.status === 'uploading'
    ? { ...item, status: 'error' as const, error: i18n.t('agentResident.attachmentUnfinished') }
    : item)
}

function snapshot(projectUuid: string): LaneUnsentClient {
  const buffer = currentBuffer()
  return {
    composer: occupied(buffer) ? { ...buffer, attachments: storable(buffer.attachments) } : null,
    drafts: useWorkbenchStore.getState().projectAgentRecoveredDrafts
      .filter((draft) => draft.projectUuid === projectUuid)
      .map(({ projectUuid: _project, conversation, ...draft }) => ({ ...draft, attachments: storable(draft.attachments),
        conversation: { laneName: conversation.laneName, sessionId: conversation.sessionId } })),
  }
}

const EMPTY: DraftBuffer = { text: '', displayText: null, skill: null, template: null, attachments: [], references: [], intent: null }

function restore(projectUuid: string, unsent: LaneUnsentOpen): void {
  const state = useWorkbenchStore.getState()
  // 窗口里还挂着的（切去别的项目又回来）比盘上的新，以它为准。
  const known = new Set(state.projectAgentRecoveredDrafts.map((draft) => draft.id))
  const stored = (unsent.drafts as readonly (LaneUnsentDraft & Partial<RecoveredAgentDraft>)[]).flatMap((draft) => {
    if (!draft.id || !draft.conversation || known.has(draft.id)) return []
    // 「连上模型就替他发」只在他按下发送的那一次打开里算数。
    const { awaitingModel: _expired, ...rest } = draft
    return [{ ...EMPTY, ...rest, projectUuid } as RecoveredAgentDraft]
  })
  if (stored.length) useWorkbenchStore.setState({ projectAgentRecoveredDrafts: [...state.projectAgentRecoveredDrafts, ...stored] })
  const composer = unsent.composer ? { ...EMPTY, ...(unsent.composer as Partial<DraftBuffer>) } : null
  if (composer && !occupied(currentBuffer())) {
    useWorkbenchStore.setState((current) => ({ ...bufferPatch(composer), projectAgentDraftRevision: current.projectAgentDraftRevision + 1 }))
  } else if (composer && composer.text !== currentBuffer().text) {
    // 项目刚开、对话还没接上时他已经在打字：上次那份进「未发送」列表，两份都留着。
    useWorkbenchStore.setState((current) => ({ projectAgentRecoveredDrafts: [...current.projectAgentRecoveredDrafts,
      { ...composer, id: crypto.randomUUID(), projectUuid, conversation: unsent.here }] }))
  }
  // 按过回车、还排着的：只进「未发送」列表，不填进输入框。
  for (const { conversation, input } of unsent.returned) restoreProjectAgentInputs(projectUuid, conversation, [input], false)
}
