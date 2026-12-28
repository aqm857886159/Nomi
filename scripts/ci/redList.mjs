// 一轮里红了的，每条多印两样：这份检查上次改是哪天哪笔、这次改动里谁碰了它读的文件。
// 为什么要它（2026-12-27）：三车一共 17 条红，每条都要人去翻历史，才分得清是产品坏了，还是代码有意改了、检查还按旧的认。
// 云端由 quality-gate.yml 的 Red List 在 Contracts 或单测红了时跑，写进这一轮的总结；在请求的检出里也能对任何一轮手动跑：
//   node scripts/ci/redList.mjs <运行号>
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseGitHubRepository } from '../git-delivery.mjs'
import { gitPaths } from '../lib/gitPaths.mjs'
import { readReds } from '../lib/pushRound.mjs'
import { TEST_FILE } from '../lib/scanGuardDetect.mjs'
import { execGhReadSync } from '../lib/transientRetry.mjs'
import { implementationFiles } from '../pre-push-gate-inputs.mjs'
import { pathTokens, tokenReferences } from '../pre-push-related-tests.mjs'

const SCRIPT_FILE = /(?:^|[\s"'])((?:scripts|tests|electron|src|evals|docs|workers)\/[^\s"']+\.[cm]?[jt]sx?)/g
/** 每处最多写几条、几份文件、几笔提交：再多就没人看了，全的在日志和提交记录里。 */
const SHOWN = 3

/** 一道门岗由哪几份脚本判：从 package.json 的命令里读，`pnpm run x` 往里接着读。 */
function gateFiles(name, scripts, seen = new Set()) {
  if (!scripts[name] || seen.has(name)) return []
  seen.add(name)
  return [...scripts[name].matchAll(SCRIPT_FILE)].map((match) => match[1])
    .concat([...scripts[name].matchAll(/pnpm run (\S+)/g)].flatMap((match) => gateFiles(match[1], scripts, seen)))
}

/**
 * 按判它的那份检查并成一行：{ job, test, names, message, last: 检查上次改, own: 这次改没改它, touched: 这次改了的、它读的文件, more: 没列出来的份数 }。
 * 文件的先后：红的原话里点了名的、检查里直接写到的、顺着 import 走得到的（近的在前）。
 */
export function traceReds(reds, { cwd, base = 'origin/main' }) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim()
  const read = (file) => fs.readFileSync(path.join(cwd, file), 'utf8')
  const changed = gitPaths(['diff', '--name-only', '--no-renames', `${base}...HEAD`], { cwd })
  const { scripts } = JSON.parse(read('package.json'))
  const testOf = (red) => (TEST_FILE.test(red.path ?? '') ? red.path : undefined)
  return [...Map.groupBy(reds, (red) => testOf(red) ?? `${red.job} ${red.what}`).values()].map((group) => {
    const { job, what } = group[0]
    const test = testOf(group[0])
    const message = group.map((red) => red.message).join('\n')
    const checks = (test ? [test] : gateFiles(what, scripts)).filter((file) => fs.existsSync(path.join(cwd, file)))
    const tokens = checks.flatMap((file) => pathTokens(read(file)).map((token) => [token, file]))
    const near = changed.filter((file) => message.includes(path.basename(file)))
      .concat(changed.filter((file) => tokens.some(([token, from]) => tokenReferences(token, from, file))))
    const touched = [...new Set([...near, ...[...implementationFiles(checks, cwd)].filter((file) => changed.includes(file))])].filter((file) => !checks.includes(file))
    return {
      job, test, message, names: group.map((red) => red.what),
      last: checks.length ? git('log', '-1', '--no-merges', '--format=%cs %h %s', '--', ...checks) : '',
      own: checks.some((file) => changed.includes(file)),
      touched: touched.slice(0, SHOWN).map((file) => ({ file, commits: git('log', '--no-merges', `-${SHOWN}`, '--format=%h %s', `${base}..HEAD`, '--', file).split('\n').filter(Boolean) })),
      more: Math.max(0, touched.length - SHOWN),
    }
  })
}

const cell = (text) => text.replaceAll('|', '\\|').replaceAll('\n', ' ').replaceAll('<', '&lt;')

export function describeReds(traced, url) {
  const lines = traced.map(({ job, test, names, message, last, own, touched, more }) => [
    [...names.slice(0, SHOWN).map((name) => cell(name.replace(`${test} > `, ''))), ...(names.length > SHOWN ? [`等 ${names.length} 条`] : []), cell(message.split('\n')[0].slice(0, 200))]
      .filter(Boolean).join('<br>').replace(/^/, test ? `**${test}**<br>` : ''),
    last ? `${cell(last)}<br>${own ? '**这次改过它**' : '这次没改它'}` : `看 ${cell(job)} 的日志`,
    [...touched.map(({ file, commits }) => `\`${file}\`<br>${commits.map(cell).join('<br>') || '并进来时改的'}`), ...(more ? [`更远的还有 ${more} 份`] : [])].join('<br>')
      || (last ? '没找到：它可能扫整个仓库，也可能主干本来就红，或者时好时坏' : ''),
  ])
  return [
    `### 红了 ${traced.length} 处`, '',
    '这次没改这份检查、却改了它读的文件：右边那笔是有意改的，就是检查过期，改检查；不是有意的，就是产品坏了，改代码。', '',
    '| 红在哪 | 这份检查上次改 | 这次谁碰了它读的文件 |', '| --- | --- | --- |',
    ...lines.map((cells) => `| ${cells.join(' | ')} |`), '', url, '',
  ].join('\n')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const cwd = process.cwd()
  const repo = process.env.GITHUB_REPOSITORY ?? parseGitHubRepository(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' }).trim())
  const ask = (args) => JSON.parse(execGhReadSync(args, { cwd, timeout: 60_000 }))
  const run = ask(['api', `repos/${repo}/actions/runs/${process.argv[2]}`, '--jq', '{suite: .check_suite_node_id, url: .html_url}'])
  const said = describeReds(traceReds(readReds([run], ask).get(run.suite), { cwd }), run.url)
  console.log(said)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, said)
}
