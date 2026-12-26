import { type JSX } from 'react'
import { cn } from '../../utils/cn'
import { AssetThumb } from './AssetTile'
import type { CalledImage } from './promptReferenceOffer'

/** 名单里一张图的小头像：标签、换同名那张的菜单共用。 */
export default function ReferenceFace({ image, className }: { image: CalledImage; className?: string }): JSX.Element {
  return <span className={cn('relative inline-block size-[18px] shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05', className)}>
    <AssetThumb face asset={{
      id: image.key, kind: 'image', name: image.title, renderUrl: image.url, ...(image.thumbnailUrl ? { thumbUrl: image.thumbnailUrl } : {}),
      source: 'project', origin: { source: 'project', projectId: '', relativePath: '' },
    }} />
  </span>
}
