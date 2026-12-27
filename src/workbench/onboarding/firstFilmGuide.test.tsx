// @vitest-environment jsdom
// 随包那条片子的几步：改字、换照片、看一遍、存成视频。真的预览 + 真的时间轴，只替掉「把文件存进项目」那一下。
import React, { act } from 'react'
import { MantineProvider } from '@mantine/core'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanvasReadSurfaceBridge } from '../../../electron/shared/surfacePortBinding'
import { FIRST_FILM_CAPTIONS, FIRST_FILM_ENDING, FIRST_FILM_MEDIA_KEYS, FIRST_FILM_SEED_KEY, type FirstFilmAssets } from '../../../electron/shared/firstFilm'
import type { DesktopAssetDto } from '../../desktop/bridge'
import i18n from '../../i18n'
import { previewCardShown, setPreviewCardFits } from '../../ui/app-shell/shell/agentFormStore'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from '../project/projectCanvasReadSurface'
import { PreviewStagePlayer } from '../preview/PreviewWorkspace'
import { saveTimeline } from '../timeline/kernel/timelineSavedForm'
import { computeTimelineDuration } from '../timeline/timelineMath'
import TimelinePanel from '../timeline/TimelinePanel'
import { useWorkbenchStore } from '../workbenchStore'
import { workbenchStoreLifetime } from '../workbenchStoreLifetime'
import { buildFirstFilmTimeline } from './firstFilmProject'
import { editUntouchedEnding } from './firstFilmEntry'
import { showEditableWords, useFirstFilmProgress } from './firstFilmProgress'
import { useFirstFilmSession } from './useFirstFilmSession'

const store = useWorkbenchStore.getState
const ASSETS = Object.fromEntries(FIRST_FILM_MEDIA_KEYS.map((key) => [key, { url: `nomi-local://asset/p1/${key}` }])) as FirstFilmAssets
const HIS_LINE = '天冷了 进来喝杯热的'

let root: Root, host: HTMLElement, unregister: () => void
let sendExport: (event: unknown) => void = () => {}
let savedJobs: unknown[] = []
const renamed = vi.fn()

function Film({ seedKey, name }: { seedKey?: string; name: string }) {
  const [title, setTitle] = React.useState(name)
  useFirstFilmSession({ id: 'p1', name: title, seedKey }, (next) => { renamed(next); setTitle(next) })
  const timeline = useWorkbenchStore((state) => state.timeline)
  return <MantineProvider><PreviewStagePlayer timeline={timeline} aspectRatio="9:16" /></MantineProvider>
}

async function open({ seedKey = FIRST_FILM_SEED_KEY, name = '冬禾护手霜' }: { seedKey?: string; name?: string } = {}) {
  root = createRoot(host)
  await act(async () => root.render(<Film seedKey={seedKey} name={name} />))
}
const close = async () => act(async () => root.unmount())
const hint = () => host.querySelector('[data-film-hint]')
const step = () => hint()?.getAttribute('data-film-hint') ?? null
const press = async (label: string) => {
  const button = [...hint()!.querySelectorAll('button')].find((item) => item.textContent === label)
  if (!button) throw new Error(`no ${label} in: ${hint()?.textContent}`)
  await act(async () => button.click())
}
const box = () => host.querySelector<HTMLTextAreaElement>('textarea[data-preview-text="editing"]')
const type = async (text: string, key = 'Enter') => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text)
    box()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { box()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
}

/** 名字带「坏」的 HEIC 存不进来；别的照先后存进素材，其中名字带「坏」的显示不出来。 */
const copyFiles = vi.fn(async ({ paths }: { paths: string[] }) => ({
  created: paths.filter((path) => !/坏.*heic/.test(path)).map((path): DesktopAssetDto => {
    const name = path.split('/').at(-1)!
    return { id: name, name, projectId: 'p1', userId: 'local', createdAt: '', updatedAt: '', data: { url: `nomi-local://asset/p1/assets/imports/${name}`, relativePath: `assets/imports/${name}`, contentType: name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg' } } as DesktopAssetDto
  }),
  rejected: paths.filter((path) => /坏.*heic/.test(path)).map((path) => ({ fileName: path.split('/').at(-1)!, rejection: { reason: 'unreadable-photo' as const } })),
  failedCount: 0,
}))
const file = (name: string, mime = 'image/jpeg') => Object.assign(new File(['x'], name, { type: mime }), { path: `/pics/${name}` })
const pick = async (...files: File[]) => {
  const input = hint()!.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', { configurable: true, value: files })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const drag = (kind: 'dragenter' | 'dragover' | 'drop', target: Element, files: File[], clientX = 0) => act(async () => {
  const dataTransfer = { files: kind === 'drop' ? files : [], types: ['Files'], items: files.map(({ type }) => ({ kind: 'file', type })), getData: () => '' }
  target.dispatchEvent(Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { clientX, dataTransfer }))
})
const drop = async (target: Element, ...files: File[]) => {
  await drag('drop', target, files)
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const pictures = () => store().timeline.tracks.flatMap((track) => track.clips).filter((clip) => clip.type !== 'audio').sort((a, b) => a.startFrame - b.startFrame)
const stage = () => host.querySelector('.workbench-preview-player__stage-area')!
const watchToTheEnd = async () => {
  await act(async () => { store().setTimelinePlaying(true) })
  await act(async () => { store().setTimelinePlayhead(computeTimelineDuration(store().timeline)); store().setTimelinePlaying(false) })
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // jsdom 不排版、没有画布，也不真去取图：给一把假尺子，图片一律当 3:4。
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('Image', class { onload?: () => void; onerror?: () => void; naturalWidth = 300; naturalHeight = 400; removeAttribute() {} set src(url: string) { queueMicrotask(() => (url.includes('坏') ? this.onerror : this.onload)?.()) } })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({ measureText: (text: string) => ({ width: text.length * 30 }) }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}), set: () => true,
  }) as never)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue()
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue()
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(692)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(532)
  await i18n.changeLanguage('zh-CN')
  localStorage.clear()
  useFirstFilmProgress.setState(useFirstFilmProgress.getInitialState(), true)
  renamed.mockReset(); copyFiles.mockClear()
  savedJobs = []
  Object.assign(window, { nomiDesktop: {
    platform: 'darwin', assets: { copyFiles }, clipboard: { getPathForFile: (item: File & { path?: string }) => item.path ?? '' },
    exports: { list: async () => savedJobs, onEvent: (listener: typeof sendExport) => { sendExport = listener; return () => {} } },
  } })
  const coordinator = createProjectCanvasReadSurfaceCoordinator({
    createSurfaceInstanceId: () => 'film-window',
    getSurfaceBridge: () => ({ suspend: async () => ({ suspension: {} }), release: async () => ({ released: true }),
      commitCanvasRead: async () => ({ binding: { binding: { projectId: 'p1', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 } } }),
    } as unknown as CanvasReadSurfaceBridge),
  })
  unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
  await coordinator.beginHydration().commitCanvasRead('p1')
  workbenchStoreLifetime.releaseProject?.()
  store().setTimeline(saveTimeline(buildFirstFilmTimeline(ASSETS, 'zh-CN'), null))
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(async () => {
  await close().catch(() => {})
  unregister(); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, 'nomiDesktop')
})

describe('改这行字', () => {
  it('打字、回车换上，片子也跟着叫这个名字；撤销就叫回来', async () => {
    editUntouchedEnding()
    await open()
    expect(step()).toBe('type')
    await type(HIS_LINE)
    expect(store().timeline.textClips.find((clip) => clip.id === FIRST_FILM_ENDING.id)?.text).toBe(HIS_LINE)
    expect(renamed.mock.calls).toEqual([[HIS_LINE]])
    expect(step()).toBe('photos')
    await act(async () => store().updateTimelineTextClip(FIRST_FILM_ENDING.id, '今天有热汤'))
    expect(renamed).toHaveBeenLastCalledWith('今天有热汤')
    await act(async () => { store().undoTimeline(); store().undoTimeline() })
    expect(renamed).toHaveBeenLastCalledWith('冬禾护手霜')
  })

  it('他自己给项目起的名字不动', async () => {
    await open({ name: '我的小店' })
    await act(async () => store().updateTimelineTextClip(FIRST_FILM_ENDING.id, HIS_LINE))
    expect(renamed).not.toHaveBeenCalled()
  })
})

describe('换上他的照片', () => {
  beforeEach(() => store().updateTimelineTextClip(FIRST_FILM_ENDING.id, HIS_LINE))

  it('打不开的那张点名，好的照样换上；空位点一下就能写，放起来看不到它；撤销一次就回去', async () => {
    await open()
    expect(step()).toBe('photos')
    await pick(file('a.jpg'), file('坏.heic', ''), file('坏了.jpg'), file('b.jpg'))
    expect(pictures().map((clip) => clip.url?.split('/').at(-1))).toEqual(['a.jpg', 'b.jpg', 'a.jpg'])
    expect(computeTimelineDuration(store().timeline)).toBe(426)
    expect(host.querySelector('[data-preview-drop-note]')?.textContent).toMatch(/坏\.heic.*坏了\.jpg/)
    expect(step()).toBe('swapped')
    expect(hint()!.textContent).toContain(i18n.t('firstFilm.guide.captionsGone'))
    expect(host.querySelector('[data-preview-blank-note]')?.textContent).toBe(i18n.t('timelinePreview.blankLine'))

    await act(async () => { store().setTimelineSelection([]) })
    const slot = host.querySelector<HTMLElement>('[data-preview-text="shown"]')!
    await act(async () => { slot.dispatchEvent(new Event('pointerdown', { bubbles: true })); slot.click() })
    expect(box()!.value).toBe('')
    expect(step()).toBe('type')
    await type('', 'Escape')

    await act(async () => { store().setTimelinePlaying(true) })
    expect(host.querySelector('[data-preview-text]')).toBeNull()
    expect(host.querySelector('[data-preview-blank-note]')).toBeNull()
    await act(async () => { store().setTimelinePlaying(false) })
    expect(host.querySelector('[data-preview-text]')).not.toBeNull()

    await press('撤销')
    expect(pictures().every((clip) => clip.type === 'video')).toBe(true)
    expect(step()).toBe('photos')
  })

  it('全打不开：片子一格不动，请他重新选；只拿来视频：说先放照片', async () => {
    await open()
    const before = store().timeline
    await pick(file('坏1.heic', ''), file('坏2.heic', ''))
    expect(hint()!.textContent).toContain(i18n.t('firstFilm.guide.unreadable'))
    expect(host.querySelector('[data-preview-drop-note]')?.textContent).toContain('坏2.heic')
    await pick(file('a.mp4', 'video/mp4'))
    expect(hint()!.textContent).toContain(i18n.t('firstFilm.guide.videosOnly'))
    expect(store().timeline.tracks).toBe(before.tracks)
    await pick(file('a.jpg'))
    expect(step()).toBe('swapped')
  })

  it('从桌面拖到预览上也一样是换；三段都换完以后再拖，就接在后面', async () => {
    await open()
    await drop(stage(), file('a.jpg'), file('b.jpg'))
    expect(pictures().map((clip) => clip.type)).toEqual(['image', 'image', 'image'])
    expect(step()).toBe('swapped')
    await drop(stage(), file('c.jpg'))
    expect(pictures()).toHaveLength(4)
    expect(pictures().at(-1)).toMatchObject({ startFrame: 426 })
  })
})

describe('一次只有一条提示，片子现在什么样就说什么', () => {
  it('照顺序走：改字 → 照片 → 看一遍 → 存成视频 → 不再说', async () => {
    await open()
    expect(step()).toBe('line')
    await press(i18n.t('firstFilm.screen.open'))
    await type(HIS_LINE)
    expect(step()).toBe('photos')
    await press('先不换')
    expect(step()).toBe('watch')
    await watchToTheEnd()
    expect(useFirstFilmProgress.getState().marks.p1.watched).toBeTruthy()
    // 这一条在右上角「导出」底下，预览上就没有了。
    expect(step()).toBeNull()
    await close(); await open()
    expect(step()).toBeNull()
    await act(async () => store().updateTimelineTextClip(FIRST_FILM_ENDING.id, '今天有热汤'))
    expect(step()).toBe('watch')
    // 窄窗口里右边那张卡平时收着，存好以后摆出来，下一句话在那里。
    setPreviewCardFits(false)
    expect(previewCardShown()).toBe(false)
    await act(async () => sendExport({ snapshot: { projectId: 'p1', status: 'succeeded' } }))
    expect(step()).toBeNull()
    expect(useFirstFilmProgress.getState().exported).toBe(true)
    expect(previewCardShown()).toBe(true)
  })

  it('倒着走：先把字幕删光、再换照片，提示照样对；存过视频的重开也不再说', async () => {
    store().removeTimelineClips([...FIRST_FILM_CAPTIONS.map((line) => line.id), FIRST_FILM_ENDING.id], false)
    await open()
    expect(step()).toBe('photos')
    await pick(file('a.jpg'))
    expect(step()).toBe('swapped')
    expect(hint()!.textContent).toBe(i18n.t('firstFilm.guide.watch'))
    await close()
    savedJobs = [{ projectId: 'p1', status: 'succeeded' }]
    await open()
    expect(step()).toBeNull()
  })

  it('照片在手机里：点开才说怎么弄到电脑上，再点收起来', async () => {
    store().updateTimelineTextClip(FIRST_FILM_ENDING.id, HIS_LINE)
    await open()
    await press(i18n.t('firstFilm.guide.onPhone'))
    expect(host.querySelector('[data-film-phone]')?.textContent).not.toContain('隔空投送')
    await press(i18n.t('firstFilm.guide.onPhone'))
    expect(host.querySelector('[data-film-phone]')).toBeNull()
    // 隔空投送只送得到苹果电脑。
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
    await press(i18n.t('firstFilm.guide.onPhone'))
    expect(host.querySelector('[data-film-phone]')?.textContent).toContain('隔空投送')
  })

  it('助手说「点画面上的这行字」时，画面停到有空位的那一格', async () => {
    await open()
    await drop(stage(), file('a.jpg'))
    await act(async () => { store().setTimelinePlayhead(400); showEditableWords() })
    expect(store().timelinePlayheadFrame).toBe(2)
    await act(async () => { store().setTimelinePlayhead(80); showEditableWords() })
    expect(store().timelinePlayheadFrame).toBe(80)
  })

  it('别的项目一条都没有，改字也不改项目名', async () => {
    await open({ seedKey: 'template:other' })
    expect(step()).toBeNull()
    await act(async () => store().updateTimelineTextClip(FIRST_FILM_ENDING.id, HIS_LINE))
    expect(step()).toBeNull()
    expect(renamed).not.toHaveBeenCalled()
    expect(store().timeline.textClips.some((clip) => clip.text === HIS_LINE)).toBe(true)
  })
})

describe('从桌面拖到时间轴上', () => {
  const panel = async (seedKey: string) => {
    function Panel() {
      useFirstFilmSession({ id: 'p1', name: '片子', seedKey }, renamed)
      return <MantineProvider><TimelinePanel density="full" regionLabel="时间轴" showTextTrack /></MantineProvider>
    }
    root = createRoot(host)
    await act(async () => root.render(<Panel />))
    return host.querySelector('.workbench-timeline__tracks')!
  }
  const pictureRow = () => host.querySelector('[data-track-type="image"] .workbench-timeline-track__clips') ?? host.querySelector('[data-track-type="video"] .workbench-timeline-track__clips')!
  const marker = () => host.querySelector('.workbench-timeline-track__drop-caret')

  it('普通项目：停在哪预告落在哪，松手就放在那儿；读不了的点名，别的照样放', async () => {
    const tracks = await panel('template:other')
    const files = [file('坏.heic', ''), file('a.jpg')]
    await drag('dragenter', tracks, [file('a.jpg')])
    const row = pictureRow()
    await drag('dragover', row, [file('a.jpg')], 100_000)
    expect(marker()).not.toBeNull()
    await drop(row, ...files)
    expect(marker()).toBeNull()
    expect(pictures()).toHaveLength(4)
    expect(pictures().filter((clip) => clip.type === 'image').map((clip) => clip.label)).toEqual(['a.jpg'])
    expect(host.querySelector('[data-timeline-action-feedback]')?.textContent).toContain('坏.heic')
  })

  it('随包片子：照片是来换画面的，不预告落在哪一格', async () => {
    const tracks = await panel(FIRST_FILM_SEED_KEY)
    await drag('dragenter', tracks, [file('a.jpg')])
    await drag('dragover', pictureRow(), [file('a.jpg')])
    expect(marker()).toBeNull()
    await drop(tracks, file('a.jpg'))
    expect(pictures().map((clip) => clip.type)).toEqual(['image', 'image', 'image'])
    expect(computeTimelineDuration(store().timeline)).toBe(426)
  })
})
