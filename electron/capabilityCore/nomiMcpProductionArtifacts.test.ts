import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createProductionRunRepository } from '../productionRun/productionRunRepository'
import { createProductionRunService } from '../productionRun/productionRunService'
import { describe, expect, it, vi, onTestFinished } from 'vitest'

import { createMcpProtocol, MCP_TOOL_NAMES, type McpTransport } from './mcpProtocol'

type Frame = {
  id?: unknown
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { code?: number; message?: string }
}

function harness() {
  const frames: Frame[] = []
  const invoke = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'production.artifact.read') {
      if (params.projectId === 'other') throw new Error('Production run project mismatch')
      return {
        artifactId: params.artifactId,
        projectId: params.projectId,
        runId: params.runId,
        kind: 'script',
        status: 'adopted',
        version: 2,
        contentHash: 'hash-script-v2',
        source: 'external-mcp',
        content: { title: '雨夜找猫', scenes: [{ id: 's1', text: '便利店门口' }] },
        nomiUri: `nomi://project/${params.projectId}/run/${params.runId}/artifact/${params.artifactId}`,
        openInNomi: `nomi://project/${params.projectId}/run/${params.runId}?artifact=${params.artifactId}`,
      }
    }
    throw new Error(`unexpected invoke: ${method}`)
  })
  const transport: McpTransport = {
    send: (message) => frames.push(message as Frame),
    invoke: invoke as McpTransport['invoke'],
    isAppOpen: () => true,
  }
  const protocol = createMcpProtocol(transport)
  return { frames, invoke, protocol }
}

function nextFrame(frames: Frame[], id: number): Frame {
  const frame = frames.find((item) => item.id === id)
  if (!frame) throw new Error(`missing response ${id}`)
  return frame
}

describe('external MCP production artifact reads', () => {
  it('publishes versioned artifact read tools and the resource template', async () => {
    const { protocol, frames } = harness()
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    protocol.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'resources/templates/list' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    const tools = (nextFrame(frames, 1).result as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }).tools
    // 面收敛：get/read artifact 并入 nomi_read（整体只读）；script/storyboard revision + review 并入 nomi_artifact_review（写）。
    expect(MCP_TOOL_NAMES).toEqual(expect.arrayContaining(['nomi_read', 'nomi_artifact_review']))
    expect(tools.find((tool) => tool.name === 'nomi_read')?.annotations?.readOnlyHint).toBe(true)
    expect(tools.find((tool) => tool.name === 'nomi_artifact_review')?.annotations?.readOnlyHint).toBe(false)

    const templates = (nextFrame(frames, 2).result as { resourceTemplates: Array<{ uriTemplate: string }> }).resourceTemplates
    expect(templates.some((template) => template.uriTemplate === 'nomi://project/{projectId}/run/{runId}/artifact/{artifactId}')).toBe(true)
  })

  it('reads complete structured artifact content with version/hash and a safe deep link', async () => {
    const { protocol, frames, invoke } = harness()
    protocol.handleIncoming({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'nomi_read', arguments: { target: 'artifact_content', projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-script-v2' } },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(invoke).toHaveBeenCalledWith('production.artifact.read', {
      projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-script-v2',
    }, expect.anything())
    const result = nextFrame(frames, 3).result as { content: Array<{ type: string; text: string }>; structuredContent?: { nomiOutcome?: Record<string, unknown> } }
    expect(result.content[0].text).toContain('hash-script-v2')
    expect(result.content[0].text).toContain('雨夜找猫')
    expect(result.content[0].text).toContain('nomi://project/project-1/run/run-1?artifact=artifact-script-v2')
    expect(result.structuredContent?.nomiOutcome).toMatchObject({ artifactId: 'artifact-script-v2', version: 2 })
    expect(result.content[0].text).not.toMatch(/\/Users\/|apiKey|providerUrl|https:\/\//i)
  })

  it('reads the same artifact through the versioned nomi resource URI', async () => {
    const { protocol, frames, invoke } = harness()
    protocol.handleIncoming({
      jsonrpc: '2.0', id: 4, method: 'resources/read',
      params: { uri: 'nomi://project/project-1/run/run-1/artifact/artifact-script-v2' },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(invoke).toHaveBeenCalledWith('production.artifact.read', {
      projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-script-v2',
    })
    const result = nextFrame(frames, 4).result as { contents: Array<{ uri: string; mimeType: string; text: string }> }
    expect(result.contents[0]).toMatchObject({
      uri: 'nomi://project/project-1/run/run-1/artifact/artifact-script-v2',
      mimeType: 'application/json',
    })
    expect(result.contents[0].text).toContain('hash-script-v2')
  })

  it('preserves author keys and blocks legacy envelope secrets and local paths in resource payloads', async () => {
    const { protocol, frames, invoke } = harness()
    invoke.mockResolvedValueOnce({
      artifactId: 'artifact-script-v2', projectId: 'project-1', runId: 'run-1', kind: 'script', version: 2,
      content: { title: 'safe', scenes: [], key: 'author-key', token: 'night', providerUrl: 'https://example.com/ref.png?key=abc123def456' } as never,
      sourcePath: '/home/fixture/private/script.json', providerUrl: 'https://provider.example/run?signature=private',
      apiKey: 'do-not-leak', authorization: 'Bearer secret',
    } as never)
    protocol.handleIncoming({
      jsonrpc: '2.0', id: 5, method: 'resources/read',
      params: { uri: 'nomi://project/project-1/run/run-1/artifact/artifact-script-v2' },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    const result = nextFrame(frames, 5).result as { contents: Array<{ text: string }> }
    expect(JSON.parse(result.contents[0].text).content).toEqual({
      title: 'safe', scenes: [], key: 'author-key', token: 'night', providerUrl: 'https://example.com/ref.png?key=abc123def456',
    })
    expect(result.contents[0].text).not.toContain('/home/fixture/private')
    expect(result.contents[0].text).not.toContain('do-not-leak')
    expect(result.contents[0].text).not.toContain('provider.example')
  })

  it.each([
    ['zh-CN', '开场镜头，联系手机 13812345678，邮箱 creator@example.com，参考图 https://example.com/ref.png?key=abc123def456，气氛关键词 token: 夜景，慢推。'],
    ['en', 'Opening shot, phone 13812345678, email creator@example.com, reference https://example.com/ref.png?key=abc123def456, mood token: night, slow push.'],
  ] as const)('reads and revises the persisted author body via both MCP reads (%s)', async (locale, manuscript)  => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-artifact-author-'))
    onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }))
    const repository = createProductionRunRepository({ projectDirResolver: () => root })
    const ids = { projectId: 'project-1', runId: 'run-1' }
    const run = repository.create({ ...ids, playbook: { name: 'brand.promo', version: '1.0.0' }, origin: { host: 'codex' }, brief: { goal: 'Product promo', durationSeconds: 60 } })
    const artifactId = 'artifact-script-v1'
    const projectRelativePath = '.nomi/runs/run-1/script-v1.json'
    fs.mkdirSync(path.dirname(path.join(root, projectRelativePath)), { recursive: true })
    fs.writeFileSync(path.join(root, projectRelativePath), JSON.stringify({ content: manuscript }))
    repository.execute(ids.projectId, ids.runId, {
      commandId: 'script-proposed', expectedRevision: run.revision, type: 'plan.proposed',
      payload: { artifacts: [{ artifactId, stageId: 'script', kind: 'script', status: 'candidate', version: 1,
        contentHash: 'hash-v1', projectRelativePath, createdAt: run.createdAt }] }, issuedAt: run.createdAt,
    })
    const service = createProductionRunService({
      repository, projectRootResolver: () => root,
      requestRenderer: async (method, payload) => {
        expect(method).toBe('production.revise-script')
        expect(payload).toMatchObject({ sourceContent: manuscript })
        return { text: (payload as { instruction: string }).instruction }
      },
    })
    const frames: Frame[] = []
    const protocol = createMcpProtocol({
      getLocale: () => locale, isAppOpen: () => true, send: frame => frames.push(frame as Frame),
      invoke: async (method, params) => {
        if (method === 'production.artifact.read') return service.readArtifactContent(ids.projectId, ids.runId, String(params.artifactId))
        if (method === 'production.artifact.revise') return service.requestArtifactRevision({
          ...ids, artifactId: String(params.artifactId), expectedVersion: Number(params.expectedVersion),
          instruction: String(params.instruction), kind: 'script',
        })
        throw new Error('Unexpected method')
      },
    })
    onTestFinished(() => protocol.dispose())
    const read = { ...ids, artifactId }
    protocol.handleIncoming({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: {
      name: 'nomi_read', arguments: { target: 'artifact_content', ...read },
    } })
    protocol.handleIncoming({ jsonrpc: '2.0', id: 21, method: 'resources/read', params: {
      uri: 'nomi://project/project-1/run/run-1/artifact/artifact-script-v1',
    } })
    await vi.waitFor(() => { expect(frames).toHaveLength(2) })
    const body = (nextFrame(frames, 20).result as { structuredContent: { nomiOutcome: { content: string } } }).structuredContent.nomiOutcome.content
    const resource = (nextFrame(frames, 21).result as { contents: Array<{ text: string }> }).contents[0]
    expect(body).toBe(manuscript)
    expect(JSON.parse(resource.text).content).toBe(manuscript)
    const edited = body.replace(/开场镜头|Opening shot/, 'Final shot')
    protocol.handleIncoming({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: {
      name: 'nomi_artifact_review', arguments: { ...read, leaseHandle: 'lease-1', action: 'revise',
        kind: 'script', expectedVersion: 1, instruction: edited },
    } })
    await vi.waitFor(() => { expect(frames).toHaveLength(3) })
    expect(nextFrame(frames, 22).result).toMatchObject({ structuredContent: { nomiOutcome: { content: edited, version: 2 } } })
    expect(service.readArtifactContent(ids.projectId, ids.runId, 'artifact-script-v2').content).toBe(edited)
  })

  it('returns the original storyboard plan object and its author keys through both read surfaces', async () => {
    const { protocol, frames, invoke } = harness()
    const plan = { title: '雨夜', shots: [{ key: 'shot-1', token: '夜景', prompt: '参考图 https://example.com/ref.png?key=abc123def456，慢推。' }] }
    const snapshot = { projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-storyboard-v1',
      kind: 'storyboard', status: 'adopted', version: 1, contentHash: 'a'.repeat(64), plan }
    invoke.mockResolvedValueOnce(snapshot as never).mockResolvedValueOnce(snapshot as never)
    protocol.handleIncoming({ jsonrpc: '2.0', id: 30, method: 'tools/call', params: {
      name: 'nomi_read', arguments: { target: 'artifact_content', projectId: snapshot.projectId, runId: snapshot.runId, artifactId: snapshot.artifactId },
    } })
    protocol.handleIncoming({ jsonrpc: '2.0', id: 31, method: 'resources/read', params: {
      uri: 'nomi://project/project-1/run/run-1/artifact/artifact-storyboard-v1',
    } })
    await vi.waitFor(() => { expect(frames).toHaveLength(2) })
    expect(nextFrame(frames, 30).result).toMatchObject({ structuredContent: { nomiOutcome: { content: plan, contentHash: snapshot.contentHash } } })
    const resource = (nextFrame(frames, 31).result as { contents: Array<{ text: string }> }).contents[0]
    expect(JSON.parse(resource.text)).toMatchObject({ plan, contentHash: snapshot.contentHash })
  })

  it('does not trust a forged openInNomi value from a legacy projection', async () => {
    const { protocol, frames, invoke } = harness()
    invoke.mockResolvedValueOnce({
      artifactId: 'artifact-script-v2', projectId: 'project-1', runId: 'run-1', kind: 'script', status: 'adopted',
      version: 2, contentHash: 'hash-script-v2', source: 'fixture', nomiUri: 'nomi://artifact-script-v2', content: { title: 'safe', scenes: [] }, openInNomi: 'javascript:alert(1)',
    })
    protocol.handleIncoming({
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'nomi_read', arguments: { target: 'artifact_content', projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-script-v2' } },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const result = nextFrame(frames, 6).result as { content: Array<{ text: string }>; structuredContent?: { nomiOutcome?: { openInNomi?: unknown } } }
    expect(result.content[0].text).not.toContain('javascript:')
    expect(result.structuredContent?.nomiOutcome?.openInNomi).toBeUndefined()
  })

  it('preserves brief and direction artifact bodies verbatim across zh-CN and en reads', async () => {
    const sample = '开场镜头，联系手机 13812345678，邮箱 creator@example.com，参考图 https://example.com/ref.png?key=abc123def456，气氛关键词 token: 夜景，慢推。'
    for (const locale of ['zh-CN', 'en'] as const) {
      const frames: Frame[] = []
      const invoke = vi.fn(async (_method: string, params: Record<string, unknown>) => {
        if (params.artifactId === 'artifact-brief-v1') {
          return {
            artifactId: 'artifact-brief-v1', projectId: 'project-1', runId: 'run-1', kind: 'brief', status: 'adopted',
            version: 1, contentHash: 'hash-brief-v1', brief: { goal: sample, notes: sample },
          }
        }
        return {
          artifactId: 'artifact-direction-v1', projectId: 'project-1', runId: 'run-1', kind: 'direction', status: 'candidate',
          version: 1, contentHash: 'hash-direction-v1', brief: { goal: sample }, statusReason: 'awaiting_direction',
          candidates: [
            { key: 'noir', title: `夜景方案 ${sample}`, oneLiner: sample },
            { key: 'warm', title: '暖调方案', oneLiner: '慢推收尾' },
          ],
        }
      })
      const protocol = createMcpProtocol({
        send: (message) => frames.push(message as Frame),
        invoke: invoke as McpTransport['invoke'],
        isAppOpen: () => true,
        locale,
      } as McpTransport)

      protocol.handleIncoming({ jsonrpc: '2.0', id: 40, method: 'tools/call', params: {
        name: 'nomi_read', arguments: { target: 'artifact_content', projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-brief-v1' },
      } })
      protocol.handleIncoming({ jsonrpc: '2.0', id: 41, method: 'resources/read', params: {
        uri: 'nomi://project/project-1/run/run-1/artifact/artifact-brief-v1',
      } })
      protocol.handleIncoming({ jsonrpc: '2.0', id: 42, method: 'resources/read', params: {
        uri: 'nomi://project/project-1/run/run-1/artifact/artifact-direction-v1',
      } })
      protocol.handleIncoming({ jsonrpc: '2.0', id: 43, method: 'tools/call', params: {
        name: 'nomi_read', arguments: { target: 'artifact_content', projectId: 'project-1', runId: 'run-1', artifactId: 'artifact-direction-v1' },
      } })
      await vi.waitFor(() => { expect(frames).toHaveLength(4) })

      const briefTool = nextFrame(frames, 40).result as { content: Array<{ text: string }>; structuredContent?: { nomiOutcome?: { content?: unknown } } }
      expect(briefTool.content[0].text).toContain(sample)
      expect(briefTool.structuredContent?.nomiOutcome?.content).toEqual({ goal: sample, notes: sample })
      const briefResource = JSON.parse((nextFrame(frames, 41).result as { contents: Array<{ text: string }> }).contents[0].text)
      expect(briefResource.brief).toEqual({ goal: sample, notes: sample })
      const directionResource = JSON.parse((nextFrame(frames, 42).result as { contents: Array<{ text: string }> }).contents[0].text)
      expect(directionResource.brief).toEqual({ goal: sample })
      expect(directionResource.candidates[0]).toEqual({ key: 'noir', title: `夜景方案 ${sample}`, oneLiner: sample })
      const directionTool = nextFrame(frames, 43).result as { content: Array<{ text: string }>; structuredContent?: { nomiOutcome?: { content?: unknown } } }
      expect(directionTool.content[0].text).toContain(sample)
      expect(directionTool.structuredContent?.nomiOutcome?.content).toEqual({
        brief: { goal: sample },
        candidates: [
          { key: 'noir', title: `夜景方案 ${sample}`, oneLiner: sample },
          { key: 'warm', title: '暖调方案', oneLiner: '慢推收尾' },
        ],
      })
    }
  })
})
