/**
 * 选了嗓子念台词的约价（Seed Audio 1.5）：按台词长短报「约」，不再按六分钟上限报「最多」。
 *   发送键问价时提示词是清空的，只带折好的整秒；真发的那份从报文里的台词折——两边必须是同一个数；
 *   供应商提交时先押六分钟的钱（官方原话在 seedAudio15WireFacts.ts），押多少照实带着，余额够不够看它。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import { buildCatalogTaskRequest } from '../../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'
import { buildWorld } from '../../../tests/world'
import { readCatalog } from '../../catalog/catalogStore'
import { BUILTIN_VOICE_SUCCESSORS, spokenLineSeconds } from '../../shared/audioCapabilities/seedAudio15WireFacts'
import { quoteFinalRequest } from './vendorPricePreview'

const USD_PER_SECOND = 0.15 / 60
const SIX_MINUTES = { usd: 0.9, credits: 9 }
const vivi = BUILTIN_VOICE_SUCCESSORS.alloy!
const knightley = BUILTIN_VOICE_SUCCESSORS.fable!

const cleanups: Array<() => void> = []
beforeAll(() => {
  const world = buildWorld({ projects: [] })
  cleanups.push(world.cleanup, world.activate())
})
afterAll(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup() })

function card(prompt: string, meta: Record<string, unknown> = { preset_voice: vivi.presetVoice }) {
  const node = createGenerationNode({ id: 'line', kind: 'audio', prompt })
  node.meta = { modelVendor: 'apimart', modelKey: 'seed-audio-1.5', archetype: { id: 'seed-audio-1.5', modeId: 'generate' }, ...meta }
  return node
}
const askedBy = (node: ReturnType<typeof card>) => priceRequest(node, { nodes: [node], edges: [] })!
const onTheButton = (node: ReturnType<typeof card>) => quoteFinalRequest(askedBy(node), readCatalog())
/** 真发的那份：提示词在里面，没有界面折好的秒数。 */
const whenSent = (node: ReturnType<typeof card>) => {
  const { vendor, request } = buildCatalogTaskRequest(node, { references: {} })
  expect(request.prompt).toBe(node.prompt)
  return quoteFinalRequest({ vendorKey: vendor, request }, readCatalog())
}

const TEN_SECONDS = '海风轻拂，她终于回到了这座小城。码头的灯一盏盏亮起来，有人在远处喊她的名字，她没有回头。'
const NARRATION = '海风轻拂，她终于回到了这座小城。码头的灯一盏一盏亮起来，像多年前一样。'.repeat(27).slice(0, 930)
const spokenCharacters = (text: string) => text.match(/[\u4e00-\u9fff]/g)!.length

describe('选了嗓子的念白：按台词长短报「约」', () => {
  it.each([
    ['十秒的台词', TEN_SECONDS, 40],
    ['八百字的旁白', NARRATION, 800],
  ])('%s：约价在真价的一倍到一倍半之间', (_name, line, characters) => {
    expect(Math.abs(spokenCharacters(line) - characters)).toBeLessThanOrEqual(characters * 0.05)
    const real = (spokenCharacters(line) / 4) * USD_PER_SECOND
    const quote = onTheButton(card(line))
    expect(quote).toMatchObject({ kind: 'estimate', origin: 'snapshot', unit: 'usd', heldCredits: expect.closeTo(SIX_MINUTES.credits, 6) })
    const { usd } = quote as { usd: number }
    expect(usd / real).toBeGreaterThanOrEqual(1)
    expect(usd / real).toBeLessThanOrEqual(1.5)
  })

  it.each([
    ['中文', card(TEN_SECONDS)],
    ['英文、慢一半', card('The harbor was quiet that night. Nobody called her name.', { preset_voice: knightley.presetVoice, speech_rate: -50 })],
    ['创作者自己写的说法、快一倍', card('低声说：“别回头，一直往前走。”', { preset_voice: 'file://voice-01ABC', speech_rate: 100 })],
    ['长到估不了', card(NARRATION.repeat(3))],
  ])('%s：发送键上的数 = 真发的那份算出来的数', (_name, node) => {
    expect(onTheButton(node)).toEqual(whenSent(node))
  })

  it('问价不带台词；多打一个字、秒数没变，就是同一个问题', () => {
    const asked = askedBy(card('别回头，一直往前走'))
    expect(JSON.stringify(asked)).not.toContain('别回头')
    expect(asked.spokenSeconds).toBe(spokenLineSeconds('别回头，一直往前走', 0))
    expect(askedBy(card('别回头，一直往前走吧'))).toEqual(asked)
    expect(askedBy(card(TEN_SECONDS))).not.toEqual(asked)
  })
})

describe('看不出念多久的：照旧按六分钟报「最多」', () => {
  it.each([
    ['没选嗓子，只写描述', card('雨声，远处有雷。', {})],
    ['还没写台词', card('')],
    ['台词里自己标了时间', card('[0.5s:90s] “别回头。”')],
    ['比六分钟还长', card(NARRATION.repeat(3))],
  ])('%s', (_name, node) => {
    const quote = onTheButton(node)
    expect(quote).toMatchObject({ kind: 'upper-bound', bound: { by: 'auto-duration', seconds: 360 }, usd: expect.closeTo(SIX_MINUTES.usd, 6) })
    expect(quote).not.toHaveProperty('heldCredits')
  })

  it.each(['audio_urls', 'image_urls', 'video_urls'])('还带了参考素材（%s）', (key) => {
    const { vendorKey, request } = askedBy(key === 'image_urls' ? card(TEN_SECONDS, {}) : card(TEN_SECONDS))
    const archetypeInput = { ...(request.extras?.archetypeInput as object), [key]: ['https://example.com/reference'] }
    const quote = quoteFinalRequest({ vendorKey, request: { ...request, extras: { ...request.extras, archetypeInput } }, spokenSeconds: 12 }, readCatalog())
    expect(quote).toMatchObject({ kind: 'upper-bound' })
  })

  it.each([vivi.presetVoice, knightley.presetVoice, 'file://voice-01ABC'])('参考图和手选音色 %s 不能一起发，不能给出删掉音色后的报价', (preset_voice) => {
    const { vendorKey, request } = askedBy(card(TEN_SECONDS, { preset_voice }))
    const archetypeInput = { ...(request.extras?.archetypeInput as object), image_urls: ['https://example.com/reference'] }
    const quote = quoteFinalRequest({ vendorKey, request: { ...request, extras: { ...request.extras, archetypeInput } }, spokenSeconds: 12 }, readCatalog())
    expect(quote).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
  })
})
