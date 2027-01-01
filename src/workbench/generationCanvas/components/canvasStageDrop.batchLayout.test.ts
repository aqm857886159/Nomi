import type { DragEvent } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag, type AssetLibraryDragPayload } from '../../assets/assetLibraryDrag'
import { computeMediaMetaPatch } from '../nodes/nodeSizing'
import { occupiedSize } from '../store/resolveInsertionPosition'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { handleCanvasStageDrop } from './canvasStageDrop'

// 一次拖一批图和视频：三条路 × 横 / 竖 / 方 / 混着来 × 3 / 5 / 12 张，外加竖视频、图和视频混着来 × 3 / 5 个，谁也不压谁，行距列距一致，一次撤销撤整批。
vi.mock('../../project/projectCanvasReadSurface', () => {
  const project = { binding: { projectId: 'project-a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 }, signal: new AbortController().signal, assertCurrent: () => undefined }
  return { withProjectAction: (run: (issued: typeof project) => unknown) => run(project), isProjectExecutionContextCurrent: () => true, isProjectImportCancellation: () => false }
})

type Size = { width: number; height: number }
const LANDSCAPE = { width: 1920, height: 1080 }
const PORTRAIT = { width: 1080, height: 1920 }
const SQUARE = { width: 1024, height: 1024 }
const SHAPES: Record<string, readonly Size[]> = { 横: [LANDSCAPE], 竖: [PORTRAIT], 方: [SQUARE], 混: [PORTRAIT, LANDSCAPE, SQUARE] }

/** 地址里带着像素大小，替身按它回答「这张图多大」。 */
class FakeImage {
  naturalWidth = 0
  naturalHeight = 0
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(url: string) {
    const match = /(\d+)x(\d+)/.exec(url)
    queueMicrotask(() => {
      if (!match) return this.onerror?.()
      this.naturalWidth = Number(match[1])
      this.naturalHeight = Number(match[2])
      this.onload?.()
    })
  }
  removeAttribute() {}
}

/** 离屏视频元素的替身：同样按地址里的像素大小回答。 */
class FakeVideo {
  videoWidth = 0
  videoHeight = 0
  duration = 5
  onloadedmetadata: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(url: string) {
    const match = /(\d+)x(\d+)/.exec(url)
    queueMicrotask(() => {
      if (!match) return this.onerror?.()
      this.videoWidth = Number(match[1])
      this.videoHeight = Number(match[2])
      this.onloadedmetadata?.()
    })
  }
  removeAttribute() {}
  load() {}
}

beforeAll(() => {
  vi.stubGlobal('Image', FakeImage)
  vi.stubGlobal('document', { createElement: () => new FakeVideo() })
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${(file as File).name}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
})
afterAll(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
beforeEach(() => {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
})

type Media = Size & { type?: 'video' }
const typeOf = (media: Media) => media.type ?? 'image'
const VIDEO_SHAPES: Record<string, readonly Media[]> = {
  竖视频: [{ ...PORTRAIT, type: 'video' }],
  图视频混: [{ ...PORTRAIT, type: 'video' }, PORTRAIT, { ...LANDSCAPE, type: 'video' }, SQUARE],
}

const nameOf = (media: Media, index: number) => `${index}-${media.width}x${media.height}.${typeOf(media) === 'video' ? 'mp4' : 'png'}`
const urlOf = (size: Media, index: number) => `nomi-local://asset/project-a/assets/${nameOf(size, index)}`

function drop(data: Record<string, string>, files: File[] = []): void {
  const event = {
    clientX: 0,
    clientY: 0,
    preventDefault() {},
    stopPropagation() {},
    dataTransfer: { getData: (type: string) => data[type] ?? '', files },
  } as unknown as DragEvent<HTMLDivElement>
  handleCanvasStageDrop(event, { readOnly: false, toCanvasPoint: () => ({ x: 400, y: 300 }), activeCategoryId: 'shots' })
}

function libraryItem(size: Media, index: number, recorded: boolean): AssetLibraryDragPayload {
  return {
    kind: typeOf(size),
    name: nameOf(size, index),
    renderUrl: urlOf(size, index),
    ...(recorded ? { dimensions: { width: size.width, height: size.height } } : {}),
    origin: { source: 'project', projectId: 'project-a', relativePath: `assets/${nameOf(size, index)}` },
  }
}

const PATHS: Record<string, (sizes: readonly Media[]) => void> = {
  素材库: (sizes) => drop({ [ASSET_LIBRARY_DRAG_MIME]: serializeAssetLibraryDrag(sizes.map((size, i) => libraryItem(size, i, true))) }),
  '素材库（没记尺寸的老素材）': (sizes) => drop({ [ASSET_LIBRARY_DRAG_MIME]: serializeAssetLibraryDrag(sizes.map((size, i) => libraryItem(size, i, false))) }),
  内置浏览器: (sizes) => drop({ 'application/x-nomi-assets': JSON.stringify(sizes.map((size, i) => ({ id: `b${i}`, type: typeOf(size), title: nameOf(size, i), url: urlOf(size, i) }))) }),
  电脑文件: (sizes) => drop({}, sizes.map((size, i) => new File(['x'], nameOf(size, i), { type: typeOf(size) === 'video' ? 'video/mp4' : 'image/png' }))),
}

async function landedBoxes(sizes: readonly Media[]) {
  await vi.waitFor(() => expect(useGenerationCanvasStore.getState().nodes).toHaveLength(sizes.length))
  // 卡面自己读完图以后会把像素写回节点（长高就在这一步）：照这个样子量。
  return useGenerationCanvasStore.getState().nodes.map((node, index) => {
    const media = sizes[index]!
    const type = typeOf(media)
    const patch = computeMediaMetaPatch({ resultType: type, meta: node.meta || {}, width: media.width, height: media.height })
    // 电脑文件那条路要等存好盘才有 result；量的是存好以后的样子。
    const result = node.result ?? { id: '', type, url: urlOf(media, index), createdAt: 0 }
    return { position: node.position, size: occupiedSize({ ...node, result, meta: patch?.meta ?? node.meta }) }
  })
}

function overlapping(boxes: Awaited<ReturnType<typeof landedBoxes>>): string[] {
  return boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b, offset) => {
    const apart = a.position.x + a.size.width <= b.position.x || b.position.x + b.size.width <= a.position.x
      || a.position.y + a.size.height <= b.position.y || b.position.y + b.size.height <= a.position.y
    return apart ? [] : [`${i}↔${i + 1 + offset}`]
  }))
}

const gaps = (values: number[]) => {
  const sorted = [...new Set(values)].sort((a, b) => a - b)
  return new Set(sorted.slice(1).map((value, i) => value - sorted[i]!))
}

for (const [path, run] of Object.entries(PATHS)) {
  describe(`一批图落到画布：${path}`, () => {
    const table = [
      ...Object.entries<readonly Media[]>(SHAPES).map(([shape, cycle]) => [shape, cycle, [3, 5, 12]] as const),
      ...Object.entries(VIDEO_SHAPES).map(([shape, cycle]) => [shape, cycle, [3, 5]] as const),
    ]
    for (const [shape, cycle, counts] of table) {
      for (const count of counts) {
        it(`${shape} × ${count} 张：不重叠、间距一致、整批选中`, async () => {
          const sizes = Array.from({ length: count }, (_, i) => cycle[i % cycle.length]!)
          run(sizes)
          const boxes = await landedBoxes(sizes)
          expect(overlapping(boxes)).toEqual([])
          expect(gaps(boxes.map((box) => box.position.x)).size).toBeLessThanOrEqual(1)
          expect(gaps(boxes.map((box) => box.position.y)).size).toBeLessThanOrEqual(1)
          const state = useGenerationCanvasStore.getState()
          expect(state.selectedNodeIds).toEqual(state.nodes.map((node) => node.id))
        })
      }
    }

    it('撤销一次，整批一起撤掉', async () => {
      const sizes = [PORTRAIT, LANDSCAPE, SQUARE, PORTRAIT, PORTRAIT]
      run(sizes)
      await landedBoxes(sizes)
      useGenerationCanvasStore.getState().undo()
      expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
    })
  })
}

describe('读不出尺寸', () => {
  it('那一张按默认大小落，整批不丢', async () => {
    drop({ 'application/x-nomi-assets': JSON.stringify([
      { id: 'ok', type: 'image', title: 'ok', url: urlOf(PORTRAIT, 0) },
      { id: 'broken', type: 'image', title: 'broken', url: 'nomi-local://asset/project-a/assets/broken.png' },
      { id: 'p', type: 'prompt', title: 'p', prompt: '雨夜' },
    ]) })
    await vi.waitFor(() => expect(useGenerationCanvasStore.getState().nodes).toHaveLength(3))
  })
})
