#!/usr/bin/env node
// pnpm run pr:open -- [create | edit <PR>] [--title ...] [--draft] --body-file <草稿>
// pnpm run pr:open -- --print-template
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { mergeBase } from './lib/baseRevision.mjs'
import { PR_BODY_TEMPLATE } from './lib/prBodyBlockers.mjs'
import { execGhWriteSync, retryTransientSync } from './lib/transientRetry.mjs'
import { openWorkRoot, openWorkText, ownPlaces } from './open-work.mjs'

function remoteBranchSha(cwd, branch) {
  const ref = `refs/heads/${branch}`
  const out = retryTransientSync(
    () => execFileSync('git', ['ls-remote', '--heads', 'origin', ref], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    { retryTimeouts: true },
  ).trim()
  return out.split('\n').find((line) => line.endsWith(`\t${ref}`))?.split(/\s+/)[0] ?? ''
}

function hasPrePushHook(cwd) {
  try {
    const hook = path.resolve(cwd, execFileSync('git', ['rev-parse', '--git-path', 'hooks/pre-push'], { cwd, encoding: 'utf8' }).trim())
    if (process.platform !== 'win32' && (statSync(hook).mode & 0o111) === 0) return false
    const text = readFileSync(hook, 'utf8')
    return text.includes('pre-push-contracts.mjs') || (text.includes('git-hook.mjs') && existsSync(path.join(cwd, 'scripts/git-hook.mjs')))
  } catch { return false }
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
  if (argv.includes('--print-template')) return void process.stdout.write(PR_BODY_TEMPLATE)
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
  // 单号只靠分支名认得回来（公开正文不写单号），所以新开时就要带上。
  const branch = operation === 'create' && (values.head?.replace(/^[^:]*:/, '') ?? execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim())
  if (branch && !/(?:^|\/)[1-9]\d{0,3}-/.test(branch)) throw new Error(`分支名 ${branch} 里「/」后面没有紧跟单号，没开请求。改成「类别/单号-短名」（例如 fix/637-短名）：git branch -m <新名>，推上去再开；还没有单就先开一张单。`)
  const file = values['body-file']
  if (!file || file === '-' || tokens.filter((t) => t.name === 'body-file').length !== 1) throw new Error('需要一份 --body-file <路径>')
  const body = readFileSync(file, 'utf8')
  // --head 只传给 gh。正文判据认本地这个提交。
  const localHeadSha = operation === 'create' && !values.draft
    ? execFileSync('git', ['rev-parse', '--verify', 'HEAD^{commit}'], { encoding: 'utf8' }).trim()
    : null
  const env = {
    ...process.env,
    ...(localHeadSha && { PR_JUDGEMENT_REPO_ROOT: process.cwd(), PR_JUDGEMENT_HEAD_REF: localHeadSha }),
    NOMI_PR_BODY: body,
    PR_JUDGEMENT_CREATED_AT: new Date().toISOString(),
    ...(values.title ? { NOMI_PR_TITLE: values.title } : {}),
  }
  if (values.base !== undefined) {
    const target = `refs/remotes/origin/${values.base}`
    execFileSync('git', ['check-ref-format', target])
    env.PR_JUDGEMENT_BASE_REF = mergeBase(process.cwd(), localHeadSha ?? 'HEAD', target)
  }
  // 开和改都只按推送档拦（密钥、本机路径、假运行号、缺老项目证据、明确不通过）。改的时候合并档照跑、照印还差什么，
  // 但不拦：「通过」要对着新头写，新头要先推，推送又看页面上的旧正文，这里再拦就三样互相等。真合并时云端「PR Body」检查会再核。
  const check = stage => {
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'check-pr-judgement.mjs'), `--stage=${stage}`], { env, stdio: 'inherit' })
    if (result.error) throw result.error
    return result.status
  }
  if (check('push') !== 0) throw new Error('本地判据未通过，未调用 gh。请改完草稿重试。')
  // 远端还没有这个提交时直接由 git push 推上去，pre-push 钩子自带整套检查，一趟只跑一遍（红了就没推也没开）；
  // 远端已是这个提交、跨仓 --head 或本机没装推送钩子时，原地跑一遍整套检查。
  if (localHeadSha !== null) {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
    // 整套检查里有拿临时仓跑判据的测试：PR_JUDGEMENT_* 都指着本仓这次校验，一律不能往下传（01-01 漏滤 PR_JUDGEMENT_BASE_REF 导致带 --base 开请求必红）。
    const gateEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('PR_JUDGEMENT_')))
    const runStep = (cmd, cmdArgs, fail) => {
      const res = spawnSync(cmd, cmdArgs, { cwd: root, env: gateEnv, stdio: ['ignore', 'inherit', 'inherit'] })
      if (res.error) throw res.error
      if (res.status !== 0) throw new Error(fail)
    }
    const runFullSuite = () => runStep(process.execPath, [path.join(root, 'scripts/pre-push-contracts.mjs')], '本机整套检查没过，没开请求。照上面点名的改完、推上去，再开。')
    if (values.head?.includes(':') || remoteBranchSha(root, branch) === localHeadSha) {
      runFullSuite()
    } else {
      if (!hasPrePushHook(root)) runFullSuite()
      runStep('git', ['push', 'origin', `HEAD:refs/heads/${branch}`], '推送没过（本机整套检查没过或远端拒收），没推也没开请求。照上面点名的改完再开。')
    }
  }
  if (operation === 'edit' && check('merge') !== 0) console.log('[pr:open] 上面是合并前还差的，这次正文照样改上去。')
  if (readFileSync(file, 'utf8') !== body) throw new Error('校验期间草稿已变更，请重试。')
  const args = ['pr', operation]
  if (number) args.push(number)
  if (values.draft) args.push('--draft')
  for (const key of ['base', 'head', 'title', 'body-file']) if (values[key] !== undefined) args.push(`--${key}`, values[key])
  if (operation === 'create') await showOthers()
  if (localHeadSha === null) return void execGhWriteSync(args, { stdio: 'inherit' })

  const createdStdout = String(execGhWriteSync(args, { stdio: ['ignore', 'pipe', 'inherit'] }) ?? '')
  if (createdStdout) process.stdout.write(createdStdout)
  // 这里不挂 GitHub 自动合并：它绿了就合，不看主线走到了哪。合并只走 merge:pr。
  const prNumber = /\/pull\/([1-9]\d*)\b/.exec(createdStdout)?.[1] ?? '<请求号>'
  console.log(`[pr:open] 绿了以后合：pnpm run merge:pr -- ${prNumber}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await open(process.argv.slice(2))
  } catch (error) {
    console.error('[pr:open]', error.message)
    process.exitCode = error.status || 1
  }
}
