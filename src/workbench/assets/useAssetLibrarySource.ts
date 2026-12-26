import React from 'react'
import { useTranslation } from 'react-i18next'
import useSWR from 'swr'
import { getDesktopBridge } from '../../desktop/bridge'
import { storyboardLabelSource } from '../generation/list/storyboardLabels'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { assetCaption, assetShotNames, otherAssetProjects, readAssetShotNames, type AssetShotNames } from './assetShotNames'
import { filterAssets, type AssetRef } from './assetTypes'
import type { AssetLibrarySourceFilter } from './assetLibraryUsage'
import { assetTimeValue } from './useAllProjectAssets'
import { sortByLibraryUsage, useLibraryUsageVersion } from '../library/libraryDiscovery'

// 只派生展示名，拖拽、删除和引用仍然拿原始 AssetRef。
async function otherProjectNames(ids: readonly string[]): Promise<AssetShotNames> {
  const names: AssetShotNames = new Map()
  const read = getDesktopBridge()?.projects?.readAsync
  if (!read) return names
  // 一个项目只取一次，串行读完即放掉原始记录。坏项目不影响其它项目的素材。
  for (const id of ids) {
    try {
      const project = readAssetShotNames(id, await read(id))
      for (const [key, value] of project) names.set(key, value)
    } catch {
      // 保留该项目的磁盘文件名。
    }
  }
  return names
}

export function useAssetLibrarySource(projectId: string | null, assets: AssetRef[], source: AssetLibrarySourceFilter, query: string) {
  const { t } = useTranslation()
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const edges = useGenerationCanvasStore(state => state.edges)
  const owner = useGenerationCanvasStore(state => state.projectId)
  const designs = useWorkbenchStore(state => state.storyboardDesignsByDocumentId)
  const local = React.useMemo<AssetShotNames>(() => projectId && projectId === owner
    ? assetShotNames(projectId, nodes, edges, storyboardLabelSource(designs))
    : new Map(), [projectId, owner, nodes, edges, designs])
  const ids = React.useMemo(() => source === 'all' ? otherAssetProjects(assets, projectId) : [], [assets, projectId, source])
  const { data: other } = useSWR(ids.length ? ['asset-shot-names', ids] as const : null,
    ([, projects]) => otherProjectNames(projects), { isOnline: () => true })
  const captionFor = React.useCallback((asset: AssetRef, searchQuery?: string) => {
    const outside = asset.origin.source === 'project' && asset.origin.projectId !== projectId
    return assetCaption(asset, outside && other ? other : local, t, searchQuery)
  }, [local, other, projectId, t])

  const usageVersion = useLibraryUsageVersion()
  const sorted = React.useMemo(() => {
    void usageVersion
    return sortByLibraryUsage(assets, 'asset', asset => asset.id, assetTimeValue)
  }, [assets, usageVersion])
  const filterBaseAssets = React.useMemo(
    () => filterAssets(sorted, { query, displayName: asset => captionFor(asset, query).full }),
    [sorted, query, captionFor],
  )
  return { sourceEmpty: assets.length === 0, filterBaseAssets, captionFor }
}
