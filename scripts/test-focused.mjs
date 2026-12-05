import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { splitNulPaths } from './lib/gitPaths.mjs'
import { makeTempDir } from './_test-temp.mjs'
import { HEADROOM_OUT_ENV, HEADROOM_RATIO, formatHeadroomFailure, headroomViolations, slowestCases } from './vitest-headroom-reporter.mjs'

/** 快检车道的 Vitest 都挂上余量量具（见 vitest-headroom-reporter.mjs 顶部：PR 上单跑就用掉一半超时的，合入后满载分片必超时）。 */
export const HEADROOM_REPORTER_ARGS = Object.freeze(['--reporter=default', '--reporter=./scripts/vitest-headroom-reporter.mjs'])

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
  const normalized = files.map((file) => file.replaceAll('\\', '/'))
  const directVitest = new Set(normalized.filter(isVitestFile).filter((file) => !isNodeTestFile(file)))
  const directNode = new Set(normalized.filter(isNodeTestFile))
  const related = new Set()
  const sourceFiles = normalized.filter((file) => isSourceFile(file) && !isVitestFile(file) && !isNodeTestFile(file))

  for (const file of sourceFiles) {
    const siblings = siblingTests(file, projectRoot)
    for (const sibling of siblings) {
      if (isNodeTestFile(sibling)) directNode.add(sibling)
      else directVitest.add(sibling)
    }
    if (siblings.length === 0 && fs.existsSync(path.join(projectRoot, file))) related.add(file)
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
    commands.push({ label: 'focused Vitest', command: pnpm, args: ['exec', 'vitest', 'run', ...HEADROOM_REPORTER_ARGS, ...targets.vitest], headroom: true })
  }
  if (targets.related.length > 0) {
    commands.push({
      label: 'focused related Vitest',
      command: pnpm,
      args: ['exec', 'vitest', 'related', '--run', '--passWithNoTests', ...HEADROOM_REPORTER_ARGS, ...targets.related],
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
  if (cases.length > 0) {
    const top = slowestCases(cases).map((item) => `${item.file} > ${item.name} ${(item.durationMs / 1000).toFixed(1)}s / ${(item.timeoutMs / 1000).toFixed(0)}s（${Math.round((item.durationMs / item.timeoutMs) * 100)}%）`)
    console.log(`focused headroom：${cases.length} 条用例，最慢的 ${top.length} 条：\n  ${top.join('\n  ')}`)
  }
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
