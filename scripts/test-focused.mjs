import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { gitPaths, splitNulPaths } from './lib/gitPaths.mjs'
import { makeTempDir } from './_test-temp.mjs'
import { HEADROOM_OUT_ENV, HEADROOM_RATIO, formatHeadroomFailure, headroomViolations } from './vitest-headroom-reporter.mjs'

// 快检车道的每条 Vitest 命令都设 NOMI_VITEST_HEADROOM_OUT，让 vitest.config.ts 里常挂的余量量具写出结果，跑完在这里判红
// （见 vitest-headroom-reporter.mjs 顶部：PR 上单跑就用掉一半超时的，合入后满载分片必超时）。


const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function changedFiles({
  cwd = root,
  base = process.env.NOMI_CHANGED_BASE || 'origin/main',
  head = process.env.NOMI_CHANGED_HEAD || 'HEAD',
} = {}) {
  const result = spawnSync('git', ['diff', '-z', '--name-only', base, head], { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr || `cannot inspect ${base}..${head}`)
  // `-z`：默认 quotePath 会把非 ASCII 路径转义成 `"src/\344..."`，选测的后缀/前缀判断全落空。
  return splitNulPaths(result.stdout).map((file) => file.replaceAll('\\', '/'))
}

export function isVitestFile(file) {
  return /\.(?:test|spec)\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(file)
}

export function isNodeTestFile(file) {
  return /\.node-test\.(?:mjs|cjs)$/.test(file)
}

function isSourceFile(file) {
  return /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(file)
}

function isExcludedFromDefaultVitest(file) {
  // Mirrors OTHER_LANES in vitest.config.ts: these test-style files run in dedicated lanes
  // (real-media, agent-runtime tsc+node:test, packaging node:test, Playwright/tsx specs)
  // and cannot be passed directly to `pnpm exec vitest run`.
  return /\.realMedia\.test\.ts$/.test(file)
    || /^tests\/agent-runtime\/[^/]+\.test\.mts$/.test(file)
    || /^scripts\/packaging\/[^/]+\.test\.cjs$/.test(file)
    || /^tests\/ux\/(?:design-lab\/[^/]+\.spec\.mjs|[^/]+\.spec\.ts)$/.test(file)
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function trackedTestFiles(projectRoot = root) {
  // 非 git 临时夹具目录（如单测里的 makeProject）不走 git ls-files，也不退回全盘遍历。
  if (!fs.existsSync(path.join(projectRoot, '.git'))) return []
  return gitPaths(['ls-files', '--', '*.test.*', '*.spec.*', '*.node-test.*'], { cwd: projectRoot })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => isNodeTestFile(file) || (isVitestFile(file) && !isExcludedFromDefaultVitest(file)))
}

function testsReferencingNonSource(nonSourceFiles, projectRoot = root) {
  if (nonSourceFiles.length === 0) return []
  const patterns = nonSourceFiles.map(
    (file) => new RegExp(`['"\`](?:\\.{1,2}\\/)*${escapeRegExp(file)}['"\`]`),
  )
  const matched = []
  for (const testFile of trackedTestFiles(projectRoot)) {
    const fullPath = path.join(projectRoot, testFile)
    if (!fs.existsSync(fullPath)) continue
    const content = fs.readFileSync(fullPath, 'utf8')
    if (patterns.some((pattern) => pattern.test(content))) matched.push(testFile)
  }
  return matched
}

function siblingTests(file, projectRoot = root) {
  const ext = path.extname(file)
  const stem = file.slice(0, -ext.length)
  const candidates = [
    `${stem}.test${ext}`,
    `${stem}.spec${ext}`,
    `${stem}.integration.test${ext}`,
    `${stem}.e2e.test${ext}`,
    `${stem}.node-test.mjs`,
    `${stem}.node-test.cjs`,
  ]
  return candidates.filter((candidate) => fs.existsSync(path.join(projectRoot, candidate)))
}

export function selectFocusedTargets(files, projectRoot = root) {
  const normalized = files.map((file) => file.replaceAll('\\', '/').replace(/^\.\//, ''))
  const directVitest = new Set(normalized.filter(isVitestFile).filter((file) => !isNodeTestFile(file)))
  const directNode = new Set(normalized.filter(isNodeTestFile))
  const related = new Set()
  const sourceFiles = normalized.filter((file) => isSourceFile(file) && !isVitestFile(file) && !isNodeTestFile(file))
  const nonSourceFiles = normalized.filter((file) => !isSourceFile(file))

  for (const file of sourceFiles) {
    const siblings = siblingTests(file, projectRoot)
    for (const sibling of siblings) {
      if (isNodeTestFile(sibling)) directNode.add(sibling)
      else directVitest.add(sibling)
    }
    if (siblings.length === 0 && fs.existsSync(path.join(projectRoot, file))) related.add(file)
  }

  // 非源码改动（README、docs/**、JSON 等）不在 JS/TS import 图里，vitest related 抓不到；
  // 从 git ls-files 取测试清单，按字面仓库相对路径把读它的 vitest / node:test 选进来。
  for (const testFile of testsReferencingNonSource(nonSourceFiles, projectRoot)) {
    if (isNodeTestFile(testFile)) directNode.add(testFile)
    else directVitest.add(testFile)
  }

  return {
    vitest: [...directVitest],
    related: [...related],
    node: [...directNode],
  }
}

export function buildFocusedCommands(targets, platform = process.platform) {
  const pnpm = platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const commands = []
  if (targets.vitest.length > 0) {
    commands.push({ label: 'focused Vitest', command: pnpm, args: ['exec', 'vitest', 'run', ...targets.vitest], headroom: true })
  }
  if (targets.related.length > 0) {
    commands.push({
      label: 'focused related Vitest',
      command: pnpm,
      args: ['exec', 'vitest', 'related', '--run', '--passWithNoTests', ...targets.related],
      headroom: true,
    })
  }
  if (targets.node.length > 0) {
    commands.push({ label: 'focused Node tests', command: process.execPath, args: ['--test', ...targets.node] })
  }
  return commands
}

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
  })
  if (result.status !== 0) {
    const error = new Error(`${command} ${args.join(' ')} failed`)
    error.exitCode = result.status ?? 1
    throw error
  }
}

export function runFocusedValidation(projectRoot = root, files = changedFiles({ cwd: projectRoot })) {
  const targets = selectFocusedTargets(files, projectRoot)
  const commands = buildFocusedCommands(targets)
  if (commands.length === 0) {
    console.log('focused tests: no executable test target for this change; contracts gate remains required')
    return
  }
  const measured = []
  const outDir = makeTempDir('nomi-focused-headroom-')
  try {
    commands.forEach((invocation, index) => {
      console.log(`${invocation.label}: ${invocation.args.join(' ')}`)
      const out = path.join(outDir, `${index}.json`)
      run(invocation.command, invocation.args, projectRoot, invocation.headroom ? { ...process.env, [HEADROOM_OUT_ENV]: out } : process.env)
      if (invocation.headroom) measured.push(...readHeadroomCases(out, invocation.label))
    })
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true })
  }
  enforceHeadroom(measured)
}

/** 量具没写出结果 = 没量到，不当「余量够」（P2：不知道 ≠ 过了）。 */
export function readHeadroomCases(out, label) {
  if (!fs.existsSync(out)) throw Object.assign(new Error(`${label}：余量量具没写出结果（${out}），量不到就不放行`), { exitCode: 1 })
  return JSON.parse(fs.readFileSync(out, 'utf8')).cases
}

export function enforceHeadroom(cases, ratio = HEADROOM_RATIO) {
  const violations = headroomViolations(cases, ratio)
  if (violations.length > 0) throw Object.assign(new Error(formatHeadroomFailure(violations, ratio)), { exitCode: 1 })
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    runFocusedValidation(root)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(error && typeof error === 'object' && 'exitCode' in error ? error.exitCode : 1)
  }
}
