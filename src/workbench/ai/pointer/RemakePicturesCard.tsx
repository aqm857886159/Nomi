// 照一条片子拍自己的：刚出好的人物图在对话里放大给他认，他自己给的产品图跟在下面，一起看。
// 样子照 2026-12-27 用户点过头的那套图（参考图点头）。事实全现读画布（`remakeFilmFacts`）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconRefresh } from '@tabler/icons-react'
import { useShallow } from 'zustand/react/shallow'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { AssetPreviewDialog } from '../../assets/AssetPreviewDialog'
import { canvasNodeToAssetRefs, type AssetRef } from '../../assets/assetTypes'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { canvasImageSourceOf } from '../../generationCanvas/nodes/canvasImageSource'
import { repaintLaunchMessage } from '../../generationCanvas/nodes/shotTable/reshootRequest'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import type { FilmPictures } from './remakeFilmFacts'

/** 一张图，点一下放大看。 */
function Picture({ src, label, whole, onOpen }: { src: string | null; label: string; whole?: boolean; onOpen: () => void }): JSX.Element {
  return (
    <div className={cn('relative overflow-hidden rounded-nomi bg-nomi-ink-05', whole ? 'aspect-[4/3]' : 'aspect-square')}>
      {src ? <img src={src} alt="" draggable={false} className={cn('absolute inset-0 size-full', whole ? 'object-contain' : 'object-cover')} /> : null}
      <WorkbenchButton variant="text" aria-label={label} title={label} onClick={onOpen} className="absolute inset-0 size-full rounded-nomi" />
    </div>
  )
}

export function RemakePicturesCard({ painted, given }: FilmPictures): JSX.Element {
  const { t } = useTranslation()
  const say = useWorkbenchStore((state) => state.remakeLauncher)
  const nodes = useGenerationCanvasStore(useShallow((state) => [...painted, ...given].map((picture) => selectCanvasNodeById(state, picture.nodeId))))
  const [opened, setOpened] = React.useState<AssetRef | null>(null)
  const open = (node: GenerationCanvasNode | undefined): void => setOpened(node?.result
    ? canvasNodeToAssetRefs(node).find((asset) => asset.ownerResultId === resultIdentity(node.result!)) ?? null : null)
  const picture = (index: number, name: string, whole?: boolean): JSX.Element => (
    <Picture src={canvasImageSourceOf(nodes[index]?.result)} label={t('shotTable.remade.seePicture', { name })} whole={whole} onOpen={() => open(nodes[index])} />
  )
  const names = [...new Set(given.map((item) => item.name).filter(Boolean))].join(' · ')
  return (
    <div className="flex flex-col gap-2 px-2" data-v4-block="remake-pictures">
      <div className="grid grid-cols-2 gap-2">
        {painted.map((item, index) => (
          <figure key={item.nodeId} className="m-0 min-w-0" data-node-id={item.nodeId}>
            {picture(index, item.name, true)}
            <figcaption className="flex h-8 items-center gap-1 text-caption text-nomi-ink">
              <span className="min-w-0 flex-1 truncate" title={item.name}>{item.name}</span>
              {say ? <WorkbenchIconButton size="sm" iconTier="corner" icon={<IconRefresh />} label={t('shotTable.remade.paintAgain', { name: item.name })} onClick={() => say(repaintLaunchMessage(item, t))} /> : null}
            </figcaption>
          </figure>
        ))}
      </div>
      {given.length ? (
        <figure className="m-0 min-w-0">
          <div className="grid grid-cols-3 gap-2">{given.map((item, index) => <React.Fragment key={item.nodeId}>{picture(painted.length + index, item.name)}</React.Fragment>)}</div>
          <figcaption className="mt-1.5 flex gap-1.5 text-caption leading-[18px] text-nomi-ink">
            <span className="min-w-0 truncate" title={names}>{names}</span>
            <span className="shrink-0 text-nomi-ink-60">{t('shotTable.remade.yours')}</span>
          </figcaption>
        </figure>
      ) : null}
      {opened ? <AssetPreviewDialog asset={opened} onClose={() => setOpened(null)} /> : null}
    </div>
  )
}
