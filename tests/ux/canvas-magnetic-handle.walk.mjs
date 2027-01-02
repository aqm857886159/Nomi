import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 真实 Electron：画布只留「+」圈一种把手的验收（2026-12-29 删掉灰圆点）。
//
// 合同：
//   · 未选中卡片平时边沿干净（hover 档，0 圆点、0 圈，卡外无捕获指针的带子）；
//   · 鼠标移到未选中卡上 → 可用侧浮现同一个 29px「+」圈（紧凑 48×44px 热区），从卡面移到圈上不消失，直接拖线可连上；
//   · 唯一选中卡片 = 左右各一条 112×min(168, 卡高+28) 磁吸带，加号在带内跟手；
//   · 两卡只隔 20px（放不下卡外圈）→ 圈骑在自己的卡边上（straddle），不盖邻卡、不被卡面吃掉、照常可拖线；
//   · 多选两张以上时不常驻圈，悬停才出圈；多选时点一下圈不出菜单也不退回单选，按住拖照常起线；
//   · 卡片之间的连线始终点得到（#656）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchNomiApp } from './_launchApp.mjs'
import { expect, expectAbsent, proveProbe, screenshotSettled, waitForVisualQuiescence } from './_assert.mjs'
import { findCanvasBlankPoint, findEdgeHitPoint, findNodeHitPoint, readCanvasViewport, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { createCanvasPerformanceFixture } from './fixtures/canvas-performance-fixture.mjs'
import { canvasResetView } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const evidence = walkEvidenceDir()
const phase = process.argv.includes('--red') ? 'red' : 'restored'
const temp = makeTempDir('nomi-magnetic-')
const fixture = createCanvasPerformanceFixture({ projectsDir: path.join(temp, 'projects'), scale: 'S', projectName: '磁吸连线验收' })
const images = fixture.record.payload.generationCanvas.nodes.filter((node) => node.kind === 'image').slice(0, 5)
// 目标卡与源卡**只隔 150 画布像素**：这正是被否掉的常驻带子吞掉整条连线的间距；
// 第 4/5 张卡只隔 20 画布像素（620 + 240 = 860 → 880），专门验收紧邻骑边（straddle）。
images.forEach((node, index) => {
  node.position = [
    { x: 130, y: 120 },
    { x: 130, y: 460 },
    { x: 520, y: 120 },
    { x: 620, y: 460 },
    { x: 880, y: 460 },
  ][index]
  node.title = ['参考图一', '参考图二', '目标图片', '紧邻左卡', '紧邻右卡'][index]
  node.size = { width: index === 1 ? 320 : 240, height: 180 }
  node.meta = { ...node.meta, previewHeight: 180, userResized: true }
})
fixture.record.payload.generationCanvas = { nodes: images, edges: [], groups: [], selectedNodeIds: [] }
fs.writeFileSync(path.join(fixture.projectRoot, '.nomi/project.json'), JSON.stringify(fixture.record))
const results = []
const { app, win: first } = await launchNomiApp({ name: 'canvas-magnetic-handle', projectsDir: fixture.projectsDir, syntheticCredentialStorage: true, settleMs: 0 })
let win = first
const selector = (id) => `.react-flow__node[data-id="${id}"]`
const handle = (id, type, side) => win.locator(`${selector(id)} .react-flow__handle[data-handleid="${type}-${side}"]`)
const magneticBands = (id) => win.locator(`${selector(id)} .generation-canvas-react-flow__handle--magnetic`)

async function blank() {
  const point = await findCanvasBlankPoint(win, { preference: 'bottom' })
  expect(point, 'real RF pane point').not.toBeNull()
  await win.mouse.click(point.x, point.y)
  await waitForVisualQuiescence(win)
}
/** 卡片外侧、距离该侧边 `outset` 像素的那一点（带子存在时落在带内）。 */
async function outsidePoint(id, side, outset = 56) {
  const box = await win.locator(selector(id)).boundingBox()
  expect(box).not.toBeNull()
  const point = { x: side === 'left' ? box.x - outset : box.x + box.width + outset, y: box.y + box.height / 2 }
  const stage = await win.locator('.generation-canvas-v2__stage').boundingBox()
  expect(point.x).toBeGreaterThan(stage.x)
  expect(point.x).toBeLessThan(stage.x + stage.width)
  return point
}
async function select(id) {
  await waitForVisualQuiescence(win)
  let point
  await expect.poll(async () => {
    point = await findNodeHitPoint(win, { nodeSelector: selector(id) })
    return point !== null
  }, { message: `node ${id} is actually hittable after layout` }).toBe(true)
  await win.mouse.click(point.x, point.y)
  await expect(win.locator(selector(id))).toHaveClass(/selected/)
  await waitForVisualQuiescence(win)
}
/** 屏幕点的最顶层元素是谁——「这儿到底归谁」只认这一个判据。 */
async function ownerAt(point) {
  return win.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y)
    return {
      pane: hit?.classList.contains('react-flow__pane') ?? false,
      inHandle: Boolean(hit?.closest('.generation-canvas-react-flow__handle')),
      className: hit ? String(hit.className?.baseVal ?? hit.className ?? '') : null,
    }
  }, point)
}
async function iconCenter(id, side) {
  return handle(id, 'source', side).locator('.generation-canvas-react-flow__handle-icon').evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: rect.width, height: rect.height }
  })
}
async function endpoint() {
  return win.locator('.react-flow__connection-path').evaluate((path) => {
    const end = path.getPointAtLength(path.getTotalLength())
    const p = new DOMPoint(end.x, end.y).matrixTransform(path.getScreenCTM())
    return { x: p.x, y: p.y }
  })
}
async function edgesTouchingSide(id, side) {
  return win.evaluate(({ id, side }) => {
    const box = document.querySelector(`.react-flow__node[data-id="${id}"]`).getBoundingClientRect()
    const x = side === 'left' ? box.left : box.right
    const y = box.top + box.height / 2
    return Array.from(document.querySelectorAll('.react-flow__edge .react-flow__edge-path')).filter((edge) => {
      const matrix = edge.getScreenCTM()
      return [0, edge.getTotalLength()].some((length) => {
        const end = edge.getPointAtLength(length)
        const p = new DOMPoint(end.x, end.y).matrixTransform(matrix)
        return Math.hypot(p.x - x, p.y - y) < 3
      })
    }).length
  }, { id, side })
}
async function snap(name) { await screenshotSettled(win, { path: path.join(evidence, `${phase}-${name}.png`) }) }
async function task(name, run) {
  try { await run(); results.push({ name, pass: true }) }
  catch (error) { results.push({ name, pass: false, error: String(error) }); await win.screenshot({ path: path.join(evidence, `${phase}-${name}-failure.png`) }); await win.mouse.up(); await win.keyboard.press('Escape') }
  console.log(JSON.stringify(results.at(-1)))
}

try {
  await app.context().addInitScript(() => {
    localStorage.setItem('__nomiE2E', '1')
    localStorage.setItem('nomi:splash:v1', 'seen')
    localStorage.setItem('nomi:journey-tour:v1', 'seen')
  })
  await win.reload() // library only, before opening a project
  await win.locator('[data-project-card]', { hasText: fixture.record.name }).click()
  await expect.poll(() => app.windows().some((page) => /projectId=/.test(page.url()))).toBe(true)
  win = app.windows().find((page) => /projectId=/.test(page.url()))
  const bw = await app.browserWindow(win)
  await bw.evaluate((window) => {
    window.setBounds({ x: 0, y: 0, width: 1800, height: 1100 })
    // Ignore unrelated physical cursor motion on this shared desktop; CDP still drives real input.
    window.setIgnoreMouseEvents(true)
  })
  await win.locator('.generation-canvas-v2__stage').waitFor()
  await expect(win.locator('.react-flow__node')).toHaveCount(5)
  // 打开项目那一刻画布会一次性摆全貌（useAutoFitOnLoad：没有记住的视角 → 量完节点后适应一次）。这条走查量的是
  // 1:1 下握把 / 带子的屏幕像素，像人一样先点「重置视图」回到 100%，再开始。
  await waitForCanvasViewportSettled(win)
  await canvasResetView(win)
  await waitForCanvasViewportSettled(win)
  expect((await readCanvasViewport(win))?.zoom, '重置视图后缩放回到 100%').toBeCloseTo(1, 3)

  // 先证明「带子与圈看得见」，之后的缺席断言才有意义（expectAbsent 需要阳性对照）。
  await select(images[0].id)
  const bandProof = await proveProbe(magneticBands(images[0].id).first(), '选中卡片的磁吸带子可观测')
  const iconProof = await proveProbe(handle(images[0].id, 'source', 'right').locator('.generation-canvas-react-flow__handle-icon'), '选中卡片的「+」圈可观测')

  await task('01-unselected-clean-and-hover-connect', async () => {
    await blank()
    await win.mouse.move(4, 4)
    await waitForVisualQuiescence(win)
    await expectAbsent(win.locator('.react-flow__node.selected'), { provenBy: bandProof, message: '点空白后没有选中的卡片' })
    const probes = [
      [images[0].id, 'left'], [images[0].id, 'right'],
      [images[1].id, 'left'], [images[1].id, 'right'],
      [images[2].id, 'left'],
    ]
    for (const id of [images[0].id, images[1].id, images[2].id]) {
      await expectAbsent(magneticBands(id), { provenBy: bandProof, message: `未选中的卡片没有磁吸带子：${id}` })
    }
    for (const [id, side] of probes) {
      const source = handle(id, 'source', side)
      await expect(source, '未选中时是 hover 把手').toHaveAttribute('data-affordance', 'hover')
      await expectAbsent(source.locator('.generation-canvas-react-flow__handle-icon'), { provenBy: iconProof, message: '平时卡边干净无圆点也无圈' })
      // 关键回归判据：卡片外侧 56px 处没有任何把手捕获指针，那儿还是画布。
      const outside = await outsidePoint(id, side)
      const owner = await ownerAt(outside)
      expect(owner.inHandle, `未选中卡片外侧不该有带子：${id}/${side} → ${owner.className}`).toBe(false)
      expect(owner.pane, `未选中卡片外侧仍是画布：${id}/${side} → ${owner.className}`).toBe(true)
    }
    await snap('01-unselected-clean')

    // 悬停 A → 悬停 B：全画布只有 B 的圈（A 的圈必须当场收掉）；移到空白：全画布一个圈都没有。
    const card0 = await win.locator(selector(images[0].id)).boundingBox()
    const card1 = await win.locator(selector(images[1].id)).boundingBox()
    const allIcons = win.locator('.generation-canvas-react-flow__handle-icon')
    await win.mouse.move(card0.x + card0.width / 2, card0.y + card0.height / 2)
    await expect(win.locator(`${selector(images[0].id)} .generation-canvas-react-flow__handle-icon`), '悬停 A 时 A 两侧出圈').toHaveCount(2)
    await expect(allIcons, '悬停 A 时全画布只有 A 的圈').toHaveCount(2)
    await win.mouse.move(card1.x + card1.width / 2, card1.y + card1.height / 2)
    await expect(win.locator(`${selector(images[1].id)} .generation-canvas-react-flow__handle-icon`), '直接移到 B 时 B 两侧出圈').toHaveCount(2)
    await expectAbsent(win.locator(`${selector(images[0].id)} .generation-canvas-react-flow__handle-icon`), { provenBy: iconProof, message: '移到 B 后 A 的圈立刻消失' })
    await expect(allIcons, '悬停 B 时全画布只有 B 的圈').toHaveCount(2)
    const blankSpot = await findCanvasBlankPoint(win, { preference: 'bottom' })
    expect(blankSpot, '画布上有空白点').not.toBeNull()
    await win.mouse.move(blankSpot.x, blankSpot.y)
    await expectAbsent(allIcons, { provenBy: iconProof, message: '移到画布空白处后全画布一个圈都没有' })

    // 没点中的卡：鼠标移上去 → 圈出现（紧凑 48×44 热区）→ 从卡面移到圈上圈还在 → 拖到另一张卡连上
    await win.mouse.move(card0.x + card0.width / 2, card0.y + card0.height / 2)
    const rightHit = handle(images[0].id, 'source', 'right').locator('.generation-canvas-react-flow__handle-hit')
    const rightIcon = handle(images[0].id, 'source', 'right').locator('.generation-canvas-react-flow__handle-icon')
    await expect(rightIcon, '悬停未选中卡出现「+」圈').toBeVisible()
    const hitBox = await rightHit.boundingBox()
    expect(Math.round(hitBox.width), '悬停紧凑热区 48px 宽').toBe(48)
    expect(Math.round(hitBox.height), '悬停紧凑热区 44px 高').toBe(44)
    const ring = await iconCenter(images[0].id, 'right')
    expect(Math.abs(ring.x - (card0.x + card0.width) - 28), '悬停圈中心也在距卡边 28px（点中不跳）').toBeLessThan(2)
    // 从卡面滑到圈上：圈不能消失且保持可命中
    await win.mouse.move(ring.x, ring.y, { steps: 10 })
    await expect(rightIcon, '移到圈上后圈还在').toBeVisible()
    await expect(rightIcon, '移到圈上高亮').toHaveCSS('opacity', '1')
    expect((await ownerAt(ring)).inHandle, '圈中心归把手').toBe(true)
    // 按住拖到目标卡直接连上，不用先点中
    const targetBox = await win.locator(selector(images[2].id)).boundingBox()
    const edgesBefore = await win.locator('.react-flow__edge').count()
    await win.mouse.down()
    await win.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 16 })
    await win.mouse.up()
    await expect(win.locator('.react-flow__edge'), '从未选中卡的悬停圈直接拖线连上').toHaveCount(edgesBefore + 1)
    await snap('01b-unselected-hover-connected')
    // 撤掉这条测试边，让后续任务在干净画布上验证
    await win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await expect(win.locator('.react-flow__edge')).toHaveCount(edgesBefore)
  })

  await task('02-selected-band-follows', async () => {
    // 夹具图像均为16:9；名义存储高度不覆盖图片自身比例。两张卡分别覆盖短卡与168px上限。
    for (const [index, expectedCardHeight] of [[0, 135], [1, 180]]) {
      const id = images[index].id
      await select(id)
      await expect(magneticBands(id), '选中的图片卡左右各一条带子').toHaveCount(2)
      const card = await win.locator(selector(id)).boundingBox()
      expect(Math.round(card.height), '卡片按真实图片比例显示').toBe(expectedCardHeight)
      for (const side of ['left', 'right']) {
        const hit = handle(id, 'source', side).locator('.generation-canvas-react-flow__handle-hit')
        const box = await hit.boundingBox()
        expect(Math.round(box.width), '带子112px宽').toBe(112)
        expect(Math.round(box.height), '带子高度遵循min(168,卡高+28)').toBe(Math.min(168, expectedCardHeight + 28))
      }

    }
    await select(images[0].id)
    // 加号跟着指针走：在带内取一个**不是静止位**的点，图标中心要追上来。
    const card = await win.locator(selector(images[0].id)).boundingBox()
    const follow = { x: card.x + card.width + 78, y: card.y + card.height / 2 - 46 }
    await win.mouse.move(follow.x - 30, follow.y + 20)
    await win.mouse.move(follow.x, follow.y, { steps: 8 })
    const hit = handle(images[0].id, 'source', 'right').locator('.generation-canvas-react-flow__handle-hit')
    await expect(hit, '指针在带内时图标进入跟随态').toHaveAttribute('data-following', 'true')
    const icon = handle(images[0].id, 'source', 'right').locator('.generation-canvas-react-flow__handle-icon')
    await expect(icon).toHaveCSS('opacity', '1')
    await expect(icon).toHaveCSS('width', '29px')
    await expect(icon).toHaveCSS('height', '29px')
    await expect(icon.locator('svg')).toHaveCount(1)
    await expect.poll(async () => {
      const center = await iconCenter(images[0].id, 'right')
      return Math.hypot(center.x - follow.x, center.y - follow.y)
    }, { message: '加号中心追到指针' }).toBeLessThan(2)
    await snap('02-selected-band-follows')
    // 指针移回卡片正文：仍在卡上 hover，所以加号还露着（0.82），但回到静止位——距卡片边 28px。
    await win.mouse.move(card.x + card.width / 2, card.y + card.height / 2)
    await expect(hit).not.toHaveAttribute('data-following', 'true')
    await expect(icon, '只 hover 卡片时加号半露').toHaveCSS('opacity', '0.82')
    await expect.poll(async () => {
      const center = await iconCenter(images[0].id, 'right')
      return Math.abs(center.x - (card.x + card.width) - 28)
    }, { message: '加号收回静止位（离边 28px）' }).toBeLessThan(2)
  })

  await task('03-drag-snaps-to-target', async () => {
    await select(images[0].id)
    const from = await outsidePoint(images[0].id, 'right', 56)
    // 24px：既在目标外侧热区里，又在源卡自己那条 112px 带子之外（482 < 496），
    // 而且超过 React Flow 默认 connectionRadius=20——吸住它的只能是外侧热区。
    const to = await outsidePoint(images[2].id, 'left', 24)
    await win.mouse.move(from.x, from.y)
    await win.mouse.down()
    await win.mouse.move(to.x, to.y, { steps: 24 })
    await expect(handle(images[0].id, 'source', 'right'), '选中卡片悬停后立即拖动，起线把手仍可用').toHaveAttribute('data-active', 'true')
    const target = handle(images[2].id, 'target', 'left')
    const box = await win.locator(selector(images[2].id)).boundingBox()
    const anchor = { x: box.x, y: box.y + box.height / 2 }
    const distance = async (point) => { const p = await endpoint(); return Math.hypot(p.x - point.x, p.y - point.y) }
    // `data-snapped` 是唯一意思为「端点此刻是我的」的属性；`data-active` 整段拖拽对每个候选都为真。
    await expect(target, '进入目标外侧热区后端点归它').toHaveAttribute('data-snapped', 'true')
    await expect.poll(() => distance(anchor), { message: '端点吸到该侧卡片边' }).toBeLessThan(3)
    await snap('03-drag-snaps-to-target')
    // 离开热区就放开，回来再吸——反向那句必须真的能清掉。
    const outside = { x: to.x, y: to.y - 140 }
    await win.mouse.move(outside.x, outside.y, { steps: 8 })
    await expect(target, '离开热区后端点还给指针').not.toHaveAttribute('data-snapped', 'true')
    await expect.poll(() => distance(outside)).toBeLessThan(3)
    await win.mouse.move(to.x, to.y, { steps: 8 })
    await expect(target).toHaveAttribute('data-snapped', 'true')
    const before = await win.locator('.react-flow__edge').count()
    await win.mouse.up()
    await expect(win.locator('.react-flow__edge')).toHaveCount(before + 1)
    await expect.poll(() => edgesTouchingSide(images[2].id, 'left')).toBe(1)
  })

  await task('04-close-edge-stays-clickable', async () => {
    await blank()
    const left = await win.locator(selector(images[0].id)).boundingBox()
    const right = await win.locator(selector(images[2].id)).boundingBox()
    const gap = right.x - (left.x + left.width)
    // 被否掉的常驻带子版在这个间距下整条线 99 个采样点没有一个可达（两侧带子各 112px 把它盖满）。
    expect(gap, `两卡间距（屏幕像素）：${Math.round(gap)}`).toBeGreaterThan(0)
    expect(gap, `两卡间距（屏幕像素）：${Math.round(gap)}`).toBeLessThan(224)
    const point = await findEdgeHitPoint(win)
    expect(point, '连线上存在真的点得到的点').not.toBeNull()
    await win.mouse.click(point.x, point.y)
    // 用户 10-08「删掉连线中间的标签吗，没有作用」：点线不再打开模式药丸 / 菜单，只选中并在中点出「×」。
    await expect(win.locator('[data-edge-disconnect]').first(), '点连线选中它、中点出「×」').toBeVisible()
    await snap('04-close-edge-stays-clickable')
  })

  // 卡面与自己把手的上下层：
  // 磁吸档开阔处把卡面抬到带子之上（版本胶囊/托盘点得到）；多选时不常驻圈（hover 档），
  // 悬停到某张卡才出现紧凑「+」圈，点一下不出菜单也不退回单选，按住拖则拉出待连线不拖卡。
  await task('05-card-face-and-multi-select-hover', async () => {
    await select(images[0].id)
    const single = await win.locator(selector(images[0].id)).boundingBox()
    const insideEdge = await ownerAt({ x: single.x + single.width - 2, y: single.y + single.height / 2 })
    expect(insideEdge.inHandle, `磁吸档开阔处：卡边内侧 2px 归卡面，不归带子 → ${insideEdge.className}`).toBe(false)
    // 先在单选下证明点「+」圈会出菜单，供多选缺席断言作阳性对照。
    const singleRing = await iconCenter(images[0].id, 'right')
    await win.mouse.move(singleRing.x, singleRing.y)
    await win.mouse.down()
    await win.mouse.up()
    const menuProof = await proveProbe(win.locator('[data-menu-item]').first(), '单选点「+」圈出菜单')
    await win.keyboard.press('Escape')
    await waitForVisualQuiescence(win)
    await win.keyboard.down('Shift')
    const second = await findNodeHitPoint(win, { nodeSelector: selector(images[1].id) })
    expect(second, `node ${images[1].id} hittable for shift-select`).not.toBeNull()
    await win.mouse.click(second.x, second.y)
    await win.keyboard.up('Shift')
    await expect(win.locator('.react-flow__node.selected')).toHaveCount(2)
    await win.mouse.move(4, 4)
    await waitForVisualQuiescence(win)
    for (const [id, side] of [[images[0].id, 'left'], [images[0].id, 'right'], [images[1].id, 'left'], [images[1].id, 'right']]) {
      const source = handle(id, 'source', side)
      await expect(source, `多选时为 hover 档：${id}/${side}`).toHaveAttribute('data-affordance', 'hover')
      await expectAbsent(source.locator('.generation-canvas-react-flow__handle-icon'), { provenBy: iconProof, message: `多选移开指针后不常驻圈：${id}/${side}` })
    }
    // 悬停到多选卡 0：出现「+」圈；点一下不拖 → 不出菜单，也不把多选变单选
    await win.mouse.move(single.x + single.width / 2, single.y + single.height / 2)
    const ringIcon = handle(images[0].id, 'source', 'right').locator('.generation-canvas-react-flow__handle-icon')
    await expect(ringIcon, '悬停多选卡浮现「+」圈').toBeVisible()
    const ring = await iconCenter(images[0].id, 'right')
    await win.mouse.move(ring.x, ring.y, { steps: 6 })
    await win.mouse.down()
    await win.mouse.up()
    await waitForVisualQuiescence(win)
    await expect(win.locator('.react-flow__node.selected'), '多选时点圈不退回单选').toHaveCount(2)
    await expectAbsent(win.locator('[data-menu-item]'), { provenBy: menuProof, message: '多选时点圈不出菜单' })
    // 真手势：按在多选卡悬停出来的「+」圈正中，拉出去是一条待连线，不是拖卡。
    const cardBefore = await win.locator(selector(images[0].id)).boundingBox()
    await win.mouse.move(ring.x, ring.y)
    await win.mouse.down()
    await win.mouse.move(ring.x + 60, ring.y + 40, { steps: 10 })
    await expect(win.locator('.react-flow__connection-path'), '按多选悬停圈拉出待连线').toHaveCount(1)
    const cardDuring = await win.locator(selector(images[0].id)).boundingBox()
    expect(Math.hypot(cardDuring.x - cardBefore.x, cardDuring.y - cardBefore.y), '卡片没被拖动').toBeLessThan(1)
    await snap('05-multi-selected-hover-starts-connection')
    await win.keyboard.press('Escape')
    await win.mouse.up()
  })

  // 两卡只隔 20px（净距放不下卡外圈）：圈骑在自己卡边上（straddle），不盖邻卡、宽度不为 0、选中与未选中悬停都能拉线。
  await task('06-tight-20px-gap-straddle', async () => {
    const leftId = images[3].id
    const rightId = images[4].id
    await select(leftId)
    const leftCard = await win.locator(selector(leftId)).boundingBox()
    const rightCard = await win.locator(selector(rightId)).boundingBox()
    expect(Math.round(rightCard.x - (leftCard.x + leftCard.width)), '两卡净距 20px').toBe(20)
    const rightHit = handle(leftId, 'source', 'right').locator('.generation-canvas-react-flow__handle-hit')
    await expect(rightHit, '20px 净距切到骑边 straddle').toHaveAttribute('data-placement', 'straddle')
    const hitBox = await rightHit.boundingBox()
    expect(Math.round(hitBox.width), '骑边命中带保持 36px，不退成 0').toBe(36)
    expect(hitBox.x + hitBox.width, '命中带不盖到邻卡').toBeLessThan(rightCard.x)
    const ring = await iconCenter(leftId, 'right')
    expect(Math.abs(ring.x - (leftCard.x + leftCard.width)), '圈中心骑在自己卡边上').toBeLessThan(2)
    expect(ring.x + ring.width / 2, '圈外缘不盖到邻卡').toBeLessThan(rightCard.x)
    expect((await ownerAt(ring)).inHandle, '骑边圈压在卡面上（不被卡面吞掉）').toBe(true)
    await snap('06-tight-20px-straddle')
    await win.mouse.move(ring.x, ring.y)
    await win.mouse.down()
    await win.mouse.move(ring.x + 80, ring.y - 40, { steps: 10 })
    await expect(win.locator('.react-flow__connection-path'), '20px 紧邻骑边圈可正常拉出连线').toHaveCount(1)
    await win.keyboard.press('Escape')
    await win.mouse.up()
  })
} finally {
  fs.writeFileSync(path.join(evidence, `${phase}-results.json`), JSON.stringify(results, null, 2))
  await app.close()
}
if (results.length !== 6 || results.some((result) => !result.pass)) process.exitCode = 1
