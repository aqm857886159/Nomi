// 结构测试由文件名和默认 Vitest 车道决定，测试本身加入仓库就会在下次推送运行。
import fs from 'node:fs'
import path from 'node:path'

import { gitPaths } from './lib/gitPaths.mjs'
import { isDefaultVitestFile } from './lib/testLanes.mjs'

export const SCAN_GUARDS_GATE = 'test:scan-guards'
export const VITEST_ENTRY = 'node_modules/vitest/vitest.mjs'

export function structureTests(tracked = gitPaths(['ls-files', '--', '*.structure.test.*'], { cwd: new URL('../', import.meta.url) })) {
  return tracked.filter((file) => /\.structure\.test\.\w+$/.test(file) && isDefaultVitestFile(file))
}

/** 批量守卫同时挂 default + json 报告器：从 JSON 结构直接取红掉的用例名和报错第一行，不靠解析颜色文本。 */
export function scanGuardVitestArgs(files, { timeoutMs, reportFile }) {
  return [
    VITEST_ENTRY,
    'run',
    `--testTimeout=${timeoutMs}`,
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${reportFile}`,
    ...files,
  ]
}

export function readVitestJsonReport(reportFile) {
  try {
    return JSON.parse(fs.readFileSync(reportFile, 'utf8'))
  } catch {
    return null
  }
}

const firstNonEmptyLine = (text) =>
  String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) ?? ''

function normalizeGuardPath(rawName, ran, repoRoot) {
  const normalized = String(rawName ?? '').replaceAll('\\', '/')
  const matched = ran.find((file) => normalized === file || normalized.endsWith(`/${file}`))
  if (matched) return matched
  if (repoRoot) {
    const relative = path.relative(repoRoot, rawName).replaceAll('\\', '/')
    if (relative && !relative.startsWith('..')) return relative
  }
  return normalized
}

function detailsFromReport(report, ran, repoRoot) {
  if (!Array.isArray(report?.testResults)) return null
  const entries = []
  for (const suite of report.testResults) {
    const assertions = Array.isArray(suite?.assertionResults)
      ? suite.assertionResults.filter((item) => item?.status === 'failed')
      : []
    const suiteFailed = suite?.status === 'failed' || assertions.length > 0
    if (!suiteFailed) continue
    const file = normalizeGuardPath(suite.name, ran, repoRoot)
    const cases = assertions.map((item) => ({
      name: String(item.fullName || item.title || '').trim(),
      error: firstNonEmptyLine(item.failureMessages?.[0]),
    }))
    if (cases.length === 0) {
      const error = firstNonEmptyLine(suite?.message)
      if (error) cases.push({ name: '（文件加载失败）', error })
    }
    entries.push({ file, cases })
  }
  return entries
}

/** 批量跑红了：失败输出只回放最后几行，会只剩最后一个红的；这里把所有红的守卫测试文件、用例名和报错第一行写在最后，并给出只重跑它们的命令（放在输出末尾，回放时一定看得到）。 */
export function failedGuardSummary(output, ran, { report = null, repoRoot = '' } = {}) {
  const structured = detailsFromReport(report, ran, repoRoot)
  if (structured && structured.length > 0) {
    const maxCasesPerFile = structured.length <= 2 ? 4 : 2
    const lines = [`[pre-push] 红的守卫测试 ${structured.length} 个：`]
    for (const { file, cases } of structured) {
      lines.push(`  ${file}`)
      for (const item of cases.slice(0, maxCasesPerFile)) {
        const suffix = item.error ? `：${item.error}` : ''
        lines.push(`    - ${item.name}${suffix}`)
      }
      if (cases.length > maxCasesPerFile) {
        lines.push(`    - … 另有 ${cases.length - maxCasesPerFile} 条失败用例`)
      }
    }
    lines.push(`只重跑它们：node ${VITEST_ENTRY} run ${structured.map(({ file }) => file).join(' ')}`)
    return lines.join('\n')
  }
  const lines = String(output).split('\n').filter((line) => line.includes('FAIL'))
  const failed = ran.filter((file) => lines.some((line) => line.includes(file)))
  if (failed.length === 0) return '[pre-push] 批量守卫红了，但输出里没认出是哪几个（看上面的 FAIL 行）'
  return [`[pre-push] 红的守卫测试 ${failed.length} 个：`, ...failed.map((file) => `  ${file}`), `只重跑它们：node ${VITEST_ENTRY} run ${failed.join(' ')}`].join('\n')
}
