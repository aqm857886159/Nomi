import { RpcError } from './rpcError'
import { LRUCache } from 'lru-cache'
import { saveProject } from '../projects/repository'
import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { projectAgentPartitionKey, type ProjectBinding } from '../shared/projectBinding'
import { SurfacePortWireError } from '../shared/surfacePortBinding'
import { parseTimelineRequest, prepareTimelineWrite, readTimelineCapability, type TimelineHistoryFrame } from '../shared/timeline/timelineCapability'
import { timelineRevision } from '../shared/timeline/kernel/timelineKernel'
import { normalizeTimeline } from '../shared/timeline/timelineMath'
import { drainWorkspacePersistenceWrites, readWorkspaceProjectAsync } from '../workspace/workspaceRepository'
import { requireBoundProject } from './projectSnapshot'

// Like the editor's session history, retain only a bounded set of before-images. The repository
// owns the durable project and its backup. A restart cannot confer authority on an old undo token.
const history = new LRUCache<string, TimelineHistoryFrame & { partition: string }>({ max: 30 })

export async function executeProjectTimeline(
  lease: ProjectBinding,
  method: 'timeline.read' | 'timeline.write',
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  signal?.throwIfAborted()
  const { projectId, immutableProjectUuid, projectGeneration } = lease
  const expectedBinding = { projectId, immutableProjectUuid, projectGeneration }
  const request = parseTimelineRequest(method, params)
  await drainWorkspacePersistenceWrites()
  const project = requireBoundProject(expectedBinding, await readWorkspaceProjectAsync(projectId, getWorkspaceRepositoryDeps()))
  const payload = project.payload as Record<string, unknown> | undefined
  const timeline = normalizeTimeline(payload?.timeline)
  if (request.kind === 'read') {
    if (request.input.operation === 'preview_timeline') {
      throw new RpcError('Composite frame preview requires the project renderer', 409, {
        code: 'surface_port_unavailable',
        nextAction: 'Open the leased project in Nomi and retry the frame preview.',
      })
    }
    return readTimelineCapability(request.input, timeline)
  }

  const partition = projectAgentPartitionKey(expectedBinding)
  const frames: TimelineHistoryFrame[] = []
  history.rforEach(entry => { if (entry.partition === partition) frames.push(entry) })
  const decision = prepareTimelineWrite({
    projectId,
    input: request.input,
    preconditions: { timeline: { revision: request.revision } },
    ...request.authority,
  }, timeline, frames)
  if (decision.kind === 'unchanged') return decision.result
  // Never acknowledge an edit the editor would silently alter while reloading.
  if (timelineRevision(normalizeTimeline(decision.timeline)) !== decision.result.revision) {
    throw new SurfacePortWireError('capability_execution_failed')
  }
  signal?.throwIfAborted()
  await saveProject(projectId, {
    expectedBinding, expectedRevision: project.revision,
    payload: { ...payload, timeline: decision.timeline },
  })
  const { metadata } = decision
  if (decision.kind === 'apply') history.set(metadata.undoToken, { partition, value: timeline, metadata })
  else history.delete(metadata.undoToken)
  return decision.result
}
