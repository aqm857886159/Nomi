import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { execGhReadSync } from './transientRetry.mjs'

const page = 'pageInfo { hasNextPage endCursor }'
const listQuery = `query($owner:String!, $name:String!, $cursor:String) {
  repository(owner:$owner, name:$name) {
    pullRequests(first:40, after:$cursor, orderBy:{field:UPDATED_AT, direction:DESC}) {
      ${page}
      nodes {
        number title body state updatedAt headRefOid
        commits(first:100) { ${page} nodes { commit { oid } } }
        files(first:100) { totalCount nodes { path } }
      }
    }
  }
}`

function query(repoRoot, text, cursor, number) {
  const args = ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${text}`]
  if (cursor) args.push('-f', `cursor=${cursor}`)
  if (number) args.push('-F', `number=${number}`)
  const json = execGhReadSync(args, {
    cwd: repoRoot, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: 'pipe', timeout: 60_000,
  })
  const { data, errors } = JSON.parse(json)
  if (errors?.length || !data?.repository) throw new Error(`无法读取 GitHub 请求：${errors?.[0]?.message ?? 'repository unavailable'}`)
  return data.repository
}

// Only a partial request with no hit yet needs older evidence. A release train can
// contain thousands of paths, which are available through local Git objects.
function requestCommits(repoRoot, pr, reachable) {
  let connection = pr.commits
  const commits = connection.nodes.map(({ commit }) => commit.oid)
  while (connection.pageInfo.hasNextPage && !reachable.has(pr.headRefOid) && !commits.some((oid) => reachable.has(oid))) {
    const next = `query($owner:String!, $name:String!, $number:Int!, $cursor:String!) {
      repository(owner:$owner, name:$name) { pullRequest(number:$number) {
        commits(first:100, after:$cursor) { ${page} nodes { commit { oid } } }
      } }
    }`
    connection = query(repoRoot, next, connection.pageInfo.endCursor, pr.number).pullRequest.commits
    commits.push(...connection.nodes.map(({ commit }) => commit.oid))
  }
  return commits
}

function summary(body) {
  const text = body.replace(/<!--[\s\S]*?-->/g, '')
  const section = /(?:能感觉到|感觉到什么|用户能|做了什么|Summary|改了什么|为什么)[^\n]*\n+/.exec(text)
  const copy = section ? text.slice(section.index + section[0].length).split('\n', 4).join(' ') : text.slice(0, 400)
  return copy.replace(/[|>#*`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220)
}

// --pr-snapshot explicitly pins a review to both commit IDs. No implicit stale cache or
// fallback to guessed branch names when gh is missing, private, or rate-limited.
export function releasePullRequests(repoRoot, prevTag, targetRef, snapshot) {
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
  const base = git('rev-parse', '--verify', `${prevTag}^{commit}`)
  const target = git('rev-parse', '--verify', `${targetRef}^{commit}`)
  if (snapshot && fs.existsSync(snapshot)) {
    const cached = JSON.parse(fs.readFileSync(snapshot, 'utf8'))
    if (cached.base !== base || cached.target !== target || !Array.isArray(cached.requests)) {
      throw new Error('请求快照与这两版不符，请换一个空路径重新生成 --pr-snapshot')
    }
    return cached.requests
  }
  const history = git('log', '--format=%H %ct', `${base}..${target}`, '--').split('\n').map((line) => line.split(' '))
  const reachable = new Set(history.map(([oid]) => oid))
  // 上一版是从主线提前切走的：标签那天之前进主线的请求也可能不在那一版里，所以翻到这一段最早的提交为止。
  const since = history.reduce((oldest, [, time]) => Math.min(oldest, Number(time)), Infinity)
  const requests = new Map()
  let cursor
  do {
    const { nodes, pageInfo } = query(repoRoot, listQuery, cursor).pullRequests
    for (const pr of nodes) {
      if (requests.has(pr.number)) continue
      requests.set(pr.number, {
        number: pr.number, title: pr.title, summary: summary(pr.body), state: pr.state, headRefOid: pr.headRefOid,
        commits: requestCommits(repoRoot, pr, reachable),
        files: pr.files.nodes.map(({ path }) => path), totalFiles: pr.files.totalCount,
      })
    }
    if (!pageInfo.hasNextPage || Date.parse(nodes.at(-1).updatedAt) < since * 1000) break
    cursor = pageInfo.endCursor
  } while (cursor)
  const rows = [...requests.values()]
  if (snapshot) fs.writeFileSync(snapshot, JSON.stringify({ base, target, requests: rows }), { flag: 'wx' })
  return rows
}
