import { z } from 'zod'
import { resolveShotIdentities, type ShotEdge } from '../../../electron/shared/canvas/shotNumbering'
import {
  storyboardLabelSourceFromDesigns, type StoryboardLabelSource,
} from '../../../electron/shared/canvas/storyboardShotLabel'
import { parseNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import { buildWorkspaceFileUrl } from '../explorer/workspaceFileDrag'
import { storyboardDesignSchema } from '../creation/storyboard/storyboardDesignSchema'
import { formatStoryboardShotLabel, isAutoStoryboardShotTitle, resolveDisplayShotLabel } from '../generation/list/storyboardLabels'
import { generationCanvasEdgeSchema, generationCanvasNodeSchema } from '../generationCanvas/model/generationCanvasSchema'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { listNodeResultVersions } from '../generationCanvas/model/nodeResultLifecycle'
import { searchKey, type AssetRef } from './assetTypes'

type ShotNode = Pick<GenerationCanvasNode, 'id' | 'kind' | 'title' | 'meta' | 'categoryId' | 'shotIndex' | 'result' | 'history' | 'resultVersionMax'>
type ShotName = { title: string; label: ReturnType<typeof resolveDisplayShotLabel>; version?: number }
export type AssetShotNames = Map<string, ShotName | null>
export type AssetCaption = { title: string; version?: string; full: string }
type Translate = Parameters<typeof formatStoryboardShotLabel>[0]

// 目录是落盘时确定的来源（assetPaths.assetBucketFromMeta），文件名、主图位置和当前打开的项目都不能证明归属。
const isGeneratedAssetPath = (path: string) => path.startsWith('assets/generated/')

export function otherAssetProjects(assets: readonly AssetRef[], projectId: string | null): string[] {
  const ids = new Set<string>()
  for (const { origin, kind } of assets) {
    if (origin.source === 'project' && origin.projectId !== projectId &&
      (kind === 'image' || kind === 'video') && isGeneratedAssetPath(origin.relativePath)) ids.add(origin.projectId)
  }
  return [...ids].sort()
}

export function assetShotNames(
  projectId: string, nodes: readonly ShotNode[], edges: readonly ShotEdge[], source: StoryboardLabelSource,
): AssetShotNames {
  const names: AssetShotNames = new Map()
  const identities = resolveShotIdentities(nodes, edges)
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const node of nodes) {
    const versions = listNodeResultVersions(node)
    if (!versions.length) continue
    const owners = identities.get(node.id)?.shotOwnerNodeIds
    const owner = owners?.length === 1 ? byId.get(owners[0]) : undefined
    const label = resolveDisplayShotLabel(node, source, owner)
    for (const result of versions) {
      const target = parseNomiLocalAssetUrl(result.url)
      if (!target || target.projectId !== projectId || !isGeneratedAssetPath(target.relativePath)) continue
      const key = buildWorkspaceFileUrl(projectId, target.relativePath)
      // 同一文件同时出现在多个节点或版本里，没有唯一归属就不能替它选一个镜名。
      names.set(key, names.has(key) ? null : {
        label, title: node.title.trim(), version: versions.length > 1 ? result.versionNo : undefined,
      })
    }
  }
  return names
}

// 只解析其它项目展示所需的字段。旧节点、断边按项隔离，不调用项目打开、补号或保存流程。
const shotNode = generationCanvasNodeSchema.pick({
  id: true, kind: true, title: true, meta: true, categoryId: true, shotIndex: true,
  result: true, history: true, resultVersionMax: true,
})
const projectSource = z.object({
  id: z.string(),
  payload: z.object({
    generationCanvas: z.object({ nodes: z.array(z.unknown()), edges: z.array(z.unknown()).catch([]) }),
    storyboardDesignsByDocumentId: z.record(z.array(z.unknown()).catch([])).catch({}),
  }),
})

export function readAssetShotNames(projectId: string, raw: unknown): AssetShotNames {
  const parsed = projectSource.safeParse(raw)
  if (!parsed.success || parsed.data.id !== projectId) return new Map()
  const { generationCanvas, storyboardDesignsByDocumentId } = parsed.data.payload
  const nodes = generationCanvas.nodes.flatMap(node => shotNode.safeParse(node).data ?? [])
  const edges = generationCanvas.edges.flatMap(edge => generationCanvasEdgeSchema.safeParse(edge).data ?? [])
  const designs = Object.values(storyboardDesignsByDocumentId).flat().flatMap(design => storyboardDesignSchema.safeParse(design).data ?? [])
  return assetShotNames(projectId, nodes, edges, storyboardLabelSourceFromDesigns({ designs }))
}

// 仅在搜索短号时去掉镜号的补零。表名、标题和版本号按原文匹配。
function shotText(label: ShotName['label'], t: Translate, query: string): string {
  if (!label) return ''
  const index = label.number
  if (query && index < 10 && searchKey(query).includes(searchKey(t('generationList.shot', { index })))) {
    return formatStoryboardShotLabel((key, values) => t(key, values?.index ? { ...values, index } : values), label)
  }
  return formatStoryboardShotLabel(t, label)
}

export function assetCaption(asset: AssetRef, names: ReadonlyMap<string, ShotName | null>, t: Translate, searchQuery = ''): AssetCaption {
  const target = parseNomiLocalAssetUrl(asset.renderUrl)
  const filename = asset.origin.source === 'canvas' && target ? target.relativePath.split('/').pop() || asset.name : asset.name
  const original = { title: filename, full: filename }
  if (!target || (asset.kind !== 'image' && asset.kind !== 'video')) return { title: asset.name, full: asset.name }
  if (asset.origin.source === 'project' && (asset.origin.projectId !== target.projectId || asset.origin.relativePath !== target.relativePath)) return original
  const info = names.get(buildWorkspaceFileUrl(target.projectId, target.relativePath))
  if (!info) return original
  const shot = shotText(info.label, t, searchQuery)
  const custom = info.label && isAutoStoryboardShotTitle(info.title, info.label.number) ? '' : info.title
  const title = [shot, custom].filter(Boolean).join(' · ') || filename
  const version = info.version ? t('generationCommon.versionCards.versionShort', { n: info.version }) : undefined
  return { title, version, full: version ? `${title} · ${version}` : title }
}
