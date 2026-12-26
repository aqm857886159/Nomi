#!/usr/bin/env node
// pnpm run pr:open -- [create | edit <PR>] [--title ...] [--draft] --body-file <草稿>
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { execGhWriteSync } from './lib/transientRetry.mjs'
import { openWorkRoot, openWorkText, ownPlaces } from './open-work.mjs'

/** 现在还有谁在改同样的文件：只告诉开请求的人，不拦；算不出来也照开。 */
async function showOthers() {
  try {
    const root = openWorkRoot(process.cwd())
    const others = await openWorkText(root, (work) => ownPlaces(root, work))
    if (others) console.log(`\n[pr:open] 还有人在改同样的文件（只是告诉你，不拦）\n${others}\n`)
  } catch (error) { console.log(`[pr:open] 没算出谁在改同样的文件（不影响开请求）：${String(error.message).split('\n')[0]}`) }
}

async function open(argv) {
  if (argv[0] === '--') argv.shift()
  const operation = argv[0] === 'edit' ? 'edit' : 'create'
  if (argv[0] === operation) argv.shift()
  const number = operation === 'edit' ? argv.shift() : null
  if (operation === 'edit' && !/^[1-9]\d*$/.test(number)) throw new Error('edit 需要 PR 编号')
  // 从解析结果组装命令，避免 gh 用另一份 --body、模板或编辑器覆盖已验正文。
  const { values, tokens } = parseArgs({
    args: argv, tokens: true,
    options: {
      'body-file': { type: 'string', short: 'F' },
      title: { type: 'string', short: 't' },
      ...(operation === 'create' && {
        draft: { type: 'boolean', short: 'd' }, base: { type: 'string', short: 'B' }, head: { type: 'string', short: 'H' },
      }),
    },
  })
  const file = values['body-file']
  if (!file || file === '-' || tokens.filter(t => t.name === 'body-file').length !== 1) throw new Error('需要一份 --body-file <路径>')
  const body = readFileSync(file, 'utf8')
  // 首次创建没有 PR 时间。按现行规则校验编辑和创建，禁止 gh pr view 或继承旧正文。
  const env = {
    ...process.env, NOMI_PR_BODY: body, PR_JUDGEMENT_CREATED_AT: new Date().toISOString(),
    ...(values.title ? { NOMI_PR_TITLE: values.title } : {}),
  }
  const checks = ['push', 'merge'].map(stage => {
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'check-pr-judgement.mjs'), `--stage=${stage}`,
      // 创建时还没有 PR 号，账本的 fixedInPr 填不出来；edit 时编号已有，照旧按合并档。
      ...(operation === 'create' && stage === 'merge' ? ['--pr-number-pending'] : [])], { env, stdio: 'inherit' })
    if (result.error) throw result.error
    return result.status
  })
  if (checks.some(status => status !== 0)) throw new Error('本地判据未通过，未调用 gh。请改完草稿重试。')
  if (readFileSync(file, 'utf8') !== body) throw new Error('校验期间草稿已变更，请重试。')
  const args = ['pr', operation]
  if (number) args.push(number)
  if (values.draft) args.push('--draft')
  for (const key of ['base', 'head', 'title', 'body-file']) {
    if (values[key] !== undefined) args.push('--' + key, values[key])
  }
  if (operation === 'create') await showOthers()
  execGhWriteSync(args, { stdio: 'inherit' })
}

try {
  await open(process.argv.slice(2))
} catch (error) {
  console.error('[pr:open]', error.message)
  process.exitCode = error.status || 1
}
