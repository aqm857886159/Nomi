import { readGenerationDefaultModelResolver, type GenerationStarterDefault } from '../capabilityCore/generationDefaultModelResolver'
import { GENERATION_DEFAULT_TASK_KINDS } from '../shared/contracts/generationModelDefaultsContract'
import type { LaneDeclaredDefaults, LaneStarterDefault } from './laneModelContext'

const laneModel = ({ providerId, modelId, variantId }: GenerationStarterDefault['short']): LaneStarterDefault['short'] =>
  ({ vendor: providerId, modelId, ...(variantId ? { variantId } : {}) })

/**
 * 交给 Agent 看的「用户声明的默认模型」。
 *
 * 不在这里解释设置：「用户选的 (vendor, model) 此刻是不是真能用」由 `createGenerationDefaultModelResolver` 一处回答——
 * 宿主替 Agent 补默认（`semanticGenerationCandidate`）问的是同一个函数，所以模型被告知的默认，
 * 与宿主没点名时实际补上的默认，永远是同一个模型。
 */
export function readLaneDeclaredDefaults(): LaneDeclaredDefaults {
  const resolve = readGenerationDefaultModelResolver()
  return Object.fromEntries(GENERATION_DEFAULT_TASK_KINDS.flatMap((taskKind) => {
    const declared = resolve(taskKind)
    if (!declared) return []
    const { starter } = declared
    return [[taskKind, {
      vendor: declared.providerId,
      modelId: declared.modelId,
      ...(starter ? { starter: { resolution: starter.resolution, short: laneModel(starter.short), long: starter.long && laneModel(starter.long) } } : {}),
    }]]
  }))
}
