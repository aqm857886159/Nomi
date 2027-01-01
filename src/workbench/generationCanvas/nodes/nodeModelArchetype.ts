import { modeTransportFor } from '../../../../electron/shared/videoCapabilities/modeTransport'
import { readModeChannelBody, type VendorMappingsReader } from './controls/useChannelCreateBody'
import type { ModeChannelBody } from './controls/channelModeReach'
import { constrainParameterControls, type ReferenceCounts } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { nodeReferenceCounts } from './controls/nodeCrossFieldConstraints'
// NodeParameterControls 的模型/档案派生纯函数。
// 从 NodeParameterControls.tsx 抽出，供组件、InlineParameterBar、useNodeModelAutoSelect 共用（单一来源）。
import type { ModelOption } from '../../../config/models'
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
import { usesExplicitParameterReferenceDeclarations } from '../model/parameterReferenceSlots'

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
