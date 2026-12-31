#!/usr/bin/env node
// 真模型 · 新装、没挑过助手的人：用软件默认那个助手，先看画布、再改一镜的字，两步都要真做成。
//
//   NOMI_PAID_REHEARSAL=no-key node tests/ux/default-assistant-real.paid.mjs    免费演练：替身照着答一遍，整条走完
//   NOMI_SPEND_OK=1 node tests/ux/default-assistant-real.paid.mjs               真模型
//   两条前面都能加 NOMI_REAL_PICK=1：没有环境变量里的钥匙时用。钥匙和模型行从真实资料里一起拷进隔离副本，那就不是新装的样子了，
//   所以由走查点选同一个型号，报告写明「点选的，不是默认」。它答的只是真接口接不接第二步；默认是谁，看不带它的那一趟。
//   两条后面都能加 --packaged <Nomi.app 的绝对路径>/Contents/MacOS/Nomi，在装好的包里走；不加就跑仓里构建的。
//
// 为什么要它：供应商退回「第二步」的请求（上一步的工具结果带回去那一次），只有真接口才看得出来，免费走查里替身什么都收。
// 换默认助手、供应商改接口以后跑一次。整场上限写死在下面；报价卡一律关掉，从不点生成（怎么花、怎么停，见 `_realTalk.mjs`）。
//
// 怎么算过只看做成没有，不看助手说了什么：至少两步用了工具，分在两次回话里、都成功；盘上第 2 镜的字真变了，别的一个字没动。
// 看没看画布单独印出来：它要是从随身带的画布概况里已经知道有哪几镜，直接动手改也算，第二步照样走通了。
import fs from 'node:fs'
import path from 'node:path'

import { expect } from './_assert.mjs'
import { DEFAULT_PAID_BRAIN, openPaidWalk } from './_paidRun.mjs'
import { coffeeFilms, filmNow, nodeOf } from './_pointAndSayScene.mjs'
import { chosenLines, realTalk } from './_realTalk.mjs'

/** 只在他那句话里出现，别处都没有：盘上有它，就是照他说的改了。 */
const ASKED = '蓝色雨伞'
const REWRITE = { items: [{ shotId: nodeOf(2), prompt: `咖啡慢慢流下来，杯子旁边放一把${ASKED}` }] }
const LINES = [{
  id: '1-look-then-rewrite',
  say: [`先看看画布上有哪几镜，再把第 2 镜的提示词改成：咖啡慢慢流下来，杯子旁边放一把${ASKED}。只改字，先别出图`],
  whenAsked: '就按我说的改',
  // 头一回改，工具先给它看现在是什么样，什么都没写；看过了再改一次才算。
  rehearse: [['look_at_canvas', {}], ['update_shots', REWRITE], ['update_shots', REWRITE]], answer: '第 2 镜的字改好了。',
}]

const PICKED = process.env.NOMI_REAL_PICK === '1'

/** 盘上每一镜现在的字。 */
const promptsOnDisk = (root) => Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, '.nomi', 'project.json'), 'utf8')).payload.generationCanvas.nodes.map((node) => [node.id, node.prompt]))

async function eachLine({ win, walk, line, record, calls, root, speak }) {
  if (PICKED) {
    const picked = JSON.parse(await win.evaluate(() => localStorage.getItem('nomi.assistantModel')))
    expect(picked, '点选的就是这个型号').toMatchObject(DEFAULT_PAID_BRAIN)
    walk.report.assistant = { how: '点选的，不是默认', picked }
  }
  const before = { prompts: promptsOnDisk(root), film: await filmNow(win) }
  await speak()
  await walk.snap(`${line.id}-answered`)
  await expect.poll(() => promptsOnDisk(root)[nodeOf(2)], { message: '第 2 镜的字写进项目了' }).toContain(ASKED).catch(() => undefined)
  const after = { prompts: promptsOnDisk(root), film: await filmNow(win) }
  const worked = calls().filter((call) => call.hasResult && !call.isError)
  Object.assign(record, {
    looked: worked.some((call) => call.name === 'look_at_canvas'),
    steps: new Set(worked.map((call) => call.assistantMessage)).size,
    rewrote: worked.some((call) => call.name === 'update_shots') && after.prompts[nodeOf(2)].includes(ASKED),
    changed: [...new Set([...Object.keys(before.prompts), ...Object.keys(after.prompts)])].filter((id) => before.prompts[id] !== after.prompts[id]),
    cutMoved: JSON.stringify(before.film.cut) !== JSON.stringify(after.film.cut),
  })
  return `用工具做成 ${record.steps} 步；看了画布 ${record.looked ? '是' : '没有'}；第 2 镜改成了 ${record.rewrote ? '是' : '没有'}；盘上变了 ${record.changed.join('、') || '没有'}`
}

const { profileDir, films } = coffeeFilms(['zh-CN'])
await realTalk({
  title: PICKED ? '点选的助手，不是默认' : '默认助手', ...chosenLines(LINES, 0.25), brain: DEFAULT_PAID_BRAIN, untouched: !PICKED,
  open: (options) => openPaidWalk('default-assistant-real.paid.mjs', 'default-assistant-real', [DEFAULT_PAID_BRAIN], options),
  profileDir, film: films['zh-CN'], eachLine,
  afterAll: ([record]) => {
    expect(record.steps, '至少两步用了工具，都成功').toBeGreaterThanOrEqual(2)
    expect(record.rewrote, '第 2 镜的字真改进了项目').toBe(true)
    expect(record.changed, '只有第 2 镜的字变了').toEqual([nodeOf(2)])
    expect(record.cutMoved, '时间轴没动').toBe(false)
    expect(record.quotes, '说了先别出图，就不该摆报价').toEqual([])
    // 每一步的结果都要带回去再问一次；供应商退回的就是带着工具结果的那几次。
    expect(record.asked, '问大脑至少三次').toBeGreaterThanOrEqual(3)
  },
})
