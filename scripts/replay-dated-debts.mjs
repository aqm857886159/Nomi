#!/usr/bin/env node
// 需完整历史。逐日固定在修复前的登记，回放同日每个 PR 的净改动。--files 展开文件表。
// 数据只说明改动、时段和新旧判据的差异，Git 不记录真实 CI 等待时间。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { loadConceptRegistry } from './concept-registry-lib.mjs'
import { assessDebt, collectDatedDebts, FRAMEWORK_BASELINE_FILE, FRAMEWORK_REGISTRY_FILE } from './lib/datedDebts.mjs'
import { gitPaths } from './lib/gitPaths.mjs'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const tip = '684856c82dd4fda909a8bb070264a08f8f8d1ab3'
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const list = (text) => text ? text.split('\n') : []
const showFiles = process.argv.includes('--files')
const localDay = (seconds) => new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 10)
const at = (ref, file) => JSON.parse(git('show', ref + ':' + file))
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)

function summary(rows) {
  const unrelated = rows.filter((row) => !row.blocked)
  return {
    count: rows.length, paths: rows.flatMap((row) => row.files).length,
    unique: new Set(rows.flatMap((row) => row.files)).size,
    related: rows.length - unrelated.length, unrelated: unrelated.length,
    unrelatedSeconds: sum(unrelated, 'overlap'),
  }
}

function replay(fix) {
  const end = Number(git('show', '-s', '--format=%ct', fix))
  const day = localDay(end)
  const parent = fix + '^1'
  const debts = collectDatedDebts({
    frameworkRegistry: at(parent, FRAMEWORK_REGISTRY_FILE),
    frameworkBaseline: at(parent, FRAMEWORK_BASELINE_FILE),
    concepts: loadConceptRegistry(cwd, { ref: parent })?.concepts,
  }).filter((debt) => assessDebt(debt, day).state === 'expired')
  assert.ok(debts.length && debts.every((debt) => debt.scope && assessDebt(debt, day).error))
  const dates = new Set(debts.map((debt) => debt.due))
  assert.equal(dates.size, 1, '一次事件应只有一个过期起点')
  const start = Date.parse(debts[0].due + 'T00:00:00Z') / 1000 + 86400
  const inspect = (sha, overlap = 0) => {
    const files = gitPaths(['diff', '--name-only', '--no-renames', sha + '^1', sha, '--'], { cwd })
    const results = debts.map((debt) => assessDebt(debt, day, { label: 'pull_request', changedFiles: files }))
    assert.ok(results.every((result) => result.error || result.warning?.includes('未触及')))
    const touched = debts.filter((_, index) => results[index].error).map((debt) => debt.id)
    return { sha, files, overlap, blocked: touched.length > 0, touched }
  }
  const midnight = Date.parse(day + 'T00:00:00+08:00') / 1000
  const log = (...args) => list(git('log', '--format=%H %ct %s', ...args, tip))
  // 12-09 的修复窗从 12-08 开始，窗口合入不能只从修复当天取。
  const merged = log('--first-parent', '--reverse', '--since-as-filter=@' + Math.min(midnight, start), '--until=@' + (midnight + 86399)).map((line) => {
    const [sha, seconds] = line.split(' ')
    const pr = Number(line.match(/Merge pull request #(\d+)/)?.[1])
    assert.ok(pr, line)
    const first = Math.min(...list(git('log', '--no-merges', '--format=%ct', sha + '^1..' + sha)).map(Number))
    const overlap = sha.startsWith(fix) ? 0 : Math.max(0, Math.min(Number(seconds), end) - Math.max(first, start))
    return { pr, seconds: Number(seconds), first, ...inspect(sha, overlap) }
  })
  const daily = merged.filter((row) => localDay(row.seconds) === day)
  const repairs = new Set(list(git('log', '--format=%H', parent + '..' + fix)))
  const commits = log('--no-merges', '--since-as-filter=@' + start, '--until=@' + (end - 1))
    .map((line) => line.split(' ')).filter(([sha]) => !repairs.has(sha))
    .map(([sha, seconds]) => ({ seconds: Number(seconds), ...inspect(sha) }))
  const overlapping = daily.filter((row) => row.overlap > 0)
  const show = ({ files, ...row }) => ({ ...row, files: showFiles ? files : files.length })
  const report = {
    day, fix, start, end, seconds: end - start, debts: debts.map(({ id, due, scope, source }) => ({ id, due, source, scope })),
    daily: summary(daily), mergedInWindow: merged.filter((row) => row.seconds >= start && row.seconds < end).map((row) => row.pr),
    overlapping: summary(overlapping), windowCommits: summary(commits), prs: merged.map(show), commits: commits.map(show),
  }
  console.log(JSON.stringify(report))
  return [debts.length, report.daily.related, report.daily.unrelated, report.overlapping.unrelated, report.overlapping.unrelatedSeconds]
}

// 预期来自人工核对的第一父文件表，防全放、全拦或日期边界漂移。
assert.deepEqual(replay('3bed5ad33'), [3, 5, 5, 3, 9597])
assert.deepEqual(replay('cec3439fb'), [1, 9, 4, 0, 0])
assert.deepEqual(replay('44c8b2724'), [1, 1, 18, 5, 251280])
assert.deepEqual(replay('9bb40464e'), [5, 9, 11, 0, 0])
