import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { laneConversationOf } from '../shared/agentLane/laneConversation'
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig'
import { openLaneHistory } from './laneHistory.mjs'
import { openLaneSession } from './laneSession.mjs'
import { openLaneWorkspace } from './laneWorkspace.mjs'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) cleanupTestTemp(dir)
})

async function listRelativeFiles(root: string, prefix = ''): Promise<string[]> {
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return []
    throw error
  }
  const files: string[] = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) files.push(...(await listRelativeFiles(full, rel)))
    else files.push(rel)
  }
  return files.sort()
}

const previewModel: NomiModelConfig = {
  kind: 'openai-responses',
  providerId: 'openai',
  modelId: 'gpt-5-reasoning',
  baseURL: 'http://127.0.0.1:9/v1',
  authType: 'api-key',
  apiKey: 'sk-test-preview',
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

describe('agentLane read-only project open writes zero files until real user interaction (#1713)', () => {
  it('keeps an explicit ID in memory without binding storage until the first writable open', async () => {
    const projectDir = makeTempDir('nomi-lane-readonly-id-')
    tempDirs.push(projectDir)
    const options = { projectDir, createSessionId: '08510000-0000-4000-8000-000000000002' }
    const preview = await openLaneSession({ ...options, readOnly: true })
    try {
      expect(preview.session.manager.getCustomSessionDir()).toBeUndefined()
      expect(preview.sessionId).toBe(options.createSessionId)
      await expect(preview.session.appendCustomEntry('fixture.blocked', {})).rejects.toThrow('agent_lane_read_only')
      expect(preview.session.manager.getEntries()).toEqual([])
      expect(await listRelativeFiles(projectDir)).toEqual([])
    } finally {
      await preview.release()
    }
    const live = await openLaneSession(options)
    try {
      expect(live.sessionId).toBe(preview.sessionId)
      expect(live.session.manager.getSessionFile()).toBe(live.session.metadata.path)
      expect(await fs.readFile(live.session.metadata.path, 'utf8')).toContain(preview.sessionId)
    } finally {
      await live.release()
    }
  })

  it('previews the final V3 entry without repairing it and persists the next write only in a writable session', async () => {
    const projectDir = makeTempDir('nomi-lane-readonly-v3-')
    tempDirs.push(projectDir)
    const original = await openLaneSession({ projectDir })
    const options = { projectDir, sessionId: original.sessionId }
    const file = original.session.metadata.path
    const first = await original.session.appendCustomEntry('fixture.first', { kept: true })
    await original.release()
    // Simulate a complete final JSON object whose trailing newline is missing.
    const saved = await fs.readFile(file)
    expect(saved.at(-1)).toBe(10)
    await fs.truncate(file, saved.length - 1)
    const preview = await openLaneSession({ ...options, readOnly: true })
    try {
      expect(preview.session.manager.isPersisted()).toBe(false)
      expect(preview.session.getEntry(first)).toBeDefined()
      await expect(preview.session.appendCustomEntry('fixture.blocked', {})).rejects.toThrow('agent_lane_read_only')
    } finally {
      await preview.release()
    }
    expect(await fs.readFile(file)).toEqual(saved.subarray(0, -1))
    const writable = await openLaneSession(options)
    const second = await writable.session.appendCustomEntry('fixture.second', {})
    await writable.release()
    const reopened = await openLaneSession(options)
    try {
      expect(reopened.session.manager.getSessionFile()).toBe(file)
      expect(reopened.session.getEntry(first)).toBeDefined()
      expect(reopened.session.getEntry(second)).toBeDefined()
    } finally {
      await reopened.release()
    }
  })

  it('cold read-only open, model preview, and thinking-level preview write nothing to .nomi/, then first prompt persists the exact pre-minted sessionId', async () => {
    const projectDir = makeTempDir('nomi-lane-readonly-cold-')
    tempDirs.push(projectDir)
    const initialFiles = await listRelativeFiles(projectDir)
    expect(initialFiles).toEqual([])

    const http = await createHttpFixture([{ type: 'text', text: 'First persisted reply.' }])
    try {
      const workspace = await openLaneWorkspace({
        projectDir,
        fetch: globalThis.fetch,
        modelPreview: previewModel,
        systemPrompt: 'You are Nomi.',
        tools: [],
      })
      try {
        const conversationBefore = laneConversationOf(workspace.projection())
        expect(conversationBefore).toMatchObject({ laneName: 'main' })
        expect(conversationBefore?.sessionId).toMatch(/^[0-9a-f-]{36}$/i)
        expect(workspace.projection().lanes).toHaveLength(1)

        expect(workspace.previewModel).toBeTypeOf('function')
        workspace.previewModel?.(previewModel)
        await workspace.execute({ kind: 'thinking-level', level: 'high' })
        expect(workspace.projection().active.thinking.level).toBe('high')

        // Read-only browsing must create zero agent-workspace.json, agent-sessions, or .trace files.
        expect(await listRelativeFiles(projectDir)).toEqual(initialFiles)

        // First real user prompt configures the model and materializes the exact same sessionId on disk.
        const liveModel: NomiModelConfig = {
          kind: 'openai-compatible',
          providerId: 'fixture',
          modelId: 'fixture-model',
          baseURL: http.baseURL,
          authType: 'api-key',
          apiKey: 'sk-fixture',
        }
        await workspace.configureModel(liveModel)
        expect(laneConversationOf(workspace.projection())).toEqual(conversationBefore)

        await workspace.execute(
          { kind: 'prompt', text: 'Create first real turn.' },
          { expectedConversation: conversationBefore! },
        )
        const afterFiles = await listRelativeFiles(projectDir)
        expect(afterFiles).toContain('.nomi/agent-workspace.json')
        expect(afterFiles.some((file) => file.startsWith('.nomi/agent-sessions/--nomi-lane-main--/') && file.endsWith(`${conversationBefore!.sessionId}.jsonl`))).toBe(true)
      } finally {
        await workspace.close()
      }
    } finally {
      await http.close()
    }
  })

  it('read-only open of a project with existing session history neither writes .trace files nor creates missing agent-workspace.json', async () => {
    const projectDir = makeTempDir('nomi-lane-readonly-existing-')
    tempDirs.push(projectDir)

    const seeded = await openLaneSession({ projectDir, laneName: 'main' })
    const seededId = seeded.sessionId
    await seeded.release()
    // Ensure neither agent-workspace.json nor .trace exists before the read-only open.
    await fs.rm(path.join(projectDir, '.nomi', 'agent-workspace.json'), { force: true })
    const beforeFiles = await listRelativeFiles(projectDir)
    expect(beforeFiles).toHaveLength(1)

    const history = await openLaneHistory({ projectDir, laneName: 'main', modelPreview: previewModel })
    await history.close()
    expect(await listRelativeFiles(projectDir)).toEqual(beforeFiles)

    const workspace = await openLaneWorkspace({
      projectDir,
      fetch: globalThis.fetch,
      modelPreview: previewModel,
      systemPrompt: 'You are Nomi.',
      tools: [],
    })
    expect(laneConversationOf(workspace.projection())).toEqual({ laneName: 'main', sessionId: seededId })
    await workspace.close()
    expect(await listRelativeFiles(projectDir)).toEqual(beforeFiles)
  })
})
