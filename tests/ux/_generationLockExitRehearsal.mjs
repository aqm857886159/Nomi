import assert from 'node:assert/strict'
import { startUploadRelay } from './full-walk/uploadRelay.mjs'
import { LOCK_EXIT_JOURNEY_CONDITIONS, applyLockExitJourneyConditions, assertLockExitHostingReceipt } from './_generationLockExitHosting.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { stationTimeout } from './_station-budget.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { expect } from '@playwright/test'
import { registerTestTemp } from '../../scripts/_test-temp.mjs'
import { launchNomiApp, closeNomiApp } from './_launchApp.mjs'
import { newProjectEntry } from './_shell.mjs'
import { createAgentRuntimeFixture, FIXTURE_APIMART_API_KEY, FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR } from './agent-runtime-fixture.mjs'
import { createLockExitJourneyProxy } from './_generationLockExitProxy.mjs'
import { generationLockExitJourney, lockExitFixtureInput } from './_generationLockExitSteps.mjs'

/**
 * walkClock：只给「离开再回来」这类要越过 5 分钟计时的免费走查。主进程经 `_walkMainClock.cjs`、渲染进程经 Playwright clock
 * 一起换成跟着真实时间走的假时钟，journey 拿到 `away(ms)`：把窗口真藏起来，两边一秒一秒拨过 ms，再把窗口放回来。
 */
export async function runLockExitRehearsal(locale = 'zh-CN', journey = generationLockExitJourney, { walkClock = false, failureProof } = {}) {
  const root = process.cwd()
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (journey === generationLockExitJourney) execFileSync('git', ['diff', '--quiet', commit, '--', 'src', 'electron'])
  const storage = fs.statfsSync(root)
  if (storage.bavail * storage.bsize < 10 * 1024 ** 3) throw new Error('Less than 10 GiB available; stop generation lock exit validation')
  const out = path.resolve(process.env.NOMI_LOCK_EXIT_OUT || '.tmp/generation-lock-exit')
  fs.mkdirSync(out, { recursive: true })
  const tempRoot = registerTestTemp(fs.mkdtempSync(path.join(out, 'isolated-')))
  const settingsDir = path.join(tempRoot, 'settings')
  const userDataDir = path.join(tempRoot, 'user-data')
  const projectsDir = path.join(tempRoot, 'projects')
  const fixture = await createAgentRuntimeFixture({ rootDir: root, settingsDir, userDataDir, appName: 'nomi', generationProvider: 'apimart' })
  // Inline supplier outputs have local bytes without a reusable remote URL, so reference sends must upload.
  if (LOCK_EXIT_JOURNEY_CONDITIONS.localReferenceUpload) fixture.setMediaBehavior(() => ({ inlineResult: true }))
  const relay = await startUploadRelay()
  const proxy = await createLockExitJourneyProxy({ target: fixture.baseURL, imageModel: FIXTURE_APIMART_MODEL })
  let app, page, project
  const launch = async () => {
    const started = await launchNomiApp({ name: 'generation-lock-exit', tempRoot, settingsDir, userDataDir, projectsDir, settleMs: 0, viewportSize: { width: 1280, height: 860 },
      mainRequire: [path.join(root, 'scripts/walkthrough-network-guard.cjs'), path.join(root, 'tests/ux/_quietWalk.cjs'), ...(walkClock ? [path.join(root, 'tests/ux/_walkMainClock.cjs')] : [])],
      env: { ...relay.env, NOMI_WALK_ALLOW_ORIGINS: '', NOMI_TEST_NETWORK_GUARD: '1', NOMI_E2E_PRODUCTION_FIXTURE: '1', NOMI_E2E_FIXTURE_BASE_URL: proxy.origin,
        NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY, NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: [fixture.baseURL, proxy.origin, new URL(relay.env.NOMI_ASSET_RELAY_URL).origin].join(','),
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: proxy.origin }, { from: fixture.baseURL, to: proxy.origin }]) },
      initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' }, args: ['--no-proxy-server'] })
    app = started.app; page = started.win
    page.setDefaultTimeout(stationTimeout({ operations: 3 }))
    if (walkClock) await page.clock.install()
    return page
  }
  const away = async (ms) => {
    const pendingMainTimers = await app.evaluate(() => globalThis.__nomiWalkClock.pendingTimers())
    // 哨兵用的就是被换掉的定时器：两边的 300 秒定时器真到点了它们才会响，拨钟没生效就过不了下面的断言。
    const mainStart = await app.evaluate(() => { globalThis.__nomiWalkClockSentinel = false; setTimeout(() => { globalThis.__nomiWalkClockSentinel = true }, 300_000); return Date.now() })
    const rendererStart = await page.evaluate(() => { window.__nomiWalkClockSentinel = false; setTimeout(() => { window.__nomiWalkClockSentinel = true }, 300_000); return Date.now() })
    // 人走开：窗口被切走，原生藏起主窗口。Playwright 的 Electron 驱动下页面仍报 visible（松开它的焦点钉也一样，实测 2026-12-17），
    // 所以渲染进程的可见性变化和 Chromium 后台节流这里没覆盖，只照实记进证据；要量真实可见性见 t5-onboarding-s6 的原生连接。
    const windowId = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(candidate => candidate.isVisible())
      win.hide()
      return win.id
    })
    const visibilityAway = await page.evaluate(() => document.visibilityState)
    // 一秒一步，主进程先、渲染进程后；每步之前等代理上的请求全部收口，正在路上的请求不会一下子看到几百秒过去。
    for (let step = 0; step < Math.ceil(ms / 1000); step++) {
      for (const began = Date.now(); proxy.inFlight() > 0;) {
        if (Date.now() - began > 5_000) throw new Error(`away: a request stayed open 5s at step ${step}`)
        await new Promise(resolve => setTimeout(resolve, 2))
      }
      await app.evaluate((_electron, stepMs) => globalThis.__nomiWalkClock.advance(stepMs), 1000)
      await page.clock.runFor(1000)
    }
    const main = await app.evaluate(() => ({ now: Date.now(), timerFired: globalThis.__nomiWalkClockSentinel }))
    const renderer = await page.evaluate(() => ({ now: Date.now(), timerFired: window.__nomiWalkClockSentinel }))
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).showInactive(), windowId)
    const visibilityBack = await page.evaluate(() => document.visibilityState)
    const evidence = { mainAdvancedMs: main.now - mainStart, rendererAdvancedMs: renderer.now - rendererStart, mainTimerFired: main.timerFired, rendererTimerFired: renderer.timerFired,
      visibilityAway, visibilityBack, pendingMainTimers }
    assert.ok(evidence.mainAdvancedMs >= ms && evidence.rendererAdvancedMs >= ms && evidence.mainTimerFired && evidence.rendererTimerFired,
      `away: both process clocks must pass ${ms}ms: ${JSON.stringify(evidence)}`)
    return evidence
  }
  let failure, report
  try {
    await launch()
    await applyLockExitJourneyConditions(page)
    await page.evaluate(async ({ vendorKey, endpoint }) => {
      const catalog = window.nomiDesktop.modelCatalog
      const vendor = (await catalog.listVendors()).find(row => row.key === vendorKey)
      await catalog.upsertVendor({ ...vendor, assetIngestion: { strategy: 'upload-multipart', endpoint, urlPath: 'url', accepts: ['image'], visibility: 'public-provider', ttlSeconds: 72 * 60 * 60 } })
    }, { vendorKey: FIXTURE_APIMART_VENDOR, endpoint: relay.env.NOMI_ASSET_RELAY_URL })
    await newProjectEntry(page).click()
    await expect(page.locator('.tiptap[contenteditable="true"]').first()).toBeVisible()
    const projectId = await page.evaluate(() => new URL(location.href).searchParams.get('projectId') ?? new URLSearchParams(location.hash.split('?')[1] ?? '').get('projectId'))
    project = (await page.evaluate(() => window.nomiDesktop.projects.listAsync())).find(value => value.id === projectId)
    report = await journey({ page, failureProof, ...lockExitFixtureInput({ projectId }, fixture), proxy, model: { vendorKey: FIXTURE_APIMART_VENDOR, modelKey: FIXTURE_APIMART_MODEL }, locale,
      screenshotDir: process.env.NOMI_LOCK_EXIT_SHOTS || path.join(root, 'tests/ux/shots/generation-lock-exit'), away: walkClock ? away : undefined,
      restart: async () => { await closeNomiApp(app); app = null; await launch(); await page.locator('[data-project-card]', { hasText: project.name }).first().click(); return page } })
    if (journey === generationLockExitJourney) {
      report.uploads = structuredClone(relay.uploads)
      assertLockExitHostingReceipt({ report })
      assert.ok(report.uploads.length > 0, 'References must reach the loopback upload relay')
      execFileSync('git', ['diff', '--quiet', commit, '--', 'src', 'electron'])
    }
  } catch (error) { report = error.report; failure = error; process.exitCode = 1; console.error(error) }
  finally {
    if (page && failure) await page.screenshot({ path: path.join(out, `${locale}-FAIL.png`) }).catch(() => {})
    if (app) await closeNomiApp(app).catch(() => {})
    await proxy.close(); await fixture.close(); await relay.close()
    if (!failure && journey === generationLockExitJourney) {
      report.openRunStages = []
      const cases = [
        ['window-close', 'generation-lock-exit-interrupted.walk.mjs', ['window-close'], 'i6-window-close'],
        ['sigkill', 'generation-lock-exit-interrupted.walk.mjs', ['sigkill'], 'i6-sigkill'],
        ['reload', 'generation-lock-exit-interrupted.walk.mjs', ['reload'], 'i6-reload'],
        ['retrieve', 'generation-lock-exit-late-result.walk.mjs', [], 'i5LateResult'],
        ['resend', 'generation-lock-exit-late-resend.walk.mjs', [], 'i5bResend'],
      ]
      try {
        const runChild = async ([name, file, args, receiptName]) => {
          const childOut = path.join(out, name)
          const childShots = path.join(childOut, 'shots')
          fs.mkdirSync(childShots, { recursive: true })
          const exit = await new Promise((resolve) => {
            const child = spawn(process.execPath, [path.join(root, 'tests/ux', file), ...args], {
              stdio: 'inherit',
              env: { ...process.env, NOMI_LOCK_EXIT_LOCALE: locale, NOMI_LOCK_EXIT_OUT: childOut, NOMI_LOCK_EXIT_SHOTS: childShots },
            })
            child.on('exit', (code) => resolve(code ?? 1))
            child.on('error', () => resolve(1))
          })
          const receipt = path.join(childOut, `${locale}-${receiptName}.json`)
          const result = JSON.parse(fs.readFileSync(receipt, 'utf8'))
          if (result.status !== 'passed') throw new Error(`${name}: ${result.error ?? 'free scenario failed'}`)
          return { name, status: result.status, commit: result.commit, receipt, exit }
        }
        // 五段恢复子走查各自独享目录与端口；限 2 并发避免 4 核 CI 同时起 5 个 Electron 争抢 CPU/内存触发闪退或超时，并守住 600s 预算。
        const results = new Array(cases.length)
        let next = 0
        await Promise.all(Array.from({ length: Math.min(2, cases.length) }, async () => {
          for (let index = next++; index < cases.length; index = next++) results[index] = await runChild(cases[index])
        }))
        report.openRunStages.push(...results)
        execFileSync('git', ['diff', '--quiet', commit, '--', 'src', 'electron'])
      } catch (error) { failure = error; process.exitCode = 1; console.error(error) }
    }
    fs.writeFileSync(path.join(out, journey === generationLockExitJourney ? `${locale}-rehearsal.json` : `${locale}-${journey.name}.json`), JSON.stringify({ commit, status: failure ? 'failed' : report?.blocked?.length ? 'partial' : 'passed', error: failure?.message, report, requests: proxy.records }, null, 2))
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
  if (report?.blocked?.length) process.exitCode = 1
  if (failure) throw failure
  return report
}
