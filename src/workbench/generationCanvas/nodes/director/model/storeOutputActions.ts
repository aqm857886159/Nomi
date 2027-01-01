/**
 * [INPUT]: 依赖 ./directorStore 的 CommitProject / StoreGet / StoreSet 类型、./directorIds 的 createOutputId、./directorTypes（DirectorOutputImage / DirectorOutputVideo）
 * [OUTPUT]: 对外提供 DirectorOutputActions、createOutputActions、DirectorNewOutput、prependDirectorOutput：产物增删（截图 / 视频，进清单的唯一写法）、录制进度瞬态
 * [POS]: director/model 的产物动作集（清单 §4.7）：产物只存资产句柄进工程 outputs；录制进度 videoRecording 是瞬态（不入工程、不进撤销栈）。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { createOutputId } from './directorIds'
import type { CommitProject, StoreGet, StoreSet } from './directorStore'
import type { DirectorOutputImage, DirectorOutputVideo, DirectorProject } from './directorTypes'

/** 一件新产物（截图 / 视频）。id 与时间由这里发，调用方只说是什么。 */
export type DirectorNewOutput =
  | { kind: 'image'; value: Omit<DirectorOutputImage, 'id' | 'createdAt'> }
  | { kind: 'video'; value: Omit<DirectorOutputVideo, 'id' | 'createdAt'> }

/** 产物进清单的唯一写法（新的在前）。编辑器开着走 store 动作，关着由登记处改节点上的工程，两条都到这里。 */
export function prependDirectorOutput(draft: DirectorProject, output: DirectorNewOutput) {
  const stamp = { id: createOutputId(), createdAt: Date.now() }
  if (output.kind === 'image') draft.outputs.screenshots.unshift({ ...output.value, ...stamp })
  else draft.outputs.videos.unshift({ ...output.value, ...stamp })
}

export type VideoRecordingProgress = { current: number; total: number }

export type DirectorOutputActions = {
  addOutput: (output: DirectorNewOutput) => void
  removeOutput: (id: string) => void
  setVideoRecording: (progress: VideoRecordingProgress | null) => void
}

export function createOutputActions(set: StoreSet, get: StoreGet, commitProject: CommitProject): DirectorOutputActions {
  const save = () => get().saveState()
  return {
    addOutput: (output) => {
      save()
      commitProject((project) => prependDirectorOutput(project, output))
    },
    removeOutput: (id) => {
      save()
      commitProject((project) => {
        project.outputs.screenshots = project.outputs.screenshots.filter((item) => item.id !== id)
        project.outputs.videos = project.outputs.videos.filter((item) => item.id !== id)
      })
    },
    setVideoRecording: (progress) => set({ videoRecording: progress }),
  }
}
