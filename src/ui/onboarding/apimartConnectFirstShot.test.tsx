// @vitest-environment jsdom
// 开户页：他说得出「我这一段要多少钱、连好以后回到哪」。留着一句要新画面的话，写的是那一段；没有，就写拍一段多少。
import React, { act } from 'react'
import { MantineProvider } from '@mantine/core'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { buildNomiTheme } from '../../theme/nomiTheme'
import { laneClient } from '../../workbench/ai/lane/laneClient'
import { createGenerationNode } from '../../workbench/generationCanvas/model/graphOps'
import { canvasConnectShot, type CanvasConnectShot } from './apimartCanvasConnectShot'
import type { AwaitingModelReply, RecoveredAgentDraft } from '../../workbench/ai/projectAgentDraftRecovery'
import { resetSendCostUnitForTest } from '../../workbench/generationCanvas/spend/sendCostUnitStore'
import { planPhotoSwap, shippedShots } from '../../workbench/onboarding/firstFilmPhotos'
import { BUNDLED_FIRST_FILM_ASSETS, buildFirstFilmTimeline } from '../../workbench/onboarding/firstFilmProject'
import { loadTimeline, saveTimeline } from '../../workbench/timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../../workbench/timeline/timelineTypes'
import { useWorkbenchStore } from '../../workbench/workbenchStore'
import { ApimartConnectPage } from './ApimartConnectPage'

const BINDING = { projectId: 'p1', immutableProjectUuid: 'uuid-1', projectGeneration: 1 }
const kept = (awaitingModel: AwaitingModelReply | undefined, projectUuid = BINDING.immutableProjectUuid): RecoveredAgentDraft => ({
  id: 'held', projectUuid, conversation: { laneName: '冬禾护手霜', sessionId: 's' }, awaitingModel,
  text: '店门口在下雪', displayText: null, skill: null, template: null, references: [], intent: null, attachments: [],
})

const firstFilm = buildFirstFilmTimeline(BUNDLED_FIRST_FILM_ASSETS, 'zh-CN')
const empty = useWorkbenchStore.getState().timeline
const PHOTO: TimelineClip = {
  id: 'photo', type: 'image', sourceNodeId: 'asset', label: '店门口.jpg', url: 'nomi-local://asset/p1/assets/imports/1.jpg',
  startFrame: 0, endFrame: 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio: 3 / 4,
}
let root: Root, host: HTMLElement
const show = async (drafts: RecoveredAgentDraft[], canvasShot?: CanvasConnectShot) => {
  useWorkbenchStore.setState({ projectAgentRecoveredDrafts: drafts, timeline: loadTimeline({ ...empty, textClips: firstFilm.textClips }).timeline })
  await act(async () => root.render(
    <MantineProvider theme={buildNomiTheme()} env="test"><ApimartConnectPage originLabel="天冷了 进来喝杯热的" canvasShot={canvasShot} onBack={vi.fn()} onSaved={vi.fn()} /></MantineProvider>,
  ))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve)) })
  const textOf = (selector: string) => host.querySelector(selector)?.textContent
  return { cost: textOf('[data-apimart-cost] h2'), back: textOf('[data-apimart-return-line]') }
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  await i18n.changeLanguage('zh-CN')
  resetSendCostUnitForTest()
  vi.spyOn(laneClient, 'context').mockReturnValue({ binding: BINDING } as ReturnType<typeof laneClient.context>)
  Object.assign(window, { nomiDesktop: { onboarding: { vendorPricePreview: async () => ({ kind: 'estimate', origin: 'snapshot', unit: 'usd', usd: 0.090756, source: 'test' }) } } })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, 'nomiDesktop') })

it('留着一句要新画面的话：价钱是他那一段的，连好回到那句话', async () => {
  expect(await show([kept('new-shot')])).toEqual({ cost: '你要的这一段：5 秒，约 ¥0.61', back: i18n.t('onboardingProviders.apimartConnect.returnToSentence') })
})

it('画布换卡、空词再从助手打开：每次只读这一张，未选模型不问样片价', async () => {
  const request = vi.spyOn(window.nomiDesktop!.onboarding!, 'vendorPricePreview')
  const drafts = [kept('new-shot')]
  const image = createGenerationNode({ id: 'i', kind: 'image', prompt: '亮着灯的窗'.repeat(100) })
  const video = createGenerationNode({ id: 'v', kind: 'video' })
  video.meta = { durationSeconds: 12 }
  const graph = { nodes: [image, video], edges: [] }
  const prompt = () => host.querySelector('[data-apimart-prompt]')
  expect(await show(drafts, canvasConnectShot(image, graph))).toEqual({
    cost: i18n.t('firstFilm.newShot.asked.image'), back: i18n.t('onboardingProviders.apimartConnect.returnToSentence'),
  })
  expect(prompt()?.textContent).toBe(image.prompt)
  expect(prompt()?.classList.contains('line-clamp-3')).toBe(true)
  expect((await show(drafts, canvasConnectShot(video, graph))).cost).toBe(i18n.t('firstFilm.newShot.asked.costUnread', { seconds: 12 }))
  expect(prompt()).toBeNull()
  video.meta = {}
  expect((await show(drafts, canvasConnectShot(video, graph))).cost).toBe(i18n.t('firstFilm.newShot.asked.shot'))
  expect(request).not.toHaveBeenCalled()
  expect((await show(drafts)).cost).toBe(i18n.t('firstFilm.newShot.asked.cost', { seconds: 5, price: '¥0.61' }))
  expect(prompt()).toBeNull()
})

it.each([
  ['image', 'gpt-image-2'],
  ['video', 'doubao-seedance-2.0'],
] as const)('画布 %s 把这一张的价写在原话上面，读不到价就省略', async (kind, modelKey) => {
  await i18n.changeLanguage('en')
  const request = vi.spyOn(window.nomiDesktop!.onboarding!, 'vendorPricePreview')
  const node = createGenerationNode({ id: 'card', kind, prompt: 'Two windows' })
  node.meta = { modelVendor: 'apimart', modelKey, duration: 8 }
  const shot = canvasConnectShot(node, { nodes: [node], edges: [] })!
  const price = '$0.091'
  const cost = kind === 'image' ? i18n.t('firstFilm.newShot.asked.imageCost', { price }) : i18n.t('firstFilm.newShot.asked.cost', { seconds: 8, price })
  expect((await show([], shot)).cost).toBe(cost)
  expect(host.querySelector('[data-apimart-prompt]')?.textContent).toBe(node.prompt)
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: '', extras: expect.objectContaining({ modelKey }) }) }))
  const title = kind === 'image' ? i18n.t('firstFilm.newShot.asked.image') : i18n.t('firstFilm.newShot.asked.costUnread', { seconds: 8 })
  expect((await show([], { ...shot, price: { ...shot.price, outputCount: 2 } })).cost).toBe(title)
  request.mockResolvedValue(null)
  await show([], { ...shot, price: { rowId: 'blank', request: null } })
  expect((await show([], shot)).cost).toBe(title)
})

it('shows the send button’s default-parameter estimate on a new card', async () => {
  await i18n.changeLanguage('en')
  vi.spyOn(window.nomiDesktop!.onboarding!, 'vendorPricePreview').mockResolvedValue({
    kind: 'rough', basis: 'official-token', sourceReason: 'token', mediaKind: 'image',
    origin: 'snapshot', unit: 'usd', usd: 0.034776, credits: 0.34776, creditsConversionAsOf: '2026-11-23',
    asOf: '2026-12-27', source: 'test',
  })
  const node = createGenerationNode({ id: 'card', kind: 'image', prompt: 'Two windows' })
  node.meta = { modelVendor: 'apimart', modelKey: 'gpt-image-2.6-sunburst' }
  const shot = canvasConnectShot(node, { nodes: [node], edges: [] })!
  expect((await show([], { ...shot, defaultModel: true })).cost).toBe(i18n.t('firstFilm.newShot.asked.imageCost', { price: '0.35 credits' }))
  expect((await show([], shot)).cost).toBe(i18n.t('firstFilm.newShot.asked.image'))
})

it('左边是他手上那条片子的最后一眼；手上还没有片子，就是随包那条', async () => {
  const picture = async () => {
    await act(async () => { await vi.dynamicImportSettled() })
    return host.querySelector<HTMLImageElement>('[data-film-last-frame] :is(img, video)')!.src
  }
  await show([])
  expect(await picture()).toContain('nomi-local://runtime/first-film/')
  await act(async () => {
    const store = useWorkbenchStore.getState
    store().setTimeline(saveTimeline(firstFilm, null))
    const { timeline } = store()
    store().commitTimelineBatch(planPhotoSwap(timeline, shippedShots(timeline, []), [PHOTO]).operations)
  })
  expect(await picture()).toContain(PHOTO.url)
})

it.each([
  ['什么都没说过', []],
  ['只是指给他看字怎么改', [kept('words')]],
  ['那句话在别的项目里', [kept('new-shot', 'uuid-2')]],
  ['只是撤回来的草稿', [kept(undefined)]],
])('%s：只说拍一段多少，回到来的地方', async (_name, drafts) => {
  expect(await show(drafts)).toEqual({ cost: '拍一段：5 秒，约 ¥0.61', back: i18n.t('modelSetup.apimartVerification.returnLine', { origin: '天冷了 进来喝杯热的' }) })
})
