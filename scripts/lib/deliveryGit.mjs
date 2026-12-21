import { execFileSync, spawnSync } from 'node:child_process'

export class DeliveryError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'DeliveryError'
    this.code = code
    this.details = details
  }
}

export function gitOutput(cwd, args) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  } catch (error) {
    const stderr = String(error?.stderr || '').trim()
    throw new DeliveryError(
      'git_state_failed',
      `Cannot inspect Git state with: git ${args.join(' ')}${stderr ? `\n${stderr}` : ''}`,
      { cwd, args },
    )
  }
}

export function gitStatus(cwd, args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) {
    throw new DeliveryError('git_state_failed', result.error.message, { cwd, args })
  }
  return {
    exitCode: result.status ?? 1,
    stdout: String(result.stdout || '').trim(),
    stderr: String(result.stderr || '').trim(),
  }
}
