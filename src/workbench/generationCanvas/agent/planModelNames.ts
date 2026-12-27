import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import { MODEL_NAME_CHECK_HINT } from '../../../../electron/shared/generationFailureCopy'
import { plannedNodeIdentity } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { canonicalArchetypeVariantId } from '../../../../electron/shared/modelArchetypes'
import { listAvailableModelsForAgent, type AgentModelEntry } from './availableModels'
import { entryArchetype } from '../../../../electron/shared/canvas/plannedNodeMeta'
import type { PlanModelChoice, StoryboardPlan } from './storyboardPlan'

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

const identityOf = (ref: PlanModelChoice) => JSON.stringify([ref.modelKey ?? '', ref.modelVendor ?? '', ref.variantId ?? ''])
const refs = (value?: StoryboardPlan): PlanModelChoice[] => [...(value?.anchors ?? []), ...(value?.shots ?? []), ...(value?.shots.map((shot) => shot.keyframe) ?? [])]
  .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref?.modelKey || ref?.variantId))

/** 写来的档位换成这个模型自己的那个 id；没有这一档（或没点模型）就退回并列出有哪几档——落地时认不出的档位会按默认档发。 */
export function plannedVariantOrRefuse(models: readonly AgentModelEntry[], choice: PlanModelChoice, field: string): string | undefined {
  if (!choice.variantId) return undefined
  const entry = models.find((model) => model.modelId === choice.modelKey && (!choice.modelVendor || model.vendor === choice.modelVendor))
  const archetype = entry && entryArchetype(entry, { variantId: choice.variantId, modelId: entry.modelId })
  const variantId = archetype ? canonicalArchetypeVariantId(archetype, choice.variantId) : ''
  if (variantId) return variantId
  const allowed = archetype?.variants?.map((variant) => variant.id) ?? []
  const fields = `${field}: ${!choice.modelKey ? 'name the model with it, the default model is still in use.'
    : allowed.length ? `use one of: ${allowed.join(', ')}.` : 'this model has no variants, omit it.'}`
  throw new SurfacePortWireError({ code: 'capability_input_invalid', fields })
}

/**
 * Agent 新写进方案的模型名和档位换成目录里的标准身份；认不出的整份退回（字段位置 + 可选的几个）。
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

function withCatalogNames<P extends StoryboardPlan>(plan: P, kept: ReadonlySet<string>, models: readonly AgentModelEntry[]): P {
  if (refs(plan).every((ref) => kept.has(identityOf(ref)))) return plan
  const named = <T extends PlanModelChoice>(ref: T, path: string): T => {
    // 只写了模型 id、没说哪家，id 本身一字不差：留着「没点名哪家」，发送时按用户的供应商顺序挑。
    if (!ref.modelKey || (!ref.modelVendor && models.some((model) => model.modelId === ref.modelKey))) return ref
    const identity = plannedNameOrRefuse(models, ref.modelKey, ref.modelVendor, `${path}.modelKey`)
    return { ...ref, modelKey: identity.modelKey, modelVendor: identity.vendor, ...(identity.modeId && !ref.modeId ? { modeId: identity.modeId } : {}) }
  }
  const resolved = <T extends PlanModelChoice>(ref: T, path: string): T => {
    if (!(ref.modelKey || ref.variantId) || kept.has(identityOf(ref))) return ref
    const next = named(ref, path)
    return next.variantId ? { ...next, variantId: plannedVariantOrRefuse(models, next, `${path}.variantId`) } : next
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
