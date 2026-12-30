import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import tileRoutes from '../src/devlab/designLab/tileLock/tileRoutes.json' with { type: 'json' }
import { joinedPatterns } from './pre-push-related-tests.mjs'
import { gitPaths, splitNulPaths } from './lib/gitPaths.mjs'
import { assertTestsClaimed, findOrphanTests, isDefaultVitestFile, isTestStyleFile, otherLaneOf } from './lib/testLanes.mjs'
import { makeTempDir } from './_test-temp.mjs'
import { HEADROOM_OUT_ENV, HEADROOM_RATIO, formatHeadroomFailure, headroomViolations } from './vitest-headroom-reporter.mjs'

const { SCREEN_DIRS, TILE_LOCK_GROUPS } = tileRoutes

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

export function isNodeTestFile(file) {
  return /\.node-test\.(?:mjs|cjs)$/.test(file)
}

function isTestFile(file) {
  return isTestStyleFile(file) || isNodeTestFile(file)
}

function isSourceFile(file) {
  return /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(file)
}

function trackedTestFiles(projectRoot = root) {
  // 非 git 临时夹具目录（如单测里的 makeProject）不走 git ls-files，也不退回全盘遍历。
  if (!fs.existsSync(path.join(projectRoot, '.git'))) return []
  return gitPaths(['ls-files', '--', '*.test.*', '*.spec.*', '*.node-test.*'], { cwd: projectRoot })
    .map((file) => file.replaceAll('\\', '/'))
    .filter(isTestFile)
}

function testsReferencingNonSource(nonSourceFiles, projectRoot = root) {
  if (nonSourceFiles.length === 0) return []
  const patterns = joinedPatterns(nonSourceFiles.map(RegExp.escape)).map(
    (group) => new RegExp(`['"\`](?:\\.{1,2}\\/)*(?:${group})['"\`]`),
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

// 主进程和默认模型的产品改动已走全量。快检还会单独收到助手界面、提示词和技能。
function affectsShortFilm(file) {
  if (isTestFile(file)) return false
  if (/^skills\/.*\.md$/i.test(file)) return true
  if (!isSourceFile(file)) return false
  return /^src\/workbench\/(?:ai|capability|skillLibrary)\//.test(file)
    || /^src\/workbench\/(?:assistant[^/]*|api\/skillApi)\./i.test(file)
    || /^src\/workbench\/creation\/(?:creationAiModes|(?:use)?systemPromptOverrides)\./i.test(file)
    || file === 'scripts/check-default-assistant-completeness.mjs'
    || /^evals\/agent-editing\/short-film(?:-|\.)/.test(file)
}

export function selectFocusedTargets(files, projectRoot = root) {
  const normalized = files.map((file) => file.replaceAll('\\', '/').replace(/^\.\//, ''))
  const exists = (file) => fs.existsSync(path.join(projectRoot, file))
  const tests = new Set(normalized.filter(isTestFile))
  const related = new Set()
  const sourceFiles = normalized.filter((file) => isSourceFile(file) && !isTestFile(file))
  const nonSourceFiles = normalized.filter((file) => !isSourceFile(file))

  for (const file of sourceFiles) {
    for (const sibling of siblingTests(file, projectRoot)) tests.add(sibling)
    // 同名测试覆盖模块本身，导入它的消费者仍要交给 Vitest 依赖图。
    if (exists(file)) related.add(file)
  }

  // 非源码改动（README、docs/**、JSON 等）不在 JS/TS import 图里，vitest related 抓不到；
  // 从 git ls-files 取测试清单，按字面仓库相对路径把读它的 vitest / node:test 选进来。
  for (const testFile of testsReferencingNonSource(nonSourceFiles, projectRoot)) tests.add(testFile)

  // tileSnapshotPath 在运行时拼路径，字面路径引用和 Vitest import 图都看不见它。
  for (const file of nonSourceFiles) {
    const tile = /^src\/devlab\/designLab\/([^/]+)\/__snapshots__\/[^/]+\.snap$/.exec(file)
    if (!tile) continue
    const group = Object.entries(TILE_LOCK_GROUPS).find(([, screens]) => screens.some((id) => SCREEN_DIRS[id] === tile[1]))
    if (!group && !exists(file)) continue // 整屏连登记一起删除，旧目录不再有对应测试。
    if (!group) throw new Error('未登记样张快照目录：' + file)
    const suite = 'src/devlab/designLab/tileLock/lock-' + group[0] + '.test.tsx'
    if (!exists(suite)) throw new Error('找不到样张所属测试：' + suite)
    tests.add(suite)
  }

  // Node 回放没有 Vitest 依赖边。复用原有集合去重，只选输出离线报告的两份测试。
  if (normalized.some(affectsShortFilm)) {
    tests.add('evals/agent-editing/short-film-source.node-test.mjs')
    tests.add('evals/agent-editing/short-film-wire.node-test.mjs')
  }

  // 不管从哪条路选进来，归谁跑都在这里问 testLanes 一次。改动里删掉的测试没有东西可跑。
  const selected = [...tests].filter(exists)
  return {
    vitest: selected.filter(isDefaultVitestFile),
    related: [...related],
    node: selected.filter(isNodeTestFile),
    elsewhere: selected.filter(otherLaneOf).map((file) => ({ file, script: otherLaneOf(file).script })),
    unclaimed: findOrphanTests(selected),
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
  for (const { file, script } of targets.elsewhere) console.log(`focused tests: ${file} 由 \`${script}\` 跑，不在快检里`)
  assertTestsClaimed(targets.unclaimed)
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
