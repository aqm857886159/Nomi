// 设计实验室画面对照：同一台机器上把改前（merge-base）、改后两版各拍一遍再比。像素判定只用 Playwright。
// 两种用法：云端按改动选格、分片（--plan / --capture；主干每天一次，合之前想看也能手动起）；本机只比点名的一屏（check:design-lab --screen <屏>）。
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { readCalibration, REPO_ROOT } from './labStates.mjs'
import { affectedTiles, checkSelection, isLabPictureInput, labGraph, medianMs, partitionTiles, tilesForPart, touchedBy, unclaimedInputs } from './pairedSelection.mjs'
import { lockId, preparedLab } from './pairedRuntime.mjs'
import { labChildEnv } from './labServer.mjs'
import { cleanupTestTemp, makeTempDir } from '../../../scripts/_test-temp.mjs'
import { packagingManifest } from '../../../scripts/validation-policy.mjs'
import { collectDiffImages, formatLabFailure, triageLabRun } from './failureTriage.mjs'
import { pairTolerance } from './pairTolerance.mjs'

const LAB_DIR = 'tests/ux/design-lab'

export function cacheKey(inputs) {
  return crypto.createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
}

function gitCommand(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || result.error?.message || `git ${args[0]} failed`)
  return result.stdout.trim()
}

// The dispatch branch supplies the measurement code. It need not contain either measured commit.
export function comparisonPlan({ head, base, mode, git = gitCommand }) {
  const resolve = (sha) => {
    if (!/^[0-9a-f]{10,40}$/i.test(sha)) throw new Error('Expected a commit SHA')
    return git(REPO_ROOT, ['rev-parse', '--verify', `${sha}^{commit}`])
  }
  head = resolve(head)
  if (mode === 'self' && !base) return { head, commit: head, passes: 5 }
  if (mode !== 'paired') throw new Error('Choose paired, or self without compare_base')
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

// 拍照脚本，加上它一路引用到的本目录文件：两棵被测树都用这次的。现算，脚本新引用了什么不用再来这里登记一次。
// 有哪些样张、每张叫什么由 labStates.mjs 从那一版自己的源码里读，这份留在原地不换。
export function captureScripts(repoRoot) {
  const found = new Set(['design-lab.visual.spec.mjs'])
  for (const name of found) {
    const source = fs.readFileSync(path.join(repoRoot, LAB_DIR, name), 'utf8')
    for (const [, target] of source.matchAll(/\b(?:from|import)\s*\(?\s*['"]\.\/([^'"]+)['"]/g)) if (target !== 'labStates.mjs') found.add(target)
  }
  return [...found]
}

export async function withBaselineSource({ repoRoot, commit, tempRoot, git = gitCommand, paired = false, preparing, buildRoot }, render) {
  const container = fs.mkdtempSync(path.join(tempRoot, 'source-'))
  const source = path.join(container, 'repo')
  let added = false
  let linked = false
  const modules = path.join(source, 'node_modules')
  try {
    git(repoRoot, ['worktree', 'add', '--detach', source, commit])
    added = true
    const lock = lockId(source)
    const donor = [repoRoot, buildRoot].find(root => root && lockId(root) === lock)
    if (donor) {
      fs.symlinkSync(path.join(donor, 'node_modules'), modules, process.platform === 'win32' ? 'junction' : 'dir')
      linked = true
    } else if (paired?.prepared) {
      // The capture archive only contains preview dependencies, never build tools.
      paired.prepared.restoreDependencies(source)
    } else {
      const installed = await runCommand('pnpm', ['install', '--frozen-lockfile'], source)
      if (installed.code !== 0) throw new Error('基准依赖安装失败')
      preparing?.saveDependencies(source)
    }
    // Use this dispatch's capture scripts in every detached tree. Their app,
    // registry, build and server stay at their own revision.
    if (paired) paired.prepared?.restoreBundle(source, commit)
    for (const name of captureScripts(repoRoot)) {
      const file = path.join(LAB_DIR, name)
      fs.copyFileSync(path.join(repoRoot, file), path.join(source, file))
    }
    return await render(source)
  } finally {
    // 先解除本次建立的链接，避免清理工作树时进入共享依赖目录。
    if (linked && fs.lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(modules)
    if (added) git(repoRoot, ['worktree', 'remove', '--force', source])
    fs.rmSync(container, { recursive: true, force: true })
  }
}

export function localConfigSource({ sourceRoot, snapshots, results, report, calibration, unstable = [], prebuilt = false }) {
  const file = (name) => path.join(sourceRoot, 'tests/ux/design-lab', name)
  const excluded = unstable.map((name) => {
    const [screen, state] = name.split('/')
    return `design lab · ${screen} 状态 ${state} ·`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  })
  return `import base from ${JSON.stringify(pathToFileURL(file('playwright.config.mjs')).href)}\n${prebuilt ? `
const preview = base.webServer.command.split(' && ').at(-1)
if (!preview.startsWith('npx vite preview ')) throw new Error('Unrecognized lab preview command')
base.webServer.command = preview.replace('npx vite preview ', 'node node_modules/vite/bin/vite.js preview ')
` : ''}export default { ...base,
  testDir: ${JSON.stringify(path.dirname(file('playwright.config.mjs')))},
  ...(process.env.NOMI_LAB_PAIR_FILE && { fullyParallel: true, workers: 2, updateSnapshots: 'missing' }),
  globalSetup: ${JSON.stringify(file('labOwnershipSetup.mjs'))},
  snapshotPathTemplate: ${JSON.stringify(path.join(snapshots, '{arg}{ext}'))},
  outputDir: ${JSON.stringify(results)},
  reporter: [['list'], ['json', { outputFile: ${JSON.stringify(report)} }]],
  grepInvert: ${excluded.length ? `new RegExp(${JSON.stringify(excluded.join('|'))})` : 'undefined'},
  use: { ...base.use, viewport: ${JSON.stringify({ width: calibration.viewport.width, height: calibration.viewport.height })}, deviceScaleFactor: ${JSON.stringify(calibration.viewport.deviceScaleFactor)}, colorScheme: ${JSON.stringify(calibration.colorScheme)} },
  webServer: { ...base.webServer, cwd: ${JSON.stringify(sourceRoot)} }
}\n`
}

export function readRelativeReport(report, { baseline, unstable = [], paired }) {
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
          if (paired?.times && result?.duration > 0) (paired.times[name] ??= []).push(result.duration)
        }
        const errors = result?.errors ?? []
        const diff = result?.attachments?.find(attachment => attachment.path?.endsWith('-diff.png'))?.path
        const pixelsOnly = errors.length && errors.every(error => /Screenshot comparison failed|A snapshot doesn't exist at|\d+ pixels?[\s\S]*?are different|Expected an image \d+px by \d+px, received \d+px by \d+px/.test(error.message ?? ''))
        if (paired && !name && (test.results?.length !== 1 || result?.status !== 'passed')) {
          failures.push({ name: `${screen}/${spec.title}`, reason: errors[0]?.message?.slice(0, 350) || 'control failure' })
          continue
        }
        if (paired && name) {
          // 基准缺图也照常打开候选格。不能把缺图、重试或渲染错误冒充「新增」或「像素变了」。
          const fresh = !baselineSet.has(name)
          if (fresh) added.push(name)
          if (paired.invalid.has(name)) continue
          const actual = result?.attachments?.find(file => file.path?.endsWith('-actual.png'))?.path
          const difference = !fresh && !paired.recording && result?.status === 'failed' && pixelsOnly && diff && actual
          const rendered = result?.status === 'passed' && !errors.length && (fresh ? actual : paired.recording || !actual)
          if (test.results?.length !== 1 || !(rendered || difference)) {
            failures.push({ name, reason: errors[0]?.message?.slice(0, 350) || result?.status || 'no result' })
            continue
          }
          if (fresh) paired.actuals.set(name, actual)
          else if (result.status === 'failed') changed.push({ name, diff, actual })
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
    ...(paired && { failures, observed: current }),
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

async function render({ sourceRoot, snapshots, results, report, configDir, calibration, update = false, unstable, screen, paired }) {
  const config = path.join(configDir, 'playwright.local.config.mjs')
  fs.writeFileSync(config, localConfigSource({ sourceRoot, snapshots, results, report, calibration, unstable, prebuilt: Boolean(paired?.prepared) }))
  fs.rmSync(report, { force: true })
  const cli = createRequire(path.join(sourceRoot, 'package.json')).resolve('@playwright/test/cli')
  const result = await runCommand(process.execPath, [cli, 'test', '-c', config, ...(update ? ['--update-snapshots'] : [])], sourceRoot, {
    ...process.env,
    NOMI_DESIGN_LAB_SCREEN: screen ?? '',
    NOMI_LAB_PAIR_FILE: paired?.selectionFile ?? '',
  })
  let json
  try {
    json = JSON.parse(fs.readFileSync(report, 'utf8'))
    if (!paired) readRelativeReport(json, { baseline: [] })
    else if (json.errors?.length) throw new Error(json.errors.map(error => error.message).join('\n'))
  } catch (error) {
    const { labOriginFor } = await import(pathToFileURL(path.join(sourceRoot, 'tests/ux/design-lab/labServer.mjs')).href)
    const triage = triageLabRun({ output: result.output, diffImages: collectDiffImages(results), exitCode: result.code || 1 })
    const message = triage.verdict === 'visual' ? '视觉道还存在非像素错误，不能给出变化结论' : formatLabFailure(triage, { resultsDir: results, origin: labOriginFor('visual') })
    throw new Error(`${message}\n${error.message}`, { cause: error })
  }
  if (!paired && update && result.code !== 0) throw new Error(`基准渲染失败（退出码 ${result.code}）`)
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

export function pairedPass(json, baseline, { registered = baseline, captured, invalid = [], actuals = new Map(), times } = {}) {
  const paired = { recording: Boolean(captured), invalid: new Set(invalid), actuals, times }
  const summary = readRelativeReport(json, { baseline, paired })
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

async function registeredTiles(sourceRoot, wanted) {
  const source = pathToFileURL(path.join(sourceRoot, 'tests/ux/design-lab/labStates.mjs'))
  const { LAB_SCREEN_IDS: ids, readLabStates: states } = await import(source.href)
  return ids.flatMap(id => states(id).map(state => `${id}/${state.id}`))
    .filter(wanted).sort()
}

export async function runLocalRelative({ repoRoot, calibration, resultsDir, screen, paired }) {
  const started = Date.now()
  const times = Object.create(null)
  const runner = { platform: process.platform, arch: process.arch }
  const resultDir = path.join(repoRoot, 'outputs/design-lab')
  fs.mkdirSync(resultDir, { recursive: true })
  const packet = paired && path.join(resultDir, 'parts', process.env.NOMI_LAB_SHARD || '1')
  if (packet) {
    fs.rmSync(packet, { recursive: true, force: true })
    fs.mkdirSync(packet, { recursive: true })
  }
  const resultFile = path.join(packet || resultDir, 'relative.json')
  fs.writeFileSync(resultFile, `${JSON.stringify({ status: 'running' })}\n`)
  const cacheRoot = path.join(os.homedir(), '.cache/nomi/design-lab')
  fs.mkdirSync(cacheRoot, { recursive: true })
  const scratch = fs.mkdtempSync(path.join(cacheRoot, 'run-'))
  try {
    if (Boolean(paired) === Boolean(screen)) throw new Error('要么按选片对照，要么点名一屏')
    const wanted = paired ? name => paired.selected.has(name) : name => name.startsWith(screen + '/')
    if (paired) {
      if (!paired.selected?.size) throw new Error('Expected a nonempty lab selection')
      paired.selectionFile = path.join(scratch, 'part.json')
      fs.writeFileSync(paired.selectionFile, JSON.stringify([...paired.selected]))
    }
    const commit = paired?.commit ?? gitCommand(repoRoot, ['merge-base', 'HEAD', 'origin/main'])
    const browserVersion = browserVersionOf(repoRoot)
    const withSource = (sha, run) => withBaselineSource({ repoRoot, commit: sha, tempRoot: scratch, paired }, async (sourceRoot) => {
      if (browserVersionOf(sourceRoot) !== browserVersion) throw new Error('两端浏览器内核版本不同，不能给出同机像素结论')
      return run(sourceRoot)
    })
    const identity = { format: 2, screen, runner, host: os.hostname(), kernel: os.release(), browser: browserVersion, viewport: calibration.viewport, colorScheme: calibration.colorScheme, commit }
    if (paired) fs.rmSync(resultsDir, { recursive: true, force: true })
    const cache = paired ? path.join(scratch, 'reference') : path.join(cacheRoot, cacheKey(identity))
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
          sourceRoot, snapshots, calibration, configDir: scratch, screen, paired,
          results: paired ? path.join(resultsDir, 'reference') : path.join(staging, 'test-results'),
          report: path.join(paired ? resultDir : staging, 'render.json'),
        }
        const registered = await registeredTiles(sourceRoot, wanted)
        const recorded = registered.length ? await render({ ...options, update: true }) : null
        const baseline = snapshotNames(snapshots)
        if (paired) {
          // 按被测提交的清单核名。参照格出错仍打开候选，双方都看不到的格也必须报红。
          const reference = registered.length ? pairedPass(recorded, registered, { captured: baseline, times }) : { failures: [] }
          manifest = { identity, baseline: registered, reference }
          return
        }
        // 主分支还没有这一屏：没有参考，当前每一格都算新增。
        if (!recorded) {
          manifest = { identity, baseline: [], unstable: [] }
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
    if (!paired && manifest.baseline.some((name) => !fs.existsSync(path.join(snapshots, `${name}.png`)))) throw new Error(`基准缓存不完整：删除 ${cache} 后重跑`)
    if (!paired) pruneCache(cacheRoot, cache)
    const { baseline } = manifest
    if (!paired) fs.rmSync(resultsDir, { recursive: true, force: true })
    const compare = (sourceRoot, results, report, unstable) => render({
      sourceRoot, snapshots, calibration, configDir: scratch, results, report, unstable, screen, paired,
    })
    if (paired) {
      const runs = []
      const actuals = new Map()
      const reference = manifest.reference
      const invalid = reference.failures.map(item => item.name)
      for (const item of reference.failures) console.error(`Reference failed: ${item.name} — ${item.reason}`)
      await withSource(paired.head, async (sourceRoot) => {
        const registered = await registeredTiles(sourceRoot, wanted)
        for (const tile of paired.selected) {
          if (!baseline.includes(tile) && !registered.includes(tile)) throw new Error(`Unknown selected tile: ${tile}`)
        }
        for (let pass = 1; pass <= paired.passes; pass++) {
          if (!registered.length) {
            runs.push({ compared: 0, changed: [], added: [], removed: baseline, unstable: [], failures: [] })
            continue
          }
          const json = await compare(sourceRoot, path.join(resultsDir, String(pass)), path.join(resultDir, `pass-${pass}.json`))
          const run = pairedPass(json, baseline, { registered, invalid, actuals, times })
          for (const item of run.failures) console.error(`Pass ${pass} failed: ${item.name} — ${item.reason}`)
          runs.push(run)
          console.log(`${commit} → ${paired.head} [${pass}/${paired.passes}]: ${run.compared} compared, ${run.changed.length} changed`)
        }
      })
      // 点得出格名的失败是那一格画不出来，照记，别的格照比；点不出的是这一趟没跑完，什么结论都不能给。
      const broken = new Set([...invalid, ...runs.flatMap(run => run.failures.map(item => item.name))])
      const incomplete = [...broken].some(name => !paired.selected.has(name))
      if (!incomplete) {
        // Only keep the images that a reviewer needs. No absolute runner paths in a review packet.
        const save = (tile, kind, source) => {
          const target = path.join(packet, tile + '-' + kind + '.png')
          fs.mkdirSync(path.dirname(target), { recursive: true })
          fs.copyFileSync(source, target)
        }
        // Only the isolated comparison may record new states. Existing states still need a diff.
        const image = (tile, file, kind) => {
          if (!file?.endsWith('-' + kind + '.png') || !path.resolve(file).startsWith(resultsDir + path.sep)) {
            throw new Error('Invalid screenshot attachment for ' + tile)
          }
          return file
        }
        for (const tile of broken) {
          const before = path.join(snapshots, tile + '.png')
          if (fs.existsSync(before)) save(tile, 'base', before)
        }
        for (const run of runs) {
          for (const tile of run.removed) if (!broken.has(tile)) save(tile, 'base', path.join(snapshots, tile + '.png'))
          for (const tile of run.added) if (!broken.has(tile)) save(tile, 'head', image(tile, actuals.get(tile), 'actual'))
          for (const entry of run.changed) {
            save(entry.name, 'base', path.join(snapshots, entry.name + '.png'))
            save(entry.name, 'head', image(entry.name, entry.actual, 'actual'))
            save(entry.name, 'diff', image(entry.name, entry.diff, 'diff'))
            delete entry.diff
            delete entry.actual
          }
        }
      }
      // 两个不同版本允许有意增删，同提交的注册表必须相同。
      const same = !broken.size && runs.every(run => !run.changed.length &&
        (commit !== paired.head || (!run.added.length && !run.removed.length)))
      const summary = {
        status: incomplete ? 'incomplete' : 'complete', verdict: incomplete ? 'unmeasured' : same ? 'pass' : 'mismatch',
        shard: Number(process.env.NOMI_LAB_SHARD || 1), parts: paired.parts, selected: [...paired.selected],
        baseCommit: commit, headCommit: paired.head, runner, browser: browserVersion,
        tolerance: pairTolerance, baseline, reference, runs, elapsedMs: Date.now() - started,
        durationMs: Object.fromEntries(Object.entries(times).map(([name, values]) => [name, medianMs(values)])),
      }
      fs.writeFileSync(resultFile, `${JSON.stringify(summary, null, 2)}\n`)
      return incomplete ? 1 : paired.collect || same ? 0 : 1
    }
    const currentNames = new Set(await registeredTiles(repoRoot, wanted))
    const unstable = manifest.unstable.filter((name) => currentNames.has(name))
    const json = await compare(repoRoot, resultsDir, path.join(scratch, 'current.json'), unstable)
    const summary = { status: 'complete', baseCommit: commit, cache, cacheHit: reused, runner, browser: browserVersion, ...readRelativeReport(json, { baseline, unstable }), elapsedMs: Date.now() - started }
    fs.writeFileSync(resultFile, `${JSON.stringify(summary, null, 2)}\n`)
    console.log(`\n✅ ${summary.changed.length} 格相对主分支变了；基准 ${commit}；比了 ${summary.compared} 格；新增 ${summary.added.length} 格；删除 ${summary.removed.length} 格；本机不稳定，没比 ${unstable.length} 格。`)
    for (const { name, diff } of summary.changed) console.log(`  变化 ${name}：${diff}`)
    for (const [kind, names] of [['新增', summary.added], ['删除', summary.removed], ['本机不稳定，没比', unstable]]) for (const name of names) console.log(`  ${kind} ${name}`)
    console.log(`结果：${resultFile}\n合并不看这个；合进主干后，每天早上在 Linux 上把前一天改到的格全比一遍。`)
    return 0
  } catch (error) {
    fs.writeFileSync(resultFile, `${JSON.stringify({ status: 'failed', error: error.message, elapsedMs: Date.now() - started }, null, 2)}\n`)
    console.error(`\n🚧 本机相对检查失败，未得出完整变化结论：${error.message}`)
    return 1
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}


/** 这一对之间改过、画面会读到的文件。package.json 只加了条检查命令不算：以前为它把全部格都拍一遍（30 天 103 次）。 */
export function changedInputs({ commit, head }, git = gitCommand, root = REPO_ROOT) {
  const manifest = sha => packagingManifest(git(root, ['show', `${sha}:package.json`]))
  return git(root, ['diff', '--name-only', '-z', '--no-renames', commit, head]).split('\0')
    .filter(file => isLabPictureInput(file) && (file !== 'package.json' || manifest(commit) !== manifest(head)))
}

/** 这一对之间合进主干的请求，每份带它自己改过的画面文件。 */
export function mergesBetween({ commit, head }, git = gitCommand, root = REPO_ROOT) {
  return git(root, ['log', '--first-parent', '--format=%H%x09%s%x09%b%x00', `${commit}..${head}`]).split('\0').map(entry => entry.trim()).filter(Boolean)
    .map(entry => {
      const [sha, subject, body = ''] = entry.split('\t')
      const number = /^Merge pull request #(\d+)|\(#(\d+)\)$/.exec(subject)
      return { number: number ? `#${number[1] ?? number[2]}` : sha.slice(0, 10), title: number?.[1] ? body.split('\n')[0] : subject, files: changedInputs({ commit: `${sha}^1`, head: sha }, git, root) }
    }).filter(merge => merge.files.length)
}

// 同一个计划既是分片清单，也是收齐以后核对漏拍、重拍的依据。
export async function planSelection(pair) {
  const files = changedInputs(pair)
  if (pair.passes === 1 && !files.length) {
    return { ...pair, parts: 0, tiles: [], added: [], removed: [], touched: {}, merges: [] }
  }
  const scratch = makeTempDir('lab-selection-')
  try {
    const preparing = preparedLab(REPO_ROOT)
    const options = { repoRoot: REPO_ROOT, tempRoot: scratch, preparing }
    const graph = async (source, sha) => {
      const result = await labGraph(source)
      const unclaimed = sha === pair.head ? unclaimedInputs(result, file => fs.existsSync(path.join(source, file))) : []
      if (unclaimed.length) throw new Error(`画面读到了没认领的文件，改了它就没人比画面：${unclaimed.join('、')}。加进 tests/ux/design-lab/pairedSelection.mjs 的 PICTURE_INPUTS。`)
      preparing.saveBundle(source, sha)
      return result
    }
    // Historical pairs can share a lock different from the dispatcher. Keep the
    // first full install alive for the second build, then remove both trees.
    const [base, head] = await withBaselineSource({ ...options, commit: pair.commit }, async buildRoot => {
      const before = await graph(buildRoot, pair.commit)
      if (pair.head === pair.commit) return [before, before]
      const after = await withBaselineSource({ ...options, commit: pair.head, buildRoot }, source => graph(source, pair.head))
      return [before, after]
    })
    const selected = head === base ? { tiles: [...base.all].sort(), parts: 4 } : affectedTiles(files, base, head)
    if (selected.parts === 4) {
      selected.shards = partitionTiles(selected.tiles)
      preparing.saveDependencies(REPO_ROOT)
      preparing.saveReview()
    }
    const added = selected.tiles.filter(name => !base.all.has(name))
    const removed = selected.tiles.filter(name => !head.all.has(name))
    const merges = mergesBetween(pair)
    const touched = touchedBy(selected.tiles, merges, base, head)
    return checkSelection({ ...pair, ...selected, added, removed, touched, merges: merges.map(({ number, title }) => ({ number, title })), artifacts: preparing.hashes }, pair.head, pair.commit)
  } finally {
    cleanupTestTemp(scratch)
  }
}

if (import.meta.main) {
  if (process.platform !== 'linux' || !process.env.CI) throw new Error('Paired screenshots require Linux CI')
  const { NOMI_LAB_HEAD: head, NOMI_LAB_BASE: base, NOMI_LAB_MODE = 'paired' } = process.env
  const pair = comparisonPlan({ head, base, mode: NOMI_LAB_MODE })
  const filename = path.join(REPO_ROOT, 'outputs/design-lab/selection.json')
  if (process.argv.includes('--plan')) {
    const value = await planSelection(pair).catch(error => {
      console.log(`::error title=样张没比成::${error.message.replaceAll('\n', '%0A')}`)
      throw error
    })
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, JSON.stringify(value))
    const report = `${value.tiles.length} tiles in ${value.parts} parts`
    console.log(report)
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `parts=${value.parts}\n`)
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n')
  } else {
    const plan = checkSelection(JSON.parse(fs.readFileSync(filename, 'utf8')), pair.head, pair.commit)
    const shard = process.env.NOMI_LAB_SHARD
    if (plan.parts !== (shard ? 4 : 1)) throw new Error('Wrong number of shards for this run')
    const selected = new Set(tilesForPart(plan, shard))
    process.exitCode = await runLocalRelative({
      repoRoot: REPO_ROOT, calibration: readCalibration(), resultsDir: path.join(REPO_ROOT, 'test-results'),
      paired: { ...pair, parts: plan.parts, selected, prepared: preparedLab(REPO_ROOT, plan.artifacts), collect: process.argv.includes('--capture') },
    })
  }
}
