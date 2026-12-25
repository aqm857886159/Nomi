// 本机与手动 Linux 实验共用同机 merge-base 比较。像素判定只用 Playwright。
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { LAB_SCREEN_IDS, pendingApprovalScreens, readCalibration, readLabStates, REPO_ROOT } from './labStates.mjs'
import { labChildEnv } from './labServer.mjs'
import { collectDiffImages, formatLabFailure, triageLabRun } from './failureTriage.mjs'
import { benchmarkTolerance, currentRunnerIdentity, decideVisualMode, isCiEnvironment, inBenchmarkShard, visualVerdict } from './visualMode.mjs'

export function cacheKey(inputs) {
  return crypto.createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
}

function gitCommand(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || result.error?.message || `git ${args[0]} failed`)
  return result.stdout.trim()
}

// The dispatch branch supplies the measurement code. It need not contain either measured commit.
export function benchmarkPlan({ head, base, mode, git = gitCommand }) {
  const resolve = (sha) => {
    if (!/^[0-9a-f]{10,40}$/i.test(sha)) throw new Error('Expected a commit SHA')
    return git(REPO_ROOT, ['rev-parse', '--verify', `${sha}^{commit}`])
  }
  head = resolve(head)
  if (mode === 'self' && !base) return { head, commit: head, passes: 3 }
  if (mode !== 'benchmark') throw new Error('Choose benchmark, or self without compare_base')
  const target = base ? resolve(base) : 'origin/main'
  const commit = git(REPO_ROOT, ['merge-base', head, target])
  if (base && commit !== target) throw new Error(`Expected merge-base ${target}, got ${commit}`)
  return { head, commit, passes: 1 }
}

// 浏览器版本去各自的目录里另起进程问。Playwright 在一个进程里只许加载一份：两边装的不是同一份时，
// 在这里再 import 一次会直接报错，整道比较就跑不起来（2026-12-24）。
function browserVersionOf(root) {
  const source = "import { chromium } from '@playwright/test'; const browser = await chromium.launch(); process.stdout.write(browser.version()); await browser.close()"
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], { cwd: root, encoding: 'utf8' })
  if (result.status !== 0 || !result.stdout) throw new Error(`问不到浏览器版本（${root}）：${result.stderr || result.error?.message || '没有输出'}`)
  return result.stdout
}

export async function withBaselineSource({ repoRoot, commit, tempRoot, git = gitCommand, benchmark = false }, render) {
  const container = fs.mkdtempSync(path.join(tempRoot, 'source-'))
  const source = path.join(container, 'repo')
  let added = false
  let linked = false
  const modules = path.join(source, 'node_modules')
  try {
    git(repoRoot, ['worktree', 'add', '--detach', source, commit])
    added = true
    const sameLock = fs.readFileSync(path.join(repoRoot, 'pnpm-lock.yaml')).equals(fs.readFileSync(path.join(source, 'pnpm-lock.yaml')))
    if (sameLock) {
      fs.symlinkSync(path.join(repoRoot, 'node_modules'), modules, process.platform === 'win32' ? 'junction' : 'dir')
      linked = true
    } else {
      const installed = await runCommand('pnpm', ['install', '--frozen-lockfile'], source)
      if (installed.code !== 0) throw new Error('基准依赖安装失败')
    }
    // Old revisions skip pending screens. Use this dispatch's spec in BOTH detached trees.
    // Their app, registry, build and server stay at their own revision.
    if (benchmark) {
      for (const name of ['design-lab.visual.spec.mjs', 'visualMode.mjs', 'linuxSample.mjs']) {
        const file = path.join('tests/ux/design-lab', name)
        fs.copyFileSync(path.join(repoRoot, file), path.join(source, file))
      }
    }
    return await render(source)
  } finally {
    // 先解除本次建立的链接，避免清理工作树时进入共享依赖目录。
    if (linked && fs.lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(modules)
    if (added) git(repoRoot, ['worktree', 'remove', '--force', source])
    fs.rmSync(container, { recursive: true, force: true })
  }
}

export function localConfigSource({ sourceRoot, snapshots, results, report, calibration, unstable = [] }) {
  const file = (name) => path.join(sourceRoot, 'tests/ux/design-lab', name)
  const excluded = unstable.map((name) => {
    const [screen, state] = name.split('/')
    return `design lab · ${screen} 状态 ${state} ·`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  })
  return `import base from ${JSON.stringify(pathToFileURL(file('playwright.config.mjs')).href)}\nexport default { ...base,
  testDir: ${JSON.stringify(path.dirname(file('playwright.config.mjs')))},
  ...(process.env.NOMI_ACTIVE_LAB_PROBE === 'benchmark' && { fullyParallel: true, workers: 2 }),
  globalSetup: ${JSON.stringify(file('labOwnershipSetup.mjs'))},
  snapshotPathTemplate: ${JSON.stringify(path.join(snapshots, '{arg}{ext}'))},
  outputDir: ${JSON.stringify(results)},
  reporter: [['list'], ['json', { outputFile: ${JSON.stringify(report)} }]],
  grepInvert: ${excluded.length ? `new RegExp(${JSON.stringify(excluded.join('|'))})` : 'undefined'},
  use: { ...base.use, viewport: ${JSON.stringify({ width: calibration.viewport.width, height: calibration.viewport.height })}, deviceScaleFactor: ${JSON.stringify(calibration.viewport.deviceScaleFactor)}, colorScheme: ${JSON.stringify(calibration.colorScheme)} },
  webServer: { ...base.webServer, cwd: ${JSON.stringify(sourceRoot)} }
}\n`
}

export function readRelativeReport(report, { baseline, unstable = [], benchmark }) {
  if (report.errors?.length) throw new Error(report.errors.map((error) => error.message).join('\n'))
  const failures = []
  const current = new Set()
  const changed = []
  const added = []
  const baselineSet = new Set(baseline)
  const visit = (suite, screen) => {
    screen = /^design lab · (.+)$/.exec(suite.title)?.[1] ?? screen
    for (const spec of suite.specs ?? []) {
      const state = /^状态 (\S+) ·/.exec(spec.title)?.[1]
      for (const test of spec.tests ?? []) {
        const result = test.results?.at(-1)
        const name = state && screen ? `${screen}/${state}` : undefined
        if (name) {
          if (current.has(name)) throw new Error(`重复登记视觉格：${name}`)
          current.add(name)
        }
        const errors = result?.errors ?? []
        const diff = result?.attachments?.find(attachment => attachment.path?.endsWith('-diff.png'))?.path
        const pixelsOnly = errors.length && errors.every(error => /Screenshot comparison failed|A snapshot doesn't exist at|\d+ pixels?[\s\S]*?are different|Expected an image \d+px by \d+px, received \d+px by \d+px/.test(error.message ?? ''))
        if (benchmark && !name && (test.results?.length !== 1 || result?.status !== 'passed')) {
          failures.push({ name: `${screen}/${spec.title}`, reason: errors[0]?.message?.slice(0, 350) || 'control failure' })
          continue
        }
        if (benchmark && name) {
          // 基准缺图也照常打开候选格。不能把缺图、重试或渲染错误冒充「新增」或「像素变了」。
          const fresh = !baselineSet.has(name)
          if (fresh) added.push(name)
          if (benchmark.invalid.has(name)) continue
          const addedImage = fresh && errors.every(error => /A snapshot doesn't exist at/.test(error.message))
          const visualFailure = result?.status === 'failed' && pixelsOnly && !benchmark.recording && (diff || addedImage)
          if (test.results?.length !== 1 || (result?.status !== 'passed' && !visualFailure)) {
            failures.push({ name, reason: errors[0]?.message?.slice(0, 350) || result?.status || 'no result' })
            continue
          }
          if (!fresh && result.status === 'failed') changed.push({ name, diff })
          continue
        }
        if (!result || !['passed', 'failed'].includes(result.status)) throw new Error(`用例未完成：${spec.title}`)
        if (result.status === 'failed' && !errors.length) throw new Error(`失败没有错误证据：${spec.title}`)
        if (errors.length && !pixelsOnly) throw new Error(errors.map(error => error.message).join('\n'))
        if (!state) {
          if (result.status !== 'passed') throw new Error(`注册表验证失败：${spec.title}`)
          continue
        }
        if (!screen) throw new Error(`缺屏标识：${spec.title}`)
        if (!baselineSet.has(name)) added.push(name)
        else if (result.status === 'failed') {
          if (!diff) throw new Error(`像素未比成：${name}`)
          changed.push({ name, diff })
        }
      }
    }
    for (const child of suite.suites ?? []) visit(child, screen)
  }
  for (const suite of report.suites ?? []) visit(suite)
  if (!current.size) throw new Error('没有完成任何视觉格，不能报告没变')
  const ignored = new Set(unstable)
  return {
    compared: [...current].filter((name) => baselineSet.has(name)).length,
    changed, added,
    ...(benchmark && { failures, observed: current }),
    removed: baseline.filter((name) => !current.has(name) && !ignored.has(name)),
    unstable,
  }
}

async function runCommand(command, args, cwd, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: labChildEnv(env), stdio: ['ignore', 'pipe', 'pipe'], ...(process.platform === 'win32' && command === 'pnpm' ? { shell: true } : {}) })
    let output = ''
    for (const [stream, sink] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      stream.on('data', (chunk) => { output += String(chunk); sink.write(chunk) })
    }
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? 1, output }))
  })
}

async function render({ sourceRoot, snapshots, results, report, configDir, calibration, update = false, unstable, screen, benchmark }) {
  const config = path.join(configDir, 'playwright.local.config.mjs')
  fs.writeFileSync(config, localConfigSource({ sourceRoot, snapshots, results, report, calibration, unstable }))
  fs.rmSync(report, { force: true })
  const cli = createRequire(path.join(sourceRoot, 'package.json')).resolve('@playwright/test/cli')
  const result = await runCommand(process.execPath, [cli, 'test', '-c', config, ...(update ? ['--update-snapshots'] : [])], sourceRoot, {
    ...process.env,
    // 缓存总是完整渲染；当前分支的 --screen 只过滤最终比较。
    NOMI_DESIGN_LAB_SCREEN: screen ?? '',
    NOMI_ACTIVE_LAB_PROBE: benchmark ? 'benchmark' : '',
  })
  let json
  try {
    json = JSON.parse(fs.readFileSync(report, 'utf8'))
    if (!benchmark) readRelativeReport(json, { baseline: [] })
    else if (json.errors?.length) throw new Error(json.errors.map(error => error.message).join('\n'))
  } catch (error) {
    const { labOriginFor } = await import(pathToFileURL(path.join(sourceRoot, 'tests/ux/design-lab/labServer.mjs')).href)
    const triage = triageLabRun({ output: result.output, diffImages: collectDiffImages(results), exitCode: result.code || 1 })
    const message = triage.verdict === 'visual' ? '视觉道还存在非像素错误，不能给出变化结论' : formatLabFailure(triage, { resultsDir: results, origin: labOriginFor('visual') })
    throw new Error(`${message}\n${error.message}`, { cause: error })
  }
  if (!benchmark && update && result.code !== 0) throw new Error(`基准渲染失败（退出码 ${result.code}）`)
  if (result.code !== 0 && !json.stats?.unexpected) throw new Error('进程失败且没有用例失败证据，渲染未完成')
  return json
}

function snapshotNames(root) {
  return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap((entry) =>
    fs.readdirSync(path.join(root, entry.name)).filter((file) => file.endsWith('.png')).map((file) => `${entry.name}/${file.slice(0, -4)}`),
  ).sort()
}

function pruneCache(root, keep) {
  const entries = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name))
    .map((entry) => ({ dir: path.join(root, entry.name), mtime: fs.statSync(path.join(root, entry.name, 'manifest.json')).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  for (const entry of entries.filter((entry) => entry.dir !== keep).slice(3)) fs.rmSync(entry.dir, { recursive: true, force: true })
}

export function benchmarkPass(json, baseline, { registered = baseline, captured, invalid = [] } = {}) {
  const benchmark = { recording: Boolean(captured), invalid: new Set(invalid) }
  const summary = readRelativeReport(json, { baseline, benchmark })
  const { failures, observed } = summary
  const expected = new Set(registered)
  const images = captured && new Set(captured)
  const missing = new Set(failures.map(item => item.name))
  for (const name of expected) {
    if (!observed.has(name)) failures.push({ name, reason: 'not exercised' })
    else if (images && !images.has(name) && !missing.has(name)) failures.push({ name, reason: 'reference PNG missing' })
  }
  for (const name of new Set([...observed, ...(captured ?? [])])) {
    if (!expected.has(name)) failures.push({ name, reason: 'not registered' })
  }
  if (json.stats?.flaky || json.stats?.skipped || !Number.isInteger(json.stats?.unexpected) ||
      json.stats.unexpected > failures.length + summary.changed.length + summary.added.length + invalid.length) {
    failures.push({ name: 'Playwright', reason: 'incomplete, skipped, retried or unexplained result' })
  }
  // 只有候选注册表确实不再登记的，才是删除。漏跑则点名报错。
  summary.removed = baseline.filter(name => !expected.has(name))
  const failed = new Set([...invalid, ...failures.map(item => item.name)])
  summary.compared = baseline.filter(name => observed.has(name) && expected.has(name) && !failed.has(name)).length
  delete summary.observed
  return summary
}

async function registeredTiles(sourceRoot) {
  const source = pathToFileURL(path.join(sourceRoot, 'tests/ux/design-lab/labStates.mjs'))
  const { LAB_SCREEN_IDS: ids, readLabStates: states } = await import(source.href)
  return ids.flatMap(id => states(id).map(state => `${id}/${state.id}`))
    .filter(name => inBenchmarkShard(name, process.env.NOMI_LAB_SHARD)).sort()
}

export async function runLocalRelative({ repoRoot, runner, calibration, resultsDir, screen, benchmark }) {
  const started = Date.now()
  const resultDir = path.join(repoRoot, 'outputs/design-lab')
  fs.mkdirSync(resultDir, { recursive: true })
  const resultFile = path.join(resultDir, 'relative.json')
  fs.writeFileSync(path.join(resultDir, 'runner.json'), `${JSON.stringify(runner, null, 2)}\n`)
  fs.writeFileSync(resultFile, `${JSON.stringify({ status: 'running' })}\n`)
  const cacheRoot = path.join(os.homedir(), '.cache/nomi/design-lab')
  fs.mkdirSync(cacheRoot, { recursive: true })
  const scratch = fs.mkdtempSync(path.join(cacheRoot, 'run-'))
  try {
    if (benchmark && screen) throw new Error('The Linux benchmark requires every screen')
    const commit = benchmark?.commit ?? gitCommand(repoRoot, ['merge-base', 'HEAD', 'origin/main'])
    const browserVersion = browserVersionOf(repoRoot)
    const withSource = (sha, run) => withBaselineSource({ repoRoot, commit: sha, tempRoot: scratch, benchmark }, async (sourceRoot) => {
      if (browserVersionOf(sourceRoot) !== browserVersion) throw new Error('两端浏览器内核版本不同，不能给出同机像素结论')
      return run(sourceRoot)
    })
    const identity = { format: 1, runner, host: os.hostname(), kernel: os.release(), browser: browserVersion, viewport: calibration.viewport, colorScheme: calibration.colorScheme, commit }
    if (benchmark) fs.rmSync(resultsDir, { recursive: true, force: true })
    const cache = benchmark ? path.join(scratch, 'reference') : path.join(cacheRoot, cacheKey(identity))
    const manifestFile = path.join(cache, 'manifest.json')
    const reused = fs.existsSync(manifestFile)
    let manifest
    if (reused) {
      manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
      fs.utimesSync(manifestFile, new Date(), new Date())
      console.log(`↷ 复用同机基准 ${commit}：${cache}`)
    } else {
      console.log(`↷ 同机渲染基准 ${commit}：${cache}`)
      const staging = path.join(scratch, 'baseline')
      const snapshots = path.join(staging, 'snapshots')
      fs.mkdirSync(snapshots, { recursive: true })
      await withSource(commit, async (sourceRoot) => {
        const options = {
          sourceRoot, snapshots, calibration, configDir: scratch, benchmark,
          results: benchmark ? path.join(resultsDir, 'reference') : path.join(staging, 'test-results'),
          report: path.join(benchmark ? resultDir : staging, 'render.json'),
        }
        const recorded = await render({ ...options, update: true })
        const baseline = snapshotNames(snapshots)
        if (benchmark) {
          // 按被测提交的清单核名。参照格出错仍打开候选，双方都看不到的格也必须报红。
          const registered = await registeredTiles(sourceRoot)
          const reference = benchmarkPass(recorded, registered, { captured: baseline })
          manifest = { identity, baseline: registered, reference }
          return
        }
        const stability = readRelativeReport(await render(options), { baseline })
        if (stability.added.length || stability.removed.length) throw new Error('同一份代码的格清单不稳定')
        if (stability.changed.length > Math.max(5, baseline.length * 0.1)) throw new Error(`同机大面积不稳定：${stability.changed.length}/${baseline.length} 格，停线`)
        manifest = { identity, baseline, unstable: stability.changed.map(({ name }) => name) }
      })
      fs.writeFileSync(path.join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
      fs.renameSync(staging, cache)
    }
    const snapshots = path.join(cache, 'snapshots')
    if (!benchmark && (!manifest.baseline.length || manifest.baseline.some((name) => !fs.existsSync(path.join(snapshots, `${name}.png`))))) throw new Error(`基准缓存不完整：删除 ${cache} 后重跑`)
    if (!benchmark) pruneCache(cacheRoot, cache)
    const baseline = screen ? manifest.baseline.filter((name) => name.startsWith(`${screen}/`)) : manifest.baseline
    if (!benchmark) fs.rmSync(resultsDir, { recursive: true, force: true })
    const compare = (sourceRoot, results, report, unstable) => render({
      sourceRoot, snapshots, calibration, configDir: scratch, results, report, unstable, screen, benchmark,
    })
    if (benchmark) {
      const runs = []
      const reference = manifest.reference
      const invalid = reference.failures.map(item => item.name)
      for (const item of reference.failures) console.error(`Reference failed: ${item.name} — ${item.reason}`)
      await withSource(benchmark.head, async (sourceRoot) => {
        const registered = await registeredTiles(sourceRoot)
        for (let pass = 1; pass <= benchmark.passes; pass++) {
          const json = await compare(sourceRoot, path.join(resultsDir, String(pass)), path.join(resultDir, `pass-${pass}.json`))
          const run = benchmarkPass(json, baseline, { registered, invalid })
          for (const item of run.failures) console.error(`Pass ${pass} failed: ${item.name} — ${item.reason}`)
          runs.push(run)
          console.log(`${commit} → ${benchmark.head} [${pass}/${benchmark.passes}]: ${run.compared} compared, ${run.changed.length} changed`)
        }
      })
      const incomplete = invalid.length || runs.some(run => run.failures.length)
      // 两个不同版本允许有意增删，同提交的注册表必须相同。
      const pixelsPassed = !incomplete && runs.every(run => !run.changed.length &&
        (commit !== benchmark.head || (!run.added.length && !run.removed.length)))
      const verdict = visualVerdict({ mode: 'linux-relative', pixelsPassed })
      const summary = {
        status: incomplete ? 'incomplete' : 'complete', verdict: incomplete ? 'unmeasured' : verdict.kind,
        shard: process.env.NOMI_LAB_SHARD, baseCommit: commit, headCommit: benchmark.head, runner, browser: browserVersion,
        tolerance: benchmarkTolerance, baseline, reference, runs, elapsedMs: Date.now() - started,
      }
      fs.writeFileSync(resultFile, `${JSON.stringify(summary, null, 2)}\n`)
      return verdict.exitCode
    }
    const pending = pendingApprovalScreens()
    const currentNames = new Set(LAB_SCREEN_IDS.filter((id) => !pending[id] && (!screen || screen === id)).flatMap((id) => readLabStates(id).map((state) => `${id}/${state.id}`)))
    const unstable = manifest.unstable.filter((name) => currentNames.has(name))
    const json = await compare(repoRoot, resultsDir, path.join(scratch, 'current.json'), unstable)
    const summary = { status: 'complete', baseCommit: commit, cache, cacheHit: reused, runner, browser: browserVersion, ...readRelativeReport(json, { baseline, unstable }), elapsedMs: Date.now() - started }
    fs.writeFileSync(resultFile, `${JSON.stringify(summary, null, 2)}\n`)
    console.log(`\n✅ ${summary.changed.length} 格相对主分支变了；基准 ${commit}；比了 ${summary.compared} 格；新增 ${summary.added.length} 格；删除 ${summary.removed.length} 格；本机不稳定，没比 ${unstable.length} 格。`)
    for (const { name, diff } of summary.changed) console.log(`  变化 ${name}：${diff}`)
    for (const [kind, names] of [['新增', summary.added], ['删除', summary.removed], ['本机不稳定，没比', unstable]]) for (const name of names) console.log(`  ${kind} ${name}`)
    console.log(`结果：${resultFile}\n合并以 CI 的 Design Lab (macOS) 为准。`)
    return 0
  } catch (error) {
    fs.writeFileSync(resultFile, `${JSON.stringify({ status: 'failed', error: error.message, elapsedMs: Date.now() - started }, null, 2)}\n`)
    console.error(`\n🚧 本机相对检查失败，未得出完整变化结论：${error.message}`)
    return 1
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const runner = currentRunnerIdentity()
  const mode = decideVisualMode({ identity: runner, ci: isCiEnvironment(), benchmark: true })
  if (mode !== 'linux-relative') throw new Error('Manual benchmark requires Linux CI')
  const { NOMI_LAB_HEAD: head, NOMI_LAB_BASE: base, NOMI_LINUX_SAMPLE } = process.env
  const benchmark = benchmarkPlan({ head, base, mode: NOMI_LINUX_SAMPLE })
  process.exitCode = await runLocalRelative({
    repoRoot: REPO_ROOT, runner, calibration: readCalibration(), resultsDir: path.join(REPO_ROOT, 'test-results'), benchmark,
  })
}
