import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlus } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../design/actions'
import { cn } from '../../utils/cn'

/** 卡片本身只预览和拖动；画面右下角圆「+」另占一个焦点，双击的第二下不再加一段。 */
export function AddToTimelineButton({ name, onAdd, className }: {
  name: string
  onAdd: () => void
  className?: string
}): JSX.Element {
  const { t } = useTranslation()
  const label = t('timelineEditor.addNamed', { name })
  return (
    <WorkbenchIconButton
      data-add-to-timeline=""
      size="sm"
      iconTier="corner"
      icon={<IconPlus aria-hidden="true" />}
      label={label}
      className={cn(
        'rounded-full bg-nomi-overlay-chip-strong text-nomi-media-ink shadow-nomi-sm',
        'hover:bg-nomi-ink hover:text-nomi-paper',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nomi-paper focus-visible:ring-offset-1 focus-visible:ring-offset-nomi-ink',
        className,
      )}
      draggable={false}
      onClick={(event) => {
        event.stopPropagation()
        if (event.detail <= 1) onAdd()
      }}
    />
  )
}
