import { parseSurfacePortFailure, surfacePortFailureAdvice } from '../shared/surfacePortBinding'
import { ignoreExpectedError } from '../shared/expectedError'
import { committedProjectAgentReceiptMatchesApproval } from '../capabilityCore/projectAgentProposalReceiptCorrelation'
import type { CanvasWriteApprovalAuthority } from '../shared/agentCapabilities/transportContracts'
import { randomUUID } from 'node:crypto'
import type { ProjectSurfaceSession } from '../capabilityCore/canvasReadSurfaceRegistry'
import type { ProjectBinding } from '../shared/projectBinding'
import { CANVAS_READ_CAPABILITY, canvasReadResultSchema } from '../shared/agentCapabilities/canvasRead'
import type { CanvasTextSeenEntry } from '../shared/agentCapabilities/canvasReadCompact'
import {
  canvasTextFieldDigests,
  canvasTextSeenKey,
  createSeenBaselineStore,
  judgeSeenWriteAdmission,
  type SeenWriteBaseline,
} from '../shared/agentCapabilities/seenWriteAdmission'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import type { ProjectAgentApprovalPolicy } from '../shared/agentCapabilities/capabilityApprovalPolicy'
import type { RuntimeToolCall, RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import type { CanvasWriteResult } from '../shared/agentCapabilities/canvasWrite'
import { DIRECTOR_WRITE_CAPABILITY, type DirectorWriteResult } from '../shared/agentCapabilities/directorWrite'
import type { DocumentWriteResult } from '../shared/agentCapabilities/documentWrite'
import { LaneDomainFailure, type OpenLaneOptions } from './laneRuntimePort'
import { laneFailureFromDecision } from '../shared/agentLane/laneFailureFromDecision'
import { createDocumentLaneTools } from './laneDocumentTools'
import { createCanvasLaneTools } from './laneCanvasTools'
import { createTimelineLaneTools } from './laneTimelineTools'
import type { DesktopCanvasReadRuntime } from '../capabilityCore/canvasReadMainRuntime'
import { canvasReadSurfaceRuntime } from '../capabilityCore/canvasReadSurfaceRuntime'
import { createPiCanvasReadTransportAdapter } from '../capabilityCore/canvasReadTransportAdapters'
import { createPiDocumentReadTransportAdapter } from '../capabilityCore/documentReadTransportAdapters'
import { createPiDocumentWriteTransportAdapter, type PreparedDocumentWrite } from '../capabilityCore/documentWriteTransportAdapters'
import { createPiCanvasWriteTransportAdapter, type PreparedCanvasWrite, } from '../capabilityCore/canvasWriteTransportAdapters'
import { createPiTimelineReadTransportAdapter, createPiTimelineWriteTransportAdapter } from '../capabilityCore/timelineTransportAdapters'
import { createPiPhase4SurfaceTransportAdapter } from '../capabilityCore/phase4SurfaceTransportAdapters'
import { createPiTranscriptReadTransportAdapter } from '../capabilityCore/transcriptReadTransportAdapters'
import { createPiLibrarySearchTransportAdapter } from '../capabilityCore/skillSearchTransportAdapters'
import { createPiSkillWriteTransportAdapter } from '../capabilityCore/skillWriteTransportAdapters'
import { requestRenderer } from '../capabilityCore/rendererBridge'
import type { PiGenerationTransportAdapter, ShotCandidateFacts } from '../capabilityCore/generationTransportAdapters'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from './laneExtendedDesktopPorts'
import { toSemanticInput } from '../shared/agentCapabilities/modelFacingTools'
import { createAskUserLaneTools } from './laneAskUserTool'
import { recordTurnGenerationHold } from './turnGenerationHold'
import { specsForCapability } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { bindLaneTool } from './laneRuntimePort'
import { LANE_RECEIPT_AUTHORITY_NOTE } from '../shared/agentLane/laneReceiptAuthority'
import { laneToolMutates } from '../shared/agentLane/laneToolContract'
import type { ProjectAgentProposalReceiptService } from '../capabilityCore/projectAgentProposalReceiptStore'
import type { ResidentGenerationAdapterFactory } from '../capabilityCore/residentGenerationAdapterFactory'
import { documentProposalReceiptFor, prepareDocumentProposalReceipt, commitDocumentProposalReceipt, abandonDocumentProposalReceipt } from '../capabilityCore/projectAgentDocumentReceipt'

/**
 * 判决 → 结果，失败就抛成模型看得懂的那种失败。
 *
 * 2026-09-18：这里原本写的是 `message: advice?.message ?? decision?.message ?? '…'`，
 * **少了一道判断**——兄弟出口 `laneExtendedTools.ts` 有 `decision.message !== decision.code`，
 * 认出裸码就丢掉；这里没有。于是当它不是 surface-port 失败（拿不到 advice）、而 `decision.message`
 * 恰好是裸码时（传输适配器里有 9 处写着 `message: code`），**裸码原样抵达模型**。
 * 文档 / 画布 / 时间轴三条 lane 走的正是这个出口。
 *
 * 同一件事修在一个调用点、兄弟调用点没跟上，而且两边都不报错——这是 09-18 当天撞见的第三次同一形状。
 * 所以两个出口现在都收敛到 `laneFailureFromDecision`，判断只有一份。
 */
function resultOf(decision: RuntimeToolDecision | null, toolName: string): unknown {
  if (!decision?.ok) {
    const failure = parseSurfacePortFailure(decision)
    const advice = failure ? surfacePortFailureAdvice(failure) : undefined
    throw new LaneDomainFailure(laneFailureFromDecision({
      toolName,
      code: decision?.code,
      message: decision?.message,
      // 准入码与字段事实两个出口一起带（2026-11-07）：只在一个出口带，就是 09-18 那个「兄弟出口没跟上」的形状。
      admission: decision?.admission,
      issues: decision?.issues,
      problem: decision?.problem,
      diagnostics: decision?.diagnostics,
      ...(decision?.staleReason ? { staleReason: decision.staleReason } : {}),
      ...(decision && typeof decision.submissionStarted === 'boolean' ? { submissionStarted: decision.submissionStarted } : {}),
      fallbackCode: 'capability_unsupported',
      ...(advice ? { advice } : {}),
      nextAction: 'Review the requested action and select a supported capability before trying again.',
      ...(failure?.reason ? { reason: failure.reason } : {}),
    }))
  }
  return decision.result
}

/** Verified Surface adapters own authority. The lane supplies approval and ordering. */
export function createDesktopLaneTools(input: {
  imageInput?(): import('../ai/agentUserContent').ImageInputSupport
  session: ProjectSurfaceSession
  binding: ProjectBinding
  surface: DesktopCanvasReadRuntime
  context(): LaneComposerContext
  receipts: ProjectAgentProposalReceiptService
  generationFactory: () => ResidentGenerationAdapterFactory['factory'] | undefined
  /** 回合等付费卡时问「这一次出价关了没有」的地方（`laneDesktopSpend.whenCardCloses`，直接看 Run 账本）。 */
  spendCard: LaneExtendedDesktopPortsInput['spendCard']
  /**
   * 用户此刻选的审批档位。和 `laneHost` 的 `approval.policy` **同一个来源**（宿主持有的
   * `composer.approvalPolicy`），因为它们回答的是同一个问题的两半：工具审批那一半问
   * 「这一步要不要停下来问」，这一半问「这笔钱要不要停下来问」。两半读同一份快照，
   * 用户就不会遇到「档位在一处生效、在另一处没生效」。
   */
  approvalPolicy(): ProjectAgentApprovalPolicy
  /** 用户给每一种任务设的默认（与系统提示词里那一段同一个来源）；`draft_shots` 同名多家时只多看它（U1）。 */
  modelDefaults: LaneExtendedDesktopPortsInput['modelDefaults']
  /** 主进程目录投影的可用模型读源；当本轮消息省略 `availableModels` 时由这里直接提供。 */
  availableModels?: LaneExtendedDesktopPortsInput['availableModels']
}) {
  if (!input.surface.surfacePortRuntime) throw new Error('surface_port_unavailable')
  const surfacePortRuntime = input.surface.surfacePortRuntime
  const shared = { registry: canvasReadSurfaceRuntime.registry, session: input.session,
    requestId: `lane-${randomUUID()}`, executor: input.surface.executor }
  const canvasRead = createPiCanvasReadTransportAdapter(shared)
  const documentRead = createPiDocumentReadTransportAdapter(shared)
  const documentWrite = createPiDocumentWriteTransportAdapter(shared)
  const canvasWrite = createPiCanvasWriteTransportAdapter({ ...shared, surfacePortRuntime })
  const timelineRead = createPiTimelineReadTransportAdapter(shared)
  const timelineWrite = createPiTimelineWriteTransportAdapter(shared)
  const phase4 = createPiPhase4SurfaceTransportAdapter(shared)
  const transcriptRead = createPiTranscriptReadTransportAdapter(input.binding.projectId)
  const librarySearch = createPiLibrarySearchTransportAdapter()
  const skillWrite = createPiSkillWriteTransportAdapter({ binding: input.binding })
  const preparedDocuments = new Map<string, PreparedDocumentWrite>()
  const preparedCanvases = new Map<string, PreparedCanvasWrite>()
  const preparedTextBaselines = new Map<string, SeenWriteBaseline>()
  const seenBaselines = createSeenBaselineStore()
  let pendingSelectedRead: Promise<void> | undefined
  const approvals = new Map<string, CanvasWriteApprovalAuthority>()
  const approvedCalls = new Set<string>()
  const documentReceipts = new Map<string, { proposal: ReturnType<typeof documentProposalReceiptFor>; prepared: ReturnType<typeof prepareDocumentProposalReceipt>; approvalId: string }>()

  const readLiveTextNode = async (nodeId: string, toolCallId: string, signal: AbortSignal): Promise<{ text: string; truncated: boolean } | null> => {
    try {
      const readDecision = await canvasRead.tryExecute({
        toolCallId,
        toolName: CANVAS_READ_CAPABILITY.aliases.pi,
        args: {},
      }, signal)
      if (!readDecision?.ok) return null
      const parsed = canvasReadResultSchema.safeParse(readDecision.result)
      if (!parsed.success) return null
      const node = parsed.data.nodes.find((item) => item.id === nodeId && item.kind === 'text')
      if (!node) return null
      return { text: node.text ?? '', truncated: Boolean(node.textTruncated) }
    } catch {
      return null
    }
  }

  const recordCanvasProjected = (entries: readonly CanvasTextSeenEntry[]): void => {
    for (const entry of entries) {
      seenBaselines.recordSeen(canvasTextSeenKey(entry.id), {
        digests: canvasTextFieldDigests(entry.text),
        truncated: entry.truncated,
      })
    }
  }

  const onTurnActivated = (context: LaneComposerContext): void => {
    const selectedIds = (context.contextSnapshot?.handles ?? [])
      .filter((handle) => handle.kind === 'canvasNode' && typeof handle.targetId === 'string' && handle.targetId.trim().length > 0)
      .map((handle) => handle.targetId.trim())
    if (selectedIds.length === 0) return
    const selectedSet = new Set(selectedIds)
    const run = (async () => {
      try {
        const sessionSignal = canvasReadSurfaceRuntime.registry.resolveProjectSession(input.session).signal
        const readDecision = await canvasRead.tryExecute({
          toolCallId: `seen-select-${randomUUID()}`,
          toolName: CANVAS_READ_CAPABILITY.aliases.pi,
          args: {},
        }, sessionSignal)
        if (!readDecision?.ok) return
        const parsed = canvasReadResultSchema.safeParse(readDecision.result)
        if (!parsed.success) return
        for (const node of parsed.data.nodes) {
          if (node.kind !== 'text' || !selectedSet.has(node.id)) continue
          seenBaselines.recordSeen(canvasTextSeenKey(node.id), {
            digests: canvasTextFieldDigests(node.text ?? ''),
            truncated: Boolean(node.textTruncated),
          })
        }
      } catch (error) {
        ignoreExpectedError('seen-selected-read-failed', error)
      }
    })()
    pendingSelectedRead = run.finally(() => {
      if (pendingSelectedRead === run) pendingSelectedRead = undefined
    })
  }

  const refuseStaleTextNode = (
    nodeId: string,
    reason: 'target_changed' | 'unseen_must_read_first' | 'truncated_not_seen_in_full',
    live: { text: string; truncated: boolean },
  ): never => {
    seenBaselines.recordSeen(canvasTextSeenKey(nodeId), {
      digests: canvasTextFieldDigests(live.text),
      truncated: live.truncated,
    })
    const isHandEditGuard = reason === 'target_changed' || reason === 'unseen_must_read_first'
    const message = reason === 'truncated_not_seen_in_full'
      ? (live.truncated
          ? `This text node (${nodeId}) exceeds the read limit (showing first ${live.text.length} chars, truncated), so nothing was changed. Truncated current text:\n${live.text}`
          : `This text node (${nodeId}) was previously shown truncated, not in full, so nothing was changed. Full current text:\n${live.text}`)
      : reason === 'unseen_must_read_first'
        ? (live.truncated
            ? `You have not read this text node (${nodeId}) in the current session (for example after Nomi reopened), and it exceeds the read limit (showing first ${live.text.length} chars, truncated), so nothing was changed. Truncated current text:\n${live.text}`
            : `You have not read this text node (${nodeId}) in the current session (for example after Nomi reopened), and it already has content that the creator may have edited, so nothing was changed. Current text:\n${live.text}`)
        : `The creator edited this text node (${nodeId}) since you last saw it, so nothing was changed. Current text:\n${live.text}`
    const nextAction = reason === 'truncated_not_seen_in_full' || (reason === 'unseen_must_read_first' && live.truncated)
      ? (live.truncated
          ? 'Do not blindly replace a node longer than the read limit; use mode="append" or ask the creator to trim or edit it directly.'
          : 'Revise your replacement against the full current text above so nothing is lost, then call write_node_text again.')
      : reason === 'unseen_must_read_first'
        ? 'Adapt your edit to preserve the creator\'s content, then call write_node_text again.'
        : 'Adapt your edit to keep the creator\'s changes, then call write_node_text again.'
    throw new LaneDomainFailure({
      code: 'capability_target_stale',
      ...(isHandEditGuard ? { staleReason: 'creator_hand_edit' as const } : {}),
      message,
      nextAction,
    })
  }

  const tools = [
    ...createDocumentLaneTools({
      read: async (scope, context) => resultOf(await documentRead.tryExecute({
        toolCallId: context.toolCallId, toolName: 'nomi_document_read', args: { scope },
      }, input.context().documentId ?? '', context.signal), 'read_script'),
      write: async (_value, context) => {
        const prepared = preparedDocuments.get(context.toolCallId)
        const receipt = documentReceipts.get(context.toolCallId)
        if (!prepared || !receipt || !approvedCalls.delete(context.toolCallId)) throw new Error('capability_authority_invalid')
        preparedDocuments.delete(context.toolCallId)
        // A thrown/unknown result leaves preparing evidence; only a definite
        // refusal can abandon it. Cancellation after dispatch is not a refusal.
        const decision = await documentWrite.execute(prepared, context.signal)
        if (!decision.ok && decision.code !== 'capability_receipt_unresolved') {
          abandonDocumentProposalReceipt(input.receipts, receipt.prepared, receipt.proposal, receipt.approvalId)
        }
        const result = resultOf(decision, 'write_script') as DocumentWriteResult
        commitDocumentProposalReceipt(input.receipts, receipt.prepared, receipt.proposal, receipt.approvalId)
        return result
      },
    }),
    ...createCanvasLaneTools({
      read: async (context) => resultOf(await canvasRead.tryExecute({
        toolCallId: context.toolCallId, toolName: CANVAS_READ_CAPABILITY.aliases.pi, args: {},
      }, context.signal), 'look_at_canvas'),
      onCanvasProjected: recordCanvasProjected,
      write: async (writeInput, context) => {
        const prepared = preparedCanvases.get(context.toolCallId)
        const approval = approvals.get(context.toolCallId)
        const textBaseline = preparedTextBaselines.get(context.toolCallId)
        preparedTextBaselines.delete(context.toolCallId)
        if (!prepared || !approval || !approvedCalls.delete(context.toolCallId)) throw new Error('capability_authority_invalid')
        preparedCanvases.delete(context.toolCallId)
        const decision = await canvasWrite.execute(
          prepared,
          approval,
          context.signal,
          textBaseline !== undefined ? { seenBaseline: textBaseline } : undefined,
        )
        if (!decision.ok && decision.code === 'capability_target_stale' && writeInput.operation === 'set_node_text') {
          const live = await readLiveTextNode(writeInput.nodeId, `seen-stale-${randomUUID()}`, context.signal)
          if (live) {
            const verdict = textBaseline
              ? judgeSeenWriteAdmission({
                  baseline: textBaseline,
                  currentDigests: canvasTextFieldDigests(live.text),
                  targetFields: ['text'],
                  mode: writeInput.mode ?? 'replace',
                })
              : undefined
            if (verdict && !verdict.ok) {
              refuseStaleTextNode(writeInput.nodeId, verdict.reason, live)
            }
          }
        }
        if (decision.ok && !committedProjectAgentReceiptMatchesApproval(input.binding, input.receipts.read(), approval)) {
          throw new Error('capability_receipt_unresolved')
        }
        if (decision.ok && writeInput.operation === 'set_node_text') {
          const liveAfter = await readLiveTextNode(writeInput.nodeId, `seen-after-${randomUUID()}`, context.signal)
          const key = canvasTextSeenKey(writeInput.nodeId)
          if (liveAfter) {
            if (liveAfter.truncated) {
              // 超过 4000 字上限的节点连读回都是截断的：绝不标记成全文已见。
              seenBaselines.recordSeen(key, { digests: canvasTextFieldDigests(liveAfter.text), truncated: true })
            } else {
              seenBaselines.recordWrite(key, canvasTextFieldDigests(liveAfter.text))
            }
          } else if ((writeInput.mode ?? 'replace') === 'replace') {
            seenBaselines.recordWrite(key, canvasTextFieldDigests(writeInput.text))
          }
        } else if (decision.ok && writeInput.operation === 'create_canvas_nodes') {
          const mapping = (decision.result as { clientIdToNodeId?: Record<string, string> } | undefined)?.clientIdToNodeId
          const createdTextIds = writeInput.nodes
            .filter((node) => node.kind === 'text')
            .map((node) => mapping?.[node.clientId])
            .filter((nodeId): nodeId is string => typeof nodeId === 'string' && nodeId.length > 0)
          for (const nodeId of createdTextIds) {
            const liveCreated = await readLiveTextNode(nodeId, `seen-create-${randomUUID()}`, context.signal)
            if (!liveCreated) continue
            const key = canvasTextSeenKey(nodeId)
            if (liveCreated.truncated) {
              seenBaselines.recordSeen(key, { digests: canvasTextFieldDigests(liveCreated.text), truncated: true })
            } else {
              seenBaselines.recordWrite(key, canvasTextFieldDigests(liveCreated.text))
            }
          }
        }
        return resultOf(decision, 'canvas write') as CanvasWriteResult
      },
      // 3D-BOX：同一条审批 → 收据 → 渲染端写口，只是契约换成 `director.write`。
      writeDirector: async (_value, context) => {
        const prepared = preparedCanvases.get(context.toolCallId)
        const approval = approvals.get(context.toolCallId)
        if (!prepared || !approval || !approvedCalls.delete(context.toolCallId)) throw new Error('capability_authority_invalid')
        preparedCanvases.delete(context.toolCallId)
        const decision = await canvasWrite.execute(prepared, approval, context.signal)
        if (decision.ok && !committedProjectAgentReceiptMatchesApproval(input.binding, input.receipts.read(), approval)) {
          throw new Error('capability_receipt_unresolved')
        }
        return resultOf(decision, 'stage_shot') as DirectorWriteResult
      },
    }),
    ...createTimelineLaneTools({ imageInput: input.imageInput, read: async ({ operation, ...args }, context) => resultOf(await timelineRead.tryExecute({
      // The alias transport owns operation binding; its strict args exclude that semantic field.
      toolCallId: context.toolCallId, toolName: operation, args,
    }, context.signal), operation) }),
    // `ask_user`：执行那一半住 `laneAskUserTool.ts`（用户答上了 = 成功形状，理由写在那里）。
    ...createAskUserLaneTools(answer => recordTurnGenerationHold(input.context(), answer)),
    // `start_model_setup`：只打开「设置 · 模型」面板并预填供应商；密钥永远由用户在面板里输入。
    ...specsForCapability('model.setup.open').map(spec => bindLaneTool(spec, async (args) => {
      const provider = typeof (args as { provider?: unknown }).provider === 'string' ? (args as { provider: string }).provider : undefined
      await requestRenderer('settings.open-model-provider', { ...(provider ? { provider } : {}) }, 30_000)
      return { ok: true, text: 'Nomi opened the model settings panel.' + (provider ? ` The ${provider} provider is preselected.` : ''), details: { opened: true, ...(provider ? { provider } : {}) },
        nextAction: { kind: 'user_sees_panel', userSees: `The model settings panel is open${provider ? ` on ${provider}` : ''}; the user pastes the API key there. This call stored nothing.` } }
    })),
  ]
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  const toolLifecycle: NonNullable<OpenLaneOptions['toolLifecycle']> = {
    prepare: async (call: RuntimeToolCall, signal: AbortSignal) => {
      const tool = byName.get(call.toolName)
      if (!tool || !laneToolMutates(tool.effect)) return
      const verbArgs = tool.schema.parse(call.args)
      if (tool.contractId === 'document.write') {
        const context = input.context()
        // 没带文稿身份/前提的回合（不是从项目面板发出的）写不了文稿：这是「不支持」，不是「陈旧」。
        if (!context.documentId || !context.target || !context.preconditions) throw new Error('capability_unsupported')
        const args = toSemanticInput(tool, verbArgs as Record<string, unknown>)
        const prepared = await documentWrite.prepare({ ...call, toolName: 'nomi_document_edit', args }, {
          documentId: context.documentId, target: context.target, preconditions: context.preconditions,
        }, signal)
        if (!prepared) throw new Error('capability_unsupported')
        preparedDocuments.set(call.toolCallId, prepared)
      } else if (tool.contractId === DIRECTOR_WRITE_CAPABILITY.id) {
        // `stage_shot`（3D-BOX）→ `director.write` 语义输入；传输层按契约 id 认路，证据与审批同画布写。
        const prepared = await canvasWrite.prepare({ ...call, toolName: DIRECTOR_WRITE_CAPABILITY.id, args: toSemanticInput(tool, verbArgs as Record<string, unknown>) }, signal)
        if (!prepared) throw new Error('capability_unsupported')
        preparedCanvases.set(call.toolCallId, prepared)
      } else if (tool.contractId === 'canvas.write') {
        // 三个画布写动词 → 契约 operation（声明上的 `semanticInputOf`）；传输层按 `nomi_canvas_edit` + operation 认路。
        const semanticArgs = toSemanticInput(tool, verbArgs as Record<string, unknown>) as Record<string, unknown>
        if (semanticArgs.operation === 'set_node_text' && typeof semanticArgs.nodeId === 'string') {
          if (pendingSelectedRead) await pendingSelectedRead
          const nodeId = semanticArgs.nodeId
          const mode = semanticArgs.mode === 'append' ? 'append' : 'replace'
          const baseline = seenBaselines.getBaseline(canvasTextSeenKey(nodeId))
          const live = await readLiveTextNode(nodeId, `seen-prep-${randomUUID()}`, signal)
          if (live) {
            const verdict = judgeSeenWriteAdmission({
              baseline,
              currentDigests: canvasTextFieldDigests(live.text),
              targetFields: ['text'],
              mode,
            })
            if (!verdict.ok) {
              refuseStaleTextNode(nodeId, verdict.reason, live)
            }
          }
          preparedTextBaselines.set(call.toolCallId, baseline)
        }
        const prepared = await canvasWrite.prepare({ ...call, toolName: 'nomi_canvas_edit', args: semanticArgs }, signal)
        if (!prepared) throw new Error('capability_unsupported')
        preparedCanvases.set(call.toolCallId, prepared)
      }
    },
    settled: (call) => {
      preparedDocuments.delete(call.toolCallId)
      preparedCanvases.delete(call.toolCallId)
      preparedTextBaselines.delete(call.toolCallId)
      approvals.delete(call.toolCallId)
      approvedCalls.delete(call.toolCallId)
      documentReceipts.delete(call.toolCallId)
    },
    approved: async (call, record) => {
      const document = preparedDocuments.get(call.toolCallId)
      const prepared = preparedCanvases.get(call.toolCallId) ?? document
      if (prepared) {
        const authority: CanvasWriteApprovalAuthority = { approvalId: `approval-${randomUUID()}`,
          receiptProposalId: `receipt-${randomUUID()}`, actionHash: prepared.invocation.actionHash }
        // Await durable confirmation before exposing authority to the executor or renderer receipt writer.
        await record(LANE_RECEIPT_AUTHORITY_NOTE, { ...authority, toolCallId: call.toolCallId })
        approvals.set(call.toolCallId, authority)
        if (document) {
          const proposal = documentProposalReceiptFor(call, authority, document)
          documentReceipts.set(call.toolCallId, { proposal, approvalId: authority.approvalId,
            prepared: prepareDocumentProposalReceipt(input.receipts, proposal, authority.approvalId) })
        }
      }
      if (prepared || preparedDocuments.has(call.toolCallId)) approvedCalls.add(call.toolCallId)
    },
  }
  let installedFactory: ResidentGenerationAdapterFactory['factory'] | undefined
  let generation: PiGenerationTransportAdapter | undefined
  const extended = createLaneExtendedDesktopPorts({ binding: input.binding,
    timelineRead, timelineWrite, canvasWrite, phase4, transcriptRead, librarySearch, skillWrite, receipts: input.receipts, spendCard: input.spendCard,
    generation: () => {
      const factory = input.generationFactory()
      if (factory !== installedFactory) {
        generation?.dispose()
        installedFactory = factory
        generation = factory?.(input.binding, input.approvalPolicy)
      }
      return generation
    }, context: input.context, modelDefaults: input.modelDefaults, availableModels: input.availableModels,
    // 3D-BOX 花钱闸：generate 出卡前问渲染端唯一判据。
    directorPreviewBlocks: async (operationId: string, shotIds: readonly string[] | undefined, candidate: ShotCandidateFacts) => {
      const reply = await requestRenderer("director.preview-blocks", { projectId: input.binding.projectId, operationId, ...(shotIds ? { shotIds } : {}), candidateReferences: candidate.references, candidateDurations: candidate.durationSeconds }, 10_000) as { blocks?: unknown } | null
      if (!reply || !Array.isArray(reply.blocks)) throw new Error("director_preview_blocks_unavailable")
      return reply.blocks as never
    },
  })
  return {
    tools: [...tools, ...extended.tools],
    onTurnActivated,
    toolLifecycle: {
      prepare: async (call, signal) => { await toolLifecycle.prepare(call, signal); await extended.toolLifecycle.prepare(call, signal) },
      approved: async (call, record, host) => { await toolLifecycle.approved(call, record, host); await extended.toolLifecycle.approved(call, record, host) },
      settled: (call) => { toolLifecycle.settled(call); extended.toolLifecycle.settled(call) },
      nothingToRevoke: (toolCallId) => extended.toolLifecycle.nothingToRevoke(toolCallId),
    } satisfies Required<NonNullable<OpenLaneOptions['toolLifecycle']>>,
    dispose: () => {
      extended.dispose(); generation?.dispose()
      for (const port of [canvasRead, documentRead, documentWrite, canvasWrite, timelineRead, timelineWrite, phase4, transcriptRead, librarySearch, skillWrite]) port.dispose()
      preparedDocuments.clear(); preparedCanvases.clear(); preparedTextBaselines.clear(); seenBaselines.clear(); approvals.clear(); approvedCalls.clear()
      documentReceipts.clear()
    },
  }
}
