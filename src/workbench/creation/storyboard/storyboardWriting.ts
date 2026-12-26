// 助手此刻正往哪份分镜里写、已经写出了什么。
//
// 只从对话投影现算：工具参数是一段段流出来的，写到哪算到哪。这里的镜头和参考卡**还不是方案**——不进 store、
// 不存盘、不能改也不能生成；落地那一刻正本里有了，这里的就不再画（`stillBeingWritten`）。
import type { LanePart, LaneProjection } from '../../../../electron/shared/agentLane/laneContracts'
import { laneToolMetaOf } from '../../../../electron/shared/agentLane/laneContracts'
import { isCurrentShotWrite } from '../../../../electron/shared/agentCapabilities/isShotWrite'
import { MalformedJsonArgumentError, modelArgumentTolerance } from '../../../../electron/shared/agentCapabilities/modelArgumentTolerance'
import { isUntouchedStarterPlan, type PlanAnchor, type PlanShot, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { ANCHOR_KINDS, defaultCarrierForKind } from '../../generationCanvas/agent/storyboardPlanEdits'

export type StoryboardWriting = Readonly<{
  /** 他那句话。左边跟不跟，一句话只判一次。 */
  turnId: string
  /** 他说这句话时看着的那篇原稿。 */
  documentId: string
  /** 他自己点「拆成镜头」时，那一刻文稿的版本。 */
  askedAt?: number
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
    turnId: target.requestId,
    documentId: target.sourceDocumentId,
    ...(target.openResult ? { askedAt: target.sourceDocumentRevision } : {}),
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
