#!/usr/bin/env node
// 四项体检一页汇总（nomi-collab#443）：
// 每天看一页就知道四件事：
//   1. 哪颗按钮读屏软件读不出（axe 按屏一行，新严重问题 0 个）；
//   2. 哪一屏摆错了（VLM 视觉布局巡检 A1–A5，无本机密钥时清晰记跳过 ≠ 通过）；
//   3. 哪条测试怎么都绿（三块核心纯逻辑变异检查漏抓 < 30% + #356 弱测试对照漏抓 >= 70%）；
//   4. 单测最慢的是哪十条、哪条重跑才过（Vitest 多分片合并报告 < 5 MB）。
// 只进手动全量入口（fullRun / 本地手动命令），绝不进 PR CI，绝不设定时 schedule。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { formatAxeMarkdown, summarizeAxeScreens, summarizeRunAxe } from '../tests/ux/fullcheck/report.mjs'
import { buildMergedUnitSummary, formatMergedUnitMarkdown, mergeVitestBlobsToJson } from './merge-unit-reports.mjs'
import { formatMutationMarkdown, runAllMutationChecks } from './mutation-check.mjs'
import { discoverScreenshots, formatVlmLayoutMarkdown, runVlmLayoutCheck } from './vlm-layout-check.mjs'

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function summarizeTopRow({ axe, vlm, mutation, unit }) {
  const axeHeadline = !axe || axe.screens === 0
    ? '⏭️ 跳过（无扫描产物）'
    : axe.pass
      ? `✅ ${axe.screens} 屏 · 0 新严重问题`
      : `❌ 新严重 ${axe.newSeriousCount} 个（无名控件 ${axe.newUnnamedButtons?.length ?? axe.unnamedButtons?.length ?? 0}）`

  const vlmHeadline = !vlm || vlm.status === 'skipped'
    ? '⏭️ 跳过（无本机密钥，跳过≠通过）'
    : vlm.status === 'passed'
      ? `✅ ${vlm.screensChecked} 屏正常 · $${vlm.spentCostUsd.toFixed(4)}`
      : vlm.reason === 'no_screenshots_found'
        ? '❌ 待检截图为 0 张（0 屏不判通过）'
        : `❌ 摆错 ${vlm.failedScreens.length} 屏 · $${vlm.spentCostUsd.toFixed(4)}`

  const mutHeadline = !mutation || !mutation.blocks?.length
    ? '⏭️ 跳过（未运行）'
    : mutation.pass
      ? `✅ ${mutation.blocks.filter((b) => b.kind === 'core').length} 核心块均 <30% · 弱对照 ≥70%`
      : `❌ ${mutation.blocks.filter((b) => !b.pass).map((b) => b.id).join('、')} 未达标`

  const unitFailedSuites = unit?.totals?.failedSuites ?? 0
  const unitHeadline = !unit || (!unit.totals?.tests && unitFailedSuites === 0)
    ? '⏭️ 跳过（无分片产物）'
    : unit.totals.failed === 0 && unitFailedSuites === 0
      ? `✅ ${unit.totals.tests} 条通过 · 最慢 ${unit.topSlowestTests[0]?.durationSec?.toFixed(2) ?? '0.00'}s · Flaky ${unit.totals.flakyPassedOnRetry} 条`
      : `❌ 失败 ${unit.totals.failed} 条 / 套件错 ${unitFailedSuites} 个 · Flaky ${unit.totals.flakyPassedOnRetry} 条`

  return [
    { name: '1. 读屏（axe）', question: '哪颗按钮读屏软件读不出', summary: axeHeadline },
    { name: '2. 摆错（VLM 布局）', question: '哪一屏摆错了', summary: vlmHeadline },
    { name: '3. 故意改坏（变异）', question: '哪条测试怎么都绿', summary: mutHeadline },
    { name: '4. 单测三片合一', question: '最慢 10 条 & 重跑才过的用例', summary: unitHeadline },
  ]
}

/** 渲染四项体检一页 Markdown 汇总。 */
export function renderFourChecksDigest({
  axe = null,
  vlm = null,
  mutation = null,
  unit = null,
  generatedAt = new Date().toISOString(),
} = {}) {
  const rows = summarizeTopRow({ axe, vlm, mutation, unit })
  const failedChecks = []
  const ranChecks = []
  if (axe && axe.screens > 0) {
    ranChecks.push('axe')
    if (!axe.pass) failedChecks.push('axe')
  }
  if (vlm && vlm.status !== 'skipped') {
    ranChecks.push('vlm')
    if (vlm.status === 'failed') failedChecks.push('vlm')
  }
  if (mutation && mutation.blocks?.length > 0) {
    ranChecks.push('mutation')
    if (!mutation.pass) failedChecks.push('mutation')
  }
  if (unit && (unit.totals?.tests > 0 || (unit.totals?.failedSuites ?? 0) > 0)) {
    ranChecks.push('unit-merge')
    if (unit.totals?.failed > 0 || (unit.totals?.failedSuites ?? 0) > 0) failedChecks.push('unit-merge')
  }
  const skippedChecks = ['axe', 'vlm', 'mutation', 'unit-merge'].filter((name) => !ranChecks.includes(name))

  const summaryBadge = failedChecks.length > 0
    ? `❌ 未达标项：${failedChecks.join('、')}`
    : ranChecks.length === 0
      ? '⏭️ 全部 4 项均跳过（跳过 ≠ 通过）'
      : skippedChecks.length > 0
        ? `⚠️ 已跑 ${ranChecks.length}/4 项达标，跳过 ${skippedChecks.join('、')}（跳过 ≠ 通过）`
        : '✅ 全部 4 项均已跑并达标'

  const lines = [
    '# 四项质量体检一页汇总',
    '',
    `> 生成时间：${generatedAt} · 只挂手动全量入口（不进合并请求 CI） · ${summaryBadge}`,
    '',
    '| 检查项 | 回答的问题 | 一眼结论 |',
    '|---|---|---|',
    ...rows.map((r) => `| ${r.name} | ${r.question} | ${r.summary} |`),
    '',
    formatAxeMarkdown(axe).trimEnd(),
    '',
    formatVlmLayoutMarkdown(vlm).trimEnd(),
    '',
    formatMutationMarkdown(mutation).trimEnd(),
    '',
    formatMergedUnitMarkdown(unit).trimEnd(),
    '',
  ]
  return {
    pass: failedChecks.length === 0 && ranChecks.length > 0,
    allRan: skippedChecks.length === 0,
    ranChecks,
    skippedChecks,
    failedChecks,
    markdown: lines.join('\n'),
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'axe-run': { type: 'string' },
      'axe-json': { type: 'string' },
      'vlm-dir': { type: 'string' },
      'vlm-json': { type: 'string' },
      'mutation-json': { type: 'string' },
      'run-mutation': { type: 'boolean', default: false },
      'unit-blobs': { type: 'string' },
      'unit-json': { type: 'string' },
      out: { type: 'string', default: 'artifacts/experience-full-run/four-checks.md' },
      json: { type: 'string', default: 'artifacts/experience-full-run/four-checks.json' },
    },
  })

  let axe = values['axe-json'] ? readJsonIfExists(path.resolve(values['axe-json'])) : null
  if (!axe && values['axe-run']) {
    axe = summarizeRunAxe(path.resolve(values['axe-run']))
  }
  if (axe?.axe) axe = axe.axe
  if (!axe) axe = summarizeAxeScreens([])

  let vlm = values['vlm-json'] ? readJsonIfExists(path.resolve(values['vlm-json'])) : null
  if (!vlm) {
    const dir = values['vlm-dir'] ? path.resolve(values['vlm-dir']) : null
    const screenshots = dir ? discoverScreenshots(dir) : []
    vlm = await runVlmLayoutCheck({ screenshots, screenshotDir: dir })
  }

  let mutation = values['mutation-json'] ? readJsonIfExists(path.resolve(values['mutation-json'])) : null
  if (!mutation && values['run-mutation']) {
    mutation = runAllMutationChecks()
  }

  let unit = values['unit-json'] ? readJsonIfExists(path.resolve(values['unit-json'])) : null
  if (!unit && values['unit-blobs']) {
    const mergedJson = mergeVitestBlobsToJson(path.resolve(values['unit-blobs']))
    unit = buildMergedUnitSummary({ vitestReports: [{ shard: 'blob-merged', report: mergedJson }] })
  }

  const digest = renderFourChecksDigest({ axe, vlm, mutation, unit })
  const outPath = path.resolve(values.out)
  const jsonPath = path.resolve(values.json)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true })
  fs.writeFileSync(outPath, digest.markdown)
  fs.writeFileSync(jsonPath, `${JSON.stringify({ pass: digest.pass, failedChecks: digest.failedChecks, axe, vlm, mutation, unit }, null, 2)}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${digest.markdown}\n`)
  process.stdout.write(digest.markdown)
  if (!digest.pass) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
