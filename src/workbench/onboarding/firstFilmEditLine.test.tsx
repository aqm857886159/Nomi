// @vitest-environment jsdom
// 第一屏点「改这行字」以后：真的预览 + 真的时间轴，看光标落在哪、打字回车以后片子上是什么。
import { act } from 'react'
import { MantineProvider } from '@mantine/core'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIRST_FILM_ENDING, FIRST_FILM_MEDIA_KEYS, type FirstFilmAssets } from '../../../electron/shared/firstFilm'
import { PreviewStagePlayer } from '../preview/PreviewWorkspace'
import { saveTimeline } from '../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../workbenchStore'
import { editUntouchedEnding } from './firstFilmEntry'
import { buildFirstFilmTimeline } from './firstFilmProject'

const store = useWorkbenchStore.getState
const SHIPPED = FIRST_FILM_ENDING.text['zh-CN']
const HIS_LINE = '天冷了 进来喝杯热的'
const ASSETS = Object.fromEntries(FIRST_FILM_MEDIA_KEYS.map((key) => [key, { url: `nomi-local://asset/p1/${key}` }])) as FirstFilmAssets
const line = () => store().timeline.textClips.find(({ id }) => id === FIRST_FILM_ENDING.id)?.text

let root: Root, host: HTMLElement
const box = () => host.querySelector('textarea')
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => { box()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more })) })
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text)
  box()!.dispatchEvent(new Event('input', { bubbles: true }))
})
/** 点下去那一刻预览还没画出来，先记着；片子一出来就该落在那行字上。 */
async function clickThenOpen() {
  editUntouchedEnding()
  await act(async () => root.render(<MantineProvider><PreviewStagePlayer timeline={store().timeline} aspectRatio="9:16" /></MantineProvider>))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  // jsdom 不排版、也没有画布：画面区一律当 692 × 532，量字给一把假尺子。
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 692, 532))
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(692)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(532)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({ measureText: (text: string) => ({ width: text.length * 30 }) }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}), set: () => true,
  }) as never)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue()
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue()
  store().setTimeline(saveTimeline(buildFirstFilmTimeline(ASSETS, 'zh-CN'), null))
  store().setTimelinePlayhead(0)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})

describe('点「改这行字」', () => {
  it('片子停在最后那句，光标就在那行字里、整句选中；直接打字、回车就换上，撤销就回来', async () => {
    await clickThenOpen()
    expect(store().timelinePlayheadFrame).toBeGreaterThanOrEqual(FIRST_FILM_ENDING.startFrame)
    expect(document.activeElement).toBe(box())
    expect([box()!.value, box()!.selectionStart, box()!.selectionEnd]).toEqual([SHIPPED, 0, SHIPPED.length])
    await type(HIS_LINE)
    await press('Enter', { isComposing: true })
    expect(line()).toBe(SHIPPED)
    await press('Enter')
    expect([line(), box()]).toEqual([HIS_LINE, null])
    act(() => store().undoTimeline())
    expect(line()).toBe(SHIPPED)
  })

  it('按 Esc 不改', async () => {
    await clickThenOpen()
    await type(HIS_LINE)
    await press('Escape')
    expect([line(), box()]).toEqual([SHIPPED, null])
  })

  it('最后那句已经是他自己的话：再点进来只打开片子，不动它', async () => {
    store().updateTimelineTextClip(FIRST_FILM_ENDING.id, HIS_LINE)
    await clickThenOpen()
    expect([line(), box()]).toEqual([HIS_LINE, null])
  })
})
