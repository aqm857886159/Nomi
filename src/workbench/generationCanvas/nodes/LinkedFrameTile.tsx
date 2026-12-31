import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconClock } from '@tabler/icons-react'
import { ICON_TIERS } from '../../../design/iconTiers'
import AssetTile from '../../assets/AssetTile'
import { nodeDisplayName } from '../../generation/list/storyboardLabels'
import { useDisplayShotLabel } from '../../generation/list/useDisplayShotLabel'
import { referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { findNodeResultUrl } from '../runner/referenceUrl'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

/** 首 / 尾帧格接着一条线、可还没有图可摆（尾帧接力待抽帧，或源节点还没出好）。 */
export type FrameLink = { sourceNodeId: string; edgeId: string }

/**
 * 停在最后一帧的静止画面（只显示，不写任何文件）。取的那一秒与发送时抽帧一致：结尾前 0.1 秒
 * （electron/video/extractVideoFrame 的 END_MARGIN_SECONDS）。
 */
function VideoLastFrame({ src }: { src: string }): JSX.Element {
  return (
    <video
      key={src}
      data-linked-frame="video"
      className="size-full object-cover"
      src={src}
      muted
      playsInline
      preload="auto"
      onLoadedMetadata={(event) => {
        const video = event.currentTarget
        if (Number.isFinite(video.duration)) video.currentTime = Math.max(0, video.duration - 0.1)
      }}
    />
  )
}

/**
 * 画面和发送读同一个地址（findNodeResultUrl）：上一镜重出一版，这一格跟着换成新那版的最后一帧。
 * 角签只给编了号的镜头；图片卡、导入的视频、没号的卡不写，全名在悬停里。
 */
export default function LinkedFrameTile({ link, onUnlink, dimmed }: { link: FrameLink; onUnlink?: () => void; dimmed?: boolean }): JSX.Element | null {
  const { t } = useTranslation()
  const source = useGenerationCanvasStore((state) => selectCanvasNodeById(state, link.sourceNodeId))
  const label = useDisplayShotLabel(link.sourceNodeId)
  if (!source) return null
  const parts = nodeDisplayName(source.title, label, t)
  const name = [parts.storyboard, parts.shot, parts.title].filter(Boolean).join(' · ') || t('assetLibrary.refRow.sourceCanvas')
  const videoUrl = referenceAssetKindForNode(source) === 'video' ? findNodeResultUrl(new Map([[source.id, source]]), source.id) : ''
  return (
    <AssetTile
      asset={{ id: link.edgeId, kind: 'image', name, renderUrl: '', source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } }}
      face={videoUrl
        ? <VideoLastFrame src={videoUrl} />
        : <IconClock data-linked-frame="waiting" size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="absolute top-[3px] text-nomi-ink-40" aria-hidden />}
      {...(label ? { tag: t('assetLibrary.refRow.frameShotTag', { index: label.number }), tagWide: label.number > 99 } : {})}
      tipText={t(videoUrl ? 'assetLibrary.refRow.tipLinkedFrame' : 'assetLibrary.refRow.tipLinkedFrameWaiting', { name })}
      removeLabel={t('assetLibrary.refRow.disconnect')}
      {...(onUnlink ? { onRemove: onUnlink } : {})}
      dimmed={dimmed}
    />
  )
}

/** 参考行的单帧格：按槽 key 给出「接着线」的那几格。断开就是断那条线，格子回到空的「+」。 */
export function linkedFrameCells(links: Readonly<Record<string, FrameLink>>, disconnect: ((edgeId: string) => void) | undefined, dimmed: boolean): Record<string, React.ReactNode> {
  return Object.fromEntries(Object.entries(links).map(([key, link]) => [key,
    <LinkedFrameTile key={link.edgeId} link={link} dimmed={dimmed} {...(disconnect ? { onUnlink: () => disconnect(link.edgeId) } : {})} />]))
}
