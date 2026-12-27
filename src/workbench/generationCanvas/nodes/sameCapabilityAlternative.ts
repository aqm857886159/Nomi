import { voiceSuccessorFor, type SeedAudioVoice } from '../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'
import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import type { ModelOption } from '../../../config/models'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import { isDedicatedUpscaleModelOption } from '../quickActions/deriveFromNode'
import { nodeSelectedModelAddress } from './controls/parameterControlModel'

/**
 * 同能力里此刻可用的另一个模型（纯函数；`useSameCapabilityAlternative` 用它）。
 * `options` 是节点模型下拉那一份清单（同种类、同请求类型、已只剩可用的，按偏好 / 健康排好）；取第一个不是当前模型、
 * 且「是不是放大模型」与当前一致的——放大只换放大，普通改图不拿放大模型顶。
 */
export function pickSameCapabilityAlternative(
  options: readonly ModelOption[],
  current: { modelKey?: string | null; vendorKey?: string | null },
): ModelOption | null {
  const currentOption = current.modelKey ? findModelOptionByIdentifier(options, current.modelKey, current.vendorKey ?? undefined) : null
  const wantsUpscale = Boolean(currentOption && isDedicatedUpscaleModelOption(currentOption))
  return options.find((candidate) => candidate !== currentOption
    && !(candidate.modelKey === current.modelKey && candidate.vendor === current.vendorKey)
    && isDedicatedUpscaleModelOption(candidate) === wantsUpscale) ?? null
}

/**
 * 节点记着的模型已下架（下架表 `electron/shared/modelRetirement.ts`）且登记了后继时，失败卡「换成 〈后继〉」换成谁。
 * 只认下架表写明的那一个后继，且它此刻在这份清单里（同种类、同请求类型、可用）——不在就返回 null，失败卡维持「换个模型」，
 * 不拿「同能力第一个」去顶（那是上游临时不可用那一类的规矩）。
 */
export function pickRetiredSuccessor(
  options: readonly ModelOption[],
  current: { modelKey?: string | null; vendorKey?: string | null },
): ModelOption | null {
  const successor = retiredModelFor(current.vendorKey, current.modelKey)?.successor
  if (!successor) return null
  return options.find((candidate) => candidate.vendor === successor.vendorKey && candidate.modelKey === successor.modelKey) ?? null
}

/** 停掉的配音卡换过去是哪个嗓子（失败卡先说清楚再让人点）；不是配音 → null。 */
export function retiredVoiceSuccessor(meta: Record<string, unknown> | undefined): SeedAudioVoice | null {
  const { vendorKey, modelKey } = nodeSelectedModelAddress(meta ?? {})
  const voices = retiredModelFor(vendorKey, modelKey)?.voiceSuccessors
  return voices ? voiceSuccessorFor(voices, meta?.voice) : null
}
