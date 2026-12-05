import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { seedOldUserData } from '../../tests/world'
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig'
import { openLaneHistory } from './laneHistory.mjs'
import { openLane } from './laneHost.mjs'
import { openLaneWorkspace } from './laneWorkspace.mjs'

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

  it('没选过档的对话不落盘起步档：非推理模型上聊过，再换成关不掉的推理模型，仍从「中」起，不被「关」夹成「低」', async () => {
    const projectDir = makeTempDir('nomi-lane-thinking-unchosen-')
    tempDirs.push(projectDir)
    const server = await createHttpFixture([{ type: 'text', text: 'Done.' }, { type: 'text', text: 'Done.' }])
    try {
      // 默认聊天模型是非推理的（只有「关」）。旧做法在第一次发送时把夹出来的「关」记成这条对话的档。
      const plain: NomiModelConfig = { ...nonReasoningModel, baseURL: server.baseURL }
      // 关不掉的推理模型（形同 GPT-6.1 Sol）：clamp('off') 会往上夹成「低」。
      const cannotTurnOff: NomiModelConfig = {
        ...reasoningModel,
        modelId: 'cannot-turn-off',
        baseURL: server.baseURL,
        thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: null, max: null },
      }
      const live = await openLane({ projectDir, model: plain, fetch: globalThis.fetch, systemPrompt: 'You are Nomi.', tools: [] })
      expect(live.projection().thinking.level).toBe('off')
      await live.execute({ kind: 'prompt', text: 'Say done.' })
      expect(server.requests).toHaveLength(1)
      await live.close()

      const switched = await openLane({ projectDir, model: cannotTurnOff, fetch: globalThis.fetch, systemPrompt: 'You are Nomi.', tools: [] })
      expect(switched.projection().thinking.level).toBe('medium')
      // 用户亲手选的档才记下，并跟着这条对话走：换到非推理模型被夹成「关」，再换回来还是「高」。
      await switched.execute({ kind: 'thinking-level', level: 'high' })
      await switched.execute({ kind: 'prompt', text: 'Say done.' })
      expect(server.requests).toHaveLength(2)
      await switched.close()

      const back = await openLane({ projectDir, model: plain, fetch: globalThis.fetch, systemPrompt: 'You are Nomi.', tools: [] })
      expect(back.projection().thinking.level).toBe('off')
      await back.close()

      const preview = await openLaneHistory({ projectDir, modelPreview: cannotTurnOff })
      expect(preview.projection().thinking.level).toBe('high')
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

  it('第一次发送前换模型：只带用户亲手选的档，不把预览模型夹出来的档当成选择带走', async () => {
    const projectDir = makeTempDir('nomi-lane-thinking-carry-')
    tempDirs.push(projectDir)
    // 只有「低」一档：没选过时预览显示「低」，这是按模型夹出来的，不是用户选的。
    const lowOnly: NomiModelConfig = {
      ...reasoningModel,
      modelId: 'low-only',
      thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: null, xhigh: null, max: null },
    }
    const workspace = await openLaneWorkspace({ projectDir, fetch: globalThis.fetch, modelPreview: lowOnly, systemPrompt: 'You are Nomi.', tools: [] })
    try {
      expect(workspace.projection().active.thinking.level).toBe('low')
      await workspace.configureModel(reasoningModel)
      expect(workspace.projection().active.thinking.level).toBe('medium')
    } finally {
      await workspace.close()
    }

    const chosenDir = makeTempDir('nomi-lane-thinking-carry-chosen-')
    tempDirs.push(chosenDir)
    const chosen = await openLaneWorkspace({ projectDir: chosenDir, fetch: globalThis.fetch, modelPreview: reasoningModel, systemPrompt: 'You are Nomi.', tools: [] })
    try {
      await chosen.execute({ kind: 'thinking-level', level: 'high' })
      await chosen.configureModel(reasoningModel)
      expect(chosen.projection().active.thinking.level).toBe('high')
    } finally {
      await chosen.close()
    }
  })
})
