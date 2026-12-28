import { describe, expect, it } from 'vitest'
import { FIRST_FILM_MEDIA_KEYS, type FirstFilmAssets } from '../../../electron/shared/firstFilm'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { buildFirstFilmContent } from './firstFilmProject'
import { ownCanvasProgress } from './onboardingProgress'

const assets = Object.fromEntries(FIRST_FILM_MEDIA_KEYS.map((key) => [key, { url: `nomi-local://asset/p/${key}` }])) as unknown as FirstFilmAssets
const shipped = buildFirstFilmContent(assets, 'zh-CN').generationCanvas.nodes

describe('上手清单只数他自己做的', () => {
  it('刚打开随包片子：一步都没做', () => {
    expect(ownCanvasProgress(shipped)).toEqual({ storyboard: false, generated: false })
  })

  it('他在这份里自己加了一张卡、拍成了一段，照算', () => {
    const own = createGenerationNode({ id: 'mine', kind: 'video', title: '', prompt: '店门口在下雪', x: 0, y: 0 })
    expect(ownCanvasProgress([...shipped, own])).toEqual({ storyboard: true, generated: false })
    expect(ownCanvasProgress([...shipped, { ...own, status: 'success' }])).toEqual({ storyboard: true, generated: true })
  })

  it('他把带来的那段重拍了一遍，也是他自己拍的', () => {
    const [product, first, ...rest] = shipped
    const retaken = { ...first, result: { ...first.result!, id: 'run-2' } }
    expect(ownCanvasProgress([product, retaken, ...rest])).toEqual({ storyboard: false, generated: true })
  })
})
