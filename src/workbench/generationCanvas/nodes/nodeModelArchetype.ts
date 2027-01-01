import { modeTransportFor } from '../../../../electron/shared/videoCapabilities/modeTransport'
import { readModeChannelBody, type VendorMappingsReader } from './controls/useChannelCreateBody'
import type { ModeChannelBody } from './controls/channelModeReach'
import { constrainParameterControls, type ReferenceCounts } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { nodeReferenceCounts } from './controls/nodeCrossFieldConstraints'
// NodeParameterControls 的模型/档案派生纯函数。
// 从 NodeParameterControls.tsx 抽出，供组件、InlineParameterBar、useNodeModelAutoSelect 共用（单一来源）。
import type { ModelOption } from '../../../config/models'
import { DEFAULT_SOUND_MODEL_KEY } from '../../../config/autoGenerationModel'
import { parseModelParameterControls } from '../../../config/modelCatalogMeta'
import {
  type DynamicModelControl,
  buildDynamicControls,
  buildEffectiveImageCatalogConfig,
  buildEffectiveVideoCatalogConfig,
} from './controls/parameterControlModel'
import { resolveModelArchetype, variantRecordedInMeta, type ArchetypeVariantPick } from '../../../../electron/shared/modelArchetypes'
import {
  archetypeModeById,
  archetypeModeParams,
  effectiveArchetypeMode,
  type ModeGraph,
} from './controls/archetypeMeta'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { isModelRecentlyAiling } from '../runner/modelHealthMemory'
import { usesExplicitParameterReferenceDeclarations } from '../model/parameterReferenceSlots'

export function chooseDefaultModelOption(
  options: readonly ModelOption[],
  isImageLike: boolean,
  isVideoLike: boolean,
): ModelOption | undefined {
  void isImageLike
  void isVideoLike
  // 优先选「认得的模型」（有内置档案 = 带真实模板参数，徽标「模板」）作默认，
  // 而不是盲取 options[0]。否则目录里排第一的可能是用户自接入、未识别的「通用」模型
  // （如 gemini-omni-video），图片节点一打开默认就是它、看不到 Seedream/nano-banana 等
  //真正的图片模型，给人「选不到图片模型」的错觉（修①，根因：默认选择没挑「好」的）。
  // 同时跳过「图生图/编辑」类（空节点默认它 = 没参考图就不能生成，生成钮一直灰）——
  // 新建空节点该默认到「文生图/文生视频」这类无需参考就能直接生成的模型。
  const needsReference = (option: ModelOption): boolean =>
    /image-to-image|img2img|i2i|image2video|edit|inpaint/i.test(
      `${option.value} ${option.modelKey || ''} ${option.modelAlias || ''}`,
    )
  const recognized = options.filter((option) => Boolean(resolveArchetypeForOption(option, { variantId: undefined, modelId: option.modelKey })))
  const runnable = recognized.filter((option) => !needsReference(option))
  // 健康避让（modelHealthMemory）：近 24h 连败 ≥2 的模型让出「自动默认」位——上游挂掉的模型
  // 不再霸占默认让新节点必死（2026-07-29 批量体检根治）。只影响自动默认（手动选择不拦）；
  // 全部候选都在避让期 → 回退原序，绝不空选。
  const healthy = runnable.filter((option) => !isModelRecentlyAiling({ modelKey: option.modelKey || option.value, vendor: option.vendor }))
  // 声音清单按接入先后排，第一个可能是只做音乐的；能念台词的那个写明在前（图片 / 视频有自己的梯队，这个名字只在声音清单里有）。
  return (
    healthy.find((option) => option.modelKey === DEFAULT_SOUND_MODEL_KEY) ||
    healthy[0] ||
    runnable[0] ||
    recognized[0] ||
    options[0]
  )
}

/** 目录行的档案：档必传（节点上的用 variantRecordedInMeta(node.meta, …)，只问身份 / 方式的给具体一档）。 */
export function resolveArchetypeForOption(option: ModelOption | null, variant: ArchetypeVariantPick) {
  return resolveModelArchetype({
    modelKey: option?.modelKey,
    modelAlias: option?.modelAlias,
    vendorKey: option?.vendor,
    meta: option?.meta,
    ...(option?.modelNameSource ? { modelNameSource: option.modelNameSource } : {}),
  }, { variant })
}

/**
 * 算参数要按哪种方式：节点在画布上（连线也是输入）就给出节点和画布；不给只按 meta 里节点自己的上传算。
 * 分镜行 / 参考卡还没落到画布、没有输入可算，参数按方案里写明的方式（`plannedModeId`）；落地后由画布按输入现算。
 */
export type RenderedControlsContext =
  | { node: Pick<GenerationCanvasNode, 'id' | 'meta' | 'kind'>; graph: ModeGraph; channel?: ModeChannelBody }
  | { plannedModeId: string | undefined; readMappings?: VendorMappingsReader; counts?: ReferenceCounts }

/** 画布数连线，分镜用本次画面和参考的落槽计数。看不到输入时不按槽收窄。 */
function renderedReferenceCounts(context: RenderedControlsContext | undefined): ReferenceCounts | undefined {
  if (!context || !('graph' in context)) return context?.counts
  const node = context.graph.nodes.find((candidate) => candidate.id === context.node.id)
  return node ? nodeReferenceCounts(node, [...context.graph.nodes], [...context.graph.edges]) : undefined
}

/** 当前画布上下文里节点实际生效的档案方式（与 resolveRenderedControls 同一判据）；认不出档案 → null。 */
export function resolveRenderedMode(
  option: ModelOption | null,
  meta: Record<string, unknown>,
  isVideoLike: boolean,
  context?: RenderedControlsContext,
) {
  const specialized = resolveArchetypeForOption(option, variantRecordedInMeta(meta, meta.modelKey))
  if (!specialized) return null
  return context && 'plannedModeId' in context
    ? archetypeModeById(specialized, context.plannedModeId)
    : effectiveArchetypeMode(specialized, context?.node ?? { id: '', meta, kind: isVideoLike ? 'video' : 'image' }, context?.graph ?? { nodes: [], edges: [] }).mode
}

/**
 * 底部参数行要渲染的控件 —— 认得档案的模型用**这次按输入现算出的方式**的标量参数（随模式变，如 HappyHorse
 * i2v 无比例）；认不出的走现有 flat catalog 解析。hook 与组件共用此函数，保证「算宽度」与「实际渲染」
 * 一致（单一来源）。
 */
export function resolveRenderedControls(
  option: ModelOption | null,
  meta: Record<string, unknown>,
  isImageLike: boolean,
  isVideoLike: boolean,
  context?: RenderedControlsContext,
): DynamicModelControl[] {
  // 按节点记着的那一档收窄（如 Seedance fast 的 resolution 仅 480/720）：入口给的就是收窄好的。
  const specialized = resolveArchetypeForOption(option, variantRecordedInMeta(meta, meta.modelKey))
  if (specialized) {
    const mode = context && 'plannedModeId' in context
      ? archetypeModeById(specialized, context.plannedModeId)
      : effectiveArchetypeMode(specialized, context?.node ?? { id: '', meta, kind: isVideoLike ? 'video' : 'image' }, context?.graph ?? { nodes: [], edges: [] }).mode
    // 画布已取过这条线缆，分镜按计划方式查同一个映射。无证据不收窄，也不回写旧参数。
    const channel = context && 'plannedModeId' in context
      ? isImageLike && context.readMappings
        ? readModeChannelBody(option?.vendor ?? '', option?.value ?? '',
            modeTransportFor(mode, specialized, option?.vendor) ?? '', mode.id, context.readMappings)
        : undefined
      : context?.channel
    return localizeDynamicControls(
      buildDynamicControls({
        parameterControls: constrainParameterControls(archetypeModeParams(mode), meta, renderedReferenceCounts(context), channel?.allowOption),
        imageCatalogConfig: null,
        videoCatalogConfig: null,
        isImageLike,
        isVideoLike,
      }),
    )
  }
  return localizeDynamicControls(
    buildDynamicControls({
      parameterControls: parseModelParameterControls(option?.meta),
      imageCatalogConfig: buildEffectiveImageCatalogConfig(option?.meta),
      videoCatalogConfig: buildEffectiveVideoCatalogConfig(option?.meta),
      isImageLike,
      isVideoLike,
      explicitMediaParametersOnly: usesExplicitParameterReferenceDeclarations(option?.meta, option?.vendor),
    }),
  )
}

function localizeDynamicControls(controls: DynamicModelControl[]): DynamicModelControl[] {
  return controls.map((control): DynamicModelControl => {
    if ('type' in control) {
      return {
        ...control,
        label: translateModelDisplayText(control.label),
        ...(control.placeholder ? { placeholder: translateModelDisplayText(control.placeholder) } : {}),
        options: control.options.map((option) => ({
          ...option,
          label: translateModelDisplayText(option.label),
        })),
      }
    }
    return {
      ...control,
      label: translateModelDisplayText(control.label),
      options: control.options.map((option) =>
        typeof option === 'string'
          ? translateModelDisplayText(option)
          : { ...option, label: translateModelDisplayText(option.label) },
      ),
    }
  })
}
