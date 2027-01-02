import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconLetterCase, IconMusic, IconPhoto, IconPlus, IconSubtitles } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchMenu } from '../../design'
import type { AssetKind } from '../assets/assetTypes'
import { addTimelineTextAtPlayhead } from './addNodeToTimelineEnd'

/** 标尺左头的「＋ 添加」：往时间轴里加画面、声音、字幕、标题卡。 */
export function TimelineAddMenu({ onAdd }: { onAdd: (kinds: readonly AssetKind[]) => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <WorkbenchMenu
      align="start"
      ariaLabel={t('timelineEditor.add.title')}
      trigger={(
        <WorkbenchButton
          variant="text"
          size="xs"
          iconTier="corner"
          className="h-[22px] gap-1 rounded-nomi-sm bg-nomi-ink-05 px-1.5 text-micro font-medium text-nomi-ink hover:bg-nomi-ink-10 data-[state=open]:bg-nomi-ink-10"
          aria-label={t('timelineEditor.add.title')}
          data-timeline-add="true"
        >
          <IconPlus aria-hidden="true" />
          <span>{t('timelineEditor.add.title')}</span>
        </WorkbenchButton>
      )}
      items={[
        { id: 'add-picture', label: t('timelineEditor.add.picture'), icon: IconPhoto, onSelect: () => onAdd(['image', 'video']) },
        { id: 'add-sound', label: t('timelineEditor.add.sound'), icon: IconMusic, onSelect: () => onAdd(['audio']) },
        { id: 'add-text', label: t('timelinePreview.caption'), icon: IconSubtitles, onSelect: () => addTimelineTextAtPlayhead('caption') },
        { id: 'add-title', label: t('timelinePreview.titleCard'), icon: IconLetterCase, onSelect: () => addTimelineTextAtPlayhead('title') },
      ]}
    />
  )
}
