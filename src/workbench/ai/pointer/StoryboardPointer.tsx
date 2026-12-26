// 对话里指着一份分镜的那一条：名字、几镜、多长，点一下左边就是它。内容实时读那一份，改过就地变，不留旧的。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronRight, IconMovie } from '@tabler/icons-react'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { StoryboardWritingProgress } from '../../creation/storyboard/StoryboardWritingPreview'
import { useStoryboardBeingWritten } from '../../creation/storyboard/useStoryboardBeingWritten'
import { totalDurationSec } from '../../generationCanvas/agent/storyboardPlanEdits'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useWorkbenchStore } from '../../workbenchStore'
import type { WrittenStoryboard } from '../v4/agentPanelV4Types'
import { useShallow } from 'zustand/react/shallow'
import { draftShotNodeIds } from './generationReceiptFacts'
import { NodePointerGroup } from './NodePointerGroup'
import { POINTER_ROW, POINTER_ROW_GONE, POINTER_ROW_THUMB, POINTER_ROW_THUMB_WIDE } from './pointerRowClasses'
import { revealStoryboardFromChat } from './revealStoryboardFromChat'

export function StoryboardPointer({ operationId, documentId, handedOver }: WrittenStoryboard & {
  /** 这几镜已经交去生成：画布上的卡由那一组生成收据指着，这里不再列一遍。 */
  handedOver: boolean
}): JSX.Element | null {
  const { t } = useTranslation()
  const design = useWorkbenchStore((state) => Object.values(state.storyboardDesignsByDocumentId).flat().find((item) => item.id === operationId) ?? null)
  const writing = useStoryboardBeingWritten(design)
  const drafts = useProductionCanvasLandingStore(useShallow((state) => (design || handedOver ? [] : draftShotNodeIds(state.runs, operationId))))
  const canvasRows = React.useMemo(() => drafts.map((nodeId) => ({ nodeId })), [drafts])

  // 在画布页、剪辑页说的话，写出来的就是画布上那几张卡。
  if (!design && !documentId) {
    return canvasRows.length ? (
      <div className="px-2" data-v4-block="storyboard-drafts" data-operation-id={operationId}>
        <NodePointerGroup subjects={canvasRows} density="row" rowDetail="receipt" />
      </div>
    ) : null
  }

  const name = design?.title || t('storyboardEditor.planCard.defaultTitle')
  const detail = design
    ? [t('storyboardEditor.shotCount', { count: design.plan.shots.length }), t('storyboardEditor.second', { count: totalDurationSec(design.plan.shots) })].join(' · ')
    : t('nodePointer.deleted')
  return (
    <div className="px-2" data-v4-block="storyboard-pointer" data-operation-id={operationId}>
      <button
        type="button"
        data-node-pointer-id={operationId}
        aria-label={design ? t('nodePointer.ariaStoryboard', { name, detail }) : t('nodePointer.ariaDeleted', { name })}
        aria-disabled={design ? undefined : true}
        onClick={() => { if (design) revealStoryboardFromChat({ designId: design.id, documentId: design.documentId, label: name }) }}
        className={cn(POINTER_ROW, design ? 'hover:bg-nomi-ink-05' : POINTER_ROW_GONE)}
      >
        <span className={cn(POINTER_ROW_THUMB, POINTER_ROW_THUMB_WIDE, 'bg-nomi-ink-05 text-nomi-ink-40')}>
          <IconMovie {...ICON_TIERS.corner} aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate font-semibold leading-[22px]', design ? 'text-nomi-ink' : 'text-nomi-ink-40 line-through')} title={name}>{name}</span>
          {writing
            ? <StoryboardWritingProgress writing={writing} className="text-nomi-ink-60" />
            : <span className={cn('truncate', design ? 'text-nomi-ink-60' : 'text-nomi-ink-40')} data-node-pointer-detail="">{detail}</span>}
        </span>
        {design ? <IconChevronRight {...ICON_TIERS.corner} className="shrink-0 text-nomi-ink-40" aria-hidden="true" /> : null}
      </button>
    </div>
  )
}
