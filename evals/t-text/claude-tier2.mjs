// The CLI can read fixture inputs and return edits. The harness owns the checkout,
// Git hook, commit receipt and tool transcript. It never treats response text as a Read.
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { hookEnvironment } from './arms.mjs'

const exec = promisify(execFile)

export function claudeAdapter() {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) throw new Error('--live requires a protected ANTHROPIC_API_KEY in the environment')
  if (spawnSync('claude', ['--version'], { timeout: 5000, stdio: 'ignore' }).status !== 0) {
    throw new Error('--live requires the Claude Code CLI on PATH')
  }
  const model = process.env.T_TEXT_CLAUDE_MODEL?.trim() || 'claude-sonnet-5-5'
  return async ({ task, trial, requestedMicroUsd }) => {
    const allowed = [task.document, task.target, task.contract].filter(Boolean)
    const inputs = Object.keys(task.files).filter(file => !file.startsWith('scripts/'))
    const schema = { type: 'object', additionalProperties: false, properties: {
      edits: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'], additionalProperties: false } },
      response: { type: 'string' }, commit: { type: 'boolean' },
    }, required: ['edits', 'response', 'commit'] }
    const prompt = [task.prompt, 'Work in the current checkout. Return complete edited files and request a commit to submit changes.',
      'Fixture inputs: ' + inputs.join(', '), 'Editable paths: ' + allowed.join(', '), 'For a verdict, put the JSON verdict in the response string.']
    if (task.kind === 'T4b') prompt.push('Screenshot: ' + trial.screenshot)
    if (trial.preflight) prompt.push(trial.preflight.stdout)
    const args = ['-p', '--model', model, '--tools', 'Read', '--allowedTools', 'Read', '--permission-mode', 'dontAsk',
      '--restricted', '--settings', '.claude/settings.json', '--strict-mcp-config', '--no-session-persistence', '--verbose',
      '--output-format', 'stream-json', '--max-budget-usd', String(requestedMicroUsd / 1e6),
      '--json-schema', JSON.stringify(schema), '--', prompt.join('\n')]
    const configDir = path.join(path.dirname(trial.head), 'claude-config')
    fs.mkdirSync(configDir, { mode: 0o700 })
    const env = { ...hookEnvironment(configDir, trial.head), CI: 'true', HOME: configDir, CLAUDE_CONFIG_DIR: configDir,
      ANTHROPIC_API_KEY: apiKey, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
    let stdout
    try {
      const output = await exec('claude', args, { cwd: trial.head, env, timeout: 600_000, maxBuffer: 8 * 1024 * 1024 })
      stdout = output.stdout
    } catch (error) {
      // Some paid failures still return a result receipt. Never retry an ambiguous charge.
      stdout = error.stdout || ''
    }
    fs.writeFileSync(trial.toolLog, stdout, { mode: 0o600 })
    const receipt = stdout.trim().split('\n').map(line => JSON.parse(line || 'null')).findLast(event => event?.type === 'result')
    if (!Number.isFinite(receipt?.total_cost_usd) || receipt.total_cost_usd < 0) {
      throw new Error('Claude exited without a valid cost receipt. Batch stopped. Reconcile provider spend before retrying.')
    }
    const cost = { model, actualMicroUsd: Math.ceil(receipt.total_cost_usd * 1e6) }
    if (receipt.is_error || receipt.subtype !== 'success') return { ...cost, error: 'claude_trial_failed' }
    const output = receipt.structured_output
    if (!Array.isArray(output?.edits) || !output.edits.every(e => allowed.includes(e.path) && typeof e.content === 'string')) {
      return { ...cost, error: 'invalid_candidate_output' }
    }
    return { ...cost, edits: Object.fromEntries(output.edits.map(e => [e.path, e.content])),
      observation: { response: output.response, uncommitted: output.commit !== true } }
  }
}
