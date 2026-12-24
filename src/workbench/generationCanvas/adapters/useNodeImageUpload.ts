import React from 'react'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { persistNodeMediaFile } from './persistNodeImage'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { logRendererError } from '../../../desktop/rendererLog'

/**
 * 卡片 / 节点「上传一张图」的统一回调。
 *
 * 先用 base64 让人马上看到图（只在屏幕上，不存盘、不进日志），紧接着把 File 落盘换成 nomi-local://，
 * 这一笔才存。撤销点立在第一笔，两笔算一步。存不成才把 base64 存下来（不丢图）。
 *
 * 单一真相源：Scene/Character/Prop 三张图片卡共用此 hook，不各写一份（P1）。
 */
export function useNodeImageUpload(nodeId: string, source: string): (dataUrl: string, file: File, context: ProjectExecutionContext) => void {
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  return React.useCallback(
    (dataUrl: string, file: File, context: ProjectExecutionContext) => {
      // context 由选文件那一刻（读 FileReader 之前）捕获后传入；这里只复验，不再现取当前项目。
      if (!isProjectExecutionContextCurrent(context)) return
      const createdAt = Date.now()
      const mergeMeta = (patch: Record<string, unknown>) => {
        const current = useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)?.meta || {}
        return { ...current, ...patch }
      }
      const shown = (result: GenerationNodeResult, uploadStatus: string, localOnly: boolean) => ({
        result, history: [result], status: 'success' as const, meta: mergeMeta({ source, uploadStatus, localOnly }),
      })
      const preview = { id: `upload-${createdAt}`, type: 'image' as const, url: dataUrl, createdAt }
      updateNode(nodeId, shown(preview, 'uploading', true), { persist: false, emit: false })
      void persistNodeMediaFile(file, nodeId, context).catch((error) => {
        if (isProjectExecutionContextCurrent(context) && !isProjectImportCancellation(error)) logRendererError('node-image-upload-failed', error)
        return null
      }).then((media) => {
        if (!isProjectExecutionContextCurrent(context)) return
        const hosted = media && { id: `asset-${createdAt}`, type: 'image' as const, ...media, createdAt }
        updateNode(nodeId, hosted ? shown(hosted, 'uploaded', false) : shown(preview, 'local-only', true), { history: false })
      })
    },
    [nodeId, source, updateNode],
  )
}
