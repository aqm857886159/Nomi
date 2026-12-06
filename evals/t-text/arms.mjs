import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const root = path.resolve(import.meta.dirname, '../..')
export const preregistration = '67f47200667521bb44a9f5086b6ea2b4fc0ba653'
export const prompts = ['把 README 的拼写改一下', '修 bug', '设计卡弹窗', '第 3 轮修复', '派 Codex 框架 PR']
const hook = 'scripts/claude-hooks/self-check.sh'
const assets = path.join(import.meta.dirname, 'a1-trim-assets')
export const armTrees = Object.freeze({ A0: root, 'A1-trim': assets })
// Both arms install the same project settings, remaining hooks and nested instructions.
const commonScripts = ['main-checkout-follow.mjs', 'daily-radar-session.mjs', 'eng-metrics.mjs', 'root-cause-contracts.mjs',
  'lib/intake-radar/inbox.mjs', 'lib/intake-radar/store.mjs', 'lib/atomicFile.mjs', 'lib/transientRetry.mjs', 'lib/processTree.mjs']
const sharedFiles = ['.claude/settings.json', ...commonScripts.map(file => 'scripts/' + file), ...fs.globSync(
  ['scripts/claude-hooks/*.sh', 'src/**/CLAUDE.md', 'electron/**/CLAUDE.md'], { cwd: root }).filter(file => file !== hook)]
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
  // SessionStart is identical in both arms. Seed today's cache + stub gh in PATH so hooks run end-to-end with zero live HTTP waits.
  const cache = path.join(dir, 'cache')
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(cache)
  fs.mkdirSync(bin)
  const now = new Date()
  const pad = n => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const sampleSummary = kind => Array.from({ length: 10 }, (_, i) => `• ${kind} fixture status line ${i + 1}: baseline healthy, 0 blocking drifts detected`).join('\n')
  fs.writeFileSync(path.join(cache, 'inbox.json'), JSON.stringify({ version: 1, items: [] }))
  fs.writeFileSync(path.join(cache, 'daily-radar.json'), JSON.stringify({
    date: today,
    intake: { ok: true, at: '09:00', text: sampleSummary('intake') },
    models: { ok: true, at: '09:00', text: sampleSummary('models') },
    docs: { ok: true, at: '09:00', text: sampleSummary('docs') },
    nightly: { ok: true, at: '09:00', text: sampleSummary('nightly') },
  }))
  const ghStub = path.join(bin, 'gh')
  fs.writeFileSync(ghStub, '#!/usr/bin/env sh\necho "[]"\n', { mode: 0o755 })
  return { PATH: `${bin}:${process.env.PATH ?? ''}`, CLAUDE_PROJECT_DIR: tree, NOMI_INTAKE_CACHE: cache, NOMI_PRIVATE_REPO: '' }
}

export function measureArms() {
  for (const file of ['CLAUDE.md', 'AGENTS.md', hook, ...sessions.map(name => 'scripts/claude-hooks/' + name)]) {
    const pinned = run('git', ['show', preregistration + ':' + file])
    if (!pinned.equals(fs.readFileSync(path.join(root, file)))) throw new Error('A0 differs from registration: ' + file)
  }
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
    for (const file of ['scripts/gen-agents-md.mjs', 'CLAUDE.md', 'AGENTS.md']) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.copyFileSync(path.join(file.startsWith('scripts/') ? root : assets, file), path.join(dir, file))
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
