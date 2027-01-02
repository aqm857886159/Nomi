import { parseLaneUnsentClient } from './laneUnsentStore'
import type { LaneUnsentOpen } from '../shared/agentLane/laneUnsentContracts'
// The IPC registration lives for the app; its workspace subscription lives for the project.
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { assertTrustedSender } from '../ipcSenderGuard'
import { LANE_IPC_CHANNELS, laneCommandForConversation, type LaneCommand, type LaneCommandOutcome, type LaneWorkspaceHandle, type LaneWorkspaceProjection } from '../shared/agentLane/laneContracts'
import { trimWorkspaceProjectionForIpc } from '../shared/agentLane/laneProjection'
import { LaneCommandError, parseLaneCommand } from './laneCommandCodec'
import { LaneAttachmentError } from './laneDesktopAttachments'
import { laneErrorCodeOf } from '../shared/agentLane/laneErrorCodes'
import { logError } from '../logging/logger'
import type { LaneComposerContext, LaneDesktopResult, LaneRestoredDesktopInput } from '../shared/agentLane/laneDesktopContracts'
import { laneConversationOf } from '../shared/agentLane/laneConversation'

export interface LaneIpcDependencies {
  /** Open the main-issued window/project session and resolve credentials in main. */
  openWorkspace(event: IpcMainInvokeEvent, request: unknown): Promise<LaneWorkspaceHandle & { initialApprovalPolicy?: LaneComposerContext['approvalPolicy'] }>
  /** Revalidate the stable project session before every operation, including approvals and cancellation. */
  validate(event: IpcMainInvokeEvent): void
  updatePolicy(event: IpcMainInvokeEvent, policy: unknown, workspace: LaneWorkspaceHandle, expectedResolution?: unknown): void
  updateTidyAt(event: IpcMainInvokeEvent, at: unknown, workspace: LaneWorkspaceHandle): void
  updateModel?(event: IpcMainInvokeEvent, model: unknown, workspace: LaneWorkspaceHandle): Promise<void>
  configure(event: IpcMainInvokeEvent, request: unknown, workspace: LaneWorkspaceHandle): Promise<void>
  receipt(event: IpcMainInvokeEvent, request: unknown, workspace: LaneWorkspaceHandle): Omit<Extract<LaneDesktopResult, { ok: true }>, 'ok'>
  restoreInput(workspace: LaneWorkspaceHandle, input: readonly import('../shared/agentLane/laneContracts').LaneDraftInput[]): readonly LaneRestoredDesktopInput[] | Promise<readonly LaneRestoredDesktopInput[]>
  singleShot(event: IpcMainInvokeEvent, request: unknown, signal: AbortSignal): Promise<LaneWorkspaceProjection['active']>
}

export interface LaneIpcRegistration { dispose(): Promise<void> }

/** 诊断串的上限。它只进日志与「技术详情」，不需要完整正文。 */
const MAX_DIAGNOSTIC_CHARS = 2048

function laneDiagnostic(error: unknown): string {
  const text = error instanceof LaneCommandError ? error.diagnostic ?? error.message
    : error instanceof Error ? error.message : String(error)
  return text.length > MAX_DIAGNOSTIC_CHARS ? `${text.slice(0, MAX_DIAGNOSTIC_CHARS)}…` : text
}


export function registerAgentLaneIpc(dependencies: LaneIpcDependencies): LaneIpcRegistration {
  let active: { workspace: LaneWorkspaceHandle; workspaceId: string; target: WebContents; unsubscribe: () => void; destroyed: () => void; terminal?: Promise<void> } | undefined
  let lifecycle = Promise.resolve()
  let inputPreparation = Promise.resolve()
  let switching = 0
  let disposed = false
  const singleShots = new Map<string, { target: WebContents; controller: AbortController }>()

  function serializeInput<T>(operation: () => Promise<T>): Promise<T> {
    const result = inputPreparation.then(operation)
    inputPreparation = result.then(() => undefined, () => undefined)
    return result
  }

  function abortSingleShots(target: WebContents): void {
    for (const shot of singleShots.values()) if (shot.target === target) shot.controller.abort()
  }

  async function close(): Promise<void> {
    const previous = active
    active = undefined
    previous?.unsubscribe()
    if (previous) abortSingleShots(previous.target)
    if (previous) previous.target.removeListener('destroyed', previous.destroyed)
    await previous?.workspace.close()
  }

  function replace(operation: () => Promise<void>): Promise<void> {
    switching += 1
    const next = lifecycle.then(operation).finally(() => { switching -= 1 })
    lifecycle = next.catch(() => undefined)
    return next
  }

  /**
   * 等这一轮开/关落定。
   *
   * 面板刚打开的那一两秒里用户就打字/点按钮是**常态**，不是异常用法。以前这条路上的两处
   * 判断都直接**拒**（一句英文原文糊在面板顶上，那句话还得他自己重打），而开/关本身是有界的
   * ——正确的行为是等它落定，再按落定后的真相判一次。
   *
   * 逐次等而不是等一次：切项目是 `close` + `open` 两次 `replace`，第一次落定时第二次已经排上了。
   * `lifecycle` 没再被换掉就说明没有后续，可以收手；上限只是防一条卡死的关闭把命令永远挂住
   * ——真挂满了下面的 `switching` 判断会以 `agent_lane_opening` 收尾（fail-closed，有码可译）。
   */
  async function settleLifecycle(): Promise<void> {
    for (let step = 0; switching && step < 8; step += 1) {
      const awaited = lifecycle
      await awaited
      if (lifecycle === awaited) break
    }
  }

  async function desktopOutcome(workspace: LaneWorkspaceHandle, outcome: LaneCommandOutcome): Promise<LaneDesktopResult> {
    return { ok: true, ...outcome,
      ...(outcome.restoredInput ? { restoredInput: await dependencies.restoreInput(workspace, outcome.restoredInput) } : {}),
    }
  }

  async function switchConversation(
    owner: NonNullable<typeof active>,
    command: Extract<LaneCommand, { kind: 'lane-create' | 'lane-select' }>,
    assertCurrent: () => void,
  ): Promise<LaneDesktopResult> {
    let recovered: readonly LaneRestoredDesktopInput[] | undefined
    try {
      const outcome = await owner.workspace.execute(command, { onSwitchFailure: inputs => { recovered = inputs } })
      if (outcome.restoredInput?.length) assertCurrent()
      return desktopOutcome(owner.workspace, outcome)
    } catch (error) {
      if (!recovered) throw error
      // 这次切换已关掉原宿主。权限已撤销，只交还原附件声明，不借另一项目解析。
      if (disposed || active || owner.terminal !== lifecycle || owner.target.isDestroyed()) {
        return { ok: false, code: 'agent_lane_workspace_stale', diagnostic: 'agent_lane_workspace_stale' }
      }
      const code = laneErrorCodeOf(error)
      return { ok: false, code, diagnostic: code, restoredInput: recovered }
    }
  }

  /** 上次留下的话交给界面。排着的那几句和主动切对话退回来的话走同一条附件认领。读坏了不拖累打开项目。 */
  async function unsentFor(workspace: LaneWorkspaceHandle): Promise<LaneUnsentOpen | undefined> {
    try {
      const stored = workspace.loadUnsent?.()
      if (!stored) return undefined
      return { here: stored.here, composer: stored.composer, drafts: stored.drafts,
        returned: await Promise.all(stored.returned.map(async ({ conversation, ...queued }) => (
          { conversation, input: (await dependencies.restoreInput(workspace, [queued]))[0]! }))) }
    } catch (error) {
      logError('agent', 'lane-unsent-load-failed', error)
      return undefined
    }
  }

  /** 打字就会来：不排队、不等切换。认不出是哪次打开的就当没收到。 */
  function saveUnsent(sender: WebContents, wire: unknown) {
    const { workspaceId, client } = wire as { workspaceId?: unknown; client?: unknown }
    if (active && active.target === sender && active.workspaceId === workspaceId) {
      active.workspace.saveUnsent?.(parseLaneUnsentClient(client))
    }
    return { ok: true as const }
  }

  ipcMain.handle(LANE_IPC_CHANNELS.command, async (event, wire: unknown) => {
    assertTrustedSender(event)
    try {
      if (disposed) throw new Error('agent_lane_disposed')
      const kind = wire && typeof wire === 'object' ? (wire as { kind?: unknown }).kind : undefined
      if (kind === 'single-shot' || kind === 'single-shot-abort') {
        const requestId = (wire as { requestId?: unknown }).requestId
        if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 256) throw new LaneCommandError('A single-shot request needs a request identity')
        const key = `${event.sender.id}:${requestId}`
        if (kind === 'single-shot-abort') {
          singleShots.get(key)?.controller.abort()
          return { ok: true as const }
        }
        if (singleShots.has(key)) throw new Error('agent_lane_request_duplicate')
        const controller = new AbortController()
        const destroyed = () => controller.abort()
        singleShots.set(key, { target: event.sender, controller })
        event.sender.once('destroyed', destroyed)
        try { return { ok: true as const, singleShot: await dependencies.singleShot(event, wire, controller.signal) } }
        finally { singleShots.delete(key); event.sender.removeListener('destroyed', destroyed) }
      }
      if (kind === 'workspace-open') {
        if (active && active.target !== event.sender && !active.target.isDestroyed()) throw new Error('agent_lane_owner_mismatch')
        abortSingleShots(event.sender)
        const workspaceId = randomUUID()
        let approvalPolicy: LaneComposerContext['approvalPolicy'] | undefined
        let unsent: LaneUnsentOpen | undefined
        await replace(async () => {
          await close()
          if (disposed) throw new Error('agent_lane_disposed')
          const workspace = await dependencies.openWorkspace(event, wire)
          if (disposed || event.sender.isDestroyed()) { await workspace.close(); return }
          // 回传本次打开读到的设置，不能拿自动续跑时临时收紧的权限覆盖它。
          approvalPolicy = workspace.initialApprovalPolicy
          unsent = await unsentFor(workspace)
          const target = event.sender
          const push = (projection: LaneWorkspaceProjection) => {
            if (active?.workspaceId !== workspaceId) return
            if (projection.closed) {
              // Structural replacement can close the inner workspace without passing through
              // its session wrapper. Revoke now (close() detaches synchronously before its first
              // await), then serialize disposal before the next open. Never await here: close may
              // itself be waiting for this publisher's operation.
              const previous = switching ? undefined : active
              const closing = close()
              void replace(async () => { await closing }).catch(error => logError('agent', 'workspace-terminal-close-failed', error))
              // 只认本次宿主自行关闭。下一次开关项目会替换同一个 lifecycle。
              if (previous) previous.terminal = lifecycle
            }
            if (!target.isDestroyed()) {
              const trimmed = trimWorkspaceProjectionForIpc(projection)
              target.send(LANE_IPC_CHANNELS.projection, { ...trimmed, workspaceId })
            }
          }
          const destroyed = () => { void replace(async () => { if (active?.workspaceId === workspaceId) await close() }) }
          active = { workspace, workspaceId, target, unsubscribe: workspace.subscribe(push), destroyed }
          target.once('destroyed', destroyed)
          push(workspace.projection())
        })
        return { ok: true as const, workspaceId, approvalPolicy, ...(unsent ? { unsent } : {}) }
      }
      if (kind === 'unsent-save') return saveUnsent(event.sender, wire)
      if (kind === 'workspace-close' && !active && !switching) {
        abortSingleShots(event.sender)
        return { ok: true as const }
      }
      // 命令撞上正在进行的开/关：等，别拒（理由见 settleLifecycle）。等完之后下面每一条判断
      // 看到的都是**落定后**的真相——该归属就执行，该作废就以 `agent_lane_workspace_stale` 收尾。
      if (switching) await settleLifecycle()
      if (kind === 'workspace-close' && !active) {
        abortSingleShots(event.sender)
        return { ok: true as const }
      }
      if (!active || active.target !== event.sender) {
        return { ok: false as const, code: 'agent_lane_closed' as const, diagnostic: 'no workspace is open for this sender' }
      }
      if ((wire as { workspaceId?: unknown }).workspaceId !== active.workspaceId) throw new Error('agent_lane_workspace_stale')
      if (kind === 'workspace-close') {
        await replace(close)
        return { ok: true as const }
      }
      dependencies.validate(event)
      if (switching) throw new Error('agent_lane_opening')
      if (kind === 'workspace-policy') {
        const { policy, expectedResolution } = wire as { policy?: unknown; expectedResolution?: unknown }
        dependencies.updatePolicy(event, policy, active.workspace, expectedResolution)
        return { ok: true as const }
      }
      if (kind === 'workspace-tidy-at') {
        dependencies.updateTidyAt(event, (wire as { at?: unknown }).at, active.workspace)
        return { ok: true as const }
      }
      const owner = active
      const assertCurrentWorkspace = () => {
        if (disposed || switching || active !== owner) throw new Error('agent_lane_workspace_stale')
        dependencies.validate(event)
      }
      if (kind === 'workspace-model') {
        await serializeInput(async () => {
          assertCurrentWorkspace()
          await dependencies.updateModel?.(event, (wire as { model?: unknown }).model, owner.workspace)
        })
        return { ok: true as const }
      }
      if (typeof kind === 'string' && kind.startsWith('receipt-')) {
        return { ok: true as const, ...dependencies.receipt(event, wire, active.workspace) }
      }
      const command = parseLaneCommand(wire)
      const forConversation = laneCommandForConversation(command.kind)
      const address = wire as { expectedLane?: unknown; expectedSessionId?: unknown }
      const expectedConversation = forConversation && typeof address.expectedLane === 'string' && typeof address.expectedSessionId === 'string'
        ? { laneName: address.expectedLane, sessionId: address.expectedSessionId } : undefined
      const assertCurrent = () => {
        assertCurrentWorkspace()
        const conversation = laneConversationOf(owner.workspace.projection())
        if (forConversation && (!expectedConversation || !conversation
          || conversation.laneName !== expectedConversation.laneName || conversation.sessionId !== expectedConversation.sessionId)) {
          throw new Error('agent_lane_workspace_stale')
        }
      }
      assertCurrent()
      if ((command.kind === 'lane-select' || command.kind === 'lane-create') && command.switchFrom) {
        return await switchConversation(owner, command, assertCurrentWorkspace)
      }
      if (command.kind === 'trace-visible-ack') {
        await owner.workspace.execute(command, { expectedConversation })
        return { ok: true as const }
      }
      let execution: Promise<Awaited<ReturnType<LaneWorkspaceHandle['execute']>>>
      if (command.kind === 'prompt' || command.kind === 'steer' || command.kind === 'follow-up') {
        const admissionSignal = owner.workspace.captureInputSignal()
        // Hold the composer until admission, never through a prompt's model request.
        // Approval and abort bypass this queue.
        execution = serializeInput(async () => {
          admissionSignal.throwIfAborted()
          assertCurrent()
          await dependencies.configure(event, wire, owner.workspace)
          admissionSignal.throwIfAborted()
          assertCurrent()
          let acknowledge!: (value: Awaited<ReturnType<LaneWorkspaceHandle['execute']>>) => void
          const accepted = new Promise<Awaited<ReturnType<LaneWorkspaceHandle['execute']>>>((resolve) => { acknowledge = resolve })
          const settled = owner.workspace.execute(command, { expectedConversation, admissionSignal, onAccepted: () => acknowledge({}) })
          void settled.catch(() => undefined)
          return command.kind === 'prompt' ? await Promise.race([accepted, settled]) : await settled
        })
      } else {
        // 只翻看着的旧对话手里没有模型：先照发一句话那样接上（改要点也要写进对话文件，一样）。整理本身不占着输入队列，这时说的话照样排得进来。
        if (command.kind === 'compact' || command.kind === 'edit-summary') {
          await serializeInput(() => dependencies.configure(event, wire, owner.workspace))
          assertCurrent()
        }
        execution = owner.workspace.execute(command, { expectedConversation })
      }
      return desktopOutcome(owner.workspace, await execution)
    } catch (error) {
      // 桥上用**码**标识失败，诊断串供日志与「技术详情」。渲染层的显示边界
      // (`laneCommandFailureText`) 按码取本地化文案，永不把它印成界面文字。
      // 诊断串封顶：一条来自第三方栈/上游正文的失败可以是几十 KB，而它的用途只有日志与
      // 「技术详情」。Codex 对同一格的处置是 UI 2KB / 正文 1KB 上限（codex-rs/protocol/src/error.rs:34）。
      return { ok: false as const, code: laneErrorCodeOf(error), diagnostic: laneDiagnostic(error),
        ...(error instanceof LaneAttachmentError ? { assetIds: error.assetIds } : {}) }
    }
  })

  return {
    dispose: async () => {
      disposed = true
      for (const shot of singleShots.values()) shot.controller.abort()
      await lifecycle
      await close()
    },
  }
}
