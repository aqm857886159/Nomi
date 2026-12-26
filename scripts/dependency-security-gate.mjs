// 依赖漏洞扫描「该不该跑、跑成了没有」。GitHub 上带路径过滤的工作流不跑就什么检查都不出，
// 通用的全绿判据又认 SKIPPED / NEUTRAL；所以合并预检按这个 PR 真实改到的文件自己判。
export const SCAN_WORKFLOW = 'Dependency Security'
export const SCAN_JOB = 'Known vulnerabilities'
/** 改到这些就必须扫。和 .github/workflows/dependency-security.yml 的 paths 逐条一致（测试钉住）。 */
export const SCAN_PATHS = Object.freeze([
  'package.json',
  'pnpm-lock.yaml',
  'marketing-docs/package.json',
  'marketing-docs/pnpm-lock.yaml',
  'dependency-exceptions.json',
  'scripts/dependency-audit.mjs',
  'scripts/lib/atomicFile.mjs',
  'scripts/fixtures/dependency-canary/**',
  '.github/actions/setup-env/**',
  '.github/workflows/dependency-security.yml',
])

const matches = (pattern, file) => (pattern.endsWith('/**') ? file.startsWith(pattern.slice(0, -2)) : file === pattern)

/** files：本 PR 改动（{ path }）；rollup：当前 head 上的检查列表。命中路径时只认明确的 SUCCESS。 */
export function dependencySecurityVerdict({ files, rollup }) {
  const hit = files.find((file) => SCAN_PATHS.some((pattern) => matches(pattern, file.path)))
  if (!hit) return { ok: true, line: null }
  const runs = (Array.isArray(rollup) ? rollup : []).filter((entry) => entry?.workflowName === SCAN_WORKFLOW && entry.name === SCAN_JOB)
  const latest = [...runs].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))).at(-1)
  if (latest && runs.every((run) => run.status === 'COMPLETED') && latest.conclusion === 'SUCCESS') {
    return { ok: true, line: '✔ 依赖漏洞扫描：当前 head 上明确成功' }
  }
  const seen = !latest ? '没有跑' : runs.some((run) => run.status !== 'COMPLETED') ? '还没跑完' : `结果是 ${latest.conclusion}`
  return { ok: false, line: `✖ 依赖漏洞扫描：这个 PR 改了 ${hit.path}，当前 head 上的「${SCAN_WORKFLOW} / ${SCAN_JOB}」${seen}；要明确 SUCCESS（可在该分支上手动触发这条工作流）` }
}
