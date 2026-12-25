#!/usr/bin/env node
// 真实用户任务（2026-12-24，正式版 v0.25.1 上坐实的丢字）：
//
// 创作者在画布的文字节点里写了两句，点「续写」，模型写回来的是待办、高亮或表格——节点整篇变空，一打字，原文从盘上没了。
//   ① 老项目：v0.25.1 真窗口留下的三个「看着空、其实字还在」的节点（tests/fixtures/old-user-data/projects/v0.25.1-text-node），
//      打开就看得见；打一个字、关掉重开，一个字不少；
//   ② 新写的：手打两句 → 续写带回待办、高亮、表格 → 原文和新内容都在；撤销一次回到两句，重做一次全回来；
//   ③ 表格最后一格按 Tab，多出一行接着写；
//   ④ 自己按了续写以后，还在出字、写完、点了停止、没写成、点重试、收起错误提示，再按退格、删除键：卡都在；
//   ⑤ 这一版不认识的格式：节点和写作页都只给看、说同一句话；字能选中、能复制；关掉以后盘上原样。
// 中文浅色、英文深色各走一遍。隔离资料、关网、模型是本机替身，一笔都不花。
// Run: pnpm run build && node tests/ux/canvas-text-node-rich-blocks.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { addCanvasNode, collapseAgentPanel, leaveProjectIfOpen, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { createAgentRuntimeFixture } from './agent-runtime-fixture.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OLD = path.join(repoRoot, 'tests/fixtures/old-user-data/projects/v0.25.1-text-node')
const shotsDir = walkEvidenceDir({ checkouts: [repoRoot] })

const FIRST = '林夏把旧船票攥在手里。'
const SECOND = '远处汽笛响了两声。'
/** 正文里有这句的，模型写得慢：留出写到一半按键的工夫。 */
const SLOW = '她在码头等了一夜。'
/** 正文里有这句的，服务商一律报错。 */
const FAILS = '她敲了三下门。'
const REPLY = '她数了三遍。\n\n- [ ] 拍雨夜\n- [x] 拍天台\n\n她把==半张旧船票==塞回口袋。\n\n| 镜号 | 景别 |\n| --- | --- |\n| 1 | 远景 |'
const REPLY_WORDS = ['她数了三遍。', '拍雨夜', '拍天台', '她把半张旧船票塞回口袋。', '镜号', '景别', '1', '远景']
const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
/** 以后的版本可能写进节点的一种块；写作页那边取一种现在就存得下、编辑器认不得的（待办里第一件东西是代码）。 */
const FUTURE_NODE = { type: 'doc', content: [paragraph(FIRST), { type: 'shotCard', attrs: { tone: 'night' }, content: [paragraph(SECOND)] }] }
const UNREAD_DRAFT = { type: 'doc', content: [paragraph(FIRST), { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'codeBlock', content: [{ type: 'text', text: SECOND }] }] }] }] }

const EDITOR = '.generation-canvas-v2-node[data-kind="text"] .ProseMirror'
const NODE_UNREAD = '[data-text-body-unread]'
const DRAFT_UNREAD = '[data-document-unread] .workbench-editor__content'

const wordsOf = (node) => (node.type === 'text' ? node.text : (node.content ?? []).map(wordsOf).join(''))
const oldPayload = (name) => JSON.parse(fs.readFileSync(path.join(OLD, name, '.nomi/project.json'), 'utf8')).payload
/** 同一份老项目，换掉节点或文稿里的正文。 */
function payloadWith({ node, draft }) {
  const payload = oldPayload('todo')
  const { nodes } = payload.generationCanvas
  if (node) nodes[0].contentJson = node
  else payload.generationCanvas.nodes = []
  if (draft) payload.workbenchDocuments.find((item) => item.id === payload.activeDocumentId).contentJson = draft
  return payload
}

async function walk(locale, scheme) {
  const text = (key) => uiText(locale, key)
  const tempRoot = makeTempDir(`canvas-text-rich-${locale}-`)
  const world = buildWorld({
    rootDir: tempRoot,
    builtinSeeds: false,
    projects: [
      { id: 'todo', name: 'old todo', payload: oldPayload('todo') },
      { id: 'highlight', name: 'old highlight', payload: oldPayload('highlight') },
      { id: 'table', name: 'old table', payload: oldPayload('table') },
      { id: 'write', name: 'write here', payload: payloadWith({}) },
      { id: 'keys', name: 'keys while writing', payload: payloadWith({}) },
      { id: 'stopped', name: 'keys after stop', payload: payloadWith({}) },
      { id: 'failed', name: 'keys after failure', payload: payloadWith({}) },
      { id: 'unread', name: 'newer format', payload: payloadWith({ node: FUTURE_NODE, draft: UNREAD_DRAFT }) },
    ],
  })
  const onDisk = (id) => {
    const project = world.projects.find((item) => item.id === id)
    return JSON.parse(fs.readFileSync(path.join(project.lastKnownRootPath, '.nomi/project.json'), 'utf8')).payload
  }
  const savedNode = (id) => onDisk(id).generationCanvas.nodes[0].contentJson
  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: world.settingsDir })
  fixture.respond({ label: '慢慢续写', match: (body) => JSON.stringify(body).includes(SLOW), reply: { type: 'stream', text: REPLY, chunkChars: 4, intervalMs: 500 } })
  fixture.respond({ label: '没写成', match: (body) => JSON.stringify(body).includes(FAILS), reply: { type: 'http-error', status: 500, json: { error: { message: 'fixture says no', type: 'server_error' } } } })
  // 一小截一小截地回：续写途中节点要跟着长出来，和真模型一样。
  fixture.respond({ label: '续写', match: () => true, reply: { type: 'stream', text: REPLY, chunkChars: 8, intervalMs: 120 } })
  let instance
  try {
    instance = await launchNomiApp({
      name: `canvas-text-rich-${locale}`,
      world,
      viewportSize: { width: 1440, height: 900 },
      args: ['--no-proxy-server'],
      env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1' },
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      initialLocalStorage: {
        'nomi:locale:v1': locale, 'nomi-color-scheme': scheme,
        'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
      },
    })
    const { win } = instance
    const pageErrors = []
    win.on('pageerror', (error) => pageErrors.push(error.message))
    const shot = (name) => screenshotSettled(win, { path: path.join(shotsDir, `${locale}-${name}.png`) })
    const done = (what) => console.log(`✓ ${locale} ${what}`)
    const open = async (id) => {
      await leaveProjectIfOpen(win)
      await clickOrFail(win.locator(`[data-project-card="true"][data-project-id="${id}"]`).first(), `打开项目 ${id}`)
      await switchWorkspace(win, 'generation', '去画布')
      await collapseAgentPanel(win)
    }
    const editor = win.locator(EDITOR).first()
    /** 画面上看得见的字：一段、一条、一格各算一个，空的不算。 */
    const seen = async () => (await editor.locator('p').allInnerTexts()).map((words) => words.trim()).filter(Boolean)
    const expectSeen = (words, message) => expect.poll(seen, { message, timeout: stationTimeout({ operations: 2 }) }).toEqual(words)

    // ① 老项目
    for (const [id, words] of [['todo', ['拍雨夜', '拍天台']], ['highlight', ['半张旧船票']], ['table', ['镜号', '景别', '1', '远景']]]) {
      await open(id)
      const before = wordsOf(savedNode(id))
      await expect(editor, `${id}：打开就看得见原文`).toContainText(FIRST)
      for (const word of [SECOND, ...words]) await expect(editor, `${id}：打开就看得见「${word}」`).toContainText(word)
      await shot(`old-${id}-1-opened`)
      await clickOrFail(editor.locator('p').first(), `${id}：点进第一句`)
      await win.keyboard.type('好')
      await expect(editor).toContainText('好')
      await leaveProjectIfOpen(win)
      expect(wordsOf(savedNode(id)).replace('好', ''), `${id}：盘上只多了刚打的那个字`).toBe(before)
      expect(wordsOf(savedNode(id))).toContain('好')
      await open(id)
      for (const word of ['好', SECOND, ...words]) await expect(editor, `${id}：重开后「${word}」还在`).toContainText(word)
      await shot(`old-${id}-2-reopened`)
      done(`老项目 ${id}：打开看得见，打字重开一个字不少`)
    }

    // ② 新写的，接着 ③ 表格加一行
    await open('write')
    await addCanvasNode(win, 'text')
    await clickOrFail(editor, '点进新的文字节点')
    await win.keyboard.type(FIRST)
    await win.keyboard.press('Enter')
    await win.keyboard.type(SECOND)
    await expectSeen([FIRST, SECOND], '手打的两句')
    const continueWriting = async () => {
      const composer = win.locator('[data-text-process-box]').first()
      await clickOrFail(composer.locator('[data-text-composer="mode-menu"]'), '开写法菜单')
      await clickOrFail(win.getByRole('menuitemradio', { name: text('generationCommon.composer.append'), exact: true }).first(), '选「续写」')
      await clickOrFail(composer.locator('[data-text-composer="send"]'), '点发送')
    }
    await continueWriting()
    const running = win.locator('[data-text-node-footer="running"]')
    const wasRunning = await proveProbe(running, '底部「正在写」')
    await shot('write-1-running')
    await expectAbsent(running, { provenBy: wasRunning, message: '续写写完' }, stationTimeout({ operations: 2 }))
    const full = [FIRST, SECOND, ...REPLY_WORDS]
    await expectSeen(full, '原文和写回来的都在')
    await shot('write-2-done')
    await win.keyboard.type('好')
    await expectSeen([...full, '好'], '写完哪儿都没点，直接接着打，字落在新写的后面')
    await win.keyboard.press('ControlOrMeta+z')
    await expectSeen(full, '撤销一次只退刚打的')
    await clickOrFail(editor.locator('p').first(), '点进第一句')
    await win.keyboard.press('ControlOrMeta+z')
    await expectSeen([FIRST, SECOND], '撤销一次回到续写之前')
    await shot('write-3-undone')
    await win.keyboard.press('ControlOrMeta+Shift+z')
    await expectSeen(full, '重做一次整段回来')
    done('续写带待办、高亮、表格：都看得见，撤一次、重做一次')
    await clickOrFail(editor.locator('td').last(), '点表格最后一格')
    await win.keyboard.press('Tab')
    await win.keyboard.type('2')
    await expectSeen([...full, '2'], '多出一行，接着写')
    await shot('write-4-table-row')
    await leaveProjectIfOpen(win)
    expect(wordsOf(savedNode('write'))).toBe([...full, '2'].join(''))
    done('表格最后一格按 Tab 多一行，存得住')

    // ④ 自己按了续写，还在出字就按退格、删除键，写完再按：都不删这张卡
    await open('keys')
    await addCanvasNode(win, 'text')
    await clickOrFail(editor, '点进新的文字节点')
    await win.keyboard.type(SLOW)
    await continueWriting()
    const slowRunning = await proveProbe(running, '底部「正在写」')
    await expect(win.locator('[data-text-writing]').first(), '字正在长出来').toContainText('她数了')
    await win.keyboard.press('Backspace')
    await win.keyboard.press('Delete')
    await expect(running, '还在出字时按退格、删除键：卡还在，也没停').toBeVisible()
    await shot('keys-1-while-writing')
    await expectAbsent(running, { provenBy: slowRunning, message: '续写写完' }, stationTimeout({ operations: 2 }))
    await expect(editor, '写完了').toContainText('远景')
    await win.keyboard.press('Backspace')
    await win.keyboard.press('Delete')
    await expect(editor, '写完再按，卡也还在').toContainText('她数了三遍。')
    await shot('keys-2-after-writing')
    done('按了续写，退格只归正文：还在出字、写完以后都不删卡')

    // 接着：点了「停止」、没写成、点「重试」、收起错误提示：按过的那颗钮都会收走，键盘要是跟着掉到画布上，退格删的就是整张卡
    const cards = win.locator('.react-flow__node')
    const eraseKeepsTheCard = async (when) => {
      await win.keyboard.press('Backspace')
      await win.keyboard.press('Delete')
      await expect(cards, `${when}，按退格、删除键：卡还在`).toHaveCount(1)
    }
    const typeAndContinue = async (id, words) => {
      await open(id)
      await addCanvasNode(win, 'text')
      await clickOrFail(editor, '点进新的文字节点')
      await win.keyboard.type(words)
      await continueWriting()
    }
    await typeAndContinue('stopped', SLOW)
    const stoppable = await proveProbe(running, '底部「正在写」')
    await expect(win.locator('[data-text-writing]').first(), '字正在长出来').toContainText('她数了')
    await clickOrFail(running.locator('button').first(), '点「停止」')
    await expectAbsent(running, { provenBy: stoppable, message: '停下了' }, stationTimeout({ operations: 2 }))
    await eraseKeepsTheCard('点了停止')
    await win.keyboard.type('好')
    await expect(editor, '停下以后哪儿都没点，打的字进正文').toContainText('好')
    await shot('keys-3-after-stop')

    await typeAndContinue('failed', FAILS)
    const retry = cards.first().getByRole('button', { name: text('generationCommon.observability.action.retry.main') }).first()
    await expect(retry, '没写成，出了「重试」').toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
    await eraseKeepsTheCard('没写成')
    await clickOrFail(retry, '点「重试」')
    await eraseKeepsTheCard('点了重试')
    await expect(retry, '又没写成').toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
    await shot('keys-4-failed')
    await clickOrFail(cards.first().getByRole('button', { name: text('generationCommon.error.dismiss') }).first(), '收起错误提示')
    await win.keyboard.type('好')
    await expect(editor, '收起以后哪儿都没点，打的字进正文').toHaveText(/^她敲了三下门。?好$/)
    await eraseKeepsTheCard('收起错误提示')
    await shot('keys-5-after-dismiss')
    done('点停止、没写成、点重试、收起错误提示，退格都不删卡')

    // ⑤ 不认识的格式：只给看，字拿得出来
    /** 从这块字的左上角拖到右下角，按复制，返回要进剪贴板的那段字。拦在进系统剪贴板之前，不动这台机器上正复制着的东西。 */
    const copyOut = async (block) => {
      const box = await block.boundingBox()
      await win.mouse.move(box.x + 1, box.y + 4)
      await win.mouse.down()
      await win.mouse.move(box.x + box.width - 2, box.y + box.height - 2, { steps: 8 })
      await win.mouse.up()
      await win.evaluate(() => {
        window.copiedOut = null
        window.addEventListener('copy', (event) => {
          window.copiedOut = { words: String(window.getSelection()), taken: event.defaultPrevented }
          event.preventDefault()
        }, { once: true })
      })
      await win.keyboard.press('ControlOrMeta+c')
      await expect.poll(() => win.evaluate(() => window.copiedOut), { message: '按复制，走的是复制文字' }).not.toBeNull()
      const { words, taken } = await win.evaluate(() => window.copiedOut)
      expect(taken, '复制没有被画布抢走').toBe(false)
      return words.split(/\n+/).map((line) => line.trim()).filter(Boolean)
    }
    const notice = text('generationCommon.textDocument.unread')
    await open('unread')
    const unread = win.locator(NODE_UNREAD).first()
    await expect(unread, '节点里看得见字').toContainText(SECOND)
    await expect(win.locator('[data-text-node-footer="unread"]').first()).toHaveText(notice)
    const placeBefore = await unread.boundingBox()
    expect(await copyOut(unread), '节点里的原文复制得出来').toEqual([FIRST, SECOND])
    expect(await unread.boundingBox(), '拖着选字，节点没有跟着跑').toEqual(placeBefore)
    await shot('unread-1-node')
    // 字还选着、点在字下面的空处、点一下字：按退格、删除键都不删这张卡；点标题栏再按才删，撤得回来。
    const card = win.locator('.generation-canvas-v2-node[data-kind="text"]').first()
    await win.keyboard.press('Backspace')
    const { height } = await unread.boundingBox()
    await unread.click({ position: { x: 20, y: height - 6 } })
    await win.keyboard.press('Delete')
    await unread.click({ position: { x: 20, y: 16 } })
    await win.keyboard.press('Backspace')
    await win.keyboard.type('好')
    await expect(unread, '在正文里按退格，卡还在').toContainText(SECOND)
    await shot('unread-1b-after-backspace')
    const cardShown = await proveProbe(card, '这张卡')
    await clickOrFail(card.locator('header').first(), '点标题栏')
    await win.keyboard.press('Backspace')
    await expectAbsent(card, { provenBy: cardShown, message: '点标题栏再按退格，删掉这张卡' })
    await win.keyboard.press('ControlOrMeta+z')
    await expect(unread, '撤销以后卡回来，字一样').toContainText(SECOND)
    await switchWorkspace(win, 'creation', '去写作页')
    const draft = win.locator(DRAFT_UNREAD).first()
    await expect(draft, '写作页里看得见字').toContainText(SECOND)
    await expect(win.locator('[data-document-unread]').first(), '写作页说同一句话').toContainText(notice)
    expect(await copyOut(draft), '写作页的原文复制得出来').toEqual([FIRST, SECOND])
    await shot('unread-2-writing')
    await win.keyboard.type('好')
    await leaveProjectIfOpen(win)
    expect(savedNode('unread'), '节点在盘上原样').toEqual(FUTURE_NODE)
    const payload = onDisk('unread')
    expect(payload.workbenchDocuments.find((item) => item.id === payload.activeDocumentId).contentJson, '文稿在盘上原样').toEqual(UNREAD_DRAFT)
    done('不认识的格式：只给看、复制得出来、盘上原样')
    expect(pageErrors, '页面没有报错').toEqual([])
  } finally {
    await instance?.close().catch((error) => { console.error(`[close] ${error?.message || error}`) })
    await fixture.close()
    cleanupTestTemp(tempRoot)
  }
}

await walk('zh-CN', 'light')
await walk('en', 'dark')
console.log(`\n截图：${shotsDir}`)
