/**
 * [INPUT]: 依赖 react、react-i18next、../../../store/generationCanvasStore、../../../model/generationCanvasTypes、
 *          ../model/directorProject 的 normalizeDirectorProject、../model/directorNodeMeta 的 meta 键、
 *          ./createStagingReferenceNode 的 readStagingAutoCapture、./DirectorHeadlessCapture、./stagingCapturePersist 的 persistStagingCaptureResult
 * [OUTPUT]: 对外提供 StagingCaptureHost：常驻挂在画布上，扫到带 stagingAutoCapture 的 director 节点 → 离屏出一张站位图 →
 *          经 persistStagingCaptureResult 使用出片时刻冻结的场景快照落盘并写回画布
 * [POS]: director/agent 的 create_staging_reference 执行下半场。常驻而不挂在节点里：React Flow 只渲染视口内节点，挂节点里的截图永不触发（V1 根因，入籍保留）。
 *        一次只处理一个节点；结果处理失败也清标志，不让 Host 卡死。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../../store/generationCanvasStore'
import { withProjectAction } from '../../../../project/projectCanvasReadSurface'
import { DIRECTOR_NODE_KIND, DIRECTOR_PROJECT_META_KEY } from '../model/directorNodeMeta'
import { normalizeDirectorProject } from '../model/directorProject'
import type { DirectorProject } from '../model/directorTypes'
import { readStagingAutoCapture } from './createStagingReferenceNode'
import { DirectorHeadlessCapture, type HeadlessCaptureResult } from './DirectorHeadlessCapture'
import { notifyHostOutcome } from './hostNotice'
import { persistStagingCaptureResult } from './stagingCapturePersist'

const STILL_TIMES = [0]

function isPendingStaging(node: GenerationCanvasNode): boolean {
  return node.kind === DIRECTOR_NODE_KIND && readStagingAutoCapture(node) !== null
}

export function StagingCaptureHost(): JSX.Element | null {
  const { t } = useTranslation()
  const pendingNode = useGenerationCanvasStore((state) => state.nodes.find(isPendingStaging) ?? null)
  const processingRef = React.useRef<string | null>(null)

  const handleResult = React.useCallback(
    async (nodeId: string, capturedProject: DirectorProject, capture: HeadlessCaptureResult | null) => {
      // 常驻出图宿主的「动作起点」= 拿到这次离屏截图结果的那一刻：此刻签发原项目，落盘与写回画布只认它。
      const originProject = withProjectAction((issued) => issued) ?? null
      try {
        const notice = await persistStagingCaptureResult({
          nodeId,
          capturedProject,
          capture,
          title: t('director.agent.stagingReference'),
          prompt: t('director.agent.stagingPrompt'),
          originProject,
        })
        if (notice) notifyHostOutcome(notice)
      } finally {
        processingRef.current = null
      }
    },
    [t],
  )

  const nodeId = pendingNode?.id ?? null
  const project = React.useMemo(
    () => (pendingNode ? normalizeDirectorProject(pendingNode.meta?.[DIRECTOR_PROJECT_META_KEY]) : null),
    // 只在换节点时重建工程：出图期间节点 meta 的其它写入不该重挂离屏画布
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodeId],
  )
  const onResult = React.useCallback((result: HeadlessCaptureResult | null) => {
    if (nodeId && project) void handleResult(nodeId, project, result)
  }, [handleResult, nodeId, project])

  if (!pendingNode || !project || !nodeId) return null
  if (processingRef.current && processingRef.current !== nodeId) return null
  processingRef.current = nodeId
  return <DirectorHeadlessCapture key={nodeId} project={project} times={STILL_TIMES} onResult={onResult} />
}
