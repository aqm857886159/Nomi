import { type JSX } from 'react'
import { IconFileText } from '@tabler/icons-react'
import { HoverCard, HoverCardContent, HoverCardTrigger, WorkbenchIconButton } from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import ReferenceFace from '../../assets/ReferenceFace'
import { SkillMedia } from '../../skillLibrary/SkillMedia'
import { IconBooks, IconBulb, IconX } from './AgentPanelV4Icons'
import { TimelineSelectionChip } from './TimelineSelectionChip'
import type { V4Chip, V4ComposerReference } from './agentPanelV4Types'

/** 附件认人的那一格：图片、视频、声音放它自己的小图，文档放文件图标。输入框里和发出去以后是同一格。 */
export function AttachmentFace({ chip }: { chip: V4Chip }): JSX.Element {
  if (!chip.reference) return <IconFileText {...ICON_TIERS.corner} className="shrink-0" aria-hidden="true" data-v4-chip-icon="file" />
  const { url, kind } = chip.reference
  return <ReferenceFace image={{ key: url, title: chip.label, url, kind }} className="inline-flex items-center justify-center" />
}

/** 输入框上沿的引用标签（附件 / 技能 / 提示词 / 选中时间轴片段），与附件小图共用同一份入口。 */
export function ComposerChip({ chip, removeLabel, onRemove = chip.onRemove }: {
  chip: V4ComposerReference
  removeLabel: string
  onRemove?: () => void
}): JSX.Element {
  const isLibraryChip = chip.kind === 'skill' || chip.kind === 'prompt'
  const content = (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-nomi-sm text-caption',
        chip.kind === 'clip' ? 'min-h-6 max-w-full self-center py-0.5' : 'h-6',
        isLibraryChip
          ? 'bg-nomi-ink-05 pl-2 pr-1.5 text-nomi-ink'
          : 'border border-nomi-line pl-1 pr-2 text-micro text-nomi-ink-80',
      )}
      data-v4-chip={chip.kind}
      data-v4-chip-id={chip.id}
    >
      {chip.kind === 'clip' ? (
        <TimelineSelectionChip clip={chip.timelineClip} title={chip.label} />
      ) : chip.kind === 'skill' ? (
        <IconBooks size={14} stroke={1.6} className="shrink-0 text-nomi-ink-80" aria-hidden="true" data-v4-chip-icon="skill" />
      ) : chip.kind === 'prompt' ? (
        <IconBulb size={14} stroke={1.6} className="shrink-0 text-nomi-ink-80" aria-hidden="true" data-v4-chip-icon="prompt" />
      ) : (
        <AttachmentFace chip={chip} />
      )}
      {chip.kind !== 'clip' && <span className="max-w-[150px] truncate">{chip.label}</span>}
      <WorkbenchIconButton
        size="sm"
        iconTier="corner"
        icon={<IconX aria-hidden="true" />}
        label={`${removeLabel} ${chip.label}`}
        className="size-[18px] shrink-0 rounded-sm text-nomi-ink-40 hover:bg-transparent hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink"
        onClick={onRemove}
      />
    </span>
  )
  if (!isLibraryChip) return content
  return (
    <HoverCard>
      <HoverCardTrigger asChild>{content}</HoverCardTrigger>
      <HoverCardContent side="top">
        <SkillMedia cover={chip.cover} preview={chip.preview} illustration={chip.illustration} play className="mb-2 max-h-60 w-full object-contain" />
        <strong>{chip.label}</strong>
        <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap text-caption leading-relaxed">{chip.description}</p>
      </HoverCardContent>
    </HoverCard>
  )
}
