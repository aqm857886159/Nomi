// R13 走查：空卡片按 Tab 填上这一镜写好的字、参考一起连 → 点 N 接着写 → 打「/帮写 …」改 → 发出去。
//
// 四件真实：dev Electron（隔离 profile）/ 真实键鼠（点卡、按 Tab、⌘Z、逐键打字、点 N、点发送）/
// 真实管线（分镜绑定、内置 APIMart 档案、prompt_refine 文本任务、出图请求都走产品那条，只把远端换成本机回环夹具）/
// 真实素材（resources/onboarding-demo 里的图）。零 key、零花费。
//
// 断言钉的是用户看得见的结果，和供应商那头真收到的那份：
//   · 什么都没选、焦点不在框里：按 Tab 还是在画布上打开「添加节点」；
//   · 空框里灰着这一镜写好的字，没按之前一个字都没写进去、一次模型都没调；
//   · 按一下 Tab 字填上、写到的「陈默」连上；⌘Z 一次全退，灰字还在；
//   · 指着 N 写约多少；点 N 才调一次文本模型，写出来的灰着，按 Tab 才进提示词；灰字没收时指着 N 写的是「重写」；
//   · 「/帮写 …」的要求不留在提示词里，也不发给出图；
//   · 发出去的那一份：字和框里一样，带着陈默那张图，恰好一笔。
//
// 用法：先 pnpm run build；node tests/ux/prompt-tab-write.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { clickOrFail, expect, expectAbsent, expectVisible, proveProbe } from './_assert.mjs'
import { waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'
import { canvasFitView, collapseAgentPanel, switchWorkspace, leaveProjectIfOpen } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR, FIXTURE_TEXT_MODEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { createRuntimeWalk, recorded } from './agent-runtime-walk-support.mjs'

const COMPOSER = '.generation-canvas-v2-node__composer'
const WORDS = '[data-board="write.words"]'
const COMMAND = '[data-prompt-command]'
const TEXT_TIMEOUT = stationTimeout({ operations: 4 })

/** 两种界面语言各一个项目：这一镜写好的字、N 接的字、改完的字。 */
const STORIES = {
  'zh-CN': { project: '按一下就写上', name: '陈默', shot: '深夜，陈默推开便利店的门。', more: '雨水从伞尖滴到地砖上。', ask: '换成黄昏', want: '黄昏，陈默推开便利店的门。雨水从伞尖滴到地砖上。' },
  en: { project: 'One tab to write', name: 'Chen Mo', shot: 'Late at night, Chen Mo opens the store door.', more: 'Rain drips from the umbrella onto the tiles.', ask: 'at dusk', want: 'At dusk, Chen Mo opens the store door. Rain drips from the umbrella onto the tiles.' },
}

const walk = await createRuntimeWalk('prompt-tab-write', { generationProvider: 'apimart', trustFixtureOrigin: true })

/** 夹具的文本模型本来没有单价：给它登记一份，主进程才报得出「约多少」。 */
function priceTextModel() {
  const file = path.join(walk.report.tempRoot, 'settings', 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'))
  const models = catalog.models.map((model) => (model.modelKey === FIXTURE_TEXT_MODEL
    ? { ...model, tokenPricing: { inputPerMTokUsd: 2.4, outputPerMTokUsd: 12, source: { url: 'https://example.com/pricing', checkedAt: '2026-12-23' } } } : model))
  fs.writeFileSync(file, JSON.stringify({ ...catalog, models }, null, 2))
}

/** 一份分镜、一张陈默定妆图、一张从这一镜落下来还没写字的卡。 */
function seed(locale) {
  const story = STORIES[locale]
  const id = `tab-write-${locale.toLowerCase()}`
  const root = path.join(walk.report.tempRoot, 'projects', id)
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true })
  fs.copyFileSync(path.resolve('resources/onboarding-demo/shot-1.jpg'), path.join(root, 'assets/chen.jpg'))
  const url = `nomi-local://asset/${id}/assets/chen.jpg`
  const model = { modelKey: FIXTURE_APIMART_MODEL, modelVendor: FIXTURE_APIMART_VENDOR }
  const plan = { title: story.project, anchors: [], shots: [{ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 3, anchorIds: [], prompt: story.shot, ...model }] }
  const nodes = [
    { id: 'chen', kind: 'image', categoryId: 'shots', title: story.name, prompt: '', position: { x: 0, y: 60 }, size: { width: 220, height: 124 }, status: 'success', result: { id: 'chen-r', type: 'image', url, thumbnailUrl: url, createdAt: 1 } },
    { id: 'shot', kind: 'image', categoryId: 'shots', title: '1', prompt: '', position: { x: 320, y: 0 }, size: { width: 340, height: 192 }, status: 'idle', meta: { ...model, storyboardDesignId: 'design', shotId: 'shot-1' } },
    // 最下面垫一张小卡：「适应视图」以后，镜头那张卡的框落在底部胶囊上方，点得到。
    { id: 'memo', kind: 'text', categoryId: 'shots', title: 'memo', prompt: 'memo', position: { x: 320, y: 620 }, size: { width: 220, height: 120 }, status: 'success', result: { id: 'memo-r', type: 'text', text: 'memo', createdAt: 1 } },
  ]
  const project = {
    id, name: story.project, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: root,
    payload: {
      workbenchDocuments: [{ id: 'doc-1', version: 1, title: story.project, updatedAt: 10, contentJson: { type: 'doc', content: [{ type: 'paragraph' }] } }],
      activeDocumentId: 'doc-1', timeline: null,
      generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [] },
      storyboardDesignsByDocumentId: { 'doc-1': [{ id: 'design', documentId: 'doc-1', title: story.project, plan, committed: true, status: 'committed', sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }] },
    },
  }
  for (const file of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(root, file), JSON.stringify(project, null, 2))
}

/** 框里真写进去的字：头像、灰字、键帽、标签都不算。 */
const written = (win) => win.locator(`[data-node-id="shot"] ${COMPOSER} [data-prompt-box] .ProseMirror`).evaluate((pm) => {
  const copy = pm.cloneNode(true)
  copy.querySelectorAll('.ProseMirror-widget, [data-asset-mention], [data-board="write.words"], [data-reference-tag], .ProseMirror-trailingBreak').forEach((part) => part.remove())
  return copy.textContent.replace(/\s+/g, ' ').trim()
})
const lines = (win) => win.locator('.react-flow__edge')

async function journey(win, locale) {
  const story = STORIES[locale]
  await leaveProjectIfOpen(win, `${locale}：回项目库`)
  await win.evaluate((value) => localStorage.setItem('nomi:locale:v1', value), locale)
  await win.reload({ waitUntil: 'domcontentloaded' })
  await win.locator('[data-project-card]', { hasText: story.project }).first().dblclick()
  await switchWorkspace(win, 'generation', `${locale}：切到生成`)
  await collapseAgentPanel(win)
  await canvasFitView(win, `${locale}：适应视图`)
  await waitForCanvasViewportSettled(win)

  // ① 什么都没选：Tab 归画布，打开「添加节点」。
  await win.locator('.react-flow__pane').first().click({ position: { x: 12, y: 12 } })
  await win.keyboard.press('Tab')
  await expectVisible(win.getByRole('menu').first(), `${locale}：什么都没选，按 Tab 打开「添加节点」`)
  await walk.snap(`${locale}-1-nothing-selected`)
  await win.keyboard.press('Escape')

  // ② 空卡片：灰着这一镜写好的字；没按之前什么都没写、没调模型。
  const asked = walk.fixture.requests.length
  await clickOrFail(win.locator('[data-node-id="shot"]'), `${locale}：点这一镜的卡`)
  const box = win.locator(`[data-node-id="shot"] ${COMPOSER} [data-prompt-box] .ProseMirror`)
  await clickOrFail(box, `${locale}：点进提示词框`)
  const words = box.locator(WORDS)
  await expect(words, `${locale}：空框里灰着这一镜写好的字`).toContainText(story.shot.slice(-6))
  const wordsProof = await proveProbe(words, `${locale}：灰字出现过`)
  expect(await written(win), `${locale}：没按之前，一个字都没写进去`).toBe('')
  await walk.snap(`${locale}-2-empty-card`)

  // ③ 按 Tab：字填上，陈默连上，框的高矮不变；⌘Z 一次全退，再按一次填回来。
  const tall = () => win.locator(`[data-node-id="shot"] ${COMPOSER}`).evaluate((element) => element.offsetHeight)
  const before = await tall()
  await win.keyboard.press('Tab')
  await expect.poll(() => written(win), { message: `${locale}：按 Tab 填上这一镜的字` }).toBe(story.shot)
  await expect(lines(win), `${locale}：写到的 ${story.name} 一起连上`).toHaveCount(1)
  const linesProof = await proveProbe(lines(win), `${locale}：线连上过`)
  expect(await tall(), `${locale}：框的高矮不变`).toBe(before)
  await walk.snap(`${locale}-3-filled`)
  await win.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => written(win), { message: `${locale}：⌘Z 一次，字退干净` }).toBe('')
  await expectAbsent(lines(win), { provenBy: linesProof, message: `${locale}：线也一起退` })
  await expectVisible(words, `${locale}：灰字还在，可以再按`)
  await walk.snap(`${locale}-4-undone`)
  await win.keyboard.press('Tab')
  await expect.poll(() => written(win), { message: `${locale}：再按一次又填上` }).toBe(story.shot)
  expect(walk.fixture.requests.length, `${locale}：到这里一次文本模型都没调`).toBe(asked)

  // ④ 点 N：这才调一次，写出来的灰着，按 Tab 才进提示词。
  const first = walk.fixture.expectText({ label: `${locale}：点 N 接着写`, match: (body) => flattenRequestText(body).includes('"""'), reply: { type: 'text', text: story.more } })
  const write = win.locator(`[data-node-id="shot"] [data-board="write.n"]`)
  const tip = win.locator('[role="tooltip"]').first()
  await write.hover()
  await expect(tip, `${locale}：指着 N 写这一下约多少`).toHaveText(new RegExp(`^${uiText(locale, 'generationCommon.optimizer.aria')} · .*0\\.\\d`))
  await walk.snap(`${locale}-5-press-costs`)
  expect(walk.fixture.requests.length, `${locale}：只是指着，没调模型`).toBe(asked)
  await clickOrFail(write, `${locale}：点 N`)
  await recorded(first.received, `${locale}：文本模型那头收到`, TEXT_TIMEOUT)
  await expect(words, `${locale}：写出来的灰着接在后面`).toContainText(story.more, { timeout: TEXT_TIMEOUT })
  expect(await written(win), `${locale}：没按 Tab，提示词没变`).toBe(story.shot)
  // 灰字还没收，再点就是重写、再花一次：先移开再指回来，气泡得这么写。
  await words.hover()
  await write.hover()
  await expect(tip, `${locale}：灰字没收时写的是「重写」`).toHaveText(new RegExp(`^${uiText(locale, 'generationCommon.optimizer.again')} · .*0\\.\\d`))
  await walk.snap(`${locale}-5-written-grey`)
  await win.keyboard.press('Tab')
  const both = locale === 'en' ? `${story.shot} ${story.more}` : story.shot + story.more
  await expect.poll(() => written(win), { message: `${locale}：按 Tab 收下` }).toBe(both)

  // ⑤ 「/帮写 …」：要求在同一个框里打，回车才跑，跑完不留在提示词里。
  await win.keyboard.type(locale === 'en' ? ` /write ${story.ask}` : `/帮写 ${story.ask}`)
  await expect(box.locator(COMMAND), `${locale}：整段蓝底`).toContainText(story.ask)
  await walk.snap(`${locale}-6-command`)
  const second = walk.fixture.expectText({ label: `${locale}：照要求改`, match: (body) => flattenRequestText(body).includes(story.ask), reply: { type: 'text', text: story.want.replace(story.name, `${story.name}⟦1⟧`) } })
  await win.keyboard.press('Enter')
  await recorded(second.received, `${locale}：文本模型那头收到要求`, TEXT_TIMEOUT)
  await expectVisible(box.locator('[data-rewrite-add]').first(), `${locale}：红删绿增`, TEXT_TIMEOUT)
  await walk.snap(`${locale}-7-diff`)
  await win.keyboard.press('Tab')
  await expect.poll(() => written(win), { message: `${locale}：按 Tab 收下改好的字` }).toBe(story.want)
  await expectAbsent(words, { provenBy: wordsProof, message: `${locale}：灰字收掉了` })
  await expect(lines(win), `${locale}：${story.name} 还连着`).toHaveCount(1)

  // ⑥ 发出去：一笔，字和框里一样，带着陈默那张图。
  const sent = walk.fixture.images.length
  const send = win.locator('[data-node-id="shot"] [data-bar-segment="generate"]').first()
  await bringButtonIntoReach(win, send, `${locale}：发送`)
  await send.click()
  const confirm = win.locator('[data-spend-confirm-dialog] [data-spend-confirm-action="confirm"]')
  if (await confirm.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 1 }) }).then(() => true).catch(() => false)) await confirm.click()
  await expect.poll(() => walk.fixture.images.length - sent, { message: `${locale}：供应商那头恰好收到一笔`, timeout: stationTimeout({ operations: 4 }) }).toBe(1)
  const body = walk.fixture.images.at(-1).body
  walk.report[locale] = { prompt: body.prompt, images: body.image_urls }
  expect(body.prompt, `${locale}：发出去的字里没有那句要求`).not.toContain('/')
  expect(body.prompt.replace(/\s+/g, ''), `${locale}：发出去的就是框里的字`).toContain(story.want.split(story.name)[1].replace(/\s+/g, ''))
  expect(body.image_urls?.length, `${locale}：带着 ${story.name} 那张图`).toBe(1)
  await expectVisible(win.locator('[data-node-id="shot"] img').first(), `${locale}：出好的图落在卡上`, stationTimeout({ turns: 1 }))
  await walk.snap(`${locale}-8-sent`)
}

let failure
try {
  priceTextModel()
  for (const locale of Object.keys(STORIES)) seed(locale)
  const { win } = await walk.start({ first: true })
  for (const locale of Object.keys(STORIES)) await journey(win, locale)
  console.log('\nprompt-tab-write 走查通过')
} catch (error) {
  failure = error
  console.error('prompt-tab-write 走查失败:', error instanceof Error ? error.stack ?? error.message : String(error))
} finally {
  await walk.finish(failure)
}
