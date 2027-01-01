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

function projectionFor(value: unknown, target: VerificationTarget) {
  const result = workflowProjection.safeParse(value)
  if (!result.success || result.data.id !== target.sessionId || result.data.ownerClientId !== target.ownerClientId) return null
  return result.data
}

export function isComfyVerificationReady(value: unknown, target: VerificationTarget): boolean {
  const current = projectionFor(value, target)
  return current?.stage === 'ready_to_certify' && current.revision === target.revision
}

/** Comfy start waits for certification. Cancellation can win while it runs. */
export function isComfyVerificationFinished(value: unknown, target: VerificationTarget): boolean {
  const current = projectionFor(value, target)
  return (current?.stage === 'completed' || current?.stage === 'failed') && current.revision > target.revision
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
