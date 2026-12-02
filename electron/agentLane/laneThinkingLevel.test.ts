import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig'
import { openLaneHistory } from './laneHistory.mjs'
import { openLane } from './laneHost.mjs'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) cleanupTestTemp(dir)
})

const reasoningModel: NomiModelConfig = {
  kind: 'openai-responses',
  providerId: 'openai',
  modelId: 'gpt-5-reasoning',
  baseURL: 'http://127.0.0.1:9/v1',
  authType: 'api-key',
  apiKey: 'sk-test-reasoning',
  reasoning: true,
  thinkingLevelMap: {
    off: '',
    low: 'low',
    medium: 'medium',
    high: 'high',
    minimal: null,
    xhigh: null,
    max: null,
  },
}

const nonReasoningModel: NomiModelConfig = {
  kind: 'openai-compatible',
  providerId: 'openai',
  modelId: 'gpt-4o-plain',
  baseURL: 'http://127.0.0.1:9/v1',
  authType: 'api-key',
  apiKey: 'sk-test-plain',
  reasoning: false,
}

describe('agentLane thinkingLevel end-to-end persistence and capability gating', () => {
  it('previews supportedThinkingLevels on cold open, switches models cleanly, and persists thinking-level across reopen', async () => {
    const projectDir = makeTempDir('nomi-lane-thinking-')
    tempDirs.push(projectDir)

    const cold = await openLaneHistory({ projectDir, modelPreview: nonReasoningModel })
    expect(cold.projection().thinking).toEqual({
      supportedLevels: ['off'],
      level: 'off',
      canTurnOff: true,
    })
    await expect(cold.execute({ kind: 'thinking-level', level: 'high' })).rejects.toThrow('agent_lane_invalid_command')

    cold.previewModel?.(reasoningModel)
    expect(cold.projection().thinking).toEqual({
      supportedLevels: ['off', 'low', 'medium', 'high'],
      level: 'off',
      canTurnOff: true,
    })
    await cold.execute({ kind: 'thinking-level', level: 'high' })
    expect(cold.projection().thinking.level).toBe('high')
    await cold.close()

    const live = await openLane({
      projectDir,
      model: reasoningModel,
      fetch: globalThis.fetch,
      systemPrompt: 'You are Nomi.',
      tools: [],
    })
    expect(live.projection().thinking).toEqual({
      supportedLevels: ['off', 'low', 'medium', 'high'],
      level: 'off',
      canTurnOff: true,
    })
    await live.execute({ kind: 'thinking-level', level: 'high' })
    expect(live.projection().thinking.level).toBe('high')
    await expect(live.execute({ kind: 'thinking-level', level: 'xhigh' })).rejects.toThrow('agent_lane_invalid_command')
    await live.close()

    const reopened = await openLane({
      projectDir,
      model: reasoningModel,
      fetch: globalThis.fetch,
      systemPrompt: 'You are Nomi.',
      tools: [],
    })
    expect(reopened.projection().thinking.level).toBe('high')
    await reopened.close()
  })
})
