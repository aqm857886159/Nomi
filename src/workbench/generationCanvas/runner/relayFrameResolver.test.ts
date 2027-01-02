import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { classifyGenerationError } from '../../observability/classifyError'
import { applyRelayFirstFrame } from './relayFrameResolver'
import { resolveGenerationReferences, type ResolvedGenerationReferences } from './generationReferenceResolver'
import { getDesktopBridge } from '../../../desktop/bridge'
import { storedReferenceAssetId } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import { awaitedFrameToken } from '../../../../electron/shared/canvas/approvedRequest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createGenerationNode } from '../model/graphOps'
import { priceRequest } from '../spend/useNodePricePreview'
import { prepareCatalogTaskRequest } from './catalogTaskActions'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))

const mockedBridge = vi.mocked(getDesktopBridge)

function refs(partial: Partial<ResolvedGenerationReferences>): ResolvedGenerationReferences {
  return {
    referenceImages: [],
    referenceVideos: [],
    referenceAudios: [],
    styleReferenceImages: [],
    characterReferenceImages: [],
    compositionReferenceImages: [],
    ...partial,
  }
}

function bridgeWithExtract(extractFrame: ReturnType<typeof vi.fn>) {
  return { video: { extractFrame } } as unknown as ReturnType<typeof getDesktopBridge>
}

describe('applyRelayFirstFrame — 视频接力帧（唯一消费 relayFromVideoUrl）', () => {
  beforeEach(() => {
    mockedBridge.mockReset()
  })

  it('无 relay → 不动（noop，不调抽帧）', async () => {
    const extractFrame = vi.fn()
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ firstFrameUrl: 'https://x/img.png' })
    await applyRelayFirstFrame(r, 'p')
    expect(extractFrame).not.toHaveBeenCalled()
    expect(r.firstFrameUrl).toBe('https://x/img.png')
  })

  it('relay 但已有 firstFrameUrl → 不覆盖、不抽帧', async () => {
    const extractFrame = vi.fn()
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ relayFromVideoUrl: 'nomi-local://asset/p/v.mp4', firstFrameUrl: 'keep.png' })
    await applyRelayFirstFrame(r, 'p')
    expect(extractFrame).not.toHaveBeenCalled()
    expect(r.firstFrameUrl).toBe('keep.png')
  })

  it('这一镜自己放了尾帧：首帧仍是上一镜取出来的那帧，尾帧还是自己那张', async () => {
    const extractFrame = vi.fn().mockResolvedValue({ url: 'nomi-local://asset/p/frame-last.png' })
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ relayFromVideoUrl: 'nomi-local://asset/p/v.mp4', lastFrameUrl: 'tail.png' })
    await applyRelayFirstFrame(r, 'p')
    expect(extractFrame).toHaveBeenCalledExactlyOnceWith({ videoUrl: 'nomi-local://asset/p/v.mp4', which: 'last', projectId: 'p' })
    expect(r).toMatchObject({ firstFrameUrl: 'nomi-local://asset/p/frame-last.png', lastFrameUrl: 'tail.png' })
    expect(r.relayFromVideoUrl).toBeUndefined()
  })

  it('出卡前只是看一眼发不发得出去：首帧算有了，不真抽、不往项目里落图', async () => {
    const extractFrame = vi.fn()
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ relayFromVideoUrl: 'nomi-local://asset/p/v.mp4' })
    await applyRelayFirstFrame(r, 'p', true)
    expect(extractFrame).not.toHaveBeenCalled()
    expect(r.firstFrameUrl).toBeTruthy()
    expect(r.relayFromVideoUrl).toBeUndefined()
  })

  it('① 抽源视频尾帧填首帧，清掉 relay 标记', async () => {
    const extractFrame = vi.fn().mockResolvedValue({ url: 'nomi-local://asset/p/frame-last.png' })
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ relayFromVideoUrl: 'nomi-local://asset/p/v.mp4' })
    await applyRelayFirstFrame(r, 'p')
    expect(extractFrame).toHaveBeenCalledWith({ videoUrl: 'nomi-local://asset/p/v.mp4', which: 'last', projectId: 'p' })
    expect(r.firstFrameUrl).toBe('nomi-local://asset/p/frame-last.png')
    expect(r.relayFromVideoUrl).toBeUndefined()
  })

  it.each([undefined, 'tail.png'])('② 抽帧失败时首帧仍空，保留本镜尾帧 %s，路径只进诊断', async lastFrameUrl => {
    const diagnostic = 'ffmpeg: EIO C:/fixture/protected-path.mp4'
    const detail = lastFrameUrl ? `Error invoking remote method 'nomi:video:extract-frame': Error: ${diagnostic}` : diagnostic
    const extractFrame = vi.fn().mockRejectedValue(new Error(detail))
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ relayFromVideoUrl: 'nomi-local://asset/p/v.mp4', lastFrameUrl })
    const caught: unknown = await applyRelayFirstFrame(r, 'p').catch(error => error)
    if (!(caught instanceof Error)) throw new Error('expected a frame extraction error')
    expect(extractFrame).toHaveBeenCalledExactlyOnceWith({ videoUrl: 'nomi-local://asset/p/v.mp4', which: 'last', projectId: 'p' })
    expect(r.firstFrameUrl).toBeUndefined()
    expect(r.lastFrameUrl).toBe(lastFrameUrl)
    expect(caught.message).toContain(i18n.t('generationCommon.runner.relayFrameFailed'))
    const report = classifyGenerationError(caught.message)
    expect(report.kind).toBe('local-processing')
    expect(report.reason).toContain(i18n.t('generationCommon.runner.relayFrameFailed'))
    expect([report.reason, report.hint].join(' ')).not.toMatch(/protected-path|C:\/fixture|nomi:video:extract-frame/)
    expect(report.bodyQuote).toBeUndefined()
    expect(report.raw).toContain(detail)
  })

  it('② 抽帧返回空 url → 抛错，不冒充', async () => {
    const extractFrame = vi.fn().mockResolvedValue({ url: '' })
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ relayFromVideoUrl: 'nomi-local://asset/p/v.mp4' })
    await expect(applyRelayFirstFrame(r, 'p')).rejects.toThrow(/未能从源视频取到尾帧/)
    expect(r.firstFrameUrl).toBeUndefined()
  })

  it('接力帧落进运行提交时固定的项目，不看此刻打开的是哪个项目', async () => {
    const extractFrame = vi.fn().mockResolvedValue({ url: 'nomi-local://asset/origin/frame-last.png' })
    mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
    const r = refs({ relayFromVideoUrl: 'nomi-local://asset/origin/v.mp4' })
    await applyRelayFirstFrame(r, 'origin')
    expect(extractFrame).toHaveBeenCalledWith({ videoUrl: 'nomi-local://asset/origin/v.mp4', which: 'last', projectId: 'origin' })
  })
})

it('问价时的占位只活在问价那一步：先问过价再发，发出去的首帧还是上一镜的最后一帧', async () => {
  const extractFrame = vi.fn().mockResolvedValue({ url: 'nomi-local://asset/p/prev-last.png' })
  mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
  const made = (id: string, type: 'image' | 'video', url: string) => ({ ...createGenerationNode({ id, kind: type, prompt: '' }), result: { id: `r-${id}`, type, url, createdAt: 1 } }) as GenerationCanvasNode
  const card = { ...createGenerationNode({ id: 'n', kind: 'video', prompt: '接着走' }), meta: { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', vendor: 'apimart',
    archetype: { id: 'seedance-2-apimart', modeId: 'firstlast', variantId: 'mini' }, resolution: '480p', duration: 4 } } as GenerationCanvasNode
  const graph = { nodes: [card, made('prev', 'video', 'nomi-local://asset/p/prev.mp4'), made('tail', 'image', 'nomi-local://asset/p/tail.png')],
    edges: [{ id: 'e1', source: 'prev', target: 'n', mode: 'first_frame', order: 0 }, { id: 'e2', source: 'tail', target: 'n', mode: 'last_frame', order: 1 }] as GenerationCanvasEdge[] }

  expect(JSON.stringify(priceRequest(card, graph))).toContain(awaitedFrameToken('look'))
  expect(extractFrame).not.toHaveBeenCalled()
  const { request } = await prepareCatalogTaskRequest(card, { projectTarget: { projectId: 'p', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }, referenceContext: graph })
  const sent = JSON.stringify(request)
  expect(sent).toContain('nomi-local://asset/p/prev-last.png')
  expect(sent).toContain('nomi-local://asset/p/tail.png')
  expect(sent).not.toContain('nomi-local://asset/awaiting/')
})

it('resolves the source video by asset ID and retains the frame asset ID returned by extraction', async () => {
  const original = 'nomi-local://asset/p/original.mp4'
  const alias = 'https://fixture.invalid/relay-source.mp4'
  const frame = 'nomi-local://asset/p/frame.png'
  const extractFrame = vi.fn().mockResolvedValue({ url: frame, assetId: 'stored-frame' })
  mockedBridge.mockReturnValue(bridgeWithExtract(extractFrame))
  const makeSource = (id: string, url: string) => ({
    ...createGenerationNode({ id, kind: 'video', prompt: 'Clip' }),
    result: { id, url, type: 'video' as const, assetId: 'source-video', createdAt: 1 },
  })
  const target = createGenerationNode({ id: 'next', kind: 'video', prompt: 'Continue' })
  const graph = {
    nodes: [target, makeSource('copy', alias), makeSource('original', original)],
    edges: [{ id: 'relay', source: 'copy', target: 'next', mode: 'first_frame' as const, order: 0 }],
  }
  const references = resolveGenerationReferences(target, graph)
  await applyRelayFirstFrame(references, 'p')
  expect(extractFrame).toHaveBeenCalledExactlyOnceWith({ videoUrl: original, which: 'last', projectId: 'p' })
  expect(references).toMatchObject({ firstFrameUrl: frame, firstFrameAssetId: storedReferenceAssetId('stored-frame') })
})
