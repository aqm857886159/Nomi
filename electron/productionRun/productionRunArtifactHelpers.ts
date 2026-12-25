import fs from 'node:fs'
import path from 'node:path'

import { sanitizeCapabilityErrorText } from '../shared/agentCapabilities/capabilityErrorProjection'
import { buildProductionDeepLink } from './productionDeepLink'
import { safeProjectRelativePath, type ArtifactProjection } from './artifactProjection'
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
  const transition = transitionValue === 'cut' || transitionValue === 'dissolve' || transitionValue === 'fade' || transitionValue === 'match_cut' || transitionValue === 'whip_pan'
    ? { type: transitionValue }
    : transitionValue && typeof transitionValue === 'object' && !Array.isArray(transitionValue)
      ? transitionValue as Record<string, unknown>
      : undefined
  const transitionType = transition && (transition.type === 'cut' || transition.type === 'dissolve' || transition.type === 'fade' || transition.type === 'match_cut' || transition.type === 'whip_pan') ? transition.type : undefined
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

export function writeProjectJson(
  projectRootResolver: (projectId: string) => string | null,
  projectId: string,
  relativePath: string,
  value: unknown,
): void {
  const root = projectRootResolver(projectId)
  if (!root || relativePath.startsWith('/') || relativePath.split(/[\\/]+/).includes('..')) throw new Error('Production project artifact root unavailable')
  const target = path.resolve(root, relativePath)
  const rootWithSep = `${path.resolve(root)}${path.sep}`
  if (target !== path.resolve(root) && !target.startsWith(rootWithSep)) throw new Error('Production artifact path escapes project')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

export function localAssetPath(projectId: string, rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('nomi-local://asset/')) return undefined
  const rest = rawUrl.slice('nomi-local://asset/'.length).split(/[?#]/, 1)[0]
  const segments = rest.split('/').filter(Boolean)
  if (segments.length < 2) return undefined
  try {
    const owner = decodeURIComponent(segments[0])
    const relativePath = segments.slice(1).map((segment) => decodeURIComponent(segment)).join('/')
    if (owner !== projectId || !relativePath || relativePath.split(/[\\/]+/).includes('..') || relativePath.startsWith('/')) return undefined
    return relativePath
  } catch {
    return undefined
  }
}

export function projectRelativePath(
  projectRootResolver: (projectId: string) => string | null,
  projectId: string,
  rawPath: unknown,
  options: { requireFile?: boolean } = {},
): string {
  const relativePath = typeof rawPath === 'string' ? rawPath.trim() : ''
  const root = projectRootResolver(projectId)
  if (!root || !relativePath || relativePath.includes('\0') || relativePath.startsWith('/') || relativePath.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(relativePath) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(relativePath) || relativePath.split(/[\\/]+/).includes('..')) {
    throw new Error('导出必须返回项目目录内的相对路径')
  }
  const target = path.resolve(root, relativePath)
  const rootPath = path.resolve(root)
  const rootWithSep = `${rootPath}${path.sep}`
  if (target !== rootPath && !target.startsWith(rootWithSep)) throw new Error('导出路径不能离开项目目录')
  if (options.requireFile) {
    let stat: fs.Stats
    try { stat = fs.statSync(target) } catch { throw new Error('导出文件不存在') }
    if (!stat.isFile()) throw new Error('导出结果不是文件')
  }
  return relativePath.replace(/\\/g, '/')
}
