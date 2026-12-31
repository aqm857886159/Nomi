import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle } from '../../vendor/tablerIcons'
import { DesignButton, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { ModelSettingsPageSurface } from './ModelSettingsPageSurface'
import { integrationSelfCheckOutcome } from './integrationSelfCheckOutcome'

export type IntegrationVerificationHandoff = {
  requestId: string
  target: 'verification'
  sessionId: string
  revision: number
  ownerClientId: string
  display?: { name?: string; origin?: string; authType?: string; runId?: string }
}

export type SelfCheckBackPayload = { modelKey?: string; baseUrl?: string; requestId: string }

type Props = {
  handoff: IntegrationVerificationHandoff
  onDone: () => void
  onBack: (payload: SelfCheckBackPayload) => void
}

/** 模型页的「开始自检」那一屏。自检是一次**不花钱**的检查（密钥能不能用、模型清单拉不拉得到、
 * 调用方式全不全），所以这里没有报价、没有挑战、没有收据——只是让用户知道要检查什么，
 * 并亲手按下开始。钱的闸只有一处：画布每次提交时的报价卡。 */
export function IntegrationSelfCheckPanel({ handoff, onDone, onBack }: Props): JSX.Element {
  const { t } = useTranslation()
  const [session, setSession] = React.useState<Record<string, unknown> | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [backBusy, setBackBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const bridge = getDesktopBridge()

  React.useEffect(() => {
    let alive = true
    const get = bridge?.onboarding?.integrationSessionGet
    if (!get) {
      setError(t('modelSetup.integrationUnavailable'))
      return () => {
        alive = false
      }
    }
    void get(handoff.sessionId)
      .then((value) => {
        if (alive && value && typeof value === 'object') setSession(value as Record<string, unknown>)
      })
      .catch(() => {
        if (alive) setError(t('modelSetup.integrationUnavailable'))
      })
    return () => {
      alive = false
    }
  }, [bridge, handoff.sessionId, t])

  const sessionStage = typeof session?.stage === 'string' ? session.stage : null
  const [awaitingResult, setAwaitingResult] = React.useState(false)
  const canStart = !awaitingResult && Boolean(session && (!sessionStage || sessionStage === 'ready_to_certify'))

  const startSelfCheck = React.useCallback(async () => {
    const run = bridge?.onboarding?.integrationSessionStartSelfCheck
    if (!run || !session || !canStart || busy || backBusy) return
    setBusy(true)
    setError('')
    try {
      const revision = Number(session.revision)
      if (!Number.isSafeInteger(revision)) {
        setError(t('modelSetup.integrationUnavailable'))
        return
      }
      const projection = await run({ sessionId: handoff.sessionId, expectedRevision: revision })
      if (projection && typeof projection === 'object') setSession(projection as Record<string, unknown>)
      // 主进程已经把失败原因如实写回来了；不看返回值就 onDone = 弹层默默关掉、
      // 用户回到「还没有接入生成模型」而毫不知情（真机矩阵 §BUG-2 的后半段）。
      const outcome = integrationSelfCheckOutcome(projection)
      if (!outcome.done) {
        setError(
          outcome.reasonCode
            ? t('modelSetup.integrationFailedWithReason', { code: outcome.reasonCode })
            : t('modelSetup.integrationFailed'),
        )
        return
      }
      await bridge.onboarding.integrationHandoffAck?.(handoff.requestId)
      onDone()
    } catch {
      // A rejected IPC request does not establish that the backend never received the check.
      setAwaitingResult(true)
      setError(t('modelSetup.integrationSelfCheckUnknown'))
    } finally {
      setBusy(false)
    }
  }, [backBusy, bridge, busy, canStart, handoff, onDone, session, t])

  const config =
    session?.config && typeof session.config === 'object' ? (session.config as Record<string, unknown>) : {}
  const selections = Array.isArray(session?.selections) ? (session.selections as Array<Record<string, unknown>>) : []
  const displayName = String(config.name || handoff.display?.name || '')
  const origin = String(config.baseUrl || handoff.display?.origin || '')

  async function backToSettings(): Promise<void> {
    if (busy || backBusy) return
    setBackBusy(true)
    setError('')
    try {
      // An already-removed request is safe to leave. A rejected ack can still return on the next poll.
      await bridge?.onboarding?.integrationHandoffAck?.(handoff.requestId)
      const modelKey = String(config.modelKey || '').trim() || undefined
      const baseUrl = origin.trim() || undefined
      onBack({ modelKey, baseUrl, requestId: handoff.requestId })
    } catch {
      setError(t('modelSetup.integrationSelfCheckBackFailed'))
    } finally {
      setBackBusy(false)
    }
  }

  return (
    <ModelSettingsPageSurface
      page="selfCheck"
      title={<h2 className="m-0 text-body font-semibold text-nomi-ink">{t('modelSetup.integrationSelfCheckTitle')}</h2>}
      backLabel={t('modelSetup.integrationSelfCheckBack')}
      onBack={() => void backToSettings()}
      backDisabled={busy || backBusy}
      footer={
        <div className="flex justify-end gap-2">
          <DesignButton
            data-self-check-back
            size="xs"
            variant={canStart ? 'subtle' : 'filled'}
            disabled={busy || backBusy}
            loading={backBusy}
            onClick={() => void backToSettings()}
          >
            {t('modelSetup.integrationSelfCheckBack')}
          </DesignButton>
          <DesignButton
            data-self-check-start
            size="xs"
            variant="filled"
            disabled={!canStart || busy || backBusy}
            loading={busy}
            onClick={() => void startSelfCheck()}
          >
            {t('modelSetup.integrationSelfCheckAction')}
          </DesignButton>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 text-caption leading-4 text-nomi-ink-60">{t('modelSetup.integrationSelfCheckHint')}</p>
        <div className="flex flex-col gap-2 rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05/40 px-3 py-3 text-caption text-nomi-ink-60">
          {displayName ? (
            <div>
              <span className="font-medium text-nomi-ink">{t('modelSetup.vendorName')}：</span>
              {displayName}
            </div>
          ) : null}
          {origin ? (
            <div className="break-all">
              <span className="font-medium text-nomi-ink">{t('modelSetup.baseUrl')}：</span>
              {origin}
            </div>
          ) : null}
          <div>
            <span className="font-medium text-nomi-ink">{t('modelSetup.models')}：</span>
            {selections
              .map((item) => String(item.modelKey || ''))
              .filter(Boolean)
              .join('、') || t('modelSetup.integrationPending')}
          </div>
        </div>
        <div className="flex items-start gap-2 rounded-nomi-sm bg-nomi-ink-05 px-3 py-2 text-caption leading-4 text-nomi-ink-60">
          <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-0.5 shrink-0 text-nomi-warning-ink" aria-hidden="true" />
          <p className="m-0 text-caption leading-4 text-nomi-ink-60">{t('modelSetup.integrationSelfCheckScope')}</p>
        </div>
        {error ? (
          <div className="text-caption leading-4 text-workbench-danger-ink" role="alert">
            {error}
          </div>
        ) : null}
      </div>
    </ModelSettingsPageSurface>
  )
}
