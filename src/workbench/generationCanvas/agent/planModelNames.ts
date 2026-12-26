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

type Ref = { modelKey?: string; modelVendor?: string; modeId?: string }
const identityOf = (ref: Ref) => JSON.stringify([ref.modelKey ?? '', ref.modelVendor ?? ''])
const refs = (value?: StoryboardPlan): Ref[] => [...(value?.anchors ?? []), ...(value?.shots ?? []), ...(value?.shots.map((shot) => shot.keyframe) ?? [])]
  .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref?.modelKey))

/**
 * Agent 新写进方案的模型名换成目录里的标准身份；认不出的整份退回（字段位置 + 可选的几个）。
 * 原稿里已有的（用户选过、现在停用了）照旧留着。
 *
 * 查目录要等，换名字不用等：这里先把目录查回来，交出一个当场换的函数，落盘那一下拿最新那份方案去换。
 * 「查完再整份写回」会把等待期间他改的字冲掉。`plan` = 按等待前那份算出来的结果，只用来判断要不要查目录。
 */
export async function planModelNameResolver(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<<P extends StoryboardPlan>(next: P, latest?: StoryboardPlan) => P> {
  const before = refs(previous).map(identityOf)
  const models = refs(plan).every((ref) => before.includes(identityOf(ref))) ? [] : await listAvailableModelsForAgent()
  return (next, latest) => withCatalogNames(next, new Set([...before, ...refs(latest).map(identityOf)]), models)
}

export async function resolvePlanModelNames(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<StoryboardPlan> {
  return (await planModelNameResolver(plan, previous))(plan)
}

function withCatalogNames<P extends StoryboardPlan>(plan: P, kept: ReadonlySet<string>, models: Awaited<ReturnType<typeof listAvailableModelsForAgent>>): P {
  if (refs(plan).every((ref) => kept.has(identityOf(ref)))) return plan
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
