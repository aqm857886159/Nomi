#!/usr/bin/env node
// 刷新单测时长表 scripts/unit-durations.json：读一次跑绿的主干 Quality Gate 里几片 Unit 的日志，把每个文件真花的时间写回去。
//   node scripts/refresh-unit-durations.mjs [--run <运行号>]
// 每周由 .github/workflows/unit-durations.yml 跑一次，有变化就开合并请求；本机要有登录过的 gh。
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { execGhReadSync } from './lib/transientRetry.mjs'
import { UNIT_FILE_LINE } from './vitest-headroom-reporter.mjs'

const TABLE = new URL('./unit-durations.json', import.meta.url)
const round = (seconds) => Math.round(seconds * 10) / 10

/** 从几片日志里读出 { files, otherFileSeconds, total }。一行都没读到 = 打印格式变了，抛错，不写空表。 */
export function readUnitLogs(logs) {
  const files = {}
  let otherCount = 0, otherSeconds = 0
  for (const log of logs) {
    let rows = 0
    for (const line of log.split('\n')) {
      const match = UNIT_FILE_LINE.exec(line.trimEnd())
      if (!match) continue
      rows += 1
      if (match[3]) { otherCount += Number(match[3]); otherSeconds += Number(match[1]) }
      else files[match[2]] = Number(match[1])
    }
    if (rows === 0) throw new Error('有一片单测日志里没有 [unit-file] 行：这次运行早于这份量具，或者打印格式变了')
  }
  const listed = Object.values(files).reduce((sum, seconds) => sum + seconds, 0)
  return { files, otherFileSeconds: otherCount ? otherSeconds / otherCount : 1, total: listed + otherSeconds }
}

/** jobs：几片 Unit 作业（按片号排好）。别的套件是一步步跑的，单测是几路并行，要换算成同一种秒才能垫进最后一片。 */
export function buildTable({ run, date, jobs, logs }) {
  const { files, otherFileSeconds, total } = readUnitLogs(logs)
  const stepSeconds = (job, wanted) => job.steps.filter((step) => step.conclusion === 'success' && wanted(step.name))
    .reduce((sum, step) => sum + (Date.parse(step.completed_at) - Date.parse(step.started_at)) / 1000, 0)
  const isUnit = (name) => name.startsWith('Unit tests (full lane')
  const unitWall = jobs.reduce((sum, job) => sum + stepSeconds(job, isUnit), 0)
  if (!unitWall) throw new Error('没找到「Unit tests (full lane…」这一步：工作流改名了')
  const lanes = total / unitWall
  const beside = stepSeconds(jobs.at(-1), (name) => name.includes(`(full lane, shard ${jobs.length})`))
  return {
    '_说明': '单测每个文件上次真花的秒数（装载 + 用例），只用来把单测在几台机器上摊匀，不是预算。由 scripts/refresh-unit-durations.mjs 生成，别手改。',
    source: { run, date },
    otherFileSeconds: round(otherFileSeconds),
    besideLastShardSeconds: Math.round(beside * lanes),
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, seconds]) => [file, round(seconds)])),
  }
}

/** 比上次多出 60 秒以上的文件。没逐份记过的按「其余」那个数算。只给人看，不拦：云端机器快慢不一，按秒数判红会误伤。 */
export function slowedFiles(previous, next, seconds = 60) {
  return Object.entries(next.files)
    .map(([file, now]) => ({ file, before: previous.files[file] ?? previous.otherFileSeconds, now }))
    .filter(({ before, now }) => now - before >= seconds)
    .sort((a, b) => (b.now - b.before) - (a.now - a.before))
}

function main(argv = process.argv.slice(2)) {
  const gh = (...args) => execGhReadSync(args, { maxBuffer: 1 << 28 })
  const at = argv.indexOf('--run')
  const run = at >= 0 ? Number(argv[at + 1])
    : JSON.parse(gh('run', 'list', '--workflow', 'quality-gate.yml', '--branch', 'main', '--event', 'push', '--status', 'success', '--limit', '1', '--json', 'databaseId'))[0]?.databaseId
  if (!Number.isInteger(run)) throw new Error('没有可用的运行号')
  const jobs = JSON.parse(gh('api', `repos/{owner}/{repo}/actions/runs/${run}/jobs?per_page=100`)).jobs
    .filter((job) => /^Unit \(\d+\)$/u.test(job.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  if (jobs.length < 2) throw new Error(`运行 ${run} 没有分片跑单测，换一次全量的`)
  const logs = jobs.map((job) => gh('api', `repos/{owner}/{repo}/actions/jobs/${job.id}/logs`))
  const table = buildTable({ run, date: jobs[0].completed_at.slice(0, 10), jobs, logs })
  const previous = JSON.parse(fs.readFileSync(TABLE, 'utf8'))
  fs.writeFileSync(TABLE, `${JSON.stringify(table, null, 2)}\n`)
  console.log(`已写 scripts/unit-durations.json：${Object.keys(table.files).length} 份慢的逐份记，其余按 ${table.otherFileSeconds} 秒算（取自运行 ${run}）`)
  const slowed = slowedFiles(previous, table)
  const report = ['### 单测比上次多出 60 秒以上的文件', '', ...(slowed.length ? slowed.map(({ file, before, now }) => `- \`${file}\`：${before} → ${now} 秒`) : ['没有。'])].join('\n')
  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
