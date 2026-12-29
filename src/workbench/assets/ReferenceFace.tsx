import { type JSX } from 'react'
import { cn } from '../../utils/cn'
import { AssetThumb } from './AssetTile'
import type { AssetKind } from './assetTypes'
import type { CalledImage } from './promptReferenceOffer'

/** 一份参考的小头像：标签、换同名那张的菜单、助手的附件共用。 */
export default function ReferenceFace({ image, className }: { image: Pick<CalledImage, 'key' | 'title' | 'url' | 'thumbnailUrl'> & { kind?: AssetKind }; className?: string }): JSX.Element {
  return <span className={cn('relative inline-block size-[18px] shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05', className)}>
    <AssetThumb face asset={{
      id: image.key, kind: image.kind ?? 'image', name: image.title, renderUrl: image.url, ...(image.thumbnailUrl ? { thumbUrl: image.thumbnailUrl } : {}),
      source: 'project', origin: { source: 'project', projectId: '', relativePath: '' },
    }} />
  </span>
}
