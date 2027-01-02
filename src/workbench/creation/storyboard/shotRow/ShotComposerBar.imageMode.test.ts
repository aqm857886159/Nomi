import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ModelOption } from '../../../../config/models'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { PlanShotPatch } from '../../../generationCanvas/agent/storyboardPlanEdits'
import ShotComposerBar from './ShotComposerBar'

/**
 * 分镜图片镜存成「改图」、一张参考都没有时，这一行要有能切方式的入口，切到文生图后方式写回方案。
 * 2026-11-15 参数面板 PR 第二次验收补核：修补时拿掉了图片镜的方式入口，存成改图的镜（老数据 / Agent 写的 /
 * 自动引用切过去的）红框「缺输入图参考」却没有地方切回去，页底「生成剩余」一直跳过它。
 *
 * 量法：把设计系统的下拉换成记下属性的替身，从底栏里取「方式」那一颗，按创作者的选法调它的 onChange。
 */
type SelectProps = { ariaLabel?: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }
const selects: SelectProps[] = []

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../../../../design', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../../design')>(),
  NomiSelect: (props: SelectProps) => { selects.push(props); return null },
}))

type ParamsProps = React.ComponentProps<typeof import('./StoryboardComposerParams').default>
const bars: ParamsProps[] = []
vi.mock('./StoryboardComposerParams', async (importOriginal) => {
  const real = await importOriginal<typeof import('./StoryboardComposerParams')>()
  return { ...real, default: (props: ParamsProps) => { bars.push(props); return React.createElement(real.default, props) } }
})

const GPT_IMAGE = { value: 'gpt-image-2', label: 'GPT Image 2', vendor: 'apimart', modelKey: 'gpt-image-2', kind: 'image' } as ModelOption

const imageShot = (over: Partial<PlanShot> = {}): PlanShot => ({
  index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 3, anchorIds: [], prompt: '雨夜巷口',
  modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 'i2i', ...over,
})

function modeSelectOf(shot: PlanShot, onUpdate: (patch: PlanShotPatch) => void): SelectProps | undefined {
  selects.length = 0
  renderToStaticMarkup(React.createElement(MantineProvider, { env: 'test' }, React.createElement(ShotComposerBar, {
    shot, modelOptions: [GPT_IMAGE], aspect: '16:9', onChangeAspect: () => {}, onUpdate: (edit) => onUpdate(edit(shot)),
  })))
  return selects.find((select) => select.ariaLabel === 'generationCommon.modeMenu.heading')
}

describe('旧行按实际生效的档位显示并等待确认', () => {
  it('没有指定模型也能采用时长建议，只写秒数，继续跟随默认模型', () => {
    const veo = { value: 'veo3.1-fast-official', modelKey: 'veo3.1-fast-official', vendor: 'apimart', kind: 'video', label: 'Veo' } as ModelOption
    const shot = imageShot({ shotKind: 'video', modelKey: undefined, modelVendor: undefined, modeId: undefined, durationSec: 5 })
    const patches: PlanShotPatch[] = []
    bars.length = 0
    const html = renderToStaticMarkup(React.createElement(MantineProvider, { env: 'test' }, React.createElement(ShotComposerBar, {
      shot, effectiveOption: veo, effectiveModeId: 't2v', modelOptions: [veo], aspect: '16:9',
      onChangeAspect: () => {}, onUpdate: edit => patches.push(edit(shot)), onGenerate: () => {},
    })))
    expect(html).toContain('data-parameter-adjustment="duration"')
    expect(html).toContain('generationCommon.parameters.useValue')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-storyboard-generate-state="idle"/)
    expect(patches).toEqual([])
    bars.at(-1)!.onChange({ kind: 'duration', value: 4 })
    expect(patches).toEqual([{ durationSec: 4 }])
    expect(shot.durationSec).toBe(5)
  })

  it('两份输入占掉两个名额，旧数量 14 的一行要能确认 13', () => {
    const model = { value: 'doubao-seedream-4.5', modelKey: 'doubao-seedream-4.5', label: 'Seedream', vendor: 'apimart', kind: 'image' } as ModelOption
    const shot = imageShot({ modelKey: model.value, modeId: 'edit', params: { n: 14, resolution: '2K' },
      referenceBindings: { image_ref: [{ url: 'https://example.com/a.png' }, { url: 'https://example.com/b.png' }] } })
    const patches: PlanShotPatch[] = []
    const html = renderToStaticMarkup(React.createElement(MantineProvider, { env: 'test' }, React.createElement(ShotComposerBar, {
      shot, modelOptions: [model], aspect: '16:9', onChangeAspect: () => {}, onUpdate: edit => patches.push(edit(shot)), onGenerate: () => {},
    })))
    expect(html).toContain('data-parameter-adjustment="n"')
    expect(patches).toEqual([])
    bars.at(-1)!.onChange({ kind: 'param', key: 'resolution', value: '2K' })
    expect(patches).toEqual([{ params: { n: 13, resolution: '2K' } }])
    expect(shot.params?.n).toBe(14)
  })
})

describe('分镜图片镜：存成改图、没有参考 → 这一行切得回文生图', () => {
  it('底栏有方式入口，当前显示改图，选项里有文生图', () => {
    const select = modeSelectOf(imageShot(), () => {})
    expect(select, '图片镜这一行要有方式入口').toBeDefined()
    expect(select!.value).toBe('i2i')
    expect(select!.options.map((option) => option.value)).toEqual(expect.arrayContaining(['t2i', 'i2i']))
  })

  it('选文生图 → 方式写回方案，无参数时保持 undefined，兼容参数保留、未知参数按 resolveModelParams 丢弃', () => {
    const patches: PlanShotPatch[] = []
    const select = modeSelectOf(imageShot(), (patch) => patches.push(patch))
    select?.onChange('t2i')
    expect(patches).toEqual([{ modeId: 't2i', params: undefined }])

    const withParams: PlanShotPatch[] = []
    const selectWithParams = modeSelectOf(imageShot({ params: { resolution: '2K', aspect_ratio: '9:16', unknown_legacy_key: 'stale' } }), (patch) => withParams.push(patch))
    selectWithParams?.onChange('t2i')
    expect(withParams).toEqual([{ modeId: 't2i', params: { resolution: '2K', aspect_ratio: '9:16' } }])
  })
})

describe('换模型', () => {
  it('先出首帧再出视频的镜头，换个视频模型还是先出首帧', () => {
    const veo = { value: 'veo-3.1', label: 'Veo 3.1', vendor: 'kie', modelKey: 'veo-3.1', kind: 'video' } as ModelOption
    const patches: PlanShotPatch[] = []
    const shot = imageShot({ shotKind: 'video', modelKey: 'other', modeId: 'i2v', frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '巷口' } }] })
    bars.length = 0
    renderToStaticMarkup(React.createElement(MantineProvider, { env: 'test' }, React.createElement(ShotComposerBar, {
      shot, modelOptions: [veo, GPT_IMAGE], aspect: '16:9', onChangeAspect: () => {}, onUpdate: (edit) => patches.push(edit(shot)),
    })))
    bars[0]!.onModelChange({ modelKey: 'veo-3.1', modelVendor: 'kie' })
    expect(patches[0]).toMatchObject({ modelKey: 'veo-3.1' })
    expect(patches[0]).not.toHaveProperty('frames')
    expect(patches[0]).not.toHaveProperty('shotKind')
  })
})
