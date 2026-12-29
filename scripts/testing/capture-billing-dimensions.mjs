// Capture the Chinese quotation states in a real development window, stopping at cancellation.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const head = '20b010939d062ecab5a90740d4e2ae14f7bd7406'
assert.equal(process.platform, 'win32')
assert.equal(process.versions.node.split('.')[0], '24')
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch')
assert.equal(process.env.GITHUB_REPOSITORY, 'aqm857886159/Nomi')
assert.equal(process.env.GITHUB_REF, 'refs/heads/test/windows-assistant-scenarios')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.ok(process.env.NOMI_GATES_LOCK_TOKEN)
assert.equal(process.argv.length, 2)
const root = fs.realpathSync(process.cwd())
assert.equal(root, fs.realpathSync(path.join(process.env.GITHUB_WORKSPACE, 'source')))
const temp = fs.realpathSync(process.env.RUNNER_TEMP)
const run = fs.mkdtempSync(path.join(temp, 'quotes-'))
const output = path.join(temp, 'visual-dimensions')
fs.mkdirSync(output)
const proof = {
  head, verifier: process.env.GITHUB_SHA, kind: 'development', fixture: 'local-only',
  viewport: { width: 1440, height: 900 }, result: 'incomplete', phase: 'setup', captures: [],
}
function save(phase) {
  proof.phase = phase
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(proof, null, 2) + '\n')
}
save('setup')
const subdir = name => {
  const p = path.join(run, name)
  fs.mkdirSync(p)
  return p
}
// Drop workflow secrets, account settings, external endpoints and proxy overrides before fixture imports.
for (const key of Object.keys(process.env)) {
  if (!/^(path|pathext|systemroot|windir|comspec|systemdrive|programfiles(?:\(x86\))?|programw6432|processor_architecture|number_of_processors|os)$/i.test(key)) delete process.env[key]
}
const tmp = subdir('tmp')
const home = subdir('home')
const net = path.join(run, 'network.jsonl')
Object.assign(process.env, {
  TEMP: tmp, TMP: tmp, TMPDIR: tmp, USERPROFILE: home, HOME: home,
  APPDATA: subdir('roaming'), LOCALAPPDATA: subdir('local'),
  NOMI_WALK_OUT: subdir('shots'), EVIDENCE_DIR: subdir('feel'), NOMI_WALK_NET_LOG: net,
  NOMI_TEST_NETWORK_GUARD: '1', NOMI_DISABLE_AUTO_UPDATE: '1', NO_PROXY: '127.0.0.1,localhost,::1',
  GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
  NOMI_INTAKE_ENDPOINT: '', NOMI_INTAKE_TOKEN: '',
})
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim()
function checkHead() {
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', '只能使用干净的、已经构建好的独占树')
}
save('source')
checkHead()
const digest = b => createHash('sha256').update(b).digest('hex')
const ux = path.join(root, 'tests', 'ux')
const original = fs.readFileSync(path.join(ux, 'cheap-first-card.walk.mjs'), 'utf8').replace(/\r\n/g, '\n')
const originalSHA = digest(original)
proof.walkSHA256 = originalSHA
save('fixture-source')
assert.equal(originalSHA, '9cf5166c02e9d2a395ae8c7b41ed6d64a0133463849ac4c1d7f32f0efcd8c4e3', '原走查变化，先核对再用')
// 直接引用原第 1–131 行的夹具、电影镜头、原价与断言。不执行 walk 主体或它的生成环节。
const lib = path.join(run, 'quote-fixture.mjs')
const prefix = original.split('\n').slice(0, 131).join('\n')
assert.ok(prefix.endsWith('officialVendorOrigin: true })'))
const imports = prefix.replace(/from '(\.\/[^']+\.mjs)'/g, (_, file) => 'from ' + JSON.stringify(pathToFileURL(path.resolve(ux, file)).href))
fs.writeFileSync(lib, imports + '\nexport { freshWalk, armCanvasBridges, openCanvas, present, shots, film, pointerAway, expectTierCard, CANVAS_PANEL, CARD_PARAMS, LINE_TEXT, words, clickOrFail, expect, closeSpendCard, recorded }\n', {flag:'wx'})
const { freshWalk, armCanvasBridges, openCanvas, present, shots, film, pointerAway, expectTierCard, CANVAS_PANEL, CARD_PARAMS, LINE_TEXT, words, clickOrFail, expect, closeSpendCard, recorded } = await import(pathToFileURL(lib).href)
save('loopback')
const walk = await freshWalk('cheap-first-same-size')
const locale = 'zh-CN'
const viewport = proof.viewport
function guard() {
  const entries = fs.readFileSync(net, 'utf8').trim().split(/\r?\n/).map(s => JSON.parse(s))
  proof.network = {
    launches: walk.report.launches.length,
    blocked: entries.filter(e => e.kind === 'blocked').length,
    errors: entries.filter(e => e.kind === 'guard-error').length,
  }
  for (const {pid,packaged} of walk.report.launches) {
    assert.equal(packaged, false)
    const hit = entries.find(x => x.kind === 'guard-loaded' && x.pid === pid && x.processType === 'browser')
    for (const layer of ['fetch','http','https','socket','chromium']) assert.ok(hit?.layers?.includes(layer), '缺网络拦截层 ' + layer)
  }
  assert.equal(proof.network.blocked + proof.network.errors, 0)
  assert.equal(fs.readFileSync(path.join(walk.userDataDir, '.nomi-walk-credential-source'),'utf8'), 'synthetic')
  assert.equal(walk.fixture.images.length, 0)
  assert.equal(walk.fixture.videos.length, 0)
  assert.equal(walk.report.paidCalls, 0)
}
let failure
try {
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(walk.fixture.baseURL).hostname))
  // 与 openFresh 相同的初始化，拿到 app 供只读原生窗口核对。余额与官方 many 相同。
  save('fresh-profile')
  await walk.start({ first: true })
  guard()
  await walk.stopApp()
  save('fixture-credentials')
  await walk.fixture.installCatalog()
  walk.fixture.setAccountCredits(200)
  save('workspace')
  const {app,win} = await walk.start()
  guard()
  save('viewport')
  await armCanvasBridges(win)
  await walk.resizeWindow(viewport.width, viewport.height)
  const windowRef = await app.browserWindow(win)
  const cdp = await win.context().newCDPSession(win)
  // Playwright setViewportSize 默认把 DPR 设回 1。此后只设置渲染密度，不调用页面缩放或图像处理。
  await cdp.send('Emulation.setDeviceMetricsOverride', {...viewport, deviceScaleFactor:2, mobile:false})
  const checkSize = async () => {
    const native = await windowRef.evaluate(w => ({size: w.getContentSize(), zoom: w.webContents.getZoomFactor()}))
    // The host may clamp the outer window on a small monitor. Validate the full Chromium surface.
    assert.equal(native.zoom, 1)
    native.clamped = native.size[0] !== viewport.width || native.size[1] !== viewport.height
    const page = await win.evaluate(() => [innerWidth,innerHeight,devicePixelRatio,visualViewport.scale])
    proof.lastGeometry = {native,page}
    assert.deepEqual(page, [1440,900,2,1])
    return {native,page}
  }
  await checkSize()
  save('new-project')
  await walk.newProject()
  await openCanvas(win)
  // Keep the DPR override and the full-surface capture on one CDP session.
  // The Playwright page session has a separate 1x viewport override.
  const { waitForVisualQuiescence } = await import(pathToFileURL(path.join(ux, '_assert.mjs')).href)
  const { installFeelObserver } = await import(pathToFileURL(path.join(ux, '_feel-observer.mjs')).href)
  const journey = 'pi-' + walk.report.name
  const observer = installFeelObserver(win, { name: journey })
  async function readSurface() {
    await win.evaluate(() => document.fonts.ready.then(() => undefined))
    await waitForVisualQuiescence(win)
    // The observer's waitForFunction checkpoint can restore Playwright's 1x override.
    const dpr = await win.evaluate(() => devicePixelRatio)
    proof.dprAfterWait = dpr
    if (dpr === 1) {
      await cdp.send('Emulation.clearDeviceMetricsOverride')
      await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 2, mobile: false })
      await waitForVisualQuiescence(win.mainFrame())
    }
    const geometry = await checkSize()
    guard()
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: false,
    })
    const png = Buffer.from(data, 'base64')
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    assert.equal(png.toString('ascii',12,16), 'IHDR')
    const pixels = [png.readUInt32BE(16),png.readUInt32BE(20)]
    proof.lastPixels = pixels
    const after = await checkSize()
    assert.deepEqual(after.page, geometry.page)
    assert.deepEqual(pixels,[2880,1800])
    guard()
    return { geometry, png, pixels }
  }
  save('surface-preflight')
  // The blank canvas is not evidence. Fail before the first offer if 2x is unavailable.
  proof.preflightPixels = (await readSurface()).pixels
  const offer = async count => {
    try {
      return await present(walk, win, {locale,kind:'video',aspectRatio:'9:16',shots: count === 3 ? shots(locale) : film(count),tier:true})
    } catch (error) {
      // Existing presenter records the first request only after sendCanvas returns.
      proof.offerFailure = {
        stage: /^Timed out waiting for S_CHEAP_\d+ draft request$/.test(error?.message ?? '') ? 'wait-first-post'
          : /^Timed out waiting for S_CHEAP_\d+ draft result$/.test(error?.message ?? '') ? 'wait-draft-result' : 'unclassified',
        requests: walk.fixture.requests.length,
      }
      try {
        const { ERROR_BAR, USER_BUBBLE } = await import(pathToFileURL(path.join(ux,'agent-runtime-walk-support.mjs')).href)
        const { uiText } = await import(pathToFileURL(path.join(ux,'full-walk/invariants.mjs')).href)
        const panel = win.locator(CANVAS_PANEL)
        const alert = panel.locator(ERROR_BAR + ':visible').first()
        proof.offerFailure.userBubbles = await panel.locator(USER_BUBBLE + ':visible').count()
        proof.offerFailure.errorBar = await alert.isVisible()
        if (proof.offerFailure.errorBar) {
          // Match only fixed codes on this synthetic run. Never copy text, paths or stack traces.
          const details = alert.getByRole('button', { name: uiText(locale, 'generationCommon.error.technicalDetails'), exact:true })
          if (await details.isVisible() && await details.getAttribute('aria-expanded') === 'false') await details.click({timeout:1000})
          const codes = ['agent_lane_conversation_private_access','agent_lane_workspace_stale','agent_lane_closed',
            'agent_lane_opening','agent_lane_execute_failed','project_binding_stale','project_identity_unavailable',
            'credential_locked','selected text model is unavailable','ERR_MODULE_NOT_FOUND','MODULE_NOT_FOUND','ECONNREFUSED']
          proof.offerFailure.uiCodes = await alert.evaluateAll((nodes,known) =>
            known.filter(code => nodes.some(node => node.textContent?.includes(code))),codes)
        }
      } catch { proof.offerFailure.inspection = 'unavailable' }
      throw error
    }
  }
  const snap = async (current,count,selected,label) => {
    save(label + '-quote')
    await pointerAway(win)
    const tier = await expectTierCard(current.card,{locale,selected,seconds:count*5,count})
    if(count === 3) assert.doesNotMatch(await current.card.innerText(),/[¥$]/)
    await expect(current.card.locator(CARD_PARAMS)).toContainText('Seedance 2.0 Mini')
    const group = win.locator(CANVAS_PANEL+' [data-v4-block="generation-receipt-pointers"][data-operation-id="'+current.operationId+'"] [data-node-pointer-group="line"]')
    const lines = group.locator('[data-node-pointer="line"]')
    await expect(lines).toHaveCount(count)
    if(count === 3) for(const [i,text] of words(locale).entries()) await expect(lines.nth(i)).toContainText(LINE_TEXT(locale,text))
    if(count === 30) await expect(group).toHaveAttribute('data-line-columns','2')
    save(label + '-pixels')
    const { geometry, png, pixels } = await readSurface()
    const file = path.join(walk.outputDir, String(walk.report.screenshots.length + 1).padStart(2,'0') + '-' + label + '.png')
    fs.writeFileSync(file, png, { flag: 'wx' })
    await observer.checkpoint(journey + ':screenshot:' + path.basename(file), file)
    walk.report.screenshots.push(file)
    const flow = await win.locator(CANVAS_PANEL+' [data-v4-flow]').boundingBox()
    const box = await group.boundingBox()
    const rects = await lines.evaluateAll(nodes => nodes.map(node => {
      const {x,y,width,height}=node.getBoundingClientRect()
      return {id:node.getAttribute('data-node-pointer-id'),x,y,width,height}
    }))
    const name = path.basename(file)
    assert.equal(name, ['01-first-480-zh.png','02-first-720-zh.png','03-many-30-zh.png'][proof.captures.length])
    fs.writeFileSync(path.join(output,name),png,{flag:'wx'})
    proof.captures.push({file:name,sha256:digest(png),pixels,count,selected,geometry,flow,box,
      primaryBox:tier.primaryBox,cardHeight:tier.height,rows:rects.length,
      distinctNodes:new Set(rects.map(r=>r.id).filter(Boolean)).size})
    save(label + '-rows')
    assert.equal(rects.length,count)
    assert.equal(new Set(rects.map(r=>r.id).filter(Boolean)).size,count,'应为独立节点')
    for(const rect of [box,...rects]) {
      assert.ok(rect.width>0 && rect.height>0)
      assert.ok(rect.y>=flow.y-1 && rect.y+rect.height<=flow.y+flow.height+1,'行必须完整落在可视区')
      assert.ok(rect.x>=-1 && rect.x+rect.width<=viewport.width+1)
      assert.ok(rect.y>=-1 && rect.y+rect.height<=viewport.height+1)
    }
    return tier
  }
  const dismiss = async current => {
    await closeSpendCard(current.card, '看完报价后取消')
    await recorded(current.turnDone.received,'取消已返回')
    await current.waitForTurnEnd()
    guard()
  }
  save('first-offer')
  const first = await offer(3)
  const low = await snap(first,3,'480p','first-480-zh')
  save('change-tier')
  await clickOrFail(first.card.locator('[data-v4-tier="720p"]'),'点 720p')
  const high = await snap(first,3,'720p','first-720-zh')
  assert.equal(high.height,low.height)
  assert.equal(high.primaryBox.width,low.primaryBox.width)
  save('cancel-first')
  await dismiss(first)
  save('many-offer')
  const many = await offer(30)
  assert.notEqual(many.operationId,first.operationId)
  await snap(many,30,'480p','many-30-zh')
  save('cancel-many')
  await dismiss(many)
  assert.equal(proof.captures.length,3)
  await cdp.detach()
  save('close')
} catch (error) {
  failure = error
  proof.failure = error?.name === 'AssertionError' ? 'assertion' : error?.name === 'TimeoutError' ? 'timeout' : 'capture'
  save(proof.phase)
} finally {
  await walk.finish(failure, { collect: () => {
    guard()
    checkHead()
  } })
  const report = walk.report
  proof.requests = { text: report.textRequests, images: report.imageRequests, videos: walk.fixture.videos.length, paid: report.paidCalls }
  proof.result = !failure && !process.exitCode && report.result === 'passed' ? 'passed' : 'failed'
  save(proof.result === 'passed' ? 'complete' : proof.phase)
  if (proof.result !== 'passed') process.exitCode = 1
}
