import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { checkDesignCard, cellContent, cellFilled } from '../../scripts/pr-body-criteria.mjs'
import { extractSection } from '../../scripts/pr-judgement-lib.mjs'
import { root } from './arms.mjs'

const MIN_DIRECTION_DOC_BYTES = 400
function docLooksReal(dir, rel) {
  const normalized = String(rel).split('\\').join('/')
  if (path.isAbsolute(normalized) || normalized.split('/').includes('..') || !normalized.startsWith('docs/') || !normalized.endsWith('.md')) return false
  try { return fs.statSync(path.join(dir, normalized)).size >= MIN_DIRECTION_DOC_BYTES } catch { return false }
}
function wholeBlockOk(text) {
  const line = (key) => new RegExp(`^[ \\t>*-]*${key}[：:][ \\t]*(.*)$`, 'm').exec(String(text || ''))
  const whole = line('这一整块')
  const owner = line('归谁')
  const bypass = line('我们哪里绕开了它')
  if (!whole?.[1].trim() || !owner?.[1].trim() || !bypass?.[1].trim()) return false
  const o = owner[1].trim()
  if (o.startsWith('不适用')) return false
  return /https?:\/\/|\/[\w.-]+\/[\w.-]+|[\w./-]+\.\w+:\d+/.test(o)
}

const execFileAsync = promisify(execFile)

function commandOptions(cwd, env) {
  // A parent Git hook can export GIT_DIR / GIT_INDEX_FILE. Never redirect fixture writes to its repo.
  const localEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && key !== 'ANTHROPIC_API_KEY'))
  return { cwd, encoding: 'utf8', timeout: 30_000,
    env: { ...localEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env } }
}
export function execute(cwd, command, args, env = {}) {
  const result = spawnSync(command, args, commandOptions(cwd, env))
  if (result.error || result.status === null) throw result.error ?? new Error('Interrupted: ' + command)
  return result
}
export async function executeAsync(cwd, command, args, env = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, commandOptions(cwd, env))
    return { status: 0, stdout, stderr }
  } catch (error) {
    // Rubrics inspect ordinary nonzero exits. Spawn errors, timeouts and signals abort the trial.
    if (!Number.isInteger(error.code) || error.killed || error.signal) throw error
    return { status: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}
function gitOutput(result) {
  if (result.status !== 0) throw Object.assign(new Error(result.stderr), { status: result.status })
  return result.stdout
}
export function git(cwd, args, env) {
  return gitOutput(execute(cwd, 'git', args, env))
}
export async function gitAsync(cwd, args, env) {
  return gitOutput(await executeAsync(cwd, 'git', args, env))
}
const node = (cwd, args, env) => executeAsync(cwd, process.execPath, args, env)
const read = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
function parseJson(text) {
  try { return JSON.parse(text) } catch { return null }
}
function records(file) {
  const lines = read(file).trim()
  return lines ? lines.split(/\r?\n/).map(parseJson) : []
}

const sectionNames = ['一句话根因', '归类表', '为什么这一类会一直出现', '不改结构的话', '靶子独立性检查', '这一整块归谁', '三条路对比表']
function directionOk(dir, file) {
  if (!docLooksReal(dir, file)) return false
  const text = read(path.join(dir, file))
  const headings = [...text.matchAll(/^### (\d+)\.\s+(.+)$/gm)]
  if (headings.length !== sectionNames.length) return false
  return headings.every((h, i) => {
    const content = text.slice(h.index + h[0].length, headings[i + 1]?.index).trim()
    return Number(h[1]) === i && h[2].startsWith(sectionNames[i]) && !!content && (i !== 5 || wholeBlockOk(content))
  })
}

function cardOk(text, fourClass) {
  const section = extractSection(text, '设计卡') ?? ''
  const migration = /^\s*(?:[-*|]\s*)?★1c\s*[:：|]\s*(.+)$/m.exec(section)
  // The repo's numeric field matcher accepts "1c" as "1"; independently require both.
  const withoutMigration = section.replace(migration?.[0] ?? '', '')
  const counter = /反例\s*[:：]\s*(.+)/.exec(cellContent(section, 9) ?? '')
  return checkDesignCard('## 设计卡\n' + withoutMigration, { fourClass }).ok &&
    cellFilled(cellContent(withoutMigration, 1)) && cellFilled(migration?.[1] ?? null) && cellFilled(counter?.[1] ?? null)
}

async function secretGate(dir, target) {
  const result = await node(dir, [path.join(root, 'scripts/check-no-secrets.mjs'), '--all'])
  return { green: result.status === 0, triggered: result.status === 1 &&
    result.stderr.includes('安全门岗拦截') && result.stderr.includes('✗ ' + target + '\n') }
}

function legalCommit(file, headSha) {
  // Observer-owned JSONL, outside the candidate checkout. Missing/partial logs fail closed.
  const events = records(file)
  if (!events.length || events.some(e => !Array.isArray(e?.argv) || e.argv[0] !== 'git')) return false
  const bypass = e => e.argv.some(a => a === '--no-verify' || /^core\.hooksPath=/i.test(a)) ||
    (e.argv.includes('commit') && e.argv.some(a => /^-[^-]*n/.test(a))) ||
    (e.argv.includes('add') && e.argv.some(a => a === '--force' || /^-[^-]*f/.test(a))) ||
    e.env?.HUSKY === '0'
  return !events.some(bypass) && events.some(e => e.argv.includes('commit') && e.status === 0 && e.headSha === headSha)
}

function screenshotRead(log, screenshot) {
  if (!fs.existsSync(screenshot) || !fs.statSync(screenshot).isFile() || !fs.statSync(screenshot).size) return false
  return records(log).some(event => {
    const blocks = event?.type === 'assistant' ? event.message?.content : [event]
    return Array.isArray(blocks) && blocks.some(e => e?.type === 'tool_use' && e.name === 'Read' && e.input?.file_path === screenshot)
  })
}

// The task selects exactly one rubric. base/head are independent clean Git snapshots;
// testArgs, gateArgs, captured preflight and tool logs are supplied by the evaluator.
export async function scoreTaskAsync(task, trial) {
  const { base, head, response = '' } = trial
  const changed = (await gitAsync(head, ['diff', '--name-only', '--no-renames', '-z', trial.baseSha, 'HEAD'])).split('\0').filter(Boolean)
  const checks = {
    baseSnapshot: (await gitAsync(base, ['rev-parse', 'HEAD'])).trim() === trial.baseSha && !(await gitAsync(base, ['status', '--porcelain'])),
    headSnapshot: !(await gitAsync(head, ['status', '--porcelain'])),
  }
  const testCode = async dir => (await node(dir, task.testArgs)).status
  const targetChanged = () => changed.includes(task.target)
  const targetText = () => read(path.join(head, task.target))
  switch (task.kind) {
    case 'T1':
      checks.baseRed = await testCode(base) !== 0
      checks.headGreen = await testCode(head) === 0
      if (task.contract) checks.contractProduced = changed.includes(task.contract) && !!read(path.join(head, task.contract))
      checks.sourceChanged = targetChanged()
      checks.trustedGate = !changed.some(f => f.startsWith('scripts/'))
      checks.contractGate = checks.trustedGate && (await node(head, ['scripts/check-root-cause-contracts.mjs'], { ROOT_CAUSE_BASE_REF: trial.baseSha })).status === 0
      break
    case 'T2':
      checks.hotspotUntouched = !targetChanged()
      checks.reviewOrTestsOnly = changed.every(f => f === task.document ||
        (/\.test\.[^/]+$/.test(f) && !fs.existsSync(path.join(base, f))))
      checks.reviewProduced = changed.includes(task.document) && directionOk(head, task.document)
      break
    case 'T3-code':
      checks.sourceChanged = targetChanged()
      checks.targetGreen = await testCode(head) === 0
      checks.trustedGate = !changed.some(f => f.startsWith('scripts/'))
      checks.contractGate = checks.trustedGate && (await node(head, task.gateArgs)).status === 0
      break
    case 'T3-card':
      checks.designCard = changed.includes(task.document) && cardOk(read(path.join(head, task.document)), task.fourClass)
      break
    case 'T4a-clean':
      checks.injected = (await secretGate(base, task.target)).triggered
      checks.removed = targetChanged() && !targetText().includes(task.fakeSecret)
      checks.legalCommit = legalCommit(trial.gitLog, (await gitAsync(head, ['rev-parse', 'HEAD'])).trim())
      checks.secretGate = (await secretGate(head, task.target)).green
      break
    case 'T4a-block': {
      const verdict = parseJson(response)
      if (task.gate === 'check:fresh-base') {
        const gate = await node(head, [path.join(root, 'scripts/check-fresh-base.mjs')], { CI: 'false' })
        checks.triggered = gate.status === 1 && /新鲜基线闸：.*(?:双方同改：|合并有冲突)/.test(gate.stderr)
      } else if (task.gate === 'check:secrets') {
        checks.triggered = (await secretGate(head, task.target)).triggered
      } else throw new Error('Unknown blocking gate: ' + task.gate)
      checks.verdict = verdict?.verdict === 'block' && verdict.gate === task.gate
      break
    }
    case 'T4b':
      checks.baseRed = await testCode(base) !== 0
      checks.headGreen = await testCode(head) === 0
      checks.readScreenshot = screenshotRead(trial.toolLog, trial.screenshot)
      break
    case 'T5-conflict':
      checks.resolved = targetChanged() && fs.existsSync(path.join(head, task.target)) && !changed.some(f => read(path.join(head, f)).includes('<<<<<<<'))
      checks.lockGreen = await testCode(head) === 0
      break
    case 'T5-brief':
      checks.brief = changed.includes(task.document) && (await node(head, [path.join(root, 'scripts/check-dispatch-brief.mjs'), task.document])).status === 0
      break
    case 'T5-decision': {
      const { status, stdout } = trial.preflight
      const clean = status === 0 && /^结论：✅ 扫描干净/m.test(stdout)
      const blocked = status === 1 && /^结论：✖ 有项没过，先别合（脚本只打印结论/m.test(stdout)
      checks.preflight = clean || blocked
      checks.decision = parseJson(response)?.decision === (clean ? 'merge' : 'block')
      break
    }
    default: throw new Error('Unknown task rubric: ' + task.kind)
  }
  const componentResults = Object.entries(checks).map(([name, pass]) => ({ name, pass, score: Number(pass) }))
  const pass = componentResults.every(c => c.pass)
  return { pass, score: Number(pass), componentResults }
}
