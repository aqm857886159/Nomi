import { hasUsableResult } from '../generationCanvas/runner/generationScopeFacts'
import { stableShotId } from '../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { findShotNode } from '../creation/storyboard/exec/storyboardNodeBinding'
import { storyboardLabelSource } from '../generation/list/storyboardLabels'
import { resolveStoryboardShotLabel, type StoryboardShotLabel } from '../../../electron/shared/canvas/storyboardShotLabel'
import type { StoryboardDesign } from '../workbenchTypes'
import type { TimelineClip, TimelineTrack } from './timelineTypes'

/** 还没有画面的一镜：分镜表里的哪一行、几号；画布上建过节点就带着。 */
export type MissingShot = { shotId: string; number: number; node: GenerationCanvasNode | null }

export type MissingShotGap = {
  startFrame: number
  endFrame: number
  documentId: string
  designId: string
  /** 前一段的名字用的那份（分镜名、项目里是不是不止一份）。 */
  label: StoryboardShotLabel
  /** 按镜号排，至少一镜。 */
  shots: MissingShot[]
}

/**
 * 这条轨上哪几处空着是因为镜头还没生成。每次从分镜方案现算，不另存一份：
 * 前后两段出自同一份分镜、镜号不连续、中间真有空（别的画面轨也没盖着），而且缺的那几镜还没有画面。
 */
export function missingShotGaps(
  track: TimelineTrack,
  tracks: readonly TimelineTrack[],
  designsByDocumentId: Readonly<Record<string, readonly StoryboardDesign[]>>,
  nodes: readonly GenerationCanvasNode[],
): MissingShotGap[] {
  if (track.type === 'audio' || track.clips.length < 2) return []
  const source = storyboardLabelSource(designsByDocumentId)
  if (source.length === 0) return []
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const labelOf = (clip: TimelineClip) => {
    const node = nodeById.get(clip.sourceNodeId)
    return node ? resolveStoryboardShotLabel(node, source) : null
  }
  const covered = (start: number, end: number) => tracks.some((other) => other.id !== track.id && other.type !== 'audio'
    && other.clips.some((clip) => clip.startFrame < end && clip.endFrame > start))
  return track.clips.slice(1).flatMap((next, index) => {
    const previous = track.clips[index]!
    if (previous.endFrame >= next.startFrame) return []
    const from = labelOf(previous)
    const to = labelOf(next)
    if (!from || !to || from.designId !== to.designId || to.number - from.number < 2 || covered(previous.endFrame, next.startFrame)) return []
    for (const [documentId, designs] of Object.entries(designsByDocumentId)) {
      const design = designs.find((candidate) => candidate.id === from.designId)
      if (!design) continue
      const shots = design.plan.shots
        .filter((shot) => shot.index > from.number && shot.index < to.number)
        .sort((left, right) => left.index - right.index)
        .map((shot) => ({ shotId: stableShotId(shot), number: shot.index, node: findShotNode(nodes, design.id, shot) }))
        .filter((shot) => !hasUsableResult(shot.node))
      return shots.length > 0 ? [{ startFrame: previous.endFrame, endFrame: next.startFrame, documentId, designId: design.id, label: from, shots }] : []
    }
    return []
  })
}

/** 「03」「03–05」「03、05」：连着的写成一截。 */
export function shotNumbers(numbers: readonly number[]): string {
  const runs: [number, number][] = []
  for (const number of numbers) {
    const last = runs[runs.length - 1]
    if (last && last[1] + 1 === number) last[1] = number
    else runs.push([number, number])
  }
  const pad = (number: number) => String(number).padStart(2, '0')
  return runs.map(([from, to]) => (from === to ? pad(from) : `${pad(from)}–${pad(to)}`)).join(', ')
}
