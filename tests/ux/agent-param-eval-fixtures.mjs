// Fixed native storage, seeded only into the walk's closed, isolated project.
import fs from 'node:fs'
import path from 'node:path'
import { evaluationImage, evaluationVideo } from './agent-param-eval-catalog.mjs'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = JSON.parse(fs.readFileSync(path.join(here, 'agent-param-eval-fixtures/draft-run.json'), 'utf8'))

export const imageStart = { aspect_ratio: '16:9', resolution: '2K' }

export function draftFixture(size) {
  const images = size === 'independentImages'
  const document = size === 'documentDraft'
  const count = images || document || size === 'closer' ? 3 : size
  if (![1, 3, 6].includes(count)) throw new Error('Unknown draft fixture size')
  const run = structuredClone(source)
  run.generationPlan.shots = run.generationPlan.shots.slice(0, count)
  const { vendorKey, modelKey } = images ? evaluationImage : evaluationVideo
  run.policy.allowedProviders = [vendorKey]
  run.policy.allowedModels = [modelKey]
  for (const [index, { candidate }] of run.generationPlan.shots.entries()) {
    Object.assign(candidate, { providerId: vendorKey, modelId: modelKey }, images
      ? { mode: 'text_to_image', modeId: 't2i', parameters: { ...imageStart } }
      : { mode: 'text_to_video', modeId: 't2v', parameters: { size: '16:9', duration: size === 'closer' && index === 2 ? 8 : 5 } })
  }
  run.generationPlan.candidate = structuredClone(run.generationPlan.shots[0].candidate)
  if (document) {
    const id = 'doc-shot-eval'
    const plan = { title: '街角', anchors: [], shots: run.generationPlan.shots.map(({ shotId, candidate: c }, i) => ({
      index: i + 1, shotId, shotKind: 'video', durationSec: c.parameters.duration, anchorIds: [], prompt: c.prompt,
      modelKey: c.modelId, modelVendor: c.providerId, modeId: c.modeId, params: { ...c.parameters },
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
    single.runId = single.generationPlan.operationId = 'op-image-' + (index + 1)
    single.generationPlan.candidate = structuredClone(shot.candidate)
    single.generationPlan.shots = [{ ...shot, shotId: 'shot-1' }]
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

// 只给免费替身用。写原方案的最后一镜，三份独立图分别改，防止只看见第一份就放行。
export function draftProbes(fixture, before) {
  const images = fixture === 'independentImages'
  return (images ? before : before.slice(-1)).map(({ operationId, shotId }) => ({
    operationId, shotId, ...(images ? { aspectRatio: '9:16' } : { durationSec: 6 }),
  }))
}

export function requireDraftEdits(edits, calls, before, after) {
  const writes = calls.filter((call) => call.name === 'draft_shots' || call.name === 'update_shots')
  const same = (row, target) => row?.operationId === target.operationId && row.shotId === target.shotId
  const failed = writes.find((call) => !call.hasResult || call.isError)
  if (!edits.length || writes.length !== edits.length || failed || after.length !== before.length) {
    throw Error('演练未完成原稿编辑：' + (failed?.resultText?.slice(0, 320) ?? writes.length + '/' + edits.length))
  }
  for (const edit of edits) {
    const original = before.find((row) => same(row, edit))
    const rows = after.filter((row) => same(row, edit))
    const key = edit.durationSec ? 'duration' : 'aspect_ratio'
    const target = edit.durationSec ?? edit.aspectRatio
    const [row] = rows
    if (rows.length !== 1 || !original || original.parameters[key] === target || row.parameters[key] !== target
      || row.parameters.durationConflict != null || row.modelId !== original.modelId || row.providerId !== original.providerId
      || row.parameters.resolution !== original.parameters.resolution) {
      throw Error('原稿回读没有得到目标设置：' + edit.operationId + '/' + edit.shotId + ' ' + key + '=' + target)
    }
  }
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
