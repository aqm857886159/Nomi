import type { RegionEditRequest } from '../regionEdit/regionEdit'
import type { ProjectBinding } from '../../../../electron/shared/projectBinding'
import type { CanvasScopeStamp } from '../../../../electron/shared/canvas/canvasNodeScopeSnapshot'
import type { ApprovedRequest } from '../../../../electron/shared/canvas/approvedRequest'
import i18n from '../../../i18n'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { matchNomiErrorCode, tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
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
import type { NodeProgressInput } from '../store/runRecordHelpers'
import {
  getGenerationNodeCatalogKind,
  getGenerationNodeExecutionKind,
  isVideoLikeGenerationNodeKind,
} from '../model/generationNodeKinds'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import {
  modeTransportFor,
  replaceCustomCapabilityContractMeta,
  resolveModelArchetype,
  variantRecordedInMeta,
} from '../../../../electron/shared/modelArchetypes'
import { carryHumanModePreference, sendArchetypeMode } from '../nodes/controls/archetypeMeta'
import { isComfyuiDeclaredOnlyMeta, isComfyuiVendorKey } from '../model/comfyuiVendor'
import { resolveUniqueComfyWorkflowSuccessor } from '../../../../electron/shared/vendorLineage'
import { resolveComfyWorkflowTaskKind } from '../../../../electron/catalog/comfyuiWorkflowTaskContract'
import { parameterReferenceModelIdentity, readParameterReferenceContract } from '../../../../electron/shared/contracts/parameterReferenceContract'
import { resolveUsableModelForNode } from './usableVendorModel'
import { storedModelName } from '../nodes/storedModelName'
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
  /** 改一块：节点已经换成 `regionEditExecutionNode` 那一份，这里只差把圈图放进请求。缺省 = 普通发送。 */
  regionEdit?: RegionEditRequest
  /**
   * 单镜 Run 路（发动机收敛第一刀）：交 / 查都经主进程这一次运行的单镜 Run——要花钱的节点一律走它（单节点 ↑ 的批准是这一下点击，
   * 批量的批准是那张卡：`approved` = 点头时封好的那一份，主进程发的就是它）。缺省 = 文本路。由控制器按节点定（`generationNodeLedger`）。
   */
  canvasRun?: { runRecordId: string; approved?: ApprovedRequest; quoteId?: string; resendDecisionId?: string; scopeSnapshot?: string; scopeStamp?: CanvasScopeStamp }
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
  /**
   * S2 进度报告：运行器各阶段的心跳（phase 经 narrate 翻成人话，治 bug② 卡 30 秒像死了），
   * 和查询回包里上游报的百分比。两种各走各的栏（NodeProgressInput），心跳类型里写不出百分比。
   */
  onProgress?: (progress: NodeProgressInput) => void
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
export type CatalogTaskRunOptions = CatalogTaskActionOptions & {
  projectTarget: ProjectBinding
  /** 只造出来看发不发得出去，不发：接上一条视频的那几镜不真抽尾帧。 */
  lookOnly?: boolean
}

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

export function resolveTaskArchetype(meta: Record<string, unknown>) {
  // 只有平铺参数的工作流不能沿用旧模型的 meta.archetype。
  if (isComfyuiDeclaredOnlyMeta(meta)) return null
  const { vendorKey: vendor, modelKey } = parameterReferenceModelIdentity(meta)
  return resolveModelArchetype({
    modelKey,
    modelAlias: asTrimmedString(meta.modelAlias),
    vendorKey: vendor || null,
    meta,
  }, { variant: variantRecordedInMeta(meta, modelKey) })
}

export function selectedVendor(node: GenerationCanvasNode): string {
  return parameterReferenceModelIdentity(node.meta).vendorKey
}

export function selectedModelKey(node: GenerationCanvasNode): string {
  return parameterReferenceModelIdentity(node.meta).modelKey
}

/**
 * 这个节点**此刻会发给谁**：与 `buildCatalogTaskRequest` 共用 `parameterReferenceModelIdentity`，
 * 所以它就是请求真正发往的那一家、那个模型。运行开始时读一次、存进运行记录（GenerationNodeRunRecord.attempt）。
 * 选不出完整的一对（还没选模型）→ undefined：没有「发给谁」，也就没有「谁失败了」。
 */
export function dispatchedAttempt(node: GenerationCanvasNode): GenerationNodeRunAttempt | undefined {
  const { vendorKey, modelKey } = parameterReferenceModelIdentity(node.meta)
  return vendorKey && modelKey ? { vendorKey, modelKey } : undefined
}

/**
 * 停下的原因：谁、怎么了。只在这里判；节点卡、分镜行和给 Agent 的回包读的都是这一句。
 * 名字只用创作者看得到的显示名；那家删掉了就用节点上存下的模型名，没存过才只说「原来的服务商」。
 */
function stoppedByModel(context: 'removed' | 'removedProvider' | undefined, subject = ''): Error {
  const sentence = i18n.t('generationCommon.observability.error.modelDisabled.reason', { subject, context })
  return new Error(tagNomiError('model-disabled', sentence, { subject, ...(context && { context }) }))
}

function catalogKindForNode(node: GenerationCanvasNode): BillingModelKind {
  return getGenerationNodeCatalogKind(node.kind)
}

function projectCatalogExecutionMeta(meta: Record<string, unknown>, catalogMeta: ModelCatalogModelDto['meta']) {
  return projectParameterReferenceSlots(replaceCustomCapabilityContractMeta(meta, catalogMeta), catalogMeta)
}

/** 选着的模型被名单停住：和主进程那道门同一个码，说「换一个」，不说「没连上」。 */
function refusePausedRow(rows: readonly ModelCatalogModelDto[]): void {
  const paused = rows.find((row) => !row.availability.usable && row.availability.reason === 'model_paused')
  if (!paused) return
  const subject = paused.labelZh?.trim() || paused.modelKey
  throw new Error(tagNomiError('model-paused', i18n.t('generationCommon.observability.error.modelPaused.reason', { subject }), { subject }))
}

/** 一批节点问几次目录都是同一份答案：整批只读一次，也免得读到一半换了家。 */
export function catalogReadOnce(): Pick<CatalogTaskActionOptions, 'listCatalogVendors' | 'listCatalogModels'> {
  let vendors: Promise<ModelCatalogVendorDto[]> | undefined
  const models = new Map<string, Promise<ModelCatalogModelDto[]>>()
  return {
    listCatalogVendors: () => vendors ??= listWorkbenchModelCatalogVendors(),
    listCatalogModels: (params) => {
      const key = JSON.stringify(params ?? null)
      const known = models.get(key) ?? listWorkbenchModelCatalogModels(params)
      models.set(key, known)
      return known
    },
  }
}

function canDiagnoseKindMismatch(availability: ModelCatalogModelDto['availability'], vendor: ModelCatalogVendorDto): boolean {
  if (availability.usable) return true
  // 只有缺声明 / 请求格式才会先于凭据被报告。这两种情况下另核对连接，改类型后仍须重新准入。
  if (availability.reason !== 'model_unpublished' && availability.reason !== 'capability_incomplete') return false
  return vendor.authType === 'none' || Boolean(vendor.hasApiKey)
}

/** 生成框和执行前校验都按原供应商和型号（含别名）核对，不从同名的另一家推断类型。 */
export function pinnedCatalogSelection(
  models: readonly ModelCatalogModelDto[], vendor: ModelCatalogVendorDto, modelKey: string, kind: BillingModelKind,
) {
  const rows = models.filter((row) => row.vendorKey === vendor.key && [row.modelKey, row.modelAlias].includes(modelKey))
  const matching = rows.filter((row) => row.kind === kind && row.enabled)
  const registered = rows[0]
  const kindMismatch = !matching.length && registered?.enabled && registered.kind !== kind
    && canDiagnoseKindMismatch(registered.availability, vendor)
  return { rows, matching, registered, usable: matching.find((row) => row.availability.usable), kindMismatch }
}

export async function resolveExecutableNodeFromCatalog(
  node: GenerationCanvasNode,
  options: CatalogTaskActionOptions,
): Promise<GenerationCanvasNode> {
  const { vendorKey: vendor, modelKey } = parameterReferenceModelIdentity(node.meta)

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

  const followResavedComfyWorkflow = async (): Promise<GenerationCanvasNode | null> => {
    if (!vendor || !modelKey || !isComfyuiVendorKey(vendor)) return null
    let activeModels: ModelCatalogModelDto[]
    try {
      activeModels = await listCatalogModels({ kind: catalogKindForNode(node), enabled: true })
    } catch {
      return null
    }
    const modelAlias = asTrimmedString(node.meta?.modelAlias)
    const successor = resolveUniqueComfyWorkflowSuccessor({
      vendors,
      sourceVendorKey: vendor,
      modelIdentifiers: [modelKey, modelAlias].filter(Boolean),
      activeCandidates: activeModels
        .filter((row) => row.availability.usable)
        .map((row) => ({
          vendorKey: asTrimmedString(row.vendorKey),
          modelIdentifiers: [row.modelKey, row.modelAlias ?? ''].map(asTrimmedString).filter(Boolean),
          model: row,
        })),
    })?.model
    if (!successor) return null
    const resolvedVendor = asTrimmedString(successor.vendorKey)
    if (!resolvedVendor) return null
    const nextModelKey = asTrimmedString(successor.modelKey) || modelKey
    const nextAlias = asTrimmedString(successor.modelAlias) || nextModelKey
    return {
      ...node,
      meta: projectCatalogExecutionMeta({
        ...(node.meta || {}),
        modelKey: nextModelKey,
        modelAlias: nextAlias,
        modelVendor: resolvedVendor,
        vendor: resolvedVendor,
        modelLabel: asTrimmedString(successor.labelZh) || nextModelKey,
        ...(isVideoLikeGenerationNodeKind(node.kind)
          ? { videoModel: nextModelKey, videoModelVendor: resolvedVendor }
          : { imageModel: nextModelKey, imageModelVendor: resolvedVendor }),
      }, successor.meta),
    }
  }

  // 已钉供应商：在同一份未按类型筛选的目录里区分行缺失、配置不可用和类型错配。
  const pinnedVendor = vendors.find((row) => row.key === vendor)
  if (modelKey && pinnedVendor?.enabled) {
    try {
      const { rows, matching, registered, usable, kindMismatch } = pinnedCatalogSelection(
        await listCatalogModels({ vendorKey: vendor }), pinnedVendor, modelKey, catalogKindForNode(node),
      )
      if (usable) return { ...node, meta: projectCatalogExecutionMeta(node.meta || {}, usable.meta) }
      refusePausedRow(matching)

      // 与 findExecutableModel 同序：当前 kind 没有启用候选时，以同名登记行诊断。
      // 行已退役或类型错配时保留节点身份，主进程会在发送前给出具体原因与修复目标。
      if (!registered || kindMismatch) return node
      if (rows.every((row) => !row.enabled)) {
        const resaved = await followResavedComfyWorkflow()
        if (resaved) return resaved
        throw stoppedByModel(undefined, translateModelDisplayText(registered.labelZh?.trim() || storedModelName([node], vendor, modelKey) || i18n.t('generationCommon.parameters.originalModel')))
      }
    } catch (error) {
      if (matchNomiErrorCode((error as Error)?.message)) throw error
      // Non-desktop/test callers may have no model catalog bridge; retain their already validated declaration.
      return node
    }
  }
  if (vendor) {
    const resaved = await followResavedComfyWorkflow()
    if (resaved) return resaved
    if (!pinnedVendor) {
      const saved = storedModelName([node], vendor, modelKey)
      throw stoppedByModel(saved ? 'removed' : 'removedProvider', saved)
    }
    if (!pinnedVendor.enabled) throw stoppedByModel(undefined, pinnedVendor.name)
    // 这家要钥匙却没有：点重试也在这里停住，得照实说「没填密钥」，和主进程那道门同一个码。
    if (pinnedVendor.authType !== 'none' && !pinnedVendor.hasApiKey) {
      const sentence = i18n.t('generationCommon.observability.error.apiKeyMissing.reason', { subject: pinnedVendor.name })
      throw new Error(tagNomiError('api-key-missing', sentence, { subject: pinnedVendor.name }))
    }
    // 这句话创作者看得到：用他认得的名字，不带供应商编号和模型 id。
    throw new Error(tagNomiError('model-config', i18n.t('generationCommon.node.providerDisconnected', { vendor: pinnedVendor.name })))
  }

  let models: ModelCatalogModelDto[]
  try {
    models = await listCatalogModels({ kind: catalogKindForNode(node), enabled: true })
  } catch (error: unknown) {
    const message = error instanceof Error && error.message ? error.message : String(error)
    const catalogError = new Error(i18n.t('generationCommon.runner.catalogResolveFailed', { reason: message })) as Error & { cause?: unknown }
    catalogError.cause = error
    throw catalogError
  }

  const meta = node.meta || {}
  const modelAlias = asTrimmedString(meta.modelAlias)
  const match = resolveUsableModelForNode({ modelKey, modelAlias, vendor, meta, models, vendors })
  if (!match) {
    const sourceArchetype = resolveModelArchetype({ modelKey, modelAlias, vendorKey: vendor, meta }, { variant: variantRecordedInMeta(meta, modelKey) })
    const brand = sourceArchetype?.label || asTrimmedString(meta.modelLabel) || modelKey
    throw new Error(tagNomiError('model-config', i18n.t('generationCommon.runner.noProviderForModel', { brand })))
  }

  const resolvedVendor = asTrimmedString(match.vendorKey)
  if (!resolvedVendor) throw new Error(i18n.t('generationCommon.runner.catalogMissingVendorKey', { modelKey }))
  // 跨档案迁移（family 兜底，如 Seedance kie↔apimart）：不替节点挑方式（这次按什么发由现算的方式按意图对上目标档案，
  // 见 sendArchetypeMode）；人手选过的摆法按同一种意图带过去。同档案（同 id）保持原样。
  const sourceArchetype = resolveModelArchetype({ modelKey, modelAlias, vendorKey: vendor, meta }, { variant: variantRecordedInMeta(meta, modelKey) })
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
