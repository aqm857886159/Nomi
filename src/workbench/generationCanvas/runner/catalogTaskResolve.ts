import type { ProjectBinding } from '../../../../electron/shared/projectBinding'
import i18n from '../../../i18n'
import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import {
  type BillingModelKind,
  type ModelCatalogModelDto,
  type ModelCatalogVendorDto,
  listWorkbenchModelCatalogModels,
  listWorkbenchModelCatalogVendors,
} from '../../api/modelCatalogApi'
import {
  type FetchWorkbenchTaskResultRequestDto,
  type TaskKind,
  type TaskProjectIdentity,
  type TaskRequestDto,
  type TaskResultDto,
} from '../../api/taskApi'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeRunAttempt } from '../model/generationCanvasTypes'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import type { GenerationProgressPhase } from '../../observability/narrate'
import {
  getGenerationNodeCatalogKind,
  getGenerationNodeExecutionKind,
  isVideoLikeGenerationNodeKind,
} from '../model/generationNodeKinds'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import {
  modeTransportFor,
  parseCustomCapabilityContract,
  replaceCustomCapabilityContractMeta,
  resolveModelArchetype,
  variantRecordedInMeta,
} from '../../../../electron/shared/modelArchetypes'
import { carryHumanModePreference, sendArchetypeMode } from '../nodes/controls/archetypeMeta'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import { resolveComfyWorkflowTaskKind } from '../../../../electron/catalog/comfyuiWorkflowTaskContract'
import { readParameterReferenceContract } from '../../../../electron/shared/contracts/parameterReferenceContract'
import { resolveUsableModelForNode } from './usableVendorModel'
import type { MediaDimensions } from '../nodes/nodeSizing'

export type CatalogTaskActionOptions = {
  /** Intrinsic source dimensions discovered while localizing a media result. */
  onMediaDimensions?: (dimensions: MediaDimensions) => void
  references?: Partial<ResolvedGenerationReferences>
  /** Re-resolve declared inputs against the freshly selected catalog model, without persisting URLs. */
  referenceContext?: { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] }
  /** Optional bounded QA retry instruction appended to the model prompt for this one run. */
  promptSuffix?: string
  /** 出高清：这一次只带样片号和目标清晰度（buildCatalogTaskRequest 的出高清那一支）。缺省 = 普通发送。 */
  sampleFinal?: { draftTaskId: string; resolution: string }
  /**
   * 单镜 Run 路（发动机收敛第一刀）：交 / 查都经主进程这一次运行的单镜 Run——要花钱的节点一律走它（单节点 ↑ 的批准是这一下点击，
   * 批量的批准是那张卡）。缺省 = 文本路。由控制器按节点定（`generationNodeLedger`）。
   */
  canvasRun?: { runRecordId: string; resendDecisionId?: string }
  /** 提交幂等键（= node run.id）：随 request.extras 下到主进程，让同一次意图提交 at-most-once（不二次下单）。 */
  idempotencyKey?: string
  runTask?: (vendor: string, request: TaskRequestDto, projectId: TaskProjectIdentity) => Promise<TaskResultDto>
  listCatalogModels?: (params: { kind?: BillingModelKind; enabled?: boolean; vendorKey?: string }) => Promise<ModelCatalogModelDto[]>
  listCatalogVendors?: () => Promise<ModelCatalogVendorDto[]>
  fetchTaskResult?: (payload: FetchWorkbenchTaskResultRequestDto) => Promise<{ vendor: string; result: TaskResultDto }>
  pollIntervalMs?: number
  pollTimeoutMs?: number
  /** 轮询抖动的随机源（默认 Math.random）。只为让抖动可直测，产品代码不传。 */
  pollRandom?: () => number
  /** S2 进度报告:catalog 任务各阶段回报(phase 经 narrate 翻成人话,治 bug② 卡 30 秒像死了)。 */
  onProgress?: (progress: { phase: GenerationProgressPhase; message: string; percent?: number; taskId?: string }) => void
  /** 文本任务逐 token 回调。仅文本 kind 生效;文本 kind 一律走流式通道,这里只决定增量给不给调用方看。 */
  onTextDelta?: (delta: string) => void
  /** 测试注入:替换流式文本执行(默认 runWorkbenchTextTaskStream),避免触网/desktop runtime。 */
  runTextStream?: (
    vendor: string,
    request: TaskRequestDto,
    projectId: TaskProjectIdentity,
    opts: { onDelta?: (delta: string) => void; signal?: AbortSignal },
  ) => Promise<TaskResultDto>
}

/** 真正提交一次任务的选项：运行所属项目（提交那一刻签发）必填。任务身份、结果本地化、接力抽帧只认它，不读「当前项目」。 */
export type CatalogTaskRunOptions = CatalogTaskActionOptions & { projectTarget: ProjectBinding }

export function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function asFiniteNumber(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

export function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => asTrimmedString(item)).filter(Boolean)
}

export function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)))
}

function metaVendor(meta: Record<string, unknown>): string {
  return (
    asTrimmedString(meta.modelVendor) ||
    asTrimmedString(meta.vendor) ||
    asTrimmedString(meta.imageModelVendor) ||
    asTrimmedString(meta.videoModelVendor)
  )
}

function metaModelKey(meta: Record<string, unknown>): string {
  return (
    asTrimmedString(meta.modelKey) ||
    asTrimmedString(meta.modelAlias) ||
    asTrimmedString(meta.imageModel) ||
    asTrimmedString(meta.videoModel)
  )
}

export function resolveTaskArchetype(meta: Record<string, unknown>) {
  const vendor = metaVendor(meta)
  const modelKey = metaModelKey(meta)
  // 本地 ComfyUI workflow 是用户导入的通用图，不是内置档案模型。旧节点可能残留上一模型的
  // meta.archetype，若继续信它，参考图会被投到 archetypeInput 而不是 workflow 的 flat 参数。
  // 判据必须用前缀判据而非字面量：第 2+ 台实例的 key 是 `comfyui-local-{slug}`（见
  // AddComfyuiInstanceButton），硬比 'comfyui-local' 只保得住第一台。
  if (isComfyuiVendorKey(vendor) && !parseCustomCapabilityContract(meta)) return null
  return resolveModelArchetype({
    modelKey,
    modelAlias: asTrimmedString(meta.modelAlias),
    vendorKey: vendor || null,
    meta,
  }, { variant: variantRecordedInMeta(meta, modelKey) })
}

export function selectedVendor(node: GenerationCanvasNode): string {
  return metaVendor(node.meta || {})
}

export function selectedModelKey(node: GenerationCanvasNode): string {
  return metaModelKey(node.meta || {})
}

/**
 * 这个节点**此刻会发给谁**：与 `buildCatalogTaskRequest` 读同一对选择器（`selectedVendor` / `selectedModelKey`），
 * 所以它就是请求真正发往的那一家、那个模型。运行开始时读一次、存进运行记录（GenerationNodeRunRecord.attempt）。
 * 选不出完整的一对（还没选模型）→ undefined：没有「发给谁」，也就没有「谁失败了」。
 */
export function dispatchedAttempt(node: GenerationCanvasNode): GenerationNodeRunAttempt | undefined {
  const vendorKey = selectedVendor(node)
  const modelKey = selectedModelKey(node)
  return vendorKey && modelKey ? { vendorKey, modelKey } : undefined
}

function catalogKindForNode(node: GenerationCanvasNode): BillingModelKind {
  return getGenerationNodeCatalogKind(node.kind)
}

function projectCatalogExecutionMeta(meta: Record<string, unknown>, catalogMeta: ModelCatalogModelDto['meta']) {
  return projectParameterReferenceSlots(replaceCustomCapabilityContractMeta(meta, catalogMeta), catalogMeta)
}

export async function resolveExecutableNodeFromCatalog(
  node: GenerationCanvasNode,
  options: CatalogTaskActionOptions,
): Promise<GenerationCanvasNode> {
  const vendor = selectedVendor(node)
  const modelKey = selectedModelKey(node)

  // 没钉供应商也没 modelKey → 交给下游报「请先选择模型」（保持原行为）。
  if (!vendor && !modelKey) return node

  // 目录需要 catalog runtime；非 Electron 上下文（单测/Web）拿不到 → 退回旧行为：信任钉死的
  // 供应商（无法重解析，但也不该误抛）。能拿到时才进入「断开→自动迁移」新逻辑。
  const listVendors = options.listCatalogVendors || listWorkbenchModelCatalogVendors
  let vendors: ModelCatalogVendorDto[]
  try {
    vendors = await listVendors()
  } catch {
    return node
  }
  const listCatalogModels = options.listCatalogModels || listWorkbenchModelCatalogModels

  // 已钉供应商：在同一份未按类型筛选的目录里区分行缺失、配置不可用和类型错配。
  const pinnedVendor = vendors.find((row) => row.key === vendor)
  if (modelKey && pinnedVendor?.enabled) {
    try {
      const kind = catalogKindForNode(node)
      const rows = (await listCatalogModels({ vendorKey: vendor })).filter((row) =>
        row.vendorKey === vendor && [row.modelKey, row.modelAlias].includes(modelKey),
      )
      const matching = rows.filter((row) => row.kind === kind && row.enabled)
      const usable = matching.find((row) => row.availability.usable)
      if (usable) return { ...node, meta: projectCatalogExecutionMeta(node.meta || {}, usable.meta) }

      // 与 findExecutableModel 同序：当前 kind 没有启用候选时，以同名登记行诊断。
      // 行已退役或类型错配时保留节点身份，主进程会在发送前给出具体原因与修复目标。
      const registered = rows[0]
      if (!registered) return node
      if (!matching.length && registered.enabled && registered.kind !== kind) {
        const availability = registered.availability
        if (availability.usable) return node
        // 缺声明 / 请求格式会先于凭据被报告；此时只核对连接凭据以决定能否显示改类型的动作。
        // 行仍不可执行。重试时按新类型重建的通道和最新目录重新做准入。
        if (availability.reason === 'model_unpublished' || availability.reason === 'capability_incomplete') {
          if (pinnedVendor.authType === 'none' || pinnedVendor.hasApiKey) return node
        }
      }
    } catch {
      // Non-desktop/test callers may have no model catalog bridge; retain their already validated declaration.
      return node
    }
  }
  if (vendor) throw new Error(tagNomiError('model-config', i18n.t('generationCommon.node.providerDisconnected', { vendor })))

  // 钉了供应商但它现在不可用、却又没有 modelKey 可据以重解析 → 直接报清晰错误。
  if (!modelKey) {
    throw new Error(tagNomiError('model-config', `供应商「${vendor}」已断开，且该节点未记录模型。请重新连接，或在该节点上改选已连接供应商的模型。`))
  }

  let models: ModelCatalogModelDto[]
  try {
    models = await listCatalogModels({ kind: catalogKindForNode(node), enabled: true })
  } catch (error: unknown) {
    const message = error instanceof Error && error.message ? error.message : String(error)
    const catalogError = new Error(`模型目录解析失败：${message}`) as Error & { cause?: unknown }
    catalogError.cause = error
    throw catalogError
  }

  const meta = node.meta || {}
  const modelAlias = asTrimmedString(meta.modelAlias)
  const match = resolveUsableModelForNode({ modelKey, modelAlias, vendor, meta, models, vendors })
  if (!match) {
    const sourceArchetype = resolveModelArchetype({ modelKey, modelAlias, vendorKey: vendor, meta }, { variant: variantRecordedInMeta(meta, meta.modelKey) })
    const brand = sourceArchetype?.label || asTrimmedString(meta.modelLabel) || modelKey
    throw new Error(tagNomiError('model-config', `当前没有已连接的供应商提供「${brand}」模型。请重新连接原供应商，或在该节点上改选一个已连接供应商的模型。`))
  }

  const resolvedVendor = asTrimmedString(match.vendorKey)
  if (!resolvedVendor) throw new Error(`模型目录缺少 vendorKey：${modelKey}`)
  // 跨档案迁移（family 兜底，如 Seedance kie↔apimart）：不替节点挑方式（这次按什么发由现算的方式按意图对上目标档案，
  // 见 sendArchetypeMode）；人手选过的摆法按同一种意图带过去。同档案（同 id）保持原样。
  const sourceArchetype = resolveModelArchetype({ modelKey, modelAlias, vendorKey: vendor, meta }, { variant: variantRecordedInMeta(meta, meta.modelKey) })
  const targetArchetype = resolveModelArchetype({ modelKey: match.modelKey, modelAlias: match.modelAlias, vendorKey: resolvedVendor, meta: match.meta }, { variant: { variantId: undefined, modelId: match.modelKey } })
  const carriedMeta = targetArchetype ? carryHumanModePreference(meta, sourceArchetype, targetArchetype) : meta

  return {
    ...node,
    meta: projectCatalogExecutionMeta({
      ...carriedMeta,
      modelKey: asTrimmedString(match.modelKey) || modelKey,
      modelAlias: asTrimmedString(match.modelAlias) || modelKey,
      modelVendor: resolvedVendor,
      vendor: resolvedVendor,
      modelLabel: asTrimmedString(match.labelZh) || modelKey,
      ...(isVideoLikeGenerationNodeKind(node.kind)
        ? { videoModel: asTrimmedString(match.modelKey) || modelKey, videoModelVendor: resolvedVendor }
        : { imageModel: asTrimmedString(match.modelKey) || modelKey, imageModelVendor: resolvedVendor }),
    }, match.meta),
  }
}

export function resolveTaskKind(node: GenerationCanvasNode, references: Partial<ResolvedGenerationReferences>): TaskKind {
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  const meta = node.meta || {}
  // 认得档案的模型（视频**或图像**）：mapping 桶**显式**由档案声明（供应商特化 > 当前模式 > 档案级，
  // 收口在 modeTransportFor），不靠参考启发式猜——否则 Seedance omni（无首帧）会被误判 text_to_video
  // 撞到别的模型；图像档案的文生图/改图 taskKind 也得各走各的桶。供应商这一档是必要的：同一模型身份
  // 在 kie 是单端点（text_to_video）、在 Runway 图模式走 /v1/image_to_video，桶不同。
  // modelKey 精确路由（findTaskMapping）再保证打到本模型的 mapping。
  // model3d 同走档案声明桶（text_to_3d / image_to_3d 由模式 transportTaskKind 决定）。此前这里漏 3D →
  // RunningHub 混元/Meshy（带档案、非 comfy）直接砸到底部 throw「not implemented yet」（同族 kind 边界漏 3D）。
  if (executionKind === 'video' || executionKind === 'image' || executionKind === 'audio' || executionKind === 'model3d') {
    const archetype = resolveTaskArchetype(meta)
    if (archetype) {
      const transport = modeTransportFor(sendArchetypeMode(archetype, node, references), archetype, selectedVendor(node))
      if (transport) return transport
    }
  }
  if (isComfyuiVendorKey(selectedVendor(node))
    && (executionKind === 'image' || executionKind === 'video' || executionKind === 'model3d')) {
    const parameterContract = readParameterReferenceContract(meta)
    if (parameterContract && isComfyuiVendorKey(parameterContract.vendorKey)) {
      return resolveComfyWorkflowTaskKind(executionKind, parameterContract.slots)
    }
  }
  if (executionKind === 'video') {
    const hasFrame = Boolean(
      asTrimmedString(references.firstFrameUrl) ||
      asTrimmedString(references.lastFrameUrl) ||
      (references.referenceImages?.length || 0) > 0,
    )
    return hasFrame ? 'image_to_video' : 'text_to_video'
  }
  if (executionKind === 'image') {
    const hasReference = (references.referenceImages?.length || 0) > 0
    return hasReference ? 'image_edit' : 'text_to_image'
  }
  // C5: 文本节点走 chat（runtime 的 wantedKind=text 分支 → /v1/chat/completions）。
  // 连了图（加工框「看图写描述」）= 图进文字出：同一条文本流，只是把图作为多模态输入一并喂给模型。
  if (executionKind === 'text') return (references.referenceImages?.length || 0) > 0 ? 'image_to_prompt' : 'chat'
  // 音频节点档案缺失时的兜底（正常 AUDIO_MODELS 都带档案，走上面的 transportTaskKind）。
  if (executionKind === 'audio') return 'text_to_audio'
  // 3D 档案缺失时的兜底（自定义直连），启发式与 image/video 同口径：有图参考 → 图生3D。
  if (executionKind === 'model3d') {
    const hasReference = Boolean(asTrimmedString(references.firstFrameUrl)) || (references.referenceImages?.length || 0) > 0
    return hasReference ? 'image_to_3d' : 'text_to_3d'
  }
  throw new Error(`${node.kind} generation is not implemented yet`)
}
