import React from 'react'
import { useTranslation } from 'react-i18next'
import useSWR from 'swr'
import { useShallow } from 'zustand/react/shallow'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import { storyboardLabelSource } from '../generation/list/storyboardLabels'
import { selectShotIdentity } from '../generationCanvas/hooks/useNodeRelationships'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { assetCaption, assetShotNames, otherAssetProjects, readAssetShotNames, type AssetShotNames } from './assetShotNames'
import { filterAssets, type AssetRef } from './assetTypes'
import type { AssetLibrarySourceFilter, AssetLibraryUsageContext } from './assetLibraryUsage'
import { assetTimeValue } from './useAllProjectAssets'
import { libraryUsageSnapshot, sortByLibraryUsage, useLibraryUsageVersion } from '../library/libraryDiscovery'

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
    } catch (error) {
      // 这个项目的素材照旧显示磁盘文件名。
      logRendererWarn('asset-library.shot-names-unreadable', undefined, error)
    }
  }
  return names
}

export function useAssetLibrarySource(projectId: string | null, assets: AssetRef[], source: AssetLibrarySourceFilter, query: string, usage: AssetLibraryUsageContext) {
  const { t } = useTranslation()
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  // 拖动、进度更新时每张卡的归属对象不变，抽屉不跟着重算。
  const identities = useGenerationCanvasStore(useShallow(state => nodes.map(node => selectShotIdentity(state, node.id))))
  const owner = useGenerationCanvasStore(state => state.projectId)
  const designs = useWorkbenchStore(state => state.storyboardDesignsByDocumentId)
  const local = React.useMemo<AssetShotNames>(() => projectId && projectId === owner
    ? assetShotNames(projectId, nodes, new Map(nodes.map((node, index) => [node.id, identities[index]])), storyboardLabelSource(designs))
    : new Map(), [projectId, owner, nodes, identities, designs])
  const ids = React.useMemo(() => source === 'all' ? otherAssetProjects(assets, projectId) : [], [assets, projectId, source])
  const { data: other } = useSWR(ids.length ? ['asset-shot-names', ids] as const : null,
    ([, projects]) => otherProjectNames(projects), { isOnline: () => true })
  const captionFor = React.useCallback((asset: AssetRef, searchQuery?: string) => {
    const outside = asset.origin.source === 'project' && asset.origin.projectId !== projectId
    return assetCaption(asset, outside && other ? other : local, t, searchQuery)
  }, [local, other, projectId, t])

  // 剪辑时一次常连加好几段，打开时的顺序要稳住；下次再打开仍按最近使用排。
  const version = useLibraryUsageVersion()
  const liveVersion = usage === 'timeline' ? null : version
  const recency = React.useMemo(() => {
    void liveVersion
    void projectId
    return libraryUsageSnapshot('asset')
  }, [liveVersion, projectId])
  const sorted = React.useMemo(() => sortByLibraryUsage(assets, 'asset', asset => asset.id, assetTimeValue, recency), [assets, recency])
  const filterBaseAssets = React.useMemo(
    () => filterAssets(sorted, { query, displayName: asset => captionFor(asset, query).full }),
    [sorted, query, captionFor],
  )
  return { sourceEmpty: assets.length === 0, filterBaseAssets, captionFor }
}
