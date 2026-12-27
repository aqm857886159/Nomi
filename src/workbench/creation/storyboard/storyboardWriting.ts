// 助手此刻正往哪份分镜里写、已经写出了什么。
//
// 只从对话投影现算：工具参数是一段段流出来的，写到哪算到哪。这里的镜头和参考卡**还不是方案**——不进 store、
// 不存盘、不能改也不能生成；落地那一刻正本里有了，这里的就不再画（`stillBeingWritten`）。
import React from 'react'
import type { LanePart, LaneProjection } from '../../../../electron/shared/agentLane/laneContracts'
import { laneToolMetaOf } from '../../../../electron/shared/agentLane/laneContracts'
import { storyboardAskOf, type StoryboardAsk } from '../../../../electron/shared/agentCapabilities/generationInvocationContext'
import { isCurrentShotWrite } from '../../../../electron/shared/agentCapabilities/isShotWrite'
import { MalformedJsonArgumentError, modelArgumentTolerance } from '../../../../electron/shared/agentCapabilities/modelArgumentTolerance'
import { isUntouchedStarterPlan, type PlanAnchor, type PlanShot, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { ANCHOR_KINDS, defaultCarrierForKind } from '../../generationCanvas/agent/storyboardPlanEdits'
import { laneClient } from '../../ai/lane/laneClient'
import type { StoryboardDesign } from '../../workbenchTypes'
import { deriveAnchorCardRuntimes, type AnchorCardRuntime } from './exec/storyboardRowStatus'

export type StoryboardWriting = StoryboardAsk & Readonly<{
  /** 他说这句话时看着的那篇原稿。 */
  documentId: string
  /** 写进哪一份；缺席 = 新的一份（等着的起手式）。 */
  designId?: string
  /** 写了一半的。写完落进方案的不在里面。 */
  anchors: readonly PlanAnchor[]
  shots: readonly PlanShot[]
  /** 这批镜头的画幅，他先写画幅再写镜头。 */
  aspectRatio?: string
}>

const tolerate = modelArgumentTolerance({ arrayFields: ['shots', 'anchors'] })

/** 一半的参数也读得出来多少算多少；坏在半截的 JSON 文本当作「还没有」。 */
function argumentsOf(rawInput: unknown): Record<string, unknown> {
  try {
    return tolerate(rawInput)
  } catch (error) {
    if (error instanceof MalformedJsonArgumentError) return {}
    throw error
  }
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const recordsOf = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object') : [])

function writtenShots(args: Record<string, unknown>): PlanShot[] {
  return recordsOf(args.shots).map((shot, at) => ({
    index: at + 1,
    durationSec: Number(shot.durationSec ?? args.durationSec) || 0,
    anchorIds: [],
    prompt: textOf(shot.prompt),
  }))
}

function writtenAnchors(args: Record<string, unknown>): PlanAnchor[] {
  return recordsOf(args.anchors).flatMap((card, at) => {
    const kind = ANCHOR_KINDS.find((known) => known === card.kind)
    const name = textOf(card.title)
    if (!kind || !name) return []
    const carrier = card.carrier === 'text' || card.carrier === 'visual' ? card.carrier : defaultCarrierForKind(kind)
    return [{ id: `writing-${at}`, kind, name, description: textOf(card.prompt), carrier }]
  })
}

const isUser = (part: LanePart): part is Extract<LanePart, { kind: 'user' }> => part.kind === 'user'

/** 没在写分镜、或这句话不是在创作 / 分镜页说的（没有它要写进去的原稿）→ null。 */
export function storyboardWritingOf(projection: Pick<LaneProjection, 'running' | 'parts'>): StoryboardWriting | null {
  if (!projection.running) return null
  const { parts } = projection
  const from = parts.map(isUser).lastIndexOf(true)
  const said = parts[from]
  if (!said || !isUser(said) || !said.storyboardTarget) return null
  const writes = parts.slice(from + 1).filter((part) => part.kind === 'tool' && isCurrentShotWrite(part.toolCall.name ?? part.toolCall.title))
  if (writes.length === 0) return null
  let designId: string | undefined
  const anchors: PlanAnchor[] = []
  const shots: PlanShot[] = []
  let aspectRatio: string | undefined
  for (const part of writes) {
    if (part.kind !== 'tool') continue
    const { toolCall } = part
    if (toolCall.status === 'failed') continue
    if (toolCall.status === 'completed') {
      designId = laneToolMetaOf(toolCall)?.nextAction?.operationId ?? designId
      continue
    }
    const args = argumentsOf(toolCall.rawInput)
    // 写进哪份排在参数最后，流出来的半截编号不算数。
    const named = textOf(args.operationId)
    if (named === 'new') designId = undefined
    else if (said.storyboardTarget.plans.some((plan) => plan.id === named)) designId = named
    anchors.push(...writtenAnchors(args))
    const written = writtenShots(args)
    shots.push(...written)
    if (written.length && textOf(args.aspectRatio)) aspectRatio = textOf(args.aspectRatio)
  }
  const { storyboardTarget: target } = said
  return {
    ...storyboardAskOf(target),
    documentId: target.sourceDocumentId,
    ...(designId ? { designId } : {}),
    anchors,
    shots,
    ...(aspectRatio ? { aspectRatio } : {}),
  }
}

/** 写了一半、正本里还没有的那些。落地的一瞬对话还说「在写」，正本已经有了——不画两遍。 */
export function stillBeingWritten(writing: StoryboardWriting, plan: StoryboardPlan): Pick<StoryboardWriting, 'anchors' | 'shots'> {
  const names = new Set(plan.anchors.map((anchor) => anchor.name))
  const prompts = new Set(plan.shots.map((shot) => shot.prompt).filter(Boolean))
  const landed = isUntouchedStarterPlan(plan) ? 0 : plan.shots.length
  return {
    anchors: writing.anchors.filter((anchor) => !names.has(anchor.name)),
    shots: writing.shots.filter((shot) => !prompts.has(shot.prompt)).map((shot, at) => ({ ...shot, index: landed + at + 1 })),
  }
}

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

/** 读它的组件跟着对话一起变。`of` 从这份里挑要的那一点；没在写时一直是 null。 */
export function useStoryboardWriting(of: (now: StoryboardWriting) => boolean): StoryboardWriting | null {
  const read = (): StoryboardWriting | null => {
    const now = storyboardWritingNow()
    return now && of(now) ? now : null
  }
  return React.useSyncExternalStore(laneClient.subscribe, read, read)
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
  const now = useStoryboardWriting((write) => write.documentId === design?.documentId
    && (write.designId ? write.designId === design.id : isUntouchedStarterPlan(design.plan)))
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
