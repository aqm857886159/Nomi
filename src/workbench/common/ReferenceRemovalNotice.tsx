// 「这张参考图用不了」的那一行话和一颗键。分镜行、画布卡和别的入口共用这一个；
// 删哪张参考、哪个 @、分镜里的计划，归各入口自己的 onRemove。
import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design'

export type ReferenceRemovalNoticeProps = {
  /** 已经点了名的那句话。 */
  message: string
  onRemove: () => void
  disabled?: boolean
}

export function ReferenceRemovalNotice({ message, onRemove, disabled }: ReferenceRemovalNoticeProps): JSX.Element {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {/* 名字不截断：窄处这句话折行。 */}
      <span className="min-w-0 text-caption text-workbench-danger-ink [overflow-wrap:anywhere]">{message}</span>
      <WorkbenchButton size="xs" className="nodrag nopan shrink-0" disabled={disabled} onClick={onRemove}>
        {t('generationCommon.referenceRemoval.remove')}
      </WorkbenchButton>
    </div>
  )
}
