#!/usr/bin/env node
// 「改一块」· 对助手说的那条路（图上自己框的那条在 edit-one-area.walk.mjs）。
//
// 真人任务：
//   ① 图上框好一块，对助手说「把这儿改成红的」→ 助手读得到框 → 对话栏出现那一格，图没变、没花钱 → 点「生成」→
//      发出去的请求带着那一块，原位多一版，助手读到「已经发出」。
//   ② 新的一版还没框，对助手说「再把鞋改成白的」→ 不替他猜一块、不花钱：图上停在「改一块」，那句话已经填好，等他拖。
//
// 只有供应商是 loopback 夹具（零额度）；模型的话由夹具按剧本回，SDK、主进程、窗口、落盘全是真的。
// Run: pnpm run build && node tests/ux/edit-one-area-agent.walk.mjs
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, INTERVENTION_CONFIRM, createRuntimeWalk, hasToolResult, openCanvas, recorded, sendCanvas, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { selectOrAddCanvasNode, selectedNodeComposer } from './_shell.mjs'
import { armCanvasBridges } from './_spendCardWalk.mjs'

const LONG = stationTimeout({ operations: 6 })
const DRAG = { x: 0.3, y: 0.35, width: 0.35, height: 0.3 }
const walk = await createRuntimeWalk('edit-one-area-agent', { generationProvider: 'apimart', trustFixtureOrigin: true })
let failure
try {
  const { win } = await walk.start({ first: true })
  await armCanvasBridges(win)
  await walk.newProject()
  await openCanvas(win)
  await selectOrAddCanvasNode(win, 'image', '加一张图片卡')
  const composer = selectedNodeComposer(win)
  const nodeId = await composer.evaluate((element) => element.closest('.react-flow__node')?.getAttribute('data-id') ?? '')
  const node = () => win.evaluate((id) => {
    const found = window.__nomiCanvasStore.getState().nodes.find((item) => item.id === id)
    return { status: found?.status, main: found?.result?.id ?? '', versions: found?.history?.length ?? 0 }
  }, nodeId)
  await composer.locator('[data-prompt-box] .ProseMirror').first().fill('雨夜街口，一个女人撑着伞')
  await clickOrFail(composer.locator('button[data-bar-segment="generate"]').first(), '出第一张')
  await expect.poll(async () => (await node()).status, { message: '第一张图落在卡上', timeout: LONG }).toBe('success')
  const first = await node()

  // ① 框一块，回到对话里说。
  const card = win.locator(`.react-flow__node[data-id="${nodeId}"]`).first()
  await clickOrFail(win.locator('[data-toolbar-action-menu="refine"]:visible').first(), '改图 ▾')
  await clickOrFail(win.locator('[data-toolbar-action="region-edit"]:visible').first(), '改一块')
  const picture = await card.locator('[data-crop-stage="true"]').first().boundingBox()
  const at = (fx, fy) => [picture.x + picture.width * fx, picture.y + picture.height * fy]
  await win.mouse.move(...at(DRAG.x, DRAG.y))
  await win.mouse.down()
  for (let step = 1; step <= 6; step += 1) await win.mouse.move(...at(DRAG.x + (DRAG.width * step) / 6, DRAG.y + (DRAG.height * step) / 6))
  await win.mouse.up()
  await expect(card.locator('[data-region-box]').first(), '框画上了').toBeVisible()

  walk.fixture.expectText({ label: '助手先看画布', match: () => true, reply: { type: 'tool', id: 'area-look', name: 'look_at_canvas', args: {} } })
  const looked = walk.fixture.expectText({
    label: '助手改他框的那一块', match: (body) => hasToolResult(body, 'area-look'),
    reply: { type: 'tool', id: 'area-edit', name: 'generate', args: { shotIds: [nodeId], change: '伞换成红色' } },
  })
  const told = walk.fixture.expectText({
    label: '他点了生成，助手读到结果', match: (body) => hasToolResult(body, 'area-edit'), reply: { type: 'text', text: '已经在改了，好了会出现在同一张卡上。' },
  })
  await sendCanvas(win, '把这儿的伞换成红色')
  expect(flattenRequestText((await recorded(looked.received, '助手读完画布')).body), '助手读得到他框的那一块').toContain('他在图上框了一块')
  const ask = win.locator(`${CANVAS_PANEL} ${APPROVAL_CARD}`).first()
  await expect(ask, '对话栏出现那一格').toBeVisible({ timeout: LONG })
  const askProbe = await proveProbe(ask, '对话栏那一格')
  await expect(win.locator('[data-region-composer]:visible textarea').first(), '助手那句话填在图上').toHaveValue('伞换成红色')
  expect(walk.fixture.images, '还没点头，一次都没发').toHaveLength(1)
  await walk.snap('agent-asks')

  await clickOrFail(ask.locator(INTERVENTION_CONFIRM), '生成')
  expect(flattenRequestText((await recorded(told.received, '助手读到他点了生成', LONG)).body), '对助手说已经发出').toContain('The edit was sent')
  await expect.poll(async () => (await node()).versions, { message: '原位多一版', timeout: LONG }).toBe(2)
  expect((await node()).main, '改好的那一版成了主图').not.toBe(first.main)
  await expectAbsent(ask, { provenBy: askProbe, message: '答完那一格收起来' }, LONG)
  expect(walk.fixture.images, '只发了一次').toHaveLength(2)
  const sent = walk.fixture.images[1].body
  expect(sent.markup_url ?? sent.mask_url, `发出去的请求带着那一块（${JSON.stringify(Object.keys(sent))}）`).toBeTruthy()
  await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: win.locator(CANVAS_PANEL).getByText('已经在改了', { exact: false }).first() })
  await walk.snap('agent-edit-landed')

  // ② 新的一版还没框：不猜、不花钱，停在图上等他拖。
  walk.fixture.expectText({ label: '他没框，助手直接要改', match: () => true, reply: { type: 'tool', id: 'area-nobox', name: 'generate', args: { shotIds: [nodeId], change: '鞋换成白色' } } })
  const refused = walk.fixture.expectText({
    label: '助手读到还没框', match: (body) => hasToolResult(body, 'area-nobox'), reply: { type: 'text', text: '在图上拖一下要改的地方，再点生成。' },
  })
  await sendCanvas(win, '再把鞋换成白色')
  expect(flattenRequestText((await recorded(refused.received, '助手读到还没框', LONG)).body)).toContain('He has not boxed an area')
  await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, settledBy: win.locator(CANVAS_PANEL).getByText('在图上拖一下', { exact: false }).first() })
  await expect(win.locator('[data-region-composer]:visible textarea').first(), '那句话已经填好').toHaveValue('鞋换成白色')
  await expectAbsent(ask, { provenBy: askProbe, message: '没有那一格，也就没有付钱的键' })
  expect(walk.fixture.images, '一次都没多发').toHaveLength(2)
  await walk.snap('agent-waits-for-box')
  walk.report.verified = ['agent-reads-the-box', 'one-slot-one-send', 'edit-lands-on-the-same-card', 'no-box-no-guess-no-spend']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
