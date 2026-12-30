#!/usr/bin/env node
// pnpm run pr:open -- [create | edit <PR>] [--title ...] [--draft] --body-file <草稿>
// pnpm run pr:open -- --print-template
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { PR_BODY_TEMPLATE } from './lib/prBodyBlockers.mjs'
import { execGhReadSync, execGhWriteSync } from './lib/transientRetry.mjs'
import { enableAutoMerge } from './merge-pr.mjs'
import { openWorkRoot, openWorkText, ownPlaces } from './open-work.mjs'

export { PR_BODY_TEMPLATE }

const SHA_RE = /^[0-9a-f]{40,64}$/i

export function buildPrBody({
  what = '',
  creatorFeel = '',
  verified = '',
  moneyAndOldProjects = '',
  deleted = '',
  reviewLine = '',
} = {}) {
  const lines = [
    `1. 做了什么：${what}`,
    `2. 创作者感觉到什么：${creatorFeel}`,
    `3. 怎么验的（带图）：${verified}`,
    `4. 碰没碰钱和老项目：${moneyAndOldProjects}`,
    `5. 删了什么：${deleted}`,
  ]
  if (reviewLine) lines.push('', reviewLine)
  return `${lines.join('\n')}\n`
}

function resolveLocalHeadSha(headRef) {
  const tryRev = (candidate) => {
    try {
      const sha = execFileSync('git', ['rev-parse', '--verify', `${candidate}^{commit}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      return SHA_RE.test(sha) ? sha : null
    } catch {
      return null
    }
  }
  return (headRef ? tryRev(headRef) : null) ?? tryRev('HEAD')
}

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
  if (argv.includes('--print-template')) {
    process.stdout.write(PR_BODY_TEMPLATE)
    return
  }
  const operation = argv[0] === 'edit' ? 'edit' : 'create'
  if (argv[0] === operation) argv.shift()
  const number = operation === 'edit' ? argv.shift() : null
  if (operation === 'edit' && !/^[1-9]\d*$/.test(number)) throw new Error('edit 需要 PR 编号')
  // 从解析结果组装命令，避免 gh 用另一份 --body、模板或编辑器覆盖已验正文。
  const { values, tokens } = parseArgs({
    args: argv,
    tokens: true,
    options: {
      'body-file': { type: 'string', short: 'F' },
      title: { type: 'string', short: 't' },
      ...(operation === 'create' && {
        draft: { type: 'boolean', short: 'd' },
        base: { type: 'string', short: 'B' },
        head: { type: 'string', short: 'H' },
      }),
    },
  })
  const file = values['body-file']
  if (!file || file === '-' || tokens.filter((t) => t.name === 'body-file').length !== 1) throw new Error('需要一份 --body-file <路径>')
  const body = readFileSync(file, 'utf8')
  const env = {
    ...process.env,
    NOMI_PR_BODY: body,
    PR_JUDGEMENT_CREATED_AT: new Date().toISOString(),
    ...(values.title ? { NOMI_PR_TITLE: values.title } : {}),
  }
  // 正式新建时自写净增和新依赖已能算准，同一趟推送档就要求正文写齐。改的时候合并档照跑、照印还差什么，
  // 但不拦：「通过」要对着新头写，新头要先推，推送又看页面上的旧正文，这里再拦就三样互相等。真合并时云端「PR Body」检查会再核。
  const check = stage => {
    const args = [path.join(import.meta.dirname, 'check-pr-judgement.mjs'), `--stage=${stage}`]
    if (operation === 'create' && !values.draft) args.push('--require-declarations')
    const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' })
    if (result.error) throw result.error
    return result.status
  }
  if (check('push') !== 0) throw new Error('本地判据未通过，未调用 gh。请改完草稿重试。')
  if (operation === 'edit' && check('merge') !== 0) console.log('[pr:open] 上面是合并前还差的，这次正文照样改上去。')
  if (readFileSync(file, 'utf8') !== body) throw new Error('校验期间草稿已变更，请重试。')
  const args = ['pr', operation]
  if (number) args.push(number)
  if (values.draft) args.push('--draft')
  for (const key of ['base', 'head', 'title', 'body-file']) {
    if (values[key] !== undefined) args.push(`--${key}`, values[key])
  }

  if (operation === 'create') await showOthers()

  if (operation !== 'create' || values.draft) {
    execGhWriteSync(args, { stdio: 'inherit' })
    return
  }

  // Ready PR：建好后自动挂载 GitHub Auto-Merge（锁定精确 head SHA）
  const localHeadSha = resolveLocalHeadSha(values.head)
  const createdStdout = String(execGhWriteSync(args, { stdio: ['ignore', 'pipe', 'inherit'] }) ?? '')
  if (createdStdout) process.stdout.write(createdStdout)

  const prFromUrl = /\/pull\/([1-9]\d*)\b/.exec(createdStdout)?.[1] ?? null
  const viewArgs = ['pr', 'view', ...(prFromUrl ? [prFromUrl] : []), '--json', 'number,headRefOid,isCrossRepository,isDraft,state']
  let prView
  try {
    prView = JSON.parse(String(execGhReadSync(viewArgs) ?? ''))
  } catch (error) {
    throw new Error(`PR 已创建，但读取 PR 元数据以开启自动合并失败：${String(error?.message ?? error).split('\n')[0]}`, { cause: error })
  }
  const prNumber = prView?.number ? String(prView.number) : prFromUrl
  const remoteHeadSha = String(prView?.headRefOid ?? '')
  if (!prNumber || !/^[1-9]\d*$/.test(prNumber)) {
    throw new Error('PR 已创建，但无法解析 PR 编号以开启自动合并')
  }
  if (!SHA_RE.test(remoteHeadSha)) {
    throw new Error(`PR #${prNumber} 的 headRefOid 无效（${remoteHeadSha || '空'}），拒绝开启自动合并`)
  }
  if (localHeadSha && remoteHeadSha.toLowerCase() !== localHeadSha.toLowerCase()) {
    throw new Error(`PR #${prNumber} 远端 head（${remoteHeadSha}）与本地提交（${localHeadSha}）不一致，拒绝开启自动合并`)
  }
  if (prView?.isDraft === true) return

  const outcome = enableAutoMerge({
    pr: prNumber,
    headSha: remoteHeadSha,
    isCrossRepository: prView?.isCrossRepository === true,
    root: process.cwd(),
    execWrite: execGhWriteSync,
    allowRepoDisabled: true,
  })
  if (!outcome.ok) {
    throw outcome.error instanceof Error ? outcome.error : new Error(`PR #${prNumber} 开启自动合并失败`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await open(process.argv.slice(2))
  } catch (error) {
    console.error('[pr:open]', error.message)
    process.exitCode = error.status || 1
  }
}
