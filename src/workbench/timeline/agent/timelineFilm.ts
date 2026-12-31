// 看成片的渲染层这一半：把时间轴备成一份料（和导出同一份清单、露面的字幕图、字幕的框、帧号层），
// 画和量都在主进程（electron/export/filmSheet.ts），这里不画媒体。
import { getDesktopBridge } from '../../../desktop/bridge'
import {
  FILM_LABEL_HEIGHT, boundFindings, filmSheetLayout, noPicture, pickFilmCells,
  type FilmCell, type FilmSheetReply, type FilmTextBox,
} from '../../../../electron/shared/agentCapabilities/filmSheet'
import { previewResultSchema, type TimelineReadInput } from '../../../../electron/shared/agentCapabilities/timelineRead'
import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import { blobToDataUrl } from '../../../lib/removeBackground'
import { buildRenderManifestRequest } from '../../export/renderManifest'
import { drawTextOverlay } from '../../export/textOverlayPng'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { selectViewedAspect, selectCompositionResolution } from '../composition'
import { timelineRevision } from '../kernel/timelineKernel'
import { drawnTextClips, drawTextBox } from '../textOverlayCanvas'
import { timelineTimecodePrecise } from '../timelineTimecode'
import { resolveTimelinePlaybackUrls, useSavedLinks } from '../timelinePlaybackUrl'
import { recentVersions } from '../versions/timelineVersionLines'
import { itemsOf } from '../kernel/timelineFollow'
import { timelineReading } from './timelineReading'
import { executeTimelineReadTarget, previewTimelineEditPlan, snapshotShotNames } from './timelineCapabilityTarget'

function snapshot() {
  const state = useWorkbenchStore.getState()
  const timeline = resolveTimelinePlaybackUrls(state.timeline, useGenerationCanvasStore.getState().nodes, useSavedLinks.getState().local)
  const aspectRatio = selectViewedAspect(state)
  const revision = timelineRevision(state.timeline)
  const key = JSON.stringify([revision, aspectRatio, timelineRevision(timeline)])
  return { timeline, aspectRatio, resolution: selectCompositionResolution(state), revision, key }
}

/** 编码由浏览器在空闲时做，不占住正在放预览的主线程。 */
async function pngBase64(canvas: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Film sheet layer could not be encoded')
  return (await blobToDataUrl(blob)).split(',')[1]
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Film sheet canvas is unavailable')
  return { canvas, context }
}

function drawLabels(profile: { width: number; height: number; fps: number }, cells: readonly FilmCell[]): HTMLCanvasElement {
  const { at, cellHeight, width, height } = filmSheetLayout(profile, cells.length)
  const { canvas, context } = canvasOf(width, height)
  context.font = '16px sans-serif'
  context.textBaseline = 'middle'
  cells.forEach((cell, index) => context.fillText(`frame ${cell.frame} · ${timelineTimecodePrecise(cell.frame, profile.fps)}`, at(index).left + 2, at(index).top + cellHeight + FILM_LABEL_HEIGHT / 2))
  return canvas
}

export async function readTimelineSurface({ input, projectId, signal }: {
  input: TimelineReadInput
  projectId: string
  signal: AbortSignal
}) {
  if (input.operation === 'propose_edit_plan') return previewTimelineEditPlan(input, { projectId, signal })
  if (input.operation === 'read_timeline' && !input.offset) return executeTimelineReadTarget(input, await recentVersions(projectId))
  if (input.operation !== 'preview_timeline') return executeTimelineReadTarget(input)
  const stillWanted = () => { if (signal.aborted) throw new SurfacePortWireError('capability_cancelled') }
  stillWanted()
  const { timeline, aspectRatio, resolution, revision, key } = snapshot()
  const manifest = buildRenderManifestRequest({ projectId, timeline, aspectRatio, resolution, quality: 'standard', preset: 'publish' })
  const { durationFrames, tracks } = manifest.timeline
  // 只看不改，问过了头就收到片尾；整截都在片尾之后，就看片尾同样长的一截。
  const { startFrame: from = 0, endFrame: to = durationFrames } = input
  const endFrame = Math.min(to, durationFrames)
  const startFrame = from < endFrame ? from : Math.max(0, endFrame - (to - from))
  const range = { startFrame, endFrame }
  const location = timelineReading(timeline, snapshotShotNames())
  const items = new Map(itemsOf(timeline).map(item => [item.id, item]))
  const answer = ({ findings: all, ...seen }: FilmSheetReply, captionsChecked: number) => {
    const { findings, findingsOmitted } = boundFindings(all)
    const at = (frame: number) => timelineTimecodePrecise(frame, timeline.fps)
    return previewResultSchema.parse({
      operation: input.operation, projectId, revision, aspectRatio, fps: timeline.fps, ...range, captionsChecked,
      findings: findings.map((row) => {
        const item = row.clipId && items.get(row.clipId)
        const shot = item && location(item).shot
        return { ...row, ...(shot ? { shot } : {}), time: `${at(row.startFrame)}-${at(row.endFrame)}` }
      }), findingsOmitted, ...seen,
    })
  }
  if (!durationFrames) return answer({ findings: [], picture: noPicture('The timeline is empty: put clips on it first.') }, 0)
  const desktop = getDesktopBridge()?.exports
  if (!desktop) throw new SurfacePortWireError('surface_port_unavailable')

  const { width, height } = manifest.profile
  const cells = pickFilmCells(tracks, range)
  const captions = drawnTextClips(timeline, width, height).filter((clip) => clip.startFrame < endFrame && clip.endFrame > startFrame)
  const ruler = canvasOf(1, 1).context
  const textBoxes = captions.flatMap(({ id, style, ...clip }, index): FilmTextBox[] => {
    const box = drawTextBox(ruler, captions[index], width, height)
    return box ? [{ clipId: id, title: style === 'title', startFrame: clip.startFrame, endFrame: clip.endFrame, box }] : []
  })
  manifest.textOverlays = []
  for (const clip of captions) {
    if (!cells.some(({ frame }) => clip.startFrame <= frame && frame < clip.endFrame)) continue
    const canvas = drawTextOverlay(clip, width, height)
    if (canvas) manifest.textOverlays.push({ id: clip.id, startFrame: clip.startFrame, endFrame: clip.endFrame, pngBase64: await pngBase64(canvas) })
    stillWanted()
  }
  const labelsPngBase64 = await pngBase64(drawLabels(manifest.profile, cells))
  stillWanted()

  const requestId = crypto.randomUUID()
  const cancel = () => void desktop.cancelFilmSheet(requestId)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const seen = await desktop.filmSheet({ requestId, projectId, manifest, ...range, cells, textBoxes, labelsPngBase64 })
    stillWanted()
    if (snapshot().key !== key) throw new SurfacePortWireError('capability_target_stale')
    return answer(seen, textBoxes.length)
  } catch (error) {
    stillWanted()
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
