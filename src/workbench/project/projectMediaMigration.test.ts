import { describe, expect, it } from 'vitest'
import { assertWorkbenchProjectMediaUrlsPersistable, backfillCanvasMediaDimensions, findCanvasResultMediaDimensions, upgradeWorkbenchProjectMediaUrls } from './projectMediaMigration'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'

const result = {
  id: 'r1', type: 'image' as const, url: 'nomi-local://asset/p/r1.png', thumbnailUrl: 'nomi-local://asset/p/r1.preview.jpg', createdAt: Date.now(), assetId: 'asset-r1',
}

describe('canvas media dimension migration', () => {
  it('matches persisted asset sidecar dimensions by asset id', () => {
    expect(findCanvasResultMediaDimensions(result, [{ id: 'asset-r1', data: { width: 1600, height: 900 } }])).toEqual({ width: 1600, height: 900 })
  })

  it('uses the original image even when newer images have no separate thumbnails', () => {
    const original = { id: 'r1', type: 'image' as const, url: 'nomi-local://asset/p/original.png', createdAt: 1 }
    const assets = [
      { id: 'rotated', data: { url: 'nomi-local://asset/p/rotated.png', width: 256, height: 288 } },
      { id: 'original', data: { url: original.url, width: 288, height: 256 } },
    ]
    expect(findCanvasResultMediaDimensions(original, assets)).toEqual({ width: 288, height: 256 })
    expect(findCanvasResultMediaDimensions({ ...original, assetId: 'original' }, assets)).toEqual({ width: 288, height: 256 })
    expect(findCanvasResultMediaDimensions(original, assets.slice(0, 1))).toBeNull()
  })

  it('prefers the asset ID, then the original URL, before a shared preview', () => {
    const assets = [
      { data: { thumbnailUrl: result.thumbnailUrl, width: 64, height: 64 } },
      { data: { url: result.url, width: 640, height: 360 } },
      { id: result.assetId, data: { width: 1600, height: 900 } },
    ]
    expect(findCanvasResultMediaDimensions(result, assets)).toEqual({ width: 1600, height: 900 })
    expect(findCanvasResultMediaDimensions(result, assets.slice(0, 2))).toEqual({ width: 640, height: 360 })
    expect(findCanvasResultMediaDimensions(result, assets.slice(0, 1))).toEqual({ width: 64, height: 64 })
  })

  it('does not match a legacy video just because both URLs are missing or empty', () => {
    const video = { id: 'v', type: 'video' as const, createdAt: 1 }
    const record = { data: { width: 1920, height: 1080 } }
    expect(findCanvasResultMediaDimensions(video, [record])).toBeNull()
    expect(findCanvasResultMediaDimensions({ ...video, url: '' }, [{ data: { ...record.data, url: '' } }])).toBeNull()
  })

  it('backfills missing node meta once from the asset record', async () => {
    const record = {
      id: 'p', name: 'p', version: 1, createdAt: 1, updatedAt: 1,
      payload: { generationCanvas: { nodes: [{ id: 'n1', kind: 'image', meta: {}, result, history: [], size: { width: 340, height: 340 } }], edges: [] }, timeline: { tracks: [] } },
    } as unknown as WorkbenchProjectRecordV1
    const upgraded = await backfillCanvasMediaDimensions(record, { assets: { list: async () => ({ items: [{ id: 'asset-r1', data: { width: 1600, height: 900 } }], cursor: null }) } } as never)
    expect(upgraded.payload.generationCanvas.nodes[0].meta).toMatchObject({ imageWidth: 1600, imageHeight: 900, imageAspectRatio: 16 / 9 })
  })
})

describe('a timeline written by another version', () => {
  const withTracks = (tracks: unknown) => ({ id: 'p', name: 'p', version: 1, createdAt: 1, updatedAt: 1, payload: { generationCanvas: { nodes: [], edges: [] }, timeline: { tracks } } }) as unknown as WorkbenchProjectRecordV1
  it.each([['tracks is not a list', { videoTrack: [] }], ['a track is empty or its clips are not a list', [null, { id: 'a' }, { id: 'b', clips: 'gone' }, { id: 'c', clips: [null, 'x'] }]]])('%s: opening and saving do not throw', async (_name, tracks) => {
    const record = withTracks(tracks)
    expect(await upgradeWorkbenchProjectMediaUrls(record)).toBe(record)
    expect(() => assertWorkbenchProjectMediaUrlsPersistable(record)).not.toThrow()
  })
})
