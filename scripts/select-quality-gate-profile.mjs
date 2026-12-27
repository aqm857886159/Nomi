import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { classifyValidationPolicy, packagingManifest, VALIDATION_POLICY_OUTPUTS } from './validation-policy.mjs'
import { gitNameStatus } from './lib/gitPaths.mjs'

const SHA_PATTERN = /^[0-9a-f]{40}$/

export function resolveComparisonBase({ cwd = process.cwd(), eventName = 'pull_request', base = '', head = 'HEAD' } = {}) {
  if (eventName === 'pull_request' && head) {
    // On pull_request events, github.sha points to the synthetic 2-parent merge commit
    // (refs/pull/<n>/merge). Prefer its first parent (head^1) over a potentially stale base.sha.
    const parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', head], { cwd, encoding: 'utf8' })
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (parents.length === 3 && SHA_PATTERN.test(parents[1])) {
      return parents[1]
    }
  }
  return base
}

function changedEntries({ cwd = process.cwd(), base, head } = {}) {
  if (!base || !head) return []
  // 路径一律经 gitNameStatus 读（`-z`）：默认 quotePath 会把非 ASCII 路径转义并加引号，
  // 分类器于是把 `docs/中文.md` 当成不认识的路径，整条 PR 的验证档被选错。
  const entries = gitNameStatus(['diff', '--name-status', '--find-renames', base, head, '--'], { cwd })
  // package.json 大多只是加一条检查命令；分类器看不到内容，这里替它读一眼打包那部分变没变。
  const manifestAt = (ref) => packagingManifest(execFileSync('git', ['show', `${ref}:package.json`], { cwd, encoding: 'utf8' }))
  return entries.map((entry) => entry.status === 'M' && entry.path === 'package.json' && manifestAt(base) === manifestAt(head)
    ? { ...entry, packagingUnchanged: true }
    : entry)
}

function resolveProfileAndBase(env = process.env, cwd = process.cwd()) {
  const eventName = env.GITHUB_EVENT_NAME || 'pull_request'
  const requestedMode = env.NOMI_VALIDATION_MODE || ''
  const rawBase = env.NOMI_BASE_SHA || ''
  // A Contracts-only first parent cannot establish the scope of an unverified batch.
  if (eventName === 'push' && requestedMode === 'full') {
    return { base: rawBase, result: { ...classifyValidationPolicy([], { requestedMode }), reason: 'unknown_main_base_fail_closed' } }
  }
  // Push creation has no previous commit. Keep the full release policy for this sentinel.
  if (rawBase === '0'.repeat(40)) {
    return { base: rawBase, result: { ...classifyValidationPolicy([], { requestedMode: 'full' }), reason: 'zero_base_sha_fail_closed' } }
  }
  const head = env.NOMI_HEAD_SHA || 'HEAD'
  const base = resolveComparisonBase({ cwd, eventName, base: rawBase, head })
  const entries = changedEntries({ cwd, base, head })
  return { base, result: classifyValidationPolicy(entries, { eventName, requestedMode }) }
}

export function resolveProfileFromEnvironment(env = process.env, cwd = process.cwd()) {
  return resolveProfileAndBase(env, cwd).result
}

export function writeGithubOutput(result, outputPath = process.env.GITHUB_OUTPUT, base) {
  if (!outputPath) return
  const values = VALIDATION_POLICY_OUTPUTS.map((name) => {
    const outputName = name.replace(/[A-Z]/g, (character) => `_${character.toLowerCase()}`)
    return `${outputName}=${result[name]}`
  })
  if (base !== undefined) {
    if (base && !/^[a-f0-9]{40}$/.test(base)) throw new Error('Invalid validation base SHA')
    values.unshift(`base_sha=${base}`)
  }
  fs.appendFileSync(
    outputPath,
    `${[...values, `reason=${result.reason}`, `changed_count=${result.files.length}`].join('\n')}\n`,
  )
}

if (process.argv[1] && process.argv[1].endsWith('select-quality-gate-profile.mjs')) {
  const { base, result } = resolveProfileAndBase()
  writeGithubOutput(result, process.env.GITHUB_OUTPUT, base)
  console.log(
    `quality-gate policy: unit=${result.unit}, desktop=${result.desktop}, journeys=${result.journeys}, spendWalks=${result.spendWalks}, canvas=${result.canvas}, performance=${result.performance}, package=${result.package}, visual=${result.visual}, popup=${result.popup}, orphan=${result.orphan}, hooks=${result.hooks}, evals=${result.evals} (${result.reason}; ${result.files.length} changed files)`,
  )
}
