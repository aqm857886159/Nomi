import { beforeEach, describe, expect, it, vi } from 'vitest'

const runSingleShotAgent = vi.fn()

vi.mock('../ai/agentLoopMode', () => ({
  runSingleShotAgent: (...args: unknown[]) => runSingleShotAgent(...args),
}))
vi.mock('../generationCanvas/agent/runDirectionPlanner', () => ({ runDirectionPlanner: vi.fn() }))
vi.mock('../generationCanvas/agent/runStoryboardPlanner', () => ({ runStoryboardPlanner: vi.fn() }))
vi.mock('../generationCanvas/agent/availableModels', async (importOriginal) => ({
  ...await importOriginal<typeof import('../generationCanvas/agent/availableModels')>(),
  resolveStoryboardImageDefault: async () => ({}),
  resolveStoryboardVideoDefault: async () => ({}),
}))

import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { handleCapabilityApply } from './capabilityApplyHandler'

const VALID_PLAN = {
  title: '雨夜找猫',
  anchors: [],
  shots: [{ index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 3, anchorIds: [], prompt: '雨夜巷口，主角抬头' }],
}

describe('production planning and storyboard operations', () => {
  beforeEach(() => {
    runSingleShotAgent.mockReset()
  })

  it('asks the real planner for schema-shaped JSON and validates the returned plan', async () => {
    runSingleShotAgent.mockResolvedValue({ text: JSON.stringify(VALID_PLAN) })

    const result = await handleCapabilityApply('production.revise-storyboard', {
      projectId: 'project-1',
      runId: 'run-1',
      sourceContent: JSON.stringify(VALID_PLAN),
      instruction: '把第一镜改成更近的中景',
    }) as { plan?: unknown }

    expect(result.plan).toEqual(VALID_PLAN)
    const request = runSingleShotAgent.mock.calls[0][0] as Record<string, unknown>
    expect(String(request.prompt)).toContain('只输出 JSON')
    expect(String(request.prompt)).not.toContain('transition')
    expect(request).not.toHaveProperty('skillKey')
    expect(request).not.toHaveProperty('skillName')
    expect(request).not.toHaveProperty('history')
    expect(request.featureKey).toBe('nomi:production-script:project-1')
  })

  it('rejects prose instead of turning an unstructured model answer into a candidate', async () => {
    runSingleShotAgent.mockResolvedValue({ text: '我建议把第一镜拍得更近一些。' })

    await expect(handleCapabilityApply('production.revise-storyboard', {
      projectId: 'project-1',
      runId: 'run-1',
      sourceContent: JSON.stringify(VALID_PLAN),
      instruction: '改近景',
    })).rejects.toThrow()
  })

  it('accepts a fenced plan envelope but still checks the inner storyboard schema', async () => {
    const fenced = (plan: unknown) => ({ text: '```json\n' + JSON.stringify({ plan }) + '\n```' })
    runSingleShotAgent.mockResolvedValueOnce(fenced(VALID_PLAN)).mockResolvedValueOnce(fenced({ shots: [] }))
    await expect(handleCapabilityApply('production.revise-storyboard', {})).resolves.toEqual({ plan: VALID_PLAN })
    await expect(handleCapabilityApply('production.revise-storyboard', {})).rejects.toThrow()
  })

  it('keeps brief fields in order, skips non-text selling points and returns trimmed script text', async () => {
    runSingleShotAgent.mockResolvedValue({ text: '  稿件  ' })
    const brief = { goal: '试用', audience: 3, channel: '短视频', durationSeconds: 15, sellingPoints: ['甲', null, '乙'] }
    await expect(handleCapabilityApply('production.plan-script', { brief })).resolves.toEqual({ text: '稿件' })
    expect(runSingleShotAgent.mock.calls[0][0].prompt).toContain('目标：试用\n渠道：短视频\n时长：约 15 秒\n卖点：甲、乙')
  })

  it('returns the same canvas node on replay of an approved storyboard operation', async () => {
    const data = { plan: VALID_PLAN, materializationOperationId: 'run-1:revision-2' }
    const canvas = useGenerationCanvasStore.getState()
    const previous = canvas.readDocumentSnapshot()
    try {
      canvas.restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      const first = await handleCapabilityApply('production.materialize-storyboard', data)
      const replay = await handleCapabilityApply('production.materialize-storyboard', data)
      const { nodes } = useGenerationCanvasStore.getState()
      expect(nodes).toHaveLength(1)
      expect(nodes[0]?.prompt).toBe(VALID_PLAN.shots[0].prompt)
      expect(first).toMatchObject({ createdNodeIds: [nodes[0].id], connectedCount: 0 })
      expect(replay).toEqual(first)
    } finally {
      canvas.restoreSnapshot(previous)
    }
  })
})
