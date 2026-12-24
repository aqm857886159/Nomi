/**
 * [INPUT]: 依赖 ../../../store/generationCanvasStore、../bridge/persistOutputs、../model/directorIds / directorNodeMeta / directorProject / directorTypes、
 *          ../../../nodes/nodeSizing、./createStagingReferenceNode、./describeCharacterPositions、./DirectorHeadlessCapture、./hostNotice
 * [OUTPUT]: 对外提供 persistStagingCaptureResult（使用出片时刻冻结的场景快照落盘站位图并写回画布）
 * [POS]: StagingCaptureHost 的非组件落盘辅助，从组件文件拆出以满足 react-refresh/only-export-components 并供回归单测直接调用。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../../../../project/projectCanvasReadSurface'
import { computeMediaMetaPatch } from '../../../nodes/nodeSizing'
import { useGenerationCanvasStore } from '../../../store/generationCanvasStore'
import { persistDirectorScreenshot } from '../bridge/persistOutputs'
import { createOutputId } from '../model/directorIds'
import { DIRECTOR_PROJECT_META_KEY, STAGING_AUTO_CAPTURE_META_KEY } from '../model/directorNodeMeta'
import { normalizeDirectorProject } from '../model/directorProject'
import type { DirectorProject } from '../model/directorTypes'
import { attachStagingReference, readStagingAutoCapture } from './createStagingReferenceNode'
import { describeCapturedFramePositions } from './describeCharacterPositions'
import type { HeadlessCaptureResult } from './DirectorHeadlessCapture'
import type { notifyHostOutcome } from './hostNotice'

function imageNodeSize(width: number, height: number): { width: number; height: number; previewHeight: number } {
  const aspectRatio = width / Math.max(1, height)
  const nodeWidth = aspectRatio >= 1.75 ? 420 : aspectRatio <= 0.72 ? 260 : 340
  const previewHeight = Math.min(520, Math.max(120, Math.round(nodeWidth / Math.max(0.01, aspectRatio))))
  return { width: nodeWidth, height: previewHeight, previewHeight }
}

/** 截图写回工程产物清单（与全屏壳的截图同口径：只存资产句柄） */
function projectWithScreenshot(project: DirectorProject, name: string, assetUrl: string): DirectorProject {
  const cameraName = project.scenes[0]?.cameras[0]?.name ?? ''
  const output = { id: createOutputId(), name, cameraName, assetUrl, createdAt: Date.now() }
  return { ...project, outputs: { ...project.outputs, screenshots: [output, ...project.outputs.screenshots] } }
}

/** 站位图落盘与写回画布：必须吃出片时刻冻结的 capturedProject，禁止在异步落盘后再重读最新节点场景。 */
export async function persistStagingCaptureResult({
  nodeId,
  capturedProject,
  capture,
  title,
  prompt,
  originProject,
}: {
  nodeId: string
  capturedProject: DirectorProject
  capture: HeadlessCaptureResult | null
  title: string
  prompt: string
  originProject: ProjectExecutionContext | null
}): Promise<Parameters<typeof notifyHostOutcome>[0] | null> {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((candidate) => candidate.id === nodeId)
  const staging = node ? readStagingAutoCapture(node) : null
  const clearFlag = () => {
    const current = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)
    if (!current) return
    const meta = { ...(current.meta || {}) }
    delete meta[STAGING_AUTO_CAPTURE_META_KEY]
    useGenerationCanvasStore.getState().updateNode(nodeId, { meta })
  }
  try {
    if (!node || !capture || capture.frames.length === 0) return null
    const capturedScene = capturedProject.scenes.find((item) => item.id === capturedProject.activeSceneId) ?? capturedProject.scenes[0]
    const stagingCharacterPositions = capturedScene
      ? describeCapturedFramePositions({
        scene: capturedScene,
        readback: capture.frameReadbacks[0],
        aspect: capture.width / Math.max(1, capture.height),
      })
      : ''
    const persisted = await persistDirectorScreenshot(capture.frames[0], nodeId, title, originProject)
    if (originProject && !isProjectExecutionContextCurrent(originProject)) return null
    const createdAt = Date.now()
    const imageNode = store.addNode({
      kind: 'image',
      title,
      prompt,
      position: { x: Math.round(node.position.x + 380), y: Math.round(node.position.y) },
    })
    const size = imageNodeSize(capture.width, capture.height)
    const result = { id: `staging-shot-${imageNode.id}-${createdAt}`, type: 'image' as const, url: persisted.url, assetId: persisted.assetId, raw: persisted.raw, createdAt }
    const mediaMeta = computeMediaMetaPatch({
      resultType: result.type,
      meta: imageNode.meta || {},
      width: capture.width,
      height: capture.height,
    })?.meta
    store.updateNode(imageNode.id, {
      result,
      history: [result],
      status: 'success',
      size: { width: size.width, height: size.height },
      meta: {
        ...(imageNode.meta || {}),
        ...(mediaMeta || {}),
        source: 'director-camera',
        sourceNodeId: nodeId,
        // 站位构图图：被当 composition_ref 喂关键帧时触发「构图控制 + 写实重渲染 + 禁文字标签」提示词后缀
        stagingComposition: true,
        ...(stagingCharacterPositions ? { stagingCharacterPositions } : {}),
        localOnly: persisted.localOnly,
        previewHeight: size.previewHeight,
      },
    })
    store.connectNodes(nodeId, imageNode.id, 'reference')
    const attach = attachStagingReference(imageNode.id, staging?.targetNodeId)
    const notice = attach.kind === 'not_connected'
      ? { nodeId: imageNode.id, identity: `staging-attach:${imageNode.id}`, reason: attach.reason, message: attach.message }
      : null
    const latest = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)
    const latestProject = normalizeDirectorProject(latest?.meta?.[DIRECTOR_PROJECT_META_KEY] ?? capturedProject)
    store.updateNode(nodeId, { meta: { ...(latest?.meta || node.meta || {}), [DIRECTOR_PROJECT_META_KEY]: projectWithScreenshot(latestProject, title, persisted.url) } })
    return notice
  } catch (error) {
    if (originProject && !isProjectExecutionContextCurrent(originProject)) return null
    throw error
  } finally {
    if (!originProject || isProjectExecutionContextCurrent(originProject)) clearFlag()
  }
}
