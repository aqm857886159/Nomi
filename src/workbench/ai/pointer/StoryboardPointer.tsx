// 对话里指着一份分镜的那一条：名字、几镜、多长，点一下左边就是它。内容实时读那一份，改过就地变，不留旧的。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronRight, IconMovie } from '@tabler/icons-react'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { StoryboardWritingProgress } from '../../creation/storyboard/StoryboardWritingPreview'
import { stillBeingWritten, useStoryboardBeingWritten, useStoryboardWriting } from '../../creation/storyboard/storyboardWriting'
import { createEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { totalDurationSec } from '../../generationCanvas/agent/storyboardPlanEdits'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { hasWrittenStoryboard } from '../../workbenchDocumentSlice'
import { useWorkbenchStore } from '../../workbenchStore'
import type { WrittenStoryboard } from '../v4/agentPanelV4Types'
import { useShallow } from 'zustand/react/shallow'
import { draftShotNodeIds } from './generationReceiptFacts'
import { PointerRow } from './NodePointer'
import { ShotLineRows } from './ShotLineRows'
import { revealStoryboardFromChat } from './revealStoryboardFromChat'

const NOT_LANDED = createEmptyStoryboardPlan()

/** 一份分镜在对话里占的那一行。不给 `onOpen` = 点不动：正在写头一遍，或者已经删了。 */
function StoryboardRow({ operationId, name, label, gone = false, onOpen, children }: {
  operationId?: string
  name: string
  label?: string
  gone?: boolean
  onOpen?: () => void
  children: React.ReactNode
}): JSX.Element {
  return (
    <div className="px-2" data-v4-block="storyboard-pointer" data-operation-id={operationId}>
      <PointerRow
        wide
        gone={gone}
        data-node-pointer-id={operationId}
        aria-label={label}
        aria-disabled={onOpen ? undefined : true}
        onClick={onOpen}
        className={onOpen ? 'hover:bg-nomi-ink-05' : 'cursor-default'}
        artClassName="bg-nomi-ink-05 text-nomi-ink-40"
        art={<IconMovie {...ICON_TIERS.corner} aria-hidden="true" />}
        trailing={onOpen ? <IconChevronRight {...ICON_TIERS.corner} className="shrink-0 text-nomi-ink-40" aria-hidden="true" /> : null}
      >
        <span className={cn('truncate font-semibold leading-[22px]', gone ? 'text-nomi-ink-40 line-through' : 'text-nomi-ink')} title={name}>{name}</span>
        {children}
      </PointerRow>
    </div>
  )
}

/** 头一份正在写、还没落下来：先在这一回合末尾占住那一行，说写到第几镜；落下来，同一个位置就是指到它的那一条。 */
export function StoryboardFirstWritePointer(): JSX.Element | null {
  const { t } = useTranslation()
  const now = useStoryboardWriting((write) => !write.designId)
  const unsure = useWorkbenchStore((state) => Boolean(now && hasWrittenStoryboard(state, now.documentId)))
  if (!now || unsure) return null
  const { shots, anchors } = stillBeingWritten(now, NOT_LANDED)
  return (
    <StoryboardRow name={t('storyboardEditor.planCard.defaultTitle')}>
      <StoryboardWritingProgress writing={{ shots, cards: anchors }} className="text-nomi-ink-60" />
    </StoryboardRow>
  )
}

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
        <ShotLineRows subjects={canvasRows} sent={false} rowAccessory={() => null} sentence={null}>{null}</ShotLineRows>
      </div>
    ) : null
  }

  const name = design?.title || t('storyboardEditor.planCard.defaultTitle')
  const detail = design
    ? [t('storyboardEditor.shotCount', { count: design.plan.shots.length }), t('storyboardEditor.second', { count: totalDurationSec(design.plan.shots) })].join(' · ')
    : t('nodePointer.deleted')
  return (
    <StoryboardRow
      operationId={operationId}
      name={name}
      label={design ? t('nodePointer.ariaStoryboard', { name, detail }) : t('nodePointer.ariaDeleted', { name })}
      gone={!design}
      onOpen={design ? () => revealStoryboardFromChat({ designId: design.id, documentId: design.documentId, label: name }) : undefined}
    >
      {writing
        ? <StoryboardWritingProgress writing={writing} className="text-nomi-ink-60" />
        : <span className={cn('truncate', design ? 'text-nomi-ink-60' : 'text-nomi-ink-40')} data-node-pointer-detail="">{detail}</span>}
    </StoryboardRow>
  )
}
