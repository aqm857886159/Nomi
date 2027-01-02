import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconExternalLink } from '../../vendor/tablerIcons'
import { DesignButton, IconActionButton, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { ModelSettingsPageSurface } from './ModelSettingsPageSurface'
import { integrationSelfCheckOutcome } from './integrationSelfCheckOutcome'
import {
  comfyPreviousOrigin, comfySelfCheckDecision, comfyVerificationAction, comfyVerificationNotice, comfyVerificationUnavailable,
  isComfyVerificationFinished, isComfyVerificationReady, isComfyVerificationRecovery, isComfyVerificationRunning, matchesVerification,
  type IntegrationVerificationHandoff,
} from './comfyuiVerification'
import type { WorkflowResume } from './modelSettingsNavigation'

export type SelfCheckBackPayload = {
  modelKey?: string
  baseUrl?: string
  requestId: string
  isWorkflow?: boolean
  workflowVendorKey?: string
  resume?: WorkflowResume
}

type Props = {
  handoff: IntegrationVerificationHandoff
  onDone: () => void
  onBack: (payload: SelfCheckBackPayload) => void
}

type ActionButtonsProps = {
  canStart: boolean
  busy: boolean
  backBusy: boolean
  stopping: boolean
  isRunning: boolean
  canStop: boolean
  canViewPrevious: boolean
  previousOrigin: string
  actionLabel: string | null
  confirmRetry: boolean
  recoverOnly: boolean
  secondaryAction: { label: string; confirmRetry: boolean; recoverOnly: boolean } | null
  onStop: () => void
  onStart: (decision: { confirmRetry: boolean; recoverOnly: boolean }) => void
}

function SelfCheckActionButtons({
  canStart, busy, backBusy, stopping, isRunning, canStop, canViewPrevious, previousOrigin,
  actionLabel, confirmRetry, recoverOnly, secondaryAction, onStop, onStart,
}: ActionButtonsProps): JSX.Element {
  const { t } = useTranslation()
  const viewPreviousLabel = t('modelSetup.integrationComfyOpenResults')
  const actionDisabled = !canStart || busy || backBusy
  return (
    <>
      {canViewPrevious && previousOrigin && <IconActionButton
        data-self-check-view-previous
        aria-label={viewPreviousLabel}
        title={viewPreviousLabel}
        icon={<IconExternalLink size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
        onClick={() => window.open(previousOrigin, '_blank', 'noopener')}
      />}
      {isRunning && canStop && <DesignButton
        data-self-check-stop
        size="xs"
        variant="subtle"
        disabled={stopping}
        loading={stopping}
        onClick={onStop}
      >{t('modelSetup.integrationComfyStop')}</DesignButton>}
      {!isRunning && secondaryAction && <DesignButton
        data-self-check-secondary
        size="xs"
        variant="subtle"
        disabled={actionDisabled}
        onClick={() => onStart(secondaryAction)}
      >
        {t(secondaryAction.label)}
      </DesignButton>}
      {!isRunning && actionLabel && <DesignButton
        data-self-check-start
        size="xs"
        variant="filled"
        disabled={actionDisabled}
        loading={busy}
        onClick={() => onStart({ confirmRetry, recoverOnly })}
      >
        {t(actionLabel)}
      </DesignButton>}
    </>
  )
}

/** HTTP 只检查调用格式。ComfyUI 会用测试输入实际试跑，说明和启动按钮必须同时出现。 */
export function IntegrationSelfCheckPanel({ handoff, onDone, onBack }: Props): JSX.Element {
  const { t } = useTranslation()
  const [session, setSession] = React.useState<Record<string, unknown> | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [backBusy, setBackBusy] = React.useState(false)
  const [stopping, setStopping] = React.useState(false)
  const [error, setError] = React.useState('')
  const bridge = getDesktopBridge()
  const checkingRequest = React.useRef(false)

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
        if (!alive) return
        const current = value && typeof value === 'object' ? value as Record<string, unknown> : null
        if (!current || (current.kind === 'comfyui-workflow' && !isComfyVerificationReady(current, handoff)
          && !isComfyVerificationRunning(current, handoff) && !isComfyVerificationRecovery(current, handoff)
          && !(current.stage === 'completed' && isComfyVerificationFinished(current, handoff)))) {
          setSession(null)
          setError(comfyVerificationUnavailable(current?.stage))
          return
        }
        setSession(current)
      })
      .catch(() => {
        if (alive) setError(t('modelSetup.integrationUnavailable'))
      })
    return () => {
      alive = false
      checkingRequest.current = false
    }
  }, [bridge, handoff, t])

  const sessionStage = typeof session?.stage === 'string' ? session.stage : null
  const canStart = Boolean(session && (!sessionStage || sessionStage === 'ready_to_certify'))
  const isWorkflow = session?.kind === 'comfyui-workflow'
  const isRunning = isWorkflow && isComfyVerificationRunning(session, handoff)
  const reasonCode = (session?.blockingReason as { code?: string } | undefined)?.code
  const { label: actionLabel, confirmRetry, canViewPrevious, recoverOnly, secondary: secondaryAction } =
    comfyVerificationAction(reasonCode, sessionStage, isWorkflow, session?.comfyRetryBilling)
  const comfyNotice = isWorkflow ? comfyVerificationNotice(sessionStage, reasonCode, isRunning, session?.previousResultCompleted) : ''

  React.useEffect(() => {
    const get = bridge?.onboarding?.integrationSessionGet
    if (!get || !isWorkflow || (!busy && !isRunning)) return
    let alive = true
    const timer = setInterval(() => {
      void get(handoff.sessionId).then((value) => {
        if (alive && !stopping && (isComfyVerificationRunning(value, handoff)
          || (!busy && (isComfyVerificationFinished(value, handoff) || isComfyVerificationRecovery(value, handoff))))) setSession(value as Record<string, unknown>)
      }).catch(() => undefined)
    }, 1_000)
    return () => { alive = false; clearInterval(timer) }
  }, [bridge, busy, handoff, isRunning, isWorkflow, stopping])

  async function stopSelfCheck() {
    const stop = bridge?.onboarding?.integrationSessionStopComfySelfCheck
    if (!stop || !isRunning || stopping) return
    setStopping(true)
    setError('')
    try {
      const value = await stop(handoff.sessionId)
      if (isComfyVerificationFinished(value, handoff)) setSession(value as Record<string, unknown>)
    } catch {
      setError(t('modelSetup.integrationComfyStopFailed'))
    } finally {
      setStopping(false)
    }
  }

  const startSelfCheck = React.useCallback(async (decision: { confirmRetry: boolean; recoverOnly: boolean }) => {
    const run = bridge?.onboarding?.integrationSessionStartSelfCheck
    if (!run || !session || !canStart || busy || backBusy || checkingRequest.current) return
    checkingRequest.current = true
    setBusy(true)
    setError('')
    try {
      const revision = Number(session.revision)
      if (!Number.isSafeInteger(revision)) throw new Error(t('modelSetup.integrationUnavailable'))
      if (session.kind === 'comfyui-workflow') {
        // ACK and resubmission can reuse the session and revision. Never start a
        // replacement while the drawer is still showing its predecessor.
        const queued = await bridge.onboarding.integrationHandoffList?.()
        if (!checkingRequest.current) return
        if (!queued?.some((entry) => matchesVerification(entry, handoff))) {
          setSession(null)
          setError(t('modelSetup.integrationUnavailable'))
          return
        }
      }
      const projection = await run({ sessionId: handoff.sessionId, expectedRevision: revision,
        ...comfySelfCheckDecision(session.comfyRecoveryToken, decision.confirmRetry, decision.recoverOnly) })
      if (session.kind === 'comfyui-workflow' && (isComfyVerificationReady(projection, handoff) || isComfyVerificationRecovery(projection, handoff))) {
        setSession(projection as Record<string, unknown>)
        return
      }
      if (session.kind === 'comfyui-workflow' && !isComfyVerificationFinished(projection, handoff)) {
        setSession(null)
        setError(t('modelSetup.integrationUnavailable'))
        return
      }
      if (projection && typeof projection === 'object') setSession(projection as Record<string, unknown>)
      if ((projection as { stage?: string } | null)?.stage === 'cancelled') return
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
    } catch (value) {
      setError(session.kind !== 'comfyui-workflow' && value instanceof Error ? value.message : t('modelSetup.integrationSelfCheckFailed'))
    } finally {
      checkingRequest.current = false
      setBusy(false)
    }
  }, [backBusy, bridge, busy, canStart, handoff, onDone, session, t])

  const config =
    session?.config && typeof session.config === 'object' ? (session.config as Record<string, unknown>) : {}
  const selections = Array.isArray(session?.selections) ? (session.selections as Array<Record<string, unknown>>) : []
  const displayName = String(config.name || handoff.display?.name || '')
  const origin = String(config.baseUrl || handoff.display?.origin || '')
  const previousOrigin = comfyPreviousOrigin(origin, session?.previousComfyBaseUrl, reasonCode)
  const models = selections.map((item) => String(item.modelKey || '')).filter(Boolean).join('、')
    || (isWorkflow ? String(config.modelKey || '') : t('modelSetup.integrationPending'))

  async function backToSettings(): Promise<void> {
    if (busy || backBusy) return
    setBackBusy(true)
    setError('')
    try {
      // An already-removed request is safe to leave. A rejected ack can still return on the next poll.
      const ack = await bridge?.onboarding?.integrationHandoffAck?.(handoff.requestId)
      const modelKey = String(config.modelKey || '').trim() || undefined
      const baseUrl = origin.trim() || undefined
      const resume = isWorkflow && !recoverOnly && ack?.ok && isComfyVerificationReady(session, handoff)
        ? {
            sessionId: handoff.sessionId, revision: handoff.revision,
            ...(typeof config.name === 'string' && config.name.trim() ? { name: config.name } : {}),
            ...(config.workflowBinding && typeof config.workflowBinding === 'object'
              ? { binding: config.workflowBinding as WorkflowResume['binding'] } : {}),
          } : undefined
      onBack({
        modelKey, baseUrl, requestId: handoff.requestId,
        ...(isWorkflow ? { isWorkflow, workflowVendorKey: String(config.workflowVendorKey || '').trim() || undefined, resume } : {}),
      })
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
          <SelfCheckActionButtons
            canStart={canStart}
            busy={busy}
            backBusy={backBusy}
            stopping={stopping}
            isRunning={isRunning}
            canStop={Boolean(bridge?.onboarding?.integrationSessionStopComfySelfCheck)}
            canViewPrevious={canViewPrevious}
            previousOrigin={previousOrigin}
            actionLabel={actionLabel}
            confirmRetry={confirmRetry}
            recoverOnly={recoverOnly}
            secondaryAction={secondaryAction}
            onStop={() => void stopSelfCheck()}
            onStart={(decision) => void startSelfCheck(decision)}
          />
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {session && !recoverOnly && actionLabel && <p className="m-0 text-caption leading-4 text-nomi-ink-60">
          {isWorkflow ? t('modelSetup.integrationWorkflowHint') : t('modelSetup.integrationSelfCheckHint')}
        </p>}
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
          {models && <div>
            <span className="font-medium text-nomi-ink">{t('modelSetup.models')}：</span>
            {models}
          </div>}
        </div>
        {session && <div className="flex items-start gap-2 rounded-nomi-sm bg-nomi-ink-05 px-3 py-2 text-caption leading-4 text-nomi-ink-60">
          <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-0.5 shrink-0 text-nomi-warning-ink" aria-hidden="true" />
          <p className="m-0 text-caption leading-4 text-nomi-ink-60">
            {isWorkflow ? t('modelSetup.integrationWorkflowScope') : t('modelSetup.integrationSelfCheckScope')}
          </p>
        </div>}
        {comfyNotice && <p className="m-0 text-caption text-nomi-ink-70" role="status">{comfyNotice}</p>}
        {error ? (
          <div className="text-caption leading-4 text-workbench-danger-ink" role="alert">
            {error}
          </div>
        ) : null}
      </div>
    </ModelSettingsPageSurface>
  )
}
