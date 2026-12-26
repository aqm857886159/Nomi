import React from 'react'
import type { LaneProjection } from '../../../../electron/shared/agentLane/laneContracts'
import { laneClient } from '../../ai/lane/laneClient'
import { isUntouchedStarterPlan, type PlanShot } from '../../generationCanvas/agent/storyboardPlan'
import type { StoryboardDesign } from '../../workbenchTypes'
import { deriveAnchorCardRuntimes, type AnchorCardRuntime } from './exec/storyboardRowStatus'
import { stillBeingWritten, storyboardWritingOf, type StoryboardWriting } from './storyboardWriting'

let read: LaneProjection | undefined
let writing: StoryboardWriting | null = null

/** 助手此刻在写的那一份。同一份对话投影只拆一次；没在写时一直是同一个 null，不惊动读它的人。 */
export function storyboardWritingNow(): StoryboardWriting | null {
  const lane = laneClient.projection()
  if (lane !== read) {
    read = lane
    writing = storyboardWritingOf(lane)
  }
  return writing
}

export type StoryboardBeingWritten = Readonly<{
  /** 这份还是那份没人动过的起手式：两行空镜让位给正在写的这几行。 */
  starting: boolean
  shots: readonly PlanShot[]
  aspectRatio?: string
  cards: readonly AnchorCardRuntime[]
}>

/** 助手此刻往**这一份**里写的东西；写的不是它、或还不知道是哪份 → null。 */
export function useStoryboardBeingWritten(design: StoryboardDesign | null): StoryboardBeingWritten | null {
  const into = (): StoryboardWriting | null => {
    const now = storyboardWritingNow()
    if (!design || now?.documentId !== design.documentId) return null
    return (now.designId ? now.designId === design.id : isUntouchedStarterPlan(design.plan)) ? now : null
  }
  const now = React.useSyncExternalStore(laneClient.subscribe, into, into)
  return React.useMemo(() => {
    if (!design || !now) return null
    const { shots, anchors } = stillBeingWritten(now, design.plan)
    // 有镜头了、这一刻又没有新的在写：回到平常的样子，助手还在说话不算在写。
    if (!shots.length && !anchors.length && design.plan.shots.length && !isUntouchedStarterPlan(design.plan)) return null
    return {
      starting: isUntouchedStarterPlan(design.plan),
      shots,
      ...(now.aspectRatio ? { aspectRatio: now.aspectRatio } : {}),
      cards: deriveAnchorCardRuntimes({ plan: { ...design.plan, anchors: [...anchors], shots: [] }, designId: design.id, nodes: [] }),
    }
  }, [design, now])
}
