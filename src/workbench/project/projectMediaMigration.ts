import type { DesktopBridge } from '../../desktop/bridge'
import i18n from '../../i18n'
import { getDesktopBridge } from '../../desktop/bridge'
import type { GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { assetDimensionsFromMetadata } from '../assets/assetTypes'
import { computeMediaMetaPatch, readMediaDimensions, type MediaDimensions } from '../generationCanvas/nodes/nodeSizing'

type BlobLikeRecord = {
  url?: string
  thumbnailUrl?: string
}

function isBlobUrl(value: string | undefined): value is string {
  return typeof value === 'string' && value.startsWith('blob:')
}

function recordUrlFieldsHaveBlob(input: BlobLikeRecord | undefined): boolean {
  return Boolean(input && (isBlobUrl(input.url) || isBlobUrl(input.thumbnailUrl)))
}

/** 存盘那份里可能有别的版本写的轨，形状不保证：不是列表、不是片段对象的一律跳过。 */
const savedTracks = ({ payload }: WorkbenchProjectRecordV1) => Array.isArray(payload.timeline.tracks) ? payload.timeline.tracks : []
function savedClips(track: { clips?: unknown } | null): BlobLikeRecord[] {
  return Array.isArray(track?.clips) ? track.clips.filter((clip): clip is BlobLikeRecord => Boolean(clip) && typeof clip === 'object') : []
}

function recordHasBlobMediaUrls(record: WorkbenchProjectRecordV1): boolean {
  const payload = record.payload
  for (const node of payload.generationCanvas.nodes) {
    if (recordUrlFieldsHaveBlob(node.result)) return true
    for (const item of node.history || []) {
      if (recordUrlFieldsHaveBlob(item)) return true
    }
  }
  for (const track of savedTracks(record)) {
    if (savedClips(track).some(recordUrlFieldsHaveBlob)) return true
  }
  return false
}

async function blobUrlToDataUrl(url: string): Promise<string | null> {
  return blobUrlToDataUrlWithFetcher(url, async (input: string) => {
    try {
      const response = await fetch(input)
      if (!response.ok) return null
      return await response.blob()
    } catch {
      return null
    }
  })
}

async function blobUrlToDataUrlWithFetcher(
  url: string,
  fetchBlob: (input: string) => Promise<Blob | null>,
): Promise<string | null> {
  try {
    const blob = await fetchBlob(url)
    if (!blob) return null
    return await blobToDataUrl(blob)
  } catch {
    return null
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      if (result) resolve(result)
      else reject(new Error('failed to read blob data url'))
    }
    reader.onerror = () => reject(new Error('failed to read blob'))
    reader.readAsDataURL(blob)
  })
}

async function upgradeRecordUrlFields<T extends BlobLikeRecord>(
  input: T,
  fetchBlob?: (url: string) => Promise<Blob | null>,
): Promise<T> {
  let changed = false
  const next = { ...input }
  if (isBlobUrl(next.url)) {
    const converted = fetchBlob ? await blobUrlToDataUrlWithFetcher(next.url, fetchBlob) : await blobUrlToDataUrl(next.url)
    if (converted) {
      next.url = converted
      changed = true
    }
  }
  if (isBlobUrl(next.thumbnailUrl)) {
    const converted = fetchBlob ? await blobUrlToDataUrlWithFetcher(next.thumbnailUrl, fetchBlob) : await blobUrlToDataUrl(next.thumbnailUrl)
    if (converted) {
      next.thumbnailUrl = converted
      changed = true
    }
  }
  return changed ? next : input
}

export async function upgradeWorkbenchProjectMediaUrls(
  record: WorkbenchProjectRecordV1,
  options?: {
    fetchBlob?: (url: string) => Promise<Blob | null>
  },
): Promise<WorkbenchProjectRecordV1> {
  if (!recordHasBlobMediaUrls(record)) return record

  const fetchBlob = options?.fetchBlob
  const payload = record.payload
  const nextNodes = await Promise.all(payload.generationCanvas.nodes.map(async (node) => {
    let changed = false
    const nextNode = { ...node }
    if (nextNode.result && typeof nextNode.result === 'object') {
      const upgradedResult = await upgradeRecordUrlFields(nextNode.result, fetchBlob)
      if (upgradedResult !== nextNode.result) {
        changed = true
        nextNode.result = upgradedResult as typeof nextNode.result
      }
    }
    if (Array.isArray(nextNode.history) && nextNode.history.length) {
      const nextHistory = await Promise.all(nextNode.history.map(async (item) => upgradeRecordUrlFields(item, fetchBlob)))
      if (nextHistory.some((item, index) => item !== nextNode.history?.[index])) {
        changed = true
        nextNode.history = nextHistory as typeof nextNode.history
      }
    }
    return changed ? nextNode : node
  }))

  const nextTracks = await Promise.all(savedTracks(record).map(async (track) => {
    const upgraded = new Map(await Promise.all(savedClips(track).map(async (clip) => [clip, await upgradeRecordUrlFields(clip, fetchBlob)] as const)))
    if ([...upgraded].every(([before, after]) => before === after)) return track
    return { ...track, clips: track.clips?.map((clip) => upgraded.get(clip as BlobLikeRecord) ?? clip) }
  }))

  const nextGenerationCanvas = nextNodes.some((node, index) => node !== payload.generationCanvas.nodes[index])
    ? { ...payload.generationCanvas, nodes: nextNodes }
    : payload.generationCanvas
  const nextTimeline = nextTracks.some((track, index) => track !== payload.timeline.tracks[index])
    ? { ...payload.timeline, tracks: nextTracks }
    : payload.timeline

  if (nextGenerationCanvas === payload.generationCanvas && nextTimeline === payload.timeline) {
    return record
  }

  return {
    ...record,
    payload: {
      ...payload,
      generationCanvas: nextGenerationCanvas,
      timeline: nextTimeline,
    },
  }
}

type PersistedAsset = { id?: string; data?: Record<string, unknown> }

function canvasNeedsMediaDimensionsBackfill(record: WorkbenchProjectRecordV1): boolean {
  return record.payload.generationCanvas.nodes.some((node) => {
    const resultType = node.result?.type
    if (resultType !== 'image' && resultType !== 'video') return false
    const dimensions = resultType === 'video'
      ? readMediaDimensions(node.meta?.videoWidth, node.meta?.videoHeight)
      : readMediaDimensions(node.meta?.imageWidth, node.meta?.imageHeight)
    return !dimensions
  })
}

/** Match an old result to the asset sidecar without decoding the media bytes. */
export function findCanvasResultMediaDimensions(
  result: GenerationNodeResult | undefined,
  assets: readonly PersistedAsset[],
): MediaDimensions | null {
  if (!result || (result.type !== 'image' && result.type !== 'video')) return null
  // Asset lists are newest first. A missing or shared preview must never outrank the original.
  const asset = (result.assetId ? assets.find((candidate) => candidate.id === result.assetId) : undefined)
    ?? (result.url ? assets.find((candidate) => candidate.data?.url === result.url) : undefined)
    ?? (result.thumbnailUrl ? assets.find((candidate) => candidate.data?.thumbnailUrl === result.thumbnailUrl) : undefined)
  if (!asset) return null
  return assetDimensionsFromMetadata(asset.data, result.type) || readMediaDimensions(asset.data?.width, asset.data?.height)
}

/** One-time hydration repair for legacy canvas nodes missing intrinsic dimensions. */
export async function backfillCanvasMediaDimensions(
  record: WorkbenchProjectRecordV1,
  desktop: DesktopBridge | null = getDesktopBridge(),
): Promise<WorkbenchProjectRecordV1> {
  if (!canvasNeedsMediaDimensionsBackfill(record)) return record
  const list = desktop?.assets?.list
  if (!list) return record
  const assets: PersistedAsset[] = []
  let cursor: string | null = null
  do {
    const page = await list({ projectId: record.id, cursor, limit: 500 })
    assets.push(...(page.items || []))
    cursor = page.cursor || null
  } while (cursor)
  if (!assets.length) return record
  let changed = false
  const nodes = record.payload.generationCanvas.nodes.map((node) => {
    const dimensions = findCanvasResultMediaDimensions(node.result, assets)
    if (!dimensions) return node
    const patch = computeMediaMetaPatch({ resultType: node.result?.type, meta: node.meta || {}, ...dimensions, durationSeconds: node.result?.durationSeconds })
    if (!patch) return node
    changed = true
    return { ...node, meta: patch.meta }
  })
  if (!changed) return record
  return {
    ...record,
    payload: {
      ...record.payload,
      generationCanvas: { ...record.payload.generationCanvas, nodes },
    },
  }
}

// A1.5 step 5：老项目规整。历史上「导入图 / 文件树拖入 / 切图裁剪旋转 / 全景截图」都存成
// kind:'image'，与真生成图混在一起。新版这些都是 kind:'asset'（无 composer 的素材卡）。
// 这里在加载时把符合「素材特征」的老 image 节点改判为 asset；保守谓词避免误伤真生成节点。
const LEGACY_ASSET_SOURCE_TAGS = new Set<string>([
  'local-drop',
  'asset-upload',
  'workspace-file',
  'image-crop',
  'image-rotate-left',
  'image-rotate-right',
  'image-flip-h',
  'image-flip-v',
  'panorama-screenshot',
])

function isLegacyMaterialImageNode(node: WorkbenchProjectRecordV1['payload']['generationCanvas']['nodes'][number]): boolean {
  if (node.kind !== 'image') return false
  // 真生成图带 provenance —— 一定保留为生成节点，绝不转素材。
  if (node.result?.provenance) return false
  const meta = node.meta || {}
  if (meta.localOnly === true) return true
  const source = typeof meta.source === 'string' ? meta.source : ''
  if (!source) return false
  if (LEGACY_ASSET_SOURCE_TAGS.has(source)) return true
  return source.startsWith('image-grid-split-') || source.startsWith('panorama-')
}

export function normalizeLegacyImageAssetKinds(record: WorkbenchProjectRecordV1): WorkbenchProjectRecordV1 {
  const payload = record.payload
  if (!payload.generationCanvas.nodes.some(isLegacyMaterialImageNode)) return record

  const nextNodes = payload.generationCanvas.nodes.map((node) => {
    if (!isLegacyMaterialImageNode(node)) return node
    return { ...node, kind: 'asset' as const }
  })
  return {
    ...record,
    payload: {
      ...payload,
      generationCanvas: { ...payload.generationCanvas, nodes: nextNodes },
    },
  }
}

export function assertWorkbenchProjectMediaUrlsPersistable(record: WorkbenchProjectRecordV1): void {
  const payload = record.payload
  for (const node of payload.generationCanvas.nodes) {
    if (isBlobUrl(node.result?.url)) {
      throw new Error(i18n.t('generationCommon.runner.blobUrlNotPersistable', { id: record.id }))
    }
    for (const item of node.history || []) {
      if (isBlobUrl(item.url)) {
        throw new Error(i18n.t('generationCommon.runner.blobUrlNotPersistable', { id: record.id }))
      }
    }
  }
  for (const track of savedTracks(record)) {
    if (savedClips(track).some((clip) => isBlobUrl(clip.url))) {
      throw new Error(i18n.t('generationCommon.runner.blobUrlNotPersistable', { id: record.id }))
    }
  }
}
