// 参数面板的真实控件写入节点 → 画布提交 → 主进程准备、编译与封存。
// 固定已有声音 ID、缺省值和产物字段，避免调整控件时无声地改掉实际请求。
import { describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import { compileProfileOperation, prepareGenerationRequest, profileBodySnapshot } from '../../../../electron/catalog/profileHttpRequest'
import { selectTaskMapping } from '../../../../electron/catalog/types'
import type { ModelOption } from '../../../config/models'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveRenderedControls } from '../nodes/nodeModelArchetype'
import { controlInitialValue, defaultPatchForControls, isParameterControl, parameterControlChangePatch } from '../nodes/controls/parameterControlModel'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { resolveGenerationReferences } from './generationReferenceResolver'

const MODEL = 'seed-audio-1.5'
const LINE = '海风轻拂。'
const VIDEO = 'https://assets.example.com/reference.mp4'
const AUDIO = 'https://assets.example.com/reference.mp3'
const catalog = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-30T00:00:00.000Z').state
const vendor = catalog.vendors.find(row => row.key === 'apimart')!
const model = catalog.models.find(row => row.vendorKey === vendor.key && row.modelKey === MODEL)!
const option: ModelOption = { value: model.modelKey, label: 'Seed Audio 1.5', kind: 'audio', vendor: vendor.key, modelKey: model.modelKey, meta: model.meta }

function card(modeId: 'generate' | 'dubbing', stored: Record<string, unknown> = {}): GenerationCanvasNode & { meta: Record<string, unknown> } {
  const base = createGenerationNode({ id: 'audio', kind: 'audio', prompt: modeId === 'generate' ? LINE : '' })
  return { ...base, meta: { modelKey: MODEL, modelVendor: vendor.key, vendor: vendor.key, archetype: { id: MODEL, modeId, modeChosenBy: 'human' }, ...stored } }
}

function controls(node: ReturnType<typeof card>) {
  return resolveRenderedControls(option, node.meta, false, false, { node, graph: { nodes: [node], edges: [] } })
}

function setParameters(node: ReturnType<typeof card>, values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    const control = controls(node).find(item => item.key === key)
    if (!control || !isParameterControl(control)) throw new Error(`Missing parameter: ${key}`)
    node.meta = { ...node.meta, ...parameterControlChangePatch(control, value) }
  }
  return node
}

async function outbound(node: ReturnType<typeof card>) {
  const { request } = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, { nodes: [node], edges: [] }) })
  const modeId = (request.extras?.archetype as { modeId: string }).modeId
  const mapping = selectTaskMapping(catalog.mappings, vendor.key, request.kind, MODEL, modeId)
  if (!mapping?.create) throw new Error(`Missing create operation: ${modeId}`)
  const prepared = prepareGenerationRequest({ vendor, model, request, mapping, modeId })
  const compiled = await compileProfileOperation({ vendor, model, request: prepared.request, operation: mapping.create, apiKey: 'fixture-only' })
  expect(compiled.transport.url).toBe('https://api.apimart.ai/v1/audios/generations')
  return profileBodySnapshot(compiled.body)
}

// 已上线六个预设的 ID：期望独立于档案的当前配置，能抓住误删、改 ID 或选择错位。
const PRESETS = [
  ['Vivi', 'speaker://zh_female_vv_uranus_bigtts'],
  ['高冷沉稳', 'speaker://zh_male_gaolengchenwen_uranus_bigtts'],
  ['Knightley', 'speaker://en_male_knightley_uranus_bigtts'],
  ['磁性解说男声', 'speaker://zh_male_cixingjieshuonan_uranus_bigtts'],
  ['开朗姐姐', 'speaker://zh_female_kailangjiejie_uranus_bigtts'],
  ['温柔淑女', 'speaker://zh_female_wenroushunv_uranus_bigtts'],
] as const

describe('Seed Audio 1.5 声音参数出站合同', () => {
  it('新建默认和明确留空都不指定声音，也不主动索要附加产物', async () => {
    const fresh = card('generate')
    const voice = controls(fresh).filter(isParameterControl).find(item => item.key === 'preset_voice')!
    expect(controlInitialValue(voice, fresh.meta)).toBe('')
    expect(voice.presets?.map(preset => preset.value)).toEqual(PRESETS.map(([, voiceId]) => voiceId))
    const defaults = card('generate', defaultPatchForControls(controls(fresh)))
    const cleared = setParameters(card('generate', { preset_voice: PRESETS[0][1] }), { preset_voice: '' })
    for (const node of [fresh, defaults, cleared]) {
      const body = await outbound(node)
      expect(body).toMatchObject({ task_type: 'generate', prompt: LINE, output_format: 'mp3', audio_config: { speech_rate: 0, loudness_rate: 0, pitch_rate: 0 } })
      expect(body).not.toHaveProperty('audio_urls')
      expect(body).not.toHaveProperty('include')
    }
  })

  it.each(PRESETS)('点选 %s 后只用相应声音朗读', async (label, voiceId) => {
    const body = await outbound(setParameters(card('generate'), { preset_voice: voiceId }))
    expect(body).toMatchObject({ audio_urls: [voiceId], prompt: `用 @音频1（${label}）的音色朗读：“${LINE}”` })
  })

  it('旧自填值原样发送，修改后发送新值；与已上传音频同时使用时保留原文', async () => {
    // 仅是已有测试中的合法格式示例，不冒充可试听的授权样音。
    const old = card('generate', { preset_voice: 'file://voice-01ABC' })
    expect(await outbound(old)).toMatchObject({ audio_urls: ['file://voice-01ABC'], prompt: `用 @音频1的音色朗读：“${LINE}”` })
    const edited = setParameters(old, { preset_voice: 'speaker://demo' })
    expect(await outbound(edited)).toMatchObject({ audio_urls: ['speaker://demo'], prompt: `用 @音频1的音色朗读：“${LINE}”` })
    edited.meta = { ...edited.meta, referenceAudioUrls: [AUDIO] }
    expect(await outbound(edited)).toMatchObject({ audio_urls: [AUDIO, 'speaker://demo'], prompt: LINE })
  })

  it.each([
    [false, false, false, []],
    [true, false, false, ['video_url']],
    [false, true, false, ['subtitles.srt']],
    [false, false, true, ['subtitles.jsonl']],
    [true, true, false, ['video_url', 'subtitles.srt']],
    [true, false, true, ['video_url', 'subtitles.jsonl']],
    [false, true, true, ['subtitles.srt', 'subtitles.jsonl']],
    [true, true, true, ['video_url', 'subtitles.srt', 'subtitles.jsonl']],
  ] as const)('附加文件 video=%s SRT=%s JSONL=%s → %j', async (video, srt, jsonl, include) => {
    const node = setParameters(card('generate', { referenceVideoUrls: [VIDEO], preset_voice: PRESETS[0][1] }), {
      include_video: String(video), include_srt: String(srt), include_jsonl: String(jsonl),
    })
    const body = await outbound(node)
    expect(body).toMatchObject({ task_type: 'generate', video_urls: [VIDEO], audio_urls: [PRESETS[0][1]], prompt: LINE })
    if (include.length) expect(body).toHaveProperty('include', include)
    else expect(body).not.toHaveProperty('include')
  })

  it('翻译配音默认不附加文件，用户可同时取翻译字幕和原字幕', async () => {
    const node = card('dubbing', { referenceVideoUrls: [VIDEO] })
    const defaults = await outbound(node)
    expect(defaults).toMatchObject({ task_type: 'dubbing', video_urls: [VIDEO], dubbing_config: { target_language: 'zh', dialogue_enhancement: 'off' } })
    expect(defaults).not.toHaveProperty('include')
    const enabled = setParameters(node, { target_language: 'en', include_video: 'true', include_srt: 'true', include_jsonl: 'true', include_source_srt: 'true', include_source_jsonl: 'true' })
    expect(await outbound(enabled)).toMatchObject({
      task_type: 'dubbing', dubbing_config: { target_language: 'en' },
      include: ['video_url', 'subtitles.srt', 'subtitles.jsonl', 'subtitles_source.srt', 'subtitles_source.jsonl'],
    })
  })
})
