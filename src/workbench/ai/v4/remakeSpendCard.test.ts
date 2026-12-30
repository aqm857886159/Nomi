import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { selectRemadeShots } from '../../generationCanvas/nodes/shotTable/remadeShots'
import { addPictureReferences } from '../../generationCanvas/quickActions/nodeInputActions'
import { clearHistory } from '../../generationCanvas/events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { selectFilmPictures } from '../pointer/remakeFilmFacts'
import { filmConfirmLabel, filmNotices, selectFilmOffer, type FilmOffer } from './remakeSpendCard'

const t = (key: string, options?: Record<string, unknown>): string =>
  options ? `${key.replace('shotTable.remade.', '')}(${Object.entries(options).map(([name, value]) => `${name}=${String(value)}`).join(',')})` : key.replace('shotTable.remade.', '')
const AT = { x: 0, y: 0 }
const MINI = { archetype: { id: 'seedance-2-apimart', variantId: 'mini', modeId: 'omni' }, resolution: '480p' }
const shot = (id: string, shotIndex: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'video', title: '', prompt: id, position: AT, status: 'idle', shotIndex, ...extra,
  meta: { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', ...MINI, learnedFrom: { tableNodeId: 'table', rowIds: [] }, ...extra.meta },
})
const made = (params: Record<string, unknown> = MINI): Partial<GenerationCanvasNode> => ({
  status: 'success', result: { id: 'take', type: 'video', url: 'nomi-local://take.mp4', createdAt: 1, provenance: { timestamp: 1, params: { extras: params } } },
})
const product = (id: string): GenerationCanvasNode => ({ id, kind: 'asset', title: '', prompt: '', position: AT, status: 'success', result: { id, type: 'image', url: `nomi-local://${id}.png`, createdAt: 1 } })
const clip: GenerationCanvasNode = { ...product('clip'), result: { id: 'v', type: 'video', url: 'nomi-local://asset/p/motion.mp4', createdAt: 1 } }
const person: GenerationCanvasNode = { id: 'person', kind: 'character', title: '老叮', prompt: '一块秒表', position: AT, status: 'idle' }
const edge = (source: string, target: string): GenerationCanvasEdge => ({ id: `${source}-${target}`, source, target, mode: 'reference' })
const UNPRICED: PricedItem = { vendorKey: 'apimart', price: null }
const PRICED: PricedItem = { vendorKey: 'apimart', price: { kind: 'estimate', origin: 'catalog', source: 'x', unit: 'credits', credits: 0.7 } }
const asked = (ids: string[], price: PricedItem = UNPRICED) => ids.map((nodeId) => ({ nodeId, price }))
const film = (over: Partial<FilmOffer> = {}): FilmOffer => ({ shots: {}, pictures: [], left: [], started: false, bare: [], given: [], ...over })
const row = (number: number, again = false, switched = false) => ({ number, again, switched })

describe('照片子拍的那几镜，按钮写清拍的是哪些', () => {
  it.each([
    ['先拍最难的一镜', film({ shots: { a: row(8) }, left: ['a', 'b'] }), ['a'], 'shootShot(shot=8)'],
    ['重拍一镜', film({ shots: { a: row(3, true) }, started: true }), ['a'], 'reshootShot(shot=3)'],
    ['一镜拍过了，剩下的全在这一批', film({ shots: { b: row(2), c: row(3) }, left: ['b', 'c'], started: true }), ['b', 'c'], 'shootRest(count=2)'],
    ['还有别的镜没拍', film({ shots: { b: row(2), c: row(3) }, left: ['b', 'c', 'd'], started: true }), ['b', 'c'], 'shootShots(count=2)'],
    ['一次重拍几镜', film({ shots: { b: row(2, true), c: row(3, true) }, started: true }), ['b', 'c'], 'reshootShots(count=2)'],
    ['只画一个人物', film({ pictures: ['p'] }), ['p'], 'makePicture'],
    ['画人物和静帧', film({ pictures: ['p', 'q'] }), ['p', 'q'], 'makePictures(count=2)'],
    ['混着别的卡：不接管', film({ shots: { a: row(1) } }), ['a', 'someone-else'], undefined],
  ])('%s', (_name, offer, ids, label) => {
    expect(filmConfirmLabel(offer, ids, t)).toBe(label)
  })
})

describe('条上多说的两种话', () => {
  const options = { locale: 'zh-CN', unit: 'credits' as const }
  it('没带产品图：点名是哪几镜、给「带上」；多了只说几镜；放满的不给按钮', () => {
    const bare = [{ nodeId: 'a', number: 9, open: true }, { nodeId: 'b', number: 12, open: false }]
    const [notice] = filmNotices(film({ bare, given: ['tube'] }), asked(['a', 'b', 'c']), t, options)
    expect(notice).toEqual({ tone: 'danger', text: 'productLeftOut(count=2,shots=from(count=2,shots=9listJoiner12))', act: { label: 'carryProduct', targets: ['a'], sources: ['tube'] } })
    const many = Array.from({ length: 6 }, (_, index) => ({ nodeId: `n${index}`, number: index + 1, open: false }))
    expect(filmNotices(film({ bare: many, given: ['tube'] }), asked(many.map((item) => item.nodeId)), t, options)).toEqual([{ tone: 'danger', text: 'productLeftOut(count=6,shots=someShots(count=6))' }])
    expect(filmNotices(film({ bare }), asked(['c', 'd']), t, options)).toEqual([])
  })

  it('导入的视频确实连到全能参考，另一镜没带参考时不把视频当成可补的产品图', () => {
    const nodes = [clip, shot('a', 1), shot('b', 2)]
    const edges = [edge('clip', 'a')]
    expect(selectRemadeShots('table', [], nodes, edges)[0]?.references).toMatchObject([
      { kind: 'video', sourceNodeId: 'clip', url: clip.result?.url },
    ])
    const offer = selectFilmOffer(['b'], nodes, edges)!
    expect(filmNotices(offer, asked(['b']), t, options)[0]).toEqual({
      tone: 'danger', text: 'referenceLeftOut(count=1,shots=from(count=1,shots=2))',
    })
    expect(offer.given).toEqual([])
  })

  it('视频连到首帧格等抽帧，也不能拿这段视频给另一镜补产品图', () => {
    const relay = shot('a', 1, { meta: { archetype: { id: 'hailuo-2.3', modeId: 'i2v' }, modelKey: 'hailuo-2.3' } })
    const nodes = [clip, relay, shot('b', 2)]
    const edges = [edge('clip', 'a')]
    expect(selectRemadeShots('table', [], nodes, edges)[0]?.references).toMatchObject([
      { kind: 'image', sourceNodeId: 'clip', url: null },
    ])
    expect(selectFilmOffer(['b'], nodes, edges)?.given).toEqual([])
    const portrait: GenerationCanvasNode = { ...product('portrait'), kind: 'image', prompt: '画人物' }
    expect(selectFilmPictures(['portrait'], [...nodes, portrait], [...edges, edge('portrait', 'b')])?.given).toEqual([])
  })

  it('只拍一镜：说清不满意再花多少；估不出价只说能重拍；换了型号就不说（原来那档的价对不上）', () => {
    const say = (offer: FilmOffer, price?: PricedItem) => filmNotices(offer, asked(['a'], price), t, options).map((notice) => notice.text)
    expect(say(film({ shots: { a: row(8) } }), PRICED)[0]).toMatch(/^onlyThisAgain\(price=.*0\.7/)
    expect(say(film({ shots: { a: row(8) } }), UNPRICED)).toEqual(['onlyThisAgainUnpriced'])
    expect(say(film({ shots: { a: row(8, true, true) } }))).toEqual([])
    expect(filmNotices(film({ shots: { a: row(8), b: row(9) } }), asked(['a', 'b']), t, options)).toEqual([])
  })
})

describe('这一批和那条新片的关系', () => {
  it('不是照片子拍的：没有', () => {
    expect(selectFilmOffer(['x'], [{ ...shot('x', 1), meta: {} }], [])).toBeNull()
  })

  it('拍没拍过、换没换型号、还剩哪几镜，都从画布上读', () => {
    const nodes = [shot('a', 1, made()), shot('b', 2, { ...made(), meta: { resolution: '720p' } }), shot('c', 3)]
    expect(selectFilmOffer(['a', 'b'], nodes, [])).toMatchObject({ shots: { a: row(1, true), b: row(2, true, true) }, left: ['c'], started: true, bare: [], given: [] })
  })

  it('只画人物的那一批也认得出来；他自己给的产品图不算「画的图」', () => {
    const nodes = [shot('a', 1), person, product('tube')]
    expect(selectFilmOffer(['person'], nodes, [edge('person', 'a'), edge('tube', 'a')])).toMatchObject({ pictures: ['person'], shots: {}, given: ['tube'] })
  })
})

describe('「带上」', () => {
  const store = () => useGenerationCanvasStore.getState()
  beforeEach(() => {
    clearHistory()
    store().restoreSnapshot({ nodes: [product('tube'), product('box'), shot('a', 1), shot('b', 2), shot('c', 3)], edges: [edge('tube', 'a'), edge('box', 'a'), edge('tube', 'b'), edge('box', 'b')], groups: [] })
  })
  afterEach(() => clearHistory())

  it('第 2 镜只挂了视频，表和确认条都指出缺图；带上只补图，撤回仍留视频', () => {
    const nodes = [product('tube'), clip, shot('a', 1), shot('b', 2)]
    const edges = [edge('tube', 'a'), edge('clip', 'b')]
    store().restoreSnapshot({ nodes, edges, groups: [] })
    const rows = () => selectRemadeShots('table', [], store().nodes, store().edges)
    expect(rows().map((item) => [item.number, item.bare])).toEqual([[1, false], [2, true]])
    const offer = selectFilmOffer(['b'], store().nodes, store().edges)!
    const [notice] = filmNotices(offer, asked(['b']), t, { locale: 'zh-CN', unit: 'credits' })
    expect(notice).toEqual({
      tone: 'danger', text: 'productLeftOut(count=1,shots=from(count=1,shots=2))',
      act: { label: 'carryProduct', targets: ['b'], sources: ['tube'] },
    })
    addPictureReferences(notice!.act!.targets, notice!.act!.sources)
    expect(rows()[1]?.references.map((ref) => ref.sourceNodeId).sort()).toEqual(['clip', 'tube'])
    expect(rows()[1]?.bare).toBe(false)
    store().undo()
    expect(rows()[1]?.references.map((ref) => ref.sourceNodeId)).toEqual(['clip'])
    expect(rows()[1]?.bare).toBe(true)
  })

  it('补的是别的镜都带着的那几张；补完那句红字就没了；一步撤回', () => {
    const before = selectFilmOffer(['c'], store().nodes, store().edges)!
    expect(before.bare).toEqual([{ nodeId: 'c', number: 3, open: true }])
    addPictureReferences(['c'], before.given)
    expect(store().edges.filter((item) => item.target === 'c').map((item) => item.source)).toEqual(['tube', 'box'])
    expect(selectFilmOffer(['c'], store().nodes, store().edges)!.bare).toEqual([])
    store().undo()
    expect(store().edges.filter((item) => item.target === 'c')).toEqual([])
  })
})
