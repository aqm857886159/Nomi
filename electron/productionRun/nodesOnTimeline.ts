import { isJsonRecord } from '../jsonUtils'
import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { readWorkspaceProject } from '../workspace/workspaceRepository'

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/**
 * 已经排在时间轴上的画布镜头，按存盘的项目算：改时间轴的回执都等存好才发，所以紧接着来读就是新的。
 * 读不到项目就当一个都不知道，照旧说「排上去」，不让读进度这件事跟着失败。
 */
export function nodesOnTimeline(projectId: string): ReadonlySet<string> {
  try {
    const payload = readWorkspaceProject(projectId, getWorkspaceRepositoryDeps())?.payload
    const timeline = isJsonRecord(payload) ? payload.timeline : null
    const clips = list(isJsonRecord(timeline) ? timeline.tracks : null).flatMap((track) => list(isJsonRecord(track) ? track.clips : null))
    return new Set(clips.flatMap((clip) => (isJsonRecord(clip) && typeof clip.sourceNodeId === 'string' ? [clip.sourceNodeId] : [])))
  } catch {
    return new Set()
  }
}
