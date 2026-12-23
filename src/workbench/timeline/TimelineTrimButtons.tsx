import { IconBoxAlignLeft, IconBoxAlignRight } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { WorkbenchIconButton } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { clipUnderFrame } from './kernel/timelineGeometry'
import { timelineKeyLabel } from './timelineShortcuts'

/** 工具条的「向左裁剪」「向右裁剪」，和 Q / W 是同一个动作。 */
export function TimelineTrimButtons({ className }: { className?: string }) {
  const { t } = useTranslation()
  // 只订阅「压没压着」，播放时不逐帧重渲染。
  const under = useWorkbenchStore((state) => clipUnderFrame(state.timeline.tracks, state.timelinePlayheadFrame) !== null)
  const cut = useWorkbenchStore((state) => state.cutTimelineClipAtPlayhead)
  const button = (side: 'left' | 'right', row: 'trimLeft' | 'trimRight', Icon: typeof IconBoxAlignLeft) => (
    <WorkbenchIconButton
      className={className}
      label={t(`timelineEditor.context.${row}`)}
      title={under ? t('timelineEditor.context.trimShortcut', { name: t(`timelineEditor.context.${row}`), keys: timelineKeyLabel(row) }) : t('timelineEditor.context.trimNeedsPlayhead')}
      icon={<Icon size={14} />}
      disabled={!under}
      onClick={() => cut(side)}
    />
  )
  // Q 裁掉左边，留下的是右半：图标画的是留下的那一半。
  return <>{button('left', 'trimLeft', IconBoxAlignRight)}{button('right', 'trimRight', IconBoxAlignLeft)}</>
}
