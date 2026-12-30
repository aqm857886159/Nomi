import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIRST_FILM_MEDIA, FIRST_FILM_MEDIA_KEYS, FIRST_FILM_SEED_KEY, type FirstFilmAssets } from '../../../electron/shared/firstFilm'
import type { WorkbenchProjectRecordV1 } from '../project/projectRecordSchema'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import { ensureFirstFilmProject } from './firstFilmEntry'

// 盘上的项目：建、读、存、删都落在这张表里，和桌面端的口子同形。
const disk = new Map<string, WorkbenchProjectRecordV1>()
let created = 0
const seedFirstFilm = vi.fn(async ({ projectId }: { projectId: string }): Promise<FirstFilmAssets> => Object.fromEntries(
  FIRST_FILM_MEDIA_KEYS.map((key) => [key, { url: `nomi-local://asset/${projectId}/assets/${FIRST_FILM_MEDIA[key].file}` }]),
) as unknown as FirstFilmAssets)

const nomiDesktop = {
  assets: { seedFirstFilm },
  projects: {
    listAsync: async () => [...disk.values()].map(({ payload: _payload, ...summary }) => summary),
    readAsync: async (id: string) => disk.get(id) ?? null,
    create: async (record: WorkbenchProjectRecordV1) => {
      const stored = { ...record, id: `desktop-${++created}` }
      disk.set(stored.id, structuredClone(stored))
      return stored
    },
    save: async (id: string, record: WorkbenchProjectRecordV1) => {
      const stored = { ...disk.get(id), ...record, id }
      disk.set(id, structuredClone(stored))
      return { ok: true, value: stored }
    },
  },
}

const ending = (id: string) => loadTimeline(disk.get(id)!.payload.timeline).timeline.textClips.at(-1)!

beforeEach(() => {
  disk.clear()
  created = 0
  seedFirstFilm.mockClear()
  vi.stubGlobal('window', { nomiDesktop })
})
afterEach(() => vi.unstubAllGlobals())

describe('点「改这行字」打开哪一份', () => {
  it('第一次点：建一份，片子已经在里面', async () => {
    const id = await ensureFirstFilmProject('zh-CN')
    expect([...disk.keys()]).toEqual([id])
    expect(disk.get(id)).toMatchObject({ name: '冬禾护手霜', seedKey: FIRST_FILM_SEED_KEY })
    expect(disk.get(id)).not.toHaveProperty('draft')
    expect(ending(id)).toMatchObject({ text: '这个冬天 把嫩手留住', endFrame: 426 })
  })

  it('改过一句再点：还是他改过的那一份，库里不多出第二份', async () => {
    const id = await ensureFirstFilmProject('zh-CN')
    const text = JSON.stringify(disk.get(id)).replace('这个冬天 把嫩手留住', '天冷了 进来喝杯热的')
    disk.set(id, JSON.parse(text) as WorkbenchProjectRecordV1)
    expect(await ensureFirstFilmProject('zh-CN')).toBe(id)
    expect(disk.size).toBe(1)
    expect(ending(id).text).toBe('天冷了 进来喝杯热的')
    expect(seedFirstFilm).toHaveBeenCalledTimes(1)
  })

  it('已有作品从问号重看首片，另建示例，原片和素材不再写入', async () => {
    const mine = await ensureFirstFilmProject('zh-CN')
    const before = structuredClone(disk.get(mine))
    seedFirstFilm.mockClear()
    const example = await ensureFirstFilmProject('zh-CN', 'example')
    expect(example).not.toBe(mine)
    expect(disk.get(mine)).toEqual(before)
    expect(seedFirstFilm).toHaveBeenCalledTimes(1)
    expect(seedFirstFilm).toHaveBeenCalledWith(expect.objectContaining({ projectId: example }))
    expect(ending(example).endFrame).toBe(426)
  })

  it('删掉再点：给一份新的，编号不同，字是原来的', async () => {
    const first = await ensureFirstFilmProject('zh-CN')
    disk.delete(first)
    const second = await ensureFirstFilmProject('zh-CN')
    expect(second).not.toBe(first)
    expect(ending(second).text).toBe('这个冬天 把嫩手留住')
  })

  it('上次写到一半断了：接着填那一份，他在创作页写的字还在', async () => {
    seedFirstFilm.mockRejectedValueOnce(new Error('disk full'))
    await expect(ensureFirstFilmProject('zh-CN')).rejects.toThrow('disk full')
    const [half] = [...disk.values()]
    half.payload.workbenchDocuments![0].title = '我写的'
    const id = await ensureFirstFilmProject('zh-CN')
    expect(id).toBe(half.id)
    expect(disk.size).toBe(1)
    expect(ending(id).endFrame).toBe(426)
    expect(disk.get(id)!.payload.workbenchDocuments![0].title).toBe('我写的')
  })

  it('文件夹被挪走、或者读不出来的那份不算，照样给他一份能放的', async () => {
    const lost = await ensureFirstFilmProject('zh-CN')
    disk.set(lost, { ...disk.get(lost)!, missing: true })
    const fresh = await ensureFirstFilmProject('zh-CN')
    expect(fresh).not.toBe(lost)
    expect(ending(fresh).endFrame).toBe(426)
  })

  it('他别的项目不会被当成这条片子', async () => {
    const id = await ensureFirstFilmProject('zh-CN')
    disk.set('mine', { ...disk.get(id)!, id: 'mine', seedKey: 'example:robot-rescue', updatedAt: Date.now() + 10_000 })
    expect(await ensureFirstFilmProject('zh-CN')).toBe(id)
  })
})
