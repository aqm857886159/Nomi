import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PIXVERSE_V6_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/pixverse6'
import { NANO_BANANA_2_ARCHETYPE } from '../../../../../electron/shared/modelArchetypes/nanoBanana2'
import type { ModelOption } from '../../../../config/models'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'

const spies = vi.hoisted(() => ({
  applyCanvasToolCall: vi.fn(),
  confirmAndRunNode: vi.fn(),
  confirmAndRunPlan: vi.fn(),
}))

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('../../../generationCanvas/agent/applyCanvasToolCall', () => ({
  applyCanvasToolCall: spies.applyCanvasToolCall,
}))
vi.mock('../../../generationCanvas/runner/generationRunController', () => ({
  confirmAndRunNode: spies.confirmAndRunNode,
  regenerateNodeInPlace: vi.fn(),
}))
vi.mock('../../../generationCanvas/components/batchPlanPreview', () => ({
  confirmAndRunPlan: spies.confirmAndRunPlan,
  reportOpenRunSkips: vi.fn(),
}))

const { generateShotRow } = await import('./storyboardRowActions')
const { default: ShotComposerBar } = await import('../shotRow/ShotComposerBar')

const NANO_BANANA = { value: 'nano-banana', label: 'Nano Banana', vendor: 'apimart', modelKey: 'nano-banana', kind: 'image' } as ModelOption
const EDIT_MODE = NANO_BANANA_2_ARCHETYPE.modes.find((mode) => mode.id === 'edit')!

describe('missing-required outbound block', () => {
  const old: PlanShot = {
    index: 1, shotId: 'old-duration', shotKind: 'video', durationSec: 15, anchorIds: [], prompt: 'Door',
    modelKey: 'pixverse-v6', modelVendor: 'apimart', modeId: 'firstlast', params: { resolution: '540p' },
  }
  const firstLast = PIXVERSE_V6_ARCHETYPE.modes.find(mode => mode.id === 'firstlast')!

  it('首尾帧旧行的落地值已是 8，底栏仍对照原来的 15 要求确认', () => {
    const html = renderToStaticMarkup(React.createElement(MantineProvider, { env: 'test' }, React.createElement(ShotComposerBar, {
      shot: old,
      effectiveModeId: 'firstlast',
      modelOptions: [{ value: 'pixverse-v6', label: 'PixVerse V6', vendor: 'apimart', modelKey: 'pixverse-v6', kind: 'video' } as ModelOption],
      aspect: '16:9', onChangeAspect: () => {}, onUpdate: () => {}, onGenerate: () => {},
    })))
    expect(html).toContain('data-parameter-adjustment="duration"')
    expect(html).toContain('generationCommon.parameters.useValue')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-storyboard-generate-state="idle"/)
    expect(old.durationSec).toBe(15)
  })

  it('绕过底栏也必须在改写旧镜、创建节点和确认前拒绝', async () => {
    const plan = { title: 'Test', anchors: [], shots: [old] }
    await expect(generateShotRow({ documentId: 'doc-1', designId: 'design-1', plan, initiator: 'user' }, old, firstLast))
      .rejects.toThrow(/15.*8|adjustBeforeSend/)
    expect(old.durationSec).toBe(15)
    expect(spies.applyCanvasToolCall).not.toHaveBeenCalled()
    expect(spies.confirmAndRunNode).not.toHaveBeenCalled()
    expect(spies.confirmAndRunPlan).not.toHaveBeenCalled()
  })

  it('generateShotRow refuses to materialize or confirm when required slots are missing', async () => {
    spies.applyCanvasToolCall.mockClear()
    spies.confirmAndRunNode.mockClear()
    spies.confirmAndRunPlan.mockClear()

    const shot: PlanShot = {
      index: 1,
      shotId: 'shot-missing',
      shotKind: 'image',
      durationSec: 3,
      anchorIds: [],
      modelKey: 'nano-banana',
      modeId: 'edit',
      prompt: 'Edit without input image',
    }
    const plan: StoryboardPlan = { title: 'Test', anchors: [], shots: [shot] }

    await generateShotRow({ documentId: 'doc-1', designId: 'design-1', plan, initiator: 'user' }, shot, EDIT_MODE)

    expect(spies.applyCanvasToolCall).not.toHaveBeenCalled()
    expect(spies.confirmAndRunNode).not.toHaveBeenCalled()
    expect(spies.confirmAndRunPlan).not.toHaveBeenCalled()
  })

  it('ShotComposerBar disables the generate button when generateDisabled is true', () => {
    const shot: PlanShot = {
      index: 1,
      shotId: 'shot-missing',
      shotKind: 'image',
      durationSec: 3,
      anchorIds: [],
      modelKey: 'nano-banana',
      modeId: 'edit',
      prompt: 'Edit without input image',
    }
    const html = renderToStaticMarkup(React.createElement(MantineProvider, { env: 'test' }, React.createElement(ShotComposerBar, {
      shot,
      modelOptions: [NANO_BANANA],
      aspect: '9:16',
      onChangeAspect: () => {},
      onUpdate: () => {},
      onGenerate: () => {},
      generateDisabled: true,
      generateDisabledReason: 'Missing reference image',
    })))
    expect(html).toContain('title="Missing reference image"')
    expect(html).toContain('data-storyboard-generate-state="idle"')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-storyboard-generate-state="idle"/)
  })
})
