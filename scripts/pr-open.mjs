#!/usr/bin/env node
// pnpm run pr:open -- [create | edit <PR>] [--title ...] [--draft] [--report <验收报告>] --body-file <草稿>
// 带 --report：把报告贴成这个 PR 的评论，再把评论链接写进草稿的「独立验收」一节。报告本体在动 GitHub 之前先核过。
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { reportCommentTarget } from './lib/prEvidenceInputs.mjs'
import { execGhWriteSync } from './lib/transientRetry.mjs'

const SECTION = /^#{2,3}[^\S\n]+独立验收[^\S\n]*$/m

/** 报告会公开出去：带本机路径或用户名的不贴。返回第一处，没有 = undefined。 */
function localTrace(text) {
  const user = path.basename(os.homedir()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\w.])(?:/Users|/home|/private|/var/folders)/[^\\s\`]+|(?<![A-Za-z])[A-Za-z]:(?:\\\\|/(?!/))[^\\s\`]+|(?<![\\w-])${user}(?![\\w-])`).exec(text)?.[0]
}

function open(argv) {
  if (argv[0] === '--') argv.shift()
  const operation = argv[0] === 'edit' ? 'edit' : 'create'
  if (argv[0] === operation) argv.shift()
  let number = operation === 'edit' ? argv.shift() : null
  if (operation === 'edit' && !/^[1-9]\d*$/.test(number)) throw new Error('edit 需要 PR 编号')
  // 从解析结果组装命令，避免 gh 用另一份 --body、模板或编辑器覆盖已验正文。
  const { values, tokens } = parseArgs({
    args: argv, tokens: true,
    options: {
      'body-file': { type: 'string', short: 'F' },
      title: { type: 'string', short: 't' },
      report: { type: 'string' },
      ...(operation === 'create' && {
        draft: { type: 'boolean', short: 'd' }, base: { type: 'string', short: 'B' }, head: { type: 'string', short: 'H' },
      }),
    },
  })
  const file = values['body-file']
  if (!file || file === '-' || tokens.filter(t => t.name === 'body-file').length !== 1) throw new Error('需要一份 --body-file <路径>')
  const body = readFileSync(file, 'utf8')
  const trace = values.report && localTrace(readFileSync(values.report, 'utf8'))
  if (trace) throw new Error(`报告里有本机路径或用户名（${trace}），贴出去就公开了。未调用 gh，请改掉再来。`)
  if (values.report && !SECTION.test(body)) throw new Error('草稿里没有 `## 独立验收` 一节，报告链接没处写。未调用 gh。')
  const judge = (text, ...extra) => {
    // 首次创建没有 PR 时间。按现行规则校验编辑和创建，禁止 gh pr view 或继承旧正文。
    const env = { ...process.env, NOMI_PR_BODY: text, PR_JUDGEMENT_CREATED_AT: new Date().toISOString() }
    const checks = ['push', 'merge'].map(stage => {
      const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'check-pr-judgement.mjs'), `--stage=${stage}`, ...extra,
        // 创建时还没有 PR 号，账本的 fixedInPr 填不出来；edit 时编号已有，照旧按合并档。
        ...(operation === 'create' && stage === 'merge' ? ['--pr-number-pending'] : [])], { env, stdio: 'inherit' })
      if (result.error) throw result.error
      return result.status
    })
    return checks.every(status => status === 0)
  }
  if (!judge(body, ...(values.report ? [`--report=${values.report}`] : []))) throw new Error('本地判据未通过，未调用 gh。请改完草稿重试。')
  if (readFileSync(file, 'utf8') !== body) throw new Error('校验期间草稿已变更，请重试。')
  const gh = (...args) => {
    const out = execGhWriteSync(['pr', ...args], { stdio: ['inherit', 'pipe', 'inherit'] })
    process.stdout.write(out)
    return out
  }
  const flags = (...keys) => keys.flatMap(key => values[key] === undefined ? [] : ['--' + key, values[key]])
  if (operation === 'create') number = /\/pull\/(\d+)/.exec(gh('create', ...(values.draft ? ['--draft'] : []), ...flags('base', 'head', 'title', 'body-file')))?.[1]
  if (values.report) {
    let comment
    try { comment = gh('comment', number, '--body-file', values.report) } catch (error) {
      throw new Error(`PR #${number} 在，报告没贴上：${error.message}。接着跑 pr:open edit ${number}，带上同样的 --report。`, { cause: error })
    }
    const { url } = reportCommentTarget(comment)
    const linked = body.replace(SECTION, heading => `${heading}\n\n- 报告：${url}`)
    writeFileSync(file, linked)
    if (!judge(linked)) throw new Error(`报告已贴在 ${url}，链接也写进草稿了，但判据没过。改完草稿接着跑 pr:open edit ${number}，不用再带 --report。`)
  }
  if (operation === 'edit' || values.report) gh('edit', number, ...flags('title', 'body-file'))
}

try {
  open(process.argv.slice(2))
} catch (error) {
  console.error('[pr:open]', error.message)
  process.exitCode = error.status || 1
}
