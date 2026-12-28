import React from 'react'
import { useTranslation } from 'react-i18next'
import { V4ErrorBar } from './v4/AgentPanelV4Receipt'

type Failure = Pick<React.ComponentProps<typeof V4ErrorBar>, 'raw' | 'identity'> & { localizedReason: string }

/** 输入框上面那几句「没成」：引用没放进来的一句，这一轮没成的一条。都没有就什么也不占。 */
export function ResidentPanelNotices({ referenceError, failure, disconnected, onAction, onDismiss, onFeedback }: {
  referenceError: string | null | undefined
  failure: Failure | null | undefined
  /** 是连接断了：按钮写「重新连接」，也收不起来。 */
  disconnected: boolean
  onAction: () => void
  onDismiss: () => void
  onFeedback: React.ComponentProps<typeof V4ErrorBar>['onFeedback']
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1.5">
      {referenceError ? (
        <div role="alert" className="rounded-nomi-sm border border-nomi-danger-edge bg-nomi-danger-soft px-3 py-1.5 text-caption text-nomi-danger-ink">
          {referenceError}
        </div>
      ) : null}
      {failure ? (
        <div role="alert" data-agent-error="true">
          <V4ErrorBar
            reason={failure.localizedReason}
            localizedReason={failure.localizedReason}
            raw={failure.raw}
            identity={failure.identity}
            action={t(disconnected ? 'agentPanelV4.reconnect' : 'agentPanelV4.retry')}
            onAction={onAction}
            onDismiss={disconnected ? undefined : onDismiss}
            onFeedback={onFeedback}
          />
        </div>
      ) : null}
    </div>
  )
}
