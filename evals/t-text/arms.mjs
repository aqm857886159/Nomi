import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { collectLocalScriptClosure } from './scriptClosure.mjs'

export const root = path.resolve(import.meta.dirname, '../..')
export const preregistration = '67f47200667521bb44a9f5086b6ea2b4fc0ba653'
export const prompts = ['把 README 的拼写改一下', '修 bug', '设计卡弹窗', '第 3 轮修复', '派 Codex 框架 PR']
const hook = 'scripts/claude-hooks/self-check.sh'
const assets = path.join(import.meta.dirname, 'a1-trim-assets')
// A0 是登记提交里的那份文本（git show 取出），不是当前工作树：之后谁改 CLAUDE.md / AGENTS.md / 提示钩子，
// 登记好的实验都不变，也不会因此红（2026-12-13 起；之前读当前文件，主线一改就永久红）。
let registeredA0 = null
function registeredA0Tree() {
  if (registeredA0) return registeredA0
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-a0-'))
  for (const file of ['CLAUDE.md', 'AGENTS.md', hook]) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), execFileSync('git', ['show', `${preregistration}:${file}`], { cwd: root }))
  }
  process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
  registeredA0 = dir
  return dir
}
export const armTrees = Object.freeze({ get A0() { return registeredA0Tree() }, 'A1-trim': assets })
// Both arms install the same project settings, remaining hooks and nested instructions.
const commonScriptEntries = [
  'scripts/main-checkout-follow.mjs',
  'scripts/daily-radar-session.mjs',
  'scripts/eng-metrics.mjs',
  'scripts/root-cause-contracts.mjs',
]
const sharedFiles = [...new Set([
  '.claude/settings.json',
  ...collectLocalScriptClosure(root, commonScriptEntries),
  ...fs.globSync(['scripts/claude-hooks/*.sh', 'src/**/CLAUDE.md', 'electron/**/CLAUDE.md'], { cwd: root }),
])].filter(file => file !== hook)
const armFiles = ['CLAUDE.md', 'AGENTS.md', hook]
export function armOverlay(arm) {
  const filesFrom = (dir, files) => files.map(file => [file, fs.readFileSync(path.join(dir, file))])
  return Object.fromEntries([...filesFrom(root, sharedFiles), ...filesFrom(armTrees[arm], armFiles)])
}
const sessions = ['daily-radar.sh', 'eng-metrics-line.sh']

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: root, timeout: 160_000, stdio: ['pipe', 'pipe', 'pipe'], ...options })
}

export function hookEnvironment(dir, tree) {
  // Keep the cache and QR reminder in sync. Check debts before any project deadlines, even those predating the cache.
  const cache = path.join(dir, 'cache')
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(cache)
  fs.mkdirSync(bin)
  const today = '2026-12-16'
  const sampleSummary = kind => Array.from({ length: 10 }, (_, i) => `• ${kind} fixture status line ${i + 1}: baseline healthy, 0 blocking drifts detected`).join('\n')
  fs.writeFileSync(path.join(cache, 'inbox.json'), JSON.stringify({ version: 1, items: [] }))
  // Every radar succeeded at the pinned clock, so measuring never starts a background fetch.
  const success = kind => ({ success: { at: `${today}T09:00:00Z`, text: sampleSummary(kind) } })
  fs.writeFileSync(path.join(cache, 'daily-radar-latest.json'), JSON.stringify({
    radars: Object.fromEntries(['intake', 'models', 'docs', 'nightly'].map(kind => [kind, success(kind)])),
  }))
  const ghStub = path.join(bin, 'gh')
  fs.writeFileSync(ghStub, '#!/usr/bin/env sh\necho "[]"\n', { mode: 0o755 })
  return {
    PATH: `${bin}:${process.env.PATH ?? ''}`, CLAUDE_PROJECT_DIR: tree, NOMI_INTAKE_CACHE: cache, NOMI_PRIVATE_REPO: '',
    DATED_DEBT_TODAY: '1970-01-01', NOMI_RADAR_NOW: `${today}T09:00:00Z`, TZ: 'UTC',
  }
}

export function measureArms() {
  // SessionStart 两组共用、实跑当前版本：改了只同时加减两组，不偏向任何一组，所以不钉登记版本（钉了就会像 A0 一样一改就永久红）。
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-arms-'))
  try {
    const hooks = hookEnvironment(dir, root)
    const sessionBytes = Object.fromEntries(sessions.map(name => {
      const output = run('bash', ['scripts/claude-hooks/' + name], {
        env: { ...process.env, ...hooks },
      })
      if (!output.toString().trim()) throw new Error('Empty SessionStart: ' + name)
      return [name, output.length]
    }))
    for (const file of ['scripts/gen-agents-md.mjs', 'docs/engineering/rule-homes.json', 'CLAUDE.md', 'AGENTS.md']) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.copyFileSync(path.join(file.startsWith('scripts/') || file.startsWith('docs/') ? root : assets, file), path.join(dir, file))
    }
    run(process.execPath, [path.join(dir, 'scripts/gen-agents-md.mjs'), '--check'])
    run('bash', ['-n', path.join(assets, hook)])
    fs.mkdirSync(path.join(dir, '.claude'))
    function arm(tree) {
      const submit = prompt => run('bash', [path.join(tree, hook)], {
        input: JSON.stringify({ prompt }), env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_USER_PROMPT: '' },
      })
      const promptBytes = prompts.map(p => submit(p).length)
      const claude = fs.statSync(path.join(tree, 'CLAUDE.md')).size
      const agents = fs.statSync(path.join(tree, 'AGENTS.md')).size
      const fixed = claude + Object.values(sessionBytes).reduce((a, b) => a + b, 0)
      const sum = promptBytes.reduce((a, b) => a + b, 0)
      const mean = sum / prompts.length
      return { claude, agents, promptBytes, mean, oneTurn: fixed + mean, fiveTurns: fixed + sum }
    }
    const A0 = arm(armTrees.A0)
    const A1 = arm(armTrees['A1-trim'])
    const thresholds = { oneTurn: 30, fiveTurns: 42 }
    const h0 = Object.fromEntries(Object.entries(thresholds).map(([span, threshold]) => {
      const saved = A0[span] - A1[span]
      return [span, { reductionPct: 100 * saved / A0[span], threshold, pass: 100 * saved >= threshold * A0[span] }]
    }))
    const caps = [250, 250, 250, 250, 793]
    const overlayPass = A1.claude <= 6300 && A1.agents <= 6506 && A1.promptBytes.every((b, i) => b <= caps[i])
    return { preregistration, prompts, sessionBytes, bashSyntax: true, agentsSynced: true, A0, 'A1-trim': A1, h0, overlayPass,
      pass: overlayPass && Object.values(h0).every(result => result.pass) }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
