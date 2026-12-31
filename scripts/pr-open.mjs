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
import { changesBetween } from './stale-green.mjs'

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
  // --head 只传给 gh。正文判据和自动合并必须认同一个本地提交。
  const localHeadSha = operation === 'create' && !values.draft
    ? execFileSync('git', ['rev-parse', '--verify', 'HEAD^{commit}'], { encoding: 'utf8' }).trim()
    : null
  if (localHeadSha !== null && !SHA_RE.test(localHeadSha)) throw new Error('无法确认当前提交，未创建 PR')
  const env = {
    ...process.env,
    ...(localHeadSha && { PR_JUDGEMENT_REPO_ROOT: process.cwd(), PR_JUDGEMENT_HEAD_REF: localHeadSha }),
    NOMI_PR_BODY: body,
    PR_JUDGEMENT_CREATED_AT: new Date().toISOString(),
    ...(values.title ? { NOMI_PR_TITLE: values.title } : {}),
  }
  // 开和改都只按推送档拦（密钥、本机路径、假运行号、缺老项目证据、明确不通过）。改的时候合并档照跑、照印还差什么，
  // 但不拦：「通过」要对着新头写，新头要先推，推送又看页面上的旧正文，这里再拦就三样互相等。真合并时云端「PR Body」检查会再核。
  const check = stage => {
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'check-pr-judgement.mjs'), `--stage=${stage}`], { env, stdio: 'inherit' })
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

  if (localHeadSha === null) {
    execGhWriteSync(args, { stdio: 'inherit' })
    return
  }

  const createdStdout = String(execGhWriteSync(args, { stdio: ['ignore', 'pipe', 'inherit'] }) ?? '')
  if (createdStdout) process.stdout.write(createdStdout)

  const prNumber = /\/pull\/([1-9]\d*)\b/.exec(createdStdout)?.[1]
  if (!prNumber) throw new Error('PR 已创建，但无法解析 PR 编号以开启自动合并')
  const viewArgs = ['pr', 'view', prNumber, '--json', 'number,headRefOid,baseRefName,isCrossRepository,isDraft,state']
  let prView
  try {
    prView = JSON.parse(String(execGhReadSync(viewArgs) ?? ''))
  } catch (error) {
    throw new Error(`PR 已创建，但读取 PR 元数据以开启自动合并失败：${String(error?.message ?? error).split('\n')[0]}`, { cause: error })
  }
  const remoteHeadSha = String(prView?.headRefOid ?? '')
  if (String(prView?.number) !== prNumber || prView?.isCrossRepository !== false) {
    throw new Error(`无法确认新建的 PR #${prNumber} 来自同一仓库，拒绝开启自动合并`)
  }
  if (!SHA_RE.test(remoteHeadSha)) {
    throw new Error(`PR #${prNumber} 的 headRefOid 无效（${remoteHeadSha || '空'}），拒绝开启自动合并`)
  }
  if (remoteHeadSha.toLowerCase() !== localHeadSha.toLowerCase()) {
    throw new Error(`PR #${prNumber} 远端 head（${remoteHeadSha}）与本地提交（${localHeadSha}）不一致，拒绝开启自动合并`)
  }
  if (prView?.isDraft === true) return

  // 给全仓上新锁的不自动合：绿灯一亮就进主线，等不到有人看它对着的是哪一版主线（stale-green.mjs）。
  const forkPoint = execFileSync('git', ['merge-base', localHeadSha, 'origin/main'], { encoding: 'utf8' }).trim()
  const { locks } = changesBetween(process.cwd(), forkPoint, localHeadSha)
  if (locks.length) {
    console.log(`[pr:open] PR #${prNumber} 没开自动合并：它给全仓上了新锁（${locks.join('、')}）。绿了以后 pnpm run merge:pr -- ${prNumber}，它会先看绿灯是不是对着此刻的主线。`)
    return
  }

  // GitHub 的自动合并等的是必过检查。目标分支一条都没定（发版分支就是），挂上去等于当场合掉。
  const required = JSON.parse(String(execGhReadSync(['api', `repos/{owner}/{repo}/branches/${encodeURIComponent(prView.baseRefName)}`, '--jq', '.protection.required_status_checks.contexts']) || 'null'))
  if (!required?.length) {
    console.log(`[pr:open] PR #${prNumber} 没开自动合并：${prView.baseRefName} 没有定必过的检查，挂上去会当场合掉。检查绿了、该看的人看过，再 pnpm run merge:pr -- ${prNumber}。`)
    return
  }

  const outcome = enableAutoMerge({
    pr: prNumber,
    headSha: localHeadSha,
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
