import { ProjectNotOpenInWindowError } from '../capabilityCore/rendererBridge'
import { laneAssistantFaultOf } from '../shared/agentLane/laneAssistantFault'
import { detectLegacyErrorKind } from '../shared/generationFailureDetect'
import { parseVendorErrorFromMessage } from '../shared/generationFailureWire'
import type { ProductionArtifact, ProductionRun, RunCommand } from './productionRunTypes'

// 这一步只产出首稿。改稿归 requestArtifactRevision，重试不能给首稿另起版本。
export function isPendingScriptAttempt(run: ProductionRun, attempt: ProductionRun): boolean {
  return run.stageId === 'direction' && run.planVersion === attempt.planVersion && run.createdAt === attempt.createdAt
    && run.gates.some(gate => gate.gateId === 'gate-direction-v1' && gate.status === 'approved')
    && !run.artifacts.some(item => item.kind === 'script')
}

function scriptFailureKind(error: unknown): 'disconnected' | 'transient' | 'permanent' {
  const message = error instanceof Error ? error.message : ''
  const flag = error && typeof error === 'object' && 'retryable' in error ? error.retryable : undefined
  const retryable = typeof flag === 'boolean' ? flag : parseVendorErrorFromMessage(message)?.retryable
  if (retryable === false) return 'permanent'
  if (error instanceof ProjectNotOpenInWindowError) return 'disconnected'
  if (error instanceof Error && error.name === 'RendererUnavailableError') return 'disconnected'
  if (/窗口已关|渲染层无响应|(?:renderer|window) (?:closed|unavailable|disconnected)/i.test(message)) return 'disconnected'
  if (laneAssistantFaultOf(message)?.kind === 'stream-cut') return 'transient'
  const kind = detectLegacyErrorKind(message)
  return retryable === true || kind === 'network' || kind === 'server' || kind === 'quota' ? 'transient' : 'permanent'
}

export function scriptRetryDecision(error: unknown, request: { retryRequested: boolean } | undefined) {
  const failure = request ? scriptFailureKind(error) : 'permanent'
  return {
    retryable: failure !== 'permanent',
    retryOnRelease: failure === 'disconnected' && request?.retryRequested === true,
  }
}

export function buildScriptProposal(
  projectId: string,
  runId: string,
  playbook: ProductionRun['playbook'],
  content: string,
  contentHash: string,
  skillEvidence: NonNullable<ProductionArtifact['skillEvidence']>,
  timestamp: string,
) {
  const version = 1
  const artifactId = `artifact-script-v${version}`
  const scriptPath = `.nomi/runs/${runId}/script-v${version}.json`
  const document = {
    schemaVersion: 1, kind: 'script', projectId, runId, artifactId,
    version, source: 'nomi-agent', content, contentHash, createdAt: timestamp,
  }
  const commands: Omit<RunCommand, 'expectedRevision'>[] = [
    {
      commandId: `driver:${runId}:script-proposed:${artifactId}`, type: 'plan.proposed', issuedAt: timestamp,
      payload: { artifacts: [{
        artifactId, stageId: 'script', kind: 'script', status: 'candidate',
        version, source: 'nomi-agent', contentHash, reviewStatus: 'waiting',
        skillEvidence, projectRelativePath: scriptPath, createdAt: timestamp,
      }] },
    },
    {
      commandId: `driver:${runId}:script-skill:${artifactId}`, type: 'skill.evidence', issuedAt: timestamp,
      payload: { skillName: playbook.name, version: playbook.version, artifactId, stageId: 'script', skillEvidence },
    },
  ]
  return { scriptPath, document, commands }
}

export function scriptFailureCommands(
  runId: string, revision: number, stage: Record<string, unknown>, issuedAt: string,
): Omit<RunCommand, 'expectedRevision'>[] {
  return [
    {
      commandId: `driver:${runId}:script-failure:${revision}`, type: 'stage.upsert', issuedAt,
      payload: { stage },
    },
    {
      commandId: `driver:${runId}:script-error:${revision}`, type: 'run.status', issuedAt,
      payload: { status: 'needs_attention', reason: 'failed' },
    },
  ]
}
