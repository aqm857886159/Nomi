// 单子 #464 条 6：人在分镜表里能做的（删、挪、复制、插在中间、删参考卡、换参考卡种类），助手也能做。
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkbenchStore } from '../../workbenchStore'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'
import { agentStoryboardLane } from '../../../../tests/parity/agentStoryboardLane.testkit'
import { VERB_DECLARATIONS } from '../../../../electron/shared/agentCapabilities/verbDeclarations'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'

vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding: { projectId: 'project-1', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
    signal: new AbortController().signal,
    assertCurrent: () => undefined,
  }),
}))

const CAPABILITIES = { submitIdempotency: true, query: true, reconcile: true, cancel: true }
const registry = createModuleRegistry([{
  moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text', 'image'], outputKinds: ['image', 'video'],
  modes: ['text_to_image', 'text_to_video'], parameterSchema: {}, assetInputSchema: { references: { kind: 'image', max: 4 } },
  providers: [{ providerId: 'acme', models: [
    { modelId: 'doc-img', modes: ['text_to_image'], parameterSchema: {}, capabilities: CAPABILITIES },
    { modelId: 'doc-video', modes: ['text_to_video'], parameterSchema: { duration: { type: 'number', enum: [5, 10] } }, capabilities: CAPABILITIES },
  ] }],
}])

const MODELS = [
  { vendor: 'acme', modelId: 'doc-img', kind: 'image' },
  { vendor: 'acme', modelId: 'doc-video', kind: 'video' },
]

const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const planOf = (id: string): StoryboardPlan => designs().find((design) => design.id === id)!.plan as StoryboardPlan

const lane = () => agentStoryboardLane({
  projectId: 'project-1',
  documentId: 'doc',
  models: MODELS,
  dependencies: (shared) => withFixedCatalog({ registry, ...shared }),
})

beforeEach(() => {
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
})

describe('助手对分镜表的结构性操作（#464 条 6）', () => {
  it('注册了结构性编辑动词 arrange_shots，且 add_shots 支持插在中间、update_shots 支持换参考卡种类', () => {
    const byName = new Map(VERB_DECLARATIONS.map((verb) => [verb.name, verb]))
    expect(byName.has('arrange_shots')).toBe(true)
    expect(byName.get('add_shots')?.schema.safeParse({
      media: 'video',
      beforeShotId: 'shot-2',
      shots: [{ prompt: '插入中间的镜头', durationSec: 5 }],
    }).success).toBe(true)
    expect(byName.get('update_shots')?.schema.safeParse({
      items: [{ shotId: 'anchor-1', kind: 'prop' }],
    }).success).toBe(true)
  })

  it('删镜头：删掉第 3 镜，剩下 2 镜并连续重排 1..2', async () => {
    const send = lane()
    const created = await send('r1')({
      media: 'video', model: 'doc-video@acme',
      shots: [
        { prompt: '第一镜：挤出护手霜', durationSec: 5 },
        { prompt: '第二镜：揉开吸收', durationSec: 5 },
        { prompt: '第三镜：产品定格', durationSec: 5 },
      ],
    })
    expect(created.ok).toBe(true)
    const designId = designs()[0]!.id
    const removed = await send('r2')({ toolName: 'arrange_shots', operationId: designId, remove: ['shot-3'] })
    expect(removed.ok).toBe(true)
    expect(planOf(designId).shots.map((s) => [s.index, s.shotId, s.prompt])).toEqual([
      [1, 'shot-1', '第一镜：挤出护手霜'],
      [2, 'shot-2', '第二镜：揉开吸收'],
    ])
  })

  it('挪镜头：把第 3 镜挪到第 1 位，镜号连续重排', async () => {
    const send = lane()
    await send('r1')({
      media: 'video', model: 'doc-video@acme',
      shots: [
        { prompt: '第一镜', durationSec: 5 },
        { prompt: '第二镜', durationSec: 5 },
        { prompt: '第三镜', durationSec: 5 },
      ],
    })
    const designId = designs()[0]!.id
    const moved = await send('r2')({ toolName: 'arrange_shots', operationId: designId, move: { shotId: 'shot-3', toPosition: 1 } })
    expect(moved.ok).toBe(true)
    expect(planOf(designId).shots.map((s) => [s.index, s.shotId, s.prompt])).toEqual([
      [1, 'shot-3', '第三镜'],
      [2, 'shot-1', '第一镜'],
      [3, 'shot-2', '第二镜'],
    ])
  })

  it('复制镜头：复制第 2 镜插在它后面，发出新 shotId 且镜号连续', async () => {
    const send = lane()
    await send('r1')({
      media: 'video', model: 'doc-video@acme',
      shots: [
        { prompt: '第一镜', durationSec: 5 },
        { prompt: '第二镜：特写', durationSec: 5 },
        { prompt: '第三镜', durationSec: 5 },
      ],
    })
    const designId = designs()[0]!.id
    const copied = await send('r2')({ toolName: 'arrange_shots', operationId: designId, duplicate: 'shot-2' })
    expect(copied.ok).toBe(true)
    const shots = planOf(designId).shots
    expect(shots.map((s) => [s.index, s.prompt])).toEqual([
      [1, '第一镜'],
      [2, '第二镜：特写'],
      [3, '第二镜：特写'],
      [4, '第三镜'],
    ])
    expect(shots[2]!.shotId).not.toBe('shot-2')
  })

  it('插在中间：在第 2 镜前面插入新镜头，顺序与镜号正确重排', async () => {
    const send = lane()
    await send('r1')({
      media: 'video', model: 'doc-video@acme',
      shots: [
        { prompt: '第一镜', durationSec: 5 },
        { prompt: '原第二镜', durationSec: 5 },
      ],
    })
    const designId = designs()[0]!.id
    const inserted = await send('r2')({
      media: 'video', model: 'doc-video@acme', operationId: designId, beforeShotId: 'shot-2',
      shots: [{ prompt: '插在中间的新镜', durationSec: 5 }],
    })
    expect(inserted.ok).toBe(true)
    expect(planOf(designId).shots.map((s) => [s.index, s.prompt])).toEqual([
      [1, '第一镜'],
      [2, '插在中间的新镜'],
      [3, '原第二镜'],
    ])
  })

  it('删参考卡与换参考卡种类：删掉一张参考卡，把另一张改成道具卡（含旧风格卡转视觉卡）', async () => {
    const send = lane()
    await send('r1')({
      toolName: 'add_anchors', model: 'doc-img@acme',
      anchors: [
        { kind: 'character', title: '护手霜主体', prompt: '磨砂乳白铝管' },
        { kind: 'scene', title: '清晨窗台', prompt: '浅米色亚麻与原木桌面' },
      ],
    })
    const designId = designs()[0]!.id
    // 换参考卡种类：character -> prop
    const changed = await send('r2')({ items: [{ shotId: 'anchor-1', kind: 'prop' }], operationId: designId })
    expect(changed.ok).toBe(true)
    expect(planOf(designId).anchors.find((a) => a.id === 'anchor-1')).toMatchObject({ kind: 'prop', carrier: 'visual' })
    // 删参考卡：删掉 anchor-2
    const removed = await send('r3')({ toolName: 'arrange_shots', operationId: designId, remove: ['anchor-2'] })
    expect(removed.ok).toBe(true)
    expect(planOf(designId).anchors.map((a) => a.id)).toEqual(['anchor-1'])
  })
})
