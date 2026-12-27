import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseProjectAgentCommittedProposal } from '../../../../electron/shared/projectAgentProposalReceipt'
import { buildAgentModelEntries } from './availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta, replacePlannedModel } from '../../../../electron/shared/canvas/plannedNodeMeta'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import type { ModelOption } from '../../../config/models'
import { applyCanvasToolCall } from './applyCanvasToolCall'
import { storyboardPlanToCreateNodesArgs } from './storyboardPlan'
import { useWorkbenchStore } from '../../workbenchStore'
import { projectShotNode } from '../../creation/storyboard/exec/storyboardProjection'
import { surfacePortFailure, surfacePortFailureAdvice } from '../../../../electron/shared/surfacePortBinding'

// 目标（创作者视角）：选了哪家的哪个模型，节点上记的就是它——发送、确认卡、估价都读节点。
// 模型名故意不匹配任何档案。
const chosen: ModelOption = { value: 'zz-house-painter', label: 'House Painter', vendor: 'vendor-a', modelKey: 'zz-house-painter', kind: 'image' }
const other: ModelOption = { ...chosen, vendor: 'vendor-b' }
vi.mock('./availableModels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./availableModels')>()
  return { ...actual, listAvailableModelsForAgent: vi.fn(async () => actual.buildAgentModelEntries([
    { value: 'zz-real-painter', label: 'Real Painter', vendor: 'vendor-a', modelKey: 'zz-real-painter', kind: 'image', meta: { archetypeId: 'agnes-image' } },
    { value: 'zz-unprofiled', label: 'Unprofiled', vendor: 'vendor-a', modelKey: 'zz-unprofiled', kind: 'image' },
  ])) }
})
const identity = (vendor: string) => ({ modelKey: 'zz-house-painter', modelVendor: vendor, vendor })

describe('选过的模型身份一定写进节点', () => {
  it.each(['image', 'video'] as const)('没有档案的%s模型：记成选的那家，不带档案', (kind) => {
    const entries = buildModelEntryIndex(buildAgentModelEntries([{ ...chosen, kind }]))
    const meta = buildPlannedNodeMeta({ modelKey: 'zz-house-painter', modelVendor: 'vendor-a', modeId: 't2i', params: { size: '1024x1024' } }, entries)
    expect(meta).toMatchObject({ ...identity('vendor-a'), modelLabel: 'House Painter' })
    expect(meta?.archetype).toBeUndefined()
    expect(meta).not.toHaveProperty('size')
  })

  it('清单里查不到（停用 / 删除）：仍记着原来那个，不换成同名别家', () => {
    const entries = buildModelEntryIndex(buildAgentModelEntries([other]))
    expect(buildPlannedNodeMeta({ modelKey: 'zz-house-painter', modelVendor: 'vendor-a' }, entries)).toMatchObject(identity('vendor-a'))
  })

  it.each([true, false])('选模型后删除，撤销原图仍能恢复原选择（目录可用 %s）', (available) => {
    const entries = buildModelEntryIndex(buildAgentModelEntries(available ? [chosen] : [other]))
    const meta = buildPlannedNodeMeta({ modelKey: chosen.modelKey, modelVendor: chosen.vendor }, entries)
    expect(meta).toMatchObject(identity('vendor-a'))
    const node = { id: 'shot-3', kind: 'image', title: '备用镜头', position: { x: 0, y: 24 }, meta }
    const proposal = {
      proposalId: 'delete-shot', summary: '去掉备用镜头', stepLabels: ['备用镜头'], watchNodes: [], reconciliationOk: true,
      compensation: [{ kind: 'restore-graph', nodes: [node], edges: [] }],
    }
    // prepare uses a JSON snapshot. Commit must also work on the live object,
    // with no lossy round trip and no discarded identity or vendor.
    expect(parseProjectAgentCommittedProposal(JSON.parse(JSON.stringify(proposal)))).not.toBeNull()
    expect(parseProjectAgentCommittedProposal(proposal)?.compensation).toStrictEqual(proposal.compensation)
  })

  it('覆盖上一个模型时不留它的档案和别名', () => {
    const meta = { archetype: { id: 'gpt-image-2', modeId: 't2i' }, modelAlias: 'gpt-image-2', modelAuto: true, imageModelVendor: 'vendor-b',
      modelLabel: 'Old', videoModel: 'old', modelFromDefault: true, note: 'keep' }
    replacePlannedModel(meta, buildPlannedNodeMeta({ modelKey: 'zz-house-painter', modelVendor: 'vendor-a' }, new Map())!)
    expect(meta).toStrictEqual({ ...identity('vendor-a'), modelAlias: 'zz-house-painter', note: 'keep' })
    expect(meta.archetype).toBeUndefined()
    expect(meta.modelAlias).toBe('zz-house-painter')
    expect(meta.modelAuto).toBeUndefined()
    expect(meta.imageModelVendor).toBeUndefined()
  })

  it('只有真的没选过才是 undefined', () => {
    expect(buildPlannedNodeMeta({}, new Map())).toBeUndefined()
    expect(buildPlannedNodeMeta({ modelKey: '  ' }, new Map())).toBeUndefined()
    expect(buildPlannedNodeMeta({ modelKey: 'zz-house-painter' }, new Map())).toBeDefined()
  })

  it('两种拼写说两家：拒绝，不落默认', () => {
    expect(() => buildPlannedNodeMeta({ modelKey: 'zz-house-painter', vendor: 'vendor-a', modelVendor: 'vendor-b' }, new Map())).toThrow()
  })

  it('界面查找同一条：记了供应商就不显示别家的同名模型', () => {
    expect(findModelOptionByIdentifier([other], 'zz-house-painter', 'vendor-a')).toBeNull()
    expect(findModelOptionByIdentifier([other, chosen], 'zz-house-painter', 'vendor-a')).toBe(chosen)
  })
})

describe('Agent 编出来的模型名当场退回', () => {
  beforeEach(() => {
    useWorkbenchStore.getState().hydrateWorkbenchDocuments(
      [{ id: 'doc-1', version: 1, title: '', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc-1')
    useWorkbenchStore.getState().hydrateStoryboardDesigns({})
  })
  const plan = (model: { modelKey: string; modelVendor?: string }) => ({ title: 't', anchors: [], shots: [{ index: 1, durationSec: 3, anchorIds: [], prompt: 'A', ...model }] })
  const refused = { code: 'capability_input_invalid' }
  const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1'] ?? []
  // 外部助手实际收到的那一段话：过端口的放行表与字段说明，不是渲染层抛的对象。
  const externalHears = async (model: { modelKey: string; modelVendor?: string }) => {
    const error = await applyCanvasToolCall('propose_storyboard_plan', plan(model)).then(() => undefined, (caught: unknown) => caught)
    const failure = surfacePortFailure(error)
    const advice = surfacePortFailureAdvice(failure)
    return { code: failure.code, text: `${advice.message} ${advice.nextAction}` }
  }

  it('分镜方案里写假名字 / 真名字配假供应商：拒绝并说清是哪个字段，方案不落库', async () => {
    const madeUp = await externalHears({ modelKey: 'zz-made-up' })
    expect(madeUp.code).toBe('capability_input_invalid')
    expect(madeUp.text).toContain('shots.0.modelKey')
    expect(madeUp.text).toContain('nomi_read (target=models)')
    expect(madeUp.text).not.toContain('zz-made-up')
    const wrongVendor = await externalHears({ modelKey: 'zz-real-painter', modelVendor: 'nobody' })
    expect(wrongVendor.text).toContain('zz-real-painter@vendor-a')
    expect(designs()).toEqual([])
  })

  it.each([
    [{ modelKey: 'ZZ-REAL-PAINTER', modelVendor: 'vendor-a' }],
    [{ modelKey: 'zz_real_painter', modelVendor: 'vendor-a' }],
    [{ modelKey: 'ZZ-Real-Painter' }],
  ])('只差大小写 / 横线的名字：方案里落的是目录里的标准名 %j', async (model) => {
    await expect(applyCanvasToolCall('propose_storyboard_plan', plan(model))).resolves.toMatchObject({ status: 'applied' })
    expect(designs()[0]!.plan.shots[0]).toMatchObject({ modelKey: 'zz-real-painter', modelVendor: 'vendor-a' })
  })

  it('只写了一字不差的模型 id、没说哪家：不替人点名供应商', async () => {
    await applyCanvasToolCall('propose_storyboard_plan', plan({ modelKey: 'zz-real-painter' }))
    expect(designs()[0]!.plan.shots[0]!.modelKey).toBe('zz-real-painter')
    expect(designs()[0]!.plan.shots[0]!.modelVendor).toBeUndefined()
  })

  it('建节点时写假名字：拒绝', async () => {
    await expect(applyCanvasToolCall('create_canvas_nodes', { nodes: [{ clientId: 'k', kind: 'image', title: 't', prompt: 'p', model: 'zz-made-up' }] })).rejects.toMatchObject(refused)
  })

  it.each(['zz-real-painter', 'zz-unprofiled'])('目录里有的照常写进方案（有没有档案都算有）：%s', async (modelKey) => {
    await expect(applyCanvasToolCall('propose_storyboard_plan', plan({ modelKey, modelVendor: 'vendor-a' }))).resolves.toMatchObject({ status: 'applied' })
  })
})

describe('默认填进去的镜头和从前一样', () => {
  it('节点拿到默认那一对，但不带任何自动 / 默认标记，方案行仍没有选模型', () => {
    const plan = { title: 't', anchors: [], shots: [{ index: 1, durationSec: 3, anchorIds: [], prompt: 'A', shotKind: 'image' as const }] }
    const node = storyboardPlanToCreateNodesArgs(plan as never, { defaultImageModelKey: 'zz-house-painter', defaultImageModelVendor: 'vendor-b' }).nodes[0]!
    const meta = buildPlannedNodeMeta(node, new Map())!
    expect(meta).toMatchObject(identity('vendor-b'))
    expect(meta).not.toHaveProperty('modelAuto')
    expect(meta).not.toHaveProperty('modelFromDefault')
    expect(plan.shots[0]).not.toHaveProperty('modelKey')
  })
})

describe('老项目：行上选的是 A、节点落成了 B', () => {
  it('从分镜行再生成时节点改回 A（A 停用也改回 A，由发送那一步停下）', () => {
    const shot = { index: 1, shotId: 's1', shotKind: 'image' as const, durationSec: 3, anchorIds: [], prompt: 'A', modelKey: 'zz-house-painter', modelVendor: 'vendor-a' }
    const node = { id: 'n', kind: 'image', title: 't', position: { x: 0, y: 0 }, prompt: 'A', meta: { modelKey: 'zz-house-painter', modelVendor: 'vendor-b', vendor: 'vendor-b', modelAuto: true }, result: { id: 'r', type: 'image' as const, url: 'nomi-local://old.png' } }
    const next = projectShotNode({ title: 't', anchors: [], shots: [shot] } as never, shot as never, node as never, 'shot', new Map())
    expect(next.meta).toMatchObject(identity('vendor-a'))
    expect(next.meta).not.toHaveProperty('modelAuto')
    expect(next.meta).toStrictEqual(JSON.parse(JSON.stringify(next.meta)))
    // 返回的是补丁：不带 result，已经出好的图原样留在节点上。
    expect(next).not.toHaveProperty('result')
  })
})
