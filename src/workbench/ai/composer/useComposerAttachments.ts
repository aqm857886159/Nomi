import React from 'react'
import i18n from '../../../i18n'
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'
import { LANE_COMPOSER_CONTEXT_LIMITS } from '../../../../electron/shared/agentLane/laneDesktopContracts'
import { mediaKindFromContentType, mediaKindFromExtension } from '../../../../electron/assets/mediaTypes'
import { admitMediaImport, type MediaKind } from '../../../../electron/shared/contracts/mediaImportPolicy'
import { mediaImportRejectionMessage } from '../../assets/mediaImportMessage'
import type { AssetRef } from '../../assets/assetTypes'
import { canvasNodeToAssetRefs } from '../../assets/assetTypes'
import { listNodeMediaResults, resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { importWorkbenchLocalAssetFile, importWorkbenchRemoteAssetUrl } from '../../api/assetUploadApi'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import {
  COMPOSER_ATTACHMENT_MAX_BYTES,
  attachmentKindFromContentType,
  formatAttachmentSize,
  type ComposerAttachment,
} from './composerAttachmentTypes'

// composer 附件入口可接受的类型（点击上传 / 拖拽 / 粘贴共用）。
// 传输层格式无关（nomi-local），这里只做友好筛选 + 体验提示。
export const COMPOSER_ATTACHMENT_ACCEPT =
  'image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.md,.markdown'

function oversizedAttachment(name: string): string {
  return i18n.t('runtime.attachments.tooLarge', { name, limit: formatAttachmentSize(COMPOSER_ATTACHMENT_MAX_BYTES) })
}

function agentFileRejection(name: string, kind: MediaKind | null, sizeBytes: number): string | null {
  const admission = admitMediaImport('agent-composer', { kind, sizeBytes }, null)
  if (admission.ok) return null
  return admission.reason === 'over-hard-cap' ? oversizedAttachment(name) : mediaImportRejectionMessage(name, admission)
}

type SetAttachments = (updater: (prev: ComposerAttachment[]) => ComposerAttachment[]) => void

let attachmentSeq = 0
function nextAttachmentId(): string {
  attachmentSeq += 1
  return `att_${Date.now().toString(36)}_${attachmentSeq}`
}

function readAssetUrl(asset: { data?: Record<string, unknown> }): string {
  const url = asset?.data?.url
  return typeof url === 'string' ? url : ''
}

function readAssetContentHash(asset: { data?: Record<string, unknown> }): string {
  const contentHash = asset?.data?.contentHash
  return typeof contentHash === 'string' ? contentHash : ''
}

export type UseComposerAttachments = {
  inputRef: React.RefObject<HTMLInputElement | null>
  onInputChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  addAsset: (asset: AssetRef) => Promise<{ url: string } | null>
  addFiles: (files: FileList | File[] | null | undefined) => void
  removeAttachment: (id: string) => void
  /** 输入框收文件的几条路，整份展开到输入框上：换面板时一次全接上，不会只接「+」漏掉粘贴和拖。 */
  composerEntry: {
    onAddFile: () => void
    /** 挂在输入框外层的捕获段：收下文件就吃掉这次粘贴，编辑器不再往框里写文件名。 */
    onPasteCapture: (event: React.ClipboardEvent) => void
    /** 正有文件拖在 `dropTarget` 上面。 */
    dropping: boolean
  }
  dropTarget: Required<Pick<React.DOMAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>>
}

export function useComposerAttachments(opts: {
  attachments: ComposerAttachment[]
  setAttachments: SetAttachments
  /** 只有助手把附件交给模型。分镜行的素材导入仍按项目存储处理。 */
  surface?: 'agent-composer'
  /** A resident host may have moved this upload into a recovered draft while it awaited I/O. */
  settleAttachment?: typeof import('../projectAgentDraftRecovery').settleProjectAgentAttachment
  onError?: (message: string) => void
}): UseComposerAttachments {
  const { setAttachments, settleAttachment, onError, surface } = opts
  const inputRef = React.useRef<HTMLInputElement>(null)
  const attachmentsRef = React.useRef(opts.attachments)
  attachmentsRef.current = opts.attachments
  const [dropping, setDropping] = React.useState(false)
  const referenceImports = React.useRef(new Map<string, Promise<{ url: string } | null>>())
  const onErrorRef = React.useRef(onError)
  onErrorRef.current = onError

  const available = React.useCallback((count: number) => {
    if (!surface) return true
    const limit = LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments
    const remaining = Math.max(0, limit - attachmentsRef.current.length)
    if (count <= remaining) return true
    onErrorRef.current?.(i18n.t('runtime.attachments.batchLimit', { limit, remaining }))
    return false
  }, [surface])

  const removeAttachment = React.useCallback((id: string) => {
    if (surface) onErrorRef.current?.('')
    attachmentsRef.current = attachmentsRef.current.filter(item => item.id !== id)
    setAttachments((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target?.previewUrl) {
        try { URL.revokeObjectURL(target.previewUrl) } catch { /* noop */ }
      }
      return prev.filter((item) => item.id !== id)
    })
  }, [setAttachments, surface])

  const uploadOne = React.useCallback(async (id: string, file: File | AssetRef, context: ProjectExecutionContext) => {
    const settle = (update: (item: ComposerAttachment) => ComposerAttachment) => {
      if (settleAttachment) settleAttachment(context, id, update)
      else setAttachments(prev => !isProjectExecutionContextCurrent(context) ? prev
        : prev.map(item => item.id === id ? update(item) : item))
    }
    try {
      context.assertCurrent()
      const meta = { projectBinding: context.binding, assertCurrent: context.assertCurrent, surface }
      const asset = 'origin' in file
        ? await importWorkbenchRemoteAssetUrl(file.renderUrl, file.name, meta)
        : await importWorkbenchLocalAssetFile(file, file.name, meta)
      context.assertCurrent()
      const url = readAssetUrl(asset)
      const contentHash = readAssetContentHash(asset)
      if (!asset.id || !url || !contentHash) throw new Error(i18n.t('runtime.attachments.uploadNoUrl'))
      const size = typeof asset.data.size === 'number' ? asset.data.size : undefined
      if (size !== undefined && size > COMPOSER_ATTACHMENT_MAX_BYTES) throw new Error(oversizedAttachment(file.name))
      settle(item => {
        if (item.previewUrl) {
          try { if (item.previewUrl.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl) } catch { /* noop */ }
        }
        return { ...item, status: 'ready', assetId: asset.id, contentHash, version: 1, url, previewUrl: undefined, ...(size !== undefined ? { sizeBytes: size } : {}), ...(typeof asset.data.contentType === 'string' ? { contentType: asset.data.contentType, kind: attachmentKindFromContentType(asset.data.contentType) } : {}) }
      })
      return { url }
    } catch (caught: unknown) {
      if (!isProjectExecutionContextCurrent(context) || isProjectImportCancellation(caught)) {
        // The active composer belongs to another project now. Only its resident
        // owner can settle an original recovered claim; never append to a new input.
        settleAttachment?.(context, id, item => {
          if (item.previewUrl) { try { URL.revokeObjectURL(item.previewUrl) } catch { /* noop */ } }
          return { ...item, status: 'error', previewUrl: undefined, error: i18n.t('runtime.attachments.uploadFailed') }
        })
        return null
      }
      // 项目索引可能已经过期。主进程拒收时释放本次占位，不能留一条永远发不出的附件。
      if (surface && caught instanceof AssetImportError && (caught.reason === 'over-hard-cap' || caught.reason === 'unsupported-kind')) {
        if (settleAttachment) {
          const visible = settleAttachment(context, id, item => {
            if (item.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl)
            return null
          })
          if (!visible) return null
          attachmentsRef.current = attachmentsRef.current.filter(item => item.id !== id)
        } else {
          if (!attachmentsRef.current.some(item => item.id === id)) return null
          removeAttachment(id)
        }
        onErrorRef.current?.(caught.reason === 'over-hard-cap'
          ? oversizedAttachment(file.name)
          : i18n.t('assetLibrary.rejectedUnsupportedUnknown', { name: file.name }))
        return null
      }
      const message = caught instanceof Error ? caught.message : i18n.t('runtime.attachments.uploadFailed')
      settle(item => ({ ...item, status: 'error', error: message }))
      onErrorRef.current?.(i18n.t('runtime.attachments.uploadFailedWithName', { name: file.name, message }))
      return null
    }
  }, [setAttachments, settleAttachment, surface, removeAttachment])

  const addAsset = React.useCallback((selected: AssetRef) => {
    return withProjectAction(context => {
      context.assertCurrent()
      let asset = selected
      if (selected.origin.source === 'project') {
        if (selected.origin.projectId !== context.binding.projectId) throw new Error('project_agent_attachment_invalid')
      } else {
        const origin = selected.origin
        const node = useGenerationCanvasStore.getState().nodes.find(item => item.id === origin.nodeId)
        const current = node && canvasNodeToAssetRefs(node).find(item => item.origin.source === 'canvas' && item.origin.resultId === origin.resultId)
        const original = node && listNodeMediaResults(node).find(result => resultIdentity(result) === origin.resultId)
        if (!current || !original?.url || original.url !== selected.renderUrl || current.renderUrl !== selected.renderUrl) throw new Error('project_agent_attachment_invalid')
        asset = current
      }
      const source = `${context.binding.projectId}:${asset.renderUrl}`
      const referenceNode = asset.origin.source === 'canvas' && asset.origin.resultId
        ? { nodeId:asset.origin.nodeId, resultId:asset.origin.resultId, originalUrl:asset.renderUrl } : undefined
      const existing = attachmentsRef.current.find(item => item.referenceSource === source || item.url === asset.renderUrl)
      if (existing) {
        if (referenceNode) {
          const origins=existing.referenceNodes ?? (existing.referenceNode ? [existing.referenceNode] : [])
          if (!origins.some(origin=>origin.nodeId===referenceNode.nodeId && origin.resultId===referenceNode.resultId)) {
            const update=(items:ComposerAttachment[])=>items.map(item=>item.id===existing.id
              ? { ...item, referenceNode:item.referenceNode ?? referenceNode, referenceNodes:[...origins,referenceNode] } : item)
            attachmentsRef.current=update(attachmentsRef.current)
            setAttachments(update)
          }
        }
        return existing.status === 'ready' && existing.url ? Promise.resolve({ url: existing.url }) : referenceImports.current.get(existing.id) ?? Promise.resolve(null)
      }
      if (!available(1)) return Promise.resolve(null)
      if (surface) {
        const reason = agentFileRejection(asset.name, asset.kind, asset.sizeBytes ?? 0)
        onErrorRef.current?.(reason ?? '')
        if (reason) return Promise.resolve(null)
      }
      const id = nextAttachmentId()
      const attachment: ComposerAttachment = { id, referenceSource: source, fileName: asset.name,
        ...(referenceNode ? { referenceNode } : {}),
        contentType: `${asset.kind}/${asset.kind === 'image' ? 'png' : 'octet-stream'}`, sizeBytes: asset.sizeBytes ?? 0,
        kind: asset.kind === 'image' ? 'image' : 'file', status: 'uploading',
        previewUrl: asset.kind === 'image' ? asset.renderUrl : undefined }
      // Reserve synchronously: two picks before the next render must start one I/O.
      // Each new admission has its own id, so late I/O cannot settle a replacement.
      attachmentsRef.current = [...attachmentsRef.current, attachment]
      setAttachments(prev => isProjectExecutionContextCurrent(context) ? [...prev, attachment] : prev)
      const imported = uploadOne(id, asset, context).then(ready =>
        ready && isProjectExecutionContextCurrent(context) && attachmentsRef.current.some(item => item.id === id) ? ready : null)
        .finally(() => referenceImports.current.delete(id))
      referenceImports.current.set(id, imported)
      return imported
    }, () => Promise.resolve(null))
  }, [setAttachments, uploadOne, available, surface])

  const addFiles = React.useCallback((files: FileList | File[] | null | undefined) => {
    const list = files ? Array.from(files) : []
    if (!list.length) return
    withProjectAction((context) => {
      if (!available(list.length)) return
      const accepted: Array<{ id: string; file: File }> = []
      const rejected: string[] = []
      const nextAttachments: ComposerAttachment[] = []
      for (const file of list) {
        if (surface) {
          const reason = agentFileRejection(file.name, mediaKindFromExtension(file.name) ?? mediaKindFromContentType(file.type), file.size)
          if (reason) { rejected.push(reason); continue }
        } else if (file.size > COMPOSER_ATTACHMENT_MAX_BYTES) {
          onErrorRef.current?.(oversizedAttachment(file.name))
          continue
        }
        const id = nextAttachmentId()
        const kind = attachmentKindFromContentType(file.type)
        const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined
        nextAttachments.push({
          id,
          fileName: file.name || 'asset',
          contentType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          kind,
          status: 'uploading',
          previewUrl,
        })
        accepted.push({ id, file })
      }
      if (surface) onErrorRef.current?.(rejected.join(' '))
      if (!nextAttachments.length) return
      // 在下次渲染前锁定这批名额，和从素材库选入共用同一份计数。
      attachmentsRef.current = [...attachmentsRef.current, ...nextAttachments]
      setAttachments((prev) => isProjectExecutionContextCurrent(context) ? [...prev, ...nextAttachments] : prev)
      for (const { id, file } of accepted) void uploadOne(id, file, context)
    })
  }, [setAttachments, uploadOne, available, surface])

  const onInputChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    addFiles(event.currentTarget.files)
    event.currentTarget.value = ''
  }, [addFiles])

  const onPasteCapture = React.useCallback((event: React.ClipboardEvent) => {
    const data = event.clipboardData
    // Word / Excel 复制一段字会顺手带一张图：同时有纯文字和排版，要的是字。
    if (!data.files.length || (data.getData('text/plain') && data.getData('text/html'))) return
    event.preventDefault()
    addFiles(data.files)
  }, [addFiles])

  const carriesFiles = (event: React.DragEvent): boolean => event.dataTransfer.types.includes('Files')
  const dropTarget: UseComposerAttachments['dropTarget'] = {
    onDragOver: (event) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setDropping(true)
    },
    onDragLeave: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
    },
    onDrop: (event) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      setDropping(false)
      addFiles(event.dataTransfer.files)
    },
  }

  return { inputRef, onInputChange, addFiles, addAsset, removeAttachment, dropTarget,
    composerEntry: { onAddFile: () => inputRef.current?.click(), onPasteCapture, dropping } }
}
