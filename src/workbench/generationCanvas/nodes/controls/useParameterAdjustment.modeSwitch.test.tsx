// @vitest-environment jsdom
/** 人手换方式：他调过、新方式没有或没原样带过来的，当场说一句；没动过的默认值、换了模型，都不说。 */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HAPPYHORSE_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/happyhorse'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../../electron/shared/canvas/aspectExplicit'
import i18n from '../../../../i18n'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { applyHumanModeChoice, archetypeModeById } from './archetypeMeta'
import type { DynamicModelControl } from './parameterControlModel'
import { useParameterAdjustment } from './useParameterAdjustment'

type Meta = Record<string, unknown>
const controlsOf = (modeId: string): DynamicModelControl[] => archetypeModeById(HAPPYHORSE_ARCHETYPE, modeId).params.map((control) => ({ ...control, binding: 'parameter' as const }))
const labelOf = (key: string) => translateModelDisplayText(archetypeModeById(HAPPYHORSE_ARCHETYPE, 't2v').params.find((control) => control.key === key)!.label)
const written = (meta: Meta): Meta => ({ modelKey: 'happyhorse', modelVendor: 'apimart', archetype: { id: HAPPYHORSE_ARCHETYPE.id, modeId: 't2v' }, resolution: '1080p', duration: 5, aspect_ratio: '16:9', ...meta })

function Said({ modeId, meta }: { modeId: string; meta: Meta }) {
  return <>{useParameterAdjustment(controlsOf(modeId), meta, () => {})?.notice}</>
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
const show = (modeId: string, meta: Meta) => act(() => root.render(<MantineProvider env="test"><Said modeId={modeId} meta={meta} /></MantineProvider>))
const said = () => [...host.querySelectorAll('[role="status"] span')].map((line) => line.textContent)

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); await i18n.changeLanguage('zh-CN') })

it.each(['zh-CN', 'en'])('%s 他选过 10 秒和 9:16，换到改视频：两样都选不了，各说一句；换回来就不再说', async (locale) => {
  await i18n.changeLanguage(locale)
  const before = written({ duration: 10, aspect_ratio: '9:16', [ASPECT_EXPLICIT_META_KEY]: true })
  await show('t2v', before)
  expect(said()).toEqual([])
  await show('edit', applyHumanModeChoice(before, HAPPYHORSE_ARCHETYPE, 'edit'))
  const line = (key: string, from: string) => i18n.t('generationCommon.parameters.modeHasNoSetting', { label: labelOf(key), from })
  expect(said().sort()).toEqual([line('duration', i18n.t('generationCommon.parameters.secondsValue', { value: 10 })), line('aspect_ratio', '9:16')].sort())
  await show('t2v', before)
  expect(said()).toEqual([])
})

it('停在默认的、替他铺的画幅，换方式都不说', async () => {
  const before = written({ aspect_ratio: '9:16' })
  await show('t2v', before)
  await show('edit', applyHumanModeChoice(before, HAPPYHORSE_ARCHETYPE, 'edit'))
  expect(said()).toEqual([])
})

it('换了模型整份重铺，照旧不加说明', async () => {
  await show('t2v', written({ duration: 10 }))
  await show('edit', written({ modelKey: 'another', archetype: { id: 'another', modeId: 'edit' }, duration: undefined }))
  expect(said()).toEqual([])
})
