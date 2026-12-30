import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { filmFrame } from './filmFrameColors'

// 守的是一件事：画到片子上的颜色只从 filmFrame 来，不手写、不跟编辑器主题走。用几次、先后怎样不管。
// film = 整个文件只管画片子，任何地方都不许有颜色字面量；ui = 界面组件，外壳照常用主题色，只查上色的那几处。
const sites = [
  ['src/workbench/preview/TimelinePreview.tsx', 'ui'],
  ['src/workbench/preview/PlayheadNotice.tsx', 'ui'],
  ['src/workbench/preview/PreviewVideoStage.tsx', 'ui'],
  ['src/workbench/preview/TimelineTransitionLayer.tsx', 'ui'],
  ['src/workbench/generationCanvas/nodes/ClipNodePreview.tsx', 'ui'],
  ['src/workbench/timeline/TimelineMiniPreview.tsx', 'ui'],
  ['src/workbench/timeline/textLayout.ts', 'film'],
  ['src/workbench/timeline/textOverlayCanvas.ts', 'film'],
  ['electron/export/ffmpegFiltergraph.ts', 'film'],
] as const

const HARD_CODED = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklab|oklch)a?\(/i
const NAMED_OR_THEMED = /['"`](?:black|white|var\()/
const PAINTED_BY_HAND = /(?:[cC]olor|fillStyle|strokeStyle|backdrop)\s*[:=](?!=)[^,;\n}]*['"`](?:black|white|var\()/

function checkPaint(source: string, kind: 'ui' | 'film') {
  expect(source).toMatch(/import \{ filmFrame \} from ['"].*\/shared\/filmFrameColors['"]/)
  expect(source).toMatch(/filmFrame\.\w+/)
  // 还没有画面时的占位底是界面的颜色，不是片子的。
  const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/isEmpty \? 'var\(--nomi-[\w-]+\)' : /g, '')
  expect(code).not.toMatch(HARD_CODED)
  expect(code).not.toMatch(kind === 'film' ? NAMED_OR_THEMED : PAINTED_BY_HAND)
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

  it.each(sites)('%s paints all its film colors from the shared module', (file, kind) => {
    const source = readFileSync(resolve(file), 'utf8')
    checkPaint(source, kind)
    expect(() => checkPaint('', kind)).toThrow()
    for (const { index, 0: token } of source.matchAll(/filmFrame\.\w+/g)) {
      for (const fallback of ["'var(--nomi-paper)'", "'#ffffff'"]) {
        const reverted = source.slice(0, index) + fallback + source.slice(index + token.length)
        expect(() => checkPaint(reverted, kind)).toThrow()
      }
    }
  })
})
