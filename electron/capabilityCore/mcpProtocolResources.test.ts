import { desktopT } from '../desktopStrings'
import { ProtocolError, ProtocolErrorCode, ResourceNotFoundError } from '@modelcontextprotocol/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMcpProtocol, type McpTransport } from './mcpProtocol'

type RpcFrame = {
  id?: unknown
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

const PACKAGE_VERSION = 'nomi-skill-v1'
const SKILL_HASH = 'a'.repeat(64)

function createHarness(
  invokeImpl: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  locale: 'zh-CN' | 'en' = 'zh-CN',
) {
  const frames = new Map<unknown, RpcFrame>()
  const waiters = new Map<unknown, (frame: RpcFrame) => void>()
  const transport: McpTransport = {
    send: (msg) => {
      const frame = msg as RpcFrame
      if (frame.id === undefined) return
      const resolve = waiters.get(frame.id)
      if (resolve) {
        waiters.delete(frame.id)
        resolve(frame)
      } else {
        frames.set(frame.id, frame)
      }
    },
    invoke: vi.fn(invokeImpl),
    isAppOpen: () => true,
    getLocale: () => locale,
  }
  const protocol = createMcpProtocol(transport)
  const call = (id: number, method: string, params: Record<string, unknown>) => {
    const response = frames.get(id)
      ? Promise.resolve(frames.get(id)!)
      : new Promise<RpcFrame>((resolve) => {
          waiters.set(id, resolve)
        })
    protocol.handleIncoming({ jsonrpc: '2.0', id, method, params })
    return response
  }
  return { protocol, call }
}

let activeProtocol: ReturnType<typeof createMcpProtocol> | null = null
afterEach(() => {
  activeProtocol?.dispose()
  activeProtocol = null
})

describe('MCP resources/read error normalization (G11)', () => {
  it('throws SDK ResourceNotFoundError with { uri } when skill or artifact is missing', async () => {
    const skillUri = `nomi-skill://missing-skill/${PACKAGE_VERSION}/${SKILL_HASH}`
    const artifactUri = 'nomi://project/project-1/run/run-1/artifact/missing-artifact'
    const validSkillUri = `nomi-skill://existing-skill/${PACKAGE_VERSION}/${SKILL_HASH}`
    const validArtifactUri = 'nomi://project/project-1/run/run-1/artifact/artifact-1'

    const { protocol, call } = createHarness(async (method, params) => {
      if (method === 'skills.read') {
        if (params.directoryName === 'existing-skill') return { directoryName: 'existing-skill', body: '# Ready' }
        return null
      }
      if (method === 'production.artifact.read') {
        if (params.artifactId === 'artifact-1') {
          return { artifactId: 'artifact-1', projectId: 'project-1', runId: 'run-1', kind: 'script', version: 1, content: { title: 'ok' } }
        }
        throw new Error(`Production artifact not found in run ${String(params.runId)}: ${String(params.artifactId)}`)
      }
      throw new Error(`unexpected ${method}`)
    })
    activeProtocol = protocol

    // Valid reads continue to succeed.
    const okSkill = await call(1, 'resources/read', { uri: validSkillUri })
    expect(okSkill.error).toBeUndefined()
    expect((okSkill.result as { contents: Array<{ text: string }> }).contents[0].text).toBe('# Ready')

    const okArtifact = await call(2, 'resources/read', { uri: validArtifactUri })
    expect(okArtifact.error).toBeUndefined()
    expect((okArtifact.result as { contents: Array<{ text: string }> }).contents[0].text).toContain('artifact-1')

    // Missing skill -> ResourceNotFoundError with { uri }
    const missingSkill = await call(3, 'resources/read', { uri: skillUri })
    expect(missingSkill.error?.code).toBe(ProtocolErrorCode.InvalidParams)
    expect(missingSkill.error?.data).toEqual({ uri: skillUri })
    expect(missingSkill.error?.message).toContain(desktopT('resource.noSkill', {}, 'zh-CN'))
    const reconstructedSkillErr = ProtocolError.fromError(
      missingSkill.error!.code!,
      missingSkill.error!.message!,
      missingSkill.error!.data,
    )
    expect(ResourceNotFoundError.isInstance(reconstructedSkillErr)).toBe(true)
    expect((reconstructedSkillErr as ResourceNotFoundError).uri).toBe(skillUri)

    // Missing artifact -> ResourceNotFoundError with { uri }
    const missingArtifact = await call(4, 'resources/read', { uri: artifactUri })
    expect(missingArtifact.error?.code).toBe(ProtocolErrorCode.InvalidParams)
    expect(missingArtifact.error?.data).toEqual({ uri: artifactUri })
    const reconstructedArtifactErr = ProtocolError.fromError(
      missingArtifact.error!.code!,
      missingArtifact.error!.message!,
      missingArtifact.error!.data,
    )
    expect(ResourceNotFoundError.isInstance(reconstructedArtifactErr)).toBe(true)
    expect((reconstructedArtifactErr as ResourceNotFoundError).uri).toBe(artifactUri)
  })

  it('normalizes missing results and backend errors using the requested URI and locale', async () => {
    const skill = `nomi-skill://missing/${PACKAGE_VERSION}/${SKILL_HASH}`
    const artifact = 'nomi://project/p1/run/r1/artifact/a1'
    const invoke = vi.fn<() => Promise<unknown>>()
    const { protocol, call } = createHarness(invoke, 'en')
    activeProtocol = protocol
    let id = 0
    for (const uri of [skill, artifact]) {
      for (const error of [null, { status: 404 }, { httpStatus: 404 }, { code: 'ENOENT' }, { code: 'not_found' },
        { code: 'resource_not_found' }, new Error('未找到文件'), new ResourceNotFoundError('internal://other', 'missing')]) {
        if (error === null) invoke.mockResolvedValueOnce(null)
        else invoke.mockRejectedValueOnce(error)
        const response = await call(++id, 'resources/read', { uri })
        expect(response.error?.data).toEqual({ uri })
        expect(response.error?.message).toContain(uri === skill ? desktopT('resource.noSkill', {}, 'en') : desktopT('resource.noArtifact', {}, 'en'))
      }
      for (const error of [{ httpStatus: 501 }, { code: 'ECONNREFUSED' }]) {
        invoke.mockRejectedValueOnce(error)
        const response = await call(++id, 'resources/read', { uri })
        expect(response.error?.code).toBe(ProtocolErrorCode.InvalidParams)
        expect(response.error?.data).toBeUndefined()
      }
    }
  })

  it('keeps plain ProtocolError(InvalidParams) for malformed URIs and unavailable backend services', async () => {
    const { protocol, call } = createHarness(async () => {
      throw new Error('Versioned artifact reads are unavailable')
    })
    activeProtocol = protocol

    for (const [id, uri] of [
      [10, 'nomi-skill://bad'],
      [11, 'nomi://project/only-project'],
      [12, 'file:///etc/passwd'],
      [13, 'nomi://project/project-1/run/run-1/artifact/artifact-1'],
    ] as const) {
      const res = await call(id, 'resources/read', { uri })
      expect(res.error?.code).toBe(ProtocolErrorCode.InvalidParams)
      expect(res.error?.data).toBeUndefined()
      const reconstructed = ProtocolError.fromError(res.error!.code!, res.error!.message!, res.error!.data)
      expect(ResourceNotFoundError.isInstance(reconstructed)).toBe(false)
    }
  })
})
