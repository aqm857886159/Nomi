// 同一份设置分别从新建、追加、修改进入文稿。每扇门都核对回执和落盘后的参数。
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkbenchStore } from '../../workbenchStore'
import { extendAgentStoryboardDesign, hasAgentStoryboardDesign, patchAgentStoryboardDesign, upsertAgentStoryboardDesign } from './agentStoryboardDesign'
import { summarizeDraftedShotsForModel } from '../../../../electron/shared/agentLane/draftCanvasLanding'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import { createGenerationPlanningHandler } from '../../../../electron/capabilityCore/mcpGenerationTools'
import { createInMemoryGenerationOperationStore } from '../../../../electron/capabilityCore/mcpGenerationOperationMemoryStore'
import { createPiGenerationTransportAdapterForTest as createPiGenerationTransportAdapter } from '../../../../electron/capabilityCore/generationPlanning.testkit'
import { verbToTransportCall } from '../../../../electron/agentLane/laneVerbTransport'
import { writeVerbs } from '../../../../electron/shared/agentCapabilities/verbs/writeVerbs'
import type { StoryboardRequestTarget } from '../../../../electron/shared/agentCapabilities/generationInvocationContext'
import type { ProjectLeaseV2 } from '../../../../electron/capabilityCore/projectLease'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { buildAgentModelEntries } from '../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta } from '../../generationCanvas/agent/plannedNodeMeta'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'

vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding: { projectId: 'project-1' }, signal: new AbortController().signal, assertCurrent: () => undefined,
  }),
}))

const CAPABILITIES = { submitIdempotency: true, query: true, reconcile: true, cancel: true }
const IMAGE_SCHEMA = { size: { type: 'string', enum: ['1024x1024', '1536x1024'] }, steps: { type: 'number' } } as const
const registry = createModuleRegistry([{
  moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text', 'image'], outputKinds: ['image', 'video'],
  modes: ['text_to_image', 'text_to_video'], parameterSchema: {}, assetInputSchema: { references: { kind: 'image', max: 4 } },
  providers: [{ providerId: 'acme', models: [
    { modelId: 'doc-img', modes: ['text_to_image'], parameterSchema: IMAGE_SCHEMA, capabilities: CAPABILITIES },
    { modelId: 'doc-video', modes: ['text_to_video'], parameterSchema: { duration: { type: 'number', enum: [5, 10] } }, capabilities: CAPABILITIES },
  ] }, { providerId: 'apimart', models: [{ modelId: 'doubao-seedance-2.0', modes: ['text_to_video'], capabilities: CAPABILITIES,
    parameterSchema: { duration: { type: 'number', enum: [4, 5, 6] }, size: { type: 'string', enum: ['16:9', '9:16'] } } }] }],
}])

const binding = { projectId: 'project-1', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
const lease = { ...binding, version: 2, keyId: 'k', algorithm: 'HMAC-SHA256', issuer: 'nomi-main', canonicalRootDigest: 'r',
  leasePrincipal: 'mcp:codex', sessionId: 'mcp-session:test', connectionNonce: 'n', manifestDigest: 'm', audience: 'nomi-mcp',
  issuedAt: '2026-10-27T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', nonce: 'x', scopeSet: ['generation:create', 'generation:plan'],
  scopeHash: 'h', revocationEpoch: 0, mac: 'mac' } as ProjectLeaseV2

/** 渲染层那一侧：`capabilityApplyHandler` 与真实宿主共用寻址、写入和追加函数。 */
const renderer = async (op: string, payload: unknown): Promise<unknown> => {
  const data = payload as Record<string, unknown>
  if (op === 'storyboard.has-design') return hasAgentStoryboardDesign(data)
  if (op === 'storyboard.upsert-design') return upsertAgentStoryboardDesign(data)
  if (op === 'storyboard.patch-design') return patchAgentStoryboardDesign(data)
  if (op === 'storyboard.extend-design') return extendAgentStoryboardDesign(data)
  throw new Error(`unexpected renderer op ${op}`)
}

const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const planOf = (id: string): StoryboardPlan => designs().find(design => design.id === id)!.plan as StoryboardPlan
const paramsOfShots = (id: string) => planOf(id).shots.map(shot => (shot as { params?: Record<string, unknown> }).params ?? {})

type Reply = { ok: boolean; result?: Record<string, unknown>; message?: string; code?: string; admission?: string }

function lane() {
  const operations = createInMemoryGenerationOperationStore()
  const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, requestRenderer: renderer, now: () => '2026-10-27T00:00:00.000Z' }))
  const adapter = createPiGenerationTransportAdapter(binding, { planning: handler, leaseFor: () => lease })
  let seq = 0
  return (requestId: string) => {
    const target: StoryboardRequestTarget = { projectId: 'project-1', sourceDocumentId: 'doc', sourceDocumentRevision: 1,
      sourceDocumentContentHash: 'hash', targetKind: 'storyboard', requestId,
      plans: designs().map(design => ({ id: design.id, title: design.title })) }
    return async (args: Record<string, unknown>): Promise<Reply> => {
      const toolName = 'items' in args ? 'update_shots' : 'add_shots'
      const verb = writeVerbs().find(entry => entry.name === toolName)!
      const admitted = verb.schema.parse(verb.prepareArguments ? verb.prepareArguments(args) : args)
      const translated = verbToTransportCall({ toolCallId: `call-${++seq}`, toolName, args: admitted }, MODELS)!
      return adapter.tryExecute(translated.call, new AbortController().signal, {
        storyboardTarget: target, sourceDocument: { documentId: 'doc', revision: 1, contentHash: 'hash' },
      }) as Promise<Reply>
    }
  }
}

beforeEach(() => {
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
})

const MODELS = [{ vendor: 'apimart', modelId: 'doubao-seedance-2.0' }, { vendor: 'acme', modelId: 'doc-img' }, { vendor: 'acme', modelId: 'doc-video' }]
const model = 'doc-img@acme'
const shot = (title: string) => ({ title, prompt: `${title}：海边日出` })

describe('文稿方案 · 模型写的未知键', () => {
  it('建方案（create）保留镜头，回执列出没用上的键', async () => {
    const reply = await lane()('r1')({ media: 'image', model, shots: [shot('开场')], options: [{ name: 'motion_strength', value: '0.5' }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: ['motion_strength'] } })
    expect(paramsOfShots(designs()[0].id)).toEqual([{}])
  })

  it('补镜头（extend）清掉未知键，保留之前的镜头', async () => {
    const request = lane()
    expect((await request('r1')({ media: 'image', model, shots: [shot('开场')] })).ok).toBe(true)
    const designId = designs()[0].id
    const before = planOf(designId).shots[0]
    const reply = await request('r2')({ operationId: designId, media: 'image', model, shots: [shot('第二镜')], options: [{ name: 'motion_strength', value: '0.5' }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: ['motion_strength'] } })
    expect(planOf(designId).shots[0]).toEqual(before)
    expect(paramsOfShots(designId)).toEqual([{}, {}])
  })

  it('文稿回执按表上新分配的镜号回答，补镜不重报最初的镜头', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场'), shot('第二镜')] })
    const operationId = designs()[0].id
    const reply = await request('r2')({ operationId, media: 'image', model, shots: [shot('第三镜')], options: [{ name: 'steps', value: '17' }] })
    expect(reply.ok).toBe(true)
    const text = summarizeDraftedShotsForModel(reply.result)
    expect(text).toContain('shotId=shot-3')
    expect(text).toContain('steps: 17')
    expect(text).not.toMatch(/shotId=shot-[12]/)
  })

  it('改第三镜文案和时长时保留文稿画幅，明确改画幅才替换原值', async () => {
    const send = lane()
    const shots = Array.from({ length: 6 }, (_, index) => ({ prompt: '远景 ' + index, durationSec: 4 }))
    expect(await send('open')({ media: 'video', model: 'doubao-seedance-2.0@apimart', aspectRatio: '16:9', shots })).toMatchObject({ ok: true })
    const operationId = designs()[0].id
    const row = () => planOf(operationId).shots[2]
    expect(row()).toMatchObject({ params: { aspect_ratio: '16:9' } })
    const edit = await send('edit')({ operationId, items: [{ shotId: 'shot-3', prompt: '近景', durationSec: 5 }] })
    expect(edit).toMatchObject({ ok: true })
    expect(row()).toMatchObject({ durationSec: 5, prompt: '近景', params: { aspect_ratio: '16:9' } })
    expect(edit.result?.clearedParameters ?? []).not.toContain('aspect_ratio')
    expect(await send('turn')({ operationId, items: [{ shotId: 'shot-3', aspectRatio: '9:16' }] })).toMatchObject({ ok: true })
    expect(paramsOfShots(operationId)).toEqual(shots.map((_, i) => ({ aspect_ratio: i === 2 ? '9:16' : '16:9' })))
  })

  it('文稿回执仅报第三镜实际保存的五秒，不拿最初的十秒当结果', async () => {
    const request = lane()
    const shots = Array.from({ length: 6 }, (_, i) => ({
      prompt: '远景 ' + i, durationSec: 10,
    }))
    expect(await request('r1')({ media: 'video', model: 'doc-video@acme', shots })).toMatchObject({ ok: true })
    const operationId = designs()[0].id
    const reply = await request('r2')({ operationId, items: [{ shotId: 'shot-3', prompt: '近景', durationSec: 6 }] })
    expect(reply).toMatchObject({ ok: true })
    expect(planOf(operationId).shots[2]).toMatchObject({ prompt: '近景', durationSec: 5 })
    const text = summarizeDraftedShotsForModel(reply.result)
    expect(text).toContain('shotId=shot-3')
    expect(text).toMatch(/duration(?:Sec)?: 5/)
    expect(text).toContain('Changed to fit: shot-3 durationSec 6 -> 5')
    expect(text).not.toMatch(/shotId=shot-[12456]|duration: 10|远景/)
    expect(JSON.stringify(reply.result)).not.toContain('savedRows')
  })

  it('改一镜（patch）写这个模型声明过的键：照常存进那一镜', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场')] })
    const designId = designs()[0].id
    const reply = await request('r2')({ operationId: designId, items: [{ shotId: 'shot-1', options: [{ name: 'steps', value: '20' }] }] })
    expect(reply.ok).toBe(true)
    expect(paramsOfShots(designId)).toEqual([{ steps: 20 }])
  })

  // 为什么「patch 门不拒」会变成用户付了默认值的钱：方案那一镜的 `params` 落到画布节点时，唯一的筛子是
  // `buildPlannedNodeMeta`——只认这个模式控件同名的键，其余静默丢掉，而且不报告。这条钉住这个后果本身
  // （真实档案；Z-Image 没有 motion_strength 这个控件）。
  it('落画布时只认控件同名的键：方案那一镜里的未知键被静默丢掉，节点上是档案默认', () => {
    const entries = buildModelEntryIndex(buildAgentModelEntries([{ value: 'z-image-turbo', label: 'z-image-turbo', vendor: 'apimart', kind: 'image' }]))
    const meta = buildPlannedNodeMeta({ modelKey: 'z-image-turbo', modelVendor: 'apimart', params: { motion_strength: 0.5 } }, entries)!
    expect(meta).toBeDefined()
    expect(meta).not.toHaveProperty('motion_strength')
    expect(meta).toHaveProperty('size')
  })

  it('文稿改稿以眼前的镜头为准，比例和已不再支持的设置在保存前一次说清', async () => {
    const request = lane()
    expect((await request('r1')({ media: 'image', model, shots: [shot('开场')], options: [{ name: 'steps', value: '10' }] })).ok).toBe(true)
    const operationId = designs()[0].id
    const reply = await request('r2')({ operationId, items: [{ shotId: 'shot-1', aspectRatio: '21:9', options: [{ name: 'motion_strength', value: '0.5' }] }] })
    expect(reply.ok).toBe(true)
    expect(paramsOfShots(operationId)).toEqual([{ steps: 10, size: '1536x1024' }])
    expect(reply.result).toMatchObject({
      adjustments: [expect.objectContaining({ shotId: 'shot-1', field: 'aspectRatio', requested: '21:9', applied: '1536x1024' })],
      clearedParameters: ['motion_strength'],
    })
  })

  it('图片不收首帧，镜头不收参考卡的格子，改稿不覆盖原镜', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场')] })
    const operationId = designs()[0].id
    const before = planOf(operationId).shots[0]
    const reply = await request('r2')({ operationId, items: [{ shotId: 'shot-1', firstFramePrompt: '风吹过', card: { carrier: 'visual' } }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: expect.arrayContaining(['keyframe', 'carrier']) } })
    expect(planOf(operationId).shots[0]).toEqual(before)
  })

  it('改一镜（patch）只写未知键，回执列出且不覆盖设置', async () => {
    const request = lane()
    await request('r1')({ media: 'image', model, shots: [shot('开场')], options: [{ name: 'steps', value: '10' }] })
    const designId = designs()[0].id
    const before = JSON.stringify(planOf(designId))
    const reply = await request('r2')({ operationId: designId, items: [{ shotId: 'shot-1', options: [{ name: 'motion_strength', value: '0.5' }] }] })
    expect(reply).toMatchObject({ ok: true, result: { clearedParameters: ['motion_strength'] } })
    expect(JSON.stringify(planOf(designId))).toBe(before)
  })
})
