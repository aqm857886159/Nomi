#!/usr/bin/env node
// 多分片单测报告合并器（nomi-collab#443 第 4 项）：
//   · 支持直接消费 Vitest 原生 `--reporter=blob` 分片产物（调用 `vitest run --merge-reports` 合成为统一 JSON），
//     也支持直接合并多分片 Vitest JSON + flaky JSON 产物；
//   · 一眼列出最慢 10 条单测用例（Top 10 Slowest Cases）、最慢 10 个测试文件、以及重跑才过的 Flaky 用例；
//   · 严格限制合并产物 < 5 MB（剥离通过用例冗余日志、截断超大失败堆栈并硬校验字节数）。

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { makeTempDir } from './_test-temp.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const MAX_MERGED_REPORT_BYTES = 5 * 1024 * 1024
export const TOP_SLOWEST_LIMIT = 10

function relFile(filePath, root = repoRoot) {
  if (!filePath) return 'unknown'
  const normRoot = path.resolve(root)
  const resolved = path.resolve(root, filePath)
  const rel = resolved.startsWith(`${normRoot}${path.sep}`) ? path.relative(normRoot, resolved) : String(filePath)
  return rel.replaceAll('\\', '/')
}

/**
 * Vitest 原生 Reporter：在 `vitest run --merge-reports=<blobDir>` 回放所有分片 blob 时，
 * 直接读取 Vitest 自带的 `TestCase.diagnostic()`（含 `flaky`、`retryCount`、`duration`，内置 `--reporter=json` 会丢掉 `retryCount`）。
 */
export default class MergedUnitBlobReporter {
  onTestRunEnd(testModules) {
    const outFile = process.env.NOMI_VITEST_MERGED_RAW_JSON
    if (!outFile) return
    const testResults = []
    for (const mod of testModules ?? []) {
      const modDiag = mod.diagnostic?.() ?? {}
      const assertionResults = []
      for (const tc of mod.children?.allTests?.() ?? []) {
        const diag = tc.diagnostic?.() ?? {}
        const res = tc.result?.() ?? {}
        const state = String(res.state ?? 'unknown')
        const status = state === 'passed' ? 'passed' : state === 'failed' ? 'failed' : 'skipped'
        assertionResults.push({
          fullName: tc.fullName ?? tc.name ?? 'unnamed',
          status,
          duration: Number(diag.duration ?? 0) || 0,
          flaky: Boolean(diag.flaky),
          retryCount: Number(diag.retryCount ?? 0) || 0,
          failureMessages: (res.errors ?? []).map((err) => String(err?.stack || err?.message || err)),
        })
      }
      const modErrors = (mod.errors?.() ?? []).map((err) => String(err?.stack || err?.message || err))
      const modState = String(mod.state?.() ?? (modErrors.length > 0 ? 'failed' : 'passed'))
      testResults.push({
        name: mod.moduleId ?? mod.relativeModuleId ?? 'unknown',
        status: modState === 'failed' || modErrors.length > 0 ? 'failed' : 'passed',
        message: modErrors.join('\n'),
        startTime: 0,
        endTime: Number(modDiag.duration ?? 0) || 0,
        assertionResults,
      })
    }
    fs.writeFileSync(outFile, JSON.stringify({ testResults }))
  }
}

/** 调用 Vitest 原生 `--merge-reports` 把多台机器的 `.blob` 分片合并成一份保留 flaky/retry 诊断的 JSON 对象。 */
export function mergeVitestBlobsToJson(blobDir, { cwd = repoRoot, configPath = null } = {}) {
  const resolvedBlobDir = path.resolve(cwd, blobDir)
  if (!fs.existsSync(resolvedBlobDir)) {
    throw new Error(`blob 目录不存在：${resolvedBlobDir}`)
  }
  const blobFiles = fs.readdirSync(resolvedBlobDir).filter((name) => !name.startsWith('.'))
  if (blobFiles.length === 0) {
    throw new Error(`blob 目录为空：${resolvedBlobDir}`)
  }
  const tmpDir = makeTempDir('nomi-vitest-blob-merge-')
  const outJson = path.join(tmpDir, 'merged-vitest.json')
  try {
    const vitestCli = path.join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs')
    const selfReporter = fileURLToPath(import.meta.url)
    const args = [
      vitestCli,
      'run',
      `--merge-reports=${resolvedBlobDir}`,
      `--reporter=${selfReporter}`,
    ]
    if (configPath) args.push('--config', path.resolve(cwd, configPath))
    const result = spawnSync(process.execPath, args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, NOMI_VITEST_MERGED_RAW_JSON: outJson },
      maxBuffer: 32 * 1024 * 1024,
    })
    if (!fs.existsSync(outJson)) {
      throw new Error(`vitest --merge-reports 未产出 JSON（exit=${result.status}）：${(result.stderr || result.stdout || '').slice(0, 500)}`)
    }
    return JSON.parse(fs.readFileSync(outJson, 'utf8'))
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

function normalizeAssertionRow(assertion, file, shardLabel, maxFailureChars) {
  const fullName = String(
    assertion.fullName
      || [...(assertion.ancestorTitles ?? []), assertion.title ?? ''].filter(Boolean).join(' > ')
      || assertion.title
      || 'unnamed',
  ).trim()
  const durationMs = Math.max(0, Number(assertion.duration ?? 0) || 0)
  const retryCount = Math.max(0, Number(assertion.retryCount ?? assertion.meta?.retryCount ?? (assertion.flaky ? 1 : 0)) || 0)
  const flaky = Boolean(assertion.flaky) || (String(assertion.status ?? '') === 'passed' && retryCount > 0)
  const status = String(assertion.status ?? 'unknown')
  const failureMessages = Array.isArray(assertion.failureMessages) && assertion.failureMessages.length > 0
    ? assertion.failureMessages.slice(0, 2).map((msg) => String(msg ?? '').slice(0, maxFailureChars))
    : []
  return {
    file,
    fullName,
    status,
    flaky,
    durationMs: Math.round(durationMs * 100) / 100,
    retryCount,
    shard: shardLabel,
    ...(failureMessages.length > 0 ? { failureMessages } : {}),
  }
}

/**
 * 把 1..N 份 Vitest JSON 报告（或 --merge-reports 合并后的 JSON）+ 可选的 vitest-flaky 报告聚合成单页精简结构，
 * 并强制保证序列化体积 < 5 MB。
 */
export function buildMergedUnitSummary({
  vitestReports = [],
  flakyReports = [],
  root = repoRoot,
  maxBytes = MAX_MERGED_REPORT_BYTES,
  topLimit = TOP_SLOWEST_LIMIT,
} = {}) {
  const buildWithCap = (maxFailureChars, includeFailedDetails) => {
    const allCases = []
    const fileMap = new Map()
    const flakyKeyMap = new Map()
    const failedSuites = []

    for (const [idx, entry] of vitestReports.entries()) {
      const report = entry?.report ?? entry
      const shardLabel = entry?.shard ?? (`shard-${idx + 1}`)
      let shardSuiteErrors = 0
      for (const suite of report?.testResults ?? []) {
        const file = relFile(suite.name, root)
        const assertions = Array.isArray(suite.assertionResults) ? suite.assertionResults : []
        const suiteDurationMs = Math.max(
          0,
          (Number(suite.endTime) && Number(suite.startTime) ? Number(suite.endTime) - Number(suite.startTime) : 0)
            || assertions.reduce((sum, a) => sum + (Number(a.duration) || 0), 0),
        )
        const prev = fileMap.get(file)
        if (!prev || suiteDurationMs > prev.durationMs) {
          fileMap.set(file, {
            file,
            durationMs: Math.round(suiteDurationMs * 100) / 100,
            tests: assertions.length,
            shard: shardLabel,
          })
        }
        let suiteHasFailedCase = false
        for (const assertion of assertions) {
          const normalized = normalizeAssertionRow(assertion, file, shardLabel, maxFailureChars)
          allCases.push(normalized)
          if (normalized.status === 'failed') suiteHasFailedCase = true
          if (normalized.flaky) {
            flakyKeyMap.set(`${normalized.file}::${normalized.fullName}`, {
              file: normalized.file,
              fullName: normalized.fullName,
              retryCount: Math.max(1, normalized.retryCount),
              durationMs: normalized.durationMs,
              shard: normalized.shard,
            })
          }
        }
        const suiteMessage = String(suite.message ?? '').trim()
        const suiteFailed = String(suite.status ?? '') === 'failed' || (Boolean(suiteMessage) && assertions.length === 0)
        if (suiteFailed && !suiteHasFailedCase) {
          shardSuiteErrors += 1
          failedSuites.push({
            file,
            shard: shardLabel,
            message: (suiteMessage || '测试文件导入或初始化失败（0 条用例完成）').slice(0, maxFailureChars),
          })
        }
      }
      const unhandled = Array.isArray(report?.unhandledErrors) ? report.unhandledErrors : []
      if (unhandled.length > 0) {
        shardSuiteErrors += unhandled.length
        for (const err of unhandled.slice(0, 10)) {
          failedSuites.push({
            file: '(unhandled)',
            shard: shardLabel,
            message: String(err?.stack || err?.message || err).slice(0, maxFailureChars),
          })
        }
      }
      const reportedFailedSuites = Number(report?.numFailedTestSuites ?? 0) || 0
      const reportedSuccessFalse = report?.success === false
      if (shardSuiteErrors === 0 && (reportedFailedSuites > 0 || (reportedSuccessFalse && !allCases.some((c) => c.shard === shardLabel && c.status === 'failed')))) {
        failedSuites.push({
          file: '(shard)',
          shard: shardLabel,
          message: `分片报告标记失败（success=${String(report?.success)}，numFailedTestSuites=${reportedFailedSuites}）`,
        })
      }
    }

    for (const flakyEntry of flakyReports) {
      const list = Array.isArray(flakyEntry) ? flakyEntry : (flakyEntry?.flakyTests ?? [])
      const shardLabel = flakyEntry?.shard ?? null
      for (const item of list) {
        const file = relFile(item.file, root)
        const fullName = String(item.name ?? item.fullName ?? '').trim()
        if (!fullName) continue
        const key = `${file}::${fullName}`
        const existing = flakyKeyMap.get(key)
        const retryCount = Math.max(1, Number(item.retryCount ?? existing?.retryCount ?? 1))
        flakyKeyMap.set(key, {
          file,
          fullName,
          retryCount,
          durationMs: existing?.durationMs ?? 0,
          shard: existing?.shard ?? shardLabel ?? 'merged',
          ...(Array.isArray(item.errors) && item.errors.length > 0
            ? { firstAttemptError: String(item.errors[0]).slice(0, maxFailureChars) }
            : {}),
        })
      }
    }

    const topSlowestTests = [...allCases]
      .sort((a, b) => b.durationMs - a.durationMs || a.file.localeCompare(b.file) || a.fullName.localeCompare(b.fullName))
      .slice(0, topLimit)
      .map((item, rank) => ({
        rank: rank + 1,
        file: item.file,
        fullName: item.fullName,
        durationMs: item.durationMs,
        durationSec: Number((item.durationMs / 1000).toFixed(2)),
        shard: item.shard,
      }))

    const topSlowestFiles = [...fileMap.values()]
      .sort((a, b) => b.durationMs - a.durationMs || a.file.localeCompare(b.file))
      .slice(0, topLimit)
      .map((item, rank) => ({
        rank: rank + 1,
        ...item,
        durationSec: Number((item.durationMs / 1000).toFixed(2)),
      }))

    const flakyTests = [...flakyKeyMap.values()].sort(
      (a, b) => b.retryCount - a.retryCount || b.durationMs - a.durationMs || a.file.localeCompare(b.file),
    )

    const failedAll = allCases.filter((c) => c.status === 'failed')
    const failedTests = includeFailedDetails
      ? failedAll.slice(0, 100)
      : failedAll.slice(0, 30).map((row) => ({
        file: row.file,
        fullName: row.fullName,
        status: row.status,
        flaky: row.flaky,
        durationMs: row.durationMs,
        retryCount: row.retryCount,
        shard: row.shard,
      }))

    const passedTests = allCases.filter((c) => c.status === 'passed').length
    const skippedTests = allCases.filter((c) => c.status === 'skipped' || c.status === 'pending' || c.status === 'todo').length

    return {
      schemaVersion: 1,
      shardsMerged: vitestReports.length,
      totals: {
        files: fileMap.size,
        tests: allCases.length,
        passed: passedTests,
        failed: failedAll.length,
        failedSuites: failedSuites.length,
        skipped: skippedTests,
        flakyPassedOnRetry: flakyTests.length,
      },
      topSlowestTests,
      topSlowestFiles,
      flakyTests,
      failedTests,
      failedSuites: failedSuites.slice(0, 50),
      maxBytesLimit: maxBytes,
    }
  }

  let candidate = buildWithCap(600, true)
  let serialized = `${JSON.stringify(candidate, null, 2)}\n`
  if (Buffer.byteLength(serialized, 'utf8') >= maxBytes) {
    candidate = buildWithCap(120, false)
    serialized = `${JSON.stringify(candidate, null, 2)}\n`
  }
  const byteLength = Buffer.byteLength(serialized, 'utf8')
  if (byteLength >= maxBytes) {
    throw new Error(`合并后单测报告体积 ${byteLength} B 超出上限 ${maxBytes} B（5 MB）`)
  }
  candidate.reportBytes = byteLength
  return candidate
}

export function formatMergedUnitMarkdown(summary) {
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  if (!summary || ((summary.totals?.tests ?? 0) === 0 && (summary.totals?.failedSuites ?? 0) === 0)) {
    return [
      '## 4. 单测三片合一（最慢 10 条 & Flaky）',
      '',
      '- 状态：⏭️ 跳过（未提供分片报告；跳过 ≠ 通过）',
      '',
    ].join('\n')
  }
  const kb = ((summary.reportBytes ?? Buffer.byteLength(JSON.stringify(summary), 'utf8')) / 1024).toFixed(1)
  const failedSuitesCount = summary.totals.failedSuites ?? 0
  const verdict = summary.totals.failed === 0 && failedSuitesCount === 0
    ? `✅ 全部通过（${summary.totals.tests} 条用例 / ${summary.totals.files} 个文件 · Flaky 重跑才过 ${summary.totals.flakyPassedOnRetry} 条 · 产物 ${kb} KB < 5 MB）`
    : `❌ 失败 ${summary.totals.failed} 条用例、${failedSuitesCount} 个导入/套件错误（共 ${summary.totals.tests} 条用例 · Flaky 重跑才过 ${summary.totals.flakyPassedOnRetry} 条 · 产物 ${kb} KB < 5 MB）`
  const lines = [
    '## 4. 单测三片合一（最慢 10 条 & Flaky）',
    '',
    `- 结论：${verdict}`,
    '',
    '### 最慢 10 条单测用例',
    '',
    '| # | 耗时（秒） | 文件 | 用例 | 分片 |',
    '|---:|---:|---|---|---|',
    ...summary.topSlowestTests.map((row) =>
      `| ${row.rank} | ${row.durationSec.toFixed(2)}s | \`${cell(row.file)}\` | ${cell(row.fullName)} | ${cell(row.shard)} |`,
    ),
    '',
    '### 重跑才过的 Flaky 用例',
    '',
  ]
  if (summary.flakyTests.length === 0) {
    lines.push('- 无（0 条重跑才过的用例）', '')
  } else {
    lines.push(
      '| 重试次数 | 文件 | 用例 | 分片 |',
      '|---:|---|---|---|',
      ...summary.flakyTests.map((row) =>
        `| ${row.retryCount} | \`${cell(row.file)}\` | ${cell(row.fullName)} | ${cell(row.shard)} |`,
      ),
      '',
    )
  }
  return lines.join('\n')
}

function loadJsonReportsFromDir(dir) {
  if (!dir || !fs.existsSync(dir)) return { vitestReports: [], flakyReports: [] }
  const vitestReports = []
  const flakyReports = []
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue
    const full = path.join(dir, name)
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'))
    if (Array.isArray(parsed?.testResults)) {
      vitestReports.push({ shard: path.basename(name, '.json'), report: parsed })
    } else if (Array.isArray(parsed?.flakyTests)) {
      flakyReports.push({ shard: path.basename(name, '.json'), ...parsed })
    }
  }
  return { vitestReports, flakyReports }
}

function main() {
  const { values } = parseArgs({
    options: {
      blobs: { type: 'string' },
      'json-dir': { type: 'string' },
      inputs: { type: 'string' },
      out: { type: 'string', default: 'artifacts/unit-merged/unit-merged.json' },
      markdown: { type: 'string', default: 'artifacts/unit-merged/unit-merged.md' },
    },
  })

  const vitestReports = []
  const flakyReports = []

  if (values.blobs) {
    const mergedFromBlobs = mergeVitestBlobsToJson(values.blobs)
    vitestReports.push({ shard: 'blob-merged', report: mergedFromBlobs })
  }
  if (values['json-dir']) {
    const loaded = loadJsonReportsFromDir(path.resolve(values['json-dir']))
    vitestReports.push(...loaded.vitestReports)
    flakyReports.push(...loaded.flakyReports)
  }
  if (values.inputs) {
    for (const rawPath of values.inputs.split(',').map((s) => s.trim()).filter(Boolean)) {
      const parsed = JSON.parse(fs.readFileSync(path.resolve(rawPath), 'utf8'))
      if (Array.isArray(parsed?.testResults)) {
        vitestReports.push({ shard: path.basename(rawPath, '.json'), report: parsed })
      } else if (Array.isArray(parsed?.flakyTests)) {
        flakyReports.push(parsed)
      }
    }
  }

  const summary = buildMergedUnitSummary({ vitestReports, flakyReports })
  const outPath = path.resolve(values.out)
  const mdPath = path.resolve(values.markdown)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.mkdirSync(path.dirname(mdPath), { recursive: true })
  const jsonText = `${JSON.stringify(summary, null, 2)}\n`
  if (Buffer.byteLength(jsonText, 'utf8') >= MAX_MERGED_REPORT_BYTES) {
    throw new Error(`产物超出 5 MB 上限：${Buffer.byteLength(jsonText, 'utf8')} B`)
  }
  fs.writeFileSync(outPath, jsonText)
  const md = formatMergedUnitMarkdown(summary)
  fs.writeFileSync(mdPath, md)
  process.stdout.write(md)
  if (summary.totals.failed > 0 || (summary.totals.failedSuites ?? 0) > 0) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
