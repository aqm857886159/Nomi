import { beforeAll, describe, expect, it } from 'vitest'
import { buildWorld } from '../tests/world'
import { readCatalog } from './catalog/catalogStore'
import { deriveShotPrice, ledgerShotPriceOf } from './productionRun/shotPricing'
import type { TaskRequest } from './taskTypes'
import { sumPricesByUnit } from './shared/contracts/vendorPriceTotals'
import { quoteSpendLine } from './ai/onboarding/vendorPricePreview'
import i18n from '../src/i18n'
import { printableQuote, priceTotalsText } from '../src/workbench/generationCanvas/spend/sendCostFormat'

// 表外 5 处交报价行的地方（视频拆解的转写 / 读图、浏览器提词、customCallDispatch、runtime 引擎 A）从「交 parameters、
// 按目录价算」改成「交这一次真要发的请求、问价目主人」。同一组输入，报价金额和单位、封印账本记的数都要和改前一样。
// 改前的值（base 列）是 origin/main 3efef041d6 的 quoteSpendLine 对同一组输入的真实输出（A2.1 报告里贴着那张表）；
// 每行另用改前的算式（`deriveShotPrice` + 目录这一行的价）现算一遍，两边都对上才算。

const pricing = { enabled: true, cost: 2, specCosts: [{ specKey: 'duration:8', enabled: true, cost: 3 }, { specKey: 'language:zh', enabled: true, cost: 1 }] }
const RELAY = 'acme-relay'
const COMFY = 'comfyui-local-studio'
const SCRIPT = { script: 'return 1', updatedAt: '2026-12-15T00:00:00Z' }

beforeAll(() => {
  const world = buildWorld({ projects: [], catalog: {
    vendors: [
      { key: RELAY, name: 'Acme Relay', authType: 'none', baseUrlHint: 'https://relay.example.com' },
      { key: COMFY, name: 'ComfyUI', authType: 'none', baseUrlHint: 'http://127.0.0.1:8188' },
    ],
    models: [
      { vendorKey: 'apimart', modelKey: 'gemini-3.8-flash', pricing },
      { vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash', pricing },
      { vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5', pricing },
      { vendorKey: 'elevenlabs', modelKey: 'scribe_v2', pricing },
      { vendorKey: 'minimax', modelKey: 'speech-2.8-hd', pricing },
      { vendorKey: 'kie', modelKey: 'kling-3.0', pricing },
      { vendorKey: RELAY, modelKey: 'relay-custom', kind: 'video', labelZh: 'Relay Custom', pricing, customCall: SCRIPT },
      { vendorKey: RELAY, modelKey: 'relay-custom-unpriced', kind: 'video', labelZh: 'Relay Custom U', customCall: SCRIPT },
      { vendorKey: RELAY, modelKey: 'relay-image-nomap', kind: 'image', labelZh: 'Relay Image', pricing },
      { vendorKey: RELAY, modelKey: 'sora-2', kind: 'video', labelZh: 'Sora 2', pricing, selectable: true },
      { vendorKey: RELAY, modelKey: 'veo-relay', modelAlias: 'veo-3.2-relay', kind: 'video', labelZh: 'Veo Relay', pricing, selectable: true },
      { vendorKey: COMFY, modelKey: 'workflow', kind: 'image', labelZh: 'Workflow', selectable: true },
    ],
  } })
  const restore = world.activate()
  return () => { restore(); world.cleanup() }
})

type Row = {
  label: string
  vendorKey: string
  modelKey: string
  /** 这处地方现在交的请求（形状照搬那一处的写法）。 */
  request: TaskRequest
  /** 改前那一处交的 parameters。 */
  parameters: Record<string, unknown>
  /** 改前 quoteSpendLine 的 amount（无单位的目录点数；null = 估不出）。 */
  base: number | null
  /** 本机跑的：价目主人直接认作 0，不看目录价。 */
  local?: true
  /**
   * 用户没填价、现在多出来的粗估（美元）：读一张图按实测用量 1178 进、1160 出乘官方 token 单价。
   * 只给人看：封印账本照旧记「不知道」，合计照旧算「估不出」。
   */
  rough?: number
  /** 改后的单位：APIMart 带换算（usd + 同一个点数），别家是这一家的点数。 */
  unit: 'usd' | 'credits' | null
}
const vision = { projectId: 'p1', modelKey: 'gemini-3.8-flash', temperature: 0.2, maxTokens: 4096 }
const req = (kind: string, extras: Record<string, unknown>, prompt = ''): TaskRequest => ({ kind, prompt, extras } as TaskRequest)

const SITES: Record<string, Row[]> = {
  // electron/video/deconstructSpend.ts：转写那一行 extras 是 { language }；读图那几行是 deconstructVideo 的 visionParameters。
  'deconstruct-transcribe': [
    { label: 'ElevenLabs scribe_v2 填了价', vendorKey: 'elevenlabs', modelKey: 'scribe_v2', request: req('transcribe', { language: 'zh' }), parameters: { language: 'zh' }, base: 3, unit: 'credits' },
    { label: 'APIMart whisper-1 没填价', vendorKey: 'apimart', modelKey: 'whisper-1', request: req('transcribe', { language: 'zh' }), parameters: { language: 'zh' }, base: null, unit: null },
    { label: '本地 whisper 本机跑', local: true, vendorKey: 'local-speech', modelKey: 'whisper-cpp-local', request: req('transcribe', { language: 'zh' }), parameters: { language: 'zh' }, base: null, unit: null },
  ],
  'deconstruct-vision': [
    { label: 'APIMart gemini-3.8-flash 填了价', vendorKey: 'apimart', modelKey: 'gemini-3.8-flash', request: req('image_to_prompt', vision), parameters: vision, base: 2, unit: 'usd' },
    { label: 'APIMart claude-haiku-5-5 没填价', vendorKey: 'apimart', modelKey: 'claude-haiku-5-5', request: req('image_to_prompt', { ...vision, modelKey: 'claude-haiku-5-5' }), parameters: { ...vision, modelKey: 'claude-haiku-5-5' }, base: null, rough: 0.00331455, unit: 'usd' },
  ],
  // electron/browser/prompt/browserPromptExtractionRun.ts：extras 多带一个 nodeId（改前 parameters 不带）。
  'browser-prompt-extraction': [
    { label: 'APIMart gemini-3.8-flash 填了价', vendorKey: 'apimart', modelKey: 'gemini-3.8-flash', request: req('image_to_prompt', { modelKey: 'gemini-3.8-flash', nodeId: 'n1' }, 'p'), parameters: { modelKey: 'gemini-3.8-flash' }, base: 2, unit: 'usd' },
    { label: 'APIMart claude-haiku-5-5 没填价', vendorKey: 'apimart', modelKey: 'claude-haiku-5-5', request: req('image_to_prompt', { modelKey: 'claude-haiku-5-5', nodeId: 'n1' }, 'p'), parameters: { modelKey: 'claude-haiku-5-5' }, base: null, rough: 0.00331455, unit: 'usd' },
  ],
  // electron/catalog/customCallDispatch.ts：交 request（改前 parameters = request.extras）。
  customCallDispatch: [
    { label: '中转自定义调用 填了价 8 秒', vendorKey: RELAY, modelKey: 'relay-custom', request: req('text_to_video', { modelKey: 'relay-custom', duration: 8 }, 'x'), parameters: { modelKey: 'relay-custom', duration: 8 }, base: 5, unit: 'credits' },
    { label: '中转自定义调用 没填价', vendorKey: RELAY, modelKey: 'relay-custom-unpriced', request: req('text_to_video', { modelKey: 'relay-custom-unpriced', duration: 8 }, 'x'), parameters: { modelKey: 'relay-custom-unpriced', duration: 8 }, base: null, unit: null },
  ],
  // electron/runtime.ts 引擎 A：映射任务 / 同步音频 / 文本 / 无映射图片回落，都交 request（改前 parameters = request.extras）。
  'runtime-engine-a': [
    { label: 'APIMart Seedance 2.5 填了价 8 秒', vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5', request: req('text_to_video', { modelKey: 'doubao-seedance-2.5', duration: 8, resolution: '720p' }, 'x'), parameters: { modelKey: 'doubao-seedance-2.5', duration: 8, resolution: '720p' }, base: 5, unit: 'usd' },
    { label: 'Kie Kling 3.0 填了价 8 秒', vendorKey: 'kie', modelKey: 'kling-3.0', request: req('text_to_video', { modelKey: 'kling-3.0', duration: 8 }, 'x'), parameters: { modelKey: 'kling-3.0', duration: 8 }, base: 5, unit: 'credits' },
    { label: '中转 Sora 2 填了价 8 秒', vendorKey: RELAY, modelKey: 'sora-2', request: req('text_to_video', { modelKey: 'sora-2', duration: 8 }, 'x'), parameters: { modelKey: 'sora-2', duration: 8 }, base: 5, unit: 'credits' },
    { label: 'MiniMax speech-2.8-hd 填了价（同步音频）', vendorKey: 'minimax', modelKey: 'speech-2.8-hd', request: req('text_to_audio', { modelKey: 'speech-2.8-hd' }, 'hi'), parameters: { modelKey: 'speech-2.8-hd' }, base: 2, unit: 'credits' },
    { label: 'APIMart deepseek-v4.1-flash 填了价（文本）', vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash', request: req('chat', { modelKey: 'deepseek-v4.1-flash' }, 'hi'), parameters: { modelKey: 'deepseek-v4.1-flash' }, base: 2, unit: 'usd' },
    { label: 'APIMart claude-haiku-5-5 没填价（文本）', vendorKey: 'apimart', modelKey: 'claude-haiku-5-5', request: req('chat', { modelKey: 'claude-haiku-5-5' }, 'hi'), parameters: { modelKey: 'claude-haiku-5-5' }, base: null, unit: null },
    { label: '中转图片无映射 填了价（回落）', vendorKey: RELAY, modelKey: 'relay-image-nomap', request: req('text_to_image', { modelKey: 'relay-image-nomap' }, 'x'), parameters: { modelKey: 'relay-image-nomap' }, base: 2, unit: 'credits' },
    { label: '中转视频按别名交（目录行 veo-relay）', vendorKey: RELAY, modelKey: 'veo-3.2-relay', request: req('text_to_video', { modelKey: 'veo-3.2-relay', duration: 8 }, 'x'), parameters: { modelKey: 'veo-3.2-relay', duration: 8 }, base: 5, unit: 'credits' },
  ],
}

/** 改前的算式，origin/main 3efef041d6 `electron/spendQuote.ts` 的 quoteSpendLine 原样（含别名那一支、不看启用）。 */
function oldQuote(row: Row): { modelKey: string; amount: number | null } {
  const model = readCatalog().models.find((m) => m.vendorKey === row.vendorKey
    && (m.modelKey === row.modelKey || m.modelAlias === row.modelKey))
  const price = deriveShotPrice({ candidate: { providerId: row.vendorKey, modelId: row.modelKey, parameters: row.parameters }, resolvePricing: () => model?.pricing })
  return { modelKey: model?.modelKey ?? row.modelKey, amount: price.known ? price.amount : null }
}
const oldFormula = (row: Row) => oldQuote(row).amount

describe('表外 5 处报价行：同一组输入，报价金额、单位、封印账本和改前一样（没填价的读图多一个只给人看的粗估）', () => {
  for (const [site, rows] of Object.entries(SITES)) {
    it(site, () => {
      for (const row of rows) {
        expect(oldFormula(row), `${row.label}：改前算式现算`).toBe(row.base)
        const { price, modelKey } = quoteSpendLine({ vendorKey: row.vendorKey, modelKey: row.modelKey, request: row.request }, readCatalog())
        // 报价行上的模型号也和改前一样（别名落到目录行）。
        expect(modelKey, `${row.label}：报价行上的模型号`).toBe(oldQuote(row).modelKey)
        if (row.local) {
          expect(price, `${row.label}：本机跑，已知 0`).toMatchObject({ kind: 'local', usd: 0 })
        } else if (row.rough !== undefined) {
          expect(price, `${row.label}：改前没有价，现在写得出一次读图约多少`).toMatchObject({ kind: 'rough', mediaKind: 'image', basis: 'official-token', perCall: true, unit: row.unit, usd: expect.closeTo(row.rough, 8) })
          expect(sumPricesByUnit([{ vendorKey: row.vendorKey, price }]), `${row.label}：合计不算粗估`).toMatchObject({ unknownCount: 1, subtotals: [] })
        } else if (row.base === null) {
          expect(price, `${row.label}：改前估不出，改后也不印价`).toBeNull()
        } else {
          // 金额：同一个目录点数；单位：APIMart 带换算（usd = 点数 / 汇率，点数原样），别家记这一家的点数。
          expect(price, `${row.label}：改后有价`).toMatchObject({ kind: 'estimate', origin: 'catalog', unit: row.unit, credits: row.base })
        }
        // 封印账本：Run 单桶只收用户目录价，记的是同一个数。
        expect(ledgerShotPriceOf(price), `${row.label}：封印账本`).toEqual(row.local ? { known: true, amount: 0 } : row.base === null ? { known: false } : { known: true, amount: row.base })
      }
    })
  }

  it('唯一变化：APIMart 没填价的图片（GPT Image 2）报价金额 null → 公开价 usd；封印账本仍是「未知」（单位不混进单桶），确认卡不印金额', () => {
    const request = req('text_to_image', { modelKey: 'gpt-image-2' }, 'x')
    expect(oldFormula({ label: '', vendorKey: 'apimart', modelKey: 'gpt-image-2', request, parameters: { modelKey: 'gpt-image-2' }, base: null, unit: null })).toBeNull()
    const { price } = quoteSpendLine({ vendorKey: 'apimart', modelKey: 'gpt-image-2', request }, readCatalog())
    expect(price).toMatchObject({ kind: 'estimate', origin: 'snapshot', unit: 'usd' })
    expect(ledgerShotPriceOf(price)).toEqual({ known: false })
  })

  it('本地 ComfyUI：价目主人说「本机跑、已知 0」，封印账本记已知 0（和改前一样）；整组里有一个 ComfyUI 镜头时未知数是 0', () => {
    const local = quoteSpendLine({ vendorKey: COMFY, modelKey: 'workflow', request: req('text_to_image', { modelKey: 'workflow' }, 'x') }, readCatalog())
    expect(local.price).toEqual({ kind: 'local', origin: 'local', unit: 'usd', usd: 0, source: `local:${COMFY}`, vendorName: 'ComfyUI' })
    expect(ledgerShotPriceOf(local.price)).toEqual({ known: true, amount: 0 })
    const sora = quoteSpendLine({ vendorKey: RELAY, modelKey: 'sora-2', request: req('text_to_video', { modelKey: 'sora-2', duration: 8 }, 'x') }, readCatalog())
    const totals = sumPricesByUnit([local, sora])
    expect(totals).toMatchObject({ unknownCount: 0, includesLowerBound: false, itemCount: 2, subtotals: [{ bucket: `credits:${RELAY}`, unit: 'credits', credits: 5 }] })
    // 印出来的字（批量条、Agent 卡同一个出口）：
    const t = i18n.getFixedT('zh-CN') as unknown as Parameters<typeof priceTotalsText>[3]
    // · 混着一个 ComfyUI：条上「预估：约 5 点」（估价写「约」，用户 12-20 拍板），没有「≥」、没有「K 项价未知」。
    expect(priceTotalsText(totals, 'zh-CN', 'credits', t)).toMatchObject({ amount: '约 5 积分', unknownCount: 0, parts: [{ text: '约 5 积分', unit: 'credits' }] })
    // · 全是 ComfyUI：没有可印的数也没有估不出的，费用块不出（PriceTotalsEstimate），不印 0、不印「≥」。
    expect(priceTotalsText(sumPricesByUnit([local, local]), 'zh-CN', 'credits', t)).toMatchObject({ amount: null, unknownCount: 0, parts: [] })
    // · Agent 卡逐镜那一格：本机跑不是可印的价，有它的那组不印价格明细（和改前一样）。
    expect(printableQuote(local.price)).toBeNull()
  })
})
