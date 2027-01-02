import type { LaneFailureCode } from '../shared/agentLane/laneToolContract';
import { getDesktopLocale } from '../desktopLocale'
import { uiActionLabel } from '../shared/contracts/uiActionLabels'
import { findInternalId } from '../shared/redaction/internalId'
import { showFirst } from '../shared/agentCapabilities/seenWrite'
import { isCurrentShotWrite } from '../shared/agentCapabilities/isShotWrite'
import type { watchSpendCardClose } from './laneSpendCardClose'
import type { DirectorPreviewSpendBlockReason } from '../shared/director/directorPreviewStatus'
import type { CanvasWriteApprovalAuthority } from '../shared/agentCapabilities/transportContracts'
import { randomUUID } from 'node:crypto'
import type { ProjectBinding } from '../shared/projectBinding'
import type { RuntimeToolCall, RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import type { PiTimelineReadTransportAdapter, PiTimelineWriteTransportAdapter, PreparedTimelineWrite } from '../capabilityCore/timelineTransportAdapters'
import { projectCanonicalCanvasDisplayArgs, type PiCanvasWriteTransportAdapter, type PreparedCanvasWrite } from '../capabilityCore/canvasWriteTransportAdapters'
import type { PiPhase4SurfaceTransportAdapter, PreparedExportWrite } from '../capabilityCore/phase4SurfaceTransportAdapters'
import type { PiGenerationTransportAdapter } from '../capabilityCore/generationTransportAdapters'
import type { ShotCandidateFacts } from '../capabilityCore/generationShotCandidateFacts'
import { rendererDidNotAnswer } from '../capabilityCore/rendererBridge'
import { logWarn } from '../logging/logger'
import type { PiTranscriptReadTransportAdapter } from '../capabilityCore/transcriptReadTransportAdapters'
import type { PiLibrarySearchTransportAdapter } from '../capabilityCore/skillSearchTransportAdapters'
import type { PiSkillWriteTransportAdapter, PreparedSkillWrite } from '../capabilityCore/skillWriteTransportAdapters'
import type { ProjectAgentProposalReceiptService } from '../capabilityCore/projectAgentProposalReceiptStore'
import { committedProjectAgentReceiptMatchesApproval } from '../capabilityCore/projectAgentProposalReceiptCorrelation'
import { modelToolCapabilityId } from '../shared/agentCapabilities/modelFacingTools'
import { residentGenerationUnavailableMessage } from '../capabilityCore/residentSurfaceLifecycle'
import { capabilityContractById } from '../shared/agentCapabilities/registry'
import { LANE_RECEIPT_AUTHORITY_NOTE } from '../shared/agentLane/laneReceiptAuthority'
import { LANE_DEFERRED_TOOL_GROUPS } from './laneToolCatalog'
import { createExtendedLaneTools, LANE_EXTENDED_TOOL_CATALOG } from './laneExtendedTools'
import { LaneDomainFailure, type OpenLaneOptions } from './laneRuntimePort'
import type { LaneEditMemory } from './laneEditMemory'
import { verbToTransportCall, withTimelineHost, type TimelineVerbCall, type VerbTransportCall } from './laneVerbTransport'
import { laneFailureFromDecision } from '../shared/agentLane/laneFailureFromDecision'
import type { EditReader, OwnWrites } from '../shared/agentCapabilities/seenWrite'
import { checkTimelineText, projectTimelineReadResult, timelineTextTargets, TIMELINE_READ_ALIASES } from '../shared/agentCapabilities/timelineRead'
import { offerAddedTimelineTexts } from '../shared/agentCapabilities/timelineWrite'
import { taskReferenceSchema } from '../shared/agentCapabilities/taskReference'
import { GENERATE_USER_DECISION_KEY, type GenerateUserDecision } from '../shared/agentLane/generateUserDecision'
import type { GenerationInvocationContext } from '../shared/agentCapabilities/generationInvocationContext'
import { areaEditOf, decideAreaEdit, requireOneGenerateTarget, type AreaEditPort } from './laneAreaEdit'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import { sentCanvasSelection } from './laneModelContext'
import type { AgentModelEntry } from '../shared/agentCapabilities/availableModels'
import type { DraftShotModelDefaults } from '../shared/agentCapabilities/verbs/draftShotsProjection'
import { waitForJob } from './laneWaitForJob'
import { recordTurnGenerationHold, TURN_GENERATION_HOLD_MESSAGE, TURN_GENERATION_HOLD_NEXT } from './turnGenerationHold'

type Prepared =
  | { kind: 'timeline'; value: PreparedTimelineWrite; writes: OwnWrites | undefined; additions?: EditReader }
  | { kind: 'canvas'; value: PreparedCanvasWrite }
  | { kind: 'export'; value: PreparedExportWrite }
  | { kind: 'skill'; value: PreparedSkillWrite }
  | { kind: 'direct'; value: { call: RuntimeToolCall } }
  /** 这条对话还没看过要改的那几格：不写，执行时把现状当结果交回去。 */
  | { kind: 'seenFirst'; now: string }

type Pending = { call: RuntimeToolCall; prepared: Prepared; approved?: (CanvasWriteApprovalAuthority & { turnId?: string }) | true; generationContext?: GenerationInvocationContext
  receiptClaimed?: boolean
  /** 预检时这条消息带上来的可用模型清单：写镜头工具 的完整名字在它里面查表，执行期用同一份，不重新取。 */
  models: readonly AgentModelEntry[]
  /** 预检时用户给每一种任务设的默认（同名多家时名字主人只多看它，U1）；执行期用同一份，不重新取。 */
  defaults: DraftShotModelDefaults
  /** 停生成：预检时问好的「是不是一样都收不回了」。是 → 不让他再点一次确认。导出和别的任务不问，照旧弹卡。 */
  nothingToRevoke: boolean
  /** `generate` 在预检期就已经有了结局（见 `preflightGenerate`）：execute 只把它交出去，不再碰领域、不再等任何人。 */
  decided?: RuntimeToolDecision }

/** 「这份结果说的是：报价卡已经摆到用户面前，在等他点头」（`mcpGenerationTools` present 分支的 `nextAction`）。 */
function awaitsUserOnSpendCard(result: unknown): boolean {
  return Boolean(result && typeof result === 'object' && (result as { nextAction?: unknown }).nextAction === 'await_user')
}

/** 这一次有没有摆出来过、或已经开跑：账本说不准「一笔都没发」的失败也算。 */
function mayHaveStarted(presented: RuntimeToolDecision): boolean {
  return presented.ok ? (presented.result as { status?: unknown } | null)?.status !== 'nothing_to_generate'
    : presented.code === 'generation_execution_failed' && presented.submissionStarted !== false
}

export interface LaneExtendedDesktopPortsInput {
  binding: ProjectBinding
  /** 这条对话看到的是哪一版时间轴、动过哪几处：写和撤都从它这里补。 */
  memory: LaneEditMemory
  /** These adapters must be minted by the committed Surface/main domain owner. */
  timelineRead: PiTimelineReadTransportAdapter
  timelineWrite: PiTimelineWriteTransportAdapter
  canvasWrite: PiCanvasWriteTransportAdapter
  phase4: PiPhase4SurfaceTransportAdapter
  transcriptRead: PiTranscriptReadTransportAdapter
  librarySearch: PiLibrarySearchTransportAdapter
  skillWrite: PiSkillWriteTransportAdapter
  /** Main generation owner may become ready after the project opens. */
  generation(): PiGenerationTransportAdapter | undefined
  receipts: Pick<ProjectAgentProposalReceiptService, 'read'>
  /**
   * 「这一次出价关了没有」——回合等付费卡时唯一的消息来源，直接看 Run 账本（`laneDesktopSpend.whenCardCloses`）。
   * 卡上每一镜都决定了、点了 ×、计划被取消……哪条路关的都一样：关了就去问宿主逐镜结局。
   */
  spendCard: Readonly<{ whenCardCloses(operationId: string, signal: AbortSignal): ReturnType<typeof watchSpendCardClose> }>
  context?(): LaneComposerContext
  /** 主进程目录投影的可用模型读源；当 `context().availableModels` 省略时由这里补齐。 */
  availableModels?(): readonly AgentModelEntry[]
  /**
   * 用户给每一种任务设的默认（`readLaneDeclaredDefaults`，与宿主补默认问的是同一个解析器）。写镜头工具 只写模型 id
   * 而多家都有时，名字主人只多看这一个事实（U1）。不接 = 空表，多家同名照旧拒。
   */
  modelDefaults?(): DraftShotModelDefaults
  /** 「只改一块」由窗口照画布上那条单张的路办：在这里问创作者、收回这一问。 */
  areaEdit: AreaEditPort
  /**
   * 3D-BOX 花钱闸：这次要生成的镜头里，哪些挂着还没好的参考预演。
   * 出卡**之前**问——问到了就不出卡、不花钱，原因交给模型；问不到（渲染层不在）也不出卡（fail-closed）。
   */
  directorPreviewBlocks?(operationId: string, shotIds: readonly string[] | undefined, candidate: ShotCandidateFacts): Promise<readonly DirectorPreviewBlock[]>
}

export type DirectorPreviewBlock = Readonly<{
  nodeId: string
  shotId?: string
  reason: DirectorPreviewSpendBlockReason | 'unrecognized' | 'not_referenced' | 'duration_mismatch'
  failure?: string
  previewAssetId?: string
  /** duration_mismatch：挂上去的预演有多长、这一镜的候选要生成多长（秒）。 */
  previewSeconds?: number
  shotSeconds?: number
}>

/** 预演挡着的那几镜 → 一句模型读得懂、能照做的话（不出卡、没花钱、下一步是什么）。 */
export function directorPreviewBlockedDecision(blocks: readonly DirectorPreviewBlock[]): Extract<RuntimeToolDecision, { ok: false }> {
  const rendering = blocks.filter((block) => block.reason === 'rendering')
  // 认不得的挡住原因按失败说（fail-closed：照样不出卡，让用户在节点上重渲）
  const failed = blocks.filter((block) => block.reason === 'failed' || block.reason === 'unrecognized')
  const stale = blocks.filter((block) => block.reason === 'stale')
  const unreferenced = blocks.filter((block) => block.reason === 'not_referenced')
  const mismatched = blocks.filter((block) => block.reason === 'duration_mismatch')
  const locale = getDesktopLocale()
  const rerenderLabel = uiActionLabel('directorPreviewRerender', locale)
  const produceLabel = uiActionLabel('directorProduce', locale)
  const retryLabel = uiActionLabel('directorPreviewRetry', locale)
  const readableShotId = (block: DirectorPreviewBlock) => (block.shotId && findInternalId(block.shotId) === null ? block.shotId : null)
  const blockParamId = (block: DirectorPreviewBlock) => (block.shotId ? `shotId=${block.shotId}` : `nodeId=${block.nodeId}`)
  const humanTarget = (list: readonly DirectorPreviewBlock[]) => {
    const ids = list.map(readableShotId)
    return ids.every((id): id is string => id !== null)
      ? ids.join(', ')
      : (list.length === 1 ? 'that video shot' : `${list.length} video shots`)
  }
  if (!rendering.length && !failed.length && stale.length) {
    return { ok: false, code: 'director_preview_pending',
      message: `No spend card was shown and nothing was spent: the 3D-BOX preview attached to ${humanTarget(stale)} is out of date — the user changed the 3D-BOX scene after it was rendered, so generating now would follow the old preview. `
        + `Tell the user to click "${rerenderLabel}" on that video shot (or "${produceLabel}" in the 3D-BOX director view); call generate again once look_at_canvas shows preview=ready.` }
  }
  if (!rendering.length && !failed.length && mismatched.length) {
    const seconds = (value: number | undefined) => `${Number((value ?? 0).toFixed(2))}s`
    const hasInternalOrUnlabeled = mismatched.some((block) => readableShotId(block) === null)
    const detail = mismatched.map((block) => {
      const label = readableShotId(block)
      return `${label ? `shot ${label}` : (mismatched.length === 1 ? 'that video shot' : 'one of the video shots')} is ${seconds(block.previewSeconds)} but ${label ? 'that shot ' : ''}would be generated as ${seconds(block.shotSeconds)}`
    }).join('; ')
    const toolRefs = hasInternalOrUnlabeled
      ? ` Tool arguments (internal, not shown in UI): ${mismatched.map(blockParamId).join(', ')}.`
      : ''
    return { ok: false, code: 'director_preview_pending',
      message: `No spend card was shown and nothing was spent: the 3D-BOX preview for ${detail}. Match length via update_shots (same operationId; include shotId if set) or stage_camera/stage_cast, tell the user, then call generate again.${toolRefs}` }
  }
  if (!rendering.length && !failed.length && unreferenced.length) {
    const ids = unreferenced.map(readableShotId)
    const summary = ids.every((id): id is string => id !== null)
      ? unreferenced.map((block) => `shot ${block.shotId} needs preview video in references`).join('; ')
      : `${unreferenced.length === 1 ? 'that video shot needs' : `${unreferenced.length} video shots need`} preview video in references`
    const toolRefs = ` Tool arguments (internal, not shown in UI): ${unreferenced.map((block) => `${blockParamId(block)}, previewAssetId=${block.previewAssetId}`).join('; ')}.`
    return { ok: false, code: 'director_preview_pending',
      message: `No spend card was shown and nothing was spent: 3D-BOX preview is ready but unused (${summary}). Use update_shots to add previewAssetId in references (video-ref mode, list_models), then call generate.${toolRefs}` }
  }
  const tooLong = failed.filter((block) => block.failure === 'too_long')
  const retryableFailed = failed.filter((block) => block.failure !== 'too_long')
  const parts = [
    rendering.length ? `the 3D-BOX preview for ${humanTarget(rendering)} is still rendering` : '',
    tooLong.length ? `the 3D-BOX preview for ${humanTarget(tooLong)} failed (longer than the 10-second preview limit)` : '',
    retryableFailed.length ? `the 3D-BOX preview for ${humanTarget(retryableFailed)} failed` : '',
  ].filter(Boolean)
  const failedGuidance = tooLong.length && retryableFailed.length
    ? `Shorten ${humanTarget(tooLong)} to <=10s with stage_camera/stage_cast (no retry button); for ${humanTarget(retryableFailed)}, ask the user to click "${retryLabel}" on the 3D-BOX node, then call generate again.`
    : retryableFailed.length
      ? `Tell the user; shorten with stage_camera/stage_cast or ask him to click "${retryLabel}" on the 3D-BOX node, then call generate again.`
      : 'Tell the user; shorten the plan to 10 seconds or less with stage_camera/stage_cast so the preview re-renders automatically, then call generate again.'
  return { ok: false, code: 'director_preview_pending',
    message: `No spend card was shown and nothing was spent: ${parts.join('; ')}. `
      + (failed.length ? failedGuidance : 'Tell the user the preview is still rendering and call generate again once look_at_canvas shows preview=ready.') }
}

function failure(code: LaneFailureCode): Extract<RuntimeToolDecision, { ok: false }> {
  return { ok: false, code, message: code }
}

/**
 * 生成面不在：code 照旧，message 说的是常驻生成面此刻的**相**（按配置关掉 / 还在起 / 装配抛了 /
 * 已停），由 residentSurfaceLifecycle 这一个 owner 回答。模型据此能告诉用户「等一会儿再试」还是
 * 「这个会话没有这条面」，而不是一句零信息的「生成服务暂时不可用」。
 */
function generationSurfaceUnavailable(): Extract<RuntimeToolDecision, { ok: false }> {
  return { ok: false, code: 'generation_surface_unavailable', message: residentGenerationUnavailableMessage() }
}

function rejectPreparation(code: LaneFailureCode): never {
  if (code === 'task_reference_required') throw new LaneDomainFailure({ code,
    message: 'The task reference has no verified domain (task_reference_required).',
    nextAction: 'Read the task result or canvas and copy domain and jobId from taskRef. Do not infer a task ID from a node ID.' })
  throw new LaneDomainFailure({ code, message: `Nomi could not prepare this domain action (${code}).`,
    nextAction: 'Read the current project again and request a new action with the ids it shows now.' })
}

function captureGenerationContext(
  context: LaneComposerContext | undefined,
  models?: readonly AgentModelEntry[],
): GenerationInvocationContext | undefined {
  if (!context) return undefined;
  // 模型名来自当前解析出的可用目录（显示名优先，缺席退回目录 label）：宿主递回给 Agent 的事实要带用户认得的名字。
  const entries = models ?? context.availableModels ?? [];
  const names = Object.fromEntries(entries
    .filter(entry => entry.vendor && (entry.displayName || entry.label))
    .map(entry => [`${entry.vendor}/${entry.modelId}`, (entry.displayName || entry.label) as string]));
  const modelNames = Object.keys(names).length ? { modelNames: names } : {};
  if (context.admissionSurface === 'document' && context.storyboardTarget) {
    const target = structuredClone(context.storyboardTarget);
    return { ...modelNames, storyboardTarget: target, sourceDocument: { documentId: target.sourceDocumentId,
      revision: target.sourceDocumentRevision, contentHash: target.sourceDocumentContentHash } };
  }
  // 渲染层声称的来源文稿。记录与比对用（见 GenerationInvocationContext 的头注释），不是凭据。
  const source = context.admissionSurface === 'document' && context.documentId && context.preconditions?.document
    && typeof context.preconditions.document.contentHash === 'string'
    ? { documentId: context.documentId, revision: context.preconditions.document.revision, contentHash: context.preconditions.document.contentHash }
    : undefined;
  const canvasSubjects = sentCanvasSelection(context)?.subjects;
  return source || modelNames.modelNames || canvasSubjects?.length
    ? { ...modelNames, ...(source ? { sourceDocument: source } : {}), ...(canvasSubjects?.length ? { canvasSubjects } : {}) }
    : undefined;
}

/**
 * One lane boundary over existing executors; it owns no second domain store or mutation path.
 * 模型面是 20 个动词；这里按 `verbToTransportCall` 把动词翻成传输层方法，再交给各领域适配器。
 */
export function createLaneExtendedDesktopPorts(input: LaneExtendedDesktopPortsInput) {
  const byName = new Map(LANE_EXTENDED_TOOL_CATALOG.map(spec => [spec.name, spec]))
  const pending = new Map<string, Pending>()
  /** `check_job` 带 `untilDone` 时等到的那一次读：等在预检期，执行只把它交出去。 */
  const waited = new Map<string, RuntimeToolDecision>()
  /**
   * 已经替他问过、或直接开跑过「再出一版」的镜，按「他说的哪一句 + 哪份方案 + 哪一镜」记。
   * 同一句话助手会办两遍；全自动档里助手自己排的镜头没有报价卡，第二遍就是第二笔钱。只活在这条对话里：重开后续跑的那一轮花钱一律重新点头。
   */
  const retaken = new Set<string>()
  let disposed = false

  /** 模型在索引与 list_models 里看到的那份清单：显式随消息传入的优先，缺席走主进程目录源；都没有才退回空清单。 */
  const currentModels = (): readonly AgentModelEntry[] => input.context?.()?.availableModels ?? input.availableModels?.() ?? []
  const currentDefaults = (): DraftShotModelDefaults => input.modelDefaults?.() ?? {}
  const translate = (wire: RuntimeToolCall, models: readonly AgentModelEntry[], defaults: DraftShotModelDefaults): VerbTransportCall => {
    if (wire.toolName === 'check_job' || wire.toolName === 'cancel_job') {
      const { domain, jobId } = (wire.args ?? {}) as { domain?: unknown; jobId?: unknown }
      if (!taskReferenceSchema.safeParse({ domain, jobId }).success) rejectPreparation('task_reference_required')
    }
    const translated = verbToTransportCall(wire, models, defaults)
    if (!translated) rejectPreparation('capability_unsupported')
    return translated
  }

  /** 私读仅用于核对，不能替会话补已见字段。撤销按当前版和撤销历史判断。 */
  const readNow = (toolCallId: string, signal: AbortSignal, offset = 0) =>
    input.timelineRead.tryExecute({ toolCallId, toolName: TIMELINE_READ_ALIASES.read, args: offset ? { offset } : {} }, signal)
  async function readPage(toolCallId: string, signal: AbortSignal, offset = 0) {
    const now = await readNow(toolCallId, signal, offset)
    if (!now?.ok) throw new LaneDomainFailure({ code: 'capability_target_stale',
      message: 'The current timeline could not be checked. Nothing was changed.',
      nextAction: 'Use read_timeline before retrying.' })
    const page = projectTimelineReadResult(now.result, TIMELINE_READ_ALIASES.read)
    if (page.operation !== 'read_timeline' || (page.nextOffset !== undefined && page.nextOffset <= offset)) rejectPreparation('capability_target_stale')
    return page
  }
  async function prepareTimeline(call: TimelineVerbCall, signal: AbortSignal): Promise<Prepared> {
    const operations = 'operations' in call.args ? call.args.operations : undefined
    const targets = timelineTextTargets(operations ?? [])
    const missing = new Set(targets.keys())
    const additions = operations?.some(op => op.kind === 'text' && op.action === 'add') ? input.memory.reader(call.toolCallId) : undefined
    let revision = operations ? input.memory.seen() : undefined
    let writes: OwnWrites | undefined
    if (missing.size || !revision) {
      const read = await readPage(call.toolCallId, signal)
      if (missing.size && operations) {
        // A missing id may be on a later page. Check all named rows against one revision,
        // but only offer the actual page containing the conflict to this conversation.
        const pages = new Map<string, typeof read>()
        const textClips: typeof read.textClips = []
        let page = read
        for (;;) {
          for (const clip of page.pictures) missing.delete(clip.id)
          for (const clip of page.sounds) missing.delete(clip.id)
          for (const clip of page.textClips) if (missing.delete(clip.id)) {
            pages.set(clip.id, page)
            textClips.push(clip)
          }
          if (!missing.size || page.nextOffset === undefined) break
          page = await readPage(call.toolCallId, signal, page.nextOffset)
          if (page.revision !== read.revision) rejectPreparation('capability_target_stale')
        }
        const check = checkTimelineText(targets, { ...read, textClips }, input.memory.reader(call.toolCallId), revision)
        if (check.action === 'refresh') {
          const conflict = check.conflicts.find(item => item.why === 'changed') ?? check.conflicts[0]
          const target = conflict.target
          const current = target[0] === 'timeline' && target[1] === 'text' ? pages.get(target[2]) : read
          const now = input.memory.show(current, call.toolCallId)
          if (check.unseenOnly) return { kind: 'seenFirst', now }
          throw new LaneDomainFailure(laneFailureFromDecision({
            toolName: call.toolName, code: 'timeline_edited_since_seen',
            ...(check.changedSinceSeen && target[0] === 'timeline' && target[1] === 'text' && pages.has(target[2])
              ? { staleReason: 'creator_hand_edit' as const } : {}),
            message: undefined, now,
            fallbackCode: 'capability_target_stale', nextAction: 'Use the current timeline to revise the edit.',
          }))
        }
        writes = check.permit
      }
      if (!revision || operations?.every(op => op.kind === 'text' && op.action === 'edit')) revision = read.revision
    }
    if (!revision) rejectPreparation("capability_target_stale")
    const prepared = await input.timelineWrite.prepare(withTimelineHost(call, { revision, lastChange: input.memory.lastChange }), signal)
    if (!prepared) rejectPreparation('capability_unsupported')
    return { kind: 'timeline', value: prepared, writes, additions }
  }

  const toolLifecycle: Required<NonNullable<OpenLaneOptions['toolLifecycle']>> = {
    conversationClosed: input.memory.conversationClosed,
    modelInput: input.memory.modelInput,
    async prepare(wire, signal) {
      const spec = byName.get(wire.toolName)
      if (!spec) return
      if (disposed || signal.aborted) rejectPreparation('capability_cancelled')
      if (pending.has(wire.toolCallId)) rejectPreparation('capability_authority_invalid')
      if (wire.toolName === 'generate' && input.context?.()?.generationHeld) throw new LaneDomainFailure({
        code: 'generation_held_by_user', message: TURN_GENERATION_HOLD_MESSAGE, nextAction: TURN_GENERATION_HOLD_NEXT,
      })
      // 契约 parse 失败抛的是裸 `ZodError`：由 lane 宿主的 before_tool 边界（`laneToolInputBoundary`）
      // 换成和 pi 校验同一份「哪个字段 · 该填什么」正文并记进熔断——这里不再各自包一层。
      const call = { ...wire, args: spec.schema.parse(wire.args) }
      const contract = capabilityContractById(modelToolCapabilityId(spec, call.args))
      if (!contract) rejectPreparation('capability_unsupported')
      if (contract.effect === 'read') return
      if (call.toolName === 'generate') requireOneGenerateTarget(call.args)
      const models = currentModels()
      const defaults = currentDefaults()
      const translated = translate(call, models, defaults)
      const { lane, call: transport } = translated
      let prepared: Prepared
      if (translated.lane === 'timeline') {
        prepared = await prepareTimeline(translated.call, signal)
      } else if (lane === 'canvas') {
        const value = await input.canvasWrite.prepare(transport, signal)
        if (!value) rejectPreparation('capability_unsupported')
        prepared = { kind: 'canvas', value }
      } else if (lane === 'export') {
        const value = await input.phase4.prepareWrite(transport, signal)
        if (!value) rejectPreparation('capability_unsupported')
        prepared = { kind: 'export', value }
      } else if (lane === 'skillWrite') {
        const dirName = String((call.args as { dirName?: unknown }).dirName ?? '')
        const value = await input.skillWrite.prepare(transport, { target: { kind: 'skill', dirName }, preconditions: {} }, signal)
        if (!value) rejectPreparation('capability_unsupported')
        prepared = { kind: 'skill', value }
      } else {
        // Draft creation, generation planning and the model-setup panel have their own durable domain owner.
        prepared = { kind: 'direct', value: { call } }
      }
      const nothingToRevoke = call.toolName === 'cancel_job' && prepared.kind === 'direct'
        && (await input.generation()?.stopHasNothingToRecall?.(String((call.args as { jobId?: unknown }).jobId ?? ''), signal) ?? false)
      if (disposed || signal.aborted) rejectPreparation('capability_cancelled')
      pending.set(call.toolCallId, { call, prepared, models, defaults, nothingToRevoke, generationContext: captureGenerationContext(input.context?.(), models) })
    },
    async approved(call, record, host) {
      if (host && call.toolName === 'check_job' && (call.args as { untilDone?: unknown } | null)?.untilDone === true) {
        waited.set(call.toolCallId, await waitForJob({ look: () => executeRead(call, host.signal), userWrote: host.userWrote, onProgress: host.onProgress, signal: host.signal }))
        return
      }
      const entry = pending.get(call.toolCallId)
      if (!entry) return
      if (entry.approved || entry.receiptClaimed || disposed || entry.call.toolName !== call.toolName) rejectPreparation('capability_authority_invalid')
      if (entry.prepared.kind === 'direct' || entry.prepared.kind === 'seenFirst') {
        // The lane's approval note is already durable before this callback; no G5 journal is fabricated.
        entry.approved = true
        if (isCurrentShotWrite(entry.call.toolName) || entry.call.toolName === 'generate') {
          entry.generationContext = { ...entry.generationContext, turnId: host?.turnId, editReader: input.memory.reader(call.toolCallId) }
        }
        if (entry.call.toolName === 'generate' && host) entry.decided = await preflightGenerate(entry, host)
        return
      }
      const approval: CanvasWriteApprovalAuthority = { approvalId: `approval-${randomUUID()}`,
        receiptProposalId: `receipt-${randomUUID()}`, actionHash: entry.prepared.value.invocation.actionHash }
      entry.receiptClaimed = true
      await record(LANE_RECEIPT_AUTHORITY_NOTE, { ...approval, toolCallId: call.toolCallId })
      // Abort/settlement may have run while persistence was in flight.
      if (disposed || host?.signal?.aborted || pending.get(call.toolCallId) !== entry) rejectPreparation('capability_cancelled')
      // 时间轴写入的轮次编号不进审批日志。
      entry.approved = entry.prepared.kind === 'timeline' && host?.turnId ? { ...approval, turnId: host.turnId } : approval
    },
    settled(call) { pending.delete(call.toolCallId); waited.delete(call.toolCallId) },
    nothingToRevoke: (toolCallId) => pending.get(toolCallId)?.nothingToRevoke ?? false,
    displayArgs(toolCallId) {
      const entry = pending.get(toolCallId)
      if (!entry || entry.prepared.kind !== 'canvas') return undefined
      return projectCanonicalCanvasDisplayArgs(entry.call.args, entry.prepared.value.invocation.input)
    },
  }

  /**
   * `generate` 的全部「等人」都发生在这里——`before_tool` 里，**不计入工具超时**（2026-09-22 裁决 A）。
   *
   * 此前这一步住在 execute 里：报价卡那条路以「错误 + STOP」把回合当场结束（用户点完「生成」之后没有回合接结果），
   * 文稿方案那条路干脆在工具执行里等用户点头，撞 60 秒写类预算——三轮实测一次没成过。
   *
   * 顺序：present（卡出现）→ 卡真的在等人才向闸借一次等待 → 等到账本里**这一次出价**不再开着。
   * 用户手快、在借到等待之前就点完了也接得住：结论在账本里，不在一次会错过的递送里（2026-10-05 删掉转接表）。
   * 全自动档由策略当场决完、文稿方案在它自己的确认里等完——这两条路 present 返回时就已经有结局，不借等待。
   */
  async function preflightGenerate(entry: Pending, host: NonNullable<Parameters<NonNullable<OpenLaneOptions['toolLifecycle']>['approved']>[2]>): Promise<RuntimeToolDecision> {
    const area = areaEditOf(entry.call.args)
    if (area) return decideAreaEdit(area, host, input.areaEdit, (said) => recordTurnGenerationHold(input.context?.(), said))
    const generation = input.generation()
    if (!generation) return generationSurfaceUnavailable()
    const args = entry.call.args as { operationId?: unknown; shotIds?: unknown; anotherTake?: unknown }
    const names = Array.isArray(args.shotIds) ? args.shotIds.filter((value): value is string => typeof value === 'string') : undefined
    let operationId = String(args.operationId ?? '').trim()
    const preview = async (id: string, shotIds: readonly string[] | undefined): Promise<Extract<RuntimeToolDecision, { ok: false }> | undefined> => {
      if (!input.directorPreviewBlocks) return
      let blocks: readonly DirectorPreviewBlock[]
      try {
        // 只读：候选里每一镜带了哪些素材、要生成多长。写者仍只有改稿入口。
        if (!generation.readShotCandidateFacts) throw new Error('director_preview_candidate_unreadable')
        const candidate = await generation.readShotCandidateFacts(id)
        blocks = await input.directorPreviewBlocks(id, shotIds, candidate)
      } catch (error) {
        // 「过会儿再试」只对窗口这一刻没答上来说；别的再叫一次还是一样，照实说没开始、他还能怎么生成。
        if (rendererDidNotAnswer(error)) return { ok: false, code: 'director_preview_pending', message: 'No spend card was shown and nothing was spent: Nomi could not check whether the 3D-BOX previews for these shots are ready. Call generate again in a moment.' }
        logWarn('agent', 'preview-check-failed', undefined, error)
        return { ok: false, code: 'generation_not_started', message: 'No spend card was shown and nothing was spent: Nomi could not read these shots, and calling generate again will not change that. Tell the user generation did not start and that he can still generate these shots from their cards on the canvas.' }
      }
      if (blocks.length) return directorPreviewBlockedDecision(blocks)
    }
    if (operationId) {
      const blocked = await preview(operationId, names)
      if (blocked) return blocked
    }
    // Resolve canvas ids before checking previews and waiting for the real offer.
    // 核对的时候就占上，没问成再放开：先问后记的话，同一批里的两次调用都会过这道检查。
    let takes: string[] = []
    let offered = false
    const checkPresentation: NonNullable<GenerationInvocationContext['checkPresentation']> = async (id, shotIds, called = shotIds) => {
      if (args.anotherTake === true) {
        const words = host.wordsId()
        const claimed = shotIds.map((shotId) => JSON.stringify([words, id, shotId]))
        const again = called.filter((_, index) => retaken.has(claimed[index]!))
        if (again.length) return { ok: false, code: 'generation_not_started', message: `Another take of ${again.join(', ')} was already offered or started for what he last said. Nothing new was sent and nothing more was spent. Do not call generate again for ${again.length === 1 ? 'it' : 'them'}: tell him where it stands. One more take needs him to ask for it in a new message.` }
        takes = claimed
        for (const take of takes) retaken.add(take)
      }
      if (operationId === id && (!names || (names.length === shotIds.length && names.every((name, i) => name === shotIds[i])))) return
      operationId = id
      return preview(id, shotIds)
    }
    const { call: transport } = translate(entry.call, entry.models, entry.defaults)
    let card: ReturnType<typeof input.spendCard.whenCardCloses> | undefined
    try {
      const presented = await generation.tryExecute(transport, host.signal, { ...entry.generationContext, checkPresentation }) ?? generationSurfaceUnavailable()
      if (!presented.ok || !awaitsUserOnSpendCard(presented.result)) {
        offered = mayHaveStarted(presented)
        return presented
      }
      const decided = (userDecision: GenerateUserDecision): RuntimeToolDecision =>
        ({ ok: true, result: { ...(presented.result as Record<string, unknown>), [GENERATE_USER_DECISION_KEY]: userDecision } })
      if (!host.canAskUser) {
        // 卡摆出去了却没有人能点它（没有窗口的 lane）：收回这次出价，照实说。这是真错误，error 形状是对的。
        await generation.withdrawPresentation(operationId, 'stopped')
        return { ok: false, code: 'generation_approval_unavailable', message: 'This session has no window where the user could approve the spend, so nothing was generated.' }
      }
      const wait = host.waitForUser()
      card = input.spendCard.whenCardCloses(operationId, host.signal)
      void card.closed.then(() => { wait.settle({ kind: 'card-closed' }) })
      const outcome = await wait.outcome
      // 卡关了（每一镜都决定了 / × / 计划被取消——关它的那条路已经把账本写好了）：每一镜的结局只问宿主，这里不替它说。
      if (outcome.kind === 'card-closed') {
        offered = true
        await card.settled
        if (host.signal.aborted) return { ok: false, code: 'generation_cancelled', message: 'generation_cancelled', denied: true }
        const shots = await generation.readPresentationOutcome(operationId)
        // 读不到结局就不编：卡上可能已经有镜在生成，照实说「结果要去核对」，而不是「都开始了」或「什么都没发生」。
        if (!shots) return { ok: false, code: 'generation_execution_failed', message: 'generation_execution_failed' }
        return decided({ outcome: 'card_closed', shots })
      }
      // 另外两种结局（用户打了字 / 回合被停下）同样不是「不要这份草稿」：收回的只是这一次出价（没决定的镜不生成），计划留着。
      if (outcome.kind === 'redirected') {
        offered = true
        recordTurnGenerationHold(input.context?.(), outcome.text)
        await generation.withdrawPresentation(operationId, 'user_wrote')
        const shots = await generation.readPresentationOutcome(operationId)
        return decided({ outcome: 'redirected', ...(shots ? { shots } : {}) })
      }
      // 回合被停下 / 窗口关了：**不等**收回落盘就把钩子还给 pi。这一支多半跑在退出路上，等它就是让 pi 的
      // abort 收不了尾——进程带着一个 `cancel_requested` 的半截回合退出，重开后这条对话永远停在「在跑」，
      // 用户之后打的每一句都安静地排在后面（走查 agent-spend-waiting-owner 实测）。收回本身是幂等的，
      // 这里没赶上的那一次由启动清扫（`stalePresentationSweep`）兜住。
      void generation.withdrawPresentation(operationId, 'stopped').catch(() => undefined)
      return { ok: false, code: 'generation_cancelled', message: 'generation_cancelled', denied: true }
    } finally {
      if (!offered) for (const take of takes) retaken.delete(take)
      card?.dispose()
    }
  }

  async function executeRead(call: RuntimeToolCall, signal: AbortSignal, onProgress?: (note: string) => void): Promise<RuntimeToolDecision> {
    const { lane, call: transport } = translate(call, currentModels(), currentDefaults())
    if (lane === 'transcript') return await input.transcriptRead.tryExecute(transport, signal, onProgress) ?? failure('capability_unsupported')
    if (lane === 'librarySearch') return await input.librarySearch.tryExecute(transport) ?? failure('capability_unsupported')
    if (lane === 'media' || lane === 'export') return await input.phase4.tryExecuteRead(transport, signal) ?? failure('capability_unsupported')
    if (lane === 'generation') {
      return await input.generation()?.tryExecute(transport, signal) ?? generationSurfaceUnavailable()
    }
    return failure('capability_unsupported')
  }

  async function execute(call: RuntimeToolCall, signal: AbortSignal, onProgress?: (note: string) => void): Promise<RuntimeToolDecision> {
    if (disposed || signal.aborted) return failure('capability_cancelled')
    const spec = byName.get(call.toolName)
    if (!spec) return failure('capability_unsupported')
    // Compare the same schema-normalized arguments captured during prepare. Zod
    // may materialize defaults/normalization, so comparing the raw wire object
    // would reject an otherwise identical approved call.
    const normalizedCall = { ...call, args: spec.schema.parse(call.args) }
    const contract = capabilityContractById(modelToolCapabilityId(spec, normalizedCall.args))
    if (!contract) return failure('capability_unsupported')
    // 读走 `executeRead`：路由判据是**动词声明翻出来的 lane**（`translate`，20 动词那张传输表），
    // 不再是这里按 `internalGroup` 手写的分支树。`origin/main` 那棵树里的 `production` 一支随
    // 37 个内部名一起退役（v2 的声明里没有 `production` 组）；生成面不在时的那句相由
    // `generationSurfaceUnavailable()` 说（#785 的 owner），在 `executeRead` 里。
    if (contract.effect === 'read') return waited.get(call.toolCallId) ?? executeRead(normalizedCall, signal, onProgress)
    const entry = pending.get(call.toolCallId)
    if (!entry?.approved || entry.call.toolName !== normalizedCall.toolName
      || JSON.stringify(entry.call.args) !== JSON.stringify(normalizedCall.args)) return failure('capability_authority_invalid')
    // Consume before crossing the domain boundary. Even an exception cannot reuse this approval.
    pending.delete(call.toolCallId)
    const { prepared, approved } = entry
    let result: RuntimeToolDecision
    if (prepared.kind === 'direct') {
      // `generate` 的结局在预检期就定了（`preflightGenerate`）：这里**没有任何等待**，也不再碰一次领域——
      // 再 present 一次会把用户刚答完的那张卡重新摆出来。
      if (entry.decided) return entry.decided
      // 传输方法名同样由声明翻（`translate`），不按组名手写；生成面不在 → #785 那句「此刻是哪个相」。
      const translated = translate(normalizedCall, entry.models, entry.defaults)
      const { call: transport } = translated
      const resolvedModels = translated.lane === 'generation' ? translated.resolvedModels : undefined
      result = await input.generation()?.tryExecute(transport, signal, entry.generationContext) ?? generationSurfaceUnavailable()
      // Agent 写的不是完整名字、被认出来的：回执里照实说落成了谁（下次照抄完整名字）。
      if (result.ok && resolvedModels?.length && result.result && typeof result.result === 'object') {
        result = { ...result, result: { ...(result.result as Record<string, unknown>), modelNamesResolved: resolvedModels } }
      }
    } else if (prepared.kind === 'seenFirst') {
      result = { ok: true, result: showFirst(prepared.now) }
    } else {
      if (approved === true) return failure('capability_authority_invalid')
      switch (prepared.kind) {
        case 'timeline':
          input.memory.startTurn(approved.turnId)
          result = await input.timelineWrite.execute(prepared.value, approved, signal)
          if (result.ok && prepared.additions && !signal.aborted) {
            offerAddedTimelineTexts(prepared.additions, prepared.value.invocation.input, result.result)
          }
          if (result.ok && prepared.writes) input.memory.written(prepared.writes)
          if (!result.ok) input.memory.refused(result, prepared.value.invocation.input)
          // 他中途动过：没落，把现在的时间轴一起交回去。读不到就照原样拒，也不算看过。
          if (!result.ok && result.code === 'stale_revision') {
            const now = await readNow(call.toolCallId, signal)
            if (now?.ok) result = { ok: false, code: 'timeline_edited_since_seen', now: input.memory.show(now.result, call.toolCallId) }
          }
          break
        case 'canvas': result = await input.canvasWrite.execute(prepared.value, approved, signal); break
        case 'export': result = await input.phase4.executeWrite(prepared.value, approved, signal); break
        case 'skill': result = await input.skillWrite.execute(prepared.value, approved, signal); break
      }
      if (result.ok && (prepared.kind === 'canvas' || prepared.kind === 'export')) {
        if (!committedProjectAgentReceiptMatchesApproval(input.binding, input.receipts.read(), approved)) {
          return failure('capability_receipt_unresolved')
        }
      }
    }
    return result
  }

  return { tools: createExtendedLaneTools({ execute, isGenerationHeld: () => Boolean(input.context?.()?.generationHeld) }), toolLifecycle, groups: LANE_DEFERRED_TOOL_GROUPS,
    dispose() { disposed = true; pending.clear(); waited.clear() },
  }
}
