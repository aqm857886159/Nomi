// 历史版本用着的画面，删素材删不掉：剪好一版 → 换掉第 3 镜 → 在素材库删掉原来那条 → 退回那一版，第 3 镜还在。
// 现在的片子和撤销都不再提它（关掉重开过），只有历史版本还用着。真文件、真判定、真回收口。
import type { TFunction } from 'i18next'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../../../scripts/_test-temp.mjs'
import { keepTimelineVersion, listTimelineVersions, readTimelineVersion } from '../../../../electron/projects/timelineVersions'
import i18n from '../../../i18n'
import type { AssetRef } from '../../assets/assetTypes'
import { deleteAssetResult } from '../../assets/deleteAssetResult'
import { notDeletedMessages } from '../../assets/notDeletedMessages'
import { __resetPendingAssetDeletionsForTests, releaseLoadedProjectAssetDeletions, sweepPersistedAssetDeletions } from '../../assets/pendingAssetDeletions'
import { addressesIn, collectProjectFileReferences, isProjectFileReferenced } from '../../assets/assetResultDeletion'
import { clearHistory } from '../../generationCanvas/events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { readCurrentWorkbenchProjectContent } from '../../project/workbenchProjectContent'
import { useWorkbenchStore } from '../../workbenchStore'
import { itemsOf } from '../kernel/timelineKernel'
import { newerTimeline } from '../kernel/timelineNewerFile.testkit'
import { loadTimeline, saveTimeline } from '../kernel/timelineSavedForm'
import { useSavedLinks } from '../timelinePlaybackUrl'
import type { TimelineClip } from '../timelineTypes'
import { goBackToCut } from './goBackToCut'
import { settleTimelineVersions, startKeepingVersions, stopKeepingVersions } from './timelineVersionKeeper'
import { useTimelineVersionStore } from './timelineVersionStore'

vi.mock('../../../../electron/logging/logger', () => ({ logError: vi.fn() }))
vi.mock('../../ai/lane/laneClient', () => ({ laneClient: { projection: () => ({ running: false, parts: [] }), subscribe: () => () => undefined } }))
const closed = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('../../library/localProjectStore', async (original) => ({ ...await original<object>(), readLocalProjectAsync: closed.read }))

const P = 'project-1'
const loaded = { binding: { projectId: P, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }, signal: new AbortController().signal, assertCurrent: () => undefined }
const relative = (id: string) => `assets/generated/${id}.mp4`
const url = (id: string) => `nomi-local://asset/${P}/${relative(id)}`
const inLibrary = (id: string, more: Partial<AssetRef> = {}) => ({ renderUrl: url(id), origin: { source: 'project', projectId: P, relativePath: relative(id) }, ...more }) as unknown as AssetRef
const clip = (id: string, startFrame = 0, address = url(id)): TimelineClip => ({
  id, type: 'video', sourceNodeId: `node-${id}`, label: id, startFrame, endFrame: startFrame + 90, url: address, frameCount: 900, offsetStartFrame: 0, offsetEndFrame: 810,
})
const store = () => useWorkbenchStore.getState()

let dir = ''
let unreadable = false
const exists = (id: string) => fs.existsSync(path.join(dir, relative(id)))
const ipc = async <T>(run: () => Promise<T>) => { try { return { ok: true as const, value: structuredClone(await run()) } } catch (error) { return { ok: false as const, error: String(error) } } }

beforeEach(() => {
  dir = makeTempDir('nomi-versions-files-')
  unreadable = false
  fs.mkdirSync(path.join(dir, 'assets/generated'), { recursive: true })
  for (const id of ['s1', 's2', 's3', 'new', 'spare']) fs.writeFileSync(path.join(dir, relative(id)), id)
  vi.stubGlobal('window', { nomiDesktop: {
    workspace: { deleteFiles: async ({ relativePaths }: { relativePaths: string[] }) => {
      for (const file of relativePaths) fs.rmSync(path.join(dir, file))
      return { ok: true, deletedCount: relativePaths.length, failedCount: 0 }
    } },
    projects: { timelineVersions: {
      keep: (_id: string, version: unknown) => ipc(() => keepTimelineVersion(dir, structuredClone(version))),
      list: () => ipc(async () => { if (unreadable) throw new Error('EACCES'); return listTimelineVersions(dir) }),
      read: (_id: string, id: string) => ipc(() => readTimelineVersion(dir, id)),
    } },
  } })
  __resetPendingAssetDeletionsForTests()
  open(undefined)
})
afterEach(() => {
  stopKeepingVersions()
  vi.unstubAllGlobals()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState(), true)
  useSavedLinks.setState({ local: new Map() })
  fs.rmSync(dir, { recursive: true, force: true })
})

function open(saved: unknown): void {
  stopKeepingVersions()
  useTimelineVersionStore.setState({ rows: null, files: null })
  clearHistory()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }, P)
  store().timelineHistory.release()
  store().setTimeline(saved)
  startKeepingVersions(P, Date.now())
}
const reopen = () => open(JSON.parse(JSON.stringify(saveTimeline(store().timeline, store().unreadTimelineContent))))

/** 剪好一版，换掉第 3 镜，关掉重开：撤销里也没有原来那条了。 */
async function swapThirdShot(third = clip('s3')) {
  for (const [index, shot] of [clip('s1'), clip('s2'), third].entries()) store().addTimelineClipAtFrame(shot, index * 90)
  await settleTimelineVersions()
  const id = useTimelineVersionStore.getState().rows![0].id
  store().removeTimelineClips(['s3'], false)
  store().addTimelineClipAtFrame(clip('new'), 180)
  await settleTimelineVersions()
  reopen()
  return id
}

describe('历史版本用着的画面', () => {
  it('在素材库删掉原来那条：没删，说是历史版本还用着；退回那一版，第 3 镜还在', async () => {
    const id = await swapThirdShot()
    const outcome = await deleteAssetResult(inLibrary('s3'), loaded)
    expect(outcome).toMatchObject({ keptForVersionsCount: 1, keptInUseCount: 0, deletedFileCount: 0 })
    expect(notDeletedMessages([outcome], i18n.getFixedT('zh-CN') as unknown as TFunction)).toEqual(['有 1 个素材历史版本还用着，没有删：回到那一版时，画面才不会缺'])
    expect(exists('s3')).toBe(true)
    await goBackToCut(id)
    expect(itemsOf(store().timeline).map((item) => item.id)).toEqual(['s1', 's2', 's3'])
    // 现在的片子正用着的，说的还是原来那句。
    expect(await deleteAssetResult(inLibrary('s3'), loaded)).toMatchObject({ keptInUseCount: 1, keptForVersionsCount: 0 })
  })

  it('哪一版都没用过的照样删得掉', async () => {
    await swapThirdShot()
    expect(await deleteAssetResult(inLibrary('spare'), loaded)).toMatchObject({ deletedFileCount: 1, keptForVersionsCount: 0 })
    expect(exists('spare')).toBe(false)
  })

  it('项目没打开时在全部素材里删：也一样', async () => {
    await swapThirdShot()
    const payload = JSON.parse(JSON.stringify(readCurrentWorkbenchProjectContent()))
    closed.read.mockResolvedValue({ id: P, payload })
    expect(await deleteAssetResult(inLibrary('s3'), null)).toMatchObject({ keptForVersionsCount: 1, deletedFileCount: 0 })
    unreadable = true
    expect(await deleteAssetResult(inLibrary('spare'), null)).toMatchObject({ keptForVersionsCount: 1, deletedFileCount: 0 })
    unreadable = false
    expect(await deleteAssetResult(inLibrary('spare'), null)).toMatchObject({ deletedFileCount: 1 })
    expect(exists('s3')).toBe(true)
  })

  it('历史版本读不出来：当有人用，一个都不删；读得出来以后照常', async () => {
    await swapThirdShot()
    unreadable = true
    reopen()
    expect(await deleteAssetResult(inLibrary('spare'), loaded)).toMatchObject({ keptForVersionsCount: 1, deletedFileCount: 0 })
    unreadable = false
    await settleTimelineVersions()
    expect(await deleteAssetResult(inLibrary('spare'), loaded)).toMatchObject({ deletedFileCount: 1 })
  })

  it('上次退出前记下要删、打开时补删的，和关项目时到点的，也先问历史版本', async () => {
    await swapThirdShot()
    await settleTimelineVersions()
    await sweepPersistedAssetDeletions(P, ['s3', 'spare'].map((id) => ({ source: 'asset-library', relativePath: relative(id) })))
    await releaseLoadedProjectAssetDeletions()
    expect([exists('s3'), exists('spare')]).toEqual([true, false])
  })

  it('那一版片段上写的是网页链接，放的是存下来的那份：存下来的那份也算用着', async () => {
    const web = 'https://cdn.test/s3.mp4'
    useSavedLinks.setState({ local: new Map([[web, { url: url('s3') }]]) })
    await swapThirdShot(clip('s3', 0, web))
    useSavedLinks.setState({ local: new Map() })
    expect(await deleteAssetResult(inLibrary('s3'), loaded)).toMatchObject({ keptForVersionsCount: 1, deletedFileCount: 0 })
  })

  it('名单和整份片子判出来一样，认不出的内容里的素材也在名单上', () => {
    const { timeline, unread } = loadTimeline(newerTimeline())
    const saved = saveTimeline(timeline, unread)
    const [whole, listed] = [saved, addressesIn(saved)].map((content) => collectProjectFileReferences([], content))
    for (const file of ['assets/shot-1-split', 'assets/still-on-main', 'assets/mask', 'assets/shot-4', 'assets/nobody-uses-this']) {
      const target = { projectId: 'project', relativePath: file }
      expect([file, isProjectFileReferenced(target, listed)]).toEqual([file, isProjectFileReferenced(target, whole)])
    }
    expect(isProjectFileReferenced({ projectId: 'project', relativePath: 'assets/mask' }, listed)).toBe(true)
  })
})
