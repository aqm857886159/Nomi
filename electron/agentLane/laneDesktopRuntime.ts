import { modelImageInputSupport } from '../ai/agentUserContent'
import { appFetch } from '../appFetch'
import { prepareLaneSkillContext } from './laneInputPreparation'
import { restoreLaneDraftInputs } from './laneRestoredInput'
import { resolveProjectAgentAttachmentClaims } from '../assets/projectAssetStore'
import { logWarn } from '../logging/logger'
import type { IpcMainInvokeEvent } from 'electron'
import { createRequire } from 'node:module'
import type { MigrateLaneLegacy } from '../shared/agentLane/laneLegacyMigrationContract'
import { desktopT, getDesktopLocale } from '../i18n'
import type { DesktopCanvasReadRuntime } from '../capabilityCore/canvasReadMainRuntime'
import type { LaneIpcDependencies } from './laneIpc'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import { LANE_TIDY_AT, type LaneWorkspaceHandle } from '../shared/agentLane/laneContracts'
import { assertProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding'
import { DEFAULT_PROJECT_AGENT_APPROVAL_POLICY } from '../shared/agentCapabilities/capabilityApprovalPolicy'
import { readConfirmedGenerationModelDefaults } from '../settings/generationModelDefaultsSettings'
import { starterVideoResolutionOf } from '../shared/generationAutoPolicy'
import { readAgentApprovalPolicy, writeAgentApprovalPolicy } from '../settings/agentApprovalPolicySettings';
import { readAgentTidyAt, writeAgentTidyAt } from '../settings/agentTidySettings'
import { getSettingsRoot, getWorkspaceRepositoryDeps } from '../runtimePaths'
import { resolveWorkspaceProjectDir } from '../workspace/workspaceRepository'
import { ensureWorkspaceProjectIdentity } from '../workspace/workspaceProjectIdentity'
import { chooseTextModel } from '../ai/textBrainResolver'
import { catalogRevisionToken } from '../catalog/catalogStore'
import { nomiModelConfigFor } from '../ai/vendorModelConnection'
import { buildAgentSystemPrompt, buildLanguageRule, resolveRequestedSkill } from '../harness/context/agentContext'
import type { SkillRecord } from '../skills/skillStore'
import { createDesktopLaneInput, parseLaneComposerContext } from './laneDesktopInput'
import { createDesktopLaneTools } from './laneDesktopTools'
import type { OpenDesktopLaneWorkspace, RunLaneSingleShot } from './laneRuntimePort'
import { createProjectAgentProposalReceiptService } from '../capabilityCore/projectAgentProposalReceiptStore'
import { executeLaneReceiptCommand } from './laneReceiptCommands'
import type { ResidentGenerationAdapterFactory } from '../capabilityCore/residentGenerationAdapterFactory'
import { canvasReadSurfaceRuntime } from '../capabilityCore/canvasReadSurfaceRuntime'
import { catalogAvailabilityFor } from '../capabilityCore/modelSpecRead'
import type { ProjectSurfaceSession } from '../capabilityCore/canvasReadSurfaceRegistry'
import { parseLaneCommand } from './laneCommandCodec'
import { readSkillRecords, isCreatorVisibleSkill } from '../skills/skillStore'
import { createDesktopLaneSpend } from './laneDesktopSpend'
import { createDesktopLaneAttachments } from './laneDesktopAttachments'
import { readLaneDeclaredDefaults } from './laneDesktopModelDefaults'
import { readLaneAvailableModels } from './laneDesktopAvailableModels'
import { bindLaneProjectSession } from './laneProjectSession'
import { measureProjectOpenMainStage } from '../projects/projectOpenTimeline'
import { app } from 'electron'
import { recordLaneTrajectory } from '../telemetry/recordLaneTrajectory'
import { failedSettlement, recordTaskSettlement } from '../telemetry/taskSettlement'
import { recordTelemetryEvent } from '../telemetry/telemetryOutbox'
import { agentToolFailedProps, agentTurnCompletedProps } from '../telemetry/agentToolFailureTelemetry'

/** 选中技能 → 提示词。唯一注入点在岛上（pi 的 `formatSkillInvocation`），这里只是桥（形状手抄，理由见 `feedbackIpc.ts:57`）。 */
function renderSelectedSkillPrompt(skill: SkillRecord): Promise<string> {
  const native = createRequire(__filename)('./laneNativeLoader.cjs') as { renderSelectedSkillPrompt(skill: SkillRecord): Promise<string> }
  return native.renderSelectedSkillPrompt(skill)
}

const prepareInput = (context: LaneComposerContext) => prepareLaneSkillContext(context, {
  resolve: key => resolveRequestedSkill({ chatContext: { skill: { key } } }),
  render: renderSelectedSkillPrompt,
})

type ResolvedModelSelection = {
  readonly model: ReturnType<typeof chooseTextModel>['model']
  readonly kind: ReturnType<typeof nomiModelConfigFor>['kind']
  readonly config: ReturnType<typeof nomiModelConfigFor>
}

// 复用目录只读版本令牌（`catalogRevisionToken` 走 `readCatalogShared`，无 `structuredClone`）：
// 目录文件字节未变且偏好未变时直接命中上次选型，目录变动或密钥锁定（不缓存 → 新对象）自动失效。
let cachedModelSelection: {
  catalogToken: object
  vendorKey: string
  modelKey: string
  result: ResolvedModelSelection
} | undefined

function selectModel(preference: LaneComposerContext['model']): ResolvedModelSelection {
  const vendorKey = preference?.vendorKey?.trim() ?? ''
  const modelKey = preference?.modelKey?.trim() ?? ''
  const catalogToken = catalogRevisionToken()
  if (
    cachedModelSelection
    && cachedModelSelection.catalogToken === catalogToken
    && cachedModelSelection.vendorKey === vendorKey
    && cachedModelSelection.modelKey === modelKey
  ) {
    return cachedModelSelection.result
  }
  const selected = chooseTextModel(modelKey, false, vendorKey)
  const { vendor, model, apiKey } = selected
  const connection = nomiModelConfigFor(vendor, model, apiKey)
  // 只有对话这一路带这个结论：图会留在对话历史里，型号不收就每句都报错（规矩在 laneModelPictures.mts）。
  const config = { ...connection, imageInput: modelImageInputSupport(model, connection.kind) }
  const result: ResolvedModelSelection = { model, kind: config.kind, config }
  cachedModelSelection = { catalogToken, vendorKey, modelKey, result }
  return result
}

function peekModelConfig(preference: LaneComposerContext['model']): ResolvedModelSelection['config'] | undefined {
  try {
    return selectModel(preference).config
  } catch {
    return undefined
  }
}

export function laneApprovalPolicyForOperation(
  workspace: Pick<LaneWorkspaceHandle, 'isRestartRecovery'> | undefined,
  composer: Pick<LaneComposerContext, 'approvalPolicy'>,
) {
  return workspace?.isRestartRecovery?.() ? DEFAULT_PROJECT_AGENT_APPROVAL_POLICY : composer.approvalPolicy
}

/** Owns desktop identity and domain ports; pi owns conversation execution and persistence. */
export function createDesktopLaneDependencies(surface: DesktopCanvasReadRuntime,
  generationFactory: () => ResidentGenerationAdapterFactory['factory'] | undefined,
): LaneIpcDependencies {
  let current: {
    binding: ProjectBinding
    session: ProjectSurfaceSession
    workspace: LaneWorkspaceHandle
    configure(context: LaneComposerContext): Promise<void>
    setPolicy(policy: LaneComposerContext['approvalPolicy']): void
    setModel(model: LaneComposerContext['model']): Promise<void>
    receipts: ReturnType<typeof createProjectAgentProposalReceiptService>
  } | undefined
  /** 盘上那份的内存副本：对话一秒问几十次，写口只有下面的 `updateTidyAt`。 */
  let tidyAt: ReturnType<typeof readAgentTidyAt> | undefined
  function validate(event: IpcMainInvokeEvent) {
    if (!current) throw new Error('agent_lane_closed')
    surface.surfaceCapture.assertProjectSession(event, current.session)
  }

  return {
    validate,
    restoreInput: async (workspace, entries) => {
      // pi already cancelled these inputs. Never borrow another project's asset resolver,
      // and never turn that completed cancellation into a failure that loses the input.
      if (!current || current.workspace !== workspace) return structuredClone(entries)
      return restoreLaneDraftInputs(entries, claims => resolveProjectAgentAttachmentClaims(current!.binding.projectId, claims))
    },
    singleShot: async (event, wire, signal) => {
      const request = wire as { prompt?: unknown; projectId?: unknown; context?: unknown }
      const command = parseLaneCommand({ kind: 'prompt', text: request.prompt })
      if (command.kind !== 'prompt') throw new Error('agent_lane_invalid_command')
      const selection = canvasReadSurfaceRuntime.registry.getCommittedProjectSelection()
      if (!selection || (request.projectId !== undefined && request.projectId !== selection.projectId)) throw new Error('project_binding_stale')
      const binding = { projectId: selection.projectId, immutableProjectUuid: selection.immutableProjectUuid, projectGeneration: selection.projectGeneration }
      const session = surface.surfaceCapture.openProjectSession(event, binding)
      const sessionSignal = canvasReadSurfaceRuntime.registry.resolveProjectSession(session).signal
      const actionSignal = AbortSignal.any([signal, sessionSignal])
      const context = parseLaneComposerContext(request.context)
      const model = selectModel(context.model)
      const input = createDesktopLaneInput({ projectId: binding.projectId,
        capture: () => context, prepare: prepareInput, activate: () => undefined, model: () => model })
      const { runLaneSingleShot } = createRequire(__filename)('./laneNativeLoader.cjs') as { runLaneSingleShot: RunLaneSingleShot }
      // 失败留证（状态码 / 原话 / 去查询串的地址，不含密钥）在 provider 装配点（laneModelProvider）每次调用一份，这里只给出网口。
      const result = await runLaneSingleShot({ fetch: appFetch, model: model.config, prompt: command.text, input, signal: actionSignal,
        systemPrompt: buildAgentSystemPrompt(),
        systemPromptClosing: buildLanguageRule() })
      actionSignal.throwIfAborted()
      surface.surfaceCapture.assertProjectSession(event, session)
      return result
    },
    openWorkspace: async (event, wire) => {
      const request = wire as { binding?: ProjectBinding; model?: LaneComposerContext['model'] }
      const binding = request.binding!
      assertProjectAgentBinding(binding)
      const session = surface.surfaceCapture.openProjectSession(event, binding)
      const registeredDir = resolveWorkspaceProjectDir(binding.projectId, getWorkspaceRepositoryDeps())
      if (!registeredDir) throw new Error('project_identity_unavailable')
      const identity = await measureProjectOpenMainStage('lane-identity', () => ensureWorkspaceProjectIdentity(registeredDir))
      if (identity.projectId !== binding.projectId || identity.immutableProjectUuid !== binding.immutableProjectUuid
        || identity.projectGeneration !== binding.projectGeneration) throw new Error('project_binding_stale')
      // Keep migration, receipts and tools on the root whose identity we just validated, even through a junction.
      const projectDir = identity.canonicalRootPath
      const { migrateLaneLegacy } = createRequire(__filename)('./laneNativeLoader.cjs') as { migrateLaneLegacy: MigrateLaneLegacy }
      await measureProjectOpenMainStage('lane-legacy-migration', () => migrateLaneLegacy({ projectDir, userDataDir: getSettingsRoot(), binding, locale: getDesktopLocale(),
        labels: (locale) => ({ summaryPrefix: desktopT('agent.legacySummary', {}, locale),
          unverifiedToolResult: desktopT('agent.legacyUnverifiedTool', {}, locale) }),
      }))
      // 权限档是**用户设置**，不是这条 lane 的会话状态：开项目的那一刻就按主进程持有的那份权威值起，
      // 不再从硬编码默认档起、等渲染层把它推上来（那一小段时间里主进程答的是别人的档位）。
      let composer: LaneComposerContext = parseLaneComposerContext({
        ...(request.model ? { model: request.model } : {}), approvalPolicy: readAgentApprovalPolicy(),
      })
      // 这次打开或明确切档时交给窗口的权限上限。临时读失败后的恢复不等于用户刚授权。
      let confirmedPolicy = composer.approvalPolicy
      let activeInput = composer
      // Credentials are resolved on send. Opening a project must always permit reading its saved conversation.
      let selected: ReturnType<typeof selectModel> | undefined
      const receipts = createProjectAgentProposalReceiptService({ projectRoot: projectDir, binding })
      let workspace: LaneWorkspaceHandle | undefined
      const effectiveApprovalPolicy = () => laneApprovalPolicyForOperation(workspace, composer)
      const spend = createDesktopLaneSpend(binding.projectId, () => workspace?.refreshSpend())
      let ports: ReturnType<typeof createDesktopLaneTools>
      try { ports = createDesktopLaneTools({ session, binding, surface, context: () => activeInput, receipts, generationFactory, spendCard: spend,
        imageInput: () => selected ? modelImageInputSupport(selected.model, selected.kind) : 'unknown',
        modelDefaults: readLaneDeclaredDefaults,
        availableModels: readLaneAvailableModels,
        // 生成端和下面的 `spendPolicy` 逐次读取同一份，恢复轮结束后立即回到用户当前的档位。
        approvalPolicy: effectiveApprovalPolicy,
      }) } catch (error) { spend.dispose(); throw error }
      // 回复语言与技能库一样是「每一刻都可能变的事实」：用户切界面语言、导入一个技能包，
      // 都发生在这条 lane 活着的时候。所以这里**不预先算好**——
      // 读放在下面 `systemPrompt` 的函数体里，由宿主在每个回合边界求值一次。
      const input = createDesktopLaneInput({ projectId: binding.projectId,
        capture: () => composer, prepare: prepareInput, activate: (context) => { activeInput = context }, model: () => selected })
      try {
        const { openDesktopLaneWorkspace } = createRequire(__filename)('./laneNativeLoader.cjs') as { openDesktopLaneWorkspace: OpenDesktopLaneWorkspace }
        workspace = await measureProjectOpenMainStage('lane-workspace-open', () => openDesktopLaneWorkspace({ projectDir, fetch: appFetch,
          modelPreview: peekModelConfig(composer.model),
          // 给函数不给快照（下同）：用户在 Agent 面板旁边导入一个技能包、或者让 Agent 自己写一个落盘，
          // 都发生在这条 lane 活着的时候。传数组时那条技能要关掉项目重开才出现（2026-09-11 走查）。
          native: { settingsRoot: getSettingsRoot(), skills: async () => (await readSkillRecords()).filter(isCreatorVisibleSkill),
            readingModel: () => selected?.config },
          // 可用模型清单与可用性均在主进程单源派生，不再经渲染层 IPC 回传 263KB 数组。
          availableModels: readLaneAvailableModels,
          // 可用性三件由这一层给：它本来就持有目录，而 lane 模块不许 import 目录（分层）。
          modelAvailability: (entry) => catalogAvailabilityFor(entry.vendor, entry.modelId),
          // 给函数不给快照：回复语言铁律跟界面语言走，
          // 这条已经开着的 lane 下一个回合就该跟上，而不是等冷启动（2026-09-11 走查）。
          // 宿主每个回合求值一次（`laneHost` 的 `systemPromptForRun`），不是每次模型请求。
          systemPrompt: () => buildAgentSystemPrompt(),
          systemPromptClosing: buildLanguageRule,
          tools: ports.tools, toolLifecycle: ports.toolLifecycle, input,
          // 工具失败的匿名计数（没开遥测时 `recordTelemetryEvent` 一条都不入队）：五格标识符 + 可选的闭合原因码，不带入参与正文。
          onToolFailure: (failure) => {
            recordTelemetryEvent({ eventName: 'agent.tool.failed', props: agentToolFailedProps(failure, { vendorKey: selected?.model.vendorKey }) },
              app.getVersion(), getDesktopLocale())
          },
          onTurnCompleted: (turn) => {
            recordTaskSettlement('agent.turn', turn.durationMs, turn.result === 'failure' ? failedSettlement(turn.problem)
              : { result: turn.result === 'cancel' ? 'cancelled' : 'success' })
            recordTelemetryEvent({ eventName: 'agent.turn.completed', props: agentTurnCompletedProps(turn, { vendorKey: selected?.model.vendorKey }) },
              app.getVersion(), getDesktopLocale())
          },
          observeVisibility: true,
          onTrajectory: recordLaneTrajectory(binding.projectId),
          spend: spend.resolve,
          attachments: createDesktopLaneAttachments(binding.projectId),
          modelDefaults: readLaneDeclaredDefaults,
          tidyAt: () => tidyAt ??= readAgentTidyAt(),
          approval: { hasUserInterface: true, spendPolicy: effectiveApprovalPolicy },
        }))
      } catch (error) { ports.dispose(); spend.dispose(); throw error }
      const opened = workspace
      const owner = { binding, session, workspace, receipts,
        // 用户切档 → 主进程那份权威值当场跟着变（写口只有这一个）。外部 MCP、全自动调度、
        // 下一次开项目读到的都是它；调用方永远没有第二条路把档位「说」出来。
        setPolicy: (policy: LaneComposerContext['approvalPolicy']) => {
          confirmedPolicy = writeAgentApprovalPolicy(policy)
          composer = { ...composer, approvalPolicy: confirmedPolicy }
        },
        setModel: async (nextModel: LaneComposerContext['model']) => {
          const parsed = parseLaneComposerContext({
            ...(nextModel ? { model: nextModel } : {}),
            approvalPolicy: composer.approvalPolicy,
          })
          composer = { ...composer, model: parsed.model }
          if (selected && !opened.projection().active.running) {
            try {
              const resolved = selectModel(parsed.model)
              if (selected.config !== resolved.config && JSON.stringify(selected.config) !== JSON.stringify(resolved.config)) {
                const previous = selected
                selected = resolved
                try { await opened.configureModel(resolved.config) } catch (error) { selected = previous; throw error }
              }
              return
            } catch (error) {
              // Fall back to read-only preview if newly selected model is temporarily unavailable.
              logWarn('agent', 'lane-model-reconfigure-fallback', undefined, error)
            }
          }
          opened.previewModel?.(peekModelConfig(parsed.model))
        },
        configure: async (next: LaneComposerContext) => {
          const model = selectModel(next.model)
          if (selected?.config !== model.config && JSON.stringify(selected?.config) !== JSON.stringify(model.config)) {
            const previous = selected
            selected = model
            try { await opened.configureModel(model.config) } catch (error) { selected = previous; throw error }
          }
          if (next.thinkingLevel !== undefined && opened.projection().active.thinking.supportedLevels.includes(next.thinkingLevel)) {
            await opened.execute({ kind: 'thinking-level', level: next.thinkingLevel })
          }
          // 排队的旧消息不授权。磁盘可以收紧当前权限，不能把窗口看到的询问改成直接生成。
          composer = { ...next, approvalPolicy: confirmedPolicy.mode === 'direct' ? readAgentApprovalPolicy() : confirmedPolicy }
        },
      }
      let exposed: LaneWorkspaceHandle
      try {
        exposed = bindLaneProjectSession(opened, canvasReadSurfaceRuntime.registry, session, () => {
          ports.dispose(); spend.dispose(); if (current === owner) current = undefined
        })
      } catch (error) {
        try { await opened.close() } finally { ports.dispose(); spend.dispose() }
        throw error
      }
      owner.workspace = exposed
      current = owner
      return Object.assign(exposed, { initialApprovalPolicy: confirmedPolicy })
    },
    updatePolicy: (event, value, workspace, expectedResolution) => {
      validate(event)
      if (current!.workspace !== workspace) throw new Error('agent_lane_workspace_stale')
      const policy = parseLaneComposerContext({ approvalPolicy: value }).approvalPolicy
      if (policy.mode === 'direct') {
        // 确认档位到切权限之间，设置页也可能改了默认。与写权限同步完成，不能按另一档免确认发送。
        const resolution = starterVideoResolutionOf(readConfirmedGenerationModelDefaults())
        if (resolution !== expectedResolution) throw new Error('agent_lane_invalid_command')
      }
      current!.setPolicy(policy)
    },
    updateTidyAt: (event, value, workspace) => {
      validate(event)
      if (current!.workspace !== workspace) throw new Error('agent_lane_workspace_stale')
      const at = LANE_TIDY_AT.find((choice) => choice === value)
      if (at === undefined) throw new Error('agent_lane_invalid_command')
      writeAgentTidyAt(at)
      tidyAt = at
      workspace.refreshTidyAt()
    },
    updateModel: async (event, value, workspace) => {
      validate(event)
      if (current!.workspace !== workspace) throw new Error('agent_lane_workspace_stale')
      const parsed = parseLaneComposerContext({
        ...(value !== undefined ? { model: value } : {}),
        approvalPolicy: readAgentApprovalPolicy(),
      })
      await current!.setModel(parsed.model)
    },
    configure: async (event, wire, workspace) => {
      validate(event)
      if (current!.workspace !== workspace) throw new Error('agent_lane_workspace_stale')
      await current!.configure(parseLaneComposerContext((wire as { context?: unknown }).context))
    },
    receipt: (event, wire, workspace) => {
      validate(event)
      return executeLaneReceiptCommand(current!.receipts, workspace, wire)
    },
  }
}
