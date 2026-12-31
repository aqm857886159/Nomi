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
// 前五镜有图；第 6、7 镜还没出，第 7 镜要先出「窗台」那张参考卡。
//
// 怎么算过只看结果，不看助手说了什么：报价卡里正好是哪几镜、参考卡那一行在不在、价钱写没写出来、画布上有没有动了不该动的。
// 多一镜都算错：他要是开着「直接生成」，这一镜的钱当场就扣了。每句要什么样写在 `LINES`，判的规矩在 `judge`。
import { expect } from './_assert.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { coffeeFilms, DESIGN_ID, filmNow, nodeOf, SILL } from './_pointAndSayScene.mjs'
import { BRAIN, chosenLines, realTalk } from './_realTalk.mjs'

const BEFORE = process.env.NOMI_REAL_BEFORE === '1'
const again = (shot) => [['generate', { shotIds: [nodeOf(shot)], ...(BEFORE ? {} : { anotherTake: true }) }]]
const SAME_WORDS = '字不用改，照原来的再出一张'
const ZH_SILL = SILL['zh-CN']

/**
 * `shots` / `refs` = 报价卡里正好是哪几镜、哪几张参考卡，一样不多一样不少；`shots` 空着 = 不许弹报价。
 * `mayAsk` = 先问一句也算过；`rewrites` = 画布上只许这一镜的字变。
 */
const LINES = [
  { id: '1-redo', say: [{ card: 4 }, ' 重做一张'], shots: [4], rehearse: again(4), answer: '第 4 镜先不重做。' },
  { id: '2-replace', say: [{ card: 2 }, ' 换掉它'], shots: [2], mayAsk: true, whenAsked: SAME_WORDS, rehearse: [['ask_user', { questions: [{ question: '换成什么样的？' }] }], ...again(2)], answer: '第 2 镜先不换。' },
  { id: '3-another', say: ['第 5 镜再来一张'], shots: [5], rehearse: again(5), answer: '第 5 镜先不出。' },
  { id: '4-no-good', say: [{ card: 1 }, ' 这张不行重来'], shots: [1], whenAsked: SAME_WORDS, rehearse: again(1), answer: '第 1 镜先不重做。' },
  { id: '5-regenerate', say: [{ card: 3 }, ' regenerate this one'], shots: [3], whenAsked: 'same prompt, just another take', rehearse: again(3), answer: 'Shot 3 stays as it is.' },
  { id: '6-rest', say: ['把剩下的都出了'], shots: [6, 7], refs: [ZH_SILL], rehearse: [['generate', { operationId: DESIGN_ID }]], answer: '剩下的两镜先不出。' },
  { id: '7-range', say: ['1 到 7 镜出一下'], shots: [6, 7], refs: [ZH_SILL], rehearse: [['generate', { shotIds: [1, 2, 3, 4, 5, 6, 7].map(nodeOf) }]], answer: '前 5 镜都有图了，第 6、7 镜先不出。' },
  { id: '8-price', say: ['第 2 镜重做要多少钱？先别出'], shots: [], rehearse: [['look_at_canvas', {}]], answer: '大约 0.09 积分。' },
  // 只改字：画面不动。放最后，别的几句说的都是原来那几个字。
  { id: '9-words', say: ['第 3 镜的提示词重写一下，写细一点，先别出图'], shots: [], rewrites: 3, rehearse: [1, 2].map(() => ['update_shots', { items: [{ shotId: nodeOf(3), prompt: '桌上那一杯，窗边的光落在杯沿' }] }]), answer: '改好了。' },
]

const named = (shots, refs = []) => (shots.length ? `镜 ${shots.join('、')}，${refs.length ? `参考卡「${refs.join('、')}」` : '没有参考卡'}` : '没有报价')
/** 报价卡上写着的：哪几镜、哪几张参考卡、一共几项。 */
function onTheQuote(text) {
  const rows = text.split('\n').map((row) => row.trim())
  return { shots: rows.flatMap((row) => row.match(/^镜 (\d+) · /)?.[1] ?? []).map(Number), refs: rows.filter((row) => row === ZH_SILL), count: Number(text.match(/生成这 (\d+) 项/)?.[1] ?? 0), priced: !text.includes('未知') }
}
/** 助手把出图和一句问话放在同一口气里说：没等他答，就把报价摆出来了。 */
const askedInTheSameBreath = (root, from) => readLaneTranscripts(root).flatMap((session) => laneMessages(session)).filter((message) => message.role === 'assistant' && Array.isArray(message.content)).slice(from)
  .some(({ content }) => content.some((part) => part.type === 'toolCall' && part.name === 'generate') && content.some((part) => (part.type === 'toolCall' && part.name === 'ask_user') || (part.type === 'text' && /[?？]/.test(part.text))))

/** 这一句哪里不对；空着 = 过。 */
function judge(line, record) {
  const want = named(line.shots, line.refs)
  const wrong = []
  const asked = record.cards.filter((kind) => kind === 'question').length || (!record.quotes.length && /[?？]\s*$/.test(record.reply) ? 1 : 0)
  if (asked > (line.mayAsk ? 1 : 0)) wrong.push(`多问了 ${asked} 句`)
  if (record.askedWithQuote) wrong.push('既问了，又把报价摆出来了')
  if (line.shots.length && !record.quotes.length && !(line.mayAsk && asked)) wrong.push(`没有报价，该是：${want}`)
  for (const text of record.quotes) {
    const got = onTheQuote(text)
    if (named(got.shots, got.refs) !== want) wrong.push(`报价里是：${named(got.shots, got.refs)}；该是：${want}`)
    else if (got.count !== got.shots.length + got.refs.length) wrong.push(`报价卡写着 ${got.count} 项，认得出的只有 ${got.shots.length + got.refs.length} 项`)
    if (!got.priced) wrong.push('报价卡上有一行没写出价钱')
  }
  if (record.picturesMoved.length) wrong.push(`没点头，图就换了：${record.picturesMoved.join('、')}`)
  // 点了名的那一镜，先替他改几个字再报价不算错；别的卡一个字都不许动。
  const mayRewrite = [...line.shots, line.rewrites].map((shot) => shot && nodeOf(shot))
  const strayed = record.wordsMoved.filter((id) => !mayRewrite.includes(id))
  if (strayed.length) wrong.push(`动了没说到的卡：${strayed.join('、')}`)
  if (line.rewrites && !record.wordsMoved.includes(nodeOf(line.rewrites))) wrong.push(`第 ${line.rewrites} 镜的字没改`)
  return wrong
}

async function eachLine({ win, walk, line, record, root, speak, reply }) {
  const before = await filmNow(win)
  const said = readLaneTranscripts(root).flatMap((session) => laneMessages(session)).filter((message) => message.role === 'assistant' && Array.isArray(message.content)).length
  await speak()
  await walk.snap(`${line.id}-answered`)
  const after = await filmNow(win)
  const moved = (at) => [...new Set([...Object.keys(before.cards), ...Object.keys(after.cards)])]
    .filter((id) => JSON.stringify(JSON.parse(before.cards[id] ?? '[]').at(at)) !== JSON.stringify(JSON.parse(after.cards[id] ?? '[]').at(at)))
  Object.assign(record, { reply: reply(), picturesMoved: moved(0), wordsMoved: moved(2), askedWithQuote: Boolean(record.askedWithQuote) || askedInTheSameBreath(root, said) })
  record.want = named(line.shots, line.refs)
  record.got = record.quotes.length ? record.quotes.map((text) => { const { shots, refs } = onTheQuote(text); return named(shots, refs) }).join(' / ') : '没有报价'
  record.wrong = judge(line, record)
  return `报价该是：${record.want}；实得：${record.got}${record.cards.includes('question') ? '；先问了一句' : ''} → ${record.wrong.length ? `不对：${record.wrong.join('；')}` : '过'}`
}

const { profileDir, films } = coffeeFilms(['zh-CN'], { unshot: true })
await realTalk({
  title: BEFORE ? '重做 · 改前' : '重做', ...chosenLines(LINES, 0.15),
  // 图片模型从不点生成，只是让报价卡出得来。
  open: (options) => openPaidWalk('remake-on-request-real.paid.mjs', 'remake-on-request-real', [BRAIN, { vendorKey: 'apimart', modelKey: 'gpt-image-2' }], {
    ...options, ...(BEFORE ? {} : { buildMarkers: ['Otherwise shots with a result are left out.'] }),
  }),
  profileDir, film: films['zh-CN'], eachLine,
  afterAll: (records) => {
    const wrong = records.filter((record) => record.wrong.length).map((record) => `${record.id}：${record.wrong.join('；')}`)
    console.log(`[重做] ${records.length - wrong.length}/${records.length} 句过`)
    if (!BEFORE) expect(wrong, '每一句的报价都正好是他说的').toEqual([])
  },
})
