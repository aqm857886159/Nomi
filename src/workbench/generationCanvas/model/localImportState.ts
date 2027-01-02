import { legacyUploadAsset, type LegacyUploadReceipt } from '../../../../electron/shared/canvas/canvasLegacyUpload'
import i18n from '../../../i18n'
import { localProcessingError } from '../../observability/localProcessingError'
import type { GenerationCanvasNode } from './generationCanvasTypes'

type LocalNode = Omit<GenerationCanvasNode, 'categoryId'>

// The renderer owns only live attempts, including files waiting for a concurrency slot.
// A saved node or a new project with the same node id cannot recreate that ownership.
const active = new Map<string, AbortSignal>()

export function ownLocalImports(nodes: readonly GenerationCanvasNode[], signal: AbortSignal): () => void {
  const ids = nodes.map((node) => node.meta?.importAttemptId).filter((id): id is string => typeof id === 'string')
  for (const id of ids) active.set(id, signal)
  return () => {
    for (const id of ids) if (active.get(id) === signal) active.delete(id)
  }
}

export function failedLocalImport(meta: LocalNode['meta'], interrupted = false, detail?: string) {
  const file = typeof meta?.fileName === 'string' ? meta.fileName : ''
  return {
    status: 'error' as const, progress: undefined,
    error: localProcessingError([i18n.t('generationCommon.localProcessing.importIncomplete'), file, detail].filter(Boolean).join(' · ')),
    meta: { ...meta, uploadStatus: 'failed', retryableImport: true, interruptedImport: interrupted, localOnly: true },
  }
}

export function settleLocalImport<T extends LocalNode>(node: T): T {
  const meta = node.meta
  if (meta?.uploadStatus !== 'uploading' || meta.source !== 'local-drop') return node
  const id = meta.importAttemptId
  if (typeof id === 'string' && active.get(id)?.aborted === false) return node
  if (node.status === 'success' && node.result?.url) {
    return { ...node, meta: { ...meta, uploadStatus: 'uploaded', retryableImport: false, interruptedImport: false } }
  }
  return { ...node, ...failedLocalImport(meta, true) }
}

function sameSharedUpload(nodes: readonly GenerationCanvasNode[], projectId: string, receipt: LegacyUploadReceipt) {
  const shared = nodes.filter(node => node.id === receipt.sharedNodeId)
  const node = shared[0]
  const result = node?.result
  if (shared.length !== 1 || node?.status !== 'success' || node.kind !== 'asset' ||
      node.meta?.source !== 'asset-upload' || node.meta.serverAssetId !== receipt.assetId ||
      result?.assetId !== receipt.assetId || !result.url || result.type !== receipt.kind ||
      result.id !== `asset-${node.id}-${receipt.assetId}`) return null
  const raw = legacyUploadAsset.safeParse(result.raw)
  if (!raw.success) return null
  const { asset } = raw.data
  const { contentHash, size, contentType, contentHashSize } = asset.data
  if (asset.projectId !== projectId || asset.id !== receipt.assetId || contentHash !== receipt.contentHash ||
      size !== receipt.size || (contentHashSize !== undefined && contentHashSize !== size) ||
      !contentType.startsWith(receipt.kind + '/')) return null
  return { contentHash, url: result.url, nodeId: node.id }
}

function unchangedPlaceholder(nodes: readonly GenerationCanvasNode[], proof: LegacyUploadReceipt) {
  const matches = nodes.filter(node => node.id === proof.nodeId)
  const node = matches[0]
  if (matches.length !== 1 || node?.kind !== 'asset' || node.result || node.history?.length ||
      node.meta?.source !== 'local-drop' || node.meta.fileName !== proof.fileName ||
      node.meta.serverAssetId !== undefined || node.meta.importAttemptId !== undefined ||
      node.position.x !== proof.position.x || node.position.y !== proof.position.y) return null
  return node
}

// Only the saved local drop and the settled, ownerless copy of that very card may share
// a completed sibling's original. A replacement or active attempt has its own owner.
export function sharedLegacyOriginal(
  projectId: string, saved: readonly GenerationCanvasNode[], current: readonly GenerationCanvasNode[], proof: LegacyUploadReceipt,
) {
  const original = unchangedPlaceholder(saved, proof)
  const target = unchangedPlaceholder(current, proof)
  if (original?.status !== 'idle' || original.meta?.uploadStatus !== 'uploading' ||
      target?.status !== 'error' || target.meta?.interruptedImport !== true) return null
  const shared = sameSharedUpload(saved, projectId, proof)
  return shared && shared.url === sameSharedUpload(current, projectId, proof)?.url ? shared : null
}
