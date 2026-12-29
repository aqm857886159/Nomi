// 没连模型时他按了发送的那几句：留在对话里照气泡摆着、回他一段话，连上模型的那一刻替他发出去。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { LaneConversationRef } from '../../../../electron/shared/agentLane/laneContracts'
import { FIRST_FILM_LANE_NAMES } from '../../../../electron/shared/firstFilm'
import { showEditableWords } from '../../onboarding/firstFilmProgress'
import { NoTextModelRecoveryCard } from '../NoTextModelRecoveryCard'
import { askNewShotForHeldSentence, holdProjectAgentDraft, isHeldSentence, takeHeldSentences, type RecoveredAgentDraft } from '../projectAgentDraftRecovery'
import { requestResidentComposerFocus } from '../residentComposerFocus'
import { V4UserBubble } from '../v4/AgentPanelV4Message'
import { AskForNewShot } from './AskForNewShot'

type Input = {
  /** 输入框里正写着的。 */
  draft: string
  /** 这段对话里收着的全部草稿。 */
  drafts: readonly RecoveredAgentDraft[]
  projectUuid: string | undefined
  conversation: LaneConversationRef | null
  lane: string
  /** 还没查清有没有可用的文本模型时是 null。 */
  hasTextModel: boolean | null
  /** 正在发，或者正在回他。 */
  busy: boolean
  send: (text: string, options?: { choice: 'primary' | 'secondary' }) => unknown
}

export function useSentencesAwaitingModel({ draft, drafts, projectUuid, conversation, lane, hasTextModel, busy, send }: Input): {
  submit: (choice?: 'primary' | 'secondary') => void
  tail: JSX.Element | null
  placeholder: { placeholder: string } | null
} {
  const { t } = useTranslation()
  const held = drafts.filter(isHeldSentence)
  const waiting = held.length
  // 随包片子那段对话里点了「说一个」：下一句说的就是新画面，不再先指他改字。
  const inFirstFilm = FIRST_FILM_LANE_NAMES.has(lane)
  const [askingShot, setAskingShot] = React.useState(false)
  const take = React.useCallback(
    () => (waiting && projectUuid && conversation ? takeHeldSentences(projectUuid, conversation) : null),
    [conversation, projectUuid, waiting],
  )
  const text = draft.trim()
  const submit = React.useCallback((choice: 'primary' | 'secondary' = 'primary') => {
    if (!text) return
    if (hasTextModel === false && projectUuid && conversation) {
      holdProjectAgentDraft(projectUuid, conversation, inFirstFilm && askingShot ? 'new-shot' : 'words')
      if (inFirstFilm && !askingShot) showEditableWords()
      setAskingShot(false)
      return
    }
    void send(take() || text, { choice })
  }, [askingShot, conversation, hasTextModel, inFirstFilm, projectUuid, send, take, text])
  // 「连上了我就接着拍」：他正写着别的就不抢，等他这句一起走。
  React.useEffect(() => {
    if (hasTextModel !== true || busy || text) return
    const waited = take()
    if (waited) void send(waited)
  }, [busy, hasTextModel, send, take, text])

  const askForNewShot = <AskForNewShot
    held={held}
    onAsk={() => { setAskingShot(true); requestResidentComposerFocus() }}
    onWantShot={() => { const last = held.at(-1); if (last) askNewShotForHeldSentence(last.id) }}
  />
  // 留着的话一直摆着；底下回他的那一段只在没连模型时有（随包片子那段对话里，他还没说话时先递一句）。
  const answer = hasTextModel === false && (waiting || !inFirstFilm)
    ? <NoTextModelRecoveryCard {...(inFirstFilm ? { pointer: askForNewShot } : {})} />
    : inFirstFilm && !waiting ? askForNewShot : null
  const tail = waiting || answer ? <>
    {held.map((sentence) => <V4UserBubble key={sentence.id} text={sentence.displayText || sentence.text}
      chips={sentence.attachments.map((item) => ({ id: item.id, kind: 'file', label: item.fileName }))} />)}
    {answer}
  </> : null
  return { submit, tail, placeholder: inFirstFilm && askingShot ? { placeholder: t('firstFilm.newShot.placeholder') } : null }
}
