import { describe, expect, it } from 'vitest'
import { assetPixelRatio, canvasNodeToAssetRefs, mediaGridIsPortrait, workspaceNodeToAssetRef } from './assetTypes'
import { assetToDragPayload } from './assetLibraryUsage'
import type { DesktopAssetDto } from '../../desktop/bridge'
import { assetRefFromDesktopAsset, kindFromDesktopAsset, mergeProjectLibraryAssets, parseProjectNames } from './useAllProjectAssets'

function desktopAsset(overrides: Partial<DesktopAssetDto> = {}): DesktopAssetDto {
  return {
    id: 'asset-1',
    name: 'portrait.png',
    userId: 'local',
    projectId: 'project-2',
    createdAt: '2026-08-31T00:00:00.000Z',
    updatedAt: '2026-08-31T00:00:00.000Z',
    data: {
      relativePath: 'assets/imported/portrait.png',
      url: 'nomi-local://asset/project-2/assets/imported/portrait.png',
      contentType: 'image/png',
      imageWidth: 800,
      imageHeight: 1200,
    },
    ...overrides,
  }
}

function classificationAsset(name: string, data: Record<string, unknown>): DesktopAssetDto {
  return {
    id: name,
    name,
    userId: 'user',
    projectId: 'project',
    createdAt: '2026-08-30T00:00:00.000Z',
    updatedAt: '2026-08-30T00:00:00.000Z',
    data,
  }
}

describe('useAllProjectAssets display metadata', () => {
  it('keeps the project name outside origin and carries bounded dimensions', () => {
    const ref = assetRefFromDesktopAsset(desktopAsset(), 'Previous film')
    expect(ref).toMatchObject({
      sourceProjectName: 'Previous film',
      dimensions: { width: 800, height: 1200 },
      aspectRatio: 800 / 1200,
      origin: { source: 'project', projectId: 'project-2', relativePath: 'assets/imported/portrait.png' },
    })
    expect(ref?.origin).not.toHaveProperty('projectName')
  })

  it('projects each canvas version at its own aspect ratio after switching back to the first image', () => {
    const projectId = 'project-2'
    const relativePath = 'assets/imported/rotated.png'
    const receipt = assetRefFromDesktopAsset(desktopAsset({
      data: { relativePath, mediaType: 'image', width: 256, height: 288 },
    }))!
    const original = { id: 'original', type: 'image' as const, url: 'nomi-local://asset/project-2/assets/imported/original.png', createdAt: 1 }
    const rotated = { id: 'rotated', type: 'image' as const, url: receipt.renderUrl, createdAt: 2 }
    const node = {
      id: 'shot', title: 'Shot', kind: 'image' as const, position: { x: 0, y: 0 },
      result: original, history: [rotated, original], meta: { imageWidth: 288, imageHeight: 256 },
    }
    const canvas = canvasNodeToAssetRefs(node)
    expect(canvas.map(assetPixelRatio)).toEqual([288 / 256, undefined])
    const library = { projectId, byUrl: new Map([[receipt.renderUrl, receipt]]), usageContext: 'canvas' as const }
    const cards = mergeProjectLibraryAssets(canvas, [receipt], [], library)
    expect(cards.map(asset => [asset.ownerResultId, assetPixelRatio(asset)])).toEqual([
      ['rotated', 256 / 288], ['original', 288 / 256],
    ])
    expect(cards.map(asset => asset.aspectRatio)).toEqual([256 / 288, 288 / 256])
    expect(mediaGridIsPortrait(cards.map(assetPixelRatio))).toBe(false)
    const cutout = {
      ...rotated, id: 'cutout', url: 'nomi-local://asset/project-2/assets/imported/cutout.png',
      createdAt: 3, raw: { width: 256, height: 288 },
    }
    const all = canvasNodeToAssetRefs({ ...node, history: [cutout, rotated, original] })
    const three = mergeProjectLibraryAssets(all, [receipt], [], library)
    expect(three.map(assetPixelRatio)).toEqual([256 / 288, 256 / 288, 288 / 256])
    expect(mediaGridIsPortrait(three.map(assetPixelRatio))).toBe(true)
    expect(assetToDragPayload(cards[0])).toMatchObject({
      renderUrl: receipt.renderUrl, dimensions: { width: 256, height: 288 }, origin: canvas[1].origin,
    })
    expect(mergeProjectLibraryAssets(canvas, [], [], { ...library, projectId: 'other' })[0].dimensions).toBeUndefined()
    const preview = { ...canvas[1], thumbUrl: receipt.renderUrl }
    expect(mergeProjectLibraryAssets([preview], [], [], library)[0]).toBe(preview)
  })

  it('reads an existing ratio when a DTO has no complete dimension pair', () => {
    const ref = assetRefFromDesktopAsset(desktopAsset({
      data: {
        relativePath: 'assets/generated/clip.mp4',
        contentType: 'video/mp4',
        videoAspectRatio: 16 / 9,
      },
      name: 'clip.mp4',
    }))
    expect(ref?.aspectRatio).toBeCloseTo(16 / 9)
    expect(ref).not.toHaveProperty('dimensions')
  })

  it('keeps a measured poster and duration for a just-imported file even when the workspace row arrived first', () => {
    const relativePath = 'assets/imported/shot.mp4'
    const url = 'nomi-local://asset/project-2/' + relativePath
    const thumbUrl = 'nomi-local://asset/project-2/assets/imported/shot.preview.jpg'
    const data = { relativePath, url, mediaType: 'video', durationSeconds: 4.25, thumbnailRelativePath: 'assets/imported/shot.preview.jpg' }
    const receipt = assetRefFromDesktopAsset(desktopAsset({ name: 'shot.mp4', data }))!
    expect(receipt).toMatchObject({ durationSeconds: 4.25, thumbUrl })
    const workspace = { ...receipt, id: relativePath, durationSeconds: undefined, thumbUrl: undefined }
    const result = mergeProjectLibraryAssets([], [workspace], [receipt])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe(relativePath)
    expect(assetToDragPayload(result[0])).toMatchObject({ durationSeconds: 4.25, thumbUrl, renderUrl: url, origin: workspace.origin })
    expect(workspace.thumbUrl).toBeUndefined()
    const canvas = { ...workspace, source: 'canvas' as const, origin: { source: 'canvas' as const, nodeId: 'keep' } }
    expect(mergeProjectLibraryAssets([canvas], [workspace], [receipt])).toEqual([canvas])
    const foreign = assetRefFromDesktopAsset(desktopAsset({ projectId: 'other', name: 'shot.mp4', data }))!
    expect(mergeProjectLibraryAssets([], [workspace], [foreign])).toEqual([workspace])
  })

  it('keeps the measured source after a timeline replacement and reopen, without appending unrelated files', () => {
    const projectId = 'project-2'
    const name = 'Rain.wav'
    const relativePath = 'assets/imported/sha256/take/' + name
    const workspace = workspaceNodeToAssetRef({ id: 'row', name, kind: 'audio', relativePath }, projectId)!
    const receipt = assetRefFromDesktopAsset(desktopAsset({ name, data: { relativePath, mediaType: 'audio', durationSeconds: 7 } }))!
    const other = assetRefFromDesktopAsset(desktopAsset({ name, data: { relativePath: 'archive/' + name, mediaType: 'audio', durationSeconds: 4 } }))!
    const byUrl = new Map([receipt, other].map(ref => [ref.renderUrl, ref]))
    const library = { projectId, byUrl }
    const reopened = mergeProjectLibraryAssets([], [workspace], [], library)
    expect(reopened).toEqual([{ ...workspace, durationSeconds: 7 }])
    expect(assetToDragPayload(reopened[0])).toMatchObject({ durationSeconds: 7, origin: workspace.origin })
    expect(workspace.durationSeconds).toBeUndefined()
    expect(mergeProjectLibraryAssets([], [workspace], [other], library)).toHaveLength(2)
    const canvas = { ...workspace, id: 'card', source: 'canvas' as const, origin: { source: 'canvas' as const, nodeId: 'card' } }
    expect(mergeProjectLibraryAssets([canvas], [workspace], [], library)).toEqual([{ ...canvas, durationSeconds: 7 }])
    const measured = { ...canvas, durationSeconds: 6 }
    expect(mergeProjectLibraryAssets([measured], [workspace], [], library)[0]).toBe(measured)
    expect(mergeProjectLibraryAssets([canvas], [workspace], [], { ...library, projectId: 'other' })).toEqual([canvas])
    expect(mergeProjectLibraryAssets([], [workspace], [], { ...library, projectId: 'other' })).toEqual([workspace])
  })

  it('preserves only usable timed-media seconds and never treats the original as its own poster', () => {
    const url = 'nomi-local://asset/project-2/assets/original.mp4'
    const ref = (mediaType: string, durationSeconds: number) => assetRefFromDesktopAsset(desktopAsset({
      data: { relativePath: 'assets/original.mp4', url, thumbnailUrl: url, mediaType, durationSeconds },
    }))
    expect(ref('audio', 1.25)?.durationSeconds).toBe(1.25)
    expect(ref('video', 1.25)?.thumbUrl).toBeUndefined()
    expect(ref('image', 1.25)?.durationSeconds).toBeUndefined()
    for (const invalid of [0, -1, NaN, Infinity]) expect(ref('video', invalid)?.durationSeconds).toBeUndefined()
  })

  it('parses only non-empty project names', () => {
    const names = parseProjectNames([
      { id: 'p1', name: 'One' },
      { id: 'p2', name: '  ' },
      { id: 'p3' },
      null,
    ])
    expect([...names.entries()]).toEqual([['p1', 'One']])
  })
})

describe('all-project asset classification', () => {
  it('recognizes GLB by declared media type and MIME type', () => {
    expect(kindFromDesktopAsset(classificationAsset('declared.bin', { mediaType: 'model3d' }))).toBe('model3d')
    expect(kindFromDesktopAsset(classificationAsset('typed.bin', { contentType: 'model/gltf-binary' }))).toBe('model3d')
  })

  it('falls back to the GLB extension for older persisted records', () => {
    expect(kindFromDesktopAsset(classificationAsset('legacy.GLB', {}))).toBe('model3d')
  })

  it('recognizes all MEDIA_TYPES extensions by filename when mediaType/contentType are absent', () => {
    expect(kindFromDesktopAsset(classificationAsset('scan.bmp', {}))).toBe('image')
    expect(kindFromDesktopAsset(classificationAsset('iphone.heic', {}))).toBe('image')
    expect(kindFromDesktopAsset(classificationAsset('print.tiff', {}))).toBe('image')
    expect(kindFromDesktopAsset(classificationAsset('print.tif', {}))).toBe('image')
    expect(kindFromDesktopAsset(classificationAsset('camera.avi', {}))).toBe('video')
    expect(kindFromDesktopAsset(classificationAsset('capture.mkv', {}))).toBe('video')
    expect(kindFromDesktopAsset(classificationAsset('voice.opus', {}))).toBe('audio')
    expect(kindFromDesktopAsset(classificationAsset('notes.txt', {}))).toBeNull()
  })
})
