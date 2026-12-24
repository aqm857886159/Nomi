/**
 * [INPUT]: 依赖 ../../../store/generationCanvasStore、../bridge/persistOutputs、../model/directorIds / directorPreviewState / directorTypes、
 *          ./describeCharacterPositions、./directorPreviewCapture、./DirectorHeadlessCapture、./hostNotice
 * [OUTPUT]: 对外提供 persistPreview（使用采帧时刻冻结的场景快照落盘 3D-BOX 预演并写回 ready）
 * [POS]: CameraMoveCaptureHost 的非组件落盘辅助，从组件文件拆出以满足 react-refresh/only-export-components 并供回归单测直接调用。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../../../../project/projectCanvasReadSurface'
import { useGenerationCanvasStore } from '../../../store/generationCanvasStore'
import { persistDirectorFramesVideo } from '../bridge/persistOutputs'
import { createOutputId } from '../model/directorIds'
import { readDirectorPreview } from '../model/directorPreviewState'
import type { DirectorProject } from '../model/directorTypes'
import { describeCapturedFramePositions } from './describeCharacterPositions'
import { applyPreviewCaptured } from './directorPreviewCapture'
import type { HeadlessCaptureResult } from './DirectorHeadlessCapture'
import { notifyHostOutcome } from './hostNotice'

/** 挂接给的提示：说的是目标镜头，「定位节点」对准它；同一个镜头的提示互相替换，原因码就是这句话（挂接核只给文案）。 */
function notifyAttach(targetNodeId: string, message: string): void {
  notifyHostOutcome({ nodeId: targetNodeId, identity: `director-attach:${targetNodeId}`, reason: message, message })
}

/** 3D-BOX 预演：必须使用采帧时刻冻结的 capturedProject 计算首帧角色位置，禁止在异步落盘后再重读最新场景。 */
export async function persistPreview(
  nodeId: string,
  revision: string,
  sourceFingerprint: string,
  fps: number,
  title: string,
  capture: HeadlessCaptureResult,
  originProject: ProjectExecutionContext | null,
  capturedProject: DirectorProject,
): Promise<boolean> {
  const scene = capturedProject.scenes.find((item) => item.id === capturedProject.activeSceneId) ?? capturedProject.scenes[0]
  const characterLayout = scene
    ? describeCapturedFramePositions({
      scene,
      readback: capture.frameReadbacks[0],
      aspect: capture.width / Math.max(1, capture.height),
      openingFrame: true,
    })
    : ''
  const persisted = await persistDirectorFramesVideo(capture.frames, nodeId, title, fps, originProject)
  if (!persisted.url || (originProject && !isProjectExecutionContextCurrent(originProject))) return false
  const createdAt = Date.now()
  const outcome = applyPreviewCaptured(nodeId, revision, persisted.url, persisted.assetId, { id: createOutputId(), name: title, width: capture.width, height: capture.height, duration: capture.frames.length / fps, createdAt }, sourceFingerprint, characterLayout || undefined)
  if (outcome?.toast) {
    // 有提示 = 挂接核看过目标镜头；预演写回 ready 时照旧记着它（没有就退回指这个导演节点）
    const director = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)
    notifyAttach(readDirectorPreview(director)?.targetNodeId ?? nodeId, outcome.toast.message)
  }
  return true
}
