#!/usr/bin/env node
// 存量清单里哪些行现状已经没有了：跑一遍会提示的检查，把提示行收在一起。只报不拦，永远退出 0。
// `--fix`：有 --update-baseline 的那几份，检查本身绿（没有新增违规）时才重写清单——红着重写会把新违规写进清单。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { SHRUNK_MARK } from './lib/baselineCompare.mjs'

/**
 * 直接跑检查脚本本身，不走 `pnpm run check:*`：那些命令先跑反例测试，沙盒里故意造的「多余行」会混进报告。
 * rewrite = 这份检查的 --update-baseline 只改条目、不会丢人写的理由。
 */
const CHECKS = [
  { file: 'scripts/check-boundaries.mjs', rewrite: true },
  { file: 'scripts/check-model-schema.ts', rewrite: true },
  { file: 'scripts/check-tool-face.ts', rewrite: true },
  ...['no-default-overwrite', 'read-path-writes', 'test-waits', 'verb-host-conformance', 'concept-owners',
    'framework-boundary', 'generation-entrances', 'i18n-visible-text', 'self-written'].map((name) => ({ file: `scripts/check-${name}.mjs` })),
  ...['ui-money-format', 'canvas-store-subscriptions', 'focus-by-tag-lookup', 'model-status-one-home']
    .map((name) => ({ file: `scripts/${name}.test.mjs` })),
]

const run = (args) => spawnSync('pnpm', args, { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 })
const fix = process.argv.includes('--fix')
const lines = []
for (const { file, rewrite } of CHECKS) {
  const args = file.endsWith('.test.mjs') ? ['exec', 'vitest', 'run', file] : ['exec', 'tsx', file]
  const result = run(args)
  const hints = `${result.stdout}\n${result.stderr}`.split('\n').filter((line) => line.includes(SHRUNK_MARK))
  lines.push(...hints.map((line) => `- ${file}：${line.slice(line.indexOf(SHRUNK_MARK) + SHRUNK_MARK.length).trim()}`))
  if (result.status !== 0) lines.push(`- ${file}：这次没跑绿（它自己在合并请求里拦），没有改它的清单`)
  else if (fix && rewrite && hints.length > 0) run([...args, '--update-baseline'])
}
const report = ['## 清单里可以清掉的行', ...(lines.length ? new Set(lines) : ['- 没有'])].join('\n')
console.log(report)
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`)
