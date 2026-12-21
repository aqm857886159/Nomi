import fs from 'node:fs'
import { classifyValidationPolicy, VALIDATION_POLICY_OUTPUTS } from './validation-policy.mjs'
import { gitNameStatus } from './lib/gitPaths.mjs'

function changedEntries({ cwd = process.cwd(), base, head } = {}) {
  if (!base || !head) return []
  // 路径一律经 gitNameStatus 读（`-z`）：默认 quotePath 会把非 ASCII 路径转义并加引号，
  // 分类器于是把 `docs/中文.md` 当成不认识的路径，整条 PR 的验证档被选错。
  return gitNameStatus(['diff', '--name-status', '--find-renames', base, head, '--'], { cwd })
}

export function resolveProfileFromEnvironment(env = process.env, cwd = process.cwd()) {
  const eventName = env.GITHUB_EVENT_NAME || 'pull_request'
  const requestedMode = env.NOMI_VALIDATION_MODE || ''
  // A Contracts-only first parent cannot establish the scope of an unverified batch.
  if (eventName === 'push' && requestedMode === 'full') {
    return { ...classifyValidationPolicy([], { requestedMode }), reason: 'unknown_main_base_fail_closed' }
  }
  // Push creation has no previous commit. Keep the full release policy for this sentinel.
  if (env.NOMI_BASE_SHA === '0'.repeat(40)) {
    return { ...classifyValidationPolicy([], { requestedMode: 'full' }), reason: 'zero_base_sha_fail_closed' }
  }
  const entries = changedEntries({ cwd, base: env.NOMI_BASE_SHA, head: env.NOMI_HEAD_SHA || 'HEAD' })
  return classifyValidationPolicy(entries, { eventName, requestedMode })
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
  const result = resolveProfileFromEnvironment()
  writeGithubOutput(result, process.env.GITHUB_OUTPUT, process.env.NOMI_BASE_SHA || '')
  console.log(
    `quality-gate policy: unit=${result.unit}, desktop=${result.desktop}, journeys=${result.journeys}, spendWalks=${result.spendWalks}, canvas=${result.canvas}, performance=${result.performance}, package=${result.package}, visual=${result.visual} (${result.reason}; ${result.files.length} changed files)`,
  )
}
