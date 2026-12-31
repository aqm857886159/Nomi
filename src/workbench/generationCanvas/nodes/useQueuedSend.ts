import { useTranslation } from 'react-i18next'
import { jumpQueuedNode, useQueuedSendState } from '../runner/queueJump'
import type { InlineSendConfig } from './InlineParameterBar'

/** 发送钮遇上排队中的那张卡时换成什么样。画布、分镜表都经 InlineParameterBar 走到这里。 */
export function useQueuedSend(send: InlineSendConfig | undefined): InlineSendConfig | undefined {
  const { t } = useTranslation()
  const nodeId = send?.queue?.nodeId
  const state = useQueuedSendState(nodeId)
  if (!send || !nodeId || !state) return send
  if (state === 'send') return { ...send, busy: false, busyLabel: undefined }
  const plain = { ...send, cost: undefined, labelCost: undefined, lowBalance: undefined, attrs: { ...send.attrs, 'data-queue-jump': state } }
  if (state === 'wait') {
    const queued = t('generationCommon.observability.progress.queued')
    return { ...plain, label: send.label ?? queued, busy: true, busyLabel: queued, disabled: false }
  }
  const label = send.queue?.shot ? t('generationCommon.queueJump.shot') : t('generationCommon.queueJump.card')
  const hint = t('generationCommon.queueJump.hint')
  return {
    ...plain, label, busy: false, busyLabel: undefined, disabled: false, title: hint, ariaLabel: `${label}。${hint}`,
    onClick: (event) => { event.stopPropagation(); jumpQueuedNode(nodeId) },
  }
}
