import { z } from 'zod'
import { deleteAssetResult } from '../assets/deleteAssetResult'
import { settleCapabilityApply } from '../../../electron/shared/capabilityApplyReply'
import { sameProjectAgentBinding } from '../../../electron/shared/projectBinding'
import type { SpendQuoteLine } from '../../../electron/shared/contracts/spendQuote'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import {
  assertWindowServesProject,
  capabilityProjectBindingError,
} from './capabilityProjectBinding'
import { useSpendConfirmStore } from '../generationCanvas/spend/spendConfirm'
import { peekCatalogModelOptions } from '../../config/modelCatalogCache'
import { confirmProviderRemovalForAgent } from './providerRemovalConfirm'
import { confirmGenerationGateForAgent, type GenerationGateConfirmPayload } from './generationGateConfirm'
import { getDesktopBridge } from '../../desktop/bridge'
import i18n from '../../i18n'
import { runStoryboardPlanner } from '../generationCanvas/agent/runStoryboardPlanner'
import { runDirectionPlanner } from '../generationCanvas/agent/runDirectionPlanner'
import { productionScriptSessionKey } from '../ai/agentSessionKey'
import { runSingleShotAgent } from '../ai/agentLoopMode'
import { useWorkbenchStore } from '../workbenchStore'
import { parseStoryboardPlan } from '../generationCanvas/agent/storyboardPlanSchema'
import { authoredShotSchema } from '../../../electron/shared/storyboard/storyboardPlanSchema'
import { readCanvasReadSource } from '../generationCanvas/agent/generationCanvasTools'
import { captureCanvasReadResult } from '../generationCanvas/agent/canvasReadResultSeal'
import {
  isProjectExecutionContextCurrent,
  withProjectAction,
  type ProjectExecutionContext,
} from '../project/projectCanvasReadSurface'
import {
  documentStateOnPage,
  getDocumentSessionPort,
  readCurrentDocumentSelection,
} from '../project/documentSessionPort'
import { savesEditsToProject } from '../project/workbenchProjectSession'
import { bindDocumentWrite } from '../../../electron/shared/agentCapabilities/documentWrite'
import { SurfacePortWireError } from '../../../electron/shared/surfacePortBinding'
import { handleMultiShotCanvasLandingOp } from './multiShotCanvasLanding'
import { isCanvasDocument } from '../../../electron/shared/canvas/externalCanvasWrite'
import { readTimelineSurface } from '../timeline/agent/timelineFilm'
import { timelineReadSemanticInputSchema } from '../../../electron/shared/agentCapabilities/timelineRead'
import { executeTimelineWriteTarget, previewTimelineEditPlan } from '../timeline/agent/timelineCapabilityTarget'
import { executeAssetReadTarget, executeExportReadTarget } from '../timeline/agent/phase4CapabilityTargets'
import { executeCanonicalCanvasPlanPatch } from './canonicalCanvasPlanPatch'
import { projectSavedForReceipt } from './projectSavedForReceipt'
import { handleMcpHostSurfaceOp } from './mcpHostSurfaceOps'
import { presentStoryboard } from './storyboardPresent'
import { directorPreviewBlocksOp } from './directorPreviewBlocksOp'
import { agentTakingApart, takeApartVideoOp } from './takeApartVideoOp'
import { TAKE_APART_VIDEO_OP } from '../../../electron/shared/agentCapabilities/takeApartVideo'
import { resolveCanvasAssetIdsOp } from '../timeline/agent/mediaToolCall'
import { handOverShotsOp } from './productionHandOverShotsOp'
import { AREA_EDIT_OP, AREA_EDIT_WITHDRAW_OP } from '../../../electron/shared/agentCapabilities/areaEdit'
import { editAreaForAgent, withdrawAreaEdit } from '../generationCanvas/regionEdit/regionEditForAgent'
import { CANVAS_SHOTS_WITHDRAWN_OP, HAND_OVER_SHOTS_OP, type CanvasShotsWithdrawnNotice } from '../../../electron/shared/contracts/canvasHandOver'
import { settleWithdrawnShots } from '../generationCanvas/runner/withdrawnShots'
import { CANVAS_SHOT_SETTLED_OP, parseCanvasShotSettledNotice } from '../../../electron/shared/canvas/canvasShotSettled'
import { landObservedCanvasRun } from '../generationCanvas/runner/recoverTaskActions'
import { STORYBOARD_CARDS_OP } from '../../../electron/shared/storyboardRunFacts'
import { readStoryboardCards } from '../creation/storyboard/storyboardCards'
import { arrangeAgentStoryboardDesign, extendAgentStoryboardDesign, hasAgentStoryboardDesign, patchAgentStoryboardDesign, readAgentStoryboardDesign, upsertAgentStoryboardDesign } from '../creation/storyboard/agentStoryboardDesign'
import { readAgentPricedOverview, withStoryboardRowCosts } from '../creation/storyboard/exec/storyboardReceiptCosts'
import { spendModelLine } from './spendCardModelLine'
import { dedicatedSpendCardFor } from './spendCardByIntent'
import { editingLayoutNow } from '../preview/editingPanelLayoutSlice'
import { layoutPatchOf } from '../../../electron/shared/agentCapabilities/layout'
import { projectPromptForDisplay } from '../../../electron/shared/storyboard/promptMentions'
import { modelText } from '../ai/systemPrompt/modelText'
import {
  arrangeProductionShots,
  exportProductionTimeline,
  materializeProductionStoryboard,
  verifyShotsForProduction,
} from './productionCapabilityOps'

// 能力核 A 模式实时桥 · 渲染层处理器。
// 主进程把外部 MCP 的画布读/写/付费确认转发到这里（只在该项目正打开时路由），处理后回结果。单一真相源：画布读写复用 store 现成动作（readDocumentSnapshot / applyExternalGraph），
// 付费确认复用全仓唯一的 useSpendConfirmStore（不另造并行 UI，P1）。

type SpendConfirmPayload = {
  source?: 'user'
  projectId?: string
  projectName?: string
  nodeId?: string
  intent?: string
  vendor?: string
  modelKey?: string
  prompt?: string
  /** 主进程逐单问好的价。 */
  quote?: { quoteId?: string; lines?: readonly SpendQuoteLine[] }
  /**
   * 这一张卡覆盖几次付费调用（批量确认）。>1 时卡上必须显示——用户点的是「这一批」，
   * 只给一个总价，他无从知道自己刚批掉的是 1 次还是 13 次。
   */
  callCount?: number
  /** 仅本批待读的镜头，不含转写。 */
  shotCount?: number
  /** 一次动作分几条腿（拆解 = 读图 + 转写）：给了就每条腿一行，取代单独那一行「模型」。 */
  legs?: ReadonlyArray<{ role: 'vision' | 'transcribe'; vendor: string; modelKey: string }>
}

/** 卡上一条腿的模型名：目录里有就用显示名（「Gemini 3.5 Flash · APIMart」），没有就退回原始身份，绝不编一个。 */
function legModelLabel(leg: { role: 'vision' | 'transcribe'; vendor: string; modelKey: string }): string {
  const options = leg.role === 'vision' ? peekCatalogModelOptions('text') : peekCatalogModelOptions('audio', 'transcribe')
  const match = options?.find((option) => option.vendor === leg.vendor && option.modelKey === leg.modelKey)
  return match ? (match.vendorName ? `${match.label} · ${match.vendorName}` : match.label) : spendModelLine(leg.vendor, leg.modelKey)
}

// 方案门（Phase B）：外部 agent 批量落节点前的确认。projectId 由主进程网关带上（可能非当前项目）。
type PlanConfirmPayload = {
  projectId?: string
  nodeCount?: number
  titles?: string[]
}

function describeIntent(intent: string | undefined): string {
  const normalized = String(intent || '')
  if (normalized === 'image' || normalized === 'video' || normalized === 'audio' || normalized === 'text') {
    return i18n.t(`runtime.capability.intent.${normalized}`)
  }
  return i18n.t('runtime.capability.intent.fallback')
}

/** 告诉规划师一镜能写哪几格：和它交回来时查的是同一份 schema，多一格少一格都不用来这里改。 */
const AUTHORED_SHOT_FIELDS = Object.entries(authoredShotSchema.shape).map(([key, field]) => {
  const kind = field instanceof z.ZodOptional ? field.unwrap() : field
  return kind instanceof z.ZodEnum ? `${key}(${kind.options.join('|')})` : key
}).join('、')

async function runProductionTextPlanner(input: {
  projectId?: string
  goal?: string
  instruction?: string
  source?: string
  outputFormat?: 'script' | 'storyboard'
}): Promise<string> {
  const projectId = input.projectId || ''
  const prompt =
    input.outputFormat === 'storyboard'
      ? [
          '你是分镜规划师。请根据下面的原分镜方案和修改要求，输出一份完整、可执行的 StoryboardPlan JSON。',
          '只输出 JSON，不要 Markdown、解释或代码围栏。必须包含 title、anchors、shots；每个 shot 必须包含 index、durationSec、anchorIds、prompt。',
          modelText`允许的 shot 字段：${AUTHORED_SHOT_FIELDS}。`,
          'modelKey 与 modelVendor 是同一个模型身份的两半：原样保留就两个都保留；改 modelKey 必须同时给出新模型的 modelVendor，给不出就两个都删掉（交给默认模型），绝不能只改其中一个。',
          modelText`修改要求：${input.instruction || '保持原方案，只修正明显问题。'}`,
          '原分镜方案：',
          input.source || '',
        ].join('\n')
      : input.instruction
        ? [
            '你是短视频编剧。请在不改变事实的前提下，按修改要求改写下面的稿件。',
            modelText`修改要求：${input.instruction}`,
            '原稿：',
            input.source || input.goal || '',
            '只输出改写后的完整稿件，不要解释。',
          ].join('\n')
        : [
            '你是短视频编剧。请把下面的创作简报写成一份可审阅的完整初稿。',
            '要求：有明确开场、发展、转折和结尾；每镜写清画面、动作、声音/对白和字幕；不要编造简报没有的产品事实。',
            '创作简报：',
            input.goal || '',
            '只输出稿件正文，不要解释。',
          ].join('\n')
  // Ephemeral single-shot text planning never clears a UI conversation.
  const response = await runSingleShotAgent({
    featureKey: productionScriptSessionKey(projectId),
    prompt,
    displayPrompt: input.instruction ? '修改制作稿件' : '生成制作剧本',
    ...(projectId ? { projectId } : {}),
  })
  const text = response.text?.trim()
  if (!text) throw new Error('The production planner returned no text for review.')
  return text
}

/**
 * 主进程发起的付费确认：弹全仓唯一的确认对话框，真人点了才回 confirmed——卡不超时。
 *
 * 两种来源共用这一张卡（P1 不造第二张）：
 *   · 外部 agent（MCP）驱动的生成 → 机器人图标 + 「AI 助手想生成…」；
 *   · 用户自己在画布上点的那一下（视频拆解）→ 金币图标 + 说清「这一批要发几次调用」。
 */
async function confirmSpendFromMainProcess(info: SpendConfirmPayload): Promise<{ confirmed: boolean }> {
  // 不挂在画布节点上、措辞另有一家的（凭据验证、浏览器提取提示词）按 intent 查表（`spendCardByIntent.ts`），
  // 弹的仍是全仓唯一那张卡；新的一种只在表里加一行，这里不再长分支。
  const dedicatedCard = dedicatedSpendCardFor(info.intent)
  if (dedicatedCard) return dedicatedCard(info)
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((item) => item.id === info.nodeId)
  const nodeLabel =
    node?.title?.trim() ||
    (typeof node?.prompt === 'string' && node.prompt.trim()
      ? projectPromptForDisplay(node.prompt, []).trim().slice(0, 24)
      : i18n.t('runtime.capability.newNode'))
  // 参考图门 vs 生成门（Phase B）：定妆/场景卡（meta.referenceSheet）= 参考图门（相机图标+措辞），否则生成门。
  const isReference = Boolean(node?.meta && (node.meta as Record<string, unknown>).referenceSheet === true)
  const promptPreview = typeof info.prompt === 'string' && info.prompt.trim() ? projectPromptForDisplay(info.prompt, []).trim().slice(0, 60) : ''
  const projectName = typeof info.projectName === 'string' ? info.projectName.trim() : ''
  // 拆解是**用户自己点的**那一下，不是 AI 代他花钱：金币图标、说清这一批要发几次调用。
  const isDeconstruct = info.intent === 'deconstruct'
  const callCount = typeof info.callCount === 'number' && info.callCount > 1 ? info.callCount : 0
  const ok = await useSpendConfirmStore.getState().requestConfirm({
    kind: isReference ? 'reference' : 'generation',
    title: isDeconstruct
      ? i18n.t('runtime.capability.deconstructTitle')
      : isReference
        ? i18n.t('runtime.capability.referenceTitle')
        : info.source === 'user'
          ? i18n.t('generationCommon.spend.startGeneration')
          : i18n.t('runtime.capability.spendTitle', { intent: describeIntent(info.intent) }),
    message: [
      isDeconstruct
        ? i18n.t('runtime.capability.deconstructMessage')
        : promptPreview
          ? i18n.t('runtime.capability.spendMessageWithPrompt', {
              prompt: `${promptPreview}${info.prompt && info.prompt.length > 60 ? '…' : ''}`,
            })
          : i18n.t('runtime.capability.spendMessage'),
    ].join('\n'),
    confirmLabel: i18n.t(isDeconstruct ? 'runtime.capability.confirmDeconstruct' : 'runtime.capability.confirmGenerate'),
    source: isDeconstruct || info.source === 'user' ? 'user' : 'agent',
    ...(info.quote?.lines?.length ? { quoted: info.quote.lines } : {}),
    ...(isDeconstruct && info.quote?.quoteId ? { challengeId: info.quote.quoteId } : {}),
    ...(isDeconstruct && info.projectId && info.shotCount && Number.isInteger(info.shotCount)
      && info.shotCount > 0 && info.shotCount <= callCount && info.quote?.lines?.length === callCount && agentTakingApart(info.nodeId)
      ? { agentDeconstruction: { projectId: info.projectId, shots: info.shotCount } } : {}),
    details: [
      // 批量确认必须报出「这一下批掉几次调用」，用户才看得出批量有多大。
      ...(callCount ? [{ label: i18n.t('runtime.capability.callCount'), value: String(callCount) }] : []),
      // 项目行放第一位：用户可能不在这个项目里，先让他知道花在哪个项目。
      ...(projectName ? [{ label: i18n.t('runtime.capability.project'), value: projectName }] : []),
      { label: i18n.t('runtime.capability.node'), value: nodeLabel },
      ...(info.legs?.length
        ? info.legs.map((leg) => ({ label: i18n.t(leg.role === 'vision' ? 'runtime.capability.visionModelLine' : 'runtime.capability.transcribeModelLine'), value: legModelLabel(leg) }))
        : [{ label: i18n.t('runtime.capability.model'), value: spendModelLine(info.vendor, info.modelKey) }]),
      ...(isDeconstruct ? [] : [{ label: i18n.t('runtime.capability.output'), value: describeIntent(info.intent) }]),
    ],
  })
  return { confirmed: Boolean(ok) }
}

/** 外部 MCP 方案门（Phase B）：agent 要往画布落一套节点（≥2）前弹确认卡（免费可撤），复用同一漏斗（P1）。 */
async function confirmPlanForAgent(info: PlanConfirmPayload): Promise<{ confirmed: boolean }> {
  const count = typeof info.nodeCount === 'number' ? info.nodeCount : 0
  const titles = Array.isArray(info.titles) ? info.titles.filter((t) => typeof t === 'string' && t.trim()) : []
  const preview = titles.slice(0, 5).join('、') + (titles.length > 5 ? '…' : '')
  const projectName = (() => {
    if (!info.projectId) return ''
    const active = withProjectAction((project) => project.binding.projectId) ?? null
    return info.projectId === active ? '' : info.projectId // 非当前项目才显 id 提示（当前项目无需重复）
  })()
  const ok = await useSpendConfirmStore.getState().requestConfirm({
    kind: 'plan',
    title: i18n.t('runtime.capability.planTitle'),
    message: i18n.t('runtime.capability.planMessage', { count }),
    confirmLabel: i18n.t('runtime.capability.planConfirm'),
    source: 'agent',
    details: [
      ...(projectName ? [{ label: i18n.t('runtime.capability.project'), value: projectName }] : []),
      {
        label: i18n.t('runtime.capability.planNodeCount'),
        value: i18n.t('runtime.capability.planNodeCountValue', { count }),
      },
      ...(preview ? [{ label: i18n.t('runtime.capability.planIncludes'), value: preview }] : []),
    ],
  })
  return { confirmed: Boolean(ok) }
}

type CapabilityData = Record<string, unknown>

function recordOf(value: unknown): CapabilityData | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as CapabilityData : null
}

async function deleteProjectAssets(data: CapabilityData, projectId: string, loaded: ProjectExecutionContext | null) {
  if (!loaded || projectId !== loaded.binding.projectId
    || (data.projectBinding !== undefined && !sameProjectAgentBinding(data.projectBinding as typeof loaded.binding, loaded.binding))) {
    throw new SurfacePortWireError('project_binding_stale')
  }
  const relativePaths = Array.isArray(data.relativePaths) ? data.relativePaths : []
  const outcomes = []
  for (const relativePath of relativePaths) {
    if (typeof relativePath !== 'string' || !relativePath.trim()) throw new Error('relativePath is required')
    loaded.assertCurrent()
    outcomes.push(await deleteAssetResult({
      origin: { source: 'project', projectId, relativePath },
    }, loaded, loaded.assertCurrent))
  }
  return outcomes
}

async function writeDocument(data: CapabilityData, projectId: string) {
  // 文稿端口由项目会话层 owner 提供（基线永远在，编辑器挂载时是增强版），这里不再探「有没有编辑器」。
  const tools = getDocumentSessionPort()
  const { activeDocumentId: documentId, workspaceMode } = useWorkbenchStore.getState()
  if (!documentId) throw new SurfacePortWireError('surface_port_unavailable')
  if (data.documentId !== undefined && data.documentId !== documentId) throw new SurfacePortWireError('capability_target_stale')
  const current = documentStateOnPage(workspaceMode)
  const { input, anchor } = bindDocumentWrite({ operation: data.operation, content: data.content }, current.anchor)
  const written = tools.applyDocumentWrite({
    ...input,
    target: { kind: 'document', documentId, anchor },
    preconditions: { document: { revision: current.revision, contentHash: current.contentHash } },
  })
  await projectSavedForReceipt(projectId)
  return written
}

function externalGraphPatch(data: CapabilityData) {
  // 外部写入只改它自己改了的东西：画布写边界的统一提交口按它读到的那份（base）三方合并到此刻的画布，事实层以此刻的为准。
  if (!isCanvasDocument(data.snapshot) || !isCanvasDocument(data.base)) throw new SurfacePortWireError('capability_input_invalid')
  const restoredEdgeIds = Array.isArray(data.restoredEdgeIds) ? data.restoredEdgeIds.filter((id): id is string => typeof id === 'string') : undefined
  return { base: data.base, next: data.snapshot, ...(restoredEdgeIds ? { restoredEdgeIds } : {}) }
}

async function readTimeline(data: CapabilityData, projectId: string, loaded: ProjectExecutionContext | null) {
  const { operation, startFrame, endFrame, offset } = data
  const preview = operation === 'preview_timeline'
  if (preview && loaded?.binding.projectId !== projectId) throw new SurfacePortWireError('project_binding_stale')
  const input = timelineReadSemanticInputSchema.parse(preview || operation === 'inspect_timeline_range'
    ? { operation, startFrame, endFrame } : { operation: 'read_timeline', offset })
  const result = await readTimelineSurface({ input, projectId, signal: loaded?.signal ?? new AbortController().signal })
  if (preview) loaded?.assertCurrent()
  return result
}

function timelineEditRequest(data: CapabilityData, plan: CapabilityData) {
  const input = data.operation === 'undo'
    ? { operation: 'undo_timeline_edit', changeId: data.changeId, expectedRevision: data.expectedRevision, ...(typeof data.reason === 'string' ? { reason: data.reason } : {}) }
    : { operation: 'apply_edit_plan', ...plan }
  const revision = data.operation === 'undo' && typeof data.expectedRevision === 'string'
    ? data.expectedRevision
    : typeof plan.baseRevision === 'string' ? plan.baseRevision : ''
  return {
    input: input as Parameters<typeof executeTimelineWriteTarget>[0]['input'],
    target: { kind: 'timeline' as const, clipIds: [] },
    preconditions: { timeline: { revision } },
    receiptProposalId: typeof data.receiptProposalId === 'string' ? data.receiptProposalId : 'mcp-edit:renderer',
    approvalId: typeof data.approvalId === 'string' ? data.approvalId : 'mcp-host:renderer',
    actionHash: typeof data.actionHash === 'string' ? data.actionHash : 'mcp-action:renderer',
  }
}

function writeTimeline(data: CapabilityData, projectId: string, loaded: ProjectExecutionContext | null) {
  const signal = loaded?.signal ?? new AbortController().signal
  const plan = recordOf(data.plan) ?? {}
  if (data.operation === 'preview') {
    return previewTimelineEditPlan(plan as Parameters<typeof previewTimelineEditPlan>[0], { projectId, signal })
  }
  return executeTimelineWriteTarget({
    projectId,
    ...timelineEditRequest(data, plan),
    signal,
    assertCurrent: () => {
      if (!loaded || !isProjectExecutionContextCurrent(loaded)) throw new SurfacePortWireError('surface_port_stale')
    },
  })
}

function writeLayout(data: CapabilityData) {
  const layout = recordOf(data.layout)
  if (!layout) throw new SurfacePortWireError('capability_input_invalid')
  useWorkbenchStore.getState().writeEditingPanelLayoutFromAgent(layoutPatchOf(layout))
  return { operation: 'write_layout', ok: true, layout: editingLayoutNow(useWorkbenchStore.getState()), receipt: `布局已更新 · ⌘Z 可撤销`, undoToken: `layout:${Date.now()}` }
}

function assetReadRequest(data: CapabilityData, projectId: string) {
  // 载荷是**传输形状**（leaseHandle / projectId / operation:'list'…），语义 schema 是 strict 的：
  // 整包 spread 会把 operation 覆盖回 'list'、还带进 leaseHandle/projectId，两条都直接
  // capability_input_invalid（真宿主旅程当场撞出来的）。所以按面逐字段搭语义输入。
  // 阶段 5a：`operation` **就是**语义动作名。这里原本还有一条
  // `list/get/inspect/source_range → search_media/…` 的反向映射链，
  // 与 MCP 侧 `parseCall` 里那条三元表达式是同一张手写表的两半。两边同源之后两半一起没了。
  const assetId = typeof data.assetId === 'string' ? data.assetId : ''
  const input = data.operation === 'get_media' || data.operation === 'inspect_media'
    ? { operation: data.operation, assetId }
    : data.operation === 'inspect_source_range'
      ? { operation: 'inspect_source_range', assetId, startFrame: data.startFrame, endFrame: data.endFrame }
      : {
          operation: 'search_media',
          query: typeof data.query === 'string' ? data.query : '',
          ...(Array.isArray(data.kinds) ? { kinds: data.kinds } : {}),
          ...(data.limit === undefined ? {} : { limit: data.limit }),
        }
  return { projectId, input, target: { kind: 'asset', assetIds: assetId ? [assetId] : [] } }
}

function scriptGoal(brief: CapabilityData): string {
  const lines = [
    typeof brief.goal === 'string' ? modelText`目标：${brief.goal}` : '',
    typeof brief.audience === 'string' ? modelText`受众：${brief.audience}` : '',
    typeof brief.channel === 'string' ? modelText`渠道：${brief.channel}` : '',
    typeof brief.tone === 'string' ? modelText`调性：${brief.tone}` : '',
    typeof brief.durationSeconds === 'number' ? modelText`时长：约 ${brief.durationSeconds} 秒` : '',
    Array.isArray(brief.sellingPoints)
      ? modelText`卖点：${brief.sellingPoints.filter((value): value is string => typeof value === 'string').join('、')}`
      : '',
  ].filter(Boolean)
  return lines.join('\n')
}

function revisionInput(data: CapabilityData, projectId: string) {
  return {
    projectId,
    instruction: typeof data.instruction === 'string' ? data.instruction : '',
    source: typeof data.sourceContent === 'string' ? data.sourceContent : '',
  }
}

function parseRevisedStoryboard(revised: string) {
  // The storyboard revision contract is deliberately stricter than script
  // revision: prose is never silently accepted as a plan.  Accept only a
  // raw JSON object (or a JSON fenced block for providers that add fences),
  // then run the same runtime schema used by materialization.
  const fenced = revised.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)?.[1]
  const candidate = fenced || revised.trim()
  const parsed = JSON.parse(candidate) as unknown
  const envelope = recordOf(parsed)
  const plan = envelope && 'plan' in envelope ? envelope.plan : parsed
  return { plan: parseStoryboardPlan(plan) }
}

/** 处理一条主进程转发来的能力操作。未知操作抛错（主进程会把错误透传给 agent）。 */
export async function handleCapabilityApply(op: string, payload: unknown): Promise<unknown> {
  const data = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  const projectId = typeof data.projectId === 'string' ? data.projectId : ''
  // 处理这条能力操作即动作起点：签发此刻打开的项目；实时面的项目闸与之后的写入只认它。
  const loaded = withProjectAction((project) => project) ?? null
  const activeId = loaded ? loaded.binding.projectId : null
  // Internal UI command: capture the parent project before the first await, never overlay-local stores.
  if (op === 'assets.delete-files') return deleteProjectAssets(data, projectId, loaded)

  // 交给主进程观察者的那一笔收尾了：按它自己的项目身份收（不在前台写盘上副本），所以排在下面「只认活动项目」的闸之前。
  if (op === CANVAS_SHOT_SETTLED_OP) return landObservedCanvasRun(parseCanvasShotSettledNotice(payload))
  // 队列是进程寿命的、按批次自带 projectId，不受「当前打开哪个项目」那道守卫管。
  if (op === CANVAS_SHOTS_WITHDRAWN_OP) return settleWithdrawnShots(payload as CanvasShotsWithdrawnNotice)

  // 点名了项目的操作只在它就是打开着的那个项目时才办，默认拒；放行的两份名单和理由都在 capabilityProjectBinding。
  assertWindowServesProject(op, projectId, activeId)
  if (op === 'document.read') {
    if (!projectId || !loaded || data.scope !== 'selection') return null
    if (data.documentId !== undefined && typeof data.documentId !== 'string') return null

    try {
      return readCurrentDocumentSelection(data.documentId)
    } catch (error) {
      if (error instanceof SurfacePortWireError && error.code === 'document_position_unavailable') {
        return null
      }
      throw error
    }
  }
  let planner: Pick<Parameters<typeof runStoryboardPlanner>[0], 'snapshot' | 'featureKey'> | undefined
  if (op === 'production.plan-storyboard') {
    const snapshot = captureCanvasReadResult({
      ...readCanvasReadSource(),
      // 规划读整份文档，不带临时选区。
      selectedNodeIds: [],
    })
    const featureKey = `nomi:production-planner:${projectId || 'local'}:${typeof data.runId === 'string' ? data.runId : 'unbound'}:${typeof data.operationId === 'string' ? data.operationId : op}`
    planner = { snapshot, featureKey }
  }

  // P4 S5 画布落地（materialize-shots：建占位 + 每一镜的运行状态 / 结果）——受上面的活动项目守卫约束（只动当前项目 store），
  // 落点住在 multiShotCanvasLanding（保持本 handler 精简）。未处理返回 null → 继续走下方 switch。
  const landed = await handleMultiShotCanvasLandingOp(op, data)
  if (landed !== null) return landed
  if (op === 'storyboard.present') return presentStoryboard(data)
  if (op === 'director.preview-blocks') return directorPreviewBlocksOp(data)
  if (op === TAKE_APART_VIDEO_OP) return takeApartVideoOp(data, loaded)
  if (op === 'canvas.resolve-asset-ids') return resolveCanvasAssetIdsOp(data)
  // Agent 付费卡 / 「直接生成」档把几镜交给画布（D2 第③步）：主进程记了交接、落好了节点，这里开同意并照画布批量那条路发。
  if (op === HAND_OVER_SHOTS_OP) return handOverShotsOp(data)
  // 助手替他「改一块」：填好图上那份草稿、开口问，等他点头；改口了就收回。
  if (op === AREA_EDIT_OP) return editAreaForAgent(data)
  if (op === AREA_EDIT_WITHDRAW_OP) return withdrawAreaEdit(data)
  if (op === 'storyboard.has-design') return hasAgentStoryboardDesign(data)
  if (op === STORYBOARD_CARDS_OP) return readStoryboardCards(data)
  if (op === 'storyboard.read-design') return readAgentStoryboardDesign(data)
  if (op === 'storyboard.read-priced') return readAgentPricedOverview({ ...(typeof data.documentId === 'string' ? { documentId: data.documentId } : {}) })
  if (op === 'storyboard.upsert-design') return withStoryboardRowCosts(data, upsertAgentStoryboardDesign(data))
  if (op === 'storyboard.patch-design') return withStoryboardRowCosts(data, patchAgentStoryboardDesign(data))
  if (op === 'storyboard.extend-design') return withStoryboardRowCosts(data, extendAgentStoryboardDesign(data))
  if (op === 'storyboard.arrange-design') return withStoryboardRowCosts(data, arrangeAgentStoryboardDesign(data))

  // 外部 MCP 宿主触发的纯渲染层副作用（打开凭据页 / 宿主配置已修复提示），落点住在 mcpHostSurfaceOps。
  const hostSurface = handleMcpHostSurfaceOp(op, data)
  if (hostSurface !== null) return hostSurface

  if (planner) {
    const brief = recordOf(data.brief)
    const result = await runStoryboardPlanner({
      target: 'production',
      projectId,
      ...planner,
      canWrite: () => true,
      storyText: typeof brief?.goal === 'string' ? brief.goal : '',
      skill: { key: 'brand.promo', name: '品牌宣传片' },
    })
    if (!result.plan) throw new Error(i18n.t('runtime.capability.storyboardPlanMissing'))
    return { text: result.text, plan: result.plan }
  }
  return dispatchBoundCapability(op, data, { projectId, targetProjectId: projectId || activeId || '', loaded })
}

async function dispatchBoundCapability(op: string, data: CapabilityData, context: {
  projectId: string
  targetProjectId: string
  loaded: ProjectExecutionContext | null
}): Promise<unknown> {
  const { projectId, targetProjectId, loaded } = context
  if ((op === 'document.write' || op === 'canvas.apply') && !savesEditsToProject(projectId)) {
    throw capabilityProjectBindingError(projectId, loaded?.binding.projectId ?? null)
  }
  switch (op) {
    case 'document.write':
      return writeDocument(data, projectId)
    case 'canvas.write':
      return executeCanonicalCanvasPlanPatch({
        projectId,
        input: data.input,
        receiptProposalId: typeof data.receiptProposalId === 'string' ? data.receiptProposalId : 'mcp-canvas-plan:renderer',
        approvalId: typeof data.approvalId === 'string' ? data.approvalId : 'mcp-canvas-plan:renderer',
        ...(typeof data.actionHash === 'string' ? { actionHash: data.actionHash } : {}),
        returnReplacedText: data.returnReplacedText === true,
        loaded,
      })
    case 'canvas.read-doc':
      return useGenerationCanvasStore.getState().readDocumentSnapshot()
    case 'canvas.apply': {
      const patch = externalGraphPatch(data)
      useGenerationCanvasStore.getState().applyExternalGraph(patch)
      return { ok: true }
    }
    case 'spend.confirm':
      return confirmSpendFromMainProcess(data as SpendConfirmPayload)
    case 'generation.gate.confirm':
      return confirmGenerationGateForAgent(data as GenerationGateConfirmPayload)
    case 'generation.gate.withdraw':
      if (typeof data.challengeId === 'string') useSpendConfirmStore.getState().withdrawChallenge(data.challengeId)
      return { ok: true }
    case 'plan.confirm':
      return confirmPlanForAgent(data as PlanConfirmPayload)
    case 'provider.remove.confirm':
      return confirmProviderRemovalForAgent(data)
    case 'timeline.read':
      return readTimeline(data, projectId, loaded)
    case 'timeline.write':
      return writeTimeline(data, targetProjectId, loaded)
    // 返回的是此刻的整份布局：右边那张卡开没开、多宽跟这台机器走（2026-11-13），不是项目里存的。
    case 'layout.read': {
      return { operation: 'read_layout', ok: true, layout: editingLayoutNow(useWorkbenchStore.getState()) }
    }
    // Agent 动作（布局登记表里的 agent 层）：右卡写这台机器，其余随项目落盘。
    case 'layout.write':
      return writeLayout(data)
    case 'asset.read':
      return executeAssetReadTarget(assetReadRequest(data, targetProjectId))
    case 'export.read': {
      const operation = data.operation === 'verify' ? 'verify_render' : 'inspect_export_job'
      return executeExportReadTarget({ projectId: targetProjectId, input: { operation, jobId: data.jobId }, target: { kind: 'export', jobId: data.jobId } })
    }
    case 'production.plan-directions':
      return runDirectionPlanner({ brief: recordOf(data.brief) ?? {}, playbook: recordOf(data.playbook), projectId })
    case 'production.plan-script':
      return { text: await runProductionTextPlanner({ projectId, goal: scriptGoal(recordOf(data.brief) ?? {}) }) }
    case 'production.revise-script':
      return { text: await runProductionTextPlanner(revisionInput(data, projectId)) }
    case 'production.revise-storyboard': {
      const revised = await runProductionTextPlanner({ ...revisionInput(data, projectId), outputFormat: 'storyboard' })
      return parseRevisedStoryboard(revised)
    }
    case 'production.materialize-storyboard':
      return materializeProductionStoryboard(data)
    case 'production.arrange':
      return arrangeProductionShots(data.shotNodeIds)
    case 'production.verify-shots':
      return verifyShotsForProduction(data.shotNodeIds, loaded)
    case 'production.export':
      return exportProductionTimeline(targetProjectId)
    default:
      throw new Error(i18n.t('runtime.capability.unknownOperation', { operation: op }))
  }
}

let unregister: (() => void) | null = null

/** 在 app 启动时注册一次（NomiStudioApp）。重复注册先反注册旧的。preload 无 onApply（老版本）则 no-op。 */
export function registerCapabilityApplyHandler(): void {
  unregister?.()
  unregister = null
  const onApply = getDesktopBridge()?.capability?.onApply
  if (typeof onApply === 'function') {
    unregister = onApply((op, payload) => settleCapabilityApply(() => handleCapabilityApply(op, payload)))
  }
}
