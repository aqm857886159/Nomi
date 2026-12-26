import { expect, it, vi } from 'vitest'
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { createDesktopLaneInput } from './laneDesktopInput'
import { maybeCompactLaneSession } from './laneContextBudget.mts'
import { createLaneStreamFn } from './laneProviderGuard.mts'
import { openLaneSession } from './laneSession.mjs'
import { laneInputMessage } from '../shared/agentLane/laneInputMessage'
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts'
import type { OpenLaneOptions } from './laneRuntimePort'

// A real one-page text PDF. Different filenames give the two historical turns distinct bytes.
function pdf(label: string) {
  const text = `BT /F1 14 Tf 20 80 Td (Brief ${label}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ]
  let body = '%PDF-1.4\n'
  const offsets = objects.map((obj, i) => {
    const offset = body.length
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  return Buffer.from(body + `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`)
}

vi.mock('../assets/projectAssetStore', () => ({
  resolveProjectAgentAttachmentClaims: (_id: string, claims: { assetId: string }[]) => claims.map(({ assetId }) => ({
    assetId, display: { url: assetId, fileName: assetId + '.pdf', contentType: 'application/pdf', kind: 'file' },
  })),
}))
vi.mock('../assets/localAssetFile', () => ({ readNomiLocalAsset: (url: string) => ({ bytes: pdf(url) }) }))

const message = (assetId: string): LaneInputMessage =>
  laneInputMessage('read this', { approvalPolicy: { mode: 'request' }, attachments: [{ assetId, version: 1 }] })
function desktop() {
  return createDesktopLaneInput({
    projectId: 'p', capture: () => message('A').details, activate: vi.fn(), prepare: async c => c,
    model: () => ({ kind: 'openai-responses', model: { modelKey: 'pdf', vendorKey: 'fixture', meta: { inputModalities: ['pdf'] } } as never }),
  })
}

it('drops binary PDF parts during compaction without registering live request markers', async () => {
  const input = desktop()
  const first = await input.providerContent(message('A'))
  const summary = await input.providerContent(message('B'), undefined, { mode: 'compaction' })
  expect(JSON.stringify(summary)).toContain('PDF 未发送')
  expect(JSON.stringify(summary)).not.toContain('nomi-pdf')
  const rewrite = (...contents: unknown[]) => input.rewritePayload({
    input: contents.map(content => ({ role: 'user', content })),
  }, 'openai-responses')
  expect(JSON.stringify(rewrite(first))).toContain('A.pdf')
  const second = await input.providerContent(message('B'))
  expect(() => rewrite(second)).toThrow('Native PDF was not preserved')
  expect(JSON.stringify(rewrite(first, second))).toContain('B.pdf')
  input.resetPdfStash?.()
  expect(rewrite('next request')).toEqual({ input: [{ role: 'user', content: 'next request' }] })
})

it('passes extracted text through native pi compaction without rewriting its serialized conversation', async () => {
  const projectDir = makeTempDir('nomi-compact-pdf-')
  const opened = await openLaneSession({ projectDir, laneName: 'main' })
  const { session } = opened
  const input = desktop()
  const faux = fauxProvider({ provider: 'fixture', models: [{ id: 'pdf', contextWindow: 128_000, maxTokens: 4096 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  const model = faux.getModel('pdf')!
  const options: OpenLaneOptions = { projectDir, input, tools: [], systemPrompt: 'read', fetch: globalThis.fetch,
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'pdf', baseURL: 'https://fixture.invalid', authType: 'none' } }
  try {
    await session.appendMessage(message('A'))
    await session.appendMessage(fauxAssistantMessage('analysis '.repeat(200)))
    await session.appendMessage({ role: 'user', content: 'recent '.repeat(100), timestamp: 2 })
    await session.appendMessage(fauxAssistantMessage('last '.repeat(100)))
    const rewrite = vi.spyOn(input, 'rewritePayload').mockImplementation(payload => payload)
    const calls: string[] = []
    const send = models.streamSimple.bind(models)
    vi.spyOn(models, 'streamSimple').mockImplementation((chosen, ctx, opts) => {
      calls.push(JSON.stringify(ctx))
      void opts?.onPayload?.({}, chosen)
      return send(chosen, ctx, opts)
    })
    faux.setResponses([fauxAssistantMessage('summary'), fauxAssistantMessage('tail')])
    const result = await maybeCompactLaneSession({
      session, model, options, force: true, settings: { enabled: true, reserveTokens: 1000, keepRecentTokens: 30 },
      streamFn: createLaneStreamFn(models, options, { rewritePayload: false }),
      retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
    })
    expect(result).toBe(true)
    expect(calls.join('')).toContain('PDF 未发送')
    expect(calls.join('')).not.toContain('nomi-pdf')
    expect(rewrite).not.toHaveBeenCalled()
    expect(session.branchEntries().some(e => e.type === 'compaction')).toBe(true)
  } finally { await opened.release() }
})
