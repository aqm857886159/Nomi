import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import { MODEL_NAME_CHECK_HINT } from '../../../../electron/shared/generationFailureCopy'
import { plannedNodeIdentity } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { listAvailableModelsForAgent } from './availableModels'
import type { StoryboardPlan } from './storyboardPlan'

/** 认名字（`plannedNodeIdentity`），认不出的按端口放行的拒绝退回：只带字段位置和目录里的名字，不回放对方写来的字。 */
export function plannedNameOrRefuse(models: Parameters<typeof plannedNodeIdentity>[0], model: string, vendor: string | undefined, field: string) {
  try {
    return plannedNodeIdentity(models, model, vendor)
  } catch (error) {
    const allowed = (error as { details?: { allowedValues?: readonly string[] } }).details?.allowedValues ?? []
    const fields = `${field}: unknown model name. ${allowed.length
      ? `Use one of: ${allowed.join(', ')}.` : `${MODEL_NAME_CHECK_HINT.en}.`}`
    throw new SurfacePortWireError({ code: 'capability_input_invalid', fields })
  }
}

/**
 * Agent 新写进方案的模型名换成目录里的标准身份；认不出的整份退回（字段位置 + 可选的几个）。
 * 原稿里已有的（用户选过、现在停用了）照旧留着。
 */
export async function resolvePlanModelNames(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<StoryboardPlan> {
  type Ref = { modelKey?: string; modelVendor?: string; modeId?: string }
  const identityOf = (ref: Ref) => JSON.stringify([ref.modelKey ?? '', ref.modelVendor ?? ''])
  const refs = (value?: StoryboardPlan): Ref[] => [...(value?.anchors ?? []), ...(value?.shots ?? []), ...(value?.shots.map((shot) => shot.keyframe) ?? [])]
    .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref?.modelKey))
  const kept = new Set(refs(previous).map(identityOf))
  if (refs(plan).every((ref) => kept.has(identityOf(ref)))) return plan
  const models = await listAvailableModelsForAgent()
  const resolved = <T extends Ref>(ref: T, path: string): T => {
    if (!ref.modelKey || kept.has(identityOf(ref))) return ref
    // 只写了模型 id、没说哪家，id 本身一字不差：留着「没点名哪家」，发送时按用户的供应商顺序挑。
    if (!ref.modelVendor && models.some((model) => model.modelId === ref.modelKey)) return ref
    const identity = plannedNameOrRefuse(models, ref.modelKey, ref.modelVendor, `${path}.modelKey`)
    return { ...ref, modelKey: identity.modelKey, modelVendor: identity.vendor, ...(identity.modeId && !ref.modeId ? { modeId: identity.modeId } : {}) }
  }
  return {
    ...plan,
    anchors: plan.anchors.map((anchor, index) => resolved(anchor, `anchors.${index}`)),
    shots: plan.shots.map((shot, index) => {
      const next = resolved(shot, `shots.${index}`)
      return shot.keyframe ? { ...next, keyframe: resolved(shot.keyframe, `shots.${index}.keyframe`) } : next
    }),
  }
}
