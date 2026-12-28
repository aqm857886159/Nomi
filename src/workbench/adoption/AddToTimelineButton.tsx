import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design'

/** 卡片本身只预览和拖动。「加入」另占一个焦点，双击的第二下不再加一段。 */
export function AddToTimelineButton({ name, onAdd, className }: {
  name: string
  onAdd: () => void
  className?: string
}): JSX.Element {
  const { t } = useTranslation()
  const label = t('timelineEditor.addNamed', { name })
  return (
    <WorkbenchButton
      data-add-to-timeline=""
      size="xs"
      className={className}
      aria-label={label}
      title={label}
      draggable={false}
      onClick={(event) => { if (event.detail <= 1) onAdd() }}
    >
      {t('timelineEditor.addToCut')}
    </WorkbenchButton>
  )
}
