import type { TimelineReadInput } from '../../../../electron/shared/agentCapabilities/timelineRead'
import type { TimelineWriteInput, TimelineWriteResult } from '../../../../electron/shared/agentCapabilities/timelineWrite'
import { parseChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { prepareTimelineWrite, readTimelineCapability } from '../../../../electron/shared/timeline/timelineCapability'
import { timelineRevision } from '../../../../electron/shared/timeline/kernel/timelineKernel'
import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import { requireCapabilityProjectId } from '../../capability/capabilityProjectBinding'
import { createWorkbenchAdoptionPorts, readWorkbenchTimeline, readWorkbenchTimelineSnapshot } from '../../adoption/adoptionStorePorts'
import { useWorkbenchStore } from '../../workbenchStore'
import { runProposalUndoByChangeId } from '../../generationCanvas/agent/proposalUndo'

type JsonRecord = Record<string, unknown>

export type TimelineCapabilityTarget = Readonly<{ kind: 'timeline'; clipIds: readonly string[] }>
export type TimelineCapabilityPreconditions = Readonly<{ timeline: Readonly<{ revision: string }> }>
export type TimelineWriteTargetExecution = Readonly<{
  /**
   * 已校验的 lease 项目（MCP 路）。到得了这里就说明它**已经**是 Nomi 打开的那个项目
   * ——不匹配在 capabilityApplyHandler 的项目身份闸就被点名拒了。这里用它而不是再去问一次
   * GUI，是为了收据/撤销元数据的项目身份来自 lease 这一个源，不再从 GUI 状态二次推断。
   * 应用内 Surface 端口：coordinator 按已验证 binding 下发。没有「缺省读 GUI 当前项目」。
   */
  projectId: string
  input: TimelineWriteInput
  target: TimelineCapabilityTarget
  preconditions: TimelineCapabilityPreconditions
  receiptProposalId: string
  approvalId: string
  actionHash: string
  signal: AbortSignal
  assertCurrent(): void
}>

/** 收据/撤销元数据的项目身份：只认请求显式带来的项目（lease 或 coordinator 下发）。 */
function writeProjectId(request: TimelineWriteTargetExecution): string {
  try {
    return requireCapabilityProjectId(request.projectId, 'project_scope_required')
  } catch {
    return ''
  }
}

function assertExecutionCurrent(request: TimelineWriteTargetExecution): void {
  if (request.signal.aborted) throw new SurfacePortWireError('capability_cancelled')
  request.assertCurrent()
}

export function executeTimelineReadTarget(input: Exclude<TimelineReadInput, { operation: 'preview_timeline' }>): JsonRecord {
  const timeline = input.operation === 'read_timeline' ? readWorkbenchTimelineSnapshot() : readWorkbenchTimeline()
  return readTimelineCapability(input, timeline)
}

export function executeTimelineWriteTarget(request: TimelineWriteTargetExecution): TimelineWriteResult {
  assertExecutionCurrent(request)
  const { input } = request
  const state = useWorkbenchStore.getState()
  if (input.operation === 'undo_timeline_edit') {
    const requested = input.changeId ?? input.undoToken
    if (requested && parseChangeId(requested)?.kind === 'canvas') {
      const revision = timelineRevision(state.timeline)
      try {
        runProposalUndoByChangeId(requested)
        return { operation: input.operation, ok: true, undone: true, revision, changeId: requested }
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'undo_conflict'
        return { operation: input.operation, ok: false, undone: false, code, revision, changeId: requested }
      }
    }
  }
  const ports = createWorkbenchAdoptionPorts()
  const base = ports.readTimeline()
  const decision = prepareTimelineWrite({ ...request, projectId: writeProjectId(request) }, base, state.timelineHistory.entries.pastStates)
  if (decision.kind === 'unchanged') return decision.result
  assertExecutionCurrent(request)
  if (decision.kind === 'undo') {
    state.undoTimeline()
    const revision = timelineRevision(useWorkbenchStore.getState().timeline)
    if (revision !== decision.result.revision) {
      return { operation: 'undo_timeline_edit', revision, ok: false, undone: false, code: 'undo_verification_failed', changeId: decision.result.changeId }
    }
    return decision.result
  }
  try {
    ports.commitTimeline(decision.timeline, base, decision.metadata)
  } catch (error) {
    try { ports.restoreTimeline(base) } catch { /* preserve the original error */ }
    throw error
  }
  const landed = ports.readTimeline()
  if (timelineRevision(landed) !== decision.result.revision) {
    const restored = ports.restoreTimeline(base)
    throw new Error(restored ? 'Timeline edit verification failed; changes were recovered' : 'Timeline edit verification failed; recovery is required')
  }
  return decision.result
}
