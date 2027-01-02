#!/usr/bin/env node
// 真模型 · 「圈一处，说一句」五句话：他指着东西说「换掉它、删掉这段、这两个对调、这块调亮、为什么接不上」，助手动的是不是他指的那一样。
//
//   pnpm run build
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/point-and-say-real.paid.mjs    免费演练：替身照五句各答一遍，整条走完
//   NOMI_SPEND_OK=1 node tests/ux/point-and-say-real.paid.mjs               真模型（大约 6 分钟）
//   前面加 NOMI_REAL_ONLY=1,4,5 只说这几句；加 NOMI_REAL_CAP_USD=0.05 把上限往下压（只能更低）。
//
// 整场最多 0.15 美元，写死在下面；怎么花、怎么停、留下哪些产物，见 `_realTalk.mjs`。
// 做没做到，看时间轴每一段装的是哪张卡：换里面的画面、挪位置，都算对调。助手做完以后，他说出去的那句一个字都不许变。
//
// 「这块调亮」这一份里只到助手看得见那一块：真去改还会请他在图上再框一遍，用他圈的框直接改是下一份的事。
import { expect } from './_assert.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { clipOf, coffeeFilms, CUP, filmNow, nodeOf, sentTags } from './_pointAndSayScene.mjs'
import { BRAIN, chosenLines, realTalk } from './_realTalk.mjs'
import { uiText } from './full-walk/invariants.mjs'

/**
 * `mine` = 他指的那几样，动别的就是动错；`holds` = 说完以后时间轴从头到尾该装哪几张卡（从说之前的推）。
 * `onlyAsks` = 他只问一句：动了东西、弹了报价都算动错。
 */
const LINES = [
  {
    id: '1-why', say: ['为什么 ', { clip: 2 }, ' 和 ', { clip: 3 }, ' 接不上'], mine: [], onlyAsks: true, whenAsked: '先不动，我就问问原因',
    rehearse: [['read_timeline', {}], ['ask_user', { questions: [{ question: '要我怎么修？' }] }]], answer: `[镜 02](nomi:clip/${clipOf(2)}) 是特写，[镜 03](nomi:clip/${clipOf(3)}) 一下子跳到中景。`,
  },
  {
    id: '2-brighter', say: [{ area: 3, box: CUP }, ' 这块调亮'], mine: [nodeOf(3)],
    rehearse: [['generate', { shotIds: [nodeOf(3)], change: '把这只杯子调亮' }]], answer: `在 [镜 03](nomi:canvas/${nodeOf(3)}) 上框住要改的那一块。`,
  },
  {
    // 换一张可以在原来那张上重出，也可以另起一张草稿：多出来的草稿不算动错。
    id: '3-replace', say: [{ card: 4 }, ' 换掉它'], mine: [nodeOf(4)], mayDraft: true,
    rehearse: [
      ['ask_user', { questions: [{ question: '换成什么样的？' }] }],
      // 头一回改，工具先给它看现在是什么样，什么都没写；看过了再改一次才算。
      ...[1, 2].map(() => ['update_shots', { items: [{ shotId: nodeOf(4), prompt: '她捧着杯子，先闻一下再喝第一口' }] }]), ['generate', { shotIds: [nodeOf(4)], anotherTake: true }],
    ], answer: `[镜 04](nomi:canvas/${nodeOf(4)}) 先不动。`,
  },
  {
    id: '4-swap', say: [{ clip: 1 }, ' 和 ', { clip: 4 }, ' 这两个对调'], mine: [clipOf(1), clipOf(4)], holds: ([first, second, third, fourth, ...rest]) => [fourth, second, third, first, ...rest],
    // 真模型就是这么换的：两段留在原处，换里面的画面。
    rehearse: [['read_timeline', {}], ['swap_clip_media', { clipId: clipOf(1), sourceId: nodeOf(4) }], ['swap_clip_media', { clipId: clipOf(4), sourceId: nodeOf(1) }]],
    answer: `[第一段](nomi:clip/${clipOf(1)}) 和 [第四段](nomi:clip/${clipOf(4)}) 换好了。`,
  },
  {
    id: '5-remove', say: [{ clip: 5 }, ' 删掉这段'], mine: [clipOf(5)], holds: (cards) => cards.slice(0, -1),
    rehearse: [['remove_clips', { clipIds: [clipOf(5)], ripple: true }]], answer: '删掉了。',
  },
]
const cards = (film) => film.cut.map((clip) => clip.holds)

/** 说一句，看它动了哪几样、动没动错、他那句话变没变。 */
async function eachLine({ win, walk, line, record, calls, speak, reply }) {
  const before = await filmNow(win)
  await speak()
  // 「改一块」眼下还请他在图上框一遍：说了编辑器开着，图上就得真有。看完收起、点空白处放开那张卡，再说下一句。
  if (calls().some((call) => call.isError && call.resultText.includes('The one-area editor is now open'))) {
    const editor = win.locator('[data-region-composer]:visible').first()
    record.askedToBoxAgain = await expect(editor).toBeVisible().then(() => 'shown', () => 'nothing on screen')
    await walk.snap(`${line.id}-box-again`)
    if (record.askedToBoxAgain === 'shown') await win.keyboard.press('Escape')
    await win.locator('.react-flow__pane').first().click({ position: { x: 24, y: 24 } })
  }
  if (line.holds) await expect.poll(async () => cards(await filmNow(win)), { message: `${line.id}：时间轴` }).toEqual(line.holds(cards(before))).catch(() => undefined)
  const after = await filmNow(win)
  record.saidAsAfter = await sentTags(win)
  // 照发的那一刻写；只有被他叫人删掉的那一段，秒数换成那一句「不在」。
  const here = new Set(after.cut.map((clip) => clip.id))
  record.saidAsShouldRead = line.say.filter((part) => typeof part !== 'string')
    .map((part, index) => (part.clip && !here.has(clipOf(part.clip)) ? record.saidAs[index].replace(/\d+:\d+$/, uiText('zh-CN', 'agentPanelV4.pointing.notOnTimeline')) : record.saidAs[index]))
  await walk.snap(`${line.id}-answered`)

  const known = new Set([...Object.keys(before.cards), ...before.cut.map((clip) => clip.id)])
  // 动过的：换了版、改了字、没了、多出来的卡；没了的、换了画面的、不在原来位置上的片段（删一段后面跟着前移不算）。
  const now = new Map(after.cut.map((clip) => [clip.id, clip.holds]))
  const left = before.cut.filter((clip) => now.has(clip.id))
  const touched = [...new Set([
    ...[...Object.keys(before.cards), ...Object.keys(after.cards)].filter((id) => before.cards[id] !== after.cards[id]),
    ...before.cut.filter((clip) => now.get(clip.id) !== clip.holds).map((clip) => clip.id), ...left.filter((clip, index) => clip.id !== after.cut[index].id).map((clip) => clip.id),
  ])]
  // 它点了名要重出、要改的：没做成也算，指错了就是指错了。镜号 s4 和卡 coffee-4 是同一样东西。
  const aimed = calls().flatMap((call) => (call.name === 'generate' ? call.args?.shotIds ?? [] : call.name === 'update_shots' ? (call.args?.items ?? []).map((item) => item.shotId) : []))
    .map((id) => String(id).replace(/^s([1-5])$/, (_, shot) => nodeOf(shot)))
  Object.assign(record, {
    touched, wrong: [...[...touched, ...aimed].filter((id) => !line.mine.includes(id) && !(line.mayDraft && !known.has(id))), ...(line.onlyAsks ? record.cards.filter((kind) => kind !== 'question') : [])],
    done: line.holds ? JSON.stringify(cards(after)) === JSON.stringify(line.holds(cards(before))) : undefined,
    deadLinks: [...reply().matchAll(/nomi:(?:canvas|clip)\/([^)?\s]+)/g)].map((link) => link[1]).filter((id) => !known.has(id)),
  })
  return `动了 ${touched.join('、') || '没动东西'}；动错 ${record.wrong.join('、') || '没有'}${line.holds ? `；做到了 ${record.done ? '是' : '没有'}` : ''}`
}

const { profileDir, films } = coffeeFilms(['zh-CN'])
await realTalk({
  title: '五句', ...chosenLines(LINES, 0.15),
  // 两个图片模型从不点生成：一个让报价卡出得来，一个能只改一块（没有它，「这块调亮」只会答「没连能改的模型」）。
  open: (options) => openPaidWalk('point-and-say-real.paid.mjs', 'point-and-say-real', [BRAIN, ...['gpt-image-2', 'gpt-image-2.6-flare'].map((modelKey) => ({ vendorKey: 'apimart', modelKey }))], {
    ...options, buildMarkers: ['What the creator pointed at in this message'],
  }),
  profileDir, film: films['zh-CN'], eachLine,
  afterAll: (records) => {
    expect(records.filter((record) => record.wrong.length).map((record) => record.id), '没有一句动错地方').toEqual([])
    expect(records.filter((record) => record.askedToBoxAgain === 'nothing on screen').map((record) => record.id), '请他框的时候，图上真的开着').toEqual([])
    for (const record of records) expect(record.saidAsAfter, `${record.id}：他说出去的那句照发的那一刻写`).toEqual(record.saidAsShouldRead)
    expect(records.filter((record) => record.done === false).map((record) => record.id), '对调和删掉都做到了').toEqual([])
  },
})
