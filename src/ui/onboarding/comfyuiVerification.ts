import { z } from 'zod'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DesktopOnboardingBridge, IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import i18n from '../../i18n'
import { COMFY_RECOVERY_REASONS, type ComfyRecoveryReason } from '../../../electron/shared/integrationContract'

export type IntegrationVerificationHandoff = IntegrationHandoff & { target: 'verification' }
export type PreparedComfyVerification = {
  vendorKey: string
  modelKey?: string
  handoff: IntegrationVerificationHandoff
}
export type OpenComfyVerification = (prepared: PreparedComfyVerification) => void

const workflowProjection = z.object({
  kind: z.literal('comfyui-workflow'),
  ownerClientId: z.string().min(1),
  stage: z.string(),
  id: z.string().min(1),
  revision: z.int().positive(),
})

type VerificationTarget = Pick<IntegrationHandoff, 'ownerClientId' | 'sessionId' | 'revision'> & { requestId?: string }

export function comfyVerificationUnavailable(stage?: unknown): string {
  return stage === 'certifying' || stage === 'committing'
    ? i18n.t('modelSetup.integrationWorkflowRunning')
    : i18n.t('modelSetup.integrationUnavailable')
}

const recoveryReason = z.enum(COMFY_RECOVERY_REASONS)
type RecoveryAction = 'start' | 'retrieve' | 'save' | 'confirm' | 'confirm-local' | 'view'
type RecoveryState = { notice: string; action: RecoveryAction; view?: boolean; completedNotice?: string }

function recoveryState(reason: ComfyRecoveryReason): RecoveryState {
  switch (reason) {
    case 'comfy_previous_not_found_local': return { notice: 'integrationComfyLocalNotFound', completedNotice: 'integrationComfyCompletedMissing', action: 'confirm-local', view: true }
    case 'comfy_previous_partner': return { notice: 'integrationComfyPreviousPartner', completedNotice: 'integrationComfyCompletedMissing', action: 'confirm', view: true }
    case 'comfy_previous_unknown': return { notice: 'integrationComfyPreviousUnknown', completedNotice: 'integrationComfyCompletedMissing', action: 'confirm', view: true }
    case 'comfy_certification_recovery_required': return { notice: 'integrationComfyRecoveryRequired', action: 'retrieve', view: true }
    case 'comfy_previous_running': return { notice: 'integrationComfyPreviousRunning', action: 'retrieve', view: true }
    case 'comfy_previous_connection_changed': return { notice: 'integrationComfyPreviousConnectionUnknown', completedNotice: 'integrationComfyPreviousConnectionChanged', action: 'view' }
    case 'comfy_retry_group_pending': return { notice: 'integrationComfyRetryGroupPending', completedNotice: 'integrationComfyCompletedGroupPending', action: 'retrieve', view: true }
    case 'comfy_recovery_receipt_changed': return { notice: 'integrationComfyReceiptChanged', action: 'view' }
    case 'comfy_previous_import_failed': return { notice: 'integrationComfyImportFailed', action: 'save' }
    case 'comfy_previous_result_unavailable': return { notice: 'integrationComfyCompletedMissing', action: 'save', view: true }
    case 'comfy_previous_finished': return { notice: 'integrationComfyPreviousFinished', action: 'start', view: true }
    case 'certification_abandoned_locally': return { notice: 'integrationComfyStoppedWaiting', action: 'view' }
    case 'certification_cancelled': return { notice: 'integrationComfyStopped', action: 'view' }
  }
  const unhandled: never = reason
  return unhandled
}

const actionLabels = {
  start: 'modelSetup.integrationSelfCheckAction',
  retrieve: 'modelSetup.integrationComfyRetrieve',
  save: 'modelSetup.integrationComfySaveAgain',
  confirm: 'modelSetup.integrationComfyConfirmRetry',
  'confirm-local': 'modelSetup.integrationComfyConfirmLocalRetry',
  view: null,
} satisfies Record<RecoveryAction, string | null>

export function comfyVerificationNotice(stage: string | null, reason: string | undefined, running: boolean, previouslyCompleted: unknown): string {
  const parsed = recoveryReason.safeParse(reason)
  if (parsed.success) {
    const { notice, completedNotice } = recoveryState(parsed.data)
    return i18n.t(`modelSetup.${previouslyCompleted === true && completedNotice ? completedNotice : notice}`)
  }
  if (stage === 'completed') return i18n.t('modelSetup.integrationComfyRecovered')
  if (stage === 'cancelled') return i18n.t('modelSetup.integrationComfyStopped')
  if (reason) return i18n.t('modelSetup.integrationUnavailable')
  return running ? i18n.t('modelSetup.integrationWorkflowRunning') : ''
}

export function comfyVerificationAction(reason: string | undefined, stage: string | null, workflow = true) {
  if (!workflow) reason = undefined
  const parsed = recoveryReason.safeParse(reason)
  const state = parsed.success ? recoveryState(parsed.data) : undefined
  const action = state?.action ?? (reason ? 'view' : 'start')
  return {
    label: stage === 'completed' ? null : actionLabels[action],
    confirmRetry: action === 'confirm' || action === 'confirm-local',
    recoverOnly: action === 'retrieve' || action === 'save',
    canViewPrevious: state?.view || action === 'view',
  }
}

export function comfySelfCheckDecision(token: unknown, confirmRetry: boolean, recoverOnly: boolean) {
  if (!confirmRetry && !recoverOnly) return {}
  return { ...(confirmRetry ? { confirmComfyRetry: true } : { recoverComfyOnly: true }),
    ...(typeof token === 'string' ? { comfyRecoveryToken: token } : {}) }
}

export function comfyPreviousOrigin(origin: string, previous: unknown, reason: string | undefined) {
  if (typeof previous === 'string') return previous
  return reason === 'comfy_previous_connection_changed' || reason === 'comfy_recovery_receipt_changed' ? '' : origin.trim()
}

function projectionFor(value: unknown, target: VerificationTarget) {
  const result = workflowProjection.safeParse(value)
  if (!result.success || result.data.id !== target.sessionId || result.data.ownerClientId !== target.ownerClientId) return null
  return result.data
}

export function isComfyVerificationReady(value: unknown, target: VerificationTarget): boolean {
  const current = projectionFor(value, target)
  return current?.stage === 'ready_to_certify' && current.revision === target.revision
}

export function isComfyVerificationRecovery(value: unknown, target: VerificationTarget): boolean {
  const current = projectionFor(value, target)
  const reason = (value as { blockingReason?: { code?: string } } | null)?.blockingReason?.code
  return current?.stage === 'ready_to_certify' && current.revision > target.revision
    && recoveryReason.safeParse(reason).success
}

export function isComfyVerificationRunning(value: unknown, target: VerificationTarget): boolean {
  const current = projectionFor(value, target)
  return (current?.stage === 'certifying' || current?.stage === 'committing') && current.revision > target.revision
}

/** Comfy start waits for certification. Cancellation can win while it runs. */
export function isComfyVerificationFinished(value: unknown, target: VerificationTarget): boolean {
  const current = projectionFor(value, target)
  return (current?.stage === 'completed' || current?.stage === 'failed' || current?.stage === 'cancelled') && current.revision > target.revision
}

export function matchesVerification(entry: IntegrationHandoff, expected: VerificationTarget): entry is IntegrationVerificationHandoff {
  return entry.target === 'verification' && entry.ownerClientId === expected.ownerClientId
    && entry.sessionId === expected.sessionId && entry.revision === expected.revision
    && (expected.requestId === undefined || entry.requestId === expected.requestId)
}

type WorkflowInput = Parameters<NonNullable<DesktopOnboardingBridge['integrationSessionPrepareComfy']>>[0]

/** Preparing persists the request before returning. An acknowledged session can be offered
 * again at the same revision, so keep its actual queue id as well as the workflow identity. */
export async function prepareComfyVerification(input: WorkflowInput): Promise<PreparedComfyVerification> {
  const { integrationSessionPrepareComfy: prepare, integrationHandoffList: list } = getDesktopBridge()?.onboarding ?? {}
  const unavailable = (stage?: unknown) => new Error(comfyVerificationUnavailable(stage))
  if (!prepare || !list) throw unavailable()
  const result = workflowProjection.safeParse(await prepare(input))
  if (!result.success || result.data.ownerClientId !== 'nomi') throw unavailable()
  if (result.data.stage !== 'ready_to_certify') throw unavailable(result.data.stage)
  const { id: sessionId, revision, ownerClientId } = result.data
  const entries: IntegrationHandoff[] = await list()
  const handoff = entries.find((item): item is IntegrationVerificationHandoff =>
    matchesVerification(item, { sessionId, revision, ownerClientId }))
  if (!handoff) throw unavailable()
  return { vendorKey: input.vendorKey, ...(input.modelKey ? { modelKey: input.modelKey } : {}), handoff }
}
