// 2026-09-01 · 反馈与分享中心（Settings -> About 内嵌 FeedbackShareContent + FeedbackReportCard + 画布失败节点入口）真机走查。
//
// 锁四件用户看得见的事（中英两轨，各一个隔离世界 + 本机 HTTP 接收端）：
//   ① PLACEMENT + 受控子页切换：设置 → 关于 → 反馈行点开后，FeedbackShareContent 内嵌在设置弹窗内
//      （[data-settings-dialog] 后代、非独立浮层）；在受控态下 home → share → home → feedback 切换稳定不回弹。
//   ② 分享子流：拿到一段可直接转发的话（推荐语 + 官网/GitHub 链接）并一键复制，不是裸 URL。
//   ③ 规范入口 FeedbackReportCard：自动摘要、无对话时不显示对话勾选框、可选留言、点击「查看」展开清单（含脱敏/不收项说明）、
//      点击「发送」经本机接收端拿到 NF-* 编号回执（无旧手填表单/Tally 外跳）。
//   ④ 失败面情境入口 + 对话附带开关：画布失败节点（含私有中转 vendor/model）打开独立 FeedbackReportCard 弹窗，
//      provider 收敛成 "custom"、model 丢弃、私有串零泄漏；带对话上下文打开时 [data-feedback-include-content] 默认不勾选，
//      不勾时 contentIncluded=false 且清单写明 content-checkbox-not-ticked。
//
// 用法: pnpm run build && node tests/ux/feedback-share-center.walk.mjs
import { createServer } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { dismissSplashIfPresent } from '../../evals/lib/isoApp.mjs'
import { clickOrFail, expectAbsent, expectHidden, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { openSettings, switchWorkspace } from './_shell.mjs'
import { buildWorld } from './_world.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const outDir = path.join(repoRoot, '.feedback-share-center-walk')
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

const { FEEDBACK_MANIFEST_ITEMS: ITEMS } = tsxRequire('../../electron/shared/contracts/feedback.ts', import.meta.url)

// A user-defined relay/custom vendor: its key is minted from a private internal address.
const PRIVATE_VENDOR_KEY = 'internal-proxy-corp-local'
const PRIVATE_MODEL_KEY = 'exec-secret-model'
const PROJECT_NAME = 'Feedback Walk'
const SPLASH_SEEN = { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' }

const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

async function runLocale(locale) {
  const shot = async (target, name) => {
    const file = `${locale}-${name}`
    await screenshotSettled(target, { path: path.join(outDir, file) })
    console.log(`  📸 ${file}`)
  }

  // 本机接收端：收 /v1/feedback 并返回递增编号。
  const received = []
  let sequence = 0
  const intake = createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      received.push({ url: request.url, authorization: request.headers.authorization, body })
      if (request.url === '/v1/feedback') sequence += 1
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({
        ok: true,
        ref: 'walk-ref',
        ...(request.url === '/v1/feedback' && { id: `NF-0915-${String(sequence).padStart(4, '0')}` }),
      }))
    })
  })
  await new Promise((resolve, reject) => { intake.once('error', reject); intake.listen(0, '127.0.0.1', resolve) })
  const port = intake.address().port
  const intakeEnv = { NOMI_INTAKE_ENDPOINT: `http://127.0.0.1:${port}`, NOMI_INTAKE_TOKEN: 'walk-token' }

  const logsDir = makeTempDir(`nomi-feedback-share-logs-${locale}-`)
  const started = new Date()
  const today = [started.getFullYear(), String(started.getMonth() + 1).padStart(2, '0'), String(started.getDate()).padStart(2, '0')].join('-')
  fs.writeFileSync(path.join(logsDir, `nomi-${today}.log`), `[${started.toISOString()}] INFO  main           session-start version=walk\n`)

  const world = buildWorld({
    projects: [
      {
        name: PROJECT_NAME,
        payload: {
          generationCanvas: {
            nodes: [
              {
                id: 'failed-shot',
                kind: 'image',
                title: 'Shot 1',
                categoryId: 'shots',
                position: { x: 320, y: 240 },
                size: { width: 420, height: 250 },
                status: 'error',
                error: 'Provider request failed: 502 Bad Gateway',
                prompt: 'Rainy street at night',
                meta: { modelVendor: PRIVATE_VENDOR_KEY, modelKey: PRIVATE_MODEL_KEY, imageModel: PRIVATE_MODEL_KEY },
              },
            ],
            edges: [],
            groups: [],
            selectedNodeIds: [],
          },
        },
      },
    ],
  })

  let instance
  try {
    instance = await launchNomiApp({
      name: `feedback-share-center-${locale}`,
      world,
      env: { ...intakeEnv, NODE_ENV: 'production' },
      initialLocalStorage: { ...SPLASH_SEEN, 'nomi:locale:v1': locale },
    })
    const { app, win } = instance
    await app.evaluate(({ app: electronApp }, dir) => electronApp.setAppLogsPath(dir), logsDir)
    await dismissSplashIfPresent(win)
    await app.evaluate(({ BrowserWindow }) => {
      const window_ = BrowserWindow.getAllWindows()[0]
      if (window_) { window_.setSize(1680, 1050); window_.center() }
    }).catch(() => {})

    // ── 路径 A：规范入口（设置 → 关于 → 反馈行 → 分享 Nomi / 告诉我们一件事）─────────────
    const settingsDialog = await openSettings(win, { tab: 'about', label: `${locale} 打开设置 → 关于` })
    await shot(settingsDialog, 'A01-settings-about.png')

    const feedbackEntry = settingsDialog.getByRole('button').filter({ hasText: uiText(locale, 'about.feedbackShareDescription') }).first()
    await clickOrFail(feedbackEntry, `${locale} 点关于页「反馈」行`)

    // PLACEMENT：反馈主体必须长在设置弹窗内部，且没有另开独立 dialog。
    const feedbackContent = settingsDialog.locator('[data-feedback-share-content]').first()
    await expectVisible(feedbackContent, `${locale} 反馈主体应当内嵌在设置弹窗内`)
    await expectVisible(settingsDialog.getByText(uiText(locale, 'community.homeHint'), { exact: false }).first(), `${locale} 反馈首页文案应当可见`)
    await expectVisible(settingsDialog, `${locale} 点开反馈后设置弹窗不该被关掉`)
    const dialogProbe = await proveProbe(win.getByRole('dialog'), `${locale} 设置弹窗作为 dialog 存在`)
    await expectAbsent(win.getByRole('dialog', { name: uiText(locale, 'community.title') }), {
      provenBy: dialogProbe,
      message: `${locale} 反馈与分享不该是独立 role=dialog 浮层`,
    })
    await shot(settingsDialog, 'A02-feedback-embedded-in-settings.png')

    // 分享子流（home → share → home）：验证受控页面切换不回弹 + 可转发文案 + 一键复制。
    const shareEntry = settingsDialog.getByRole('button').filter({ hasText: uiText(locale, 'community.shareNomi') }).first()
    await clickOrFail(shareEntry, `${locale} 点「分享 Nomi」`)
    const sharePage = settingsDialog.locator('[data-feedback-share-content][data-feedback-page="share"]').first()
    await expectVisible(sharePage, `${locale} 受控切换到 share 页后应当停留不回弹`)

    const shareMessageBox = settingsDialog.locator('[data-share-message]').first()
    await expectVisible(shareMessageBox, `${locale} 分享页应当渲染话术框`)
    const shareText = await shareMessageBox.innerText()
    check(shareText.includes('nomiaqm.com') && shareText.includes('github.com/aqm857886159/Nomi'), `${locale} 分享文案应当带真实官网与 GitHub 链接：${shareText}`)
    check(shareText.includes('Nomi') && shareText.replace(/https?:\/\/\S+/g, '').trim().length >= 20, `${locale} 分享文案应当是完整推荐语而非裸链接：${shareText}`)

    await win.evaluate(() => navigator.clipboard.writeText('__cleared__').catch(() => {}))
    await clickOrFail(settingsDialog.locator('[data-share-copy]').first(), `${locale} 点复制分享文案`)
    await expectVisible(settingsDialog.getByText(uiText(locale, 'community.shareMessageCopied'), { exact: false }).first(), `${locale} 复制后应当给出已复制反馈`)
    const clip = await win.evaluate(() => navigator.clipboard.readText().catch(() => '')).catch(() => '')
    if (clip) check(clip.includes('nomiaqm.com'), `${locale} 剪贴板应当包含分享链接，实际 ${JSON.stringify(clip.slice(0, 60))}`)
    await shot(settingsDialog, 'A03-share-message-copied.png')

    // 点设置页头返回，回到反馈首页。
    await clickOrFail(settingsDialog.locator('[data-model-settings-back]').first(), `${locale} 从分享页返回反馈首页`)
    await expectVisible(settingsDialog.locator('[data-feedback-share-content][data-feedback-page="home"]').first(), `${locale} 返回后应当回到反馈首页`)

    // 报告子流（home → feedback）：验证 FeedbackReportCard 内嵌渲染、自动摘要、无对话勾选框、可选留言、清单与回执。
    const reportEntry = settingsDialog.getByRole('button').filter({ hasText: uiText(locale, 'community.reportProblem') }).first()
    await clickOrFail(reportEntry, `${locale} 点「告诉我们一件事」`)
    const feedbackPage = settingsDialog.locator('[data-feedback-share-content][data-feedback-page="feedback"]').first()
    await expectVisible(feedbackPage, `${locale} 受控切换到 feedback 页后应当停留不回弹`)

    const settingsCard = settingsDialog.locator('[data-feedback-card]').first()
    await expectVisible(settingsCard, `${locale} 反馈卡应当在设置内打开`)
    const settingsSummary = (await settingsCard.locator('[data-feedback-summary]').first().innerText().catch(() => '')).trim()
    check(settingsSummary.startsWith(`${uiText(locale, 'feedbackReport.summaryFallback')} · `), `${locale} 设置入口摘要应当为中性兜底句：${settingsSummary}`)
    check(/\d{2}:\d{2}/.test(settingsSummary), `${locale} 摘要应当带时间：${settingsSummary}`)

    const attachesText = await settingsCard.locator('[data-feedback-attaches]').first().innerText()
    check(attachesText.includes(uiText(locale, 'feedbackReport.attachItem.logs')) && attachesText.includes(uiText(locale, 'feedbackReport.attachItem.catalog')), `${locale} 附带行应当写日志和模型目录：${attachesText}`)

    const sendProbe = await proveProbe(settingsCard.locator('[data-feedback-send]').first(), `${locale} 设置内反馈卡存在发送按钮`)
    await expectAbsent(settingsCard.locator('[data-feedback-include-content], input[type="checkbox"]'), {
      provenBy: sendProbe,
      message: `${locale} 非对话入口不该出现附带对话勾选框`,
    })

    const optionalNoteA = `Optional note from settings (${locale})`
    await settingsCard.locator('textarea[data-feedback-note], [data-feedback-note] textarea').first().fill(optionalNoteA)

    await clickOrFail(settingsCard.locator('[data-feedback-view]').first(), `${locale} 点「查看」展开清单`)
    const manifestA = settingsCard.locator('[data-feedback-manifest]').first()
    await expectVisible(manifestA, `${locale} 清单应当展开`)
    await manifestA.locator('[data-feedback-why]').first().waitFor({ state: 'visible' })
    const reasonsA = await manifestA.locator('[data-feedback-why]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-feedback-why')))
    check(reasonsA.includes('never-collected-by-design'), `${locale} 清单应当写明从不收集项`)
    check(reasonsA.includes('no-conversation-in-context'), `${locale} 清单应当写明无对话原因`)
    const manifestTextA = await manifestA.innerText()
    for (const needle of [PRIVATE_VENDOR_KEY, PRIVATE_MODEL_KEY, 'corp-local']) {
      check(!manifestTextA.includes(needle), `${locale} 设置入口清单不该出现私有串 ${needle}`)
    }
    await shot(settingsDialog, 'A04-feedback-report-manifest.png')

    await clickOrFail(settingsCard.locator('[data-feedback-send]').first(), `${locale} 在设置内反馈卡点「发送」`)
    const receiptElA = settingsCard.locator('[data-feedback-receipt]').first()
    await expectVisible(receiptElA, `${locale} 发送后应当显示回执编号`)
    const receiptA = (await receiptElA.innerText()).trim()
    check(/NF-\d{4}-\d{4}/.test(receiptA), `${locale} 设置入口回执应当包含编号，实际：${receiptA}`)
    await expectVisible(settingsDialog.locator('[data-feedback-share-content]').first(), `${locale} 回执应当仍留在设置弹窗内`)
    await shot(settingsDialog, 'A05-feedback-receipt.png')

    const postedA = received.find((item) => item.url === '/v1/feedback')
    check(Boolean(postedA), `${locale} 接收端应当收到路径 A 的 /v1/feedback`)
    if (postedA) {
      check(postedA.authorization === 'Bearer walk-token', `${locale} 应当携带 bearer 令牌`)
      for (const needle of [PRIVATE_VENDOR_KEY, PRIVATE_MODEL_KEY, world.rootDir, logsDir]) {
        check(!postedA.body.includes(needle), `${locale} 路径 A 报文泄漏了敏感串/路径：${needle}`)
      }
      const envA = JSON.parse(postedA.body)
      check(envA.context.surface === 'unspecified', `${locale} 设置入口 surface 应为 unspecified，实际 ${envA.context.surface}`)
      check(envA.context.contentIncluded === false, `${locale} 设置入口 contentIncluded 应为 false`)
      check(envA.context.note === optionalNoteA, `${locale} 可选留言应当传到报文里，实际 ${envA.context.note}`)
    }

    // 退出设置弹窗。
    await clickOrFail(settingsDialog.locator('[data-settings-close]').first(), `${locale} 关闭设置弹窗`)
    await expectHidden(settingsDialog, `${locale} 设置弹窗应当已关闭`)

    // ── 路径 B：画布失败节点情境入口（私有 vendor 脱敏成 custom + 独立弹窗）────────────────
    const projectCard = win.locator('[data-project-card="true"]').filter({ hasText: PROJECT_NAME }).first()
    if (await projectCard.isVisible().catch(() => false)) {
      await clickOrFail(projectCard, `${locale} 打开种子项目`)
    }
    await switchWorkspace(win, 'generation', `${locale} 切到生成工作区`)

    const failedNode = win.locator('[data-node-id="failed-shot"]').first()
    await expectVisible(failedNode, `${locale} 画布上应当渲染出失败节点`)
    const feedbackLink = failedNode.getByText(uiText(locale, 'generationCommon.error.feedback'), { exact: true }).first()
    const failedProof = await proveProbe(feedbackLink, `${locale} 失败卡上有「反馈问题」按钮`)
    await shot(win, 'B01-canvas-failed-node.png')

    await clickOrFail(feedbackLink, `${locale} 点失败卡「反馈问题」`)
    const feedbackDialog = win.getByRole('dialog', { name: uiText(locale, 'feedbackReport.title') }).first()
    await expectVisible(feedbackDialog, `${locale} 失败卡应当打开独立反馈弹窗`)
    await expectHidden(win.locator('[data-settings-tab-id]').first(), `${locale} 失败面弹窗不该带设置侧栏`)
    const modalCard = feedbackDialog.locator('[data-feedback-card]').first()
    await expectVisible(modalCard, `${locale} 弹窗内应当渲染 FeedbackReportCard`)
    const failureSummary = (await modalCard.locator('[data-feedback-summary]').first().innerText().catch(() => '')).trim()
    check(Boolean(failureSummary) && !failureSummary.startsWith(`${uiText(locale, 'feedbackReport.summaryFallback')} · `), `${locale} 失败卡摘要应当源自失败原因而非兜底句：${failureSummary}`)
    await shot(feedbackDialog, 'B02-feedback-from-failure.png')

    await clickOrFail(modalCard.locator('[data-feedback-view]').first(), `${locale} 展开失败卡清单`)
    const manifestB = modalCard.locator('[data-feedback-manifest]').first()
    await expectVisible(manifestB, `${locale} 失败卡清单应当展开`)
    const manifestTextB = await manifestB.innerText()
    for (const needle of [PRIVATE_VENDOR_KEY, PRIVATE_MODEL_KEY, 'corp-local', 'exec-secret']) {
      check(!manifestTextB.includes(needle), `${locale} 失败卡清单不该泄漏私有串 ${needle}`)
    }
    await shot(feedbackDialog, 'B03-feedback-manifest-custom.png')

    await clickOrFail(feedbackDialog.locator('[data-feedback-send]').first(), `${locale} 在失败卡弹窗点「发送」`)
    const receiptElB = feedbackDialog.locator('[data-feedback-receipt]').first()
    await expectVisible(receiptElB, `${locale} 失败卡发送后应当拿到回执编号`)
    const receiptB = (await receiptElB.innerText()).trim()
    check(/NF-\d{4}-\d{4}/.test(receiptB) && receiptB !== receiptA, `${locale} 失败卡应当拿到新编号，实际 ${receiptB}`)

    const postedB = received.filter((item) => item.url === '/v1/feedback').at(-1)
    check(Boolean(postedB), `${locale} 接收端应当收到路径 B 的 /v1/feedback`)
    if (postedB) {
      for (const needle of [PRIVATE_VENDOR_KEY, PRIVATE_MODEL_KEY, 'corp-local', 'exec-secret', world.rootDir, logsDir]) {
        check(!postedB.body.includes(needle), `${locale} 路径 B 报文泄漏了私有串/路径：${needle}`)
      }
      const envB = JSON.parse(postedB.body)
      check(envB.context.surface === 'generation', `${locale} 路径 B surface 应为 generation，实际 ${envB.context.surface}`)
      check(envB.context.provider === 'custom', `${locale} 路径 B provider 应脱敏为 custom，实际 ${JSON.stringify(envB.context.provider)}`)
      check(envB.context.model === null, `${locale} 路径 B 自定义 vendor 的 model 应被丢弃，实际 ${JSON.stringify(envB.context.model)}`)
      check(envB.context.contentIncluded === false, `${locale} 路径 B contentIncluded 应为 false`)
    }

    await expectHidden(feedbackDialog, `${locale} 回执停留后反馈弹窗应当自动关闭`)
    await expectVisible(failedNode.getByText(uiText(locale, 'generationCommon.error.feedback'), { exact: true }).first(), `${locale} 提交后失败卡上的反馈入口仍应在`)
    await expectAbsent(win.getByText(PRIVATE_VENDOR_KEY, { exact: false }), {
      provenBy: failedProof,
      message: `${locale} 画布任何可见文本都不该露出私有 vendor key`,
    })

    // ── 路径 C：对话失败上下文 → 附带对话勾选框出现且默认不勾 ────────────────────────────
    await win.evaluate(() => {
      window.dispatchEvent(new CustomEvent('nomi-open-feedback-share', {
        detail: { surface: 'agent', summary: 'Conversation failure check', errorKind: 'lane.failed', laneName: 'walk-lane' },
      }))
    })
    const laneDialog = win.getByRole('dialog', { name: uiText(locale, 'feedbackReport.title') }).first()
    await expectVisible(laneDialog, `${locale} 对话反馈弹窗应当打开`)
    const laneCheckbox = laneDialog.locator('[data-feedback-include-content] input[type="checkbox"], input[type="checkbox"][data-feedback-include-content]').first()
    await expectVisible(laneCheckbox, `${locale} 对话问题应当显示附带对话勾选框`)
    check(!(await laneCheckbox.isChecked()), `${locale} 附带对话勾选框默认必须不勾选`)

    await clickOrFail(laneDialog.locator('[data-feedback-view]').first(), `${locale} 展开对话卡清单`)
    const contentExcluded = laneDialog.locator(`[data-feedback-excluded="${ITEMS.content}"]`).first()
    await expectVisible(contentExcluded, `${locale} 清单应当列出未附带对话内容`)
    check((await contentExcluded.getAttribute('data-feedback-why')) === 'content-checkbox-not-ticked', `${locale} 未勾选时 excluded.why 应为 content-checkbox-not-ticked`)
    await shot(laneDialog, 'C01-conversation-checkbox-off-by-default.png')

    await clickOrFail(laneDialog.locator('[data-feedback-send]').first(), `${locale} 发送对话卡`)
    await expectVisible(laneDialog.locator('[data-feedback-receipt]').first(), `${locale} 对话卡应当拿到回执编号`)
    const postedC = received.filter((item) => item.url === '/v1/feedback').at(-1)
    check(Boolean(postedC), `${locale} 接收端应当收到路径 C 的 /v1/feedback`)
    if (postedC) {
      const envC = JSON.parse(postedC.body)
      check(envC.context.contentIncluded === false, `${locale} 未勾选时 contentIncluded 必须为 false`)
      check(envC.manifest.excluded.some((item) => item.what === ITEMS.content && item.why === 'content-checkbox-not-ticked'), `${locale} 报文 manifest.excluded 应当写明 content-checkbox-not-ticked`)
    }
    await expectHidden(laneDialog, `${locale} 对话反馈弹窗发送后应当自动关闭`)
  } finally {
    await instance?.close().catch(() => undefined)
    world.cleanup()
    fs.rmSync(logsDir, { recursive: true, force: true })
    intake.close()
  }
}

try {
  for (const locale of ['zh-CN', 'en']) {
    console.log(`== ${locale}`)
    await runLocale(locale)
  }
  if (failures.length) throw new Error(failures.join('\n'))
  console.log('\n✓ feedback & share center walkthrough passed (zh-CN + en)')
} catch (error) {
  console.error(`FEEDBACK SHARE CENTER WALK FAIL: ${error?.stack || error}`)
  process.exitCode = 1
}
