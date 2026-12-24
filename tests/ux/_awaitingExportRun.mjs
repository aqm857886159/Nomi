// 一个走到「粗剪看过了，等创作者点头导出」的多镜制作。只写事件流，快照由仓库自己重建，不在这里抄校验和的算法。
import fs from 'node:fs'
import path from 'node:path'
import { uiText } from './full-walk/invariants.mjs'

export const EXPORT_GATE_ID = 'gate-export-v1'

/** @param {{ projectDir: string, projectId: string, runId: string, shots: number }} input */
export function writeAwaitingExportRun({ projectDir, projectId, runId, shots }) {
  const at = new Date().toISOString()
  const candidate = (index) => ({
    candidateId: `cand-shot-${index}`, revision: 1, moduleId: 'generation.single-shot', providerId: 'apimart',
    modelId: 'video-model', mode: 'image-to-video', prompt: `shot ${index}`, parameters: {}, references: [],
  })
  const run = {
    schemaVersion: 1,
    runId,
    projectId,
    revision: 0,
    status: 'awaiting_export',
    stageId: 'export',
    playbook: { name: 'generation.single-shot', version: '1.0.0' },
    origin: { host: 'nomi' },
    policy: { trustedHosts: ['nomi'], allowedProviders: ['apimart'], allowedModels: ['video-model'], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
    budget: { currency: 'CNY', authorized: 0, reserved: 0, actual: 0, unsettled: 0 },
    planVersion: 1,
    snapshotCursor: 1,
    stages: [{ stageId: 'export', title: 'Export', status: 'pending', order: 1 }],
    gates: [{
      gateId: EXPORT_GATE_ID, scope: 'export', status: 'waiting', planHash: 'a'.repeat(64), jobIds: [],
      title: uiText('en', 'generationCommon.production.gate.exportTitle'), summary: uiText('en', 'generationCommon.production.gate.exportSummary'),
      createdAt: at, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }],
    jobs: [],
    artifacts: [],
    generationPlan: {
      operationId: runId, state: 'submitted', presentations: [], candidate: candidate(1),
      shots: Array.from({ length: shots }, (_, index) => ({ shotId: `shot-${index + 1}`, candidate: candidate(index + 1), updatedAt: at })),
      updatedAt: at,
    },
    createdAt: at,
    updatedAt: at,
  }
  const dir = path.join(projectDir, '.nomi', 'runs', runId)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'events.ndjson'), `${JSON.stringify({
    schemaVersion: 1, eventId: `evt-${runId}`, cursor: 1, runId, runRevision: 0, commandId: `create:${runId}`,
    type: 'run.created', message: 'generation.single-shot', emittedAt: at, payload: { run },
  })}\n`, 'utf8')
}
