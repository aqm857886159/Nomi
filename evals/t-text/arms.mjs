import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveCacheDir } from '../../scripts/lib/intake-radar/store.mjs'

export const root = path.resolve(import.meta.dirname, '../..')
export const preregistration = '67f47200667521bb44a9f5086b6ea2b4fc0ba653'
export const prompts = ['把 README 的拼写改一下', '修 bug', '设计卡弹窗', '第 3 轮修复', '派 Codex 框架 PR']
const hook = 'scripts/claude-hooks/self-check.sh'
const assets = path.join(import.meta.dirname, 'a1-trim-assets')
const sessions = ['daily-radar.sh', 'eng-metrics-line.sh']

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: root, timeout: 160_000, stdio: ['pipe', 'pipe', 'pipe'], ...options })
}

export function measureArms() {
  for (const file of ['CLAUDE.md', 'AGENTS.md', hook, ...sessions.map(name => 'scripts/claude-hooks/' + name)]) {
    const pinned = run('git', ['show', preregistration + ':' + file])
    if (!pinned.equals(fs.readFileSync(path.join(root, file)))) throw new Error('A0 differs from registration: ' + file)
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-arms-'))
  try {
    // SessionStart is identical in both arms. Sample it once to avoid first-run/cache order effects.
    const cache = path.join(dir, 'cache')
    fs.mkdirSync(cache)
    for (const file of ['daily-radar.json', 'inbox.json']) {
      const source = path.join(resolveCacheDir(), file)
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(cache, file))
    }
    const sessionBytes = Object.fromEntries(sessions.map(name => {
      const output = run('bash', ['scripts/claude-hooks/' + name], {
        env: { ...process.env, CLAUDE_PROJECT_DIR: root, NOMI_INTAKE_CACHE: cache },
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
    const state = path.join(dir, '.claude')
    fs.mkdirSync(state)
    const log = path.join(root, '.claude/violations.log')
    if (fs.existsSync(log)) fs.copyFileSync(log, path.join(state, 'violations.log'))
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
    const A0 = arm(root)
    const A1 = arm(assets)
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
