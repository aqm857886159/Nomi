import { describe, expect, it } from 'vitest'
import i18n from '../../../src/i18n'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { priceTotalsForDisplay, priceTotalsText, sendCostText, type PriceTranslate } from '../../../src/workbench/generationCanvas/spend/sendCostFormat'
import { priceCandidateOf, priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'
import { storyboardRowCost } from '../../../src/workbench/creation/storyboard/exec/storyboardRowPrices'
import { spendCardConfirm } from '../../../src/workbench/ai/v4/spendCardMoney'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { parsePriceSnapshot } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'
import type { VendorPriceRequest } from '../../shared/contracts/vendorPricePreview'
import { priceFromSnapshot, quoteFinalRequest, quoteSpendLine } from './vendorPricePreview'
import { priceQueryFromRequest, renderFinalPriceRequest } from './vendorPriceRequest'

const vendorKey = 'apimart'
const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-27T00:00:00Z').state
const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart!
const clip = 'https://example.invalid/clip.mp4'
const task = 'task_fixture'
const flux = 'flux-3-video'
const sample = 'flux-3-video-sample'

// 画布在询价 IPC 前清空正文。用原目录选映射、补默认值、走变换，不发送请求。
function video(modelKey: string, modeId: string, params: Record<string, unknown>, id = modelKey): VendorPriceRequest {
  return { vendorKey, request: {
    kind: modeId === 't2v' || modeId === 'sample-final' ? 'text_to_video' : 'image_to_video',
    prompt: '', extras: { modelKey, archetype: { id, modeId }, ...params },
  } }
}

describe('APIMart creator price previews', () => {
  it('retains the visible draft tier after prompt redaction, without changing the submitted request', () => {
    const row = snapshot.models[flux]
    if (row?.billing !== 'per-unit') throw new Error('missing FLUX rates')
    const draft = video(sample, 't2v', { duration: 8 })
    expect(renderFinalPriceRequest(draft, catalog)).toMatchObject({ body: { model: flux, draft: true, resolution: 'hd', prompt: '' } })
    expect(quoteFinalRequest(draft, catalog)).toMatchObject({ kind: 'estimate', usd: 8 * row.unitRates.draft! })
    expect(draft.request.prompt).toBe('')
    const extension = video(sample, 'v2v', { video_urls: [clip], duration: 8 })
    expect(quoteFinalRequest(extension, catalog)).toMatchObject({ kind: 'rough', usd: 8 * row.unitRates['v2v-draft']! })
    const spec = { vendorKey, modelId: flux, kind: 'video' as const, count: 1, durationSec: 8, referenceCount: 0 }
    expect(priceFromSnapshot(spec, snapshot)).toMatchObject({ usd: 8 * row.unitRates.hd! })
  })

  it('keeps the two final-render contracts separate, including 4k and inherited costs', () => {
    const final = video(sample, 'sample-final', { draft_task_id: task, resolution: 'fhd' })
    const seedance = video('doubao-seedance-2.5-sample', 'sample-final',
      { draft_task_id: task, resolution: '4k' }, 'seedance-2.5-apimart-sample')
    expect(renderFinalPriceRequest(final, catalog)).toHaveProperty('body', { model: flux, draft_from_task_id: task, resolution: 'fhd' })
    expect(renderFinalPriceRequest(seedance, catalog)).toHaveProperty('body', { model: 'seedance-2.5', draft_task_id: task, resolution: '4k' })
    expect(quoteFinalRequest(final, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
    expect(quoteFinalRequest(seedance, catalog)).toMatchObject({ kind: 'unknown', reason: 'token' })
  })

  it.each(['gemini-omni-1.2-flash', 'gemini-omni-1.2-flash-ext'])('%s counts only added seconds, for either video source', model => {
    for (const source of [{ extend_from_task_id: task }, { referenceVideoUrls: [clip] }, { archetypeInput: { video_urls: ['nomi-local://asset/project-omni/assets/take.mp4'] } }]) {
      const extend = video(model, 'extend', { ...source, duration: 6, resolution: '4k' })
      expect(priceQueryFromRequest(extend, catalog)).toMatchObject({ query: { modelId: model, hasVideoInput: true, durationSec: 6, resolution: '4k' } })
      const row = snapshot.models[model]
      const rate = row?.billing === 'per-unit' ? row.unitRates['4k'] : row?.billing === 'token' ? row.roughEstimate?.unitRates['4k'] : undefined
      if (!rate) throw new Error('missing Omni 4k rate')
      expect(quoteFinalRequest(extend, catalog)).toMatchObject({ kind: 'rough', usd: 6 * rate })
      expect(quoteFinalRequest(video(model, 'edit', source), catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
    }
    const moderated = video(model, 'extend', { extend_from_task_id: task, duration: 6, nsfw_check: true })
    expect(quoteFinalRequest(moderated, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  })

  it('treats an unrecorded Kling edit without seconds as inheriting the source duration', () => {
    const edit: VendorPriceRequest = { vendorKey, request: { kind: 'image_to_video', prompt: '', extras: {
      modelKey: 'kling-v4', omni_reference_task_type: 'edit', video_urls: [clip],
    } } }
    expect(renderFinalPriceRequest(edit, catalog)).toMatchObject({ body: { omni_reference_task_type: 'edit', video_urls: [clip] } })
    expect(quoteFinalRequest(edit, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
  })

  it('does not apply Omni pricing to Muse tasks, or ordinary output rates to Kling video edits', () => {
    const muse = video('muse-video-ext', 'extend', { source_task_id: task, duration: 8 })
    expect(renderFinalPriceRequest(muse, catalog)).toHaveProperty('body.extend_from_task_id', task)
    expect(quoteFinalRequest(muse, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
    const edit = video('kling-v4', 'edit', { referenceVideoUrls: [clip] })
    expect(quoteFinalRequest(edit, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
    const extend = video('kling-v4', 'extend', { referenceVideoUrls: [clip], duration: 8 })
    expect(priceQueryFromRequest(extend, catalog)).toMatchObject({ query: { durationSec: 8, resolution: '720p' } })
  })

  it('looks up the image tier from exact portrait pixels without inserting a video-style 4k field', () => {
    const key = 'seedream-5-5'
    const portrait: VendorPriceRequest = { vendorKey, request: { kind: 'text_to_image', prompt: '', extras: {
      modelKey: key, archetype: { id: key, modeId: 't2i' }, archetypeInput: { size: '9:16', resolution: '4K' },
    } } }
    const final = renderFinalPriceRequest(portrait, catalog)
    expect(final).toHaveProperty('body.size', '2160x3840')
    expect(final).not.toHaveProperty('body.resolution')
    expect(priceQueryFromRequest(portrait, catalog)).toMatchObject({ query: { modelId: key, resolution: '4K', referenceCount: 0 } })
  })

  it('never returns an exact estimate for any hasInputTier model lacking inputVideoUnitRates', () => {
    const allVendors = parsePriceSnapshot(priceSnapshotJson).vendors
    const missingTierModels: Array<[string, string]> = []
    for (const [vKey, vSnap] of Object.entries(allVendors)) {
      for (const [modelId, row] of Object.entries(vSnap.models)) {
        if (row.billing !== 'per-unit' || !row.hasInputTier || row.inputVideoUnitRates) continue
        missingTierModels.push([vKey, modelId])
        const tier = row.defaultResolution ?? Object.keys(row.unitRates)[0]!
        // 仅标明 hasVideoReference（不另补 hasVideoInput）与同时标明两者时，均不得冒充准价（estimate）。
        for (const flags of [{ hasVideoReference: true }, { hasVideoInput: true, hasVideoReference: true }]) {
          const quote = priceFromSnapshot(
            { vendorKey: vKey, modelId, kind: 'video', resolution: tier, durationSec: 5, count: 1, referenceCount: 0, ...flags },
            vSnap,
          )
          expect(['rough', 'unknown'], `${vKey}/${modelId} (${JSON.stringify(flags)})`).toContain(quote.kind)
        }
        // 秘塔 5 个型号走完整请求路径带参考视频时，也只能返回粗估（约）或未知，不许返回准价。
        if (vKey === 'metaso') {
          const full = quoteFinalRequest({
            vendorKey: 'metaso',
            request: {
              kind: 'image_to_video',
              prompt: '测试参考视频报价',
              extras: { modelKey: modelId, modeId: 'ref', resolution: tier, duration: 5, archetypeInput: { reference_video_urls: [clip] } },
            },
          }, catalog)
          expect(full && ['rough', 'unknown'].includes(full.kind), `metaso/${modelId} full quote: ${JSON.stringify(full)}`).toBe(true)
        }
      }
    }
    expect(missingTierModels.length).toBeGreaterThanOrEqual(5)
  })

  it('quotes a different price when the same shot attaches a reference video', () => {
    const noRef = quoteFinalRequest(video('doubao-seedance-2.5', 't2v', {
      archetypeInput: { resolution: '720p', duration: 5, generate_audio: true },
    }, 'seedance-2.5-apimart'), catalog)
    const withRef15 = quoteFinalRequest(video('doubao-seedance-2.5', 'omni', {
      archetypeInput: { resolution: '720p', duration: 5, generate_audio: true, video_urls: [clip] },
      referenceVideoSeconds: { [clip]: 15 },
    }, 'seedance-2.5-apimart'), catalog)
    const withRefUnmeasured = quoteFinalRequest(video('doubao-seedance-2.5', 'omni', {
      archetypeInput: { resolution: '720p', duration: 5, generate_audio: true, video_urls: [clip] },
    }, 'seedance-2.5-apimart'), catalog)
    expect(noRef).toMatchObject({ kind: 'estimate', unit: 'usd' })
    expect(withRef15).toMatchObject({ kind: 'estimate', unit: 'usd' })
    expect(withRefUnmeasured).toMatchObject({ kind: 'upper-bound', bound: { by: 'auto-duration', seconds: 35 }, unit: 'usd' })
    if (noRef?.kind !== 'estimate' || noRef.unit !== 'usd'
      || withRef15?.kind !== 'estimate' || withRef15.unit !== 'usd'
      || withRefUnmeasured?.kind !== 'upper-bound' || withRefUnmeasured.unit !== 'usd') {
      throw new Error('expected numeric USD Seedance 2.5 quotes')
    }
    expect(noRef.usd).toBeCloseTo(1.08, 6)
    expect(withRef15.usd).toBeCloseTo(2.592, 6)
    expect(withRefUnmeasured.usd).toBeCloseTo(4.536, 6)
    expect(withRef15.usd).not.toBeCloseTo(noRef.usd, 6)
    expect(withRefUnmeasured.usd).not.toBeCloseTo(noRef.usd, 6)

    // 档案没有最长参考片秒数的型号（apimart-zoe）量不到时长时诚实返回未知。
    const zoeNoRef = priceFromSnapshot({ vendorKey, modelId: 'apimart-zoe', kind: 'video', resolution: '720p', durationSec: 5, count: 1, referenceCount: 0 }, snapshot)
    const zoeRef15 = priceFromSnapshot({ vendorKey, modelId: 'apimart-zoe', kind: 'video', resolution: '720p', durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: true, hasVideoReference: true, referenceVideoDurations: [15] }, snapshot)
    const zoeUnmeasured = priceFromSnapshot({ vendorKey, modelId: 'apimart-zoe', kind: 'video', resolution: '720p', durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: true, hasVideoReference: true }, snapshot)
    expect(zoeNoRef).toMatchObject({ kind: 'estimate', usd: expect.closeTo(5 * 0.1836, 6) })
    expect(zoeRef15).toMatchObject({ kind: 'estimate', usd: expect.closeTo(20 * 0.1088, 6) })
    expect(zoeUnmeasured).toMatchObject({ kind: 'unknown', reason: 'input-media' })
  })

  it('produces the exact same reference-video quote across canvas card, storyboard row, batch, and agent spend card', () => {
    const tFull = i18n.getFixedT('zh-CN') as unknown as Parameters<typeof storyboardRowCost>[1]
    const t = tFull as unknown as PriceTranslate
    const makeGraph = (durationSeconds?: number) => {
      const refVideo: GenerationCanvasNode = {
        ...createGenerationNode({ id: 'ref-v1', kind: 'video', prompt: 'ref' }),
        result: {
          id: 'res-ref-1',
          createdAt: 1,
          type: 'video',
          url: clip,
          taskId: 'task-ref-1',
          ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        },
      }
      const shotNode: GenerationCanvasNode = {
        ...createGenerationNode({ id: 'shot-1', kind: 'video', prompt: '主角回眸' }),
        meta: {
          modelVendor: vendorKey,
          modelKey: 'doubao-seedance-2.5',
          archetype: { id: 'seedance-2.5-apimart', modeId: 'omni', modeChosenBy: 'human' },
          resolution: '720p',
          duration: 5,
          generate_audio: true,
        },
      }
      const edges: GenerationCanvasEdge[] = [{ id: 'e-ref', source: refVideo.id, target: shotNode.id, mode: 'reference' }]
      return { shotNode, graph: { nodes: [refVideo, shotNode], edges } }
    }

    // 1) 已测参考片 15 秒：四处均为 25.92 积分（$2.592）
    const measured = makeGraph(15)
    const canvasReq = priceRequest(measured.shotNode, measured.graph)!
    const candidate = priceCandidateOf(measured.shotNode, measured.graph)
    const canvasQuote = quoteFinalRequest(canvasReq, catalog)!
    const storyboardQuote = quoteFinalRequest(candidate.request!, catalog)!
    const batchQuote = quoteFinalRequest(candidate.request!, catalog)!
    const agentLine = quoteSpendLine({ vendorKey, modelKey: 'doubao-seedance-2.5', request: canvasReq.request }, catalog)

    expect(canvasQuote).toMatchObject({ kind: 'estimate', usd: expect.closeTo(2.592, 6), credits: expect.closeTo(25.92, 4) })
    expect(storyboardQuote).toEqual(canvasQuote)
    expect(batchQuote).toEqual(canvasQuote)
    expect(agentLine.price).toEqual(canvasQuote)

    const expectedMeasuredLabel = t('generationCommon.composer.sendCost.amount.about', {
      amount: t('generationCommon.composer.sendCost.amount.credits', { value: '25.92' }),
    })
    const action = t('generationCommon.composer.generate')
    const canvasLabel = canvasQuote.kind !== 'unknown' && canvasQuote.kind !== 'local' ? sendCostText(canvasQuote, 'zh-CN', 'credits', t).text : ''
    const storyboardLabel = storyboardRowCost([{ vendorKey, price: storyboardQuote }], tFull, 'zh-CN', 'credits')?.text
    const batchTotals = priceTotalsForDisplay([{ rowId: candidate.rowId, vendorKey, price: batchQuote }])
    const batchLabel = priceTotalsText(batchTotals, 'zh-CN', 'credits', t).amount
    const agentCard = spendCardConfirm(action, [{
      model: 'Seedance 2.5', aspect: 'adaptive', durationSec: 5, resolution: '720p',
      selected: { providerId: vendorKey, modelId: 'doubao-seedance-2.5' }, vendorKey, price: agentLine.price,
    }], undefined, { locale: 'zh-CN', unit: 'credits' }, t)

    expect(canvasLabel).toBe(expectedMeasuredLabel)
    expect(storyboardLabel).toBe(canvasLabel)
    expect(batchLabel).toBe(canvasLabel)
    expect(agentCard.label).toBe(`${action} · ${canvasLabel}`)
    expect(agentCard.totals.subtotals[0]?.credits).toBeCloseTo(25.92, 4)

    // 2) 未测参考片时长：按档案最长 30 秒上限，四处均为最多 45.36 积分（$4.536）
    const unmeasured = makeGraph(undefined)
    const unCanvasReq = priceRequest(unmeasured.shotNode, unmeasured.graph)!
    const unCandidate = priceCandidateOf(unmeasured.shotNode, unmeasured.graph)
    const unCanvasQuote = quoteFinalRequest(unCanvasReq, catalog)!
    const unStoryboardQuote = quoteFinalRequest(unCandidate.request!, catalog)!
    const unAgentLine = quoteSpendLine({ vendorKey, modelKey: 'doubao-seedance-2.5', request: unCanvasReq.request }, catalog)

    expect(unCanvasQuote).toMatchObject({ kind: 'upper-bound', bound: { by: 'auto-duration', seconds: 35 }, usd: expect.closeTo(4.536, 6), credits: expect.closeTo(45.36, 4) })
    expect(unStoryboardQuote).toEqual(unCanvasQuote)
    expect(unAgentLine.price).toEqual(unCanvasQuote)
    const expectedUpperLabel = t('generationCommon.composer.sendCost.amount.atMost', {
      amount: t('generationCommon.composer.sendCost.amount.credits', { value: '45.36' }),
    })
    const unCanvasLabel = unCanvasQuote.kind === 'upper-bound' ? sendCostText(unCanvasQuote, 'zh-CN', 'credits', t).text : ''
    const unStoryboardLabel = storyboardRowCost([{ vendorKey, price: unStoryboardQuote }], tFull, 'zh-CN', 'credits')?.text
    const unBatchTotals = priceTotalsForDisplay([{ rowId: unCandidate.rowId, vendorKey, price: unStoryboardQuote }])
    const unAgentCard = spendCardConfirm(action, [{
      model: 'Seedance 2.5', aspect: 'adaptive', durationSec: 5, resolution: '720p',
      selected: { providerId: vendorKey, modelId: 'doubao-seedance-2.5' }, vendorKey, price: unAgentLine.price,
    }], undefined, { locale: 'zh-CN', unit: 'credits' }, t)
    expect(unCanvasLabel).toBe(expectedUpperLabel)
    expect(unStoryboardLabel).toBe(unCanvasLabel)
    expect(unBatchTotals.subtotals[0]?.credits).toBeCloseTo(45.36, 4)
    expect(unAgentCard.totals.subtotals[0]?.credits).toBeCloseTo(45.36, 4)
  })
})
