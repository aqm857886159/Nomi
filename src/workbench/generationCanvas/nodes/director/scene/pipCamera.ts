/**
 * [INPUT]: 依赖 ../model/directorStore 的 DirectorStoreState、../model/programCamera 的 programCameraIdAt
 * [OUTPUT]: 对外提供 PipRect 类型、pipCameraIdOf
 * [POS]: 播放 / 录制只看节目机位。导演页停播且还没有机位片段时预览最后添加的机位，有剪辑后保留节目黑场。
 *        精修停播 = 手动指定 → 播放头处的节目机位 → 正在 POV 的机位 → 选中机位 → 第一台。
 *        PipRenderer 与 DOM 侧 PipViewport 共用，保证画面与外壳看的是同一台。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import type { DirectorStoreState } from '../model/directorStore'
import { programCameraIdAt } from '../model/programCamera'

// 相对画布左上角的 CSS 像素矩形
export type PipRect = { x: number; y: number; width: number; height: number } | null

export function pipCameraIdOf(state: DirectorStoreState, options: { followProgram?: boolean } = {}): string | null {
  const scene = state.activeScene()
  const live = state.timeline.isPlaying || state.recording
  if (options.followProgram || live) {
    // 静态机位按创建顺序追加。未剪辑时预览新机位，普通选中不切换导演页的画面。
    if (!live && !scene.cameras.some((camera) => camera.trajectoryClips?.length || camera.closeupClips?.length)) {
      return scene.cameras.at(-1)?.id ?? null
    }
    return programCameraIdAt(state.timeline.currentTime, scene.cameras, scene.timelineTrackOrder)
  }
  const has = (id: string | null | undefined): id is string => Boolean(id) && scene.cameras.some((camera) => camera.id === id)
  if (has(state.previewCameraId)) return state.previewCameraId
  const program = programCameraIdAt(state.timeline.currentTime, scene.cameras, scene.timelineTrackOrder)
  if (program) return program
  if (state.activeCameraId !== 'free' && has(state.activeCameraId)) return state.activeCameraId
  if (has(state.selection.cameraId)) return state.selection.cameraId
  return scene.cameras[0]?.id ?? null
}
