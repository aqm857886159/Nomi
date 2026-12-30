import { describe, it, expect } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { WorkspaceFileNode } from '../../../electron/workspace/workspaceFileIndex'
import {
  assetAspectRatioFromMetadata,
  assetDimensionsFromMetadata,
  assetPixelRatio,
  canvasNodeToAssetRefs,
  workspaceNodeToAssetRef,
  flattenWorkspaceFiles,
  filterAssets,
  moveArrayItem,
} from './assetTypes'
import type { AssetRef } from './assetTypes'

const canvasNode = (overrides: Partial<GenerationCanvasNode>): GenerationCanvasNode =>
  ({ id: 'n1', title: '', ...overrides } as GenerationCanvasNode)

const wsNode = (overrides: Partial<WorkspaceFileNode>): WorkspaceFileNode =>
  ({ id: '', name: '', relativePath: '', kind: 'file', ...overrides } as WorkspaceFileNode)

describe('canvasNodeToAssetRefs', () => {
  it('maps every unique image result, carrying node and result identity', () => {
    const refs = canvasNodeToAssetRefs(
      canvasNode({ id: 'n1', title: '日落', result: { id: 'r1', type: 'image', url: 'nomi-local://asset/p/a.png' } as never }),
    )
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({
      id: 'n1:r1',
      kind: 'image',
      name: '日落',
      renderUrl: 'nomi-local://asset/p/a.png',
      ownerResultId: 'r1',
      source: 'canvas',
      origin: { source: 'canvas', nodeId: 'n1', resultId: 'r1' },
    })
  })

  it('skips text results and nodes without a url', () => {
    expect(canvasNodeToAssetRefs(canvasNode({ result: { id: 'r', type: 'text', text: 'hi' } as never }))).toEqual([])
    expect(canvasNodeToAssetRefs(canvasNode({ result: { id: 'r', type: 'image' } as never }))).toEqual([])
    expect(canvasNodeToAssetRefs(canvasNode({}))).toEqual([])
  })

  it('keeps a video poster available without inventing a playable source', () => {
    const ref = canvasNodeToAssetRefs(canvasNode({
      result: { id: 'r', type: 'video', thumbnailUrl: 'nomi-local://t.jpg' } as never,
    }))[0]
    expect(ref).toMatchObject({
      kind: 'video',
      name: 'video',
      renderUrl: '',
      thumbUrl: 'nomi-local://t.jpg',
    })
  })

  it('uses a real provider video before its poster', () => {
    const ref = canvasNodeToAssetRefs(canvasNode({
      result: {
        id: 'r',
        type: 'video',
        providerUrl: 'https://cdn.example.com/v.mp4',
        thumbnailUrl: 'nomi-local://t.jpg',
      } as never,
    }))[0]
    expect(ref?.renderUrl).toBe('https://cdn.example.com/v.mp4')
    expect(ref?.thumbUrl).toBe('nomi-local://t.jpg')
  })

  it('preserves thumbnail-only still images', () => {
    const ref = canvasNodeToAssetRefs(canvasNode({
      result: { id: 'r', type: 'image', thumbnailUrl: 'nomi-local://t.jpg' } as never,
    }))[0]
    expect(ref?.renderUrl).toBe('nomi-local://t.jpg')
  })

  it('includes non-primary history results once', () => {
    const first = { id: 'r1', type: 'image', url: 'a.png', createdAt: 1 } as const
    const second = { id: 'r2', type: 'image', url: 'b.png', createdAt: 2, raw: { width: 256, height: 288 } } as const
    const refs = canvasNodeToAssetRefs(canvasNode({ result: first, history: [first, second], meta: { imageWidth: 288, imageHeight: 256 } }))
    expect(refs.map(assetPixelRatio)).toEqual([288 / 256, 256 / 288])
    expect(refs.map((ref) => ref.ownerResultId)).toEqual(['r1', 'r2'])
  })

  it('carries bounded intrinsic dimensions from existing node metadata', () => {
    const refs = canvasNodeToAssetRefs(canvasNode({
      result: { id: 'r1', type: 'image', url: 'image.png' } as never,
      meta: { imageWidth: 800, imageHeight: 1200 },
    }))
    expect(refs[0]).toMatchObject({
      dimensions: { width: 800, height: 1200 },
      aspectRatio: 800 / 1200,
    })
  })

  it.each(['audio', 'model3d'] as const)('maps canvas %s results into the shared asset pool', (kind) => {
    const ref = canvasNodeToAssetRefs(canvasNode({
      id: `node-${kind}`,
      title: kind,
      result: { id: `result-${kind}`, type: kind, url: `nomi-local://asset/p/result.${kind === 'audio' ? 'mp3' : 'glb'}` } as never,
    }))[0]

    expect(ref).toMatchObject({ kind, source: 'canvas', origin: { source: 'canvas', nodeId: `node-${kind}` } })
  })
})

describe('素材带着存过的时长', () => {
  it('生成时记的优先；没记就用节点上量到的，只算当前这一份；都没有就不写', () => {
    const video = (result: object, meta = {}) => canvasNodeToAssetRefs(canvasNode({ kind: 'video', meta, result: { id: 'r', type: 'video', url: 'nomi-local://asset/p/a.mp4', ...result } as never })).map((asset) => asset.durationSeconds)
    expect(video({ durationSeconds: 5 }, { videoDuration: 5.04 })).toEqual([5])
    expect(video({}, { videoDuration: 7.5 })).toEqual([7.5])
    expect(video({})).toEqual([undefined])
    const older = canvasNodeToAssetRefs(canvasNode({
      kind: 'audio', meta: { durationSec: 91.4 }, result: { id: 'now', type: 'audio', url: 'nomi-local://asset/p/now.mp3' } as never,
      history: [{ id: 'old', type: 'audio', url: 'nomi-local://asset/p/old.mp3' }] as never,
    }))
    expect(older.map((asset) => [asset.ownerResultId, asset.durationSeconds])).toEqual([['now', 91.4], ['old', undefined]])
  })
})

describe('workspaceNodeToAssetRef', () => {
  it('derives a nomi-local url and keeps project origin', () => {
    const ref = workspaceNodeToAssetRef(wsNode({ name: 'a.png', relativePath: 'refs/a.png', kind: 'image' }), 'proj1')
    expect(ref?.kind).toBe('image')
    expect(ref?.renderUrl.startsWith('nomi-local://asset/')).toBe(true)
    expect(ref?.origin).toEqual({ source: 'project', projectId: 'proj1', relativePath: 'refs/a.png' })
  })

  it('skips non-asset kinds (directory / document / text)', () => {
    expect(workspaceNodeToAssetRef(wsNode({ kind: 'directory' }), 'p')).toBeNull()
    expect(workspaceNodeToAssetRef(wsNode({ kind: 'document' }), 'p')).toBeNull()
    expect(workspaceNodeToAssetRef(wsNode({ kind: 'text' }), 'p')).toBeNull()
  })

  it('keeps audio and video', () => {
    expect(workspaceNodeToAssetRef(wsNode({ relativePath: 'a.mp3', kind: 'audio' }), 'p')?.kind).toBe('audio')
    expect(workspaceNodeToAssetRef(wsNode({ relativePath: 'a.mp4', kind: 'video' }), 'p')?.kind).toBe('video')
  })

  it('recognizes a GLB workspace file from its MIME contract', () => {
    const ref = workspaceNodeToAssetRef(wsNode({
      name: 'mesh.glb',
      relativePath: 'assets/generated/mesh.glb',
      kind: 'file',
      contentType: 'model/gltf-binary',
    }), 'p')

    expect(ref).toMatchObject({ kind: 'model3d', name: 'mesh.glb', source: 'project' })
  })
})

describe('filterAssets', () => {
  const ref = (over: Partial<AssetRef>): AssetRef =>
    ({ id: '', kind: 'image', name: '', renderUrl: '', source: 'project', origin: { source: 'project', projectId: 'p', relativePath: '' }, ...over } as AssetRef)
  const pool = [
    ref({ id: '1', name: '日落.png', kind: 'image' }),
    ref({ id: '2', name: 'clip.mp4', kind: 'video' }),
    ref({ id: '3', name: 'bgm.mp3', kind: 'audio' }),
  ]

  it('keeps everything when no opts', () => {
    expect(filterAssets(pool).map((a) => a.id)).toEqual(['1', '2', '3'])
  })

  it('filters by accept kinds', () => {
    expect(filterAssets(pool, { accept: ['image'] }).map((a) => a.id)).toEqual(['1'])
    expect(filterAssets(pool, { accept: ['image', 'video'] }).map((a) => a.id)).toEqual(['1', '2'])
  })

  it('filters by case-insensitive name query', () => {
    expect(filterAssets(pool, { query: 'CLIP' }).map((a) => a.id)).toEqual(['2'])
    expect(filterAssets(pool, { query: '日落' }).map((a) => a.id)).toEqual(['1'])
  })

  it('does not search the kind or project path when matching a name', () => {
    expect(filterAssets(pool, { query: 'video' })).toEqual([])
    expect(filterAssets([
      ref({ id: 'path-only', name: 'frame.png', kind: 'image', origin: { source: 'project', projectId: 'p', relativePath: 'video/frame.png' } }),
    ], { query: 'video' })).toEqual([])
  })

  it('combines accept + query', () => {
    expect(filterAssets(pool, { accept: ['audio'], query: 'mp' }).map((a) => a.id)).toEqual(['3'])
  })
})

describe('asset display metadata', () => {
  it('accepts image/video metadata and rejects non-finite or unbounded dimensions', () => {
    expect(assetDimensionsFromMetadata({ imageWidth: '1200', imageHeight: 800 }, 'image')).toEqual({ width: 1200, height: 800 })
    expect(assetDimensionsFromMetadata({ videoWidth: 1920, videoHeight: 1080 }, 'video')).toEqual({ width: 1920, height: 1080 })
    expect(assetDimensionsFromMetadata({ width: Infinity, height: 10 }, 'image')).toBeUndefined()
    expect(assetDimensionsFromMetadata({ width: 100001, height: 10 }, 'image')).toBeUndefined()
    expect(assetDimensionsFromMetadata({ width: 0.1, height: 10 }, 'image')).toBeUndefined()
  })

  it('uses an existing ratio when only ratio metadata is available', () => {
    expect(assetAspectRatioFromMetadata({ videoAspectRatio: 16 / 9 }, 'video')).toBeCloseTo(16 / 9)
    expect(assetAspectRatioFromMetadata({ imageAspectRatio: 0 }, 'image')).toBeUndefined()
  })
})

describe('moveArrayItem (tile 重排)', () => {
  it('把一项从 from 移到 to', () => {
    expect(moveArrayItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveArrayItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(moveArrayItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
  })
  it('同位/越界 → 内容不变', () => {
    expect(moveArrayItem(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
    expect(moveArrayItem(['a', 'b'], 0, 5)).toEqual(['a', 'b'])
  })
  it('不改原数组', () => {
    const arr = ['a', 'b', 'c']
    moveArrayItem(arr, 0, 2)
    expect(arr).toEqual(['a', 'b', 'c'])
  })
})

describe('flattenWorkspaceFiles', () => {
  it('flattens nested directories depth-first', () => {
    const tree: WorkspaceFileNode[] = [
      wsNode({ relativePath: 'a.png', kind: 'image' }),
      wsNode({
        relativePath: 'sub',
        kind: 'directory',
        children: [wsNode({ relativePath: 'sub/b.png', kind: 'image' })],
      }),
    ]
    const flat = flattenWorkspaceFiles(tree)
    expect(flat.map((n) => n.relativePath)).toEqual(['a.png', 'sub', 'sub/b.png'])
  })
})
