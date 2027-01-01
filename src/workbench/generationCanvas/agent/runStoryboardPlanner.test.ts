import { beforeEach, describe, expect, it, vi } from 'vitest'
import { captureCanvasReadResult } from './canvasReadResultSeal'

const deps = vi.hoisted(() => ({ send: vi.fn(), models: vi.fn(), order: [] as string[] }))
vi.mock('../../api/vendorPreferenceApi', () => ({ getVendorPreference: async () => ({ orderedVendorKeys: deps.order }) }))
vi.mock('../../ai/agentLoopMode', () => ({ runSingleShotAgent: deps.send }))
vi.mock('./availableModels', async importOriginal => ({ ...await importOriginal<typeof import('./availableModels')>(), listAvailableModelsForAgent: deps.models }))
vi.mock('../../../../electron/shared/agentCapabilities/availableModels', async importOriginal => ({ ...await importOriginal<typeof import('../../../../electron/shared/agentCapabilities/availableModels')>(), formatAvailableModelsForPrompt: () => 'available-models' }))
import { buildAgentModelEntries } from './availableModels'
import { runStoryboardPlanner } from './runStoryboardPlanner'
import { autoReferencedMode } from '../../creation/storyboard/exec/storyboardAutoReference'

const plan = { title: 'this operation', anchors: [], shots: [{ index: 1, durationSec: 3, anchorIds: [], prompt: 'rain' }] }
const base = () => ({ storyText: 'story', projectId: 'A', target: 'production' as const, canWrite: () => true,
  snapshot: captureCanvasReadResult({ nodes: [{ id: 'node-A', kind: 'image', title: 'Captured A', prompt: 'old frame', position: { x: 0, y: 0 } }], edges: [], groups: [], selectedNodeIds: ['node-A'] }),
})
beforeEach(() => {
  vi.clearAllMocks()
  deps.order = []
  deps.models.mockResolvedValue([])
  deps.send.mockResolvedValue({ status: 'finished', text: JSON.stringify(plan) })
})

describe('storyboard planning is a pure isolated proposal', () => {
  it('uses the supplied project, captured canvas and canonical schema without renderer tool execution', async () => {
    const result = await runStoryboardPlanner(base())
    expect(result.plan).toMatchObject(plan)
    const request = deps.send.mock.calls[0][0]
    expect(request.projectId).toBe('A')
    expect(request.prompt).toContain('Captured A')
    expect(request.prompt).toContain('available-models')
    expect(request.prompt).toContain('"properties"')
    expect(request.prompt).not.toContain('propose_storyboard_plan')
    expect(request).not.toHaveProperty('onToolCall')
  })

  it('rejects an unissued canvas snapshot before making a model request', async () => {
    const input = base()
    await expect(runStoryboardPlanner({ ...input, snapshot: { ...input.snapshot } })).rejects.toThrow('canvas_target_stale')
    expect(deps.send).not.toHaveBeenCalled()
  })

  it('rejects an abandoned operation before accepting its delayed plan', async () => {
    let writable = true
    deps.send.mockImplementation(async () => { writable = false; return { status: 'finished', text: JSON.stringify(plan) } })
    await expect(runStoryboardPlanner({ ...base(), canWrite: () => writable })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('accepts a single JSON fence but validates the actual domain schema', async () => {
    deps.send.mockResolvedValueOnce({ status: 'finished', text: `\`\`\`json\n${JSON.stringify(plan)}\n\`\`\`` })
    expect((await runStoryboardPlanner(base())).plan).toMatchObject(plan)
    deps.send.mockResolvedValueOnce({ status: 'finished', text: '{"title":"missing shots"}' })
    await expect(runStoryboardPlanner(base())).rejects.toThrow()
  })

  it('normalizes real character inputs at the production IR boundary too', async () => {
    deps.models.mockResolvedValue(buildAgentModelEntries([{ value: 'MiniMax-H3', vendor: 'apimart', label: 'H3', kind: 'video' }]))
    deps.send.mockResolvedValue({ status: 'finished', text: JSON.stringify({ title: 'real anchor',
      anchors: [{ id: 'hero', name: 'Hero', description: 'blue shirt', kind: 'character', carrier: 'visual', referenceUrl: 'https://example.com/hero.png' }],
      shots: [{ index: 1, shotKind: 'video', durationSec: 8, prompt: 'walk', anchorIds: ['hero'], modelKey: 'MiniMax-H3', modelVendor: 'apimart', modeId: 't2v' }],
    }) })
    const result = await runStoryboardPlanner(base())
    // 点的文生收不了这张真人图：不采用、也不替他存一个，行上照放着的参考现算。
    expect(result.plan?.shots[0].modeId).toBeUndefined()
    expect(autoReferencedMode(result.plan!.shots[0])?.id).toBe('ref')
    expect(result.plan?.shots[0].referenceBindings?.image_ref?.[0]).toMatchObject({ anchorId: 'hero', url: 'https://example.com/hero.png' })
    expect(JSON.parse(result.text).shots[0].modeId).toBe('t2v')
  })

  it('只点了型号的新镜：写进方案时就定下哪一家、哪一档，跟用户排的顺序', async () => {
    const options = ['apimart', 'kie'].map(vendor => ({ value: 'MiniMax-H3', vendor, label: 'H3', kind: 'video' as const }))
    deps.models.mockResolvedValue(buildAgentModelEntries([...options, { value: 'bytedance/seedance-2', vendor: 'kie', label: 'Seedance 2', kind: 'video' }]))
    const shots = ['MiniMax-H3', 'bytedance/seedance-2', undefined].map((modelKey, i) => ({ index: i + 1, shotKind: 'video', durationSec: 6, prompt: 'walk', anchorIds: [], modelKey }))
    deps.send.mockResolvedValue({ status: 'finished', text: JSON.stringify({ title: 'named', anchors: [], shots }) })
    const write = async () => (await runStoryboardPlanner(base())).plan!.shots
    expect((await write())[0]).toMatchObject({ modelKey: 'MiniMax-H3', modelVendor: 'apimart' })
    deps.order = ['kie']
    const [h3, seedance, unnamed] = await write()
    expect(h3).toMatchObject({ modelKey: 'MiniMax-H3', modelVendor: 'kie' })
    expect(seedance).toMatchObject({ modelVendor: 'kie', variantId: expect.any(String) })
    expect(unnamed).not.toHaveProperty('modelKey', expect.anything())
  })

  it('new plans only know picture cards; the style goes into every shot', async () => {
    deps.send.mockResolvedValueOnce({ status: 'finished', text: JSON.stringify({ title: 'new', shots: plan.shots,
      anchors: [{ id: 'hero', name: 'Hero', description: 'blue shirt', kind: 'character' }] }) })
    expect((await runStoryboardPlanner(base())).plan?.anchors[0]).toMatchObject({ id: 'hero', carrier: 'visual' })
    const { prompt } = deps.send.mock.calls[0][0]
    expect(prompt).not.toContain('"carrier"')
    expect(prompt).not.toContain('"style"')
    expect(prompt).toContain('用同一句原话写进每一镜的 prompt')
  })

  it('an old style card survives a revision', async () => {
    const old = { id: 'look', name: 'Look', description: 'warm film', kind: 'style' as const, carrier: 'text' as const, scope: 'all' as const }
    const currentPlan = { ...plan, anchors: [old] }
    deps.send.mockResolvedValueOnce({ status: 'finished', text: JSON.stringify(currentPlan) })
    expect((await runStoryboardPlanner({ ...base(), currentPlan, revisionRequest: 'shorter' })).plan?.anchors).toEqual([old])
  })

  it('does not turn a cancelled response into a plan to materialize', async () => {
    deps.send.mockResolvedValueOnce({ status: 'cancelled', text: 'partial' })
    expect(await runStoryboardPlanner(base())).toEqual({ status: 'cancelled', text: 'partial' })
  })
})
