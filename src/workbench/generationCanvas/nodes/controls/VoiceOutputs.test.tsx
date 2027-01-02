// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import { seedAudioDubbingParams, seedAudioGenerateParams } from '../../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'
import { constrainParameterControls, validateModeConstraints } from '../../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { SEED_AUDIO_15_ARCHETYPE } from '../../../../../electron/shared/modelArchetypes/seedAudio15'
import { applyBuiltinSeeds } from '../../../../../electron/catalog/seedBuiltins'
import { compileProfileOperation, prepareGenerationRequest, profileBodySnapshot } from '../../../../../electron/catalog/profileHttpRequest'
import { selectTaskMapping } from '../../../../../electron/catalog/types'
import type { ModelOption } from '../../../../config/models'
import { createGenerationNode } from '../../model/graphOps'
import { normalizeStoreSnapshot } from '../../store/canvasSnapshotNormalizer'
import { buildCatalogTaskRequest } from '../../runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../runner/generationReferenceResolver'
import InlineParameterBar from '../InlineParameterBar'
import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'
import i18n from '../../../../i18n'
import { fallbackSummaryParts } from '../composerHeadlineSummary'
import { controlInitialValue, parameterControlChangePatch, type DynamicParameterControl } from './parameterControlModel'
import { useParameterAdjustment } from './useParameterAdjustment'
import { SubtitleChoices, VideoOutputSwitch } from './VoiceOutputs'
import { subtitleChoices, type ParameterEdits } from './voiceOutputModel'

const dynamic = (mode: 'generate' | 'dubbing', videoCount = 1): DynamicParameterControl[] =>
  constrainParameterControls(mode === 'generate' ? seedAudioGenerateParams() : seedAudioDubbingParams(), {}, { video_ref: videoCount })
    .map(control => ({ ...control, binding: 'parameter' }))

const formatsOf = (controls: DynamicParameterControl[], key: string): DynamicParameterControl[] =>
  subtitleChoices(controls.find(control => control.key === key)!, controls)!

function applyEdits(meta: Record<string, unknown>, edits: ParameterEdits): Record<string, unknown> {
  return Object.assign({}, meta, ...edits.map(({ control, value }) => parameterControlChangePatch(control, value)))
}

async function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  return {
    host,
    render: (child: React.ReactNode) => act(() => root.render(<MantineProvider env="test">{child}</MantineProvider>)),
    done: async () => { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() },
  }
}

function checkbox(host: HTMLElement, label: string): HTMLInputElement {
  const input = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    .find(item => [...item.labels ?? []].some(element => element.textContent === label))
  expect(input, label).toBeDefined()
  return input!
}

const selected = (host: HTMLElement) => ['SRT', 'JSONL'].filter(label => checkbox(host, label).checked)

it.each(['zh-CN', 'en'])('%s 两个格式各自直接选择，保留四种组合且每次只写被点击的一项', async locale => {
  await i18n.changeLanguage(locale)
  const view = await mount()
  try {
    const formats = formatsOf(dynamic('generate'), 'include_srt')
    let meta: Record<string, unknown> = { include_video: true }
    const onChange = vi.fn((edits: ParameterEdits) => { meta = applyEdits(meta, edits) })
    const render = () => view.render(<SubtitleChoices formats={formats} hasSource={false} meta={meta} onParameterControlsChange={onChange} />)
    await render()
    expect(view.host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(i18n.t('generationCommon.parameters.subtitles'))
    expect(view.host.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)
    expect(view.host.querySelector('[role="radiogroup"]')).toBeNull()
    expect(selected(view.host)).toEqual([])
    expect(onChange).not.toHaveBeenCalled()
    const toggle = async (label: string, expected: string[]) => {
      await act(() => checkbox(view.host, label).click())
      await render()
      expect(selected(view.host)).toEqual(expected)
    }
    await toggle('SRT', ['SRT'])
    expect(meta).toEqual({ include_srt: true, include_video: true })
    await toggle('JSONL', ['SRT', 'JSONL'])
    await toggle('SRT', ['JSONL'])
    await toggle('JSONL', [])
    expect(onChange.mock.calls.map(([edits]) => edits.map(({ control, value }) => [control.key, value]))).toEqual([
      [['include_srt', 'true']], [['include_jsonl', 'true']],
      [['include_srt', 'false']], [['include_jsonl', 'false']],
    ])
    expect(meta).toEqual({ include_srt: false, include_jsonl: false, include_video: true })
  } finally { await view.done() }
})

it('老卡字符串与布尔值各读各写，保留原有数据，保存重开两行与摘要一致', async () => {
  const view = await mount()
  try {
    await i18n.changeLanguage('en')
    const controls = dynamic('dubbing')
    let meta: Record<string, unknown> = { include_srt: 'true', include_jsonl: true, include_source_jsonl: 'true' }
    const onEdit = vi.fn((edits: ParameterEdits) => { meta = applyEdits(meta, edits) })
    const render = () => view.render(<>
      <SubtitleChoices formats={formatsOf(controls, 'include_srt')} hasSource meta={meta} onParameterControlsChange={onEdit} />
      <SubtitleChoices formats={formatsOf(controls, 'include_source_srt')} hasSource meta={meta} onParameterControlsChange={onEdit} />
    </>)
    await render()
    const source = view.host.querySelector<HTMLElement>('[data-subtitle-options="include_source_srt"]')!
    const translated = view.host.querySelector<HTMLElement>('[data-subtitle-options="include_srt"]')!
    expect(source.getAttribute('aria-label')).toBe(i18n.t('generationCommon.parameters.subtitlesSource'))
    expect(translated.getAttribute('aria-label')).toBe(i18n.t('generationCommon.parameters.subtitlesTranslated'))
    expect(selected(translated)).toEqual(['SRT', 'JSONL'])
    expect(selected(source)).toEqual(['JSONL'])
    expect(onEdit).not.toHaveBeenCalled()
    await act(() => checkbox(translated, 'JSONL').click())
    await act(() => checkbox(source, 'SRT').click())
    expect(meta).toEqual({ include_srt: 'true', include_jsonl: false, include_source_srt: true, include_source_jsonl: 'true' })
    // 关闭面板后从真实画布的旧卡存盘格式重新读取。
    const node = createGenerationNode({ id: 'audio', kind: 'audio' })
    meta = normalizeStoreSnapshot(JSON.parse(JSON.stringify({ nodes: [{ ...node, meta }] }))).nodes[0]!.meta!
    await view.render(null)
    await render()
    expect(selected(view.host.querySelector<HTMLElement>('[data-subtitle-options="include_srt"]')!)).toEqual(['SRT'])
    expect(selected(view.host.querySelector<HTMLElement>('[data-subtitle-options="include_source_srt"]')!)).toEqual(['SRT', 'JSONL'])
    expect(onEdit).toHaveBeenCalledTimes(2)
    expect(fallbackSummaryParts(controls, meta, '').map(part => part.text)).toEqual(expect.arrayContaining([
      `${i18n.t('generationCommon.parameters.subtitlesTranslated')} SRT`,
      `${i18n.t('generationCommon.parameters.subtitlesSource')} SRT + JSONL`,
    ]))
  } finally { await view.done() }
})

it('从实际字幕勾选、读盘到真实底栏悬停与编译请求，四个格式都存在且独立保留', async () => {
  const view = await mount()
  try {
    await i18n.changeLanguage('zh-CN')
    const catalog = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-30T00:00:00.000Z').state
    const vendor = catalog.vendors.find(row => row.key === 'apimart')!
    const model = catalog.models.find(row => row.vendorKey === vendor.key && row.modelKey === 'seed-audio-1.5')!
    const option: ModelOption = { value: model.modelKey, label: 'Seed Audio 1.5', kind: 'audio', vendor: vendor.key, modelKey: model.modelKey, meta: model.meta }
    const controls = dynamic('dubbing')
    const node = createGenerationNode({ id: 'voice', kind: 'audio' })
    let meta: Record<string, unknown> = {
      modelKey: model.modelKey, modelVendor: vendor.key, vendor: vendor.key,
      archetype: { id: model.modelKey, modeId: 'dubbing', modeChosenBy: 'human' },
      referenceVideoUrls: ['https://assets.example.com/reference.mp4'],
      include_srt: true, include_jsonl: 'true', include_source_srt: 'true', include_source_jsonl: true,
    }
    const onEdit = vi.fn((edits: ParameterEdits) => { meta = applyEdits(meta, edits) })
    const render = () => view.render(<>
      <SubtitleChoices formats={formatsOf(controls, 'include_srt')} hasSource meta={meta} onParameterControlsChange={onEdit} />
      <SubtitleChoices formats={formatsOf(controls, 'include_source_srt')} hasSource meta={meta} onParameterControlsChange={onEdit} />
    </>)
    const saveRead = () => {
      const restored = normalizeStoreSnapshot(JSON.parse(JSON.stringify({ nodes: [{ ...node, meta }], edges: [] }))).nodes[0]!
      meta = restored.meta!
      return restored
    }
    const outbound = async () => {
      const restored = saveRead()
      const { request } = buildCatalogTaskRequest(restored, { references: resolveGenerationReferences(restored, { nodes: [restored], edges: [] }) })
      const mapping = selectTaskMapping(catalog.mappings, vendor.key, request.kind, model.modelKey, 'dubbing')!
      const prepared = prepareGenerationRequest({ vendor, model, request, mapping, modeId: 'dubbing' })
      const compiled = await compileProfileOperation({ vendor, model, request: prepared.request, operation: mapping.create!, apiKey: 'test-fixture' })
      return profileBodySnapshot(compiled.body)
    }
    await render()
    expect(onEdit).not.toHaveBeenCalled()
    const summary = document.createElement('div')
    summary.innerHTML = renderToStaticMarkup(<MantineProvider env="test">
      <InlineParameterBar modelOptions={[option]} selectedModelOption={option}
        modelCatalogStatus={{ status: 'ready', message: '' }} renderedControls={controls}
        archetype={null} meta={meta} onModelChange={() => {}} onCatalogControlChange={() => {}}
        onParameterControlChange={() => {}} onParameterControlsChange={onEdit}
        footer={{ singleLine: true }} />
    </MantineProvider>)
    const title = summary.querySelector('[data-parameter-summary]')?.getAttribute('title')
    expect(title).toContain('译文字幕 SRT + JSONL')
    expect(title).toContain('原声字幕 SRT + JSONL')
    expect(await outbound()).toMatchObject({ include: ['subtitles.srt', 'subtitles.jsonl', 'subtitles_source.srt', 'subtitles_source.jsonl'] })
    const translated = view.host.querySelector<HTMLElement>('[data-subtitle-options="include_srt"]')!
    const source = view.host.querySelector<HTMLElement>('[data-subtitle-options="include_source_srt"]')!
    await act(() => checkbox(translated, 'JSONL').click())
    await act(() => checkbox(source, 'SRT').click())
    expect(await outbound()).toMatchObject({ include: ['subtitles.srt', 'subtitles_source.jsonl'] })
    await view.render(null)
    await render()
    expect(selected(view.host.querySelector<HTMLElement>('[data-subtitle-options="include_srt"]')!)).toEqual(['SRT'])
    expect(selected(view.host.querySelector<HTMLElement>('[data-subtitle-options="include_source_srt"]')!)).toEqual(['JSONL'])
  } finally { await view.done() }
})

it('只呈现档案允许的格式，真实可用值分别限制各自的勾选', async () => {
  const view = await mount()
  try {
    const controls = dynamic('generate')
    const [srt, jsonl] = formatsOf(controls, 'include_srt')
    const formats = [{ ...srt!, options: srt!.options.filter(option => option.value === false) }, jsonl!]
    const onEdit = vi.fn()
    await view.render(<SubtitleChoices formats={formats} hasSource={false} meta={{}} onParameterControlsChange={onEdit} />)
    expect(checkbox(view.host, 'SRT').disabled).toBe(true)
    expect(checkbox(view.host, 'JSONL').disabled).toBe(false)
    await act(() => checkbox(view.host, 'SRT').click())
    expect(onEdit).not.toHaveBeenCalled()
    await act(() => checkbox(view.host, 'JSONL').click())
    expect(onEdit).toHaveBeenCalledWith([{ control: jsonl, value: 'true' }])
    await view.render(<SubtitleChoices formats={[jsonl!]} hasSource={false} meta={{}} onParameterControlsChange={onEdit} />)
    expect(view.host.querySelectorAll('input[type="checkbox"]')).toHaveLength(1)
    expect(checkbox(view.host, 'JSONL').checked).toBe(false)
  } finally { await view.done() }
})

it('旧稿要求视频但缺少原片时可取消已存的要求，关闭之后没有原片就不能再开启', async () => {
  const view = await mount()
  try {
    let meta = { include_video: true }
    const onChange = vi.fn((control: ModelParameterControl, value: string) => {
      meta = { ...meta, ...parameterControlChangePatch(control, value) }
    })
    function Harness({ videoCount }: { videoCount: number }) {
      const controls = dynamic('generate', videoCount)
      const control = controls.find(item => item.key === 'include_video')!
      const adjustment = useParameterAdjustment(controls, meta, onChange)
      return <>
        {adjustment?.pending && <span data-pending-adjustment="true" />}
        <VideoOutputSwitch control={control} meta={meta} onParameterControlChange={onChange} />
      </>
    }
    const render = (videoCount: number) => view.render(<Harness videoCount={videoCount} />)
    const toggle = () => view.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    const mode = SEED_AUDIO_15_ARCHETYPE.modes[0]!
    const unavailable = dynamic('generate', 0).find(control => control.key === 'include_video')!
    expect(controlInitialValue(unavailable, meta)).toBe('true')
    expect(validateModeConstraints(mode, meta, {})).toMatchObject({ kind: 'optionNeedsSlot', key: 'include_video' })
    await render(0)
    expect(view.host.querySelector('[data-pending-adjustment]')).not.toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    expect(toggle().checked).toBe(true)
    expect(toggle().disabled).toBe(false)
    expect(view.host.textContent).toContain(i18n.t('generationCommon.parameters.videoNeedsSourceOrDisable'))
    const summary = fallbackSummaryParts(dynamic('generate', 0), meta, '').map(part => part.text)
    expect(summary).not.toContain(i18n.t('generationCommon.parameters.videoCopy'))
    await act(() => toggle().click())
    expect(meta.include_video).toBe(false)
    expect(validateModeConstraints(mode, meta, {})).toBeNull()
    await render(0)
    expect(view.host.querySelector('[data-pending-adjustment]')).toBeNull()
    expect(toggle().checked).toBe(false)
    expect(toggle().disabled).toBe(true)
    expect(view.host.textContent).toContain(i18n.t('generationCommon.parameters.videoNeeded'))
    await act(() => toggle().click())
    expect(onChange).toHaveBeenCalledTimes(1)
    await render(1)
    expect(toggle().checked).toBe(false)
    expect(toggle().disabled).toBe(false)
    await act(() => toggle().click())
    expect(meta.include_video).toBe(true)
    await render(1)
    expect(view.host.querySelector('[data-pending-adjustment]')).toBeNull()
    expect(toggle().checked).toBe(true)
  } finally { await view.done() }
})
