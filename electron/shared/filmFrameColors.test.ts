import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { filmFrame } from './filmFrameColors'

// Count each paint site, including both FFmpeg bases and the video fade cover.
// An unused import must not make an otherwise theme-bound renderer pass.
const sites = [
  ['src/workbench/preview/TimelinePreview.tsx', 'background text pill stroke'],
  ['src/workbench/preview/PlayheadNotice.tsx', 'gapHint'],
  ['src/workbench/preview/PreviewVideoStage.tsx', 'background'],
  ['src/workbench/preview/TimelineTransitionLayer.tsx', 'background background background'],
  ['src/workbench/generationCanvas/nodes/ClipNodePreview.tsx', 'background'],
  ['src/workbench/timeline/TimelineMiniPreview.tsx', 'background'],
  ['src/workbench/timeline/textLayout.ts', 'caption text pill'],
  ['src/workbench/timeline/textOverlayCanvas.ts', 'stroke caption caption'],
  ['electron/export/ffmpegFiltergraph.ts', 'background background background background background background background background'],
] as const

function checkPaint(source: string, fields: string) {
  expect(source).toMatch(/import \{ filmFrame \} from ['"].*\/shared\/filmFrameColors['"]/)
  expect(source.match(/filmFrame\.\w+/g)).toEqual(fields.split(' ').map(field => 'filmFrame.' + field))
}

describe('Film frame palette across preview, film export and the film sheet', () => {
  it('pins the exported palette independent of the editor theme', () => {
    expect(filmFrame).toEqual({
      caption: {
        white: '#ffffff', yellow: '#ffe14d', ink: '#1d1d1f', outline: '#000000', punchOutline: '#0a0a0c',
        box: 'rgba(14,14,17,0.78)', glow: 'rgba(0,0,0,0.88)', subtle: 'rgba(0,0,0,0.48)',
      },
      background: 'black', gapHint: 'white',
      pill: 'rgba(248, 247, 243, 0.86)', stroke: 'rgba(29, 29, 31, 0.10)', text: 'rgb(29, 29, 31)',
    })
  })

  it.each(sites)('%s paints all its film colors from the shared module', (file, fields) => {
    const source = readFileSync(resolve(file), 'utf8')
    checkPaint(source, fields)
    expect(() => checkPaint('', fields)).toThrow()
    for (const { index, 0: token } of source.matchAll(/filmFrame\.\w+/g)) {
      for (const fallback of ["'var(--nomi-paper)'", "'#ffffff'"]) {
        const reverted = source.slice(0, index) + fallback + source.slice(index + token.length)
        expect(() => checkPaint(reverted, fields)).toThrow()
      }
    }
  })
})
