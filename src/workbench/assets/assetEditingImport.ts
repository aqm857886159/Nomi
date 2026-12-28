import { createContext, useContext } from 'react'
import { TIMELINE_GENERATION_NODE_DRAG_MIME } from '../timeline/timelineDragPayload'
import type { useEditingBatch } from './useEditingBatch'
import { buildWorkspaceFileUrl } from '../explorer/workspaceFileDrag'
import type { AssetRef } from './assetTypes'

export type EditingImport = {
  busy: boolean
  pick: (files: File[]) => void
  batchId?: string
  /** 项目内路径，只用于让刚入库的这一批按原目录顺序显示。 */
  order?: ReadonlyMap<string, number>
}

type EditingSession = ReturnType<typeof useEditingBatch> & {
  drawerFeedback?: { host: HTMLDivElement | null; attach: (host: HTMLDivElement | null) => void }
}

export const EditingImportContext = createContext<EditingSession | null>(null)
export const useEditingImport = () => useContext(EditingImportContext)?.value ?? null

/** Shell drags can also advertise Files. Only accept files from outside Nomi. */
export function isEditingFileDrag(data: DataTransfer): boolean {
  return data.types.includes('Files') && !data.types.some(type =>
    type === TIMELINE_GENERATION_NODE_DRAG_MIME || type.startsWith('application/x-nomi-'))
}

/** The first receipt reveals the batch. A fresh map for the next receipt must not reset a user's new search. */
export function successfulEditingBatch(editing: EditingImport | null): string | undefined {
  return editing?.order?.size ? editing.batchId : undefined
}

/** Preserve the existing search and kind filters. At the project root, reused files
 * can already belong to a folder. Show them once, without changing their assignment. */
export function editingProjectView(
  visible: readonly AssetRef[], scoped: AssetRef[], projectId: string | null, order?: ReadonlyMap<string, number>,
) {
  const unchanged = { scopedAssets: scoped, importedCount: 0 }
  if (!projectId || !order?.size) return unchanged
  // mergeAssetRefs keeps a canvas card if it has already claimed the same project URL.
  const byUrl = new Map<string, number>()
  for (const [path, rank] of order) byUrl.set(buildWorkspaceFileUrl(projectId, path), rank)
  const batch: { asset: AssetRef; rank: number }[] = []
  for (const asset of visible) {
    const origin = asset.origin
    const rank = origin.source === 'canvas' ? byUrl.get(asset.renderUrl)
      : origin.projectId === projectId ? order.get(origin.relativePath) : undefined
    if (rank !== undefined) batch.push({ asset, rank })
  }
  if (!batch.length) return unchanged
  const first = batch.sort((a, b) => a.rank - b.rank).map(({ asset }) => asset)
  const imported = new Set(first)
  return { scopedAssets: [...first, ...scoped.filter((asset) => !imported.has(asset))], importedCount: first.length }
}
