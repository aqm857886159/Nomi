import { expect, it } from 'vitest'
import { resolveStoryboardBatchPlanMode } from '../../../workbench/creation/storyboard/exec/storyboardFrameActions'
import { deriveStoryboardBatch, deriveStoryboardRowRuntimes } from '../../../workbench/creation/storyboard/exec/storyboardRowStatus'
import { storyboardShotToCreateNodesArgs } from '../../../workbench/generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../../workbench/generationCanvas/model/generationCanvasTypes'
import { buildSixShotBatch, FRAMES_IMAGE_MODELS, FRAMES_VIDEO_MODELS } from './storyboardFramesFixtures'

it.each([false, true])('matches six-shot work to the exact missing frames (S02 missing: %s)', missingOpening => {
  const { plan, frameImageUrlsByShotId } = buildSixShotBatch('zh')
  const designId = 'six-shots'
  const nodes = Object.entries(frameImageUrlsByShotId).flatMap(([shotId, images]) =>
    Object.entries(images).flatMap(([frameId, url]): GenerationCanvasNode[] => {
      if (missingOpening && shotId === 'shot-s02') return []
      // A missing excluded picture on S05 must not create a job.
      if (missingOpening && shotId === 'shot-s05' && frameId === 'frame-3') return []
      const id = shotId + '/' + frameId
      return [{
        id, kind: 'image', title: id, position: { x: 0, y: 0 }, status: 'success',
        meta: { storyboardDesignId: designId, shotId, storyboardFrameId: frameId, storyboardKeyframe: true },
        result: { id, type: 'image', url, createdAt: 1 },
      }]
    }),
  )
  const rows = deriveStoryboardRowRuntimes({
    plan, designId, nodes, imageModelOptions: FRAMES_IMAGE_MODELS, videoModelOptions: FRAMES_VIDEO_MODELS,
  })
  const { runnable, excluded } = deriveStoryboardBatch(rows)
  const jobs = runnable.flatMap(({ shot, mode, exec }) => {
    const existingFrameNodeIds = Object.fromEntries(Object.entries(exec.frameStates ?? {})
      .flatMap(([id, frame]) => frame.nodeId ? [[id, frame.nodeId] as const] : []))
    return storyboardShotToCreateNodesArgs(plan, shot, { storyboardDesignId: designId, mode, existingFrameNodeIds }).nodes
  })
  const images = jobs.filter(node => node.kind === 'image').map(node => [node.metadata?.shotId, node.metadata?.storyboardFrameId])
  expect(images).toEqual([
    ...(missingOpening ? [['shot-s02', 'frame-1']] : []),
    ['shot-s03', 'frame-2'], ['shot-s04', 'frame-3'], ['shot-s04', 'frame-4'], ['shot-s06', 'frame-2'],
  ])
  const videos = jobs.filter(node => node.kind === 'video')
  expect(videos.map(node => node.metadata?.shotId)).toEqual(plan.shots.map(shot => shot.shotId))
  expect(runnable.map(row => row.exec.pendingFrameCount ?? 0)).toEqual([0, Number(missingOpening), 1, 2, 0, 1])
  // S01 is text only. This ordinary batch never reads the first-frames-only canvas branch.
  const mode = resolveStoryboardBatchPlanMode(plan, designId, runnable, excluded, key => key)
  expect(mode.firstFramesOnly).toBe(false)
  expect(mode.summary).toEqual({ images: images.length, videos: videos.length })
})
