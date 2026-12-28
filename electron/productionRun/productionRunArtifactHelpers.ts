import crypto from 'node:crypto'

import { isTimelineTransitionType } from '../shared/timeline/transitionTypes'
import { sanitizeCapabilityErrorText } from '../shared/agentCapabilities/capabilityErrorProjection'
import { buildProductionDeepLink } from './productionDeepLink'
import { safeProjectRelativePath, type ArtifactProjection } from './artifactProjection'
import { isCanvasPreviewState } from '../shared/canvas/canvasMediaPreview'
import type { ProductionArtifact, ProductionRun } from './productionRunTypes'

export type ScriptProvenance = {
  artifactId?: string
  version?: number
  hash?: string
}

function textField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

export function provenanceFromRecord(value: unknown, fallbackArtifactId?: string, artifactKind?: ProductionArtifact['kind']): ScriptProvenance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const raw = value as Record<string, unknown>
  const kind = artifactKind || (raw.kind === 'storyboard' || raw.kind === 'script' ? raw.kind : undefined)
  const isStoryboard = kind === 'storyboard'
  const plan = raw.plan && typeof raw.plan === 'object' && !Array.isArray(raw.plan) ? raw.plan as Record<string, unknown> : undefined
  const source = raw.sourceScript && typeof raw.sourceScript === 'object' && !Array.isArray(raw.sourceScript)
    ? raw.sourceScript as Record<string, unknown>
    : undefined
  const artifactId = textField(raw.sourceScriptArtifactId)
    ?? textField(plan?.sourceScriptArtifactId)
    ?? textField(source?.artifactId)
    ?? textField(raw.sourceArtifactId)
    ?? fallbackArtifactId
  const version = positiveInteger(raw.sourceScriptVersion)
    ?? positiveInteger(plan?.sourceScriptVersion)
    ?? positiveInteger(source?.version)
    ?? positiveInteger(raw.sourceVersion)
    ?? (isStoryboard ? undefined : positiveInteger(raw.version))
  const hash = textField(raw.sourceScriptHash)
    ?? textField(raw.scriptHash)
    ?? textField(plan?.sourceScriptHash)
    ?? textField(source?.hash)
    ?? textField(raw.sourceContentHash)
    ?? textField(raw.sourceHash)
    ?? (isStoryboard ? undefined : textField(raw.hash))
    ?? (isStoryboard ? undefined : textField(raw.contentHash))
    ?? (isStoryboard ? undefined : textField(raw.planHash))
  return { ...(artifactId ? { artifactId } : {}), ...(version ? { version } : {}), ...(hash ? { hash } : {}) }
}

export function provenanceFromPayload(payload: Record<string, unknown>): ScriptProvenance {
  const source = payload.sourceScript && typeof payload.sourceScript === 'object' && !Array.isArray(payload.sourceScript)
    ? payload.sourceScript as Record<string, unknown>
    : undefined
  const artifactId = textField(payload.sourceScriptArtifactId) ?? textField(source?.artifactId)
  const version = positiveInteger(payload.sourceScriptVersion) ?? positiveInteger(source?.version)
  const hash = textField(payload.sourceScriptHash) ?? textField(source?.hash)
  return {
    ...(artifactId ? { artifactId } : {}),
    ...(version ? { version } : {}),
    ...(hash ? { hash } : {}),
  }
}

export function sameProvenance(left: ScriptProvenance, right: ScriptProvenance): boolean {
  return left.artifactId === right.artifactId
    && left.version === right.version
    && left.hash === right.hash
}

export function completeProvenance(value: ScriptProvenance): value is Required<ScriptProvenance> {
  return Boolean(value.artifactId && value.version && value.hash)
}

export function storyboardMetadata(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const metadata: Record<string, unknown> = {}
  const shotId = textField(raw.shotId)
  const ffDesc = textField(raw.ffDesc)
  const motionDesc = textField(raw.motionDesc)
  const subtitle = textField(raw.subtitle)
  const dialogue = textField(raw.dialogue)
  const lfDesc = textField(raw.lfDesc)
  const variationType = raw.variationType === 'large' || raw.variationType === 'medium' || raw.variationType === 'small' ? raw.variationType : undefined
  const camIdx = typeof raw.camIdx === 'number' && Number.isInteger(raw.camIdx) && raw.camIdx >= 0 ? raw.camIdx : undefined
  if (shotId) metadata.shotId = shotId
  if (ffDesc) metadata.ffDesc = ffDesc
  if (motionDesc) metadata.motionDesc = motionDesc
  if (subtitle) metadata.subtitle = subtitle
  if (dialogue) metadata.dialogue = dialogue
  if (lfDesc) metadata.lfDesc = lfDesc
  if (variationType) metadata.variationType = variationType
  if (camIdx !== undefined) metadata.camIdx = camIdx
  if (raw.continuity !== undefined && (typeof raw.continuity === 'string' || typeof raw.continuity === 'number' || (typeof raw.continuity === 'object' && raw.continuity !== null && !Array.isArray(raw.continuity)))) metadata.continuity = raw.continuity
  const transitionValue = raw.transition
  const transition = isTimelineTransitionType(transitionValue)
    ? { type: transitionValue }
    : transitionValue && typeof transitionValue === 'object' && !Array.isArray(transitionValue)
      ? transitionValue as Record<string, unknown>
      : undefined
  const transitionType = transition && isTimelineTransitionType(transition.type) ? transition.type : undefined
  const durationFrames = transition && typeof transition.durationFrames === 'number' && Number.isInteger(transition.durationFrames) && transition.durationFrames > 0 ? transition.durationFrames : undefined
  if (transitionType) metadata.transition = { type: transitionType, ...(durationFrames ? { durationFrames } : {}) }
  return Object.keys(metadata).length ? metadata : undefined
}

export function metadataProjection(run: ProductionRun, artifact: ProductionArtifact): Omit<ArtifactProjection, 'preview'> {
  const artifactPath = safeProjectRelativePath(artifact.projectRelativePath)
  return {
    artifactId: artifact.artifactId,
    runId: run.runId,
    projectId: run.projectId,
    stageId: artifact.stageId,
    ...(artifact.jobId ? { jobId: artifact.jobId } : {}),
    kind: artifact.kind,
    status: artifact.status,
    ...(artifact.version !== undefined ? { version: artifact.version } : {}),
    ...(artifact.source ? { source: artifact.source } : {}),
    ...(artifact.parentArtifactId ? { parentArtifactId: artifact.parentArtifactId } : {}),
    ...(artifact.retryCount !== undefined ? { retryCount: artifact.retryCount } : {}),
    ...(artifact.retryReason ? { retryReason: sanitizeCapabilityErrorText(artifact.retryReason, 500) } : {}),
    ...(artifact.contentHash ? { contentHash: artifact.contentHash } : {}),
    ...(artifact.sourceArtifactId ? { sourceArtifactId: artifact.sourceArtifactId } : {}),
    ...(artifact.sourceVersion !== undefined ? { sourceVersion: artifact.sourceVersion } : {}),
    ...(artifact.sourceContentHash ? { sourceContentHash: artifact.sourceContentHash } : {}),
    ...(artifact.sourceHash ? { sourceHash: artifact.sourceHash } : {}),
    ...(artifact.sourceScriptArtifactId ? { sourceScriptArtifactId: artifact.sourceScriptArtifactId } : {}),
    ...(artifact.sourceScriptVersion !== undefined ? { sourceScriptVersion: artifact.sourceScriptVersion } : {}),
    ...(artifact.sourceScriptHash ? { sourceScriptHash: artifact.sourceScriptHash } : {}),
    ...(artifact.reviewStatus ? { reviewStatus: artifact.reviewStatus } : {}),
    ...(artifact.skillEvidence ? { skillEvidence: artifact.skillEvidence } : {}),
    createdAt: artifact.createdAt,
    ...(artifact.adoptedAt ? { adoptedAt: artifact.adoptedAt } : {}),
    // 预览铸不出来（文件缺失/无项目根）时走这条，路径照样外发——本机 agent 仍能按它去找文件。同一把校验尺子。
    ...(artifactPath ? { projectRelativePath: artifactPath } : {}),
    nomiUri: `nomi://project/${encodeURIComponent(run.projectId)}/run/${encodeURIComponent(run.runId)}/artifact/${encodeURIComponent(artifact.artifactId)}`,
    openInNomi: buildProductionDeepLink(run.projectId, run.runId, artifact.artifactId),
  }
}

export function buildPlanAttachPayload(input: {
  runId: string
  current: ProductionRun
  artifactId: string
  artifact: ProductionArtifact
  source: ScriptProvenance
  bindings: unknown
  planHash?: unknown
}) {
  const { runId, current, artifactId, artifact, source } = input
  const bindings = Array.isArray(input.bindings) ? input.bindings : []
  const jobs = bindings.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid storyboard binding ${index}`)
    const binding = value as Record<string, unknown>
    const nodeId = typeof binding.nodeId === 'string' ? binding.nodeId.trim() : ''
    const provider = typeof binding.provider === 'string' ? binding.provider.trim() : ''
    const model = typeof binding.model === 'string' ? binding.model.trim() : ''
    const stageId = typeof binding.stageId === 'string' && binding.stageId.trim() ? binding.stageId.trim() : 'generate'
    if (!nodeId || !provider || !model) throw new Error('Every production shot must have a provider and model before approval')
    const metadata = storyboardMetadata(binding.metadata ?? binding)
    return {
      jobId: `job:${runId}:${nodeId}`,
      stageId,
      status: 'authorization_required' as const,
      attempt: 0,
      provider,
      model,
      idempotencyKey: `production:${runId}:${nodeId}`,
      nodeId,
      ...(source.artifactId ? { sourceScriptArtifactId: source.artifactId } : {}),
      ...(source.version ? { sourceScriptVersion: source.version } : {}),
      ...(source.hash ? { sourceScriptHash: source.hash } : {}),
      ...(metadata ? { metadata } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
  })
  const maxSpend = current.policy.maxSpend
  const gate = {
    gateId: `gate-contract-v${current.planVersion}`,
    scope: 'budget_envelope' as const,
    status: 'waiting' as const,
    planHash: typeof input.planHash === 'string'
      ? input.planHash
      : crypto.createHash('sha256').update(JSON.stringify(input.bindings)).digest('hex'),
    jobIds: jobs.map((job) => job.jobId),
    title: 'Approve production contract and budget',
    summary: 'Review shots, models, and the hard spend limit before Nomi submits any paid generation.',
    artifactId,
    artifactVersion: artifact.version || 1,
    contract: {
      specs: { durationSeconds: current.brief?.durationSeconds, shotCount: jobs.length },
      claims: (current.brief?.sellingPoints || []).map((text, index) => ({ text, evidenceIds: [`brief-${index + 1}`] })),
      evidence: (current.brief?.sellingPoints || []).map((label, index) => ({ evidenceId: `brief-${index + 1}`, label })),
      // 取**本 run 的** playbook 名（W4：此前硬编码 'brand.promo'——换任何 playbook 都会在合同里谎报技能名）。
      skills: [{ name: current.playbook.name, version: current.playbook.version }],
      ...(maxSpend !== null ? { estimatedCost: { currency: current.budget.currency, minimum: 0, maximum: maxSpend } } : {}),
    },
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  }
  return { artifactId, jobs, gate }
}

/** 对账找回来的一份产物（两种供应商接法的公共形状）。 */
export type ReconciledAsset = { type?: string; url?: string; thumbnailUrl?: string | null; previewState?: string; durationSeconds?: number; lastFrame?: { url: string | null } }

/** 这份产物账上的种类和媒体事实：预览两栏、时长、视频附带的尾帧（不在本地就记「没给」）。 */
export function reconciledMediaFields(asset: ReconciledAsset, relativePath: string, localPath: (rawUrl: unknown) => string | undefined) {
  const thumbnailRelativePath = localPath(asset.thumbnailUrl)
  const kind: ProductionArtifact['kind'] = asset.type === 'video' ? 'video' : asset.type === 'audio' ? 'audio' : 'image'
  return {
    kind,
    projectRelativePath: relativePath,
    ...(thumbnailRelativePath && thumbnailRelativePath !== relativePath ? { thumbnailRelativePath } : {}),
    ...(isCanvasPreviewState(asset.previewState) ? { previewState: asset.previewState } : {}),
    ...(asset.durationSeconds ? { durationSeconds: asset.durationSeconds } : {}),
    ...(asset.lastFrame ? { lastFrame: { projectRelativePath: localPath(asset.lastFrame.url) ?? null } } : {}),
  }
}
