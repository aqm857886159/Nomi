import { describe, expect, it } from 'vitest'
import { classifyUploadFiles } from './uploadClassification'
import { assetsForLibraryDrag } from './assetLibraryUsage'
import type { AssetRef } from './assetTypes'

function makeFile(name: string, type: string, size = 1024): File {
  return new File([new Uint8Array(size)], name, { type, lastModified: 1 })
}

describe('classifyUploadFiles', () => {
  it('adds only image and video cards on the canvas, keeping audio in the library', () => {
    const r = classifyUploadFiles([
      makeFile('a.png', 'image/png'),
      makeFile('b.mp4', 'video/mp4'),
      makeFile('c.mp3', 'audio/mpeg'),
    ], 'canvas')
    expect(r.canvasFiles.map((f) => f.name)).toEqual(['a.png', 'b.mp4'])
    expect(r.libraryFiles.map((f) => f.name)).toEqual(['c.mp3'])
    expect(r.unsupported).toHaveLength(0)
  })

  it('falls back to extension when MIME is empty (Gap B: empty-MIME image/video no longer dropped)', () => {
    const r = classifyUploadFiles([
      makeFile('photo.jpg', ''),
      makeFile('movie.mov', ''),
      makeFile('voice.flac', ''),
    ], 'canvas')
    expect(r.canvasFiles.map((f) => f.name)).toEqual(['photo.jpg', 'movie.mov'])
    expect(r.libraryFiles.map((f) => f.name)).toEqual(['voice.flac'])
    expect(r.unsupported).toHaveLength(0)
  })

  it('sends all supported audio formats to the library', () => {
    const r = classifyUploadFiles([
      makeFile('a.m4a', 'audio/mp4'),
      makeFile('b.aac', 'audio/aac'),
      makeFile('c.ogg', 'audio/ogg'),
    ], 'canvas')
    expect(r.libraryFiles).toHaveLength(3)
    expect(r.canvasFiles).toHaveLength(0)
  })

  it('collects unsupported files instead of silently swallowing them', () => {
    const r = classifyUploadFiles([
      makeFile('doc.pdf', 'application/pdf'),
      makeFile('weird.xyz', ''),
    ], 'canvas')
    expect(r.unsupported.map((f) => f.name)).toEqual(['doc.pdf', 'weird.xyz'])
    expect(r.canvasFiles).toHaveLength(0)
    expect(r.libraryFiles).toHaveLength(0)
  })
})

describe('assetsForLibraryDrag', () => {
  const assets: AssetRef[] = ['a', 'b', 'c'].map((id) => ({
    id,
    kind: 'image',
    name: `${id}.png`,
    renderUrl: `nomi-local://project/assets/${id}.png`,
    source: 'project',
    origin: { source: 'project', projectId: 'project-1', relativePath: `assets/${id}.png` },
  }))

  it('drags the whole selection and keeps check order independently of grid and grabbed asset', () => {
    expect(assetsForLibraryDrag(assets, new Set(['b', 'a', 'c']), assets[2]).map((asset) => asset.id)).toEqual(['b', 'a', 'c'])
  })

  it('drags only the grabbed asset when it is outside the selection', () => {
    expect(assetsForLibraryDrag(assets, new Set(['a', 'c']), assets[1]).map((asset) => asset.id)).toEqual(['b'])
  })
})
