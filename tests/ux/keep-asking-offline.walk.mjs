// 免费走查：点生成拿到任务号后断网两分钟（假供应商直接关端口断连接，两分钟等待用假时钟推进：
// 主进程 _walkMainClock.cjs + 渲染进程 page.clock，避免中英两轮空等 4 分钟真时间），再恢复连接，
// 确认成片自动落回节点、绝不出现「待取回」、供应商自始至终只收到 1 次提交。
// 用法：node tests/ux/keep-asking-offline.walk.mjs [--out /仓库外目录] [--locale zh|en]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { expect, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { startFakeApimartServer, writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { createBlankProject, imageResultReady, selectOrAddCanvasNode, submitSelectedNodeGeneration } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OFFLINE_DURATION_MS = 120_000
const CLOCK_STEP_MS = 2_000

function parseLocales(argv) {
  let localeArg = null
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--locale' && argv[i + 1]) localeArg = argv[++i]
    else if (arg.startsWith('--locale=')) localeArg = arg.slice('--locale='.length)
  }
  return localeArg === 'en' ? ['en'] : localeArg === 'zh' || localeArg === 'zh-CN' ? ['zh-CN'] : ['zh-CN', 'en']
}

const out = walkEvidenceDir('keep-asking-offline')
const locales = parseLocales(process.argv.slice(2))
fs.mkdirSync(out, { recursive: true })

async function advanceBothClocks(app, page, totalMs) {
  const steps = Math.max(1, Math.ceil(totalMs / CLOCK_STEP_MS))
  for (let i = 0; i < steps; i += 1) {
    const stepMs = Math.min(CLOCK_STEP_MS, totalMs - i * CLOCK_STEP_MS)
    await app.evaluate((_electron, ms) => globalThis.__nomiWalkClock.advance(ms), stepMs)
    await page.clock.runFor(stepMs)
  }
}

async function runLocale(locale) {
  const tag = locale === 'en' ? 'en' : 'zh'
  const tempRoot = makeTempDir(`nomi-keep-asking-offline-${tag}-`)
  const settingsDir = path.join(tempRoot, 'settings')
  const userDataDir = path.join(tempRoot, 'user-data')
  const projectsDir = path.join(tempRoot, 'projects')
  for (const dir of [settingsDir, userDataDir, projectsDir]) fs.mkdirSync(dir, { recursive: true })

  const fakeVendor = await startFakeApimartServer({ pendingPolls: 2 })
  fakeVendor.setProcessingHold(true)
  writeFakeApimartCatalog(settingsDir, userDataDir, fakeVendor.origin)

  let launched = null
  try {
    launched = await launchNomiApp({
      name: `keep-asking-offline-${tag}`,
      tempRoot,
      settingsDir,
      userDataDir,
      projectsDir,
      syntheticCredentialStorage: true,
      viewportSize: { width: 1280, height: 800 },
      mainRequire: [
        path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs'),
        path.join(repoRoot, 'tests/ux/_quietWalk.cjs'),
        path.join(repoRoot, 'tests/ux/_walkMainClock.cjs'),
      ],
      env: {
        NOMI_TEST_NETWORK_GUARD: '1',
        NOMI_WALK_ALLOW_ORIGINS: '',
        NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '',
        NOMI_WALK_NET_LOG: path.join(out, `network.${tag}.jsonl`),
        NOMI_DISABLE_AUTO_UPDATE: '1',
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fakeVendor.origin }]),
        NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fakeVendor.origin,
      },
      initialLocalStorage: {
        'nomi:locale:v1': locale,
        'nomi-color-scheme': 'light',
        'nomi:splash:v1': 'seen',
        'nomi:journey-tour:v1': 'seen',
        'nomi:canvas-gesture-hint:v1': 'seen',
      },
    })
    const { app, win } = launched
    win.setDefaultTimeout(stationTimeout({ operations: 4 }))
    await win.clock.install()

    await createBlankProject(win, `[${tag}] create blank project`)
    await selectOrAddCanvasNode(win, 'image', `[${tag}] add image node`)
    await submitSelectedNodeGeneration(win, {
      prompt: `KEEP_ASKING_OFFLINE_${tag}: 雨后街道霓虹倒影`,
      label: `[${tag}] submit image generation`,
    })

    // 等假供应商收下提交并至少返回过一次 processing，确保任务号已到手。
    await expect.poll(() => fakeVendor.created.length, {
      message: `[${tag}] 假供应商应收到 1 次提交`,
      timeout: stationTimeout({ operations: 3 }),
    }).toBe(1)
    await expect.poll(() => fakeVendor.hits.some((hit) => hit.url.startsWith('/v1/tasks/')), {
      message: `[${tag}] 应已开始查结果`,
      timeout: stationTimeout({ operations: 3 }),
    }).toBe(true)

    // 断网：直接关闭假供应商监听端口，模拟持续两分钟断连（用假时钟推进 120s）。
    await fakeVendor.setOffline(true)
    await advanceBothClocks(app, win, 10_000)

    const statusBar = win.locator('[data-generation-status][data-phase="generating"]').first()
    const waitingText = uiText(locale, 'generationCommon.observability.progress.waitingForNetwork')
    await expect(statusBar, `[${tag}] 断网时应沿用进行中状态行并显示等网提示`).toContainText(waitingText)
    const offlineShot = path.join(out, `01-offline.${tag}.png`)
    await screenshotSettled(win, { path: offlineShot })

    // 继续断网走满两分钟（共 120s），确认仍保持等网且不落可找回/错误态。
    await advanceBothClocks(app, win, OFFLINE_DURATION_MS - 10_000)
    await expect(statusBar, `[${tag}] 断网满两分钟后仍应保持进行中等网，不落待取回`).toContainText(waitingText)
    await expect(win.locator('[data-generation-status]').first(), `[${tag}] 断网期间状态行阶段仍应为 generating`).toHaveAttribute('data-phase', 'generating')

    // 恢复网络与供应商成片：不点任何按钮，推进假时钟让轮询自动接回并落地。
    fakeVendor.setProcessingHold(false)
    await fakeVendor.setOffline(false)
    await expect.poll(async () => {
      await advanceBothClocks(app, win, 4_000)
      return imageResultReady(win)
    }, {
      message: `[${tag}] 恢复网络后成片应自动落回节点，无需人工点取回`,
      timeout: stationTimeout({ operations: 4 }),
    }).toBe(true)

    const recoveredShot = path.join(out, `02-recovered.${tag}.png`)
    await screenshotSettled(win, { path: recoveredShot })

    const submits = fakeVendor.hits.filter((hit) => hit.method === 'POST' && /\/generations$/.test(hit.url)).length
    const polls = fakeVendor.hits.filter((hit) => hit.url.startsWith('/v1/tasks/')).length
    assert.equal(submits, 1, `[${tag}] 供应商收到的提交次数必须恰好为 1，实际为 ${submits}`)
    fs.writeFileSync(path.join(out, `vendor-requests.${tag}.json`), JSON.stringify(fakeVendor.hits, null, 2))
    console.log(`✓ [${tag}] 断网 ${OFFLINE_DURATION_MS / 1000}s（假时钟）后自动恢复落地；供应商收到提交 ${submits} 次，查询 ${polls} 次；截图：${offlineShot} / ${recoveredShot}`)
    return { locale, submits, polls, offlineShot, recoveredShot }
  } finally {
    await launched?.close().catch(() => {})
    await fakeVendor.close().catch(() => {})
  }
}

const results = []
for (const locale of locales) {
  results.push(await runLocale(locale))
}
console.log(JSON.stringify({ ok: true, out, clockMode: 'fake-clock-120s', results }, null, 2))
