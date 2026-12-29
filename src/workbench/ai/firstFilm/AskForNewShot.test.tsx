// @vitest-environment jsdom
// 随包片子那段对话的末尾：没连模型时先指他自己能改的，再说这一段多少钱、去哪连。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { FIRST_FILM_MEDIA_KEYS, type FirstFilmAssets } from '../../../../electron/shared/firstFilm'
import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { resetSendCostUnitForTest, setSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { buildFirstFilmTimeline } from '../../onboarding/firstFilmProject'
import { createDefaultTimeline, loadTimeline, type KernelTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import type { HeldAgentSentence } from '../projectAgentDraftRecovery'
import { AskForNewShot } from './AskForNewShot'

const ASSETS = Object.fromEntries(FIRST_FILM_MEDIA_KEYS.map((key) => [key, { url: `nomi-local://asset/p1/${key}` }])) as FirstFilmAssets
const shipped = buildFirstFilmTimeline(ASSETS, 'zh-CN')
const withWords = (patch: (clip: KernelTimeline['textClips'][number]) => string): KernelTimeline =>
  loadTimeline({ ...shipped, textClips: shipped.textClips.map((clip) => ({ ...clip, text: patch(clip) })) }).timeline
const sentence = (awaitingModel: HeldAgentSentence['awaitingModel'], images: string[] = []): HeldAgentSentence => ({
  id: 'held-1', projectUuid: 'uuid', conversation: { laneName: '冬禾护手霜', sessionId: 's' }, awaitingModel,
  text: '店门口在下雪', displayText: null, skill: null, template: null, references: [], intent: null,
  attachments: images.map((fileName) => ({ id: fileName, fileName, contentType: 'image/jpeg', sizeBytes: 1, kind: 'image', status: 'ready' })),
})

let root: Root, host: HTMLElement
const asked: VendorPriceRequest[] = []
const onAsk = vi.fn(), onWantShot = vi.fn()
const show = async (held: HeldAgentSentence[], timeline: KernelTimeline = shipped) => {
  useWorkbenchStore.setState({ timeline })
  await act(async () => root.render(<AskForNewShot held={held} onAsk={onAsk} onWantShot={onWantShot} />))
  return host.textContent
}
const click = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click())

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await i18n.changeLanguage('zh-CN')
  asked.length = 0
  onAsk.mockReset(); onWantShot.mockReset()
  resetSendCostUnitForTest()
  Object.assign(window, { nomiDesktop: { onboarding: { vendorPricePreview: async (request: VendorPriceRequest) => {
    asked.push(request)
    return { kind: 'estimate', origin: 'snapshot', unit: 'usd', usd: 0.090756, source: 'test' }
  } } } })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, 'nomiDesktop') })

it('他还没说话：递一句「让 Nomi 替你拍」，点「说一个」才轮到他说，不先提钱', async () => {
  expect(await show([])).toContain('让 Nomi 替你拍')
  expect(host.textContent).not.toContain('¥')
  await click('[data-first-film-ask-open]')
  expect(onAsk).toHaveBeenCalledOnce()
})

it.each([
  ['还是原来那几句', shipped, 'firstFilm.newShot.wordsEnding'],
  ['画面上有空位', withWords((clip) => clip.id === 'first-film-ending' ? '进来喝杯热的' : ''), 'firstFilm.newShot.wordsBlank'],
  ['都是他自己的话', withWords(() => '天冷了 进来喝杯热的'), 'firstFilm.newShot.wordsAny'],
] as const)('直接打字：先指他自己能改的那一处（%s），不先叫他开户', async (_name, timeline, said) => {
  expect(await show([sentence('words')], timeline)).toContain(i18n.t(said))
  expect(host.querySelector('[data-first-shot-cost]')).toBeNull()
  await click('[data-first-film-want-shot]')
  expect(onWantShot).toHaveBeenCalledOnce()
})

it('要拍新画面：说这一段几秒、大约多少、去哪连；价是问来的，不是写在界面里的', async () => {
  const said = await show([sentence('new-shot')])
  expect(said).toContain('这句我先留着')
  expect(host.querySelector('[data-first-shot-cost] h3')?.textContent).toBe('你要的这一段：5 秒，约 ¥0.61')
  expect(host.querySelector('[data-first-shot-connect]')?.textContent).toBe(i18n.t('firstFilm.newShot.connect'))
  expect(said).not.toContain('双击就能改')
  expect(asked[0]).toMatchObject({ vendorKey: 'apimart', request: { extras: { archetypeInput: { resolution: '480p', duration: 5 } } } })
  await act(async () => setSendCostUnit('usd'))
  expect(host.querySelector('[data-first-shot-cost] h3')?.textContent).toContain('$0.091')
})

it('指完字他点了「要拍新画面」：指路那句留着，钮收起，底下接着说价', async () => {
  expect(await show([sentence('words-then-new-shot')])).toMatch(/双击就能改.*这句我先留着.*约 ¥0\.61/s)
  expect(host.querySelector('[data-first-film-want-shot]')).toBeNull()
})

it('片子里一句字都没有：没有「自己能改」可指，直接说这一段多少钱', async () => {
  expect(await show([sentence('words')], createDefaultTimeline())).toContain('约 ¥0.61')
  expect(host.querySelector('[data-first-film-words]')).toBeNull()
})

it('他带了图：多说一句小字会走样；没带就不说', async () => {
  expect(await show([sentence('new-shot', ['热可可.jpg'])])).toContain(i18n.t('firstFilm.newShot.smallPrint'))
  expect(await show([sentence('new-shot')])).not.toContain('走样')
})

it('价读不到：照样说几秒、去哪连，不编一个数', async () => {
  Object.assign(window, { nomiDesktop: { onboarding: { vendorPricePreview: async () => ({ kind: 'unknown', reason: 'not-listed' }) } } })
  await show([sentence('new-shot')])
  expect(host.querySelector('[data-first-shot-cost] h3')?.textContent).toBe('你要的这一段：5 秒')
  expect(host.querySelector('[data-first-shot-connect]')).not.toBeNull()
})
