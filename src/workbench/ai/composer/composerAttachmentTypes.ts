
import { MEDIA_IMPORT_SURFACES } from '../../../../electron/shared/contracts/mediaImportPolicy'

export type ComposerAttachmentKind = 'image' | 'file'
type ComposerAttachmentStatus = 'uploading' | 'ready' | 'error'

export type ComposerAttachment = {
  id: string
  /** Stable project-asset identity returned by the main-process storage boundary. */
  /** Picker source identity for deduplication; id remains unique to this draft instance. */
  referenceSource?: string
  /** Original canvas locator; read-only context, never write authority. */
  referenceNode?: { nodeId:string; resultId:string; originalUrl:string }
  referenceNodes?: { nodeId:string; resultId:string; originalUrl:string }[]
  assetId?: string
  version?: number
  contentHash?: string
  fileName: string
  contentType: string
  sizeBytes: number
  kind: ComposerAttachmentKind
  status: ComposerAttachmentStatus
  /** 上传完成后的 nomi-local:// 持久 URL（status==='ready' 时有值）。 */
  url?: string
  /** 图片乐观预览的 object URL（上传窗口期临时用，ready 后撤销）。 */
  previewUrl?: string
  error?: string
}

// 上限由 mediaImportPolicy 的 'agent-composer' 面声明（领域理由：附件整份进模型上下文，
// 受供应商单请求体积上限约束）。本文件只转出，不再自己拍一个数。
export const COMPOSER_ATTACHMENT_MAX_BYTES =
  MEDIA_IMPORT_SURFACES['agent-composer'].hardCapBytes ?? Number.POSITIVE_INFINITY

export function attachmentKindFromContentType(contentType: string | null | undefined): ComposerAttachmentKind {
  return typeof contentType === 'string' && contentType.startsWith('image/') ? 'image' : 'file'
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
