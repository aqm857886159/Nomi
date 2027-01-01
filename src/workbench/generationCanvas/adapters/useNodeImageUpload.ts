import React from 'react'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { persistNodeMediaFile } from './persistNodeImage'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { logRendererError } from '../../../desktop/rendererLog'
import { retainCanvasImport } from './assetImportAdapter'
import { failedLocalImport } from '../model/localImportState'
import { mediaImportFailureMessage } from '../../assets/mediaImportMessage'
import { ensureAssetImportProgressBridge, useAssetImportProgressStore } from '../store/assetImportProgressStore'

/**
 * 卡片 / 节点「上传一张图」的统一回调。
 *
 * 先用会话内预览让人马上看到图，紧接着把 File 落盘换成 nomi-local://，
 * 这一笔才存。撤销点立在第一笔，两笔算一步。失败只保存原卡的错误状态，原文件供原地重试。
 *
 * 单一真相源：Scene/Character/Prop 三张图片卡共用此 hook，不各写一份（P1）。
 */
export function useNodeImageUpload(nodeId: string, source: string) {
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const previewUrl = useAssetImportProgressStore((state) => state.byNode[nodeId]?.previewUrl)
  const upload = React.useCallback(
    (file: File, context: ProjectExecutionContext) => {
      if (!isProjectExecutionContextCurrent(context)) return
      const find = () => useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)
      const original = find()
      if (!original || original.meta?.uploadStatus === 'uploading') return
      const createdAt = Date.now()
      const attempt = crypto.randomUUID()
      const preview = URL.createObjectURL(file)
      ensureAssetImportProgressBridge()
      updateNode(nodeId, {
        status: 'running', error: undefined,
        meta: { ...original.meta, source, fileName: file.name, importAttemptId: attempt, uploadStatus: 'uploading', retryableImport: false },
      }, { persist: false, emit: false })
      const progress = useAssetImportProgressStore.getState()
      progress.report(nodeId, { phase: 'preparing', copiedBytes: 0, totalBytes: file.size, previewUrl: preview })
      const live = () => {
        if (!isProjectExecutionContextCurrent(context)) return undefined
        const node = find()
        if (node?.meta?.importAttemptId === attempt && node.meta.uploadStatus === 'uploading' &&
            node.result === original.result && node.status === 'running') return node
      }
      const fail = (error?: unknown) => {
        const node = live()
        if (!node || (error && isProjectImportCancellation(error))) return
        if (error) logRendererError('node-image-upload-failed', error)
        retainCanvasImport(nodeId, attempt, context, { file })
        updateNode(nodeId, {
          ...failedLocalImport(node.meta, false, mediaImportFailureMessage(error, file.name)),
        }, { history: false })
        progress.clear(nodeId)
      }
      void persistNodeMediaFile(file, nodeId, context).then((media) => {
        const node = live()
        if (!node) return
        if (!media) { fail(); return }
        const result = { id: `asset-${createdAt}`, type: 'image' as const, ...media, createdAt }
        updateNode(nodeId, {
          result, history: [result], status: 'success',
          meta: { ...node.meta, uploadStatus: 'uploaded', localOnly: false },
        }, { history: false })
        progress.clear(nodeId)
      }, fail).finally(() => URL.revokeObjectURL(preview))
    },
    [nodeId, source, updateNode],
  )
  return { upload, previewUrl }
}
