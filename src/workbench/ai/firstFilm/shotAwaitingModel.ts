import { editableWords } from '../../onboarding/firstFilmWords'
import type { TimelineState } from '../../timeline/timelineTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { laneClient } from '../lane/laneClient'
import { isHeldSentence, type HeldAgentSentence } from '../projectAgentDraftRecovery'

/** 没连模型时留着的几句里，有没有要新画面的。片子里一句字都没有时，没有「你自己就能改」可指，都算要新画面。 */
export const asksForShot = (held: readonly HeldAgentSentence[], timeline: Pick<TimelineState, 'textClips'>): boolean =>
  held.length > 0 && (editableWords(timeline) === null || held.some((sentence) => sentence.awaitingModel !== 'words'))

/** 开着的项目里，有一句要新画面的话在等他连上。 */
export function useShotAwaitingModel(): boolean {
  const project = laneClient.context()?.binding.immutableProjectUuid
  return useWorkbenchStore((state) =>
    asksForShot(state.projectAgentRecoveredDrafts.filter(isHeldSentence).filter((sentence) => sentence.projectUuid === project), state.timeline))
}
