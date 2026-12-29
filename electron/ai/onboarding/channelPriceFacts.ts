import type { PriceUnknownReason } from '../../shared/contracts/vendorPricePreview'
import { SEEDREAM_55_4K_SIZES, SEEDREAM_55_MODEL } from '../../shared/imageCapabilities/seedream55WireFacts'
import { FLUX_3_VIDEO_SAMPLE_ARCHETYPE } from '../../shared/videoCapabilities/flux3VideoSample'
import { GEMINI_OMNI_12_FLASH_ARCHETYPE, GEMINI_OMNI_12_FLASH_EXT_ARCHETYPE } from '../../shared/videoCapabilities/geminiOmni12'
import { KLING_4_ARCHETYPE } from '../../shared/videoCapabilities/kling4'
import { FLUX_3_VIDEO_ARCHETYPE, MUSE_VIDEO_EXT_ARCHETYPE } from '../../shared/videoCapabilities/museFluxVideo'

// 只解释渠道已核过的请求形状。价格仍从选中连接的价目读取，不在这里渲染或计费。
const APIMART = 'apimart'
const exact4K = new Set(SEEDREAM_55_4K_SIZES.values())
const fluxParams = FLUX_3_VIDEO_ARCHETYPE.modes[0]?.params

export function isOmni12(modelId: string) {
  return modelId === GEMINI_OMNI_12_FLASH_ARCHETYPE.id || modelId === GEMINI_OMNI_12_FLASH_EXT_ARCHETYPE.id
}

// FLUX 样片有独立档，保留子行的 draft / draft_from_task_id，再由原变换归一到父行。
export function videoPriceTemplate(builtinVendor: string, modelKey: string) {
  const keepSample = builtinVendor === APIMART && modelKey === FLUX_3_VIDEO_SAMPLE_ARCHETYPE.id
  return { keepSample, requiresPrompt: keepSample || (builtinVendor === APIMART && modelKey === FLUX_3_VIDEO_ARCHETYPE.id) }
}

export function resolutionFromPriceSize(builtinVendor: string | undefined, modelId: string, size: unknown) {
  return builtinVendor === APIMART && modelId === SEEDREAM_55_MODEL && typeof size === 'string' && exact4K.has(size)
    ? '4K' : undefined
}

export function videoPriceInput(
  builtinVendor: string | undefined, modelId: string, body: Readonly<Record<string, unknown>>,
  input: { rendered: boolean; fromTask: boolean; videoInput: boolean; videoUrls: boolean },
): { reason: PriceUnknownReason } | { draft: boolean; defaultSafety: boolean } {
  const omni = builtinVendor === APIMART && isOmni12(modelId)
  // 编辑继承源片时长。仅 Omni 的续写任务能按新增秒数估算，其他渠道和 Muse 均不套用。
  if (omni && body.nsfw_check === true) return { reason: 'not-listed' }
  if (omni && (!input.rendered || body.omni_reference_task_type === 'edit')) return { reason: 'auto-param' }
  if (input.fromTask && (!omni || body.omni_reference_task_type !== 'extend')) return { reason: 'not-listed' }
  if (builtinVendor === APIMART && modelId === MUSE_VIDEO_EXT_ARCHETYPE.id && body.duration === 'auto') return { reason: 'auto-param' }
  // 可灵编辑和视频参考还要计输入秒数和输入档，普通输出档不能代替。
  if (builtinVendor === APIMART && modelId === KLING_4_ARCHETYPE.id) {
    if (body.omni_reference_task_type === 'edit' && body.duration == null) return { reason: 'auto-param' }
    if (body.omni_reference_task_type === 'edit' || (body.omni_reference_task_type === 'reference' && input.videoUrls)) {
      return { reason: 'not-listed' }
    }
  }
  const flux = builtinVendor === APIMART && modelId === FLUX_3_VIDEO_ARCHETYPE.id
  if (flux && (body.mode === 'v2v') !== input.videoInput) return { reason: 'not-listed' }
  return {
    draft: flux && body.draft === true,
    defaultSafety: flux && body.safety_tolerance === fluxParams?.find(param => param.key === 'safety_tolerance')?.defaultValue,
  }
}

// undefined 走常规档；匹配后缺档必须拒报，不能回退到快照首键 draft 或普通生成价。
export function channelVideoTier(
  builtinVendor: string, modelId: string, draft: boolean, resolution: string | undefined, defaultResolution?: string,
): { base: string; requireVideoRate: boolean } | null | undefined {
  if (builtinVendor !== APIMART || modelId !== FLUX_3_VIDEO_ARCHETYPE.id) return undefined
  if (draft) {
    if (resolution && resolution !== FLUX_3_VIDEO_ARCHETYPE.sampleMode?.draftResolution) return null
    return { base: 'draft', requireVideoRate: true }
  }
  const param = fluxParams?.find(item => item.key === 'resolution')
  const base = resolution ?? defaultResolution ?? param?.defaultValue
  if (typeof base !== 'string' || !param?.options.some(option => option.value === base)) return null
  return { base, requireVideoRate: true }
}
