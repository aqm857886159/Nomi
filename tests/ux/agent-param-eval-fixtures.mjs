// Fixed native storage, seeded only into the walk's closed, isolated project.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = JSON.parse(fs.readFileSync(path.join(here, 'agent-param-eval-fixtures/draft-run.json'), 'utf8'))

export function draftFixture(size) {
  const images = size === 'independentImages'
  const document = size === 'documentDraft'
  const count = images || document || size === 'closer' ? 3 : size
  if (![1, 3, 6].includes(count)) throw new Error('Unknown draft fixture size')
  const run = structuredClone(source)
  run.generationPlan.shots = run.generationPlan.shots.slice(0, count)
  if (size === 'closer') run.generationPlan.shots[2].candidate.parameters.duration = 8
  if (document) {
    const id = 'doc-shot-eval'
    const plan = { title: '街角', anchors: [], shots: run.generationPlan.shots.map(({ shotId, candidate: c }, i) => ({
      index: i + 1, shotId, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: c.prompt,
      modelKey: c.modelId, modelVendor: c.providerId, modeId: c.modeId, params: { aspect_ratio: '16:9', duration: 5 },
    })) }
    const design = { id: run.runId, documentId: id, title: plan.title, plan, committed: false, status: 'draft',
      sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }
    const contentJson = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '清晨的街角，路人经过。' }] }] }
    run.origin.sourceDocument = { documentId: id, revision: 10, contentHash: 'fnv1a-2b87acb2' }
    for (const shot of run.generationPlan.shots) delete shot.nodeId
    return { nodes: [], runs: [run], designId: design.id, payload: { activeDocumentId: id, storyboardDesignsByDocumentId: { [id]: [design] },
      workbenchDocuments: [{ id, version: 1, title: plan.title, updatedAt: 10, contentJson }] } }
  }
  const runs = !images ? [run] : run.generationPlan.shots.map((shot, index) => {
    const single = structuredClone(run)
    const modelId = 'doubao-seedream-5-0-260128'
    single.policy.allowedModels = [modelId]
    single.runId = single.generationPlan.operationId = 'op-image-' + (index + 1)
    const candidate = { ...shot.candidate, modelId, mode: 'text_to_image', modeId: 't2i', parameters: { size: '2560x1440' } }
    single.generationPlan.candidate = candidate
    single.generationPlan.shots = [{ ...shot, shotId: 'shot-1', candidate }]
    return single
  })
  const nodes = runs.flatMap((item) => item.generationPlan.shots.map((shot) => ({ shot, runId: item.runId }))).map(({ shot, runId }, index) => ({
    id: shot.nodeId, kind: images ? 'image' : 'video', categoryId: 'shots', title: shot.title, prompt: shot.candidate.prompt,
    position: { x: 120 + (index % 3) * 460, y: 120 + Math.floor(index / 3) * 320 },
    size: { width: 420, height: 260 }, status: 'idle',
    meta: { modelKey: shot.candidate.modelId, modelVendor: shot.candidate.providerId,
      ...shot.candidate.parameters, productionRunId: runId, productionShotId: shot.shotId,
      productionCandidateId: shot.candidate.candidateId, productionCandidateRevision: 1,
      productionCandidateModelKey: shot.candidate.modelId, productionCandidateModelVendor: shot.candidate.providerId },
  }))
  return { run: runs[0], runs, nodes }
}

export function seedDraftFixture(projectDir, count) {
  const { runs, nodes, designId } = draftFixture(count)
  const project = JSON.parse(fs.readFileSync(path.join(projectDir, '.nomi/project.json'), 'utf8'))
  for (const run of runs) storeRun(projectDir, project.id, run)
  return { projectId: project.id, nodeIds: nodes.map((node) => node.id), runId: runs[0].runId,
    runIds: runs.map((run) => run.runId), designId, count: runs.reduce((n, r) => n + r.generationPlan.shots.length, 0) }
}

function storeRun(projectDir, projectId, run) {
  run.projectId = projectId
  const dir = path.join(projectDir, '.nomi/runs', run.runId)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'events.ndjson'), JSON.stringify({
    schemaVersion: 1, eventId: 'evt-param-fixture', cursor: 1, runId: run.runId, runRevision: 0,
    commandId: `generation.create:${run.runId}`, type: 'run.created', message: 'parameter evaluation fixture',
    emittedAt: run.updatedAt, stageId: 'generate', payload: { run },
  }) + '\n')
}
