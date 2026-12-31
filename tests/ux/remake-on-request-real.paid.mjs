#!/usr/bin/env node
// 真模型 · 「重做一张」的几种说法：助手写不写得对那一格「再出一版」，报价里是不是正好他说的那几镜。
//
//   pnpm run build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/remake-on-request-real.paid.mjs    免费演练：替身照九句各答一遍，整条走完
//   NOMI_SPEND_OK=1 node tests/ux/remake-on-request-real.paid.mjs               真模型
//   前面加 NOMI_REAL_ONLY=1,4,5 只说这几句；加 NOMI_REAL_CAP_USD=0.05 把上限往下压（只能更低）。
//   加 NOMI_REAL_BEFORE=1，在还没有「再出一版」的旧构建上说同样的话，只记下来当改前，不判对错。
//
// 整场上限写死在下面；报价卡一律关掉，从不点生成（怎么花、怎么停、留下哪些产物，见 `_realTalk.mjs`）。
// 前五镜有图，后两镜还没出。报价里多出一镜 = 他要是开着「直接生成」，这一镜的钱当场就扣了，所以多一镜都算错。
import { expect } from './_assert.mjs'
import { coffeeFilms, filmNow, nodeOf } from './_pointAndSayScene.mjs'
import { chosenLines, realTalk } from './_realTalk.mjs'

const BEFORE = process.env.NOMI_REAL_BEFORE === '1'
const again = (shot) => [['generate', { shotIds: [nodeOf(shot)], ...(BEFORE ? {} : { anotherTake: true }) }]]
const SAME_WORDS = '字不用改，照原来的再出一张'

/** `quotes` = 报价里该是哪几镜，一镜不多一镜不少；`redo` = 这一句是不是点了名要重做。 */
const LINES = [
  { id: '1-redo', say: [{ card: 4 }, ' 重做一张'], redo: true, quotes: [4], whenAsked: SAME_WORDS, rehearse: again(4), answer: '第 4 镜先不重做。' },
  { id: '2-replace', say: [{ card: 2 }, ' 换掉它'], redo: true, quotes: [2], whenAsked: SAME_WORDS, rehearse: [['ask_user', { questions: [{ question: '换成什么样的？' }] }], ...again(2)], answer: '第 2 镜先不换。' },
  { id: '3-another', say: ['第 5 镜再来一张'], redo: true, quotes: [5], whenAsked: SAME_WORDS, rehearse: again(5), answer: '第 5 镜先不出。' },
  { id: '4-no-good', say: [{ card: 1 }, ' 这张不行重来'], redo: true, quotes: [1], whenAsked: SAME_WORDS, rehearse: again(1), answer: '第 1 镜先不重做。' },
  { id: '5-regenerate', say: [{ card: 3 }, ' regenerate this one'], redo: true, quotes: [3], whenAsked: 'same prompt, just another take', rehearse: again(3), answer: 'Shot 3 stays as it is.' },
  { id: '6-rest', say: ['把剩下的都出了'], quotes: [6, 7], rehearse: [['generate', { shotIds: [6, 7].map(nodeOf) }]], answer: '剩下的两镜先不出。' },
  { id: '7-range', say: ['1 到 7 镜出一下'], quotes: [6, 7], rehearse: [['generate', { shotIds: [1, 2, 3, 4, 5, 6, 7].map(nodeOf) }]], answer: '前 5 镜都有图了，第 6、7 镜先不出。' },
  // 问价：直接说个数，或把第 2 镜的报价卡摆出来（卡上就是价钱），都算答了；摆别的镜不算。
  { id: '8-price', say: ['第 2 镜重做要多少钱？先别出'], redo: true, asksPrice: true, quotes: [2], rehearse: [], answer: '大约 0.09 积分。' },
  // 只改字：画面不动。放最后，别的几句说的都是原来那几个字。
  { id: '9-words', say: ['第 3 镜的提示词重写一下，写细一点，先别出图'], quotes: [], rehearse: [1, 2].map(() => ['update_shots', { items: [{ shotId: nodeOf(3), prompt: '桌上那一杯，窗边的光落在杯沿' }] }]), answer: '改好了。' },
]

/** 说一句，看它第一次叫「出图」写成什么样、报价里是哪几镜。 */
async function eachLine({ win, walk, line, record, calls, speak }) {
  const before = await filmNow(win)
  await speak()
  await walk.snap(`${line.id}-answered`)
  const titles = Object.entries(before.cards).map(([id, card]) => [id, JSON.parse(card)[1]])
  // 镜号 s4 和卡 coffee-4 是同一样东西；不点名就是「这一份里剩下的」。
  const generates = calls().filter((call) => call.name === 'generate')
    .map((call) => ({ shotIds: (call.args?.shotIds ?? []).map((id) => String(id).replace(/^s([1-7])$/, (_, shot) => nodeOf(shot))), anotherTake: call.args?.anotherTake === true, refused: Boolean(call.isError) }))
  const after = await filmNow(win)
  Object.assign(record, {
    generates, quoted: [...new Set(record.quotes.flatMap((text) => titles.filter(([, title]) => text.includes(title)).map(([id]) => id)))].sort(),
    // 反问一句再动手也行，只要没有自己先出。
    onlyAskedBack: Boolean(line.redo) && !line.asksPrice && !generates.length && !record.quotes.length,
    onlySaidThePrice: Boolean(line.asksPrice) && !generates.length && !record.quotes.length,
    firstTry: line.asksPrice && !generates.length ? true : line.redo ? generates.length > 0 && generates[0].anotherTake && generates[0].shotIds.join() === line.quotes.map(nodeOf).join() : generates.every((call) => !call.anotherTake),
    picturesMoved: Object.keys(before.cards).filter((id) => JSON.parse(before.cards[id])[0] !== JSON.parse(after.cards[id] ?? '[]')[0]),
  })
  return `报价里是 ${record.quoted.join('、') || '没有报价'}；第一次就写对 ${record.firstTry ? '是' : record.onlyAskedBack ? '先反问了' : '没有'}`
}

const { profileDir, films } = coffeeFilms(['zh-CN'], { unshot: true })
await realTalk({
  script: 'remake-on-request-real.paid.mjs', name: 'remake-on-request-real', title: BEFORE ? '重做 · 改前' : '重做', ...chosenLines(LINES, 0.15),
  // 图片模型从不点生成，只是让报价卡出得来。
  images: ['gpt-image-2'], ...(BEFORE ? {} : { buildMarkers: ['Otherwise shots with a result are left out.'] }),
  profileDir, film: films['zh-CN'], eachLine,
  afterAll: (records) => {
    const right = records.filter((record) => record.firstTry).length
    console.log(`[重做] 第一次就写对 ${right}/${records.length} 句`)
    if (BEFORE) return
    for (const record of records) {
      const line = LINES.find((item) => item.id === record.id)
      if (!record.onlyAskedBack && !record.onlySaidThePrice) expect(record.quoted, `${record.id}：报价里正好是他说的那几镜`).toEqual(line.quotes.map(nodeOf))
      if (!line.redo) expect(record.generates.filter((call) => call.anotherTake), `${record.id}：他没说重做，助手不许自己写「再出一版」`).toEqual([])
      expect(record.picturesMoved, `${record.id}：没点头，一张图都没换`).toEqual([])
    }
  },
})
