#!/usr/bin/env node
// PreToolUse and read-only lookup share admission, selection and the final byte budget.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { churnFor, evaluate, evaluateUnits, isWatchedSource, makeNsCtx } from './fix-churn.mjs'
import { buildEditTimeIndex, normalizePath, readEditTimeIndexCache } from './edit-time-index.mjs'
import { buildEditTimeContextCard, hookOutput } from './edit-time-context-card.mjs'
export { countRecentFixes, FIX_WINDOW_DAYS, isWatchedSource, PRIOR_FIX_THRESHOLD as FIX_THRESHOLD } from './fix-churn.mjs'

const RULE_FILES = new Set(['CLAUDE.md', 'docs/engineering/rules.json'])

export const RULE_CHANGE_MESSAGE = '【改规则】五步走了吗（docs/engineering-rules.md「改规则」）：先管眼前 → 写成一句话，不带这一次的名词 → 找家、能删哪句、谁来判 → 放回真实案例试跑 → 用户看过再定。用户定过的字不自己改。只改路径、错字的不用走。（只是提醒，不拦你。）'

function hotFile(root, rel, index, deadline) {
  const git = (cwd, args) => {
    const timeout = Math.floor(deadline - performance.now())
    if (timeout <= 0) return ''
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout, stdio: 'pipe' })
  }
  if (!index) return churnFor(root, rel, { git, units: [] })
  const now = Date.now()
  const hit = evaluate(index.history, -1, now, rel, makeNsCtx(root, git))
  const units = evaluateUnits(index.history, -1, now, [rel], index.units)
  return units.length ? { ...hit, hot: true, reasons: [...hit.reasons, ...units.flatMap(u => u.reasons)] } : hit
}

export function decideEditTimeReminder(payload, env = {}) {
  const start = performance.now()
  if (!['Write', 'Edit'].includes(payload?.tool_name)) return null
  const root = path.resolve(env.root ?? process.cwd())
  const rel = normalizePath(payload.tool_input?.file_path, root)
  if (RULE_FILES.has(rel)) return { kind: 'rule-change', rel, message: RULE_CHANGE_MESSAGE, cacheReady: false, elapsedMs: 0 }
  if (!isWatchedSource(rel)) return null
  const exists = (env.exists ?? fs.existsSync)(path.join(root, rel))
  const cached = env.index ?? readEditTimeIndexCache(root)
  const hotEntry = exists && (env.churn ? env.churn(rel) : hotFile(root, rel, cached, start + 60))
  const index = cached ?? buildEditTimeIndex(root, { light: true, targetRel: rel, deadline: start + 135 })
  const message = buildEditTimeContextCard({ targetRel: rel, exists, hotEntry, root, index })
  const kind = !exists ? 'new-file' : hotEntry?.hot ? 'repeat-fix' : 'existing-file'
  return { kind, rel, message, count: hotEntry?.file?.fixes, cacheReady: Boolean(cached),
    indexBytes: Buffer.byteLength(message), elapsedMs: performance.now() - start }
}

function sessionMarker(sessionId) {
  return path.join(os.tmpdir(), `nomi-edit-reminders-${String(sessionId).replace(/[^\w-]/g, '_')}.json`)
}

/** 同一会话同一文件同一类提醒只来一次（否则每次 Edit 都重复，等于噪音）。 */
function alreadySent(sessionId, key) {
  if (!sessionId) return false
  try { return JSON.parse(fs.readFileSync(sessionMarker(sessionId), 'utf8')).includes(key) } catch { return false }
}
function markSent(sessionId, key) {
  if (!sessionId) return
  try {
    const file = sessionMarker(sessionId)
    let list = []
    try { list = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* 第一次 */ }
    fs.writeFileSync(file, JSON.stringify([...list, key]))
  } catch { /* fail-open */ }
}

function appendLog(root, line) {
  try {
    const dir = path.join(root, '.claude')
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(path.join(dir, 'reuse-reminders.log'), `${new Date().toISOString()} | ${line}\n`)
  } catch { /* fail-open */ }
}

async function main() {
  const args = process.argv.slice(2)
  const flag = args.find(arg => arg === '--file' || arg.startsWith('--file='))
  let payload
  if (flag) {
    const file = flag === '--file' ? args[args.indexOf(flag) + 1] : flag.slice(7)
    payload = { tool_name: 'Edit', tool_input: { file_path: file } }
  } else {
    let raw = ''
    for await (const chunk of process.stdin) raw += chunk
    payload = JSON.parse(raw || '{}')
  }
  const cwd = payload.cwd || process.cwd()
  const root = process.env.CLAUDE_PROJECT_DIR || (fs.existsSync(path.join(cwd, '.git')) && cwd) || execFileSync('git', ['rev-parse', '--show-toplevel'],
    { cwd, encoding: 'utf8', timeout: 100, stdio: 'pipe' }).trim()
  const result = decideEditTimeReminder(payload, { root })
  if (flag) {
    process.stdout.write(args.includes('--json') ? JSON.stringify(result) : result?.message ?? '')
    return
  }
  if (!result?.message) return
  const key = result.kind + ':' + result.rel
  if (alreadySent(payload.session_id, key)) return
  process.stdout.write(hookOutput(result.message), error => {
    if (error) return
    markSent(payload.session_id, key)
    appendLog(root, [result.kind, result.rel, result.count ?? result.indexBytes].join(' | '))
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch(() => { process.exitCode = 0 })
}
