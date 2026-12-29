import { describe, expect, it } from 'vitest'
import {
  approvedRequestProblem, awaitedFrameOf, awaitedFrameToken, awaitedMediaToken, awaitedWordsToken, fillApprovedRequest, matchApprovedRequest,
  type ApprovableRequest, type ApprovedRequest,
} from './approvedRequest'

const picture = awaitedMediaToken('img:1 a', 'image')
const words = awaitedWordsToken('txt-1')
const landed = 'nomi-local://asset/p1/assets/a.png'

const video = (url: string, prompt: string, ratio = '16:9'): ApprovableRequest => ({
  kind: 'image_to_video', prompt,
  extras: { resolution: '480p', aspect_ratio: ratio, archetypeInput: { image_urls: [url] }, activeAssetUrls: [url], gone: undefined },
})
const approved: ApprovedRequest = {
  requests: [video(picture, `开场\n\n${words}`), video(picture, `开场\n\n${words}`, '9:16')],
  awaits: [{ token: picture, from: 'img:1 a', gives: 'media' }, { token: words, from: 'txt-1', gives: 'words' }],
}

it('尾帧的占位跟着那段视频走；真视频没有占位', () => {
  expect(awaitedFrameOf(awaitedMediaToken('v 1', 'video'))).toBe(awaitedFrameToken('v 1'))
  expect(awaitedFrameOf('nomi-local://asset/p1/assets/a.mp4')).toBeNull()
})

describe('点头的那一份：轮到时只许把声明过的占位换成产物', () => {
  it('只有占位换了：认得出，填回去逐字节就是要发的那一份', () => {
    const actual = video(landed, '开场\n\n雨下得很大。\n她没有伞。')
    const fill = matchApprovedRequest(approved, actual)
    expect(fill).toEqual({ request: 0, values: { [picture]: landed, [words]: '雨下得很大。\n她没有伞。' } })
    expect(fillApprovedRequest(approved, fill!, () => true)).toEqual(JSON.parse(JSON.stringify(actual)))
  })

  it('画幅跟着上一步的图走：落在点头的另一份里也认', () => {
    expect(matchApprovedRequest(approved, video(landed, '开场\n\n雨。', '9:16'))?.request).toBe(1)
  })

  it.each([
    ['画幅不在点头的几份里', video(landed, '开场\n\n雨。', '1:1')],
    ['参考图的连线断了', { ...video(landed, '开场\n\n雨。'), extras: { resolution: '480p', aspect_ratio: '16:9' } }],
    ['自己写的那半句变了，读不出上一步写的是哪一段', video(landed, '收尾\n\n雨。')],
    ['同一个占位两处填得不一样', { ...video(landed, '开场\n\n雨。'), extras: { ...video(landed, '').extras, archetypeInput: { image_urls: ['nomi-local://asset/p1/assets/b.png'] }, first: landed } }],
  ])('%s：读不出来，不发', (label, actual) => {
    const twice: ApprovedRequest = { ...approved, requests: approved.requests.map((request) => ({ ...request, extras: { ...request.extras, first: picture } })) as never }
    expect(matchApprovedRequest(label.startsWith('同一个') ? twice : approved, actual)).toBeNull()
  })

  it('别处多了、变了：交上来的只有占位的值，发出去的仍是点头的那一份', () => {
    const now = { ...video(landed, '开场\n\n雨。'), extras: { ...video(landed, '').extras, resolution: '720p', refSnapshot: { 'img:1 a': 'r1' }, imageWidth: 1024 } }
    const fill = matchApprovedRequest(approved, now)
    expect(fill).toEqual({ request: 0, values: { [picture]: landed, [words]: '雨。' } })
    expect(fillApprovedRequest(approved, fill!, () => true)).toEqual(JSON.parse(JSON.stringify(video(landed, '开场\n\n雨。'))))
  })

  it('两段字紧挨着：切在哪都行，填回去还是同一份', () => {
    const second = awaitedWordsToken('txt-2')
    const two: ApprovedRequest = {
      requests: [{ kind: 'text_to_image', prompt: `${words}${second}` }],
      awaits: [{ token: words, from: 'txt-1', gives: 'words' }, { token: second, from: 'txt-2', gives: 'words' }],
    }
    const fill = matchApprovedRequest(two, { kind: 'text_to_image', prompt: 'ab' })
    expect(Object.values(fill!.values).join('')).toBe('ab')
  })

  it('写出来的字里又有占位的样子：原样是他写的字，不再换第二遍', () => {
    const actual = video(landed, `开场\n\n${picture}`)
    const fill = matchApprovedRequest(approved, actual)
    expect(fillApprovedRequest(approved, fill!, () => true).prompt).toBe(`开场\n\n${picture}`)
  })
})

describe('主进程填的时候', () => {
  const good = { [picture]: landed, [words]: '雨' }
  it.each([
    ['没有这一份模板', { request: 5, values: good }],
    ['少填一个', { request: 0, values: { [picture]: landed } }],
    ['多填一个没声明的', { request: 0, values: { ...good, resolution: '720p' } }],
    ['填空的', { request: 0, values: { ...good, [words]: '  ' } }],
  ])('%s：抛，不发', (_label, fill) => {
    expect(() => fillApprovedRequest(approved, fill, () => true)).toThrow()
  })

  it('填的不是那一步的产物：抛，不发', () => {
    expect(() => fillApprovedRequest(approved, { request: 0, values: good }, (slot, value) => slot.gives !== 'media' || value.startsWith('nomi-local://asset/p2/'))).toThrow(/img:1 a/)
  })
})

describe('点头的那一份自己站不站得住', () => {
  it('声明齐全的过；没声明的占位、声明了没用的、一份都没有的不过', () => {
    expect(approvedRequestProblem(approved)).toBeNull()
    expect(approvedRequestProblem({ ...approved, awaits: approved.awaits.slice(0, 1) })).toBe('undeclared placeholder')
    expect(approvedRequestProblem({ requests: [video(awaitedFrameToken('v'), '雨')], awaits: [] })).toBe('undeclared placeholder')
    expect(approvedRequestProblem({ requests: [video(landed, '雨')], awaits: approved.awaits })).toBe('unused placeholder')
    expect(approvedRequestProblem({ requests: [] as never, awaits: [] })).toBe('no request')
  })
})
