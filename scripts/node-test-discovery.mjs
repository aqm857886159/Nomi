import fs from 'node:fs'
import path from 'node:path'
import { load } from 'js-yaml'
import { resolveReachable } from './check-gates-chain.mjs'
import { SITE_STEPS } from './check-site.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { loadTypeScript } from './lib/moduleReferences.mjs'

export const EXCLUSIONS_FILE = 'docs/engineering/node-test-exclusions.json'
const SUITES = 'test:node-suites'
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8')

export function trackedNodeTests(root) {
  return gitPaths(['ls-files', '--', '*.node-test.mjs'], { cwd: root })
}

function inputs(root, {
  scripts = JSON.parse(read(root, 'package.json')).scripts,
  workflowYml = read(root, '.github/workflows/quality-gate.yml'),
  siteSteps = SITE_STEPS,
  trackedFiles = trackedNodeTests(root),
} = {}) {
  const { jobs } = load(workflowYml)
  const steps = Object.values(jobs ?? {}).flatMap((job) => job.steps ?? [])
    .filter((step) => step.run)
    .map((step) => ({ ...step, run: step.run.replace(/(?:^|\s)#.*$/gm, '') }))
  return { scripts, steps, siteSteps, trackedFiles }
}

function scriptCommands(scripts, entry) {
  return [...resolveReachable(scripts, entry)].map((name) => scripts[name] ?? '')
}

function matchingFiles(trackedFiles, commands) {
  const patterns = commands.flatMap((command) => command.match(/[^\s'";&|]+\.node-test\.mjs(?=$|[\s'";&|])/g) ?? [])
    .map((pattern) => pattern.replace(/^\.\//, ''))
  const literals = new Set(patterns)
  const globs = patterns.filter((pattern) => /[*?{[]/.test(pattern))
  return new Set(trackedFiles.filter((file) => literals.has(file) || globs.some((glob) => path.matchesGlob(file, glob))))
}

function contractsCoverage(root, { scripts, steps, siteSteps, trackedFiles }) {
  // 即使工作流间接引用 test，也不能把待验证的 runner 或 focused 算进既有覆盖。
  const otherScripts = { ...scripts }
  delete otherScripts[SUITES]
  delete otherScripts['test:system:focused']
  const entries = new Set(['gates:contracts'])
  const commands = steps.map((step) => step.run)
  for (const command of commands) {
    for (const [, name] of command.matchAll(/\bpnpm\s+run\s+([\w:-]+)/g)) {
      if (Object.hasOwn(otherScripts, name)) entries.add(name)
    }
  }
  for (const entry of entries) commands.push(...scriptCommands(otherScripts, entry))
  for (const step of siteSteps) commands.push(...step.args)

  const covered = matchingFiles(trackedFiles, commands)
  // Set 迭代会访问新加入的文件，同时自然截断环。只认顶层静态 import，避免注释、夹具或条件加载造成假绿。
  const tracked = new Set(trackedFiles)
  for (const file of covered) {
    if (!fs.existsSync(path.join(root, file))) continue
    const source = read(root, file)
    if (!source.includes('.node-test.mjs')) continue
    const ts = loadTypeScript()
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      const specifier = statement.moduleSpecifier.text
      if (!/^\.{1,2}\//.test(specifier) || !specifier.endsWith('.node-test.mjs')) continue
      const imported = path.posix.join(path.posix.dirname(file), specifier)
      if (tracked.has(imported)) covered.add(imported)
    }
  }
  return covered
}

export function collectContractsCoveredNodeTests(root, opts = {}) {
  return contractsCoverage(root, inputs(root, opts))
}

export function readNodeTestExclusions(root) {
  return JSON.parse(read(root, EXCLUSIONS_FILE))
}

function runnerFiles(trackedFiles, contractsCovered, exclusionsDoc) {
  const excludedSet = new Set(exclusionsDoc.exclusions.map((entry) => entry.file))
  return trackedFiles.filter((file) => !contractsCovered.has(file) && !excludedSet.has(file)).sort()
}

export function discoverFullLaneRunnerNodeTests(root, opts = {}) {
  const data = inputs(root, opts)
  return runnerFiles(data.trackedFiles, contractsCoverage(root, data), opts.exclusionsDoc ?? readNodeTestExclusions(root))
}

const RUNS_RUNNER_RE = /(?:^|&&|;)\s*node\s+(?:\.\/)?scripts\/run-node-test-suites\.mjs\s*(?=$|&&|;)/m

export function collectFullLaneCoveredNodeTests(root, opts = {}) {
  const data = inputs(root, opts)
  const { scripts, steps, trackedFiles } = data
  const covered = contractsCoverage(root, data)
  const runsSuites = steps.some((step) => /\bunit\s*==\s*['"]full['"]/.test(step.if)
    && (/(?:^|&&|;)\s*pnpm run test:node-suites\s*(?=$|&&|;)/m.test(step.run) || RUNS_RUNNER_RE.test(step.run)))
  const runsRunner = RUNS_RUNNER_RE.test(scripts[SUITES])
  if (runsSuites && runsRunner) {
    for (const file of runnerFiles(trackedFiles, covered, opts.exclusionsDoc ?? readNodeTestExclusions(root))) covered.add(file)
  }
  for (const file of matchingFiles(trackedFiles, scriptCommands(scripts, SUITES))) covered.add(file)
  return covered
}

function utcDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const ms = Date.parse(value)
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value) ? ms : NaN
}

export function nodeTestCoverageProblems({ trackedFiles, fullLaneCoveredFiles, exclusionsDoc, nowMs = Date.now() }) {
  const tracked = new Set(trackedFiles.filter((file) => file.endsWith('.node-test.mjs')))
  const covered = new Set(fullLaneCoveredFiles)
  const excluded = new Set()
  const problems = []
  const maxReviewDays = exclusionsDoc.maxReviewDays ?? 120
  for (const { file, reason, addedAt, reviewBy } of exclusionsDoc.exclusions) {
    if (!tracked.has(file)) problems.push(`${file} 未受 Git 跟踪，删除过期登记`)
    if (covered.has(file)) problems.push(`${file} 已由 full 覆盖，删除多余登记`)
    if (excluded.has(file)) problems.push(`${file} 重复登记`)
    excluded.add(file)
    if (typeof reason !== 'string' || reason.trim().length < 10) problems.push(`${file} 的 reason 不足 10 个字符`)
    if (!Number.isFinite(utcDay(addedAt))) problems.push(`${file} 的 addedAt 必须是 YYYY-MM-DD`)
    const reviewByMs = utcDay(reviewBy)
    if (!Number.isFinite(reviewByMs)) problems.push(`${file} 的 reviewBy 必须是 YYYY-MM-DD`)
    else if (reviewByMs <= nowMs) problems.push(`${file} 已到复查日 ${reviewBy}`)
    else if (reviewByMs - nowMs > maxReviewDays * 86_400_000) problems.push(`${file} 的 reviewBy 超过 ${maxReviewDays} 天`)
  }
  for (const file of tracked) {
    if (!covered.has(file) && !excluded.has(file)) problems.push(`${file} 未被 CI full 车道覆盖`)
  }
  return problems
}
