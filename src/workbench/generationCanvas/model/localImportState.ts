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

export function failedLocalImport(meta: LocalNode['meta'], interrupted = false) {
  const file = typeof meta?.fileName === 'string' ? meta.fileName : ''
  return {
    status: 'error' as const, progress: undefined,
    error: localProcessingError([i18n.t('generationCommon.localProcessing.importIncomplete'), file].filter(Boolean).join(' · ')),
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
