import { sameProjectAgentBinding, type ProjectBinding } from '../../../electron/shared/projectBinding'
import type { LaneConversationRef } from '../../../electron/shared/agentLane/laneContracts'
import type { LaneDraftIntent, LaneRestoredDesktopInput } from '../../../electron/shared/agentLane/laneDesktopContracts'
import type { LibraryPrompt } from '../api/promptLibraryApi'
import { useWorkbenchStore, type ProjectAgentReference } from '../workbenchStore'
import type { ComposerAttachment } from './composer/composerAttachmentTypes'
import { composerAttachmentsFromProjectAgentRefs } from './projectAgentAttachments'
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'

export type DraftBuffer = {
  text: string
  displayText: string | null
  skill: { key: string; contentHash?: string } | null
  template: LibraryPrompt | null
  attachments: ComposerAttachment[]
  references: ProjectAgentReference[]
  intent: LaneDraftIntent | null
}
/** 没连模型时按了发送的那句，先回他什么：指他自己能改的字 / 直接说拍新画面要开户 / 指完字，他又点了「要拍新画面」。 */
export type AwaitingModelReply = 'words' | 'new-shot' | 'words-then-new-shot'
type DraftOwner = LaneConversationRef & { binding?: ProjectBinding }
export type RecoveredAgentDraft = DraftBuffer & { id: string; projectUuid: string; conversation: DraftOwner
  kind?: LaneRestoredDesktopInput['kind']
  /** 他已经按过发送、只差连上模型：在对话里照气泡摆着，连上就替他发出去。 */
  awaitingModel?: AwaitingModelReply }
export type HeldAgentSentence = RecoveredAgentDraft & { awaitingModel: AwaitingModelReply }
/** These are editable, unsent inputs in the existing project composer, never lane history or a second queue. */
export type ProjectAgentDraftRecoveryState = {
  projectAgentRecoveredDrafts: RecoveredAgentDraft[]
  projectAgentDraftIntent: LaneDraftIntent | null
  projectAgentDraftDisplayText: string | null
  /** Only the catalog/IPC admission wait; lane execution remains independently cancellable. */
  projectAgentAdmissionId: string | null
}

export function currentBuffer(): DraftBuffer {
  const state = useWorkbenchStore.getState()
  return { text: state.projectAgentDraft, displayText: state.projectAgentDraftDisplayText,
    skill: state.creationActiveSkill, template: state.selectedLibraryPrompt,
    attachments: state.projectAgentAttachments, references: state.projectAgentReferences,
    intent: state.projectAgentDraftIntent }
}
export function occupied(draft: DraftBuffer): boolean {
  return Boolean(draft.text.trim() || draft.skill || draft.template || draft.attachments.length || draft.references.length || draft.intent)
}
export function bufferPatch(draft: DraftBuffer) {
  return { projectAgentDraft: draft.text, projectAgentDraftDisplayText: draft.displayText,
    creationActiveSkill: draft.skill, selectedLibraryPrompt: draft.template,
    projectAgentAttachments: draft.attachments, projectAgentReferences: draft.references,
    projectAgentDraftIntent: draft.intent }
}
const EMPTY_BUFFER: DraftBuffer = { text: '', displayText: null, skill: null, template: null, attachments: [], references: [], intent: null }

export const isHeldSentence = (draft: RecoveredAgentDraft): draft is HeldAgentSentence => draft.awaitingModel !== undefined

const belongsTo = (draft: RecoveredAgentDraft, projectUuid: string, conversation: DraftOwner): boolean =>
  draft.projectUuid === projectUuid && draft.conversation.sessionId === conversation.sessionId && draft.conversation.laneName === conversation.laneName
  && (!draft.conversation.binding || Boolean(conversation.binding && sameProjectAgentBinding(draft.conversation.binding, conversation.binding)))

/** 这段对话里收着的全部草稿。 */
export const draftsOfConversation = (drafts: readonly RecoveredAgentDraft[], projectUuid: string | undefined, conversation: DraftOwner | null): readonly RecoveredAgentDraft[] =>
  projectUuid && conversation ? drafts.filter(draft => belongsTo(draft, projectUuid, conversation)) : []

/** 没连模型时他按了发送：整份输入留下来，输入框腾空。 */
export function holdProjectAgentDraft(projectUuid: string, conversation: LaneConversationRef, reply: AwaitingModelReply): void {
  const state = useWorkbenchStore.getState()
  const current = currentBuffer()
  if (state.projectAgentAdmissionId || !current.text.trim()) return
  useWorkbenchStore.setState({ ...bufferPatch(EMPTY_BUFFER),
    projectAgentRecoveredDrafts: [...state.projectAgentRecoveredDrafts,
      { ...current, id: crypto.randomUUID(), projectUuid, conversation, awaitingModel: reply }],
    projectAgentDraftRevision: state.projectAgentDraftRevision + 1 })
}

/** 指完他自己能改的字，他还是要拍新画面。 */
export function askNewShotForHeldSentence(id: string): void {
  useWorkbenchStore.setState(state => ({ projectAgentRecoveredDrafts: state.projectAgentRecoveredDrafts.map(draft =>
    draft.id === id && draft.awaitingModel === 'words' ? { ...draft, awaitingModel: 'words-then-new-shot' } : draft) }))
}

/** 连上了：留着的几句按先后并成一条放回输入框，他正在写的接在后面。返回要发的那句；没有留着的回 null。 */
export function takeHeldSentences(projectUuid: string, conversation: LaneConversationRef): string | null {
  const state = useWorkbenchStore.getState()
  const mine = state.projectAgentRecoveredDrafts.filter(draft => isHeldSentence(draft) && belongsTo(draft, projectUuid, conversation))
  if (state.projectAgentAdmissionId || !mine.length) return null
  const parts: DraftBuffer[] = [...mine, currentBuffer()].filter(occupied)
  const latest = <Key extends 'skill' | 'template' | 'intent'>(key: Key): DraftBuffer[Key] | null => parts.filter(part => part[key]).at(-1)?.[key] ?? null
  const text = parts.map(part => part.text.trim()).filter(Boolean).join('\n')
  useWorkbenchStore.setState({ ...bufferPatch({ text, displayText: parts.length === 1 ? parts[0].displayText : null,
    skill: latest('skill'), template: latest('template'), intent: latest('intent'),
    attachments: parts.flatMap(part => part.attachments), references: parts.flatMap(part => part.references) }),
    projectAgentRecoveredDrafts: state.projectAgentRecoveredDrafts.filter(draft => !mine.includes(draft)),
    projectAgentDraftRevision: state.projectAgentDraftRevision + 1 })
  return text
}

export function restoreProjectAgentInputs(projectUuid: string, conversation: DraftOwner, inputs: readonly LaneRestoredDesktopInput[], isCurrent: boolean): void {
  if (!inputs.length) return
  const state = useWorkbenchStore.getState()
  const known = new Set(draftsOfConversation(state.projectAgentRecoveredDrafts, projectUuid, conversation).map(item => item.id))
  const recovered: RecoveredAgentDraft[] = []
  for (const input of inputs) {
    const id = input.entryId ?? crypto.randomUUID()
    if (known.has(id)) continue
    known.add(id)
    recovered.push({ id, ...(input.kind ? { kind: input.kind } : {}), projectUuid, conversation,
      text: input.text, displayText: input.displayText ?? null,
      skill: input.skillKey ? { key: input.skillKey,
        ...(input.skillSnapshot ? { contentHash: input.skillSnapshot.contentHash } : {}) } : null,
      template: null, references: [], intent: input.intent ?? null,
      attachments: composerAttachmentsFromProjectAgentRefs(input.attachments ?? []),
    })
  }
  if (!recovered.length) return
  const first = isCurrent && !state.projectAgentAdmissionId && !occupied(currentBuffer()) ? recovered.shift() : undefined
  useWorkbenchStore.setState({
    projectAgentRecoveredDrafts: [...state.projectAgentRecoveredDrafts, ...recovered],
    ...(first ? { ...bufferPatch(first), projectAgentDraftRevision: state.projectAgentDraftRevision + 1 } : {}),
  })
}

/** Taking back a draft swaps complete buffers, so current text, skill and files remain available. */
export function takeRecoveredAgentDraft(id: string, projectUuid: string, conversation: DraftOwner): void {
  const state = useWorkbenchStore.getState()
  if (state.projectAgentAdmissionId) return
  const picked = state.projectAgentRecoveredDrafts.find(draft => draft.id === id && belongsTo(draft, projectUuid, conversation))
  if (!picked) return
  const remaining = state.projectAgentRecoveredDrafts.filter(draft => draft !== picked)
  const current = currentBuffer()
  if (occupied(current)) remaining.push({ ...current, id: crypto.randomUUID(), projectUuid, conversation })
  useWorkbenchStore.setState({ ...bufferPatch(picked), projectAgentRecoveredDrafts: remaining,
    projectAgentDraftRevision: state.projectAgentDraftRevision + 1 })
}

export function discardRecoveredAgentDraft(id: string, projectUuid: string, conversation: DraftOwner): void {
  useWorkbenchStore.setState(state => ({ projectAgentRecoveredDrafts: state.projectAgentRecoveredDrafts.filter(draft =>
    draft.id !== id || !belongsTo(draft, projectUuid, conversation)) }))
}

/** Upload settlement follows the unique attachment in its original project, even after a buffer swap. */
export function settleProjectAgentAttachment(context: ProjectExecutionContext, id: string, update: (item: ComposerAttachment) => ComposerAttachment | null): boolean {
  let visible = false
  useWorkbenchStore.setState(state => {
    const settle = (items: ComposerAttachment[]) => {
      const index = items.findIndex(item => item.id === id)
      if (index < 0) return items
      const replacement = update(items[index])
      if (!replacement) return items.filter((_, i) => i !== index)
      return items.map((item, i) => i === index ? replacement : item)
    }
    const attachments = isProjectExecutionContextCurrent(context) ? settle(state.projectAgentAttachments) : state.projectAgentAttachments
    visible = attachments !== state.projectAgentAttachments
    return {
      projectAgentAttachments: attachments,
      projectAgentDraftRevision: state.projectAgentDraftRevision + (visible ? 1 : 0),
      projectAgentRecoveredDrafts: state.projectAgentRecoveredDrafts.flatMap(draft => {
        if (draft.projectUuid !== context.binding.immutableProjectUuid
          || (draft.conversation.binding && !sameProjectAgentBinding(draft.conversation.binding, context.binding))) return [draft]
        const files = settle(draft.attachments)
        if (files === draft.attachments) return [draft]
        const settled = { ...draft, attachments: files }
        return occupied(settled) ? [settled] : []
      }),
    }
  })
  return visible
}
