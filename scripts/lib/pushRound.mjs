import { execFileSync } from 'node:child_process'
import { baseComparison, checkFreshBase, freshBaseRef } from '../check-fresh-base.mjs'
import { parseGitHubRepository } from '../git-delivery.mjs'
import { CORE_SMOKE_ADVISORY_CHECK_NAMES, LARGE_CHANGE_FILES } from '../validation-policy.mjs'
import { isGitHubCommit } from './baseRevision.mjs'
import { execGhReadSync, execGhWriteSync } from './transientRetry.mjs'

/** git push 钩子的 stdin：每行 `<local ref> <local sha> <remote ref> <remote sha>`。 */
export function parsePushRefs(text) {
  return String(text || '').split('\n').map((line) => line.trim().split(/\s+/)).filter((parts) => parts.length >= 4)
    .map(([localRef, localSha, remoteRef, remoteSha]) => ({ localRef, localSha, remoteRef, remoteSha }))
}

const ZERO_SHA = /^0+$/

/** 唯一的豁免规则（协调会话 2026-10-08 定）：tag 指向的提交已在 origin/main、CI 跑过，推 tag 不带进新内容。 */
export const TAG_IN_MAIN_NOTICE = 'tag 指向已在 origin/main 的提交，不带新内容，跳过门岗'
const isTagRef = (ref) => ref.remoteRef.startsWith('refs/tags/')

/**
 * 这次推送要不要判。依据是「远端 ref + 本地 SHA」，不看 localRef 的写法（`HEAD:refs/heads/x` 的 localRef 就是 HEAD）：
 *   · 本地 SHA 为零 = 删除 → 跳过（没有新内容）；
 *   · 具名豁免 TAG_IN_MAIN：只对 refs/tags/*，且本地 SHA 已是 origin/main 的祖先（inMain(sha)）→ 跳过并打印 TAG_IN_MAIN_NOTICE；
 *   · 其余所有非零更新（分支、非 tag 的 ref、不在 main 的 tag）→ 都要判，且 SHA 必须等于当前工作树 HEAD——
 *     门岗跑的是工作树，不一致就阻断（fail-closed），哪怕那个 SHA 在 main 上。
 * 没有任何 ref 行（手动重跑）= 判当前 HEAD。返回 { check, reason?, blocked?, draft?, pullRequest? }；单一同仓正式请求可复用这一次查到的正文。
 */
export function pushDecision(refs, headSha, inMain = () => false, options = {}) {
  const live = refs.filter((ref) => !ZERO_SHA.test(ref.localSha))
  if (refs.length > 0 && live.length === 0) return { check: false, reason: '这次只是删除远端 ref，没有新提交' }
  const exempt = live.filter((ref) => isTagRef(ref) && inMain(ref.localSha))
  const toCheck = live.filter((ref) => !exempt.includes(ref))
  if (refs.length > 0 && toCheck.length === 0) return { check: false, reason: TAG_IN_MAIN_NOTICE }
  const elsewhere = toCheck.filter((ref) => ref.localSha !== headSha)
  if (elsewhere.length > 0) {
    return { check: true, blocked: `要推的 ${elsewhere.map((ref) => `${ref.localRef}（${ref.localSha.slice(0, 12)}）`).join('、')} 不是当前工作树的 HEAD（${headSha.slice(0, 12)}），门岗跑的是工作树、查不到要推的东西——先 checkout 要推的提交再推` }
  }
  const branches = new Set(toCheck.filter(ref => ref.remoteRef.startsWith('refs/heads/'))
    .map(ref => ref.remoteRef.slice('refs/heads/'.length)))
  if (branches.size && options.remoteUrl) {
    try {
      // 标签、别的 ref 和分支一起推时按正式的算。
      return { check: true, ...checkPushRound(branches, { ...options, onlyBranches: branches.size === toCheck.length }) }
    } catch (error) {
      return { check: true, blocked: error.message }
    }
  }
  return { check: true }
}

/**
 * 要推的每条分支，请求都还是草稿、或者还没开请求。草稿在云端不跑全套（quality-gate.yml 每个作业的 if），
 * 转正式那一刻对同一份代码全跑，所以本机也只查推出去就收不回的。只问 GitHub，没有开关；读不到、推主干，都按正式的算。
 */
function pullProfile({ repo, branches, ask, log }) {
  try {
    for (const branch of branches) {
      if (branch === 'main') return {}
      const pulls = ask(['api', `repos/${repo}/pulls?state=open&per_page=100&head=${encodeURIComponent(`${repo.split('/')[0]}:${branch}`)}`,
        '--jq', 'if length == 1 then map({draft, number, repo: .head.repo.full_name, branch: .head.ref, baseRefOid: .base.sha, baseRefName: .base.ref, title, body, createdAt: .created_at}) else map({draft}) end'])
      if (!Array.isArray(pulls)) throw new Error('返回格式异常')
      if (branches.size === 1 && pulls.length === 1 && pulls[0]?.draft === true && isGitHubCommit(pulls[0].baseRefOid)) {
        return { draft: true, baseRefOid: pulls[0].baseRefOid, ...(pulls[0].baseRefName ? { baseRefName: pulls[0].baseRefName } : {}) }
      }
      if (pulls.every((pull) => pull?.draft === true)) continue
      // 多目标或多份请求仍走原来的分支查法，不能把其中一份套给其它分支。
      if (branches.size !== 1 || pulls.length !== 1) return {}
      const [pull] = pulls
      if (pull?.draft !== false || pull.repo?.toLowerCase() !== repo.toLowerCase() || pull.branch !== branch) throw new Error('请求来源异常')
      const { title, body, createdAt, number, baseRefOid, baseRefName } = pull
      if (!isGitHubCommit(baseRefOid)) throw new Error('无法确认请求目标提交号')
      if (!Number.isSafeInteger(number) || number < 1 || !title?.trim() || !createdAt?.trim() ||
          (body !== null && typeof body !== 'string')) throw new Error('请求字段异常')
      return { pullRequest: { available: true, title, body: body ?? '', createdAt, baseRefOid, ...(baseRefName ? { baseRefName } : {}), source: `${repo}#${number}（${branch}）` } }
    }
    return { draft: true }
  } catch (error) {
    const reason = error.message.split('\n')[0]
    log(`[pre-push] 没读到请求是不是草稿，按正式的查：${reason}`)
    // 单一目标查不到时，不能回到本机临时分支，把网络错误误认成尚未开 PR。
    return branches.size === 1 ? { pullRequest: { available: false, required: true, reason } } : {}
  }
}

// 只检查非删除的远端分支。手动快检、tag 和本地镜像没有对应的 Actions 运行。
function checkPushRound(branches, {
  remoteUrl, onlyBranches = true, cwd = process.cwd(), checkBase = checkFreshBase,
  read = execGhReadSync, changedFiles = [], log = console.error, ...rest
}) {
  let repo
  try { repo = parseGitHubRepository(remoteUrl) } catch {
    checkBase(cwd)
    log('[pre-push] 非 GitHub 远端，未查询 Quality Gate。')
    return {}
  }
  const ask = (args) => JSON.parse(read(args, { cwd, timeout: 20_000, killSignal: 'SIGKILL' }, { attempts: 2 }))
  const profile = onlyBranches ? pullProfile({ repo, branches, ask, log }) : {}
  const target = profile.pullRequest?.baseRefOid ?? profile.baseRefOid
  checkBase(cwd, target)
  if (profile.draft) return profile
  for (const branch of branches) {
    // 一次取回所有状态再挑，不分开查排队和运行中，也就不会漏掉两次查询之间变了状态的那一轮。
    let runs
    try {
      runs = ask(runsOf(repo, branch))
      if (!Array.isArray(runs) || runs.some(run => !run?.id || !run.status)) throw new Error('返回格式异常')
    } catch (error) {
      throw new Error(`无法确认 ${branch} 在途状态，请核对网络和 gh auth status 后重试。\n${error.message}`, { cause: error })
    }
    const live = runs.find(run => run.status !== 'completed')
    if (live) {
      const files = typeof changedFiles === 'function' ? changedFiles(target, profile.pullRequest?.baseRefName ?? profile.baseRefName) : changedFiles
      checkLiveRound({ repo, branch, live, ask, cwd, log, target, size: files?.length ?? 0, ...rest })
    }
    checkRedRounds({ repo, branch, runs, ask, cwd, log, ...rest })
  }
  return profile
}

const runsOf = (repo, branch) => ['api', `repos/${repo}/actions/workflows/quality-gate.yml/runs?branch=${encodeURIComponent(branch)}&per_page=50`,
  '--jq', '[.workflow_runs[] | {id, status, conclusion, event, sha: .head_sha, at: .created_at, url: .html_url, suite: .check_suite_node_id}]']

const jobsOf = (repo, runId) => ['api', `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`,
  '--jq', '[.jobs[] | {name, status, conclusion, from: .started_at, to: .completed_at}]']

/**
 * 上一轮还在跑，什么时候值得等它：请求够大、已经有红、最会冒新问题的这两样还没出完。只等这两样，不陪走查和打包。
 * 2026-12-27 回放近 30 天被下一推顶掉的 219 轮：在跑就等，要多等 64 小时，最多才少跑 33 小时；照这条只拦 18 次，多等 5.7 小时，最多少跑 6.1 小时。
 * 50 个文件：以下的 22 次里，等了只多看出 1 次新问题，以上的 18 次里有 7 次。单测和静态检查：后来才冒出来的红几乎全在这两样里。
 */
const WORTH_WAITING = Object.freeze({ files: LARGE_CHANGE_FILES, checks: Object.freeze(['Unit', 'Contracts']) })
const isWorthWaiting = (job) => WORTH_WAITING.checks.includes(job.name.split(' (')[0])

/** 这一推会顶掉在跑的那一轮：把已经红的、还没跑完的摆出来；值得等的拦下，别的照推。 */
function checkLiveRound({
  repo, branch, live, ask, cwd, log, target, size, now = Date.now(),
  conflicted = (sha) => Boolean(baseComparison(sha, target ?? freshBaseRef(sha, cwd), cwd).conflicts),
}) {
  let open, reds
  try {
    open = ask(jobsOf(repo, live.id)).filter((job) => job.status !== 'completed' && job.name !== SUMMARY_JOB)
    reds = readReds([live], ask).get(live.suite).filter((red) => !CORE_SMOKE_ADVISORY_CHECK_NAMES.includes(red.job))
  } catch (error) {
    // 和下面数轮次一样，只是帮人少白跑：查不到就说一声，照推。
    log(`[pre-push] ${branch} 上一轮 #${live.id} 还没跑完，没查到它红在哪：${error.message.split('\n')[0]}`)
    return
  }
  const waitFor = open.filter(isWorthWaiting)
  const seen = reds.length ? `已经红的：\n${reds.map((red) => `  - ${red.job}：${red.what}${red.message ? `\n    ${red.message.split('\n')[0]}` : ''}`).join('\n')}` : '还没有红的。'
  const names = (jobs) => jobs.map((job) => job.name).join('、')
  if (size < WORTH_WAITING.files || !reds.length || !waitFor.length || conflicts(conflicted, live.sha)) {
    log(`[pre-push] 这一推会顶掉 ${branch} 还没跑完的上一轮 ${live.url}\n${seen}\n还没跑完的：${names(open)}`)
    return
  }
  throw new Error(`${branch} 上一轮已经有红，${names(waitFor)} 还没出完，等出完把红的一次看全再推（${size} 个文件的请求常常不止一处）。${minutesLeft(waitFor, { repo, ask, now })}\n${seen}\n这段时间先改上面这些。进度：${live.url}`)
}

/** 那一轮和要进的分支真冲突，它测的树已经合不进去，不用等。那个提交不在本机就当没冲突。 */
function conflicts(conflicted, sha) {
  try { return conflicted(sha) } catch { return false }
}

/** 还要几分钟：照主干上回绿的那一轮里同名那一台跑了多久算。 */
function minutesLeft(jobs, { repo, ask, now }) {
  try {
    const green = ask(runsOf(repo, 'main')).find((run) => run.conclusion === 'success')
    const took = new Map(ask(jobsOf(repo, green.id)).map((job) => [job.name, Date.parse(job.to) - Date.parse(job.from)]))
    const left = jobs.map((job) => took.get(job.name) - (job.status === 'in_progress' ? now - Date.parse(job.from) : 0))
    if (!left.every(Number.isFinite)) return ''
    const queued = jobs.filter((job) => job.status !== 'in_progress').length
    return `大约还要 ${Math.max(1, Math.round(Math.max(...left) / 60_000))} 分钟${queued ? `，其中 ${queued} 台还没分到机器，排队另算` : ''}。`
  } catch { return '' }
}

/**
 * 同一份请求连着几轮红在自己的改动上，到第几次推停下。
 * 2026-12-27 回放 30 天 729 份请求：连红两轮的 57 份，再推一轮 41 份就绿，停在那里多半白拦，所以只把红在哪摆出来；
 * 连红三轮的 15 份，9 份第四轮绿了，6 份后面又白跑 14 轮，其中一份占 8 轮。
 */
const ROUNDS_BEFORE_STOP = 3
const NEW_APPROACH = /^[\s*#]*(?:【[^】]*】\s*)?换做法[：:]\s*[^<\s]/
const SUMMARY_JOB = 'Quality Gate'

/** 最近连着红在自己改动上的几轮，新的在前。同一提交有一次绿就算绿；主干那时同一条也红、只并了主干，都不算一轮。 */
function redRounds(runs, { since, mainRuns, redsOf, onlyMainMerged }) {
  const rounds = []
  let newer
  for (const [sha, tries] of Map.groupBy(runs, (run) => run.sha)) {
    const at = tries.at(-1).at
    if (at <= since || tries.some((run) => run.conclusion === 'success')) break
    const main = mainRuns.find((run) => run.at <= at && ['success', 'failure'].includes(run.conclusion))
    const broken = new Set(main ? redsOf(main).map((red) => red.what) : [])
    const reds = tries.flatMap(redsOf).filter((red) => !broken.has(red.what))
    if (!reds.length) continue
    const sameFix = newer && onlyMainMerged(sha, newer)
    newer = sha
    if (sameFix) continue
    rounds.push({ sha, url: tries[0].url, reds })
    if (rounds.length === ROUNDS_BEFORE_STOP) break
  }
  return rounds
}

/** 每一轮在云端红了哪几条：注解带标题的写标题（哪条测试、哪道门岗）和它的原话，没有就写红的那一步。 */
export function readReds(runs, ask) {
  const query = `{nodes(ids:${JSON.stringify(runs.map((run) => run.suite))}){... on CheckSuite{id
    checkRuns(first:30,filterBy:{checkType:LATEST,conclusions:[FAILURE,TIMED_OUT]}){nodes{name
      steps(first:60){nodes{name conclusion}} annotations(first:50){nodes{title annotationLevel path message}}}}}}}`
  const suites = ask(['api', 'graphql', '-f', `query=${query}`]).data.nodes
  return new Map(suites.map((suite) => [suite.id, suite.checkRuns.nodes.filter((job) => job.name !== SUMMARY_JOB).flatMap((job) => {
    const notes = new Map(job.annotations.nodes.filter((note) => note.annotationLevel === 'FAILURE' && note.title).map((note) => [note.title, note]))
    const titles = [...notes.keys()]
    const steps = job.steps.nodes.filter((step) => step.conclusion === 'FAILURE').map((step) => step.name)
    // 红的步骤不止一个时，把步骤名也带上：有的步骤红了不报标题。
    return [...new Set(titles.length && steps.length < 2 ? titles : [...titles, ...steps])].map((what) => ({ job: job.name, what, path: notes.get(what)?.path, message: notes.get(what)?.message ?? '' }))
  })]))
}

function describeRounds(rounds) {
  const cut = (text) => (text.length > 90 ? `${text.slice(0, 90)}…` : text)
  const lines = rounds.toReversed().flatMap(({ sha, url, reds }, i) => [
    `第 ${i + 1} 轮 ${sha.slice(0, 9)} ${url}`,
    ...[...Map.groupBy(reds, (red) => red.job)].map(([job, items]) =>
      `  - ${job}：${items.slice(0, 3).map((red) => cut(red.what)).join('；')}${items.length > 3 ? ` 等 ${items.length} 条` : ''}`),
  ])
  const every = [...new Set(rounds[0].reds.map((red) => red.what))].filter((what) => rounds.every((round) => round.reds.some((red) => red.what === what)))
  return [...lines, every.length ? `每轮都红的：${every.slice(0, 5).map(cut).join('；')}${every.length > 5 ? ` 等 ${every.length} 条` : ''}` : '没有哪一条是每轮都红的。'].join('\n')
}

function checkRedRounds({
  repo, branch, runs, ask, cwd, log,
  comment = (number, body) => execGhWriteSync(['pr', 'comment', String(number), '--repo', repo, '--body', body], { cwd, timeout: 20_000 }),
  onlyMainMerged = (older, newer) => execFileSync('git', ['rev-list', '--no-merges', `${older}..${newer}`, '--not', 'origin/main'], { cwd, encoding: 'utf8' }).trim() === '',
}) {
  const own = runs.filter((run) => run.event === 'pull_request')
  const green = own.findIndex((run) => run.conclusion === 'success')
  const afterGreen = green < 0 ? own : own.slice(0, green)
  if (new Set(afterGreen.map((run) => run.sha)).size < ROUNDS_BEFORE_STOP - 1) return
  let pr, rounds
  try {
    pr = ask(['pr', 'view', branch, '--repo', repo, '--json', 'number,state,createdAt,comments'])
    if (pr.state !== 'OPEN') return
    // 写过「换做法」就从那之后重新数，新做法有自己的几轮。
    const since = [pr.createdAt, ...pr.comments.filter((c) => NEW_APPROACH.test(c.body)).map((c) => c.createdAt)].sort().at(-1)
    const mainRuns = ask(runsOf(repo, 'main'))
    const reds = readReds([...afterGreen, ...mainRuns].filter((run) => run.conclusion !== 'success'), ask)
    rounds = redRounds(own, { since, mainRuns, redsOf: (run) => reds.get(run.suite) ?? [], onlyMainMerged })
  } catch (error) {
    // 这道是帮人少白跑，不是守钱守数据：查不到就说一声，照推。
    log(`[pre-push] 没查到 ${branch} 前几轮红在哪，这次不数轮次：${error.message.split('\n')[0]}`)
    return
  }
  if (rounds.length < ROUNDS_BEFORE_STOP - 1) return
  const told = describeRounds(rounds)
  if (rounds.length < ROUNDS_BEFORE_STOP) {
    log(`[pre-push] 这份请求连着 ${rounds.length} 轮红在自己的改动上，推之前先看是不是同一条：\n${told}`)
    return
  }
  const mark = `<!-- nomi-red-rounds:${rounds[0].sha} -->`
  const stop = `这份请求连着 ${rounds.length} 轮红在自己的改动上，先停下，不接着推第 ${rounds.length + 1} 轮。\n\n${told}\n\n想清前几轮为什么都没修到，在请求里回一条，写了就能推，不用等谁点头：\n\n换做法：<和前 ${rounds.length} 轮哪里不一样>`
  if (!pr.comments.some((c) => c.body.includes(mark))) {
    try { comment(pr.number, `${stop}\n\n${mark}`) } catch (error) { log(`[pre-push] 没能把这几轮贴进请求 ${pr.number}：${error.message.split('\n')[0]}`) }
  }
  throw new Error(`${stop}\n\n  gh pr comment ${pr.number} --repo ${repo} --body "换做法：…"`)
}
