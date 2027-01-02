import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconLetterCase, IconMusic, IconPhoto, IconPlus } from '@tabler/icons-react'
import { WorkbenchIconButton, WorkbenchMenu } from '../../design'
import type { AssetKind } from '../assets/assetTypes'
import { addTimelineTextAtPlayhead } from './addNodeToTimelineEnd'

/** 时间轴左上角的「＋」：往时间轴里加画面、加声音、加文字。 */
export function TimelineAddMenu({ onAdd }: { onAdd: (kinds: readonly AssetKind[]) => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <WorkbenchMenu
      align="start"
      ariaLabel={t('timelineEditor.add.title')}
      trigger={<WorkbenchIconButton className="h-[22px] w-6 rounded-nomi-sm bg-nomi-ink-05 text-nomi-ink hover:bg-nomi-ink-10 data-[state=open]:bg-nomi-ink-10" iconTier="corner" label={t('timelineEditor.add.title')} title={t('timelineEditor.add.title')} data-timeline-add="true" icon={<IconPlus />} />}
      items={[
        { id: 'add-picture', label: t('timelineEditor.add.picture'), icon: IconPhoto, onSelect: () => onAdd(['image', 'video']) },
        { id: 'add-sound', label: t('timelineEditor.add.sound'), icon: IconMusic, onSelect: () => onAdd(['audio']) },
        { id: 'add-text', label: t('timelinePreview.text'), icon: IconLetterCase, onSelect: () => addTimelineTextAtPlayhead('caption') },
      ]}
    />
  )
}
