import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMcpConnectionContext } from './mcpConnectionContext'
import { callMcpLoopbackRpc, createStdioClientGateVerifier, mcpRpcTimeoutMessage, mcpRequestMayHaveRunMessage } from './mcpLoopbackRpcCall'
import { CAPABILITY_DIR_ENV, CODEX_WRITES_PROOF_ENV, ensureToken, signCodexWrites, signMcpClient, verifiedCodexWrites } from './security'

function assertLauncherAcquisitionBoundary(file: string, source: string) {
  if (file === 'lockfile.ts') {
    expect(source, file).toContain('writeJsonFileAtomic(')
    expect(source, file).not.toMatch(/fs\.writeFileSync\s*\(\s*instancePath\(/)
    return
  }
  // 转发口只在真调用时冷启（桥的 offline.boot → ensureLiveInstance），「能证明没写出去才冷启后重发」由桥按
  // outboundRequestWasNeverWritten 判（docs/plan/2026-12-17-mcp-session-home.md）；stdio 启动器每次转发都走 runWithLiveInstance。
  expect(source, file).toContain(file === 'mcpHttpForwarder.ts' ? 'ensureLiveInstance(' : 'runWithLiveInstance(')
  expect(source, file).not.toContain('isConnectionRefused(')
  expect(source, file).not.toMatch(/\battempt\s*>\s*0\b/)
}

const roots: string[] = []

afterEach(() => {
  vi.stubEnv(CAPABILITY_DIR_ENV, undefined)
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function connection() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-mcp-loopback-call-'))
  roots.push(root)
  vi.stubEnv(CAPABILITY_DIR_ENV, path.join(root, 'capability'))
  ensureToken()
  const proof = signMcpClient('codex')!
  return { proof, connection: createMcpConnectionContext({ client: 'codex', proof }) }
}

function capturingFetch(captured: Array<{ url: string; init: RequestInit }>): typeof fetch {
  return (async (url: unknown, init?: RequestInit) => {
    captured.push({ url: String(url), init: init ?? {} })
    return new Response(JSON.stringify({ ok: true, result: { done: true } }), { status: 200 })
  }) as typeof fetch
}

describe('shared MCP loopback RPC call (both launchers go through it)', () => {
  it('forwards planConfirmed AND documentConfirmed, so a user-approved document.write is not 403ed', async () => {
    const identity = connection()
    const captured: Array<{ url: string; init: RequestInit }> = []
    const result = await callMcpLoopbackRpc({
      instance: { port: 4242, token: 'tok' },
      fetchImpl: capturingFetch(captured),
      clientProof: identity.proof,
      connection: identity.connection,
      method: 'document.write',
      params: { projectId: 'p1', operation: 'append', content: 'x' },
      options: { planConfirmed: true, documentConfirmed: true },
    })
    expect(result).toEqual({ done: true })
    expect(captured[0].url).toBe('http://127.0.0.1:4242/rpc')
    expect(JSON.parse(String(captured[0].init.body))).toEqual({
      method: 'document.write',
      params: { projectId: 'p1', operation: 'append', content: 'x' },
      planConfirmed: true,
      documentConfirmed: true,
    })
  })

  it('builds a byte-identical request regardless of which fetch the host injects (appFetch vs native)', async () => {
    const identity = connection()
    const viaNative: Array<{ url: string; init: RequestInit }> = []
    const viaApp: Array<{ url: string; init: RequestInit }> = []
    const base = {
      instance: { port: 1, token: 'tok' },
      clientProof: identity.proof,
      connection: identity.connection,
      method: 'canvas.write',
      params: { a: 1 },
      options: { planConfirmed: true, documentConfirmed: false },
    }
    await callMcpLoopbackRpc({ ...base, fetchImpl: capturingFetch(viaNative) })
    await callMcpLoopbackRpc({ ...base, fetchImpl: capturingFetch(viaApp) })
    const strip = (entry: { url: string; init: RequestInit }) => ({ url: entry.url, headers: entry.init.headers, body: entry.init.body, redirect: entry.init.redirect })
    expect(strip(viaNative[0])).toEqual(strip(viaApp[0]))
  })

  it.each(['nomi_confirm_generation_gate', 'model.onboarding.remove'])('waits without an RPC deadline for %s but relays cancellation', async method => {
    const identity = connection()
    const controller = new AbortController()
    const reason = new Error('caller left')
    const timeout = vi.spyOn(globalThis, 'setTimeout')
    vi.stubEnv('NOMI_RPC_TIMEOUT_MS', '17319')
    try {
      let forwarded: AbortSignal | null | undefined
      const fetchImpl: typeof fetch = async (_url, init) => {
        forwarded = init?.signal
        expect(forwarded?.aborted).toBe(false)
        controller.abort(reason)
        throw forwarded?.reason
      }
      await expect(callMcpLoopbackRpc({
        instance: { port: 4242, token: 'tok' }, clientProof: identity.proof, connection: identity.connection,
        fetchImpl, method, params: {}, options: { signal: controller.signal },
      })).rejects.toBe(reason)
      expect(forwarded).toMatchObject({ aborted: true, reason })
      expect(timeout).not.toHaveBeenCalledWith(expect.any(Function), 17319)
    } finally {
      timeout.mockRestore()
      vi.unstubAllEnvs()
    }
  })

  it('has one timeout message (zh) for both launchers', () => {
    expect(mcpRpcTimeoutMessage(360_000)).toContain('360s')
  })

  it('structure guard: neither launcher builds its own RPC request or calls fetch directly', () => {
    for (const file of ['mcpNodeLauncher.ts', 'mcpStdioServer.ts']) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8')
      expect(source, file).toContain('callMcpLoopbackRpc(')
      expect(source, file).not.toContain('createMcpLoopbackRpcRequest(')
      expect(source, file).not.toMatch(/\b(?:await\s+)?(?:appFetch|fetch)\(`http:\/\/127\.0\.0\.1/)
    }
  })

  const failing = (cause: Record<string, unknown>): typeof fetch => (async () => {
    throw new TypeError("fetch failed", { cause: Object.assign(new Error(String(cause.message ?? "socket")), cause) })
  }) as typeof fetch
  const callWith = (fetchImpl: typeof fetch) => {
    const identity = connection()
    return callMcpLoopbackRpc({
      instance: { port: 4242, token: "tok" }, fetchImpl, clientProof: identity.proof, connection: identity.connection,
      method: "canvas.write", params: {},
    })
  }

  it("says the request may already have run when Nomi drops the connection after delivery", async () => {
    const error = await callWith(failing({ code: "UND_ERR_SOCKET", message: "other side closed" })).catch((e: Error) => e)
    expect((error as Error).message).toBe(mcpRequestMayHaveRunMessage("fetch failed"))
    expect((error as Error).message).toContain("nomi_read")
    expect((error as Error).message).toContain("可能已被 Nomi 执行")
  })

  it("keeps the plain error when the request provably never left (port refused)", async () => {
    const error = await callWith(failing({ code: "ECONNREFUSED", syscall: "connect" })).catch((e: Error) => e)
    expect((error as Error).message).toBe("fetch failed")
  })

  it("attaches a loopback dispatcher with disabled undici 300s headers/body timeouts for every RPC method", async () => {
    const identity = connection()
    const captured: Array<{ url: string; init: RequestInit & { dispatcher?: unknown } }> = []
    await callMcpLoopbackRpc({
      instance: { port: 4242, token: "tok" },
      fetchImpl: capturingFetch(captured),
      clientProof: identity.proof,
      connection: identity.connection,
      method: "nomi_start_generation",
      params: { operationId: "op-1" },
    })
    expect(captured[0].init.dispatcher).toBeDefined()
  })

  it("classifies UND_ERR_HEADERS_TIMEOUT as a timeout rather than a dropped socket", async () => {
    const error = await callWith(failing({ code: "UND_ERR_HEADERS_TIMEOUT", message: "headers timeout" })).catch((e: Error) => e)
    expect((error as Error).message).toContain("超时")
    expect((error as Error).message).not.toContain("连接中断了")
  })

  it("verifies headless stdio client elicitation in-process when GUI is closed and via loopback when GUI is open", async () => {
    const viaLoopback = vi.fn(async () => ({ confirmed: true, receiptId: "r-loop", receiptToken: "t-loop" }))
    const inProcess = vi.fn(async () => ({ confirmed: true, receiptId: "r-local", receiptToken: "t-local" }))
    let guiOpen = false
    const verify = createStdioClientGateVerifier({
      hasLiveGui: () => guiOpen,
      verifyViaLoopback: viaLoopback,
      verifyInProcess: inProcess,
      authenticatedClient: () => "codex",
    })
    const challenge = { handoff: { challengeToken: "tok-1" } }
    const answer = { action: "accept", confirm: true }

    expect(await verify(challenge, answer)).toEqual({ confirmed: true, receiptId: "r-local", receiptToken: "t-local" })
    expect(inProcess).toHaveBeenCalledWith({ challengeToken: "tok-1", authenticatedClient: "codex", answer })
    expect(viaLoopback).not.toHaveBeenCalled()

    guiOpen = true
    expect(await verify(challenge, answer)).toEqual({ confirmed: true, receiptId: "r-loop", receiptToken: "t-loop" })
    expect(viaLoopback).toHaveBeenCalledTimes(1)
  })

  it("verifies legacy codex write proof even on non-stdio transports (NOMI_MCP_STDIO unset)", () => {
    connection()
    vi.stubEnv("NOMI_MCP_STDIO", undefined)
    vi.stubEnv(CODEX_WRITES_PROOF_ENV, signCodexWrites()!)
    try {
      expect(verifiedCodexWrites("codex")).toBe(true)
      expect(verifiedCodexWrites("claude")).toBe(false)
    } finally {
      vi.stubEnv(CODEX_WRITES_PROOF_ENV, undefined)
    }
  })

  it("structure guard: launchers share runWithLiveInstance without duplicate isConnectionRefused or non-atomic advert writes (with RED legacy counterexamples)", () => {
    for (const file of ["mcpNodeLauncher.ts", "mcpHttpForwarder.ts", "lockfile.ts"]) {
      const source = fs.readFileSync(path.join(__dirname, file), "utf8")
      assertLauncherAcquisitionBoundary(file, source)
    }
    expect(() => assertLauncherAcquisitionBoundary("mcpNodeLauncher.ts", `
      let instance = await ensureLiveInstance(signal)
      for (let attempt = 0; ; attempt += 1) {
        try { return await invokeLiveRpc(instance) }
        catch (error) { if (attempt > 0 || !isConnectionRefused(error)) throw error }
      }
    `)).toThrow()
    expect(() => assertLauncherAcquisitionBoundary("lockfile.ts", `
      fs.writeFileSync(instancePath(advertisement.projectsRoot, isDefault), JSON.stringify(advertisement))
    `)).toThrow()
  })
})
