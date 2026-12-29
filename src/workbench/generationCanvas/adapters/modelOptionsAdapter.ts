import React from 'react'
import { getCatalogStoreState, peekCatalogModelOptions, preloadModelOptions } from '../../../config/modelCatalogCache'
import {
  deriveModelCatalogStatus,
  findModelOptionByIdentifier as findCatalogModelOptionByIdentifier,
  useModelOptions,
  useModelOptionsState,
  type ModelOptionsState,
} from '../../../config/useModelOptions'
import type { ModelOption, NodeKind } from '../../../config/models'
import type { ProfileKind } from '../../api/modelCatalogApi'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { getGenerationNodeCatalogKind } from '../model/generationNodeKinds'
import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { pinnedCatalogSelection, resolveTaskKind } from '../runner/catalogTaskResolve'
import { nodeSelectedModelAddress } from '../nodes/controls/parameterControlModel'

export function findModelOptionByIdentifier(
  options: readonly ModelOption[],
  value: string | null | undefined,
  vendor?: string | null | undefined,
): ModelOption | null {
  return findCatalogModelOptionByIdentifier(options, value, vendor)
}

/** @internal 只给测试用 */
export function useGenerationModelOptions(kind: GenerationNodeKind, requiredMode?: ProfileKind): ModelOption[] {
  return useModelOptions(toCatalogNodeKind(kind, requiredMode), requiredMode)
}

export function useGenerationModelOptionsState(kind: GenerationNodeKind, requiredMode?: ProfileKind): ModelOptionsState {
  return useModelOptionsState(toCatalogNodeKind(kind, requiredMode), requiredMode)
}

/**
 * 声音卡的模型菜单：出声音的在前，把声音转成文字的在最后、行名写明。两种都要列，因为一张声音卡做哪件事由选的模型定，没有别处可换。
 * `options` 是这张卡现在做的那一种（自动选、失败换模型都只在它里面挑）；它一个都没有时不拿另一种顶，那时该说的是「还没接供应商」。
 * 别的卡原样。
 */
export function useModelMenuOptions(kind: GenerationNodeKind, requiredMode: ProfileKind, options: readonly ModelOption[]): readonly ModelOption[] {
  const isAudio = getGenerationNodeCatalogKind(kind) === 'audio'
  const transcribing = requiredMode === 'transcribe'
  const other = useGenerationModelOptionsState(kind, isAudio ? (transcribing ? 'text_to_audio' : 'transcribe') : requiredMode).options
  return React.useMemo(() => {
    if (!isAudio || options.length === 0) return options
    const [sound, transcription] = transcribing ? [other, options] : [options, other]
    const listed = (row: ModelOption) => sound.some((item) => item.vendor === row.vendor && item.modelKey === row.modelKey)
    return [...sound, ...transcription.filter((row) => !listed(row)).map((row) => ({ ...row, transcribes: true as const }))]
  }, [isAudio, options, other, transcribing])
}

/** 同一份清单，等它载入完一次取回（没有挂着界面、要当场定模型的那一方用）。 */
export function loadGenerationModelOptions(kind: GenerationNodeKind, requiredMode: ProfileKind): Promise<ModelOption[]> {
  return preloadModelOptions(toCatalogNodeKind(kind, requiredMode), requiredMode)
}

export function deriveGenerationModelCatalogStatus(kind: GenerationNodeKind, state: ModelOptionsState) {
  if (state.status) {
    return { status: state.status, message: state.statusMessage }
  }
  return deriveModelCatalogStatus({
    kind: toCatalogNodeKind(kind),
    options: state.options,
    health: state.health,
    error: state.error,
    healthError: state.healthError,
    loading: state.loading,
  })
}

function toCatalogNodeKind(kind: GenerationNodeKind, requiredMode?: ProfileKind): NodeKind {
  if (requiredMode === 'image_edit') return 'imageEdit'
  return getGenerationNodeCatalogKind(kind)
}

export function requiredModeForGenerationNode(
  node: GenerationCanvasNode,
  context: { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] } = {},
): ProfileKind {
  try {
    return resolveTaskKind(node, resolveGenerationReferences(node, context)) as ProfileKind
  } catch {
    const kind = getGenerationNodeCatalogKind(node.kind)
    if (kind === 'image') return 'text_to_image'
    if (kind === 'video') return 'text_to_video'
    if (kind === 'audio') return 'text_to_audio'
    if (kind === 'model3d') return 'text_to_3d'
    return 'chat'
  }
}

/**
 * 此刻这个节点的生成框拿到的那份模型清单——**同步**读目录缓存（没载入 → null，不触发请求）。
 * 取法和生成框（NodeGenerationComposer 的 `useGenerationModelOptionsState(node.kind, requiredMode)`）是同一个：
 * 按节点**当前生成方式**取（接了参考就是图生视频），不是按种类的默认方式。只发布「图生视频」的模型
 * （Runway Gen-4 Turbo、Vidu Q3）只在图生视频那份清单里，按默认方式（文生视频）取会找不到它。
 */
export function peekGenerationNodeModelOptions(
  node: GenerationCanvasNode,
  context: { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] },
): ModelOption[] | null {
  const requiredMode = requiredModeForGenerationNode(node, context)
  return peekCatalogModelOptions(toCatalogNodeKind(node.kind, requiredMode), requiredMode)
}

/**
 * 目录已载入时，这个节点有没有可用的已连接模型（约价与生成可用性守卫共用同一份真值）：
 * - 目录未载入（`null`）→ 不误判（返回 `true`，交由目录加载态或运行时校验）；
 * - 当前类型下无任何已连接可用模型（`[]`）→ `false`；
 * - 节点记录了具体 `modelKey`，但它不在当前可用模型清单中（断连 / 下架）→ `false`。
 */
export function hasUsableModelForGenerationNode(
  node: GenerationCanvasNode,
  context: { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] } = {},
): boolean {
  const options = peekGenerationNodeModelOptions(node, context)
  if (options === null) return true
  if (options.length === 0) return false
  const { vendorKey, modelKey } = nodeSelectedModelAddress(node.meta || {})
  return !modelKey || Boolean(findModelOptionByIdentifier(options, modelKey, vendorKey))
}

/**
 * 画布单镜生成框与控制器是否允许点「生成」：
 * - 现役且已连接可用（`hasUsableModelForGenerationNode` 为真）→ 正常尝试；
 * - 节点存着下架表（`retiredModelFor`）里**登记了接替模型（`successor`）**的已下线模型，且该接替模型此刻就在可用清单里
 *   （与 `pickRetiredSuccessor` 同一口径）→ 渲染层不置灰抢答（与 `retiredRowParity` `renderer: "defer"` 对齐），交由执行侧
 *   `findExecutableModel` 零出站落成 `Model is retired: …` 失败卡 / 下方条，露出「换成 〈后继〉」；
 * - 原连接仍在但同一型号登记成别的类型 → 保留执行前诊断入口，不能据此计价；
 * - 供应商断连、其他缺模型或下架且无接替 → 置灰报 `modelUnavailable` 并指向模型钮。
 */
export function generationNodeModelAttempt(
  node: GenerationCanvasNode,
  context: { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] } = {},
): 'allow' | 'kind-mismatch' | 'unavailable' {
  if (hasUsableModelForGenerationNode(node, context)) return 'allow'
  const { vendorKey, modelKey } = nodeSelectedModelAddress(node.meta || {})
  const retired = retiredModelFor(vendorKey, modelKey)
  if (retired) {
    const successor = retired.successor
    return successor && peekGenerationNodeModelOptions(node, context)?.some(
      (option) => option.vendor === successor.vendorKey && option.modelKey === successor.modelKey,
    ) ? 'allow' : 'unavailable'
  }
  const state = getCatalogStoreState()
  if (!vendorKey || !modelKey || state.status !== 'ready' || !state.data.fullModelsLoaded) return 'unavailable'
  const vendor = state.data.vendors.find((row) => row.key === vendorKey)
  if (!vendor?.enabled) return 'unavailable'
  const selection = pinnedCatalogSelection(state.data.models, vendor, modelKey, getGenerationNodeCatalogKind(node.kind))
  return selection.kindMismatch ? 'kind-mismatch' : 'unavailable'
}

export function canAttemptModelForGenerationNode(
  node: GenerationCanvasNode,
  context: { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] } = {},
): boolean {
  return generationNodeModelAttempt(node, context) !== 'unavailable'
}

