// 素材库 → 画布的拖拽契约。
// 素材已在池里（画布产出 / 项目文件），拖到画布只需引用其 renderUrl 建 asset 节点，无需重新上传。
// 与 workspaceFileDrag 同构，但携带 AssetRef 的 origin 线索，便于发送链解析「传输地址」（见 assetTypes.ts 文件头 R1）。

import i18n from '../../i18n'
import { markTimelineIncomingAssets } from '../timeline/timelineDragPayload'
import type { AssetDimensions, AssetKind, AssetOrigin } from './assetTypes'

export const ASSET_LIBRARY_DRAG_MIME = 'application/x-nomi-asset-ref'

// 三类素材都可拖：图片/视频 → 画布建节点；音频 → 时间轴音频轨（画布无音频节点，drop 端各自判 kind）。
export type AssetLibraryDragPayload = {
  kind: AssetKind
  name: string
  renderUrl: string
  /** 落盘边界派生的画布预览（图片缩略 / 视频 poster）；落到画布的节点挂它而不是 renderUrl。 */
  thumbUrl?: string
  dimensions?: AssetDimensions
  durationSeconds?: number
  origin: AssetOrigin
  dragAnchor?: {
    xRatio: number
    yRatio: number
  }
}

export function serializeAssetLibraryDrag(payload: AssetLibraryDragPayload | readonly AssetLibraryDragPayload[]): string {
  return JSON.stringify(payload)
}

/** 从素材库拖出去：拖几份，松手就落下几份。 */
export function startAssetLibraryDrag(data: DataTransfer, payloads: readonly AssetLibraryDragPayload[]): void {
  if (!payloads.length || payloads.some(item => !item.renderUrl.trim())) {
    data.effectAllowed = 'none'
    return
  }
  data.effectAllowed = 'copy'
  data.setData(ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag(payloads))
  markTimelineIncomingAssets(data, payloads)
  // 拖到别的软件里时的那一行字：多选写“N 个素材”，单选写素材名。
  data.setData('text/plain', payloads.length > 1 ? i18n.t('assetLibrary.dragCount', { count: payloads.length }) : payloads[0]?.name ?? '')
}

function normalizeAssetLibraryDragItem(value: unknown): AssetLibraryDragPayload | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<AssetLibraryDragPayload>
  const kind = item.kind
  const renderUrl = typeof item.renderUrl === 'string' ? item.renderUrl.trim() : ''
  if ((kind === 'image' || kind === 'video' || kind === 'audio') && renderUrl && item.origin && typeof item.origin === 'object') {
    const rawAnchor = item.dragAnchor
    const dragAnchor = rawAnchor && typeof rawAnchor === 'object'
      ? {
          xRatio: Math.min(1, Math.max(0, Number(rawAnchor.xRatio) || 0)),
          yRatio: Math.min(1, Math.max(0, Number(rawAnchor.yRatio) || 0)),
        }
      : undefined
    const thumbUrl = typeof item.thumbUrl === 'string' ? item.thumbUrl.trim() : ''
    const rawDimensions = item.dimensions
    const dimensions = rawDimensions && typeof rawDimensions === 'object'
      && Number.isFinite(Number(rawDimensions.width)) && Number(rawDimensions.width) > 0
      && Number.isFinite(Number(rawDimensions.height)) && Number(rawDimensions.height) > 0
      ? { width: Number(rawDimensions.width), height: Number(rawDimensions.height) }
      : undefined
    const durationSeconds = typeof item.durationSeconds === 'number' && Number.isFinite(item.durationSeconds) && item.durationSeconds > 0
      ? item.durationSeconds
      : undefined
    return {
      kind,
      name: typeof item.name === 'string' ? item.name : '',
      renderUrl,
      ...(thumbUrl ? { thumbUrl } : {}),
      ...(dimensions ? { dimensions } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      origin: item.origin as AssetOrigin,
      ...(dragAnchor ? { dragAnchor } : {}),
    }
  }
  return null
}

export function parseAssetLibraryDragItems(raw: string | null | undefined): AssetLibraryDragPayload[] {
  if (!raw) return []
  try {
    const value = JSON.parse(raw) as unknown
    const items = Array.isArray(value) ? value : [value]
    return items.flatMap((item) => {
      const normalized = normalizeAssetLibraryDragItem(item)
      return normalized ? [normalized] : []
    })
  } catch {
    // ignore malformed payloads
  }
  return []
}
