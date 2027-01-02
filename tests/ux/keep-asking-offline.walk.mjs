// 免费走查（两种处境，中英各一遍）：
//   甲 offline：page.context().setOffline(true) 模拟系统断网两分钟（假时钟推进 120s），停表、写「网络断开，连上后继续」，恢复后自动落地；
//   乙 unreachable：网是好的、假供应商关端口断连 65 秒（越过旧 45s 断头台、在 120s 预算内），总预算照扣、写「连不上 APIMart，还在接着问」，恢复后自动落地。
// 两种处境下供应商收到的提交次数都必须恰好为 1。
// 用法：node tests/ux/keep-asking-offline.walk.mjs [--out /仓库外目录] [--locale zh|en] [--mode offline|unreachable]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { expect, screenshotSettled } from './_assert.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { startFakeApimartServer, writeFakeApimartCatalog } from './_mcpL2Fixture.mjs'
import { createBlankProject, imageResultReady, selectOrAddCanvasNode, submitSelectedNodeGeneration, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { buildWorld } from './_world.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OFFLINE_DURATION_MS = 120_000
const UNREACHABLE_DURATION_MS = 65_000
const CLOCK_STEP_MS = 2_000

function parseCliOptions(argv) {
  let localeArg = null
  let modeArg = null
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--locale' && argv[i + 1]) localeArg = argv[++i]
    else if (arg.startsWith('--locale=')) localeArg = arg.slice('--locale='.length)
    else if (arg === '--mode' && argv[i + 1]) modeArg = argv[++i]
    else if (arg.startsWith('--mode=')) modeArg = arg.slice('--mode='.length)
  }
  const locales = localeArg === 'en' ? ['en'] : localeArg === 'zh' || localeArg === 'zh-CN' ? ['zh-CN'] : ['zh-CN', 'en']
  if (modeArg !== null && modeArg !== 'offline' && modeArg !== 'unreachable') {
    throw new Error(`--mode must be offline or unreachable, got: ${modeArg}`)
  }
  const modes = modeArg ? [modeArg] : ['offline', 'unreachable']
  return { locales, modes }
}

const argv = process.argv.slice(2)
const out = walkEvidenceDir({ argv, checkouts: [repoRoot] })
const { locales, modes } = parseCliOptions(argv)
fs.mkdirSync(out, { recursive: true })

async function advanceBothClocks(app, page, totalMs) {
  const steps = Math.max(1, Math.ceil(totalMs / CLOCK_STEP_MS))
  for (let i = 0; i < steps; i += 1) {
    const stepMs = Math.min(CLOCK_STEP_MS, totalMs - i * CLOCK_STEP_MS)
    await app.evaluate((_electron, ms) => globalThis.__nomiWalkClock.advance(ms), stepMs)
    await page.clock.runFor(stepMs)
  }
}

async function runScenario(locale, mode) {
  const tag = locale === 'en' ? 'en' : 'zh'
  const label = `${mode}:${tag}`
  const world = buildWorld({ rootDir: makeTempDir(`nomi-keep-asking-${mode}-${tag}-`), projects: [] })

  const fakeVendor = await startFakeApimartServer({ pendingPolls: 2 })
  fakeVendor.setProcessingHold(true)
  writeFakeApimartCatalog(world.settingsDir, world.userDataDir, fakeVendor.origin)

  let launched = null
  try {
    launched = await launchNomiApp({
      name: `keep-asking-${mode}-${tag}`,
      world,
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
        NOMI_WALK_NET_LOG: path.join(out, `network.${mode}.${tag}.jsonl`),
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

    await createBlankProject(win, `[${label}] create blank project`)
    await switchWorkspace(win, 'generation', `[${label}] open the canvas`)
    await selectOrAddCanvasNode(win, 'image', `[${label}] add image node`)
    await submitSelectedNodeGeneration(win, {
      prompt: `KEEP_ASKING_${mode.toUpperCase()}_${tag}: 雨后街道霓虹倒影`,
      label: `[${label}] submit image generation`,
    })

    // 等假供应商收下提交并至少返回过一次 processing，确保任务号已到手。
    await expect.poll(() => fakeVendor.created.length, {
      message: `[${label}] 假供应商应收到 1 次提交`,
      timeout: stationTimeout({ operations: 3 }),
    }).toBe(1)
    await expect.poll(() => fakeVendor.hits.some((hit) => hit.url.startsWith('/v1/tasks/')), {
      message: `[${label}] 应已开始查结果`,
      timeout: stationTimeout({ operations: 3 }),
    }).toBe(true)

    const durationMs = mode === 'offline' ? OFFLINE_DURATION_MS : UNREACHABLE_DURATION_MS
    const expectedText = mode === 'offline'
      ? uiText(locale, 'generationCommon.observability.progress.waitingForNetwork')
      : uiText(locale, 'generationCommon.observability.progress.providerUnreachable').replace('{{provider}}', 'APIMart')
    const duringShot = path.join(out, mode === 'offline' ? `01-offline.${tag}.png` : `03-unreachable.${tag}.png`)
    const recoveredShot = path.join(out, mode === 'offline' ? `02-offline-recovered.${tag}.png` : `04-unreachable-recovered.${tag}.png`)

    if (mode === 'offline') {
      // 甲：系统断网（Chromium context 置 offline → navigator.onLine === false），总预算停表。
      await win.context().setOffline(true)
    } else {
      // 乙：系统有网，仅假供应商端口断开（连接拒绝），总预算照扣但在总预算内持续免费重查。
      await fakeVendor.setOffline(true)
    }
    await advanceBothClocks(app, win, 10_000)

    const statusBar = win.locator('[data-generation-status][data-phase="generating"]').first()
    await expect(statusBar, `[${label}] 应沿用进行中状态行并显示对应文案`).toContainText(expectedText)
    await screenshotSettled(win, { path: duringShot })

    // 推进剩余等待时长（甲 120s 停表不超时；乙 65s 越过旧 45s 断头台且在 120s 总预算内）。
    await advanceBothClocks(app, win, durationMs - 10_000)
    await expect(statusBar, `[${label}] 持续 ${durationMs / 1000}s 后仍应保持进行中与对应文案`).toContainText(expectedText)
    await expect(win.locator('[data-generation-status]').first(), `[${label}] 状态行阶段仍应为 generating`).toHaveAttribute('data-phase', 'generating')

    // 恢复：不点任何按钮，推进假时钟让轮询自动接回并落地。
    fakeVendor.setProcessingHold(false)
    if (mode === 'offline') {
      await win.context().setOffline(false)
    } else {
      await fakeVendor.setOffline(false)
    }
    await expect.poll(async () => {
      await advanceBothClocks(app, win, 4_000)
      return imageResultReady(win)
    }, {
      message: `[${label}] 恢复后成片应自动落回节点，无需人工点取回`,
      timeout: stationTimeout({ operations: 4 }),
    }).toBe(true)

    await screenshotSettled(win, { path: recoveredShot })

    const submits = fakeVendor.hits.filter((hit) => hit.method === 'POST' && /\/generations$/.test(hit.url)).length
    const polls = fakeVendor.hits.filter((hit) => hit.url.startsWith('/v1/tasks/')).length
    assert.equal(submits, 1, `[${label}] 供应商收到的提交次数必须恰好为 1，实际为 ${submits}`)
    fs.writeFileSync(path.join(out, `vendor-requests.${mode}.${tag}.json`), JSON.stringify(fakeVendor.hits, null, 2))
    console.log(`✓ [${label}] ${durationMs / 1000}s（假时钟）后自动恢复落地；供应商收到提交 ${submits} 次，查询 ${polls} 次；截图：${duringShot} / ${recoveredShot}`)
    return { locale, mode, submits, polls, duringShot, recoveredShot }
  } catch (error) {
    await launched?.win.screenshot({ path: path.join(out, `99-failed-here.${mode}.${tag}.png`) }).catch(() => {})
    throw error
  } finally {
    await launched?.close().catch(() => {})
    await fakeVendor.close().catch(() => {})
    world.cleanup()
  }
}

const results = []
for (const locale of locales) {
  for (const mode of modes) {
    results.push(await runScenario(locale, mode))
  }
}
console.log(JSON.stringify({ ok: true, out, clockMode: 'fake-clock-offline-120s-unreachable-65s', results }, null, 2))
