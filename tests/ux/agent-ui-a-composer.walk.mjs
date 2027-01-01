import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
/**
 * Agent UI A 段零额度真实 Electron 走查：composer 五按钮、权限弹层、`/` 命令菜单、运行反馈和
 * storyboard 入口。这条走查只使用本地 loopback fixture，不调用供应商。
 *
 * 2026-09-06 面板换成 v4 积木：底栏定稿为 `[+] [模型名 ▾] ｜ [Skill] …… [权限 ▾] [↑/■]`。
 */
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, closeNomiApp } from './_launchApp.mjs'
import { writeClipboardImage } from './_nativeClipboard.mjs'
import { createAgentRuntimeFixture } from './agent-runtime-fixture.mjs'
import { judgeRequestBody } from './_agentImageInputScore.mjs'
import { DEFAULT_TIMEOUT_MS, expect, expectAbsent, expectCount, proveProbe } from './_assert.mjs'
import {
  AGENT_PANEL, COLLAPSED_DOCK, COLLAPSED_SHELL, COMPOSER, COMPOSER_ADD_FILE, COMPOSER_INPUT,
  COMPOSER_MODEL, COMPOSER_PERMISSION, COMPOSER_SEND, COMPOSER_SKILL, PERMISSION_POPOVER,
  agentSlashMenu, clearComposerText, composerText,
} from './agent-runtime-walk-support.mjs'

import { fileURLToPath } from 'node:url'
import { newProjectEntry } from './_shell.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const outputDir = walkEvidenceDir()
const tempRoot = makeTempDir('nomi-agent-ui-a-')
const settingsDir = path.join(tempRoot, 'settings')
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
for (const dir of [settingsDir, userDataDir, projectsDir]) fs.mkdirSync(dir, { recursive: true })
let fixture
let app
const evidence = []
const check = (condition, message) => { if (!condition) throw new Error(message); evidence.push(message) }

try {
  fixture = await createAgentRuntimeFixture({ rootDir: root, settingsDir })
  const catalogPath = path.join(settingsDir, 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
  for (const model of catalog.models || []) if (model.kind === 'text') model.published = true
  for (const vendor of catalog.vendors || []) vendor.authType = 'none'
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`)
  app = await launchNomiApp({ name: 'agent-ui-a-composer', settingsDir, userDataDir, projectsDir, args: ['--disable-gpu'], settleMs: 1800 })
  const page = app.win
  await page.evaluate(() => { localStorage.setItem('nomi-color-scheme', 'light'); for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen') })
  await page.reload(); await page.waitForLoadState('domcontentloaded'); await page.waitForTimeout(1800)
  const blank = newProjectEntry(page)
  await blank.waitFor({ state: 'visible', timeout: 15000 }); await blank.click(); await page.waitForTimeout(2400)
  const panel = page.locator(AGENT_PANEL).first()
  await panel.waitFor({ state: 'visible', timeout: 10000 })
  const ball = page.locator(COLLAPSED_DOCK).first()
  if (await ball.isVisible().catch(() => false)) {
    await ball.click()
    await page.waitForTimeout(400)
  }
  const composer = panel.locator(COMPOSER)
  const composerProof = await proveProbe(composer, 'composer 面板已渲染')
  const order = await composer.locator([
    `button${COMPOSER_ADD_FILE}`, `button${COMPOSER_MODEL}`, `button${COMPOSER_SKILL}`,
    `button${COMPOSER_PERMISSION}`, `button${COMPOSER_SEND}`,
  ].join(', ')).evaluateAll((buttons) => buttons.map((button) => button.dataset.v4Control))
  check(JSON.stringify(order) === JSON.stringify(['add-file', 'model', 'skill', 'permission', 'send']), `composer 顺序 ${order.join(' → ')}`)
  const spacing = await composer.locator(COMPOSER_SKILL).evaluate((skill, [permissionSel, sendSel]) => {
    const permission = document.querySelector(permissionSel)
    const send = document.querySelector(sendSel)
    if (!permission || !send) return null
    const skillRect = skill.getBoundingClientRect()
    const permissionRect = permission.getBoundingClientRect()
    const sendRect = send.getBoundingClientRect()
    return { gap: permissionRect.left - skillRect.right, permissionToSend: sendRect.left - permissionRect.right }
  }, [COMPOSER_PERMISSION, COMPOSER_SEND])
  check(Boolean(spacing && spacing.gap > spacing.permissionToSend), `composer 留白在左组三钮与右组之间（gap=${spacing?.gap ?? 'n/a'}，permission→send=${spacing?.permissionToSend ?? 'n/a'}）`)
  await page.screenshot({ path: path.join(outputDir, '01-composer-order.png') })

  // 2026-09-06 拍板①：工作方式三档（Ask / 编辑选中 / Agent）已删，权限是唯一的授权控件。
  // 原来这里断言的「模式弹层只有一个 radiogroup、且不含审批/花费入口」随那个控件一起没了；
  // 换成对现役唯一授权控件的同类断言：三档在同一个弹层里，且当前档恰有一个。
  await composer.locator(COMPOSER_PERMISSION).click()
  const permissionMenu = page.locator(PERMISSION_POPOVER).last()
  await permissionMenu.waitFor({ state: 'visible', timeout: 3000 })
  check(await permissionMenu.locator('[data-tier]').count() === 2, '权限弹层给出两档（请求批准 / 直接生成）')
  check(await permissionMenu.locator('[data-tier][data-active="true"]').count() === 1, '两档里当前档恰有一个')
  await page.screenshot({ path: path.join(outputDir, '02-permission-popover.png') })
  await page.keyboard.press('Escape')

  // 2026-09-06 拍板③：提示词库并进同一个 `/` 命令菜单，底栏不再有第二颗「提示词」钮
  //（上面的顺序断言已经钉死底栏恰是这五颗）。这里验它在菜单里有自己的一段。
  await composer.locator(COMPOSER_SKILL).click()
  const skillMenu = await agentSlashMenu(composer)
  await expect(skillMenu.locator('[data-v4-command^="skill:"]').first()).toBeVisible()
  await page.keyboard.insertText('人物三视图')
  check(await expect(skillMenu.locator('[data-v4-command="prompt:effect-character-three-view"]')).toBeVisible().then(() => true, () => false), '`/` 命令菜单承载提示词那一段')
  // 「底栏没有第二颗提示词钮」不另写缺席断言：上面的顺序断言已经钉死底栏**恰是**这五颗，
  // 多一颗就红。对着一个源码里根本不存在的挂点写 expectAbsent 只会得到一条恒真的死断言。
  await page.screenshot({ path: path.join(outputDir, '03-skill-menu.png') })
  await page.keyboard.press('Escape')

  // 截图直接粘进来、文件直接拖进来：2026-09 换面板时这两条路掉过一次，只剩「+」能加。
  // 入库后外置文件签会消失，编辑器里的引用才是完成信号。用方图和横图辨别错图、重复和删除顺序。
  const input = composer.locator(COMPOSER_INPUT)
  check(await composerText(input) === '人物三视图', '钮开的菜单不往框里写字：Esc 收起后只剩他打的搜索词')
  await clearComposerText(input)
  const mentions = input.locator('[data-asset-mention]')
  const expectPictures = async (shapes, message) => {
    await expectCount(mentions, shapes.length, message)
    await expect.poll(() => mentions.locator('[data-storyboard-mention-chip] img:visible').evaluateAll(images =>
      images.map(img => {
        if (!img.naturalWidth) return 'loading'
        if (img.naturalWidth === img.naturalHeight) return 'square'
        return img.naturalWidth > img.naturalHeight ? 'wide' : 'tall'
      })
    ), { message, timeout: DEFAULT_TIMEOUT_MS }).toEqual(shapes)
  }
  const screenshot = path.join(root, 'build', 'icon.png')
  await app.app.evaluate(writeClipboardImage, screenshot)
  await input.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v')
  await expectPictures(['square'], '粘贴截图后，输入框里有一张加载好的方图')
  const mentionProof = await proveProbe(mentions, '粘贴的图已成为行内引用')
  check(true, '粘贴截图挂上一个附件')
  const dropped = await page.evaluateHandle(({ name, bytes }) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], name, { type: 'image/png' }))
    // A file dragged from a rich document may also carry text. Hit the editor, not just its parent.
    data.setData('text/plain', 'dragged-file-caption')
    data.setData('text/html', '<b>dragged-file-caption</b>')
    return data
  }, { name: 'dropped.png', bytes: [...fs.readFileSync(path.join(root, 'build', 'dmg', 'background.png'))] })
  await panel.dispatchEvent('dragover', { dataTransfer: dropped })
  await expect(composer, '文件拖到助手上，输入框亮起来').toHaveAttribute('data-dropping', 'true')
  await page.screenshot({ path: path.join(outputDir, '03b-file-over-panel.png') })
  const box = await input.boundingBox()
  if (!box) throw new Error('Cannot drop on the hidden composer')
  await input.dispatchEvent('drop', {
    dataTransfer: dropped, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
  })
  await dropped.dispose()
  await expectPictures(['square', 'wide'], '拖进来的横图排在粘贴的方图后面')
  await expectAbsent(composer.locator('[data-v4-chip="file"]'), { provenBy: mentionProof, message: '两张图没有重复的外置文件签' })
  await expect(composer).not.toHaveAttribute('data-dropping', 'true')
  check(true, '拖文件到助手挂上第二个附件')
  await page.screenshot({ path: path.join(outputDir, '03c-pasted-and-dropped.png') })
  await input.press('End')
  await input.press('Backspace')
  await expectPictures(['square'], '一次退格只撤下拖进来的横图')
  await input.press('Backspace')
  await expectAbsent(mentions, { provenBy: mentionProof, message: '再退格撤下方图，引用不会重新出现' })
  await expect(input, '只把拖入文件当成引用，删掉引用后草稿里没有附带的文字').toHaveText('')
  await expect(composer, '移除全部引用后退出参考模式').toHaveAttribute('data-mode', 'idle')

  const hold = fixture.expectText({ label: 'composer-running', reply: { type: 'hold' } })
  const ask = '请保持运行状态用于反馈走查'
  await input.fill(ask)
  check(fixture.requests.length === 0, '从搜索到移除两张图再写新稿，点击发送前没有助手请求')
  await composer.locator(COMPOSER_SEND).click()
  const sent = judgeRequestBody((await hold.received).body, ask)
  check(sent.found && !sent.images.length && !sent.droppedNote, '移除两张图后，本地夹具只收到文字，没有图片和丢图提示')
  // v4 的「正在跑」写在 composer 自己身上（data-mode），发送钮就地变成停止（aria-label「停止」）。
  const running = panel.locator(`${COMPOSER}[data-mode="running"]`)
  await running.waitFor({ state: 'visible', timeout: 5000 })
  check(await expect(running.locator(`${COMPOSER_SEND}[aria-label="停止"]`)).toHaveCount(1).then(() => true, () => false), '运行中停止按钮同时可见')
  await page.screenshot({ path: path.join(outputDir, '04-running-feedback.png') })
  hold.release({ type: 'text', text: '已完成' })
  await running.waitFor({ state: 'detached', timeout: 10000 })
  check(true, '本轮结束后运行态标记消失')
  await page.screenshot({ path: path.join(outputDir, '05-composer-settled.png') })

  await expectAbsent(page.locator('[data-storyboard-card]'), { provenBy: composerProof, message: '编辑器下方没有 StoryboardPlanCard' })
  // 方案行住在左栏「文稿」抽屉里（选中后抽屉自己收起）：经 _creationResourceTree.mjs 打开抽屉、点方案行、等分镜页。
  await openStoryboardEditor(page, { pick: 'first' }, '左侧分镜条目打开分镜页')
  check(true, '左侧分镜条目直接打开分镜页')
  await page.waitForTimeout(1200)
  await page.screenshot({ path: path.join(outputDir, '06-storyboard-row-open.png') })
  console.log(JSON.stringify({ result: 'passed', outputDir, evidence }, null, 2))
} catch (error) {
  console.error(JSON.stringify({ result: 'failed', outputDir, evidence, error: String(error?.stack || error) }, null, 2))
  process.exitCode = 1
} finally {
  await fixture?.close().catch(() => {})
  await closeNomiApp(app?.app)
}
