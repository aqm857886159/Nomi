import React from 'react'
import { canvasPreviewFieldsFromReceipt } from '../../../electron/shared/canvas/canvasMediaPreview'
import { getDesktopBridge, type DesktopAssetDto } from '../../desktop/bridge'
import { buildWorkspaceFileUrl } from '../explorer/workspaceFileDrag'
import type { AssetLibraryUsageContext } from './assetLibraryUsage'
import {
  assetAspectRatioFromMetadata,
  assetDimensionsFromMetadata,
  type AssetKind,
  type AssetRef,
} from './assetTypes'

type AllProjectAssetsState = {
  assets: AssetRef[]
  loading: boolean
  /** True when at least one project/page could not be read; visible results are partial. */
  partial: boolean
  refresh: () => void
}

const ASSET_PAGE_LIMIT = 500

function parseProjectIds(records: unknown): string[] {
  if (!Array.isArray(records)) return []
  const ids = new Set<string>()
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const id = String((record as { id?: unknown }).id || '').trim()
    if (id) ids.add(id)
  }
  return [...ids]
}

/** Project names are display-only provenance; never fold them into AssetOrigin. */
export function parseProjectNames(records: unknown): Map<string, string> {
  if (!Array.isArray(records)) return new Map()
  const names = new Map<string, string>()
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const id = String((record as { id?: unknown }).id || '').trim()
    const name = String((record as { name?: unknown }).name || '').trim()
    if (id && name) names.set(id, name)
  }
  return names
}

export function kindFromDesktopAsset(asset: DesktopAssetDto): AssetKind | null {
  const mediaType = typeof asset.data.mediaType === 'string' ? asset.data.mediaType.toLowerCase() : ''
  if (mediaType === 'image' || mediaType === 'video' || mediaType === 'audio' || mediaType === 'model3d') return mediaType
  const contentType = typeof asset.data.contentType === 'string' ? asset.data.contentType.toLowerCase() : ''
  if (contentType.startsWith('image/')) return 'image'
  if (contentType.startsWith('video/')) return 'video'
  if (contentType.startsWith('audio/')) return 'audio'
  if (contentType === 'model/gltf-binary') return 'model3d'
  if (/\.(png|jpe?g|webp|gif|avif)$/i.test(asset.name)) return 'image'
  if (/\.(mp4|webm|mov|m4v)$/i.test(asset.name)) return 'video'
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(asset.name)) return 'audio'
  if (/\.glb$/i.test(asset.name)) return 'model3d'
  return null
}

export function assetRefFromDesktopAsset(asset: DesktopAssetDto, sourceProjectName?: string): AssetRef | null {
  if (asset.name.endsWith('.meta')) return null
  const kind = kindFromDesktopAsset(asset)
  if (!kind) return null
  const projectId = String(asset.projectId || '').trim()
  const relativePath = typeof asset.data.relativePath === 'string' ? asset.data.relativePath.trim() : ''
  if (!projectId || !relativePath) return null
  const url = typeof asset.data.url === 'string' && asset.data.url.trim()
    ? asset.data.url.trim()
    : buildWorkspaceFileUrl(projectId, relativePath)
  const { durationSeconds } = canvasPreviewFieldsFromReceipt(kind, asset.data, url)
  const dimensions = assetDimensionsFromMetadata(asset.data, kind)
  const aspectRatio = dimensions
    ? dimensions.width / dimensions.height
    : assetAspectRatioFromMetadata(asset.data, kind)
  // 落盘边界派生的预览（sidecar thumbnailRelativePath）：素材库格子与拖上画布的节点都挂它，不挂 4K 源。
  const thumbnailRelativePath = typeof asset.data.thumbnailRelativePath === 'string' ? asset.data.thumbnailRelativePath.trim() : ''
  const thumbUrl = typeof asset.data.thumbnailUrl === 'string' && asset.data.thumbnailUrl.trim()
    ? asset.data.thumbnailUrl.trim()
    : thumbnailRelativePath ? buildWorkspaceFileUrl(projectId, thumbnailRelativePath) : ''
  return {
    id: `${projectId}:${relativePath}`,
    kind,
    name: asset.name || relativePath.split('/').pop() || kind,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    renderUrl: url,
    ...(typeof asset.data.originalUrl === 'string' ? { originalUrl: asset.data.originalUrl } : {}),
    ...(thumbUrl && thumbUrl !== url ? { thumbUrl } : {}),
    ...(Number.isFinite(durationSeconds) ? { durationSeconds } : {}),
    ...(dimensions ? { dimensions } : {}),
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    ...(sourceProjectName?.trim() ? { sourceProjectName: sourceProjectName.trim() } : {}),
    source: 'project',
    origin: { source: 'project', projectId, relativePath },
  }
}

export function assetTimeValue(asset: AssetRef): number {
  const updated = asset.updatedAt ? Date.parse(asset.updatedAt) : 0
  if (Number.isFinite(updated) && updated > 0) return updated
  const created = asset.createdAt ? Date.parse(asset.createdAt) : 0
  if (Number.isFinite(created) && created > 0) return created
  const idTime = asset.id.match(/\d{12,}/)?.[0]
  return idTime ? Number(idTime) : 0
}

// 画布打开项目素材时和剪辑共用原件索引。画布只补各版尺寸，不改海报和时长。
export function useProjectLibraryAssets({
  projectId, usageContext, allProjectAssets, canvasAssets, workspaceProjectAssets, order, listedFiles, filter,
}: {
  projectId: string | null
  usageContext: AssetLibraryUsageContext
  allProjectAssets: readonly AssetRef[]
  canvasAssets: readonly AssetRef[]
  workspaceProjectAssets: readonly AssetRef[]
  order?: ReadonlyMap<string, number>
  listedFiles: (assets: readonly AssetRef[]) => readonly AssetRef[]
  filter: (assets: readonly AssetRef[]) => AssetRef[]
}) {
  const allSourceAssets = React.useMemo(
    () => filter(listedFiles(allProjectAssets)),
    [allProjectAssets, filter, listedFiles],
  )
  const projectLibrary = React.useMemo(() => {
    if (!projectId) return undefined
    const byUrl = new Map<string, AssetRef>()
    for (const asset of allSourceAssets) {
      if (asset.origin.source === 'project' && asset.origin.projectId === projectId) byUrl.set(asset.renderUrl, asset)
    }
    return { projectId, byUrl, usageContext }
  }, [allSourceAssets, projectId, usageContext])
  const currentProjectAssets = React.useMemo(() => {
    const imported = order?.size && projectLibrary?.usageContext === 'timeline'
      ? [...projectLibrary.byUrl.values()].filter(({ origin }) => origin.source === 'project' && order.has(origin.relativePath)) : []
    return mergeProjectLibraryAssets(canvasAssets, listedFiles(workspaceProjectAssets), imported, projectLibrary)
  }, [canvasAssets, listedFiles, order, projectLibrary, workspaceProjectAssets])
  const projectSourceAssets = React.useMemo(
    () => filter(currentProjectAssets),
    [currentProjectAssets, filter],
  )
  return { allSourceAssets, projectSourceAssets }
}

// 工作区树决定哪些文件已在列表里。当前项目的分页回执只补缺失的媒体事实，
// 只有本批导入允许在树被截断时额外补列。重选和重开都没有批次，也能取到实测时长。
export function mergeProjectLibraryAssets(
  canvas: readonly AssetRef[], workspace: readonly AssetRef[], imported: readonly AssetRef[],
  library?: { projectId: string; byUrl: ReadonlyMap<string, AssetRef>; usageContext?: AssetLibraryUsageContext },
): AssetRef[] {
  const receipts = library?.byUrl ?? new Map(imported.map(asset => [asset.renderUrl, asset]))
  if (!receipts.size) return mergeAssetRefs(canvas, workspace, imported)
  const fill = (asset: AssetRef): AssetRef => {
    const match = receipts.get(asset.renderUrl)
    if (!match || asset.kind !== match.kind || match.origin.source !== 'project' || match.renderUrl !== asset.renderUrl
      || (library && match.origin.projectId !== library.projectId)) return asset
    if (asset.origin.source === 'canvas') {
      // 画布仍优先，不能凭同名文件或远程链接把别的项目时长带给它。
      if (!library
        || asset.renderUrl !== buildWorkspaceFileUrl(match.origin.projectId, match.origin.relativePath)) return asset
    } else if (asset.origin.projectId !== match.origin.projectId || asset.origin.relativePath !== match.origin.relativePath) return asset
    const dimensions = asset.origin.source === 'canvas' && asset.renderUrl !== asset.thumbUrl
      && !asset.dimensions && (asset.kind === 'image' || asset.kind === 'video') && match.dimensions
    const measured = dimensions ? { ...asset, dimensions, aspectRatio: dimensions.width / dimensions.height } : asset
    if (library?.usageContext === 'canvas') return measured
    const thumbnail = asset.origin.source === 'project' && !asset.thumbUrl && match.thumbUrl
    const seconds = asset.durationSeconds === undefined && match.durationSeconds
    if (!thumbnail && !seconds) return measured
    return { ...measured, ...(thumbnail ? { thumbUrl: thumbnail } : {}), ...(seconds ? { durationSeconds: seconds } : {}) }
  }
  return mergeAssetRefs(canvas.map(fill), workspace.map(fill), imported)
}

export function mergeAssetRefs(...groups: readonly (readonly AssetRef[])[]): AssetRef[] {
  const byKey = new Map<string, AssetRef>()
  for (const group of groups) {
    for (const asset of group) {
      const key = asset.renderUrl || asset.id
      if (!byKey.has(key)) byKey.set(key, asset)
    }
  }
  return [...byKey.values()].sort((left, right) => {
    const timeResult = assetTimeValue(right) - assetTimeValue(left)
    if (timeResult !== 0) return timeResult
    const nameResult = left.name.localeCompare(right.name, 'zh-CN')
    if (nameResult !== 0) return nameResult
    return left.id.localeCompare(right.id)
  })
}

/**
 * 「所有项目的素材」这一份清单的唯一 owner：**进程内一份、第一次用到时异步载入、素材变更就作废**。
 *
 * 为什么不再是「每个调用方挂载时自己扫一遍」：扫一遍 = 列出全部项目 + 每个项目分页拉素材 + 排序，
 * 开销跟用户一共有多少项目、多少素材走，和眼前这张画布无关。以前生成框每次挂载（= 每点一下卡）扫一遍、
 * 每张剪辑卡挂载扫一遍，量是对的、地方错了（2026-10-16 卡顿波可疑点 k）。
 *
 * 失效只有一个信号：素材写入层落盘即广播的 `assets.onUpdated`（任何导入路径都经过它），外加
 * 删项目时显式作废。排序在这里做一次（mergeAssetRefs），调用方拿到的就是排好的。
 */
type LibraryState = Readonly<{ assets: AssetRef[]; loading: boolean; partial: boolean; fresh: boolean }>

let libraryState: LibraryState = { assets: [], loading: true, partial: false, fresh: false }
let libraryGeneration = 0
let libraryResetEpoch = 0
let libraryInflight: Promise<AssetRef[]> | null = null
let stopWatchingAssetWrites: (() => void) | null = null
const libraryListeners = new Set<() => void>()

function publish(next: LibraryState): void {
  libraryState = next
  for (const listener of [...libraryListeners]) listener()
}

function watchAssetWrites(): void {
  if (stopWatchingAssetWrites) return
  const unsubscribe = getDesktopBridge()?.assets?.onUpdated?.(() => invalidateAllProjectAssets())
  if (unsubscribe) stopWatchingAssetWrites = unsubscribe
}

async function scanAllProjectAssets(isCurrent: () => boolean): Promise<{ assets: AssetRef[]; partial: boolean }> {
  const desktop = getDesktopBridge()
  if (!desktop?.projects || !desktop.assets?.list) return { assets: [], partial: false }
  let partial = false
  let projectRecords: unknown
  try {
    // The repository invalidates this cache when deleting a project. Load its list here to avoid a static cycle.
    const { listLocalProjects } = await import('../project/projectRepository')
    projectRecords = await listLocalProjects()
  } catch {
    projectRecords = []
    partial = true
  }
  const projectNames = parseProjectNames(projectRecords)
  const loaded: AssetRef[] = []
  for (const projectId of parseProjectIds(projectRecords)) {
    let cursor: string | null = null
    do {
      try {
        const page = await desktop.assets.list({ projectId, cursor, limit: ASSET_PAGE_LIMIT })
        for (const asset of page.items) {
          const ref = assetRefFromDesktopAsset(asset, projectNames.get(projectId))
          if (ref) loaded.push(ref)
        }
        cursor = page.cursor
      } catch {
        partial = true
        cursor = null
      }
    } while (cursor && isCurrent())
    if (!isCurrent()) break
  }
  return { assets: mergeAssetRefs(loaded), partial }
}

/** 已经在内存里的清单；还没载过（或刚作废）→ null。同步、零 IO。 */
export function peekAllProjectAssets(): AssetRef[] | null {
  return libraryState.fresh ? libraryState.assets : null
}

/**
 * 拿清单：内存里有就直接给；没有就载一次（同一时刻只有一趟在路上）。
 *
 * 在路上的这一趟被作废盖过（多选删两张 = 两次广播紧挨着到、导入连着落盘）：它扫到的是作废前的盘面，
 * 不交；接着载最新的一份，等着的调用方和看清单的界面都拿最新的。否则界面会停在作废前的清单上——
 * 订阅方的「没载过就载」只在 fresh 由 true 变 false 时触发一次，第二次作废时没人会再起一趟（2026-10-24）。
 */
export function loadAllProjectAssets(): Promise<AssetRef[]> {
  if (libraryState.fresh) return Promise.resolve(libraryState.assets)
  if (libraryInflight) return libraryInflight
  watchAssetWrites()
  const generation = ++libraryGeneration
  const resetEpoch = libraryResetEpoch
  const isCurrent = () => generation === libraryGeneration && resetEpoch === libraryResetEpoch
  if (!libraryState.loading) publish({ ...libraryState, loading: true })
  const inflight: Promise<AssetRef[]> = scanAllProjectAssets(isCurrent).then(
    (scanned) => scanned,
    () => ({ assets: [] as AssetRef[], partial: true }),
  ).then(({ assets, partial }) => {
    if (libraryInflight === inflight) libraryInflight = null
    if (resetEpoch !== libraryResetEpoch) return []
    if (!isCurrent()) return loadAllProjectAssets()
    publish({ assets, loading: false, partial, fresh: true })
    return assets
  })
  libraryInflight = inflight
  return inflight
}

/** 素材变了：作废这一份。正在看清单的界面（订阅者）会自己重载，没人看就等下次用到再载。 */
export function invalidateAllProjectAssets(): void {
  libraryGeneration += 1
  libraryInflight = null
  publish({ ...libraryState, fresh: false })
}

function subscribeLibrary(listener: () => void): () => void {
  libraryListeners.add(listener)
  return () => { libraryListeners.delete(listener) }
}

const readLibrary = (): LibraryState => libraryState

/** 要**看**清单的界面（素材库面板）：订阅这一份，挂上时没有就载。只想作废的调用方直接用 invalidateAllProjectAssets。 */
export function useAllProjectAssets(): AllProjectAssetsState {
  const state = React.useSyncExternalStore(subscribeLibrary, readLibrary, readLibrary)
  React.useEffect(() => {
    if (!state.fresh) void loadAllProjectAssets()
  }, [state.fresh])
  const refresh = React.useCallback(() => {
    invalidateAllProjectAssets()
    void loadAllProjectAssets()
  }, [])
  return { assets: state.assets, loading: state.loading || !state.fresh, partial: state.partial, refresh }
}

/** 仅供实验室：直接给出一份载好的清单（没有桌面桥，扫不到盘）。 */
export function seedAllProjectAssetsForTests(assets: AssetRef[]): void {
  publish({ assets, loading: false, partial: false, fresh: true })
}

/** 仅供单测：回到「进程刚起、什么都没载」。 @internal 只给测试用 */
export function resetAllProjectAssetsForTest(): void {
  libraryResetEpoch += 1
  libraryGeneration += 1
  libraryInflight = null
  stopWatchingAssetWrites?.()
  stopWatchingAssetWrites = null
  libraryListeners.clear()
  libraryState = { assets: [], loading: true, partial: false, fresh: false }
}
