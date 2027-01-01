import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_LANE_PROJECTION } from './lane/laneClient'

const deps = vi.hoisted(() => ({ models: vi.fn(), singleShot: vi.fn(), abort: vi.fn() }))
vi.mock('./lane/laneClient', async (load) => ({
  ...await load<typeof import('./lane/laneClient')>(),
  laneClient: { singleShot: deps.singleShot, abortSingleShot: deps.abort },
}))
vi.mock('../api/modelCatalogApi', () => ({ listWorkbenchModelCatalogModels: deps.models }))
import { getAssistantModelPref, setAssistantModelPref } from './assistantModelPref'
import { runSingleShotAgent } from './agentLoopMode'

const request = { featureKey: 'directions:p1', prompt: 'hi', displayPrompt: 'plan', projectId: 'p1', skillKey: 'direction' }
beforeEach(() => {
  vi.clearAllMocks()
  deps.singleShot.mockResolvedValue({ ok: true, singleShot: { ...EMPTY_LANE_PROJECTION, parts: [
    { kind: 'assistant-text', sequence: 1, entrySeq: 2, contentIndex: 0, text: 'result', streaming: false },
  ] } })
})

describe('single-shot requests', () => {
  it('uses the isolated lane command without enqueuing on the user conversation', async () => {
    const response = await runSingleShotAgent(request)
    expect(deps.singleShot).toHaveBeenCalledWith(expect.objectContaining({
      prompt: 'hi', projectId: 'p1', featureKey: 'directions:p1',
      context: expect.objectContaining({ skillKey: 'direction', approvalPolicy: { mode: 'request' } }),
    }))
    expect(response).toMatchObject({ status: 'finished', text: 'result', toolCalls: [] })
  })

  it('preserves asset claims instead of accepting display URLs as authority', async () => {
    await runSingleShotAgent({ ...request,
      attachments: [{ url: 'nomi-local://frame', contentType: 'image/png', fileName: 'frame.png', kind: 'image' }],
      attachmentClaims: [{ assetId: 'frame', version: 1 }],
    })
    expect(deps.singleShot.mock.calls[0][0].context.attachments).toEqual([{ assetId: 'frame', version: 1 }])
    expect(deps.singleShot.mock.calls[0][0]).not.toHaveProperty('attachments')
  })

  it('hands over words only: a clickable link the assistant wrote becomes the name inside it', async () => {
    deps.singleShot.mockResolvedValue({ ok: true, singleShot: { ...EMPTY_LANE_PROJECTION, parts: [
      { kind: 'assistant-text', sequence: 1, entrySeq: 2, contentIndex: 0, text: '{"note":"接在 [镜 03](nomi:canvas/gen-3) 后面"}', streaming: false },
    ] } })
    expect((await runSingleShotAgent(request)).text).toBe('{"note":"接在 镜 03 后面"}')
  })

  it('does not turn a feature attribution into a requested installed skill', async () => {
    const { skillKey: _skill, ...featureOnly } = request
    await runSingleShotAgent(featureOnly)
    expect(deps.singleShot.mock.calls[0][0].context).not.toHaveProperty('skillKey')
  })

  it('preserves the main rejection for an explicitly requested missing skill', async () => {
    deps.singleShot.mockResolvedValue({ ok: false, code: 'agent_skill_unavailable', diagnostic: 'agent_skill_unavailable' })
    await expect(runSingleShotAgent(request)).rejects.toThrow('agent_skill_unavailable')
    expect(deps.singleShot).toHaveBeenCalledOnce()
  })

  it('rejects an explicit attachment that has no main-resolvable asset claim', async () => {
    await expect(runSingleShotAgent({ ...request, attachments: [
      { url: 'nomi-local://frame', contentType: 'image/png', fileName: 'frame.png', kind: 'image' },
    ] })).rejects.toThrow('agent_attachment_claim_required')
    expect(deps.singleShot).not.toHaveBeenCalled()
  })

  it('does not return a successful empty plan when the provider failed', async () => {
    deps.singleShot.mockResolvedValue({ ok: true, singleShot: { ...EMPTY_LANE_PROJECTION, parts: [
      { kind: 'error', sequence: 1, entrySeq: 2, contentIndex: 0, text: 'provider failed' },
    ] } })
    await expect(runSingleShotAgent(request)).rejects.toThrow('provider failed')
  })
})

describe('non-panel model reconciliation', () => {
  const saved = { vendorKey: 'fixture', modelKey: 'choice' }
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => values.set(k, v),
      removeItem: (k: string) => values.delete(k),
    })
    setAssistantModelPref(saved)
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it.each(['deleted', 'disabled', 'keyless', 'no preference'])('uses the default for %s', async reason => {
    if (reason === 'no preference') setAssistantModelPref(null)
    deps.models.mockResolvedValue(reason === 'deleted' ? [] : [{ ...saved, kind: 'text', availability: { usable: false, reason } }])
    await runSingleShotAgent(request)
    expect(deps.singleShot.mock.calls[0][0].context).not.toHaveProperty('model')
    expect(getAssistantModelPref()).toBeNull()
    if (reason === 'no preference') expect(deps.models).not.toHaveBeenCalled()
  })

  it.each(['disconnected', 'read failure'])('sends the selected identity to main on %s', async reason => {
    if (reason === 'read failure') deps.models.mockRejectedValueOnce(new Error('catalog offline'))
    else deps.models.mockResolvedValue([{ ...saved, kind: 'text', availability: { usable: false, reason: 'connection_required' } }])
    await runSingleShotAgent(request)
    expect(deps.singleShot.mock.calls[0][0].context.model).toEqual(saved)
    expect(getAssistantModelPref()).toEqual(saved)
  })

  it('rewrites only to a usable successor and never forwards catalog metadata', async () => {
    const next = { vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash' }
    setAssistantModelPref({ ...next, modelKey: 'deepseek-v4-flash' })
    deps.models.mockResolvedValue([{ ...next, kind: 'text', availability: { usable: true } }])
    await runSingleShotAgent(request)
    expect(deps.singleShot.mock.calls[0][0].context.model).toEqual(next)
    expect(getAssistantModelPref()).toEqual(next)
  })

  it('keeps the in-flight request on its original selection without overwriting the newer preference', async () => {
    deps.models.mockResolvedValue([])
    const sending = runSingleShotAgent(request)
    const next = { ...saved, modelKey: 'newer' }
    setAssistantModelPref(next)
    await sending
    expect(getAssistantModelPref()).toEqual(next)
    expect(deps.singleShot.mock.calls[0][0].context.model).toEqual(saved)
  })

  it('cancels before dispatch while checking a preference', async () => {
    deps.models.mockResolvedValue([])
    await expect(runSingleShotAgent({ ...request, onCancelReady: cancel => cancel() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(deps.singleShot).not.toHaveBeenCalled()
  })
})
