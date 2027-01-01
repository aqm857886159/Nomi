/**
 * PropCardNode body — 道具分类节点（v0.8 极简版）。
 *
 * - 信息区按内容条件渲染（空则 0px）。
 * - 道具名 inline 可编辑。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconLink } from '@tabler/icons-react'
import { cn } from '../../../../utils/cn'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { readPropMeta } from '../../model/nodeMetaFields'
import { useNodeUsageCount } from '../../hooks/useNodeRelationships'
import { EMPTY_SURFACE_CLASS, UsageDot, UploadFallback } from './CardCommon'
import { useNodeImageUpload } from '../../adapters/useNodeImageUpload'
import { EditableNodeTitle } from './EditableNodeTitle'
import { useNodeMediaMeasurement } from '../useNodeMediaMeasurement'
import { DeferredNodeImage } from '../DeferredNodeMedia'
import { canvasImageSourceOf } from '../canvasImageSource'
import { resolveNodeVisualSize } from '../nodeSizing'

type Props = {
  node: GenerationCanvasNode
}

function PropCardNodeImpl({ node }: Props): JSX.Element {
  const { t } = useTranslation()
  const mediaMeasurement = useNodeMediaMeasurement(node)
  const meta = readPropMeta(node)
  const usageCount = useNodeUsageCount(node.id, node.title)
  // 卡片图也只挂画布预览（原图只经被计数的缺失分支，见 canvasImageSource）。
  const { upload: handleUpload, previewUrl } = useNodeImageUpload(node.id, 'prop-card-upload')
  const imageSource = canvasImageSourceOf(node.result) || (node.meta?.uploadStatus === 'uploading' ? previewUrl : undefined)
  const hasImage = Boolean(imageSource)

  const hasOwner = Boolean(meta.ownedBy)
  const hasUsage = usageCount > 0
  const hasInfoArea = hasImage || hasOwner || hasUsage

  return (
    <div className={cn('w-full h-full flex flex-col rounded-nomi-sm overflow-hidden bg-nomi-paper')}>
      <div className={cn('relative w-full flex-1 min-h-0 overflow-hidden', !hasImage && EMPTY_SURFACE_CLASS)}>
        {hasImage ? (
          <DeferredNodeImage
            src={imageSource!}
            onLoad={mediaMeasurement.onImageLoad}
            alt={node.title || ''}
            className="w-full h-full object-contain object-center select-none pointer-events-none"
          />
        ) : (
          <UploadFallback accept="image/*" label={t('generationCommon.card.prop.image')} onUpload={handleUpload} kind="prop" height={resolveNodeVisualSize(node).height} />
        )}
      </div>

      {hasInfoArea ? (
        <div ref={mediaMeasurement.infoRef} className="shrink-0 px-3 py-2 flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <EditableNodeTitle
              nodeId={node.id}
              value={node.title || ''}
              placeholder={t('generationCommon.card.prop.unnamed')}
            />
            <UsageDot count={usageCount} />
          </div>
          {hasOwner ? (
            <span className="inline-flex items-center gap-1 text-caption font-medium text-nomi-accent">
              <IconLink size={13} stroke={1.8} aria-hidden />
              <span className="truncate" title={t('generationCommon.card.prop.ownedBy', { owner: meta.ownedBy })}>
                {t('generationCommon.card.prop.ownerLabel', { owner: meta.ownedBy })}
              </span>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

const PropCardNode = React.memo(PropCardNodeImpl, (prev, next) => prev.node === next.node)
PropCardNode.displayName = 'PropCardNode'
export default PropCardNode
