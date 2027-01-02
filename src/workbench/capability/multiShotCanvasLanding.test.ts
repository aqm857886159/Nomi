import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { attachShotResult, materializeShots, type MaterializeShotsPayload } from './multiShotCanvasLanding'
import { buildMaterializeShotsPayload } from '../../../electron/productionRun/multiShotCanvasLanding'
import type { ProductionArtifact, ProductionJob, ProductionRun } from '../../../electron/productionRun/productionRunTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { resetClientIdRegistry } from '../generationCanvas/agent/clientIdRegistry'
import * as modelLookup from '../generationCanvas/agent/availableModels'
import * as projectPersistence from '../project/workbenchProjectSession'
import * as canvasTools from '../generationCanvas/agent/applyCanvasToolCall'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../workbenchStore'
import { deriveNodeRowExec, deriveStoryboardBatch, isShotRowCompleted } from '../creation/storyboard/exec/storyboardRowStatus'
import { planCanvasGenerationScope } from '../generationCanvas/runner/generationScopeFacts'

// P4 S5 — attach-shot-result 的运行时断言（result.url 必须 nomi-local://）+ 节点已删静默跳过。

function shotNode(id: string): GenerationCanvasNode {
  return { id, kind: 'video', title: id, position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots' }
}

describe('materializeShots preserves the reading viewport on existing content', () => {
  const materializationOperationId = 'canvas-landing:viewport'
  const runId = 'viewport-run'
  const shots = [1, 2, 3].map(index => ({
    shotId: `shot-${index}`, kind: 'image' as const, prompt: `原提示词 ${index}`,
    candidate: { candidateId: `candidate-${index}`, revision: 1 },
  }))
  const land = (items = shots) => materializeShots({ materializationOperationId, runId, shots: items })

  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    useWorkbenchStore.setState({ canvasFitNonce: 0, canvasFitCategoryId: null, activeCategoryId: 'shots' })
  })

  it('补镜只加一个新节点和它的引用，旧镜原位，原连线和重放都保持', async () => {
    const anchor = { shotId: 'anchor-1', role: 'anchor' as const, anchorKind: 'character' as const, prompt: '纸船船长' }
    const clip = (index: number) => ({ shotId: 'shot-' + index, kind: 'video' as const, anchorIds: [anchor.shotId],
      prompt: '过桥 ' + index, candidate: { candidateId: 'candidate-' + index, revision: 1 } })
    const initial = [anchor, clip(1), clip(2)]
    const show = (items: typeof initial) => materializeShots({ materializationOperationId, runId, shots: items })
    const first = await show(initial)
    const before = useGenerationCanvasStore.getState()
    const positions = before.nodes.map(({ id, position }) => ({ id, position: { ...position } }))
    expect(first.anchorEdges).toHaveLength(2)
    const appended = [...initial, clip(3)]
    const second = await show(appended)
    expect(second.createdNodeIds).toHaveLength(1)
    expect(second.bindings.slice(0, 3)).toEqual(first.bindings)
    const after = useGenerationCanvasStore.getState()
    expect(after.nodes).toEqual(expect.arrayContaining(positions.map((row) => expect.objectContaining(row))))
    expect(after.edges).toEqual(expect.arrayContaining(before.edges))
    expect(second.anchorEdges).toContainEqual({ source: first.bindings[0].nodeId, target: second.createdNodeIds[0] })
    const replay = await show(appended)
    expect(replay.createdNodeIds).toEqual([])
    expect(replay.bindings).toEqual(second.bindings)
    expect(useGenerationCanvasStore.getState().edges).toEqual(after.edges)
  })

  it('rebinds only shot 2 without requesting fit or changing node selection or active category', async () => {
    const initial = await land()
    const store = useGenerationCanvasStore.getState()
    const secondId = initial.bindings[1].nodeId
    store.selectNode(secondId)
    // A background projection must not navigate out of a category the user opened.
    useWorkbenchStore.setState({ activeCategoryId: 'cast' })
    const beforeFit = useWorkbenchStore.getState().canvasFitNonce
    const beforeSelection = [...useGenerationCanvasStore.getState().selectedNodeIds]
    const result = await land(shots.map((shot, index) => index === 1
      ? { ...shot, prompt: '逆光下的侧脸', candidate: { ...shot.candidate, revision: 2 } } : shot))

    expect(result.createdNodeIds).toEqual([])
    expect(result.bindings.map(binding => binding.nodeId)).toEqual(initial.bindings.map(binding => binding.nodeId))
    const after = useGenerationCanvasStore.getState()
    expect(initial.bindings.map(binding => after.nodes.find(node => node.id === binding.nodeId)?.prompt))
      .toEqual(['原提示词 1', '逆光下的侧脸', '原提示词 3'])
    expect(after.selectedNodeIds).toEqual(beforeSelection)
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(beforeFit)
    expect(useWorkbenchStore.getState().activeCategoryId).toBe('cast')
  })

  it.each(['replay', 'result'] as const)('%s on existing shots does not issue a navigation request', async mode => {
    const initial = await land()
    const beforeFit = useWorkbenchStore.getState().canvasFitNonce
    const items = mode === 'result' ? shots.map(shot => ({ ...shot, results: [{
      id: `result-${shot.shotId}`, type: 'image' as const, url: `nomi-local://test/${shot.shotId}.png`, createdAt: 1,
    }] })) : shots
    await land(items)
    if (mode === 'result') {
      expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === initial.bindings[0].nodeId)?.result?.url)
        .toBe('nomi-local://test/shot-1.png')
    }
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(beforeFit)
  })

  // 2026-09-25 用户：「付费卡点击之后画布就闪动一下，然后我就找不到那个镜头生成去哪里了」。落地（新建镜头、组、
  // 分镜表，单镜变多镜）一律不请求适应、不切分类；屏外的新东西由画布边缘提示指路。
  it('reported case: paid-card landing creates nodes and group (no shot table) without moving the viewport', async () => {
    const activeBefore = useWorkbenchStore.getState().activeCategoryId
    const result = await land()
    expect(result.createdNodeIds).toHaveLength(3)
    expect(result.groupId).toBeTruthy()
    expect(useGenerationCanvasStore.getState().nodes.some(node => node.kind === 'shot_table')).toBe(false)
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(0)
    expect(useWorkbenchStore.getState().activeCategoryId).toBe(activeBefore)
  })

  it('untitled shots are numbered for the user, never titled with their internal candidate id', async () => {
    const internal = ['cand-op-4f2a9c1e-7b3d-4e8a-9c21-0d5e6f7a8b9c', 'cand-op-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d']
    const result = await materializeShots({ materializationOperationId, runId, shots: internal.map(shotId => ({ shotId, kind: 'video' as const, prompt: '雨夜街口', title: '  ' })) })
    const titles = result.bindings.map(binding => useGenerationCanvasStore.getState().nodes.find(node => node.id === binding.nodeId)?.title)
    expect(titles).toEqual(['镜头 1', '镜头 2'])
  })

  it('class: adding a group or growing a single shot into a multi-shot plan never requests a fit', async () => {
    await land(shots.slice(0, 1))
    const next = await land()
    expect(next.createdNodeIds).toHaveLength(2)
    useGenerationCanvasStore.setState({ groups: [] })
    const regrouped = await land()
    expect(regrouped.groupId).toBeTruthy()
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(0)
  })
})

describe('attachShotResult', () => {
  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shotNode('node-1')], edges: [], groups: [] })
  })

  it('本地 url（nomi-local://）→ 回填成功，节点拿到 result', () => {
    const outcome = attachShotResult({
      nodeId: 'node-1',
      result: { id: 'production-job-s1', type: 'video', url: 'nomi-local://production-preview/p/r/a/x.mp4?preview=t', createdAt: 1 },
    })
    expect(outcome).toEqual({ attached: true, nodeId: 'node-1' })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-1')?.result?.url).toContain('nomi-local://')
  })

  it('非本地 url（https CDN）→ **当场抛**（R17 运行时断言，grep 棘轮抓不住）', () => {
    expect(() => attachShotResult({
      nodeId: 'node-1',
      result: { id: 'r', type: 'video', url: 'https://cdn.example.com/x.mp4', createdAt: 1 },
    })).toThrow(/nomi-local/)
    // 断言拦下 → 节点不该被写入脏 url。
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'node-1')?.result).toBeUndefined()
  })

  it('节点已删（整批撤销）→ 静默跳过（返回 skipped:node-removed），不抛', () => {
    const outcome = attachShotResult({
      nodeId: 'node-gone',
      result: { id: 'r', type: 'video', url: 'nomi-local://x', createdAt: 1 },
    })
    expect(outcome).toEqual({ skipped: 'node-removed' })
  })

  it('无 result → skipped:no-result', () => {
    expect(attachShotResult({ nodeId: 'node-1' })).toEqual({ skipped: 'no-result' })
  })

  it('文本结果（无 url）→ 放行（不强制本地协议）', () => {
    const outcome = attachShotResult({
      nodeId: 'node-1',
      result: { id: 'r', type: 'text', text: '一段字', createdAt: 1 } as never,
    })
    expect(outcome).toEqual({ attached: true, nodeId: 'node-1' })
  })
})

describe('materializeShots undo transaction', () => {
  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })

  it('removes every materialized node and its group with one undo', async () => {
    const operationId = 'canvas-landing:unit-undo'
    const result = await materializeShots({
      materializationOperationId: operationId,
      planName: '一批镜头',
      shots: [
        { shotId: 'anchor-1', role: 'anchor', kind: 'image' },
        { shotId: 'shot-1', role: 'shot', kind: 'video' },
        { shotId: 'shot-2', role: 'shot', kind: 'video' },
        { shotId: 'shot-3', role: 'shot', kind: 'video' },
      ],
    })

    expect(result.createdNodeIds).toHaveLength(4)
    expect(result.groupId).toBeTruthy()
    expect(useGenerationCanvasStore.getState().canUndo).toBe(true)

    // Real generation cards normalize model/archetype/aspect metadata after mount.
    // Those lifecycle writes belong to the materialization step and must not split Undo.
    for (const nodeId of result.createdNodeIds) {
      useGenerationCanvasStore.getState().updateNode(nodeId, {
        meta: {
          ...(useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)?.meta || {}),
          modelKey: 'auto-selected-model',
          modelVendor: 'auto-selected-provider',
          aspect_ratio: '16:9',
        },
      }, { history: false })
    }

    const shotNodeId = result.bindings.find((binding) => binding.shotId === 'shot-1')?.nodeId
    expect(shotNodeId).toBeTruthy()
    attachShotResult({
      nodeId: shotNodeId,
      result: { id: 'shot-1-result', type: 'video', url: 'nomi-local://shot-1.mp4', createdAt: 1 },
    })

    useGenerationCanvasStore.getState().undo()
    const afterUndo = useGenerationCanvasStore.getState()
    // 一次撤销撤整批：没出片的节点和分组全拿掉。已回填结果的那一镜是付费落地，撤销不拿走它
    // （协调会话 10-07 定 B，docs/plan/2026-10-07-undo-keeps-landed-results.md）——节点留下、摘掉被撤分组的标记。
    const remaining = afterUndo.nodes.filter((node) => node.meta?.materializationOperationId === operationId)
    expect(remaining.map((node) => node.id)).toEqual([shotNodeId])
    expect(remaining[0].result?.id).toBe('shot-1-result')
    expect(remaining[0].groupId).toBeUndefined()
    expect(afterUndo.groups.filter((group) => group.materializationOperationId === operationId)).toEqual([])
  })
})

// 2026-10-08 用户：「我们经常莫名其妙生成分镜表，这个可以删掉吧」。制作流程落地只落节点和分组，不再顺手造分镜表。
describe('production landing never creates a shot table', () => {
  const runId = 'run-table-1'
  const operationId = `canvas-landing:${runId}`
  const shots = [
    { shotId: 'shot-1', role: 'shot' as const, kind: 'image' as const, prompt: '一' },
    { shotId: 'shot-2', role: 'shot' as const, kind: 'image' as const, prompt: '二' },
  ]
  const tables = () => useGenerationCanvasStore.getState().nodes.filter((node) => node.kind === 'shot_table')

  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })

  it('landing N>=2 shots yields shot nodes and a group, no shot_table', async () => {
    const result = await materializeShots({ materializationOperationId: operationId, runId, planName: '旧书店', shots })
    expect(result.createdNodeIds).toHaveLength(2)
    expect(result.groupId).toBeTruthy()
    expect(tables()).toHaveLength(0)
  })

  it('an old project production table is left alone by replay (not duplicated, not removed)', async () => {
    await materializeShots({ materializationOperationId: operationId, runId, planName: '旧书店', shots })
    useGenerationCanvasStore.getState().addNode({ kind: 'shot_table', meta: { shotTable: { schemaVersion: 1, source: { kind: 'production', runId, materializationOperationId: operationId }, columnSetId: 'production', view: { selectedRowIds: [], density: 'auto' }, revision: 0, updatedAt: '2026-09-18T00:00:00.000Z' } } })
    await materializeShots({ materializationOperationId: operationId, runId, planName: '旧书店', shots })
    expect(tables()).toHaveLength(1)
    useGenerationCanvasStore.getState().deleteNode(tables()[0].id)
    expect(tables()).toHaveLength(0)
  })
})

it('document reconciliation only updates existing nodes and cannot recreate deleted structure', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  await materializeShots({ runId: 'run', materializationOperationId: 'canvas-landing:run', existingOnly: true,
    shots: [{ shotId: 'a', prompt: 'A' }, { shotId: 'b', prompt: 'B' }] })
  expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  expect(useGenerationCanvasStore.getState().groups).toEqual([])
})


// S1-5：Run 里记了 detached 的镜，主进程把它投成「只动已有节点」。节点真不在 → 一个都不建（撤销事实优先）；
// 节点还在（误报 / 删了又撤回）→ 落图、回报绑定，让主进程把 detached 记录纠正回来。
it('reported case (S1-5): a shot the Run believes detached lands its result on the node that is still on the canvas', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const op = 'canvas-landing:s15'
  const first = await materializeShots({ runId: 's15', materializationOperationId: op,
    shots: [{ shotId: 'shot-1', kind: 'image', prompt: '渔港清晨', generation: { state: 'running', runRecordId: 'production-job-1', startedAt: 1 } }] })
  const nodeId = first.bindings[0].nodeId
  const result = { id: 'production-job-1', type: 'image' as const, url: 'nomi-local://asset/p/shot-1.jpg', createdAt: 2 }

  const healed = await materializeShots({ runId: 's15', materializationOperationId: op,
    shots: [{ shotId: 'shot-1', kind: 'image', prompt: '渔港清晨', existingOnly: true, results: [result], runRecordId: 'production-job-1' }] })

  expect(healed.bindings).toEqual([expect.objectContaining({ shotId: 'shot-1', nodeId })])
  const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)!
  expect(node.result?.url).toBe('nomi-local://asset/p/shot-1.jpg')
  expect(node.status).toBe('success')
})

it('class: an existing-only shot whose node really is gone is never recreated, while its live siblings still land', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const landed = await materializeShots({ runId: 'mixed', materializationOperationId: 'canvas-landing:mixed',
    shots: [{ shotId: 'gone', kind: 'image', prompt: 'G', existingOnly: true }, { shotId: 'live', kind: 'image', prompt: 'L' }] })
  expect(landed.bindings.map((binding) => binding.shotId)).toEqual(['live'])
  expect(useGenerationCanvasStore.getState().nodes.map((node) => node.prompt)).toEqual(['L'])
})


let landingProject: ProjectSessionTestHarness
beforeEach(async () => { landingProject = createProjectSessionTestHarness(); await landingProject.open('project-a') })
afterEach(() => { vi.restoreAllMocks(); landingProject.dispose() })

function pauseLanding() {
  let resume!: () => void
  let enter!: () => void
  const waiting = new Promise<void>(resolve => { resume = resolve })
  const entered = new Promise<void>(resolve => { enter = resolve })
  return { entered, resume, wait: async () => { enter(); await waiting } }
}

it.each(['same', 'switch', 'reopen'] as const)('model-await landing keeps the captured project lifetime: %s', async change => {
  const operation = 'landing-project-lease'
  const makeNodes = (prompt: string) => [1, 2].map(index => ({ ...shotNode(`shared-${index}`), prompt,
    meta: { materializationOperationId: operation, materializationClientId: `shot-${index}`, productionCandidateRevision: 1 } }))
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: makeNodes('project-a'), edges: [], groups: [] })
  const paused = pauseLanding()
  vi.spyOn(modelLookup, 'listAvailableModelsForAgent').mockImplementation(async () => { await paused.wait(); return [] })
  const landing = materializeShots({ projectId: 'project-a', materializationOperationId: operation,
    shots: [1, 2].map(index => ({ shotId: `shot-${index}`, prompt: 'new-author-text',
      candidate: { candidateId: `candidate-${index}`, revision: 2, modelKey: 'model' },
      results: [{ id: `result-${index}`, type: 'video' as const, url: 'nomi-local://fixture/result.mp4', createdAt: 1 }] })) })
  await paused.entered
  if (change !== 'same') {
    await landingProject.open('project-b')
    if (change === 'reopen') await landingProject.open('project-a')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: makeNodes('new-project-sentinel'), edges: [], groups: [] })
  }
  paused.resume()
  if (change === 'same') {
    await expect(landing).resolves.toMatchObject({ bindings: expect.any(Array) })
    expect(useGenerationCanvasStore.getState().nodes.map(node => node.prompt)).toEqual(['new-author-text', 'new-author-text'])
  } else {
    await expect(landing).rejects.toThrow()
    const canvas = useGenerationCanvasStore.getState()
    expect(canvas.nodes.map(node => node.prompt)).toEqual(['new-project-sentinel', 'new-project-sentinel'])
    expect(canvas.nodes.every(node => !node.result)).toBe(true)
    expect(canvas.groups).toEqual([])
  }
})

it('project switch after node creation cannot add the old group table or result to the new canvas', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const paused = pauseLanding()
  const original = canvasTools.applyCanvasToolCall
  vi.spyOn(canvasTools, 'applyCanvasToolCall').mockImplementation(async (...args) => {
    const result = await original(...args)
    await paused.wait()
    return result
  })
  const landing = materializeShots({ projectId: 'project-a', runId: 'run-a', materializationOperationId: 'landing-creation-lease',
    shots: [{ shotId: 'shot-1', kind: 'image' }, { shotId: 'shot-2', kind: 'image' }] })
  await paused.entered
  expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
  await landingProject.open('project-b')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shotNode('new-project-sentinel')], edges: [], groups: [] })
  paused.resume()
  await expect(landing).rejects.toThrow()
  expect(useGenerationCanvasStore.getState().nodes.map(node => node.id)).toEqual(['new-project-sentinel'])
  expect(useGenerationCanvasStore.getState().groups).toEqual([])
})


it('does not publish stale node bindings when project changes during captured persistence', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const paused = pauseLanding()
  vi.spyOn(projectPersistence, 'persistActiveWorkbenchProjectNow').mockImplementation(async () => { await paused.wait(); return null })
  const landing = materializeShots({ projectId: 'project-a', materializationOperationId: 'landing-persist-lease',
    shots: [{ shotId: 'shot-1', kind: 'image' }] })
  await paused.entered
  expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
  await landingProject.open('project-b')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shotNode('new-project-sentinel')], edges: [], groups: [] })
  paused.resume()
  await expect(landing).rejects.toThrow()
  expect(useGenerationCanvasStore.getState().nodes.map(node => node.id)).toEqual(['new-project-sentinel'])
})

// S1-5 加载时对账：主进程一提交「打开了这个项目」就发补齐落地，可这个窗口要等提交的回执到了才认下这个项目——
// 落地请求先到，以前当场报 storyboard_project_unavailable（主进程只记一条 warn），打开项目的对账从来没落成过。
it('reported case (S1-5): the open-project reconcile that arrives before this window adopted the project waits and lands', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const op = 'canvas-landing:s15-open'
  const first = await materializeShots({ projectId: 'project-a', runId: 's15-open', materializationOperationId: op,
    shots: [{ shotId: 'shot-1', kind: 'image', prompt: '渔港清晨', generation: { state: 'running', runRecordId: 'production-job-1', startedAt: 1 } }] })
  const nodeId = first.bindings[0].nodeId
  landingProject.close() // 回到项目库 → 再打开：画布已从磁盘装好，主进程已提交，这个窗口还没认下回执

  const landing = materializeShots({ projectId: 'project-a', runId: 's15-open', materializationOperationId: op,
    shots: [{ shotId: 'shot-1', kind: 'image', existingOnly: true, results: [{ id: 'production-job-1', type: 'image', url: 'nomi-local://asset/p/s15.jpg', createdAt: 2 }] }] })
  await landingProject.open('project-a')

  await expect(landing).resolves.toMatchObject({ bindings: [expect.objectContaining({ shotId: 'shot-1', nodeId })] })
  expect(useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)?.result?.url).toBe('nomi-local://asset/p/s15.jpg')
})

it('class: a landing addressed to one project never lands on another project the window adopts instead', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shotNode('b-sentinel')], edges: [], groups: [] })
  landingProject.close()
  const landing = materializeShots({ projectId: 'project-a', materializationOperationId: 'canvas-landing:wrong', shots: [{ shotId: 'shot-1', kind: 'image' }] })
  await landingProject.open('project-b')
  await expect(landing).rejects.toThrow('storyboard_project_changed')
  expect(useGenerationCanvasStore.getState().nodes.map((node) => node.id)).toEqual(['b-sentinel'])
})

it('rejects an explicitly different project and an unavailable project before any canvas write', async () => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shotNode('entry-sentinel')], edges: [], groups: [] })
  const payload = { projectId: 'project-b', materializationOperationId: 'landing-entry-lease', shots: [{ shotId: 'shot-1', kind: 'image' as const }] }
  await expect(materializeShots(payload)).rejects.toThrow('storyboard_project_changed')
  landingProject.close()
  await expect(materializeShots({ ...payload, projectId: undefined })).rejects.toThrow('storyboard_project_unavailable')
  expect(useGenerationCanvasStore.getState().nodes.map(node => node.id)).toEqual(['entry-sentinel'])
})

// 2026-09-25：制作的「生成中 / 失败 / 结果」写进节点自己的运行记录——与普通生成同一份状态，
// 于是同一个 NodeGeneratingOverlay / NodeErrorReport 画它（以前另画一套「整卡模糊 + N 字标」、另判一份真相）。
describe('materializeShots writes each shot\'s run state into the node itself', () => {
  const materializationOperationId = 'canvas-landing:run-state'
  const runId = 'run-state'
  const base = { shotId: 'shot-1', role: 'shot' as const, kind: 'video' as const, prompt: '巨龙攻击村子' }
  const land = (shot: Record<string, unknown> = {}, existingOnly = false) =>
    materializeShots({ materializationOperationId, runId, existingOnly, shots: [{ ...base, ...shot }] })
  const node = (id: string) => useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === id)!
  const running = { state: 'running' as const, runRecordId: 'production-job-1', startedAt: 1_000 }

  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })

  it('受理后 → 节点 running（普通生成的等待画面据此出现）；出片 → success + 结果，同一条运行记录收尾', async () => {
    const { bindings } = await land({ generation: running })
    const id = bindings[0].nodeId
    expect(node(id).status).toBe('running')
    expect(node(id).runs?.[0]).toMatchObject({ id: 'production-job-1', status: 'running' })

    await land({ results: [{ id: 'production-job-1', type: 'video', url: 'nomi-local://asset/p/v.mp4', createdAt: 2_000 }], mediaDimensions: { width: 1920, height: 1080 } }, true)
    expect(node(id).status).toBe('success')
    expect(node(id).result?.url).toBe('nomi-local://asset/p/v.mp4')
    expect(node(id).meta).toMatchObject({ videoWidth: 1920, videoHeight: 1080, videoAspectRatio: 16 / 9 })
    expect(node(id).runs?.[0]).toMatchObject({ id: 'production-job-1', status: 'success' })
    expect(node(id).runs).toHaveLength(1)
  })

  it('失败 → 节点 error（普通生成的失败卡）；用户关掉失败卡之后，下一次跟随不把它重新弹出来', async () => {
    const { bindings } = await land({ generation: running })
    const id = bindings[0].nodeId
    await land({ generation: { state: 'failed', runRecordId: 'production-job-1', startedAt: 1_000, message: '供应商拒绝了这次生成' } }, true)
    expect(node(id).status).toBe('error')
    expect(node(id).error).toBe('供应商拒绝了这次生成')
    useGenerationCanvasStore.getState().dismissNodeError(id)
    await land({ generation: { state: 'failed', runRecordId: 'production-job-1', startedAt: 1_000, message: '供应商拒绝了这次生成' } }, true)
    expect(node(id).status).toBe('idle')
  })

  // #975 V-975：已经生成、结果没能取回的镜，分镜表曾写「生成失败」，旁边「生成全部 1 个」一点就是再付一次钱。
  it('已生成、取回失败 → 节点「可找回」：分镜表行是 recoverable、不进批量，「生成全部」不算它；重新取回后同一条记录回到进行中', async () => {
    const { bindings } = await land({ generation: running })
    const id = bindings[0].nodeId
    const message = 'NOMI_ERR::output-retrieval-failed:: The provider finished this shot, but Nomi could not retrieve the result: Generated media validation failed (unknown_bytes)'
    await land({ generation: { state: 'recoverable', runRecordId: 'production-job-1', startedAt: 1_000, message } }, true)
    expect(node(id).status).toBe('recoverable')
    expect(node(id).runs?.[0]).toMatchObject({ id: 'production-job-1', status: 'recoverable' })

    const exec = deriveNodeRowExec(node(id))
    expect(exec.status).toBe('recoverable')
    const batch = deriveStoryboardBatch([{ shot: { id: 'shot-1' } as never, exec }])
    expect(batch.runnable).toHaveLength(0)
    expect(batch.excluded.recoverable).toBe(1)
    const canvas = useGenerationCanvasStore.getState()
    expect(planCanvasGenerationScope('group', canvas.nodes.map((candidate) => candidate.id), canvas, { runs: {} }).members).not.toContain(id)

    // 「重新取回」：主进程把这一镜放回轮询 → 跟随投影 running → 同一条记录翻回进行中，不另挂一条。
    await land({ generation: running }, true)
    expect(node(id).status).toBe('running')
    expect(node(id).runs).toHaveLength(1)
  })

  it('不在跑了（排队 / 已停）→ 只收掉本制作挂上的「生成中」；用户自己在节点上跑的那一次不动', async () => {
    const { bindings } = await land({ generation: running })
    const id = bindings[0].nodeId
    await land({ generation: { state: 'ended' } }, true)
    expect(node(id).status).toBe('idle')

    useGenerationCanvasStore.getState().appendNodeRun(id, { id: 'user-run', status: 'running' })
    await land({ generation: { state: 'ended' } }, true)
    await land({ generation: running }, true)
    expect(node(id).status).toBe('running')
    expect(node(id).runs?.[0].id).toBe('user-run')
  })

  it('同一份产物只回填一次：用户切回别的版本之后，下一次跟随不把制作那一版硬塞回当前结果', async () => {
    const result = { id: 'production-job-1', type: 'video' as const, url: 'nomi-local://asset/p/v.mp4', createdAt: 2_000 }
    const { bindings } = await land({ results: [result] })
    const id = bindings[0].nodeId
    useGenerationCanvasStore.getState().addNodeResult(id, { id: 'manual-2', type: 'video', url: 'nomi-local://asset/p/v2.mp4', createdAt: 3_000 })
    await land({ results: [result] }, true)
    expect(node(id).result?.id).toBe('manual-2')
  })

  it('重开项目时幽灵转圈被收成 cancelled；补齐说这一次任务还在跑 → 照常续上「生成中」', async () => {
    const { bindings } = await land({ generation: running })
    const id = bindings[0].nodeId
    useGenerationCanvasStore.getState().setNodeStatus(id, 'idle') // = 重开项目时的收敛（running → cancelled）
    await land({ generation: running }, true)
    expect(node(id).status).toBe('running')
  })
})

describe('materializeShots · cross-kind stamp isolation (#160)', () => {
  const runId = 'run-kind-switch'
  const materializationOperationId = `canvas-landing:${runId}`

  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })

  it('same Run and shotId landing image then retrying video never reuses or overwrites the image node', async () => {
    const imageResult = { id: 'production-job-img', type: 'image' as const, url: 'nomi-local://asset/p/still.png', createdAt: 1_000 }
    const first = await materializeShots({
      materializationOperationId,
      runId,
      shots: [{ shotId: 'shot-1', role: 'shot', kind: 'image', prompt: '雨夜街口静帧', results: [imageResult], runRecordId: 'production-job-img' }],
    })
    const imageNodeId = first.bindings[0].nodeId
    const imageBefore = structuredClone(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === imageNodeId)!)
    expect(imageBefore.kind).toBe('image')
    expect(imageBefore.result?.url).toBe('nomi-local://asset/p/still.png')

    const retryFailed = await materializeShots({
      materializationOperationId,
      runId,
      shots: [{
        shotId: 'shot-1', role: 'shot', kind: 'video', prompt: '雨夜街口动态',
        generation: { state: 'failed', runRecordId: 'production-job-vid-1', startedAt: 2_000, message: 'video provider error' },
      }],
    })
    const videoNodeId = retryFailed.bindings[0].nodeId
    expect(videoNodeId).not.toBe(imageNodeId)
    expect(retryFailed.createdNodeIds).toEqual([videoNodeId])

    const afterFailNodes = useGenerationCanvasStore.getState().nodes
    expect(afterFailNodes).toHaveLength(2)
    expect(afterFailNodes.find((candidate) => candidate.id === imageNodeId)).toEqual(imageBefore)
    const videoAfterFail = afterFailNodes.find((candidate) => candidate.id === videoNodeId)!
    expect(videoAfterFail.kind).toBe('video')
    expect(videoAfterFail.status).toBe('error')
    expect(videoAfterFail.error).toBe('video provider error')

    const videoResult = { id: 'production-job-vid-2', type: 'video' as const, url: 'nomi-local://asset/p/clip.mp4', createdAt: 3_000 }
    const retrySucceeded = await materializeShots({
      materializationOperationId,
      runId,
      shots: [{ shotId: 'shot-1', role: 'shot', kind: 'video', prompt: '雨夜街口动态', results: [videoResult], runRecordId: 'production-job-vid-2' }],
    })
    expect(retrySucceeded.createdNodeIds).toEqual([])
    expect(retrySucceeded.bindings[0].nodeId).toBe(videoNodeId)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === imageNodeId)).toEqual(imageBefore)
    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === videoNodeId)?.result?.url).toBe('nomi-local://asset/p/clip.mp4')

    const backToImage = await materializeShots({
      materializationOperationId,
      runId,
      shots: [{ shotId: 'shot-1', role: 'shot', kind: 'image', prompt: '雨夜街口静帧' }],
    })
    expect(backToImage.createdNodeIds).toEqual([])
    expect(backToImage.bindings[0].nodeId).toBe(imageNodeId)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
  })

  it('reverse: same Run and shotId landing video then retrying image never reuses or overwrites the video node', async () => {
    const videoResult = { id: 'production-job-vid', type: 'video' as const, url: 'nomi-local://asset/p/clip.mp4', createdAt: 1_000 }
    const first = await materializeShots({
      materializationOperationId,
      runId,
      shots: [{ shotId: 'shot-1', role: 'shot', kind: 'video', prompt: '动态镜头', results: [videoResult], runRecordId: 'production-job-vid' }],
    })
    const videoNodeId = first.bindings[0].nodeId
    const videoBefore = structuredClone(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === videoNodeId)!)

    const asImage = await materializeShots({
      materializationOperationId,
      runId,
      shots: [{
        shotId: 'shot-1', role: 'shot', kind: 'image', prompt: '静帧镜头',
        generation: { state: 'failed', runRecordId: 'production-job-img-1', startedAt: 2_000, message: 'image error' },
      }],
    })
    const imageNodeId = asImage.bindings[0].nodeId
    expect(imageNodeId).not.toBe(videoNodeId)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === videoNodeId)).toEqual(videoBefore)
    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === imageNodeId)).toMatchObject({
      kind: 'image', status: 'error', error: 'image error',
    })
  })

  it('end-to-end: old image artifact on a video shot keeps the video node runnable (not done) and leaves legacy image node untouched', async () => {
    vi.spyOn(modelLookup, 'listAvailableModelsForAgent').mockResolvedValue([])
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-e2e-kind-160-'))
    const rel = 'assets/generated/materialized/old-still.png'
    fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true })
    fs.writeFileSync(path.join(projectRoot, rel), 'fake-png')
    try {
      const legacyImageNode: GenerationCanvasNode = {
        id: 'legacy-img-node',
        kind: 'image',
        title: '旧图',
        position: { x: 0, y: 0 },
        prompt: '旧图',
        categoryId: 'shots',
        status: 'success',
        result: { id: 'production-job-img', type: 'image', url: `nomi-local://asset/project-a/${rel}`, createdAt: 1_000 },
        meta: { materializationOperationId, materializationClientId: 'shot-1', productionRunId: runId, productionShotId: 'shot-1' },
      }
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [legacyImageNode], edges: [], groups: [] }, 'project-a')
      const legacyBefore = structuredClone(useGenerationCanvasStore.getState().nodes.find((candidateNode) => candidateNode.id === 'legacy-img-node')!)

      const now = '2026-12-26T00:00:00.000Z'
      const candidate = { candidateId: 'shot-1', revision: 2, moduleId: 'm', providerId: 'apimart', modelId: 'video', mode: 'text_to_video', prompt: '视频镜', parameters: {}, references: [] }
      const jobs: ProductionJob[] = [{
        jobId: 'job-img', stageId: 'generate', status: 'ready', attempt: 1,
        provider: 'apimart', model: 'image', idempotencyKey: 'k-img', taskKind: 'text_to_image',
        metadata: { shotId: 'shot-1' }, createdAt: now, updatedAt: now,
      }]
      const artifacts: ProductionArtifact[] = [{
        artifactId: 'art-img', stageId: 'generate', jobId: 'job-img', kind: 'image', status: 'ready',
        version: 1, projectRelativePath: rel, width: 1024, height: 1024, createdAt: now,
      }]
      const productionRun: ProductionRun = {
        schemaVersion: 1, runId, projectId: 'project-a', revision: 2, status: 'running', stageId: 'generate',
        playbook: { name: 'generation.single-shot', version: '1.0.0' }, origin: { host: 'semantic-mcp' },
        policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: null, maxAttemptsPerJob: 1, minimizeUploads: true },
        budget: { currency: 'CNY', authorized: 100, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
        planVersion: 1, snapshotCursor: 0, stages: [], gates: [], jobs, artifacts,
        generationPlan: { operationId: runId, state: 'submitted', candidate, shots: [{ shotId: 'shot-1', role: 'shot', candidate, updatedAt: now }], updatedAt: now },
        createdAt: now, updatedAt: now,
      }

      const payload = buildMaterializeShotsPayload(productionRun, { projectRoot })!
      expect(payload.shots[0]!.results).toBeUndefined()
      const landed = await materializeShots(payload as MaterializeShotsPayload)
      const videoNodeId = landed.bindings[0].nodeId
      expect(videoNodeId).not.toBe('legacy-img-node')

      const nodes = useGenerationCanvasStore.getState().nodes
      expect(nodes).toHaveLength(2)
      expect(nodes.find((candidateNode) => candidateNode.id === 'legacy-img-node')).toEqual(legacyBefore)
      const videoNode = nodes.find((candidateNode) => candidateNode.id === videoNodeId)!
      expect(videoNode.kind).toBe('video')
      expect(videoNode.result).toBeUndefined()

      const exec = deriveNodeRowExec(videoNode)
      expect(exec.status).toBe('ready')
      const batch = deriveStoryboardBatch([{ shot: { id: 'shot-1' } as never, exec }])
      expect(batch.runnable).toHaveLength(1)
      expect(isShotRowCompleted(exec)).toBe(false)

      // Backward compatibility: re-landing as image still reuses the legacy raw-stamped image node.
      const replayImage = await materializeShots({
        materializationOperationId,
        runId,
        shots: [{ shotId: 'shot-1', role: 'shot', kind: 'image', prompt: '旧图' }],
      })
      expect(replayImage.createdNodeIds).toEqual([])
      expect(replayImage.bindings[0].nodeId).toBe('legacy-img-node')
      expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true })
    }
  })
})
