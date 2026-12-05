import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { seedOldUserData } from '../../tests/world'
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
    // 没存过档的对话从默认档「中」起步（laneThinkingStart，照 pi sdk.js），能关的模型也一样——不再把「没存过」读成「关」。
    expect(cold.projection().thinking).toEqual({
      supportedLevels: ['off', 'low', 'medium', 'high'],
      level: 'medium',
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
      level: 'medium',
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

  it('起步档在第一次真实发送时落盘：之后换成能力表不同的模型，按存的档夹，不跟着新表重算', async () => {
    const projectDir = makeTempDir('nomi-lane-thinking-pin-')
    tempDirs.push(projectDir)
    const server = await createHttpFixture([{ type: 'text', text: 'Done.' }])
    try {
      // 只有「低」一档的表：没存过时起步档被夹成「低」。
      const lowOnly: NomiModelConfig = {
        ...reasoningModel,
        modelId: 'low-only',
        baseURL: server.baseURL,
        thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: null, xhigh: null, max: null },
      }
      const live = await openLane({ projectDir, model: lowOnly, fetch: globalThis.fetch, systemPrompt: 'You are Nomi.', tools: [] })
      expect(live.projection().thinking.level).toBe('low')
      await live.execute({ kind: 'prompt', text: 'Say done.' })
      expect(server.requests).toHaveLength(1)
      await live.close()

      // 换成能关、有「中」的表：没落盘的话会按默认档重算成「中」；落了盘就还是这条对话起步时的「低」。
      const reopened = await openLane({ projectDir, model: reasoningModel, fetch: globalThis.fetch, systemPrompt: 'You are Nomi.', tools: [] })
      expect(reopened.projection().thinking.level).toBe('low')
      await reopened.close()

      const preview = await openLaneHistory({ projectDir, modelPreview: reasoningModel })
      expect(preview.projection().thinking.level).toBe('low')
      await preview.close()
    } finally {
      await server.close()
    }
  })

  it('老用户升级（真实 v0.24.1 项目）：旧会话没有档位条目，按默认档起步，只读打开不写盘', async () => {
    const world = seedOldUserData('projects/v0.24.1-readonly-open')
    tempDirs.push(world.rootDir)
    const folder = fs.readdirSync(world.projectsDir).find((name) => fs.existsSync(path.join(world.projectsDir, name, '.nomi/agent-sessions')))
    expect(folder).toBeTruthy()
    const projectDir = path.join(world.projectsDir, folder!)
    const sessionsDir = path.join(projectDir, '.nomi/agent-sessions')
    const before = fs.readdirSync(sessionsDir, { recursive: true }).map(String).sort()
    const bytes = (rel: string) => fs.readFileSync(path.join(sessionsDir, rel), 'utf8')
    const jsonl = before.filter((rel) => rel.endsWith('.jsonl') && !rel.includes('.trace'))
    expect(jsonl.length).toBeGreaterThan(0)
    const original = jsonl.map(bytes)
    expect(original.join('\n')).not.toContain('thinking_level_change')

    const cannotTurnOff: NomiModelConfig = {
      ...reasoningModel,
      modelId: 'gpt-6.1-sol',
      thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
    }
    const preview = await openLaneHistory({ projectDir, modelPreview: cannotTurnOff })
    // 打开的是旧版落的那份会话，不是新建的空会话。
    expect(jsonl.some((rel) => rel.includes(preview.sessionId))).toBe(true)
    expect(preview.projection().thinking.level).toBe('medium')
    preview.previewModel?.(reasoningModel)
    expect(preview.projection().thinking.level).toBe('medium')
    await preview.close()

    expect(fs.readdirSync(sessionsDir, { recursive: true }).map(String).sort()).toEqual(before)
    expect(jsonl.map(bytes)).toEqual(original)
  })
})
