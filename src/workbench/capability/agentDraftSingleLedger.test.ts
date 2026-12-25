// 「agent 草稿单一账本」的回归测试（2026-09-10 真机 bug）。
//
// 症状三件套：① agent 说草稿已建，画布上没节点（重开项目才冒出来）；② 冒出来的节点模型/提示词
// 与 agent 定的不一致；③ agent 重试堆出重复节点。三件的共同类根因是「候选是意图，节点是它的投影」
// 这条不变量没有 owner——落地报文不带模型身份、去重判据散在调用方。
//
// 这里钉的是**渲染半**：落地报文带上候选身份后，节点必须以候选为准；同 op 重放必须幂等。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 落盘 owner 用 spy 换掉：这条不变量要证的是「真写了画布就当场落盘」，不是落盘本身怎么写。
const { persistNowSpy } = vi.hoisted(() => ({ persistNowSpy: vi.fn(async () => null) }))
vi.mock('../project/workbenchProjectSession', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../project/workbenchProjectSession')>()),
  persistActiveWorkbenchProjectNow: persistNowSpy,
}))

vi.mock('../generationCanvas/agent/availableModels', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../generationCanvas/agent/availableModels')>()),
  listAvailableModelsForAgent: vi.fn(async () => [
    {
      modelId: 'agent-picked-model',
      modelAlias: null,
      vendor: 'agent-picked-vendor',
      label: 'Agent picked model',
      kind: 'image' as const,
      defaultModeId: 'chat',
      modes: [{ modeId: 'chat', vendorTerm: '对话', intent: '', hint: '', params: [], slots: [] }],
    },
  ]),
}))

import { materializeShots } from './multiShotCanvasLanding'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { resetClientIdRegistry } from '../generationCanvas/agent/applyCanvasToolCall'
import { CANDIDATE_META_KEYS } from '../generationCanvas/agent/candidateNodeMeta'

const OPERATION_ID = 'canvas-landing:run-draft-1'

function draftShot(revision: number, prompt: string, modelKey = 'agent-picked-model') {
  return {
    shotId: 'shot-1',
    role: 'shot' as const,
    kind: 'image' as const,
    title: '镜头 1',
    prompt,
    candidate: {
      candidateId: 'candidate-1',
      revision,
      vendor: 'agent-picked-vendor',
      modelKey,
      modeId: 'chat',
      mode: 'text_to_image',
    },
  }
}

function landedNodes() {
  return useGenerationCanvasStore
    .getState()
    .nodes.filter((node) => (node.meta as Record<string, unknown> | undefined)?.materializationOperationId === OPERATION_ID)
}

describe('agent draft lands on the canvas as one ledger', () => {
  beforeEach(() => {
    resetClientIdRegistry()
    persistNowSpy.mockClear()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })

  it('建草稿即落：节点当场存在，且 meta.modelKey 就是候选选的那个（不是渲染层另挑的默认）', async () => {
    const result = await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, '一只猫在窗台上')],
    })

    expect(result.createdNodeIds).toHaveLength(1)
    const [node] = landedNodes()
    expect(node).toBeTruthy()
    const meta = node.meta as Record<string, unknown>
    expect(meta.modelKey).toBe('agent-picked-model')
    expect(meta.modelVendor).toBe('agent-picked-vendor')
    expect(node.prompt).toBe('一只猫在窗台上')
    // 候选来源戳：节点从此知道自己是谁的意图（自愈 effect 据此不静默改写）。
    expect(meta[CANDIDATE_META_KEYS.candidateId]).toBe('candidate-1')
    expect(meta[CANDIDATE_META_KEYS.candidateRevision]).toBe(1)
    // bindings 回给主进程的 provider/model 也必须是候选那一份（主进程据此写回 Run）。
    expect(result.bindings[0]).toMatchObject({ provider: 'agent-picked-vendor', model: 'agent-picked-model' })
  })

  it('改草稿（generation.patch）：revision 变新 → 已落节点的 prompt 与模型同步', async () => {
    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, '第一版提示词')],
    })
    const before = landedNodes()[0].id

    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [{ ...draftShot(2, '改过的提示词'), title: '镜头 1 改' }],
    })

    const after = landedNodes()
    expect(after).toHaveLength(1)
    // 重绑定改的是**同一个节点**，不是再建一个。
    expect(after[0].id).toBe(before)
    expect(after[0].prompt).toBe('改过的提示词')
    expect(after[0].title).toBe('镜头 1 改')
    expect((after[0].meta as Record<string, unknown>)[CANDIDATE_META_KEYS.candidateRevision]).toBe(2)
  })

  it('打开项目补齐（revision 没变的幂等重放）：不覆盖用户在画布上的手改', async () => {
    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, 'agent 写的提示词')],
    })
    const nodeId = landedNodes()[0].id
    useGenerationCanvasStore.getState().updateNode(nodeId, { prompt: '用户自己改过的提示词' })

    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, 'agent 写的提示词')],
    })

    expect(landedNodes()[0].prompt).toBe('用户自己改过的提示词')
  })

  it('agent 重试同一份草稿：不堆重复节点（幂等判据归写边界）', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await materializeShots({
        materializationOperationId: OPERATION_ID,
        runId: 'run-draft-1',
        shots: [draftShot(1, '一只猫在窗台上')],
      })
    }
    expect(landedNodes()).toHaveLength(1)
  })

  // 落地会让 project.revision 前进，而付费授权信封盖的就是 project.revision。交给 700ms 防抖 = 这次前进
  // 可能落在「封信封」与「用户点确认」之间，把用户的批准作废成「此确认已失效」（2026-09-10 CI 的 C9 红）。
  // 所以真写了画布就当场落盘；幂等空跑绝不落盘，否则每次重开项目补齐都白推高一次 revision。
  it('真写了画布 → 当场落盘（不交给防抖），revision 在 materializeShots 返回时已经定了', async () => {
    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, '一只猫在窗台上')],
    })
    expect(persistNowSpy).toHaveBeenCalledTimes(1)
  })

  it('幂等空跑（同 revision 重放）：一个字没写，就不落盘', async () => {
    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, '一只猫在窗台上')],
    })
    persistNowSpy.mockClear()

    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, '一只猫在窗台上')],
    })
    expect(persistNowSpy).not.toHaveBeenCalled()
  })

  it('候选的模型此刻不可用：保留 agent 的意图戳，不悄悄换成别的模型', async () => {
    await materializeShots({
      materializationOperationId: OPERATION_ID,
      runId: 'run-draft-1',
      shots: [draftShot(1, '一只猫', 'model-not-in-catalog')],
    })
    const meta = landedNodes()[0].meta as Record<string, unknown>
    // 清单里此刻查不到也记成 agent 要的那一对（不带档案、不换家），发送那一步停下说清。
    expect(meta).toMatchObject({ modelKey: 'model-not-in-catalog', modelVendor: 'agent-picked-vendor', vendor: 'agent-picked-vendor' })
    expect(meta.archetype).toBeUndefined()
    expect(meta[CANDIDATE_META_KEYS.candidateModelKey]).toBe('model-not-in-catalog')
    expect(meta[CANDIDATE_META_KEYS.candidateModelVendor]).toBe('agent-picked-vendor')
  })
})


// Production landing requires the original project lifetime even in a controlled canvas fixture.
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
let landingProject: ProjectSessionTestHarness
beforeEach(async () => { landingProject = createProjectSessionTestHarness(); await landingProject.open('project-a') })
afterEach(() => landingProject.dispose())
