// pi 1.7.0 核心引擎端到端确定性回归套件：
//   1. `@google/genai@3.6.1` 原生自定义 `fetch` 透传 + `googleGenerativeBaseUrl` `/v1beta` 归一 + 原生 PDF `inlineData` 注入；
//   2. Windows `powershell` 工具装配、毫秒超时换算与 `pi-schema@1.7.0` 严格入参边界拦截。
import fs from 'node:fs'
import { describe, expect, it, afterEach } from 'vitest'
import { createModels } from '@earendil-works/pi-ai'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { injectPdfPayload } from '../ai/nativePdfPayload'
import { googleGenerativeBaseUrl, nomiModelConfigFor } from '../ai/vendorModelConnection'
import type { Model as CatalogModel, Vendor } from '../catalog/types'
import { createLaneRepeatedFailureTracker } from './laneRepeatedFailure.mjs'
import { createLaneTurnBudget } from './laneTurnBudget.mjs'
import { createLaneToolInputBoundary } from './laneToolInputBoundary.mjs'
import { createLaneNativeAssembly } from './laneNativeAssembly.mts'
import { createNomiProvider } from './laneModelProvider.mjs'
import { openLaneSession } from './laneSession.mjs'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('pi 1.7.0 runtime regression (Google fetch/PDF + Windows PowerShell)', () => {
  it('routes google-generative-ai through @google/genai@3.6.1 custom fetch with /v1beta normalization and native PDF inlineData', async () => {
    expect(googleGenerativeBaseUrl('https://gemini-proxy.example.com')).toBe('https://gemini-proxy.example.com/v1beta')
    expect(googleGenerativeBaseUrl('https://generativelanguage.googleapis.com/v1beta/')).toBe('https://generativelanguage.googleapis.com/v1beta')

    const vendor = {
      key: 'gemini-vendor',
      baseUrlHint: 'https://gemini-proxy.example.com',
      providerKind: 'openai-compatible',
      authType: 'api-key',
    } as unknown as Vendor
    const catalogModel = {
      modelKey: 'gemini-2.5-pro',
      kind: 'text',
      meta: { textProtocol: 'google-generative-ai', maxOutputTokens: 2048 },
    } as unknown as CatalogModel
    const config = nomiModelConfigFor(vendor, catalogModel, 'AIza-fixture-key')
    expect(config.kind).toBe('google-generative-ai')
    expect(config.baseURL).toBe('https://gemini-proxy.example.com/v1beta')

    const capturedRequests: Array<{ url: string; body: Record<string, unknown> }> = []
    const customFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const rawBody = typeof init?.body === 'string'
        ? init.body
        : init?.body
          ? Buffer.from(init.body as ArrayBuffer).toString('utf8')
          : '{}'
      capturedRequests.push({ url, body: JSON.parse(rawBody) as Record<string, unknown> })
      const sseChunk = JSON.stringify({
        candidates: [{
          content: { role: 'model', parts: [{ text: 'PDF analyzed via custom fetch.' }] },
          finishReason: 'STOP',
        }],
        usageMetadata: { promptTokenCount: 42, candidatesTokenCount: 7, totalTokenCount: 49 },
      })
      return new Response(`data: ${sseChunk}\n\n`, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    }

    const { provider, model, credentials } = await createNomiProvider(config, customFetch)
    const models = createModels({ credentials })
    models.setProvider(provider)

    const pdfBase64 = Buffer.from('%PDF-1.4 fixture').toString('base64')
    const stream = models.streamSimple(
      model,
      {
        systemPrompt: 'Read attached PDF.',
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: '[PDF:treatment]' },
            { type: 'text', text: 'Summarize treatment.pdf' },
          ],
          timestamp: Date.now(),
        }],
      },
      {
        onPayload: (payload) => injectPdfPayload(payload, 'google-generative-ai', [
          { marker: '[PDF:treatment]', fileName: 'treatment.pdf', data: pdfBase64 },
        ]),
      },
    )
    const finalMessage = await stream.result()
    expect(finalMessage.stopReason).toBe('stop')
    expect(finalMessage.content).toEqual([{ type: 'text', text: 'PDF analyzed via custom fetch.' }])
    expect(capturedRequests).toHaveLength(1)
    expect(capturedRequests[0]!.url).toContain('https://gemini-proxy.example.com/v1beta/models/gemini-2.5-pro:streamGenerateContent')
    expect(JSON.stringify(capturedRequests[0]!.body)).toContain(pdfBase64)
    expect(JSON.stringify(capturedRequests[0]!.body)).toContain('application/pdf')
  })

  it('wires Windows PowerShell tool alongside bash, converts timeout to milliseconds, and enforces pi-schema input boundary', async () => {
    const projectDir = makeTempDir('nomi-pi17-win32-')
    tempDirs.push(projectDir)

    const psCalls: Array<{ command: string; cwd: string; timeout?: number }> = []
    const opened = await openLaneSession({ projectDir, laneName: 'main' })
    try {
      const assembly = await createLaneNativeAssembly({
        projectDir,
        platform: 'win32',
        bashTimeoutMs: 15_000,
        sandbox: {
          active: false,
          close: async () => undefined,
          operations: { exec: async () => ({ exitCode: 0 }) },
        },
        powerShellOperations: {
          exec: async (command, cwd, options) => {
            psCalls.push({ command, cwd, timeout: options.timeout })
            options.onData(Buffer.from('PS_OUTPUT_OK\n'))
            return { exitCode: 0 }
          },
        },
      })
      assembly.bindActiveTools(opened.session)
      await assembly.unlockCoding()

      const turn = createLaneTurnBudget(createLaneRepeatedFailureTracker(), undefined)
      turn.beginToolBatch([{ name: 'powershell' }], new Set(['powershell']))
      const boundary = createLaneToolInputBoundary({ specs: [], turn })
      const wrapped = boundary.wrap(assembly.tools)
      const psTool = wrapped.find((tool) => tool.name === 'powershell')
      expect(psTool).toBeDefined()

      // Valid PowerShell call converts 4s -> 4000ms
      const okResult = await psTool!.execute('ps-ok', { command: 'Get-Location', timeout: 4 } as never)
      expect(psCalls).toEqual([{ command: 'Get-Location', cwd: projectDir, timeout: 4_000 }])
      expect(JSON.stringify(okResult.content)).toContain('PS_OUTPUT_OK')

      // Invalid PowerShell arguments rejected by pi-schema@1.7.0 validator before reaching exec
      expect(() => psTool!.prepareArguments!({ command: { bad: true } })).toThrow(/Validation failed for tool "powershell"/)
      expect(psCalls).toHaveLength(1)
    } finally {
      await opened.release()
    }
  })
})
