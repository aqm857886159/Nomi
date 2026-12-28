import React, { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design/actions'
import { openModelSettingsHome } from '../../../ui/onboarding/apimartConnectRoute'
import { isContinuation } from '../../creation/aiRewrite/rewriteSession'
import { SurfaceFailure } from '../../observability/ErrorDetailsDisclosure'
import type { NodePromptAssist } from './nodePromptRewrite'

/** 帮写和翻译没成的时候，框下面的一行话。成了就什么都没有。 */
export function NodePromptAssistNotice({ assist: { session, controller } }: { assist: NodePromptAssist }) {
  const { t } = useTranslation()
  if (!session || (session.status !== 'failed' && session.status !== 'stale')) return null
  const failed = (reason: string) => t(isContinuation(session) ? 'generationCommon.optimizer.failed' : 'creationAi.rewrite.failed', { reason })
  const [why, body]: [string, ReactNode] = session.status === 'stale' ? ['stale', t('generationCommon.optimizer.stale')]
    : session.failureCode === 'no-text-model' ? ['no-text-model', <>
      {t('creationAi.rewrite.noTextModel')}
      <WorkbenchButton variant="text" size="sm" className="ml-2 shrink-0" onClick={() => openModelSettingsHome()}>{t('creationAi.noTextModel.settings')}</WorkbenchButton>
    </>]
      : session.failureCode === 'unchanged' ? ['unchanged', t('creationAi.rewrite.unchanged')]
        : ['failed', session.failureRaw ? <SurfaceFailure surface="rewrite" raw={session.failureRaw} title={failed} /> : failed(session.failure ?? '')]
  return (
    <div role={session.status === 'stale' || session.failureCode === 'unchanged' ? 'status' : 'alert'} data-board="write.notice" data-notice={why} className="flex shrink-0 items-center gap-2 text-caption text-nomi-ink-60">
      <div className="min-w-0 flex-1">{body}</div>
      <WorkbenchIconButton size="sm" iconTier="corner" className="shrink-0" label={t('common.close')} icon={<IconX aria-hidden />} onClick={() => controller?.discard()} />
    </div>
  )
}
