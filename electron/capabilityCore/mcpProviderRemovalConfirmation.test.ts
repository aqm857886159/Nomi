import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mutateCatalog, readCatalog } from '../catalog/catalogStore'
import { acceptRemoval, callRemovalTool, removalSession } from './__tests__/providerRemovalHarness'
import { currentCatalogFingerprint } from './modelOnboarding/dispatch'
import { handleProviderRemovalConfirmation } from './mcpProviderRemovalConfirmation'
import { callMcpLoopbackRpc } from './mcpLoopbackRpcCall'
import { MCP_CAPABILITY_RESOLVER } from './mcpCapabilityProjection'
import { startRpcServer } from './rpcServer'
import { CAPABILITY_DIR_ENV } from './security'

vi.mock('electron', async (original) => ({
  ...await original<Record<string, unknown>>(),
  app: { getPath: () => process.env.NOMI_SETTINGS_DIR, getAppPath: () => process.cwd() },
  ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`enc:${value}`),
    decryptString: (value: Buffer) => value.toString().slice(4),
  },
}))

let root: string
const vendorKey = 'relay'
const request = () => ({ vendorKey, ifUnchanged: currentCatalogFingerprint() })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-provider-removal-'))
  vi.stubEnv('NOMI_SETTINGS_DIR', root)
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(root, 'capability'))
  mutateCatalog(tx => {
    tx.upsertVendor({ key: vendorKey, name: vendorKey, baseUrlHint: 'https://example.test/v1', authType: 'bearer' })
    tx.upsertApiKey(vendorKey, { apiKey: 'private-test-value' })
    for (const modelKey of ['a', 'b', 'c']) tx.upsertModel({ vendorKey, modelKey, kind: 'image' })
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('nomi_remove_provider through the MCP protocol', () => {
  it.each([
    { answer: null, code: 'approval_required' },
    { answer: { action: 'decline' }, code: 'declined' },
    { answer: { action: 'cancel' }, code: 'cancelled' },
    { answer: { action: 'accept', content: { confirm: false } }, code: 'declined' },
    { answer: { action: 'accept' }, code: 'approval_required' },
  ])('does not convert tool permission into consent for $answer', async ({ answer, code }) => {
    const before = readCatalog()
    const invoke = vi.fn(removalSession().invoke)
    const { result, prompts } = await callRemovalTool(request(), answer, invoke)
    expect(prompts).toHaveLength(answer ? 1 : 0)
    expect(result).toMatchObject({ isError: true, structuredContent: { ok: false, code, nextAction: expect.any(String) } })
    expect(invoke.mock.calls.map(([method]) => method)).not.toContain('model.onboarding.remove')
    expect(readCatalog()).toEqual(before)
  })

  it('rejects stale, missing, malformed and forged inputs before prompting', async () => {
    const before = readCatalog()
    for (const [args, code] of [
      [{ ...request(), ifUnchanged: 'stale' }, 'stale_fingerprint'],
      [{ ...request(), vendorKey: 'missing' }, 'not_found'],
      [{ ...request(), modelKeys: ['a', 'missing'] }, 'not_found'],
      [{ ...request(), modelKeys: [] }, 'invalid_scope'],
      [{ ...request(), modelKeys: ['a', null] }, 'invalid_scope'],
      [{ ...request(), modelKeys: [' '] }, 'invalid_scope'],
      [{ ...request(), receiptToken: 'forged' }, 'invalid_scope'],
    ] as const) {
      const { result, prompts } = await callRemovalTool(args, acceptRemoval)
      expect(prompts).toEqual([])
      expect(result).toMatchObject({ isError: true, structuredContent: { ok: false, code } })
    }
    expect(readCatalog()).toEqual(before)
  })

  it.each(['stale_fingerprint', 'not_found', 'invalid_scope', 'approval_required', 'declined', 'cancelled', 'expired', 'replay_rejected'])(
    'marks %s as an MCP execution error without losing the recovery step', (code) => {
      const failure = { ok: false, code, message: 'Nothing was removed.', nextAction: 'Review the request with the user.' }
      const tool = MCP_CAPABILITY_RESOLVER.resolve('nomi_remove_provider')!
      const result = tool.presentResult(failure)
      expect(result).toMatchObject({ isError: true, structuredContent: failure })
      expect(JSON.parse(result.content[0].text)).toEqual(failure)
    },
  )

  it.each(['expired', 'replay_rejected'])('reports %s when a receipt becomes unusable before execution', async (code) => {
    const before = readCatalog()
    const { invoke } = removalSession()
    const execute = 'model.onboarding.remove'
    const args = { ...request(), modelKeys: ['a'] }
    const { result, prompts } = await callRemovalTool(args, acceptRemoval, async (method, params) => {
      if (method === execute) {
        if (code === 'expired') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
        else {
          // The first attempt tries to widen the subset. It must fail and consume the receipt.
          expect(await invoke(method, { ...params, request: request() })).toMatchObject({ ok: false, code: 'invalid_scope' })
        }
      }
      return invoke(method, params)
    })
    expect(prompts).toHaveLength(1)
    expect(result).toMatchObject({ isError: true, structuredContent: { ok: false, code, nextAction: expect.any(String) } })
    expect(readCatalog()).toEqual(before)
  })

  it('does not redeem an affirmative answer that arrived after cancellation', async () => {
    const controller = new AbortController()
    const before = readCatalog()
    const invoke = vi.fn(removalSession().invoke)
    const result = await handleProviderRemovalConfirmation(request(), invoke, {
      supportsForm: () => true,
      booleanConfirm: async () => {
        controller.abort()
        return { supported: true, confirmed: true, action: 'accept', answer: { action: 'accept', confirm: true } }
      },
      requestUrl: async () => ({ supported: false }),
      notifyComplete: async () => undefined,
    }, 'en', controller.signal)
    expect(result).toMatchObject({ ok: false, code: 'cancelled' })
    expect(invoke.mock.calls.map(([method]) => method)).toEqual(['model.onboarding.remove.challenge'])
    expect(readCatalog()).toEqual(before)
  })

  it('asks once about the exact subset, retains keys and keeps transport tokens private', async () => {
    const before = readCatalog()
    const { result, prompts } = await callRemovalTool({ ...request(), modelKeys: ['b', 'a', 'b'] }, acceptRemoval)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(vendorKey)
    expect(prompts[0]).toContain('"a", "b"')
    expect(prompts[0]).toMatch(/keep/i)
    expect(result.isError).not.toBe(true)
    expect(result.structuredContent).toMatchObject({ ok: true, state: { deletedModelKeys: ['a', 'b'] }, nextAction: { kind: 'none' } })
    expect(JSON.stringify({ prompts, result })).not.toMatch(/receiptToken|challengeToken|private-test-value/)
    expect(readCatalog().apiKeysByVendor).toEqual(before.apiKeysByVendor)
    expect(readCatalog().models.filter(row => row.vendorKey === vendorKey).map(row => row.modelKey)).toEqual(['c'])
  })

  it('keeps the verified connection across loopback RPC and surfaces inner failures before a real approved deletion', async () => {
    const { token, proof, connection, projectSession } = removalSession()
    const server = await startRpcServer({
      runTask: async () => { throw new Error('Removal cannot start a task') },
      projectSessionAuthority: projectSession.authority,
      approvalPolicy: () => ({ mode: 'direct' }),
    })
    try {
      const invoke = (method: string, params: Record<string, unknown>) => callMcpLoopbackRpc({
        instance: { token, port: server.port }, fetchImpl: fetch, clientProof: proof, connection, method, params,
      })
      const args = request()
      for (const method of ['model.onboarding.remove', 'model.onboarding.remove.challenge', 'model.onboarding.remove.approve']) {
        const response = await fetch(`http://127.0.0.1:${server.port}/rpc`, {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ method, params: args, planConfirmed: true, documentConfirmed: true }),
        })
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ ok: false })
      }
      const stale = await callRemovalTool({ ...args, ifUnchanged: 'stale' }, acceptRemoval, invoke)
      expect(stale.result).toMatchObject({ isError: true, structuredContent: { ok: false, code: 'stale_fingerprint' } })
      expect(await invoke('model.onboarding.remove', args)).toMatchObject({ ok: false, code: 'approval_required' })
      expect(readCatalog().apiKeysByVendor[vendorKey]).toBeDefined()
      const { result, prompts } = await callRemovalTool(args, acceptRemoval, invoke, 'zh-CN')
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).toMatch(/relay.*全部.*密钥/)
      expect(result.isError).not.toBe(true)
      expect(result.structuredContent).toMatchObject({ ok: true, nextAction: { kind: 'none' } })
      expect(readCatalog().apiKeysByVendor[vendorKey]).toBeUndefined()
      expect(readCatalog().vendors.some(row => row.key === vendorKey)).toBe(false)
    } finally {
      await server.close()
    }
  })
})
