#!/usr/bin/env node
// git commit-msg 调用：fix 提交碰了「反复修的热点」（见 scripts/fix-churn.mjs）时，必须带
// `Direction-Check: <复盘文档路径>`，且那份文档真实存在、不是空壳。Claude、Codex、人都会经过 git，所以执行点放这里。
// 按内容判，不看任何环境变量（没有「设个变量就跳过」的口子）。
// 文件名日期 ≥ 2026-11-23 的新复盘还要在 §5 写出「这一整块 / 归谁 / 我们哪里绕开了它」（老复盘不追溯）。
// 复盘满 30 天且仍在修补的热点须重开。非 fix 提交（含 merge / revert）和没命中热点的提交放行。
// 判不了（git 报错）一律放行——这道门拦的是方向，不是 git 故障。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitPaths } from './lib/gitPaths.mjs'
import { directionMessage, findHotspots, isFixSubject, needsReopen, parseDirectionTrailer, REVIEW_DAYS, REVIEW_EDIT, reviewTime, stagedNamespaces, TRAILER_KEY } from './fix-churn.mjs'

const MIN_DOC_BYTES = 400
// 复盘模板 §5「这一整块归谁」：文件名日期 ≥ 这天的新复盘必须写全三项；更早的老复盘不追溯。
const WHOLE_BLOCK_FROM = '2026-11-23'
const WHOLE_BLOCK_REASON = '复盘模板 §5 三项要写全（这一整块 / 归谁 / 我们哪里绕开了它），「归谁：」要带出处（网址、Context7 路径或 file:line），且不能写「不适用」——写法见 docs/engineering/direction-check-template.md §5'

export function subjectOf(message) {
  return String(message || '').split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'))?.trim() || ''
}

/** 纯决策：{ ok, reason? }。deps.stagedFiles / deps.hotspots / deps.docOk 可注入，便于测试。 */
export function decideDirectionTrailer(message, deps) {
  const subject = subjectOf(message)
  if (!isFixSubject(subject)) return { ok: true, skipped: 'not-fix' }
  const hits = deps.hotspots(deps.stagedFiles())
  if (!hits.length) return { ok: true, skipped: 'not-hot' }
  const trailer = parseDirectionTrailer(message)
  if (!trailer) return { ok: false, hits, reason: `缺 ${TRAILER_KEY} trailer` }
  if (!deps.docOk(trailer)) return { ok: false, hits, reason: `${TRAILER_KEY} 指向的文档不存在、不在 docs/ 下、或内容不足 ${MIN_DOC_BYTES} 字节：${trailer}` }
  // 自写通用能力连修第 2 次：复盘里必须点名那条登记（id），不能拿一份无关的复盘文档糊弄
  const ids = hits.filter((h) => h.unit?.kind === 'self-written').map((h) => h.unit.id)
  const missing = deps.docMentions ? ids.filter((id) => !deps.docMentions(trailer, id)) : []
  if (missing.length) return { ok: false, hits, reason: `${TRAILER_KEY} 指向的复盘文档没有写到这些自写登记条目（id）：${missing.join('、')}——要写清为什么现在换不了现成方案、哪天换` }
  if (needsWholeBlock(trailer) && !wholeBlockOk(deps.docText ? deps.docText(trailer) : '')) return { ok: false, hits, reason: `${TRAILER_KEY} 指向的复盘（${trailer}）：${WHOLE_BLOCK_REASON}` }
  const rel = trailer.split('\\').join('/')
  if (needsReopen(hits, deps.reviewedAt(rel)) && !deps.revised(rel)) {
    return { ok: false, hits, reason: `${TRAILER_KEY} 复盘 ${trailer} 已满 ${REVIEW_DAYS} 天，热点仍在修补，请重开复盘并暂存更新。` }
  }
  return { ok: true, trailer }
}

/** 文件名开头是 YYYY-MM-DD 且 ≥ 2026-11-23 才要查 §5；没日期或更早的不追溯。 */
export function needsWholeBlock(rel) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(path.posix.basename(String(rel).split('\\').join('/')))
  return Boolean(m) && m[1] >= WHOLE_BLOCK_FROM
}

/** §5 三项都在行首，且「归谁：」带出处、不以「不适用」开头。 */
export function wholeBlockOk(text) {
  const line = (key) => new RegExp(`^[ \\t>*-]*${key}[：:][ \\t]*(.*)$`, 'm').exec(String(text || ''))
  const whole = line('这一整块')
  const owner = line('归谁')
  const bypass = line('我们哪里绕开了它')
  if (!whole?.[1].trim() || !owner?.[1].trim() || !bypass?.[1].trim()) return false
  const o = owner[1].trim()
  if (o.startsWith('不适用')) return false
  return /https?:\/\/|\/[\w.-]+\/[\w.-]+|[\w./-]+\.\w+:\d+/.test(o)
}

export function docMentions(root, rel, id) {
  try { return fs.readFileSync(path.join(root, String(rel).split('\\').join('/')), 'utf8').includes(id) } catch { return false }
}

export function docText(root, rel) {
  try { return fs.readFileSync(path.join(root, String(rel).split('\\').join('/')), 'utf8') } catch { return '' }
}

export function docLooksReal(root, rel) {
  const r = String(rel).split('\\').join('/')
  if (path.isAbsolute(r) || r.split('/').includes('..') || !r.startsWith('docs/') || !r.endsWith('.md')) return false
  try { return fs.statSync(path.join(root, r)).size >= MIN_DOC_BYTES } catch { return false }
}

function main() {
  const msgFile = process.argv[2]
  if (!msgFile || !fs.existsSync(msgFile)) return 0
  const message = fs.readFileSync(msgFile, 'utf8')
  let root
  try { root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim() } catch { return 0 }
  const result = decideDirectionTrailer(message, {
    stagedFiles: () => {
      try { return gitPaths(['diff', '--cached', '--name-only', '--no-renames'], { cwd: root }) } catch { return [] }
    },
    hotspots: (files) => findHotspots(root, files, { touched: stagedNamespaces(root, files) }),
    docOk: (rel) => docLooksReal(root, rel),
    // 只有未入库的新文档没有 Git 时间。已入库的文档必须暂存修订，单改工作树不算重开。
    reviewedAt: (rel) => reviewTime(root, rel) ?? fs.statSync(path.join(root, rel)).mtimeMs,
    // 删除、只改权限、只加空行都没有修订复盘正文。
    revised: (rel) => gitPaths(['diff', '--cached', '--name-only', '--diff-filter=AM', REVIEW_EDIT, '--', `:(literal)${rel}`], { cwd: root }).length > 0,
    docMentions: (rel, id) => docMentions(root, rel, id),
    docText: (rel) => docText(root, rel),
  })
  if (result.ok) return 0
  console.error(`\n${directionMessage(result.hits)}\n\n拦下原因：${result.reason}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exit(main()) } catch { process.exit(0) }
}
