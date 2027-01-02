// 一条剧本的起点：核心冒烟那只夹具（同一套建项目 / 起 App / 从项目库打开）+ 出网闸 + 九条铁律的监视器。
//
// 不另起一套启动器：项目怎么造、App 怎么起、依赖怎么备，全走 `tests/ux/core-smoke/fixture.mjs`（R1：不做并行版）。
// 这里只多挂三样：出网闸（egress.mjs）、夹具的「按真实请求报用量」档（铁律 8 要它）、监视器。
//
// 变体（「乱用」那一档）与语言由跑器经环境变量指派；单跑剧本时缺省 base / zh-CN。
import fs from 'node:fs'
import path from 'node:path'

import { networkGuardLogFailure, repoRoot } from '../_launchApp.mjs'
import { launchCoreSmoke } from '../core-smoke/fixture.mjs'
import { standingBackgroundResponders } from './brain.mjs'
import { fullWalkExitCode, startEgressWatch } from './egress.mjs'
import { createInvariantMonitor } from './monitor.mjs'
import { startUploadRelay } from './uploadRelay.mjs'
import { readLiveWalkInstances } from '../_walkInstances.mjs'

export function readPlaybookEnvironment(env = process.env) {
  return {
    variant: env.NOMI_FULL_WALK_VARIANT || 'base',
    locale: env.NOMI_FULL_WALK_LOCALE === 'en' ? 'en' : env.NOMI_FULL_WALK_LOCALE === 'zh-CN' ? 'zh-CN' : null,
    runDir: env.NOMI_FULL_WALK_RUN_DIR || null,
    // 取证的 run 钉死明暗：App 默认按本地时间「天黑自动暗」，同一份证据白天夜里拍出来就不是同一个主题，改前 / 改后并排时对不上。
    colorScheme: env.NOMI_FULL_WALK_COLOR_SCHEME === 'light' ? 'light' : env.NOMI_FULL_WALK_COLOR_SCHEME === 'dark' ? 'dark' : null,
  }
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')
}

/** 当前 worktree 登记且仍存活的走查实例数；不扫描或触碰用户进程。 */
export function countNomiProcesses(options = {}) {
  return readLiveWalkInstances({ worktree: repoRoot, ...options }).length
}

/**
 * 同一 worktree 有别的走查实例在跑时，等它结束再起（不关别人的进程）。
 * 用户安装版、僵尸 electron 和其他 worktree 都不属于本次等待集合。
 */
export async function waitForOtherNomiToExit({ pollMs = 10_000, maxWaitMs = 30 * 60_000, ...options } = {}) {
  const started = Date.now()
  let count = countNomiProcesses(options)
  while (count > 0) {
    const waited = Date.now() - started
    if (waited > maxWaitMs) throw new Error(`同一 worktree 一直有 ${count} 个走查实例（等了 ${Math.round(waited / 60_000)} 分钟），按规矩不关别人的进程，这一条剧本不起`)
    console.log(`[full-walk] 同一 worktree 有 ${count} 个走查实例在跑，等它们结束（已等 ${Math.round(waited / 1000)}s）`)
    await new Promise((resolve) => setTimeout(resolve, pollMs))
    count = countNomiProcesses(options)
  }
}

/**
 * @param {object} options
 * @param {string} options.id                剧本 id（与 catalog.mjs 登记的一致）
 * @param {(helpers) => object} [options.seed] 项目里自带的最少节点（同 launchCoreSmoke）
 * @param {string[]} options.needs            同 core-smoke 的依赖登记表
 * @param {'zh-CN'|'en'} [options.locale]
 * @param {object} [options.fixtureOptions]   交给 createAgentRuntimeFixture 的额外档位
 * @param {Record<string,string>} [options.preferences]
 * @param {Record<string,string>} [options.env] 额外的主进程环境变量（如 NOMI_WALK_URL_REDIRECTS：公网静态文件改投本机缓存）
 */
export async function startPlaybook({ id, seed = null, needs, locale = 'zh-CN', fixtureOptions = {}, preferences = {}, emptyViewport, env = {} }) {
  const environment = readPlaybookEnvironment()
  const variant = environment.variant
  const effectiveLocale = environment.locale ?? locale
  const runDir = environment.runDir ?? path.join(repoRoot, 'tests', 'ux', 'shots', 'full-walk', `adhoc-${stamp()}`)
  const outputDir = path.join(runDir, `${id}--${variant}--${effectiveLocale}`)
  fs.rmSync(outputDir, { recursive: true, force: true })
  fs.mkdirSync(outputDir, { recursive: true })
  // 多个会话同时在这台机器上走查时，别人的 Nomi 可能一直在跑：显式声明「共用这台机器」就不等（仍然不碰别人的进程；走查用隔离资料目录，允许多实例）。
  if (process.env.NOMI_FULL_WALK_SHARE_MACHINE !== '1') await waitForOtherNomiToExit()
  const egress = await startEgressWatch({ logFile: path.join(outputDir, 'egress.jsonl') })
  const relay = await startUploadRelay()
  let smoke
  try {
    smoke = await launchCoreSmoke({
      name: `fw-${id}`,
      seed,
      needs,
      preferences: { ...(environment.colorScheme ? { 'nomi-color-scheme': environment.colorScheme } : {}), ...preferences },
      emptyViewport,
      locale: effectiveLocale,
      syntheticCredentialStorage: true,
      extras: {
        mainRequire: [...egress.mainRequire],
        env: { ...egress.env, ...relay.env, ...env },
        needsOptions: { fixture: { usage: 'measured', ...fixtureOptions, locale: effectiveLocale } },
      },
    })
  } catch (error) {
    await egress.close()
    await relay.close()
    throw error
  }
  const fixture = smoke.needs.loopbackProvider
  if (fixture) standingBackgroundResponders(fixture)
  const monitor = createInvariantMonitor({
    playbook: id, variant, outputDir, getWin: () => smoke.win, app: smoke.app, fixture, egress,
    projectId: smoke.project.projectId, projectRoot: smoke.project.projectRoot, settingsDir: smoke.settingsDir,
    locale: effectiveLocale, mainLogTail: smoke.mainLogTail,
  })

  /** Save the UI report while the window is alive, then include faults observed during shutdown. */
  async function finish(error) {
    let report
    let closeError
    try {
      report = await monitor.finish({ error })
    } finally {
      await smoke.close().catch((fault) => { closeError = fault })
      await egress.close().catch(() => undefined)
      await relay.close().catch(() => undefined)
    }
    const guardFailure = networkGuardLogFailure(smoke.app)
    const exitCode = fullWalkExitCode(report, error || closeError, guardFailure)
    if (exitCode === 2) {
      if (closeError || guardFailure) report.harnessError ??= String(closeError?.message ?? 'Walkthrough network guard log is incomplete')
      fs.writeFileSync(path.join(outputDir, 'monitor-report.json'), JSON.stringify(report, null, 2))
    }
    fs.writeFileSync(path.join(outputDir, 'result.json'), JSON.stringify({
      playbook: id, variant, locale: effectiveLocale, exitCode, violations: report.violations.length,
      completed: report.completed, guardErrors: report.egress.guardErrors?.length ?? 0,
    }, null, 2))
    return exitCode
  }

  return { smoke, fixture, monitor, egress, outputDir, variant, locale: effectiveLocale, finish }
}
