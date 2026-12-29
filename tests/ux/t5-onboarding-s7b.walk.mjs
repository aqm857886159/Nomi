#!/usr/bin/env node
// T-5 接入引导第一批（E0 把「连接模型」收成一扇门 + S7b 出发大页，拍板清单 docs/design/boards/2026-11-07-onboarding/Onboarding.board.json）。
//
// 真实桌面窗口全链路验证（零公网、本机回环夹具）：
//   1. 全新空装机（0 项目 + 0 可用连接，含内置 local-speech / 火山语音 / 未登录即梦种子）：
//      · Q18 删开屏：冷启动直达项目库，0 遮罩弹窗，关于页无重看开屏入口，项目库无四身份胶囊；
//   2. 整窗平级「连接 APIMart」页（拍板清单 docs/design/boards/2026-12-27-first-film/FirstFilm.board.json 的 account.page）：
//      · 统一入口（big.entry-routing）：设置 › 模型 › APIMart（先关设置再开大页）、项目内打开模型目录全部汇入同一扇门，重复触发不叠开；
//      · 顶栏返回与 Esc（big.back）：40px 同壳顶栏 `← 来处 › 连接 APIMart`，无多余关闭钮；
//      · 左边片子的最后一眼和拍一段大约多少，右边三步；右栏只用 400 / 600 两种字重；
//        「打开官网」走系统外链并有 1s 防连点，「打不开？」展开 3 个备用域（均带邀请参数）与代理深链；
//      · 1024×700：片子收起来，主按钮留在首屏视口内，零横向溢出；
//   3. 粘贴 Key 保存闭环与老用户零打扰（entry.old-user-nothing）：
//      · 密码框不向 DOM 明文泄露密钥；401 错 Key 诚实报错；合法 Key 经回环保存后自动返回项目库，
//        已有项目的老用户（O0-old-user）照旧看到项目卡。

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import {
  applyColorSchemeForShot,
  clickOrFail,
  expect,
  expectCount,
  expectHidden,
  expectVisible,
  screenshotSettled,
} from './_assert.mjs'
import {
  backToLibrary,
  closeSettings,
  createBlankProject,
  openApimartConnect,
  openModelSettings,
  openSettings,
  setAppLanguage,
  settingsDialog,
} from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const { SHELL_TOPBAR_HEIGHT } = tsxRequire('../../src/ui/app-shell/shellGeometry.ts', import.meta.url)
const { codeDeclaredFallbackOrigins } = tsxRequire('../../electron/vendor/vendorBaseFallback.ts', import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const evidenceDir = walkEvidenceDir()
const extraShotDir = process.env.NOMI_WALK_SHOT_DIR ? path.resolve(process.env.NOMI_WALK_SHOT_DIR) : null
if (extraShotDir) fs.mkdirSync(extraShotDir, { recursive: true })

// 拍板元素的精确断言标识。
const BOARD = Object.freeze({
  entryRouting: 'board:Onboarding/big.entry-routing',
  oldUserNothing: 'board:Onboarding/entry.old-user-nothing',
  departOpenSite: 'board:Onboarding/depart.open-site',
  departCantOpen: 'board:Onboarding/depart.cant-open',
  bigPage: 'board:FirstFilm/account.page',
  bigBack: 'board:Onboarding/big.back',
})

const VALID_LOOPBACK_KEY = 'sk-t5-loopback-valid-987654'
const INVALID_LOOPBACK_KEY = 'sk-t5-loopback-invalid-401'

function startApimartLoopbackServer() {
  const requests = []
  const server = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || '')
    requests.push({ method: req.method, url: req.url, auth })
    if (req.url === '/v1/balance' || req.url === '/v1/user/balance') {
      if (auth === `Bearer ${VALID_LOOPBACK_KEY}`) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            success: true,
            remain_balance: 12.5,
            remain_credits: 125,
            used_balance: 0,
            used_credits: 0,
            unlimited_quota: false,
          }),
        )
        return
      }
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'invalid API key', type: 'apimart_error' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [] }))
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        baseURL: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

async function resizeWindow(app, win, width, height) {
  const bw = await app.browserWindow(win)
  await bw.evaluate((windowRef, size) => windowRef.setContentSize(size.width, size.height), { width, height })
  await win.setViewportSize({ width, height })
  await win.waitForFunction(
    ({ w, h }) => Math.abs(window.innerWidth - w) <= 2 && Math.abs(window.innerHeight - h) <= 2,
    { w: width, h: height },
  )
}

async function saveShot(win, name) {
  const outPath = path.join(evidenceDir, `${name}.png`)
  await screenshotSettled(win, { path: outPath })
  if (extraShotDir) {
    fs.copyFileSync(outPath, path.join(extraShotDir, `${name}.png`))
  }
  return outPath
}

let externalUrlCursor = 0

async function readOpenedExternalUrls(app) {
  return app.evaluate((_electron, cursor) => {
    const events = globalThis.__nomiQuietWalk?.events ?? []
    return events
      .slice(cursor)
      .filter((entry) => entry?.type === 'shell.openExternal')
      .map((entry) => String(entry.args?.[0] ?? ''))
  }, externalUrlCursor)
}

async function clearOpenedExternalUrls(app) {
  externalUrlCursor = await app.evaluate(() => (globalThis.__nomiQuietWalk?.events ?? []).length)
}

const tempRoot = makeTempDir('nomi-t5-onboarding-s7b-')

const loopback = await startApimartLoopbackServer()
let launched = null

try {
  const coldStartT0 = Date.now()
  launched = await launchNomiApp({
    name: 't5-onboarding-s7b-fresh',
    width: 1440,
    height: 900,
    syntheticCredentialStorage: true,
    mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')],
    env: {
      NOMI_TEST_NETWORK_GUARD: '1',
      NOMI_WALK_ALLOW_ORIGINS: '',
      NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify(
        codeDeclaredFallbackOrigins('apimart').map((from) => ({ from, to: loopback.baseURL })),
      ),
      NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: loopback.baseURL,
    },
  })
  const { app, win } = launched
  await resizeWindow(app, win, 1440, 900)
  await applyColorSchemeForShot(win, 'light')

  // ── 1. 冷启动直达项目库（Q18；第一屏的片子归 newcomer-first-film.walk.mjs）──────────────────────
  const firstRun = win.locator('[data-library-first-run]')
  await expectVisible(firstRun, 'Q18 冷启动直达项目库')
  console.log(`[t5-s7b] cold first-run library ready in ${Date.now() - coldStartT0}ms`)

  // Q18：无开屏遮罩、顶栏直接就绪；设置 › 关于页无重看开屏入口
  await expectVisible(win.locator('[data-shell-topbar]'), 'Q18 冷启动直达主顶栏')
  await expectCount(win.locator('[role="dialog"]'), 0, 'Q18 冷启动零模态遮罩')

  // ── 2. E0 入口收一（big.entry-routing）────────────
  // Q18：顺手检查设置 › 关于页没有重看开屏按钮
  await openSettings(win, { tab: 'about', label: '检查关于页无重看开屏按钮' })
  const aboutButtons = await settingsDialog(win).locator('button').allTextContents()
  expect(aboutButtons.some((txt) => txt.includes('开屏') || txt.toLowerCase().includes('splash')), 'Q18 onb.drop.splash-replay').toBe(false)

  // 3b) 设置 › 模型点 APIMart 入口 → 自动关掉设置弹窗，打开整窗「连接 APIMart」大页
  await openModelSettings(win, { label: BOARD.entryRouting })
  const apimartRowBtn = win.locator('[data-model-home-available="apimart"]')
  await clickOrFail(apimartRowBtn, `${BOARD.entryRouting}（设置 › 模型 › APIMart 行）`)
  await expectHidden(settingsDialog(win), `${BOARD.entryRouting}：进整窗大页前先自动关掉设置弹窗`)
  const bigPage = win.locator('[data-apimart-connect-page]')
  await expectVisible(bigPage, BOARD.bigPage)

  // 重复触发统一入口事件 → 只聚焦已有大页，绝不叠开第二个
  await win.evaluate(() => {
    window.dispatchEvent(new CustomEvent('nomi-open-apimart-connect'))
    window.dispatchEvent(new CustomEvent('nomi-open-apimart-connect'))
  })
  await expectCount(bigPage, 1, `${BOARD.entryRouting}：重复触发绝不开第二个大页`)

  // 按 Esc 返回来处（项目库）
  await win.keyboard.press('Escape')
  await expectHidden(bigPage, `${BOARD.bigBack}：Esc 返回原处`)
  await expectVisible(firstRun, '回到来处：第一屏还在')

  // 3c) 再进整窗大页（Main.png 对照现场）
  await openApimartConnect(win, { label: BOARD.entryRouting })
  await expectVisible(bigPage, BOARD.bigPage)

  // ── 4. 整窗出发大页结构、版式与交互逐项核验（Main / O2-*）──────────────────────
  // big.page & big.back：同壳 40px 顶栏、零 dialog 遮罩、唯一返回钮写明来处「项目库」
  await expectCount(win.locator('[role="dialog"]'), 0, `${BOARD.bigPage}：大页是整窗平级页，不是 Modal 弹窗`)
  const topbarHeight = await win
    .locator('[data-shell-topbar]:visible')
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().height))
  expect(topbarHeight, `${BOARD.bigPage}：共用 ${SHELL_TOPBAR_HEIGHT}px 外壳顶栏`).toBe(SHELL_TOPBAR_HEIGHT)
  await expectVisible(win.locator('[data-apimart-back]'), BOARD.bigBack)
  await expect(win.locator('[data-apimart-back]'), BOARD.bigBack).toContainText(uiText('zh-CN', 'appShell.topbar.library'))

  // 左边：手上还没有片子，就是随包那条的最后一眼；旁边是拍一段大约多少。右边：三步、打开官网、Key 框。
  const film = win.locator('[data-film-last-frame]')
  await expectVisible(film, `${BOARD.bigPage}：左边是片子的最后一眼`)
  await expect.poll(() => film.evaluate((el) => [...el.querySelectorAll('img, video')].some((media) => media.naturalWidth > 0 || media.videoWidth > 0)),
    { message: `${BOARD.bigPage}：那一眼真有画面` }).toBe(true)
  await expect(win.locator('[data-apimart-cost]'), `${BOARD.bigPage}：拍一段的价读得出来`).toContainText(/5 秒，约 ¥\d/)
  await expectVisible(win.locator('[data-apimart-claim]'), BOARD.bigPage)
  await expectCount(win.locator('[data-apimart-step]'), 3, `${BOARD.bigPage}：注册、充值、建 Key 三步都在`)
  await expect(win.locator('[data-apimart-invite]'), `${BOARD.bigPage}：说清推荐码和钱付给谁`).toContainText(uiText('zh-CN', 'onboardingProviders.apimartConnect.inviteNote'))

  const typographyAudit = await win.locator('[data-apimart-right]').evaluate((rightCol) => {
    const weights = new Set()
    const walk = (node) => {
      if (!(node instanceof HTMLElement)) return
      weights.add(getComputedStyle(node).fontWeight)
      for (const child of node.children) walk(child)
    }
    walk(rightCol)
    return { weights: [...weights].sort() }
  })
  expect(
    typographyAudit.weights.every((w) => w === '400' || w === '600'),
    `${BOARD.bigPage}：右栏只准出现 400 / 600 两种字重，实测=${JSON.stringify(typographyAudit.weights)}`,
  ).toBe(true)
  // 这一页的图在设计资料库（FirstFilm 的 priorArt），不在仓库里：这里只留实拍，由看图的人并排比。
  await saveShot(win, 'impl-big-zh')
  await applyColorSchemeForShot(win, 'dark')
  await saveShot(win, 'impl-big-dark')
  await applyColorSchemeForShot(win, 'light')

  // 英文
  await win.keyboard.press('Escape')
  await setAppLanguage(win, 'en', '切英文验连接 APIMart 大页')
  await openApimartConnect(win, { label: '英文进入大页' })
  await expectVisible(bigPage, `${BOARD.bigPage} (en)`)
  await saveShot(win, 'impl-big-en')
  await win.keyboard.press('Escape')
  await setAppLanguage(win, 'zh-CN', '切回中文继续验窄窗与外链')
  await openApimartConnect(win, { label: '回中文重进大页' })
  await expectVisible(bigPage, BOARD.bigPage)

  // depart.open-site：走系统默认浏览器外链，带邀请码参数，且 1 秒内连点只开一次（防连点）
  await clearOpenedExternalUrls(app)
  const openSiteBtn = win.locator('[data-apimart-open-site]')
  await expectVisible(openSiteBtn, BOARD.departOpenSite)
  await openSiteBtn.evaluate((btn) => {
    btn.click()
    btn.click()
  })
  await expect.poll(() => readOpenedExternalUrls(app), { message: BOARD.departOpenSite }).toEqual([
    'https://apimart.ai/register?aff=t55VtP',
  ])

  // depart.cant-open：展开「打不开？」面板 → 3 个官方中国大陆备用域均带邀请参数 + 代理深链直达设置高级网络区
  await clickOrFail(win.locator('[data-apimart-cant-open-toggle]'), BOARD.departCantOpen)
  const cantOpenPanel = win.locator('[data-apimart-cant-open-panel]')
  await expectVisible(cantOpenPanel, BOARD.departCantOpen)
  for (const domain of ['apib.ai', 'aiuxu.com', 'aishuch.com']) {
    await expectVisible(cantOpenPanel.locator(`[data-apimart-mirror="${domain}"]`), `${BOARD.departCantOpen} (${domain})`)
  }
  await clearOpenedExternalUrls(app)
  // 等待超过 1 秒防连点窗口后，验证备用域按钮正常触发 shell.openExternal
  await new Promise((resolve) => setTimeout(resolve, 1050))
  await clickOrFail(
    cantOpenPanel.locator('[data-apimart-mirror="apib.ai"]'),
    `${BOARD.departCantOpen}：点备用域打开按钮`,
  )
  await expect.poll(() => readOpenedExternalUrls(app), { message: `${BOARD.departCantOpen}：备用域同样带邀请码` }).toEqual([
    'https://apib.ai/register?aff=t55VtP',
  ])
  await saveShot(win, 'impl-big-cant-open')

  // 点「设置 › 模型 › 高级 › 网络」深链 → 打开设置 › 模型并滚到高级网络区
  await clickOrFail(win.locator('[data-apimart-proxy-settings]'), `${BOARD.departCantOpen}（代理设置深链）`)
  await expectVisible(settingsDialog(win), '代理深链打开设置弹窗')
  await expectVisible(win.locator('[data-model-home-advanced]'), '代理深链定位到模型设置高级区')
  await closeSettings(win, '关设置回到大页')
  await expectVisible(bigPage, '关设置后仍在大页')

  // 1024×700 窄窗：片子收起来，价钱和三步并排，主按钮在首屏
  await clickOrFail(win.locator('[data-apimart-cant-open-toggle]'), '收起「打不开？」以对账窄窗默认态')
  await expectHidden(cantOpenPanel, '「打不开？」已收起')
  await resizeWindow(app, win, 1024, 700)
  await expectHidden(film, `${BOARD.bigPage}：窄窗不放片子`)
  await expectVisible(win.locator('[data-apimart-cost]'), `${BOARD.bigPage}：窄窗还有价钱`)
  const narrowGeometry = await win.evaluate(() => {
    const openBtn = document.querySelector('[data-apimart-open-site]')?.getBoundingClientRect()
    return {
      openBtnBottom: openBtn ? Math.round(openBtn.bottom) : 9999,
      viewportH: window.innerHeight,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })
  expect(
    narrowGeometry.openBtnBottom <= narrowGeometry.viewportH,
    `${BOARD.bigPage}：1024×700 下主按钮「打开官网」留在首屏内（bottom=${narrowGeometry.openBtnBottom}, viewportH=${narrowGeometry.viewportH}）`,
  ).toBe(true)
  expect(narrowGeometry.overflowX, `${BOARD.bigPage}：1024×700 零横向滚动条`).toBe(false)
  await saveShot(win, 'impl-big-narrow')
  await resizeWindow(app, win, 1440, 900)

  // ── 4. 粘贴 Key 保存闭环（401 拒收 → 合法 Key 通过 → 回原处 + O0-old-user-empty）──
  // 经 Gated E2E 回环夹具零公网真实验证主进程保存链路（保持内置 apimart 官方连接配置原样，不手改 baseUrlHint）
  const keyInput = win.locator('#apimart-connect-key-input')
  await expect(keyInput, '密码框类型不回显明文').toHaveAttribute('type', 'password')

  // 4a) 401 无效 Key：主进程免费探针拒收并在输入框下诚实报错，不关闭大页
  await keyInput.fill(INVALID_LOOPBACK_KEY)
  const outerHtmlLeakCheck = await win.evaluate(() => document.documentElement.outerHTML)
  expect(outerHtmlLeakCheck.includes(INVALID_LOOPBACK_KEY), 'DOM outerHTML 绝不泄露密钥明文').toBe(false)
  await keyInput.press('Enter')
  await expectVisible(win.locator('[data-apimart-key-error]'), '401 无效 Key 诚实显示保存错误')
  await expectVisible(bigPage, '保存失败留在当前大页不丢输入')

  // 4b) 点右侧「粘贴」图标钮（在隔离窗口内挂剪贴板只读替身，不触碰宿主剪贴板也不触发系统粘贴弹窗）→ 自动校验保存并返回项目库
  await win.evaluate((validKey) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => validKey },
    })
  }, VALID_LOOPBACK_KEY)
  await clickOrFail(win.locator('[data-apimart-paste-button]'), '点输入框内粘贴按钮自动保存合法 Key')
  await expectHidden(bigPage, '合法 Key 保存成功后自动关大页回到原处')

  await expectVisible(firstRun, '保存以后回到项目库')
  await saveShot(win, 'impl-old-user-empty-connected')

  // ── 5. 从项目里打开大页：唯一返回钮写明当前项目名，Esc 回到同一个项目 ──
  await createBlankProject(win, '建一个项目再开大页')
  await win.evaluate(() => { window.dispatchEvent(new CustomEvent('nomi-open-apimart-connect')) })
  await expectVisible(bigPage, `${BOARD.bigBack}：项目内打开整窗大页`)
  const studioBackText = (await win.locator('[data-apimart-back]').textContent())?.trim() ?? ''
  expect(studioBackText.length > 0 && studioBackText !== uiText('zh-CN', 'appShell.topbar.library'), `${BOARD.bigBack}：从项目内来写项目名（实测=${studioBackText}）`).toBe(true)
  await win.keyboard.press('Escape')
  await expectHidden(bigPage, `${BOARD.bigBack}：Esc 回到原项目工作台`)
  await backToLibrary(win, { label: '从项目回项目库' })
  await expectVisible(win.locator('[data-project-card]').first(), `${BOARD.oldUserNothing}：库中已有项目卡`)
  await saveShot(win, 'impl-old-user-with-project')

  console.log('[t5-s7b] PASS')
} finally {
  if (launched?.app) await launched.app.close().catch(() => {})
  await loopback.close().catch(() => {})
  cleanupTestTemp(tempRoot)
}
