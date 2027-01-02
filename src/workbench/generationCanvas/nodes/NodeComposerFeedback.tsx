import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design'
import type { ReferenceImportRetry } from './useNodeMentionSource'

export function NodeComposerFeedback({ message, retry }: { message: string; retry?: ReferenceImportRetry }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-2 px-2 py-1 text-caption text-nomi-ink-60">
      <p role="status" className="m-0 min-w-0 [overflow-wrap:anywhere]">
        {retry?.fileName ? <bdi>{retry.fileName} · </bdi> : null}
        {message}
      </p>
      {retry ? (
        <WorkbenchButton variant="text" size="sm" className="nodrag shrink-0" onClick={retry.run}>
          {t('common.retry')}
        </WorkbenchButton>
      ) : null}
    </div>
  )
}
