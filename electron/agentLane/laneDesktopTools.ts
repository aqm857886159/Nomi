import { showFirst } from '../shared/agentCapabilities/seenWrite'
import { parseSurfacePortFailure, surfacePortFailureAdvice } from '../shared/surfacePortBinding'
import { committedProjectAgentReceiptMatchesApproval } from '../capabilityCore/projectAgentProposalReceiptCorrelation'
import type { CanvasWriteApprovalAuthority } from '../shared/agentCapabilities/transportContracts'
import { randomUUID } from 'node:crypto'
import type { ProjectSurfaceSession } from '../capabilityCore/canvasReadSurfaceRegistry'
import type { ProjectBinding } from '../shared/projectBinding'
import type { OwnWrites } from '../shared/agentCapabilities/seenWrite'
import { checkCanvasBody } from '../shared/agentCapabilities/canvasWriteEvidence'
import { canvasBody, selectedBodiesForAgent, type AgentPricedOverview } from '../shared/agentCapabilities/canvasReadCompact'
import { CANVAS_READ_CAPABILITY, canvasReadResultSchema, MAX_CANVAS_TEXT_NODE_CHARACTERS } from '../shared/agentCapabilities/canvasRead'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import type { ProjectAgentApprovalPolicy } from '../shared/agentCapabilities/capabilityApprovalPolicy'
import type { RuntimeToolCall, RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import type { CanvasWriteResult } from '../shared/agentCapabilities/canvasWrite'
import type { DocumentWriteResult } from '../shared/agentCapabilities/documentWrite'
import { LaneDomainFailure, type LaneToolExecutionContext, type OpenLaneOptions } from './laneRuntimePort'
import { laneDecisionFacts, laneFailureFromDecision } from '../shared/agentLane/laneFailureFromDecision'
import { createDocumentLaneTools } from './laneDocumentTools'
import { createCanvasLaneTools } from './laneCanvasTools'
import { sentCanvasSelection } from './laneModelContext'
import { createTimelineLaneTools } from './laneTimelineTools'
import type { DesktopCanvasReadRuntime } from '../capabilityCore/canvasReadMainRuntime'
import { canvasReadSurfaceRuntime } from '../capabilityCore/canvasReadSurfaceRuntime'
import { createPiCanvasReadTransportAdapter } from '../capabilityCore/canvasReadTransportAdapters'
import { createPiDocumentReadTransportAdapter } from '../capabilityCore/documentReadTransportAdapters'
import { createPiDocumentWriteTransportAdapter, type PreparedDocumentWrite } from '../capabilityCore/documentWriteTransportAdapters'
import { createPiCanvasWriteTransportAdapter, projectCanonicalCanvasDisplayArgs, type PreparedCanvasWrite, } from '../capabilityCore/canvasWriteTransportAdapters'
import { createPiTimelineReadTransportAdapter, createPiTimelineWriteTransportAdapter } from '../capabilityCore/timelineTransportAdapters'
import { createPiPhase4SurfaceTransportAdapter } from '../capabilityCore/phase4SurfaceTransportAdapters'
import { createPiTranscriptReadTransportAdapter } from '../capabilityCore/transcriptReadTransportAdapters'
import { createPiLibrarySearchTransportAdapter } from '../capabilityCore/skillSearchTransportAdapters'
import { createPiSkillWriteTransportAdapter } from '../capabilityCore/skillWriteTransportAdapters'
import { AREA_EDIT_OP, AREA_EDIT_WITHDRAW_OP, type AreaEditReply } from '../shared/agentCapabilities/areaEdit'
import { requestRenderer, requestRendererDecision } from '../capabilityCore/rendererBridge'
import type { PiGenerationTransportAdapter } from '../capabilityCore/generationTransportAdapters'
import type { ShotCandidateFacts } from '../capabilityCore/generationShotCandidateFacts'
import { createLaneEditMemory } from './laneEditMemory'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from './laneExtendedDesktopPorts'
import { toSemanticInput } from '../shared/agentCapabilities/modelFacingTools'
import { createAskUserLaneTools } from './laneAskUserTool'
import { createTakeApartLaneTools } from './laneTakeApart'
import { TAKE_APART_VIDEO_CAPABILITY } from '../shared/agentCapabilities/takeApartVideo'
import { recordTurnGenerationHold } from './turnGenerationHold'
import { specsForCapability } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { MODEL_SETUP_OPEN_CAPABILITY } from '../shared/agentCapabilities/modelSetup'
import { bindLaneTool } from './laneRuntimePort'
import { LANE_RECEIPT_AUTHORITY_NOTE } from '../shared/agentLane/laneReceiptAuthority'
import { laneToolMutates } from '../shared/agentLane/laneToolContract'
import type { ProjectAgentProposalReceiptService } from '../capabilityCore/projectAgentProposalReceiptStore'
import type { ResidentGenerationAdapterFactory } from '../capabilityCore/residentGenerationAdapterFactory'
import { documentProposalReceiptFor, prepareDocumentProposalReceipt, commitDocumentProposalReceipt, abandonDocumentProposalReceipt } from '../capabilityCore/projectAgentDocumentReceipt'

/** 与扩展工具共用失败字段与模型文案，防止任一出口丢掉新值或把裸错误码直接交给模型。 */
function resultOf(decision: RuntimeToolDecision | null, toolName: string): unknown {
  if (!decision?.ok) {
    const failure = parseSurfacePortFailure(decision)
    const advice = failure ? surfacePortFailureAdvice(failure) : undefined
    throw new LaneDomainFailure(laneFailureFromDecision({
      toolName,
      ...laneDecisionFacts(decision),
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
   * 用户此刻选的审批档位，只回答「这笔钱要不要停下来问」。工具那一步要不要问不看档位
   * （两档一样，见 `capabilityMayReuseSafeApproval`）；审批闸的 `spendPolicy` 读同一份，只用来告诉模型会不会先问。
   */
  approvalPolicy(): ProjectAgentApprovalPolicy
  /** 用户给每一种任务设的默认（与系统提示词里那一段同一个来源）；`add_shots` 同名多家时只多看它（U1）。 */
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
  const approvals = new Map<string, CanvasWriteApprovalAuthority>()
  // 准备对象只申请一次依据。撤销后同名调用重新准备，不继承前一个对象的状态。
  const claimedReceipts = new WeakSet<PreparedDocumentWrite | PreparedCanvasWrite>()
  const approvedCalls = new Set<string>()
  const documentReceipts = new Map<string, { proposal: ReturnType<typeof documentProposalReceiptFor>; prepared: ReturnType<typeof prepareDocumentProposalReceipt>; approvalId: string }>()

  const takeApart = createTakeApartLaneTools(input.binding.projectId)

  const readCanvas = (toolCallId: string, signal: AbortSignal) => canvasRead.tryExecute({
    toolCallId, toolName: CANVAS_READ_CAPABILITY.aliases.pi, args: {},
  }, signal)
  async function writeCanvas<T extends CanvasWriteResult>(context: LaneToolExecutionContext, tool: string): Promise<T> {
    const prepared = preparedCanvases.get(context.toolCallId)
    const approval = approvals.get(context.toolCallId)
    if (!prepared || !approval || !approvedCalls.delete(context.toolCallId)) throw new Error('capability_authority_invalid')
    preparedCanvases.delete(context.toolCallId)
    const value = prepared.invocation.input
    const reader = memory.reader(context.toolCallId)
    function show(id: string, body: string, clipped = false) {
      const partial = clipped || body.length > MAX_CANVAS_TEXT_NODE_CHARACTERS
      const text = body.slice(0, MAX_CANVAS_TEXT_NODE_CHARACTERS)
      const now = `Current text of ${id}${partial ? ' (partial)' : ''}:\n${text}`
      reader.show({ now, fields: [canvasBody(id, body, partial)] })
      return { now, partial }
    }
    function refresh(id: string, body: string, changed: boolean, clipped = false): never {
      const { now, partial } = show(id, body, clipped)
      throw new LaneDomainFailure({ code: 'capability_target_stale', now,
        ...(changed && !partial ? { staleReason: 'creator_hand_edit' as const } : {}),
        message: 'The current node text was not in your last complete view. Nothing changed.',
        nextAction: partial ? 'Do not replace an incomplete body. Append to the current text if appropriate.' : 'Revise your edit using the current text.' })
    }
    let written: OwnWrites | undefined
    if (value.operation === 'set_node_text') {
      if (!prepared.body) throw new Error('capability_target_stale')
      const verdict = checkCanvasBody(value, prepared.body, reader)
      if (verdict.action === 'refresh') {
        if (!verdict.unseenOnly) refresh(prepared.body.id, prepared.body.text, verdict.changedSinceSeen === true)
        approvals.delete(context.toolCallId)
        return showFirst(show(prepared.body.id, prepared.body.text).now) as unknown as T
      }
      written = verdict.permit
    }
    const decision = await canvasWrite.execute(prepared, approval, context.signal)
    if (!decision.ok && decision.code === 'capability_target_stale' && prepared.body) {
      const read = await readCanvas(context.toolCallId, context.signal)
      const current = read?.ok && canvasReadResultSchema.parse(read.result).nodes.find(node => node.id === prepared.body!.id)
      if (current && current.kind === 'text') {
        const text = current.text ?? ''
        refresh(current.id, text, text !== prepared.body.text, current.textTruncated)
      }
    }
    if (decision.ok && !committedProjectAgentReceiptMatchesApproval(input.binding, input.receipts.read(), approval)) {
      throw new Error('capability_receipt_unresolved')
    }
    if (decision.ok && written) memory.written(written)
    return resultOf(decision, tool) as T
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
      context: input.context,
      read: async (context) => resultOf(await readCanvas(context.toolCallId, context.signal), 'look_at_canvas'),
      readPricedOverview: async () => requestRenderer('storyboard.read-priced', {
        projectId: input.binding.projectId,
        ...(input.context().documentId ? { documentId: input.context().documentId } : {}),
      }, 15_000) as Promise<AgentPricedOverview | null>,
      write: (_value, context) => writeCanvas<CanvasWriteResult>(context, 'canvas write'),
    }),
    ...createTimelineLaneTools({ imageInput: input.imageInput, read: async ({ operation, ...args }, context) => resultOf(await timelineRead.tryExecute({
      // The alias transport owns operation binding; its strict args exclude that semantic field.
      toolCallId: context.toolCallId, toolName: operation, args,
    }, context.signal), operation) }),
    ...takeApart.tools,
    // `ask_user`：执行那一半住 `laneAskUserTool.ts`（用户答上了 = 成功形状，理由写在那里）。
    ...createAskUserLaneTools(answer => recordTurnGenerationHold(input.context(), answer)),
    // 只有设置页知道哪个连接真正显示了。提示名不能当成功回执。
    ...specsForCapability('model.setup.open').map(spec => bindLaneTool(spec, async (args) => {
      const input = MODEL_SETUP_OPEN_CAPABILITY.inputSchema.parse(args)
      const result = MODEL_SETUP_OPEN_CAPABILITY.outputSchema.parse(await requestRenderer('settings.open-model-provider', input, 30_000))
      // 手填表单和接替本次请求的新操作都归用户。只知道这次选择中断，不能断言草稿已保存。
      if (!result.opened && result.reason === 'request_replaced') return { ok: false, failure: {
        code: 'model_selection_interrupted',
        message: 'Another settings action interrupted this connection selection.',
        nextAction: 'Let the user finish their current action. Do not reopen settings or ask for an API key in chat.',
      } }
      if (!result.opened) return { ok: false, failure: {
        code: 'capability_target_stale',
        message: 'Nomi could not confirm that model settings are visible.',
        nextAction: 'Ask the user to open Settings → Models. Never ask for an API key in chat.',
      } }
      if ('reason' in result && result.reason === 'catalog_unavailable') return { ok: false, failure: {
        code: 'model_selection_interrupted',
        message: 'Model settings opened, but the connection list was unavailable.',
        nextAction: 'Let the user reload the list in settings. Do not ask for an API key in chat.',
      } }
      if ('reason' in result || (input.provider && !result.focusedVendorKey)) return { ok: false, failure: {
        code: 'reason' in result && result.reason === 'vendor_not_found' ? 'model_connection_not_found' : 'model_selection_interrupted',
        message: 'reason' in result && result.reason === 'vendor_changed'
          ? 'Model settings opened, but the connection changed before it could be selected.'
          : 'Model settings opened, but Nomi could not identify a matching connection.',
        nextAction: 'Let the user choose the connection in model settings. Never ask for an API key in chat.',
      } }
      const text = result.focusedVendorKey ? 'Nomi opened model settings on the requested connection.' : 'Nomi opened model settings.'
      return { ok: true, text, details: result,
        nextAction: { kind: 'user_sees_panel', userSees: text + ' The user enters any key there. This call stored nothing.' } }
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
      } else if (tool.contractId === 'canvas.write') {
        const args = toSemanticInput(tool, verbArgs as Record<string, unknown>)
        const prepared = await canvasWrite.prepare({ ...call, toolName: 'nomi_canvas_edit', args }, signal)
        if (!prepared) throw new Error('capability_unsupported')
        preparedCanvases.set(call.toolCallId, prepared)
      } else if (tool.contractId === TAKE_APART_VIDEO_CAPABILITY.id) {
        await takeApart.prepare(call.toolCallId, verbArgs, signal)
      }
    },
    settled: (call) => {
      takeApart.settled(call.toolCallId)
      preparedDocuments.delete(call.toolCallId)
      preparedCanvases.delete(call.toolCallId)
      approvals.delete(call.toolCallId)
      approvedCalls.delete(call.toolCallId)
      documentReceipts.delete(call.toolCallId)
    },
    approved: async (call, record, host) => {
      const document = preparedDocuments.get(call.toolCallId)
      const prepared = preparedCanvases.get(call.toolCallId) ?? document
      if (prepared) {
        if (claimedReceipts.has(prepared)) throw new Error('capability_authority_invalid')
        claimedReceipts.add(prepared)
        const authority: CanvasWriteApprovalAuthority = { approvalId: `approval-${randomUUID()}`,
          receiptProposalId: `receipt-${randomUUID()}`, actionHash: prepared.invocation.actionHash }
        // Await durable confirmation before exposing authority to the executor or renderer receipt writer.
        await record(LANE_RECEIPT_AUTHORITY_NOTE, { ...authority, toolCallId: call.toolCallId })
        if (host?.signal?.aborted || (preparedCanvases.get(call.toolCallId) ?? preparedDocuments.get(call.toolCallId)) !== prepared) {
          throw new Error('capability_cancelled')
        }
        approvals.set(call.toolCallId, authority)
        if (document) {
          const proposal = documentProposalReceiptFor(call, authority, document)
          documentReceipts.set(call.toolCallId, { proposal, approvalId: authority.approvalId,
            prepared: prepareDocumentProposalReceipt(input.receipts, proposal, authority.approvalId) })
        }
      }
      if (prepared) approvedCalls.add(call.toolCallId)
    },
    displayArgs: (toolCallId) => {
      const prepared = preparedCanvases.get(toolCallId)
      return prepared ? projectCanonicalCanvasDisplayArgs(prepared.call.args, prepared.invocation.input) : undefined
    },
  }
  let installedFactory: ResidentGenerationAdapterFactory['factory'] | undefined
  let generation: PiGenerationTransportAdapter | undefined
  const memory = createLaneEditMemory(input.binding)
  const extended = createLaneExtendedDesktopPorts({ binding: input.binding, memory,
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
    areaEdit: {
      ask: (requestId, area) => requestRendererDecision(AREA_EDIT_OP, { projectId: input.binding.projectId, requestId, area }) as Promise<AreaEditReply>,
      withdraw: (requestId) => requestRenderer(AREA_EDIT_WITHDRAW_OP, { projectId: input.binding.projectId, requestId }, 10_000),
    },
    // 3D-BOX 花钱闸：generate 出卡前问渲染端唯一判据。
    directorPreviewBlocks: async (operationId: string, shotIds: readonly string[] | undefined, candidate: ShotCandidateFacts) => {
      const reply = await requestRenderer("director.preview-blocks", { projectId: input.binding.projectId, operationId, ...(shotIds ? { shotIds } : {}), candidateReferences: candidate.references, candidateDurations: candidate.durationSeconds }, 10_000) as { blocks?: unknown } | null
      if (!reply || !Array.isArray(reply.blocks)) throw new Error("director_preview_blocks_unavailable")
      return reply.blocks as never
    },
  })
  return {
    tools: [...tools, ...extended.tools].map(memory.watch),
    toolLifecycle: {
      conversationClosed: memory.conversationClosed,
      async modelInput(id, messages, captureSelection, laneName) {
        memory.modelInput(id, messages, captureSelection, laneName)
        if (!captureSelection) return
        const ids = sentCanvasSelection(input.context())?.ids
        if (!ids?.size) return
        const read = await readCanvas(randomUUID(), new AbortController().signal)
        if (!read?.ok) return
        const selected = selectedBodiesForAgent(canvasReadResultSchema.parse(read.result), ids)
        if (selected.text) return { text: selected.text, attached: () => memory.forInput(selected, id, laneName) }
      },
      prepare: async (call, signal) => { await toolLifecycle.prepare(call, signal); await extended.toolLifecycle.prepare(call, signal) },
      approved: async (call, record, host) => { await toolLifecycle.approved(call, record, host); await extended.toolLifecycle.approved(call, record, host) },
      settled: (call) => { toolLifecycle.settled(call); extended.toolLifecycle.settled(call) },
      nothingToRevoke: (toolCallId) => extended.toolLifecycle.nothingToRevoke(toolCallId),
      displayArgs: (toolCallId) => toolLifecycle.displayArgs?.(toolCallId) ?? extended.toolLifecycle.displayArgs(toolCallId),
    } satisfies Required<NonNullable<OpenLaneOptions['toolLifecycle']>>,
    dispose: () => {
      extended.dispose(); generation?.dispose()
      for (const port of [canvasRead, documentRead, documentWrite, canvasWrite, timelineRead, timelineWrite, phase4, transcriptRead, librarySearch, skillWrite]) port.dispose()
      preparedDocuments.clear(); preparedCanvases.clear(); approvals.clear(); approvedCalls.clear()
      documentReceipts.clear()
    },
  }
}
