#!/usr/bin/env node
// 真实用户任务（2026-12-24，正式版 v0.25.1 上坐实的丢字）：
//
// 模型在文字节点里写的时候，创作者补一句、去看别的项目、按停止——他自己的字都不能少，模型写的字也都找得到。
//   ① 续写跑着，回到第一段补一句：光标不跳，写完两边的字都在；撤一次先退续写，补的那句还在；
//   ② 续写写到一半回项目库，写完、关掉 Nomi 再打开：整篇都在；改一个字，后半篇不会没；
//   ③ 整篇扩写写到一半停下：原文一个字不动，写到一半的在「看结果」里，能选中复制，也能带着表格贴回来；关掉再开还在；
//   ④ 整篇扩写跑着，改了原文：改过的原文不动，写好的在「看结果」里；
//   ⑤ 整篇扩写写到一半断线：原文不动，提示说的是中途断了，不说没发出去，旁边就能看结果。
// 中文浅色、英文深色各走一遍。隔离资料、关网、模型是本机替身，一笔都不花。
// Run: pnpm run build && node tests/ux/canvas-text-node-writing.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { clickOrFail, expect, expectAbsent, expectOverlayReachable, proveProbe, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { collapseAgentPanel, leaveProjectIfOpen, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { createAgentRuntimeFixture } from './agent-runtime-fixture.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OLD = path.join(repoRoot, 'tests/fixtures/old-user-data/projects/v0.25.1-text-node/todo/.nomi/project.json')
const shotsDir = walkEvidenceDir({ checkouts: [repoRoot] })

const FIRST = '林夏把旧船票攥在手里。'
const SECOND = '远处汽笛响了两声。'
const ADDED = '她没回头。'
/** 一格都放不下的原文：新写的字起先在屏幕外面。 */
const LONG = [FIRST, ...Array.from({ length: 12 }, (_, index) => `第${index + 1}盏灯灭了。`), SECOND]
const STORY = ['她数了三遍，票根上的日期还是错的。', '江面的雾一层一层压过来，码头的灯只剩下一盏。', '她把票翻到背面，上面多出一行没见过的字。']
const SHOTS = '她站在码头。\n\n| 镜号 | 景别 |\n| --- | --- |\n| 1 | 远景 |\n\n她把票翻到背面，上面多出一行没见过的字，江面的雾一层一层压过来，码头的灯只剩下一盏，远处有人喊她的名字，声音被风吹散了，她没有应，只把帽檐又压低了一点。'
const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const EXPAND = '[data-preset="expand"]'
const BODY = '.generation-canvas-v2-node[data-kind="text"] .ProseMirror'

const wordsOf = (node) => (node.type === 'text' ? node.text : (node.content ?? []).map(wordsOf).join(''))
/** 一个项目一张文字卡，写着这几段。 */
function payloadWith(words, meta) {
  const { payload } = JSON.parse(fs.readFileSync(OLD, 'utf8'))
  const [node] = payload.generationCanvas.nodes
  payload.generationCanvas.nodes = [{
    id: node.id, kind: 'text', title: node.title, position: node.position, size: node.size, prompt: '', references: [], history: [],
    status: 'idle', meta, categoryId: node.categoryId, contentJson: { type: 'doc', content: words.map(paragraph) },
  }]
  return payload
}

async function walk(locale, scheme) {
  const text = (key) => uiText(locale, key)
  const say = (key) => text(`generationCommon.textDocument.${key}`)
  const tempRoot = makeTempDir(`canvas-text-writing-${locale}-`)
  const append = { textGenMode: 'append' }
  const world = buildWorld({
    rootDir: tempRoot,
    builtinSeeds: false,
    projects: [
      { id: 'beside', name: 'type while it writes', payload: payloadWith(LONG, append) },
      { id: 'away', name: 'leave while it writes', payload: payloadWith([FIRST, SECOND], append) },
      { id: 'stop', name: 'stop halfway', payload: payloadWith([FIRST, SECOND], {}) },
      { id: 'edit', name: 'edit the original', payload: payloadWith([FIRST, SECOND], {}) },
      { id: 'drop', name: 'connection drops', payload: payloadWith([FIRST, SECOND], {}) },
    ],
  })
  const saved = (id) => {
    const project = world.projects.find((item) => item.id === id)
    return JSON.parse(fs.readFileSync(path.join(project.lastKnownRootPath, '.nomi/project.json'), 'utf8')).payload.generationCanvas.nodes[0]
  }
  const savedWords = (id) => wordsOf(saved(id).contentJson)
  const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir: world.settingsDir })
  fixture.respond({ label: '续写', match: (body) => JSON.stringify(body).includes('接着往下写'), reply: { type: 'stream', text: STORY.join('\n\n'), chunkChars: 4, intervalMs: 400 } })
  fixture.respond({ label: '扩写', match: () => true, reply: { type: 'stream', text: SHOTS, chunkChars: 6, intervalMs: 400 } })
  let instance
  let connected = true
  const launch = async () => {
    instance = await launchNomiApp({
      name: `canvas-text-writing-${locale}`,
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
    instance.win.on('pageerror', (error) => pageErrors.push(error.message))
  }
  const pageErrors = []
  try {
    await launch()
    const shot = (name) => screenshotSettled(instance.win, { path: path.join(shotsDir, `${locale}-${name}.png`) })
    const done = (what) => console.log(`✓ ${locale} ${what}`)
    const at = (selector) => instance.win.locator(selector).first()
    const body = () => at(BODY)
    const open = async (id) => {
      await leaveProjectIfOpen(instance.win)
      await clickOrFail(at(`[data-project-card="true"][data-project-id="${id}"]`), `打开项目 ${id}`)
      await switchWorkspace(instance.win, 'generation', '去画布')
      await collapseAgentPanel(instance.win)
    }
    /** 正文里看得见的字，一段一个，空的不算。 */
    const seen = async () => (await body().locator('p').allInnerTexts()).map((words) => words.trim()).filter(Boolean)
    const expectSeen = (words, message) => expect.poll(seen, { message, timeout: stationTimeout({ operations: 2 }) }).toEqual(words)
    /** 点进节点，点发送（或者点一个预设），等到新的字真的出来。 */
    const send = async (button = '[data-text-composer="send"]') => {
      await clickOrFail(body().locator('p').last(), '点进文字节点')
      await clickOrFail(at(`[data-text-process-box] ${button}`), `点 ${button}`)
      await expect(at('[data-text-writing]'), '新写的字出来了').toContainText(/\S/, { timeout: stationTimeout({ operations: 2 }) })
    }
    const running = () => at('[data-text-node-footer="running"]')
    const untilWritten = async (wasRunning) => expectAbsent(running(), { provenBy: wasRunning, message: '写完了' }, stationTimeout({ operations: 4 }))
    const kept = async (line) => {
      await expect(at('[data-text-node-footer="kept"]'), '底部说清楚没有换').toContainText(say(line), { timeout: stationTimeout({ operations: 2 }) })
      await clickOrFail(at('[data-text-see-result]'), '看结果')
      const result = at('[data-text-written-result]')
      await expectOverlayReachable(result, '「看结果」')
      return result
    }

    // ① 边写边打字
    await open('beside')
    await send()
    const newest = await at('[data-text-writing] .ProseMirror').boundingBox()
    const card = await at('.generation-canvas-v2-node[data-kind="text"]').boundingBox()
    expect(newest.y + newest.height, '原文比一格长，新写的字也看得见').toBeLessThanOrEqual(card.y + card.height + 1)
    await shot('beside-1-writing')
    const besideRunning = await proveProbe(running(), '底部「正在写」')
    await body().evaluate((element) => { element.closest('section')?.scrollTo({ top: 0 }) })
    await clickOrFail(body().locator('p').first(), '点进第一段')
    await instance.win.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
    await instance.win.keyboard.type(ADDED, { delay: 120 })
    await shot('beside-2-typed')
    await expect(at('[data-text-writing]'), '打完字，它还在写').toBeVisible()
    await untilWritten(besideRunning)
    const mine = [FIRST + ADDED, ...LONG.slice(1)]
    await expectSeen([...mine, ...STORY], '补的那句和续写的都在')
    await shot('beside-3-done')
    await instance.win.keyboard.press('ControlOrMeta+z')
    await expectSeen(mine, '撤一次退掉续写，补的那句还在')
    await instance.win.keyboard.press('ControlOrMeta+Shift+z')
    await expectSeen([...mine, ...STORY], '重做，续写回来')
    await leaveProjectIfOpen(instance.win)
    expect(savedWords('beside'), '盘上和屏幕上一样').toBe([...mine, ...STORY].join(''))
    done('边写边打字：两边的字都在，撤一次只退续写')

    // ② 写到一半走开，写完、关掉再打开
    await open('away')
    await send()
    await leaveProjectIfOpen(instance.win)
    expect(savedWords('away'), '走开的时候还没写完').not.toContain(STORY[2])
    await expect.poll(() => saved('away').status, { message: '人不在，也写完了', timeout: stationTimeout({ operations: 4 }) }).toBe('success')
    const whole = [FIRST, SECOND, ...STORY]
    expect(savedWords('away'), '写完的整篇在盘上').toBe(whole.join(''))
    await instance.shutdown()
    await launch()
    await open('away')
    await expectSeen(whole, '关掉再打开，整篇都在')
    await clickOrFail(body().locator('p').first(), '点进第一段')
    await instance.win.keyboard.type('好')
    await shot('away-reopened')
    await leaveProjectIfOpen(instance.win)
    expect(savedWords('away').replace('好', ''), '改一个字，后半篇还在').toBe(whole.join(''))
    done('写到一半走开：写完、关掉再打开，整篇都在，改一个字不丢后半篇')

    // ③ 整篇扩写停在半路
    await open('stop')
    await send(EXPAND)
    await expect(instance.win.locator('[data-text-writing] td').last(), '写到表格了').toContainText('远景', { timeout: stationTimeout({ operations: 2 }) })
    await shot('stop-1-writing')
    await expectSeen([FIRST, SECOND], '写的时候原文还是原文')
    await clickOrFail(running().getByText(text('generationCommon.textProcess.stop'), { exact: true }), '停止')
    let result = await kept('unfinished')
    await expectSeen([FIRST, SECOND], '停下以后原文一个字没动')
    await expect(result).toContainText('远景')
    await shot('stop-2-see-result')
    // 选中浮层里的一段按复制：画布不抢这个键，拿到的是这段字，不是这张卡。
    // 真按键看完就拦下，复制另发一个事件去问，都不进系统剪贴板：不动这台机器上正复制着的东西。
    await instance.win.evaluate(() => {
      window.copyKeyTaken = null
      window.addEventListener('keydown', function look(event) {
        if (event.key.toLowerCase() !== 'c') return
        window.copyKeyTaken = event.defaultPrevented
        event.preventDefault()
        window.removeEventListener('keydown', look)
      })
      navigator.clipboard.write = async ([item]) => { window.writtenOut = await (await item.getType('text/html')).text() }
    })
    await result.locator('p').first().click({ clickCount: 3 })
    await instance.win.keyboard.press('ControlOrMeta+c')
    expect(await instance.win.evaluate(() => window.copyKeyTaken), '复制没有被画布抢走').toBe(false)
    expect(await result.locator('.ProseMirror').evaluate((element) => {
      const clipboardData = new DataTransfer()
      element.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }))
      return clipboardData.getData('text/plain').trim()
    }), '选中一段按复制，拿到的是这段字').toBe('她站在码头。')
    await clickOrFail(at('[data-text-written-copy]'), '复制')
    await expect(at('[data-text-written-copy]')).toHaveText(text('generationCommon.error.copied'))
    const copied = await instance.win.evaluate(() => window.writtenOut)
    const half = await result.locator('.ProseMirror').innerText()
    await leaveProjectIfOpen(instance.win)
    expect(savedWords('stop'), '盘上的原文没动（接在后面的图片拿到的就是它）').toBe(FIRST + SECOND)
    await instance.shutdown()
    await launch()
    await open('stop')
    result = await kept('unfinished')
    expect(await result.locator('.ProseMirror').innerText(), '关掉再打开，写到一半的那份还在').toBe(half)
    await instance.win.keyboard.press('Escape')
    await clickOrFail(body().locator('p').last(), '点进原文末尾')
    await instance.win.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
    await body().evaluate((element, html) => {
      const data = new DataTransfer()
      data.setData('text/html', html)
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, copied)
    await expect(body().locator('td').last(), '贴回来还是表格').toContainText('远景')
    await shot('stop-3-pasted')
    done('整篇扩写停下：原文不动，半份在「看结果」，关掉再开还在，复制贴回还是表格')

    // ④ 整篇扩写跑着，改了原文
    await open('edit')
    await send(EXPAND)
    const editRunning = await proveProbe(running(), '底部「正在写」')
    await clickOrFail(body().locator('p').last(), '点进原文')
    await instance.win.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
    await instance.win.keyboard.type(ADDED)
    await untilWritten(editRunning)
    result = await kept('edited')
    await expectSeen([FIRST, SECOND + ADDED], '改过的原文没有被换掉')
    await expect(result, '写好的一整份在这里').toContainText('只把帽檐又压低了一点。')
    await shot('edit-see-result')
    await leaveProjectIfOpen(instance.win)
    expect(savedWords('edit')).toBe(FIRST + SECOND + ADDED)
    done('整篇扩写时改了原文：原文不动，写好的在「看结果」')

    // ⑤ 写到一半断线
    await open('drop')
    await send(EXPAND)
    await fixture.close()
    connected = false
    const failed = at('.generation-canvas-v2-node[data-kind="text"][data-status="error"]')
    await expect(failed, '断线，出错误提示').toBeVisible({ timeout: stationTimeout({ operations: 3 }) })
    await expect(failed, '说的不是没发出去').not.toContainText(text('generationCommon.observability.error.network.hint'))
    await shot('drop-1-error')
    await clickOrFail(at('[data-text-see-result]'), '看结果')
    await expectOverlayReachable(at('[data-text-written-result]'), '错误提示里的「看结果」')
    await expect(at('[data-text-written-result]')).toContainText('她站在码头。')
    await shot('drop-2-see-result')
    await leaveProjectIfOpen(instance.win)
    expect(savedWords('drop'), '断线，原文没动').toBe(FIRST + SECOND)
    done('写到一半断线：原文不动，提示说中途断了，收到的在「看结果」')
    expect(pageErrors, '页面没有报错').toEqual([])
  } finally {
    await instance?.close().catch((error) => { console.error(`[close] ${error?.message || error}`) })
    if (connected) await fixture.close()
    cleanupTestTemp(tempRoot)
  }
}

await walk('zh-CN', 'light')
await walk('en', 'dark')
console.log(`\n截图：${shotsDir}`)
