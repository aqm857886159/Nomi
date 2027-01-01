import { z } from 'zod'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DesktopOnboardingBridge, IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import i18n from '../../i18n'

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

export function comfyVerificationNotice(stage: string | null, reason: string | undefined, running: boolean): string {
  switch (reason) {
    case 'comfy_previous_partner': return i18n.t('modelSetup.integrationComfyPreviousPartner')
    case 'comfy_certification_recovery_required': return i18n.t('modelSetup.integrationComfyRecoveryRequired')
    case 'comfy_previous_unknown': return i18n.t('modelSetup.integrationComfyPreviousUnknown')
    case 'comfy_previous_running': return i18n.t('modelSetup.integrationComfyPreviousRunning')
    case 'comfy_previous_connection_changed': return i18n.t('modelSetup.integrationComfyPreviousConnectionChanged')
    case 'comfy_recovery_receipt_changed': return i18n.t('modelSetup.integrationComfyReceiptChanged')
    case 'comfy_previous_import_failed': return i18n.t('modelSetup.integrationComfyImportFailed')
    case 'comfy_previous_finished': return i18n.t('modelSetup.integrationComfyPreviousFinished')
  }
  if (stage === 'completed') return i18n.t('modelSetup.integrationComfyRecovered')
  if (stage === 'cancelled') {
    return i18n.t(reason === 'certification_abandoned_locally'
      ? 'modelSetup.integrationComfyStoppedWaiting' : 'modelSetup.integrationComfyStopped')
  }
  return running ? i18n.t('modelSetup.integrationWorkflowRunning') : ''
}

export function comfyVerificationAction(reason: string | undefined, stage: string | null) {
  const confirmRetry = reason === 'comfy_previous_unknown' || reason === 'comfy_previous_partner'
  const recoverOnly = ['comfy_previous_import_failed', 'comfy_previous_running', 'comfy_certification_recovery_required'].includes(reason ?? '')
  const viewOnly = ['comfy_previous_finished', 'comfy_previous_connection_changed', 'comfy_recovery_receipt_changed'].includes(reason ?? '')
  const label = viewOnly || stage === 'completed' ? null
    : confirmRetry ? 'modelSetup.integrationComfyConfirmRetry'
    : reason === 'comfy_previous_import_failed' ? 'modelSetup.integrationComfySaveAgain'
    : recoverOnly ? 'modelSetup.integrationComfyRetrieve'
    : 'modelSetup.integrationSelfCheckAction'
  return { label, confirmRetry, recoverOnly, canViewPrevious: confirmRetry || viewOnly || reason === 'comfy_certification_recovery_required' }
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
    && ['comfy_certification_recovery_required', 'comfy_previous_import_failed', 'comfy_previous_running',
      'comfy_previous_connection_changed', 'comfy_recovery_receipt_changed'].includes(reason ?? '')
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
