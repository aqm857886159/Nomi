import { previewResultSchema, type TimelineReadInput } from '../../../../electron/shared/agentCapabilities/timelineRead'
import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import { renderTimelineFrame } from '../../export/timelineFrameCanvas'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { selectCompositionAspectRatio } from '../composition'
import { useWorkbenchStore } from '../../workbenchStore'
import { timelineRevision } from '../kernel/timelineKernel'
import { resolveTimelinePlaybackUrls, useSavedLinks } from '../timelinePlaybackUrl'
import { executeTimelineReadTarget, previewTimelineEditPlan } from './timelineCapabilityTarget'

function snapshot(projectId: string, frame: number) {
  const state = useWorkbenchStore.getState()
  const timeline = resolveTimelinePlaybackUrls(state.timeline, useGenerationCanvasStore.getState().nodes, useSavedLinks.getState().local)
  const aspectRatio = selectCompositionAspectRatio(state)
  const revision = timelineRevision(state.timeline)
  const playbackRevision = timeline === state.timeline ? revision : timelineRevision(timeline)
  const key = JSON.stringify([projectId, revision, aspectRatio, frame, playbackRevision])
  return { timeline, aspectRatio, revision, key }
}

type Preview = ReturnType<typeof previewResultSchema.parse>
// One completed frame per project lifetime. Never share an in-flight caller's cancellation.
let lastFrame: { key: string; value: Preview; lifetime: AbortSignal } | undefined

export async function readTimelineSurface({ input, projectId, signal }: {
  input: TimelineReadInput
  projectId: string
  signal: AbortSignal
}) {
  if (input.operation === 'propose_edit_plan') return previewTimelineEditPlan(input, { projectId, signal })
  if (input.operation !== 'preview_timeline') return executeTimelineReadTarget(input)
  if (signal.aborted) throw new SurfacePortWireError('capability_cancelled')
  const { frame, operation } = input
  const { timeline, aspectRatio, revision, key } = snapshot(projectId, frame)
  if (lastFrame?.key === key && !lastFrame.lifetime.aborted) return lastFrame.value
  const rendered = await renderTimelineFrame(timeline, frame, aspectRatio, signal)
  if (signal.aborted) throw new SurfacePortWireError('capability_cancelled')
  if (snapshot(projectId, frame).key !== key) throw new SurfacePortWireError('capability_target_stale')
  const value = previewResultSchema.parse({ operation, projectId, frame, revision, aspectRatio, ...rendered })
  lastFrame = { key, value, lifetime: signal }
  return value
}
