#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { collectPlanDocuments, STATUS_HEAD_LINES, statusOf } from './doc-status-lib.mjs'

// 只认开头的状态声明。自动登记的「📋 方案待拍板」下面还可能有作者手写的「状态：已实施，待评审」。
function awaitingReview(text) {
  for (const raw of text.split(/\r?\n/, STATUS_HEAD_LINES)) {
    const line = raw.trim().replace(/^(?:>\s*)?(?:[-*]\s+)?/, '').replaceAll('**', '')
    const field = /^(?:状态|status)\s*[:：]\s*([^。；;]*)/i.exec(line)
    if (field) return field[1].includes('待评审') && !/已落地|已交付|作废|已废弃|⛔/.test(field[1])
    const marker = statusOf(line)
    if (marker && line.startsWith(marker) && line.slice(marker.length).trimStart().startsWith('待评审')) return true
  }
  return false
}

export function checkStalePlans(plans, { now = Date.now(), maxAgeDays = 14, lastChange = (plan) => plan.lastChange } = {}) {
  if (!Number.isSafeInteger(maxAgeDays) || maxAgeDays < 0) throw new Error('--max-age-days 必须是非负整数')
  const cutoff = now - maxAgeDays * 86400000
  const pending = plans.filter((plan) => awaitingReview(plan.text))
  const stale = []
  for (const plan of pending) {
    const date = lastChange(plan)
    const timestamp = Date.parse(date)
    if (!Number.isFinite(timestamp)) throw new Error(`取不到实质修改日期：${plan.path}`)
    if (timestamp < cutoff) stale.push({ path: plan.path, lastChange: date })
  }
  return { scanned: plans.length, pending: pending.length, maxAgeDays, stale }
}

export function scanPlans(root, options = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  if (git('rev-parse', '--is-shallow-repository') === 'true') throw new Error('需要完整 Git 历史，请设置 fetch-depth: 0')
  const plans = collectPlanDocuments(root).filter((file) => /^docs\/plan\/[^/]+\.md$/.test(file))
    .map((file) => ({ path: file, text: fs.readFileSync(path.join(root, file), 'utf8') }))
  return checkStalePlans(plans, {
    ...options,
    // 沿改名追溯，排除合并、纯空白和 docs-autosync 工作流的机械登记。只查命中状态的文件。
    lastChange: (plan) => {
      const history = git('--literal-pathspecs', 'log', '--follow', '--no-merges', '--no-color', '--format=%cI', '--ignore-all-space', '--ignore-blank-lines',
        '--numstat', '--invert-grep', '--grep=^chore(docs-gates): auto-sync', '--', plan.path)
      // 纯排版仍有提交头，但无统计行；纯改名是 0 增 0 删。
      return /^(\d{4}-\S+)\n+(?!0\t0\t)\d+\t\d+\t/m.exec(history)?.[1]
    },
  })
}

function renderReport({ scanned, pending, stale, maxAgeDays }) {
  const repo = process.env.GITHUB_REPOSITORY
  const base = repo ? `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}/blob/main/` : ''
  return [
    `共检查 ${scanned} 份方案，其中 ${pending} 份标为待评审，${stale.length} 份超过 ${maxAgeDays} 天未实质修改。`,
    '',
    ...stale.map((plan) => `- [\`${plan.path}\`](${base}${plan.path.split('/').map(encodeURIComponent).join('/')}) · ${plan.lastChange.slice(0, 10)}`),
  ].join('\n')
}

// 本地检查：0 正常、1 超期、2 扫描失败。周报模式把超期清单交给工作流，取数失败仍中止发布。
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { 'max-age-days': { type: 'string' }, report: { type: 'boolean' } } })
    const days = values['max-age-days']
    if (days !== undefined && !/^\d+$/.test(days)) throw new Error('--max-age-days 必须是非负整数')
    const result = scanPlans(process.cwd(), { maxAgeDays: days === undefined ? undefined : Number(days) })
    console.log(renderReport(result))
    if (result.stale.length && !values.report) process.exitCode = 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
