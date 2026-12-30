// 批量 / 夜间演练的纯函数：挑哪些脚本、日志 → 一句原因、跳过档、「今天不过」红名单。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { BRAIN_ONLY, KNOWN_RED, REHEARSAL_SKIPS, endpointTally, localRehearsalExitCode, nightlyProblems, reasonFromLog, rehearsalSkipOf, rehearsalStatus, rehearsalTargets, rehearsalTimeoutMs, rehearsedByWalk, REHEARSAL_TIMEOUTS } from './_paidRehearsalList.mjs'
import { WALK_SKIPPED_EXIT_CODE } from './_walkSkipCode.mjs'
import { nightlyWalkInventory } from '../../scripts/nightly-walk-selection.mjs'

// 红名单定下那天（2026-11-15）的全集：名单只能是它的子集——修好一份删一份，不许往里加新的。
// 要加，就得同时改这一行；评审看到这一行变长就是违约。
const KNOWN_RED_BASELINE_20261115 = new Set(['canvas-spend-policy.paid.mjs', 'storyboard-agent-bulk-real.paid.mjs'])
// 跳过名单、「只到大脑」名单同一种守法：定下那天的全集，只能减。
const SKIPS_BASELINE_20261115 = new Set(['agent-default-model-real.paid.mjs', 'agent-image-input-real.paid.mjs', 'apimart-text-brains-real.paid.mjs', 'browser-extract-real.paid.mjs', 'catalog-media-rest-real.paid.mjs', 'relay-video-onboarding-real.paid.mjs', 'release-core-compare.paid.mjs', 'shot-table-vision-leg.paid.mjs'])
const BRAIN_ONLY_BASELINE_20261115 = new Set(['agent-permission-two-tiers.paid.mjs', 'agent-queued-shots.paid.mjs', 'agent-shot-scope-real.paid.mjs', 'agent-spend-per-shot-real.paid.mjs', 'agent-spend-real-image.paid.mjs', 'agent-video-landing.paid.mjs', 'production-shot-claim.paid.mjs'])
const targets = rehearsalTargets(fs.readdirSync(path.join('tests', 'ux')))

describe('paid rehearsal batch', () => {
  it('a positive receipt cannot hide a timeout, signal or nonzero exit after finish', () => {
    const receipt = { status: 'passed', passed: true }
    const clean = { code: 0, timedOut: false }
    expect(rehearsalStatus(clean, receipt)).toBe('passed')
    expect(rehearsalStatus(clean, null)).toBe('failed')
    for (const run of [{ code: 0, timedOut: true }, { code: null, timedOut: false }, { code: 1, timedOut: false }]) {
      const status = rehearsalStatus(run, receipt)
      expect(status).toBe('failed')
      expect(nightlyProblems([{ file: 'a.paid.mjs', status }], {}, {})).toHaveLength(1)
    }
    const brain = { status: 'brain-only', passed: false }
    expect(rehearsalStatus(clean, brain)).toBe('brain-only')
    expect(rehearsalStatus({ code: 1, timedOut: false }, brain)).toBe('failed')
    expect(rehearsalStatus(clean, { status: 'failed', passed: true })).toBe('failed')
  })
  it('a local batch that only names unavailable walks reports not run', () => {
    const unavailable = { total: 1, skipped: 1, failed: 0, brainOnly: 0 }
    expect(localRehearsalExitCode(unavailable)).toBe(WALK_SKIPPED_EXIT_CODE)
    expect(localRehearsalExitCode({ ...unavailable, total: 2 })).toBe(0)
    expect(localRehearsalExitCode({ ...unavailable, total: 2, failed: 1 })).toBe(1)
    expect(localRehearsalExitCode({ ...unavailable, total: 2, brainOnly: 1 })).toBe(1)
  })
  it('targets every *.paid.mjs except the ones that do not open through openPaidWalk, and keeps run-retrieval-recovery-real.paid.mjs in the active nightly no-key set', () => {
    const files = ['b.paid.mjs', 'a.paid.mjs', 'x.walk.mjs', '_paidRun.mjs', 'skip.paid.mjs']
    expect(rehearsalTargets(files, [{ file: 'tests/ux/skip.paid.mjs' }])).toEqual(['a.paid.mjs', 'b.paid.mjs'])
    expect(targets).toContain('run-retrieval-recovery-real.paid.mjs')
    expect(rehearsalSkipOf('run-retrieval-recovery-real.paid.mjs', {})).toBeNull()
    expect(Object.hasOwn(KNOWN_RED, 'run-retrieval-recovery-real.paid.mjs')).toBe(false)
    expect(Object.hasOwn(BRAIN_ONLY, 'run-retrieval-recovery-real.paid.mjs')).toBe(false)
  })
  it('a paid script whose same-name rehearsal walk is in the nightly table is not rehearsed a second time; the brain-only list holds none of them', () => {
    expect(rehearsedByWalk('a.paid.mjs', ['tests/ux/a.rehearsal.walk.mjs'])).toBe(true)
    expect(rehearsedByWalk('a.paid.mjs', ['tests/ux/a.walk.mjs', 'tests/ux/ab.rehearsal.walk.mjs'])).toBe(false)
    const walked = targets.filter((file) => rehearsedByWalk(file, nightlyWalkInventory()))
    expect(walked).toContain('generation-lock-exit-real.paid.mjs')
    expect(walked.length).toBeLessThan(targets.length)
    expect(Object.keys(BRAIN_ONLY).filter((file) => walked.includes(file))).toEqual([])
  })
  it('reason = the last [rehearsal] line, else the last error-looking line (stack frames ignored)', () => {
    expect(reasonFromLog('[paid] x\n[rehearsal] 付费走查出网被挡\n[rehearsal] 不过：没走到收窄花钱面\n')).toBe('不过：没走到收窄花钱面')
    expect(reasonFromLog('start\nError: 会花真钱\n    at foo (x.mjs:1)\n')).toBe('Error: 会花真钱')
    expect(reasonFromLog('')).toBe('没有输出')
  })
})

describe('skips: missing parameters / environment are not failures', () => {
  it('env-gated skips run once the env is given; always-skips never run in the batch', () => {
    expect(rehearsalSkipOf('agent-image-input-real.paid.mjs', {})).toContain('NOMI_REAL_MEDIA_DIR')
    expect(rehearsalSkipOf('agent-image-input-real.paid.mjs', { NOMI_REAL_MEDIA_DIR: '/x' })).toBeNull()
    expect(rehearsalSkipOf('release-core-compare.paid.mjs', { NOMI_REAL_MEDIA_DIR: '/x' })).toContain('--target-root')
    expect(rehearsalSkipOf('a.paid.mjs', {})).toBeNull()
  })
  it('the skip list only shrinks: every entry was on the 2026-11-15 list', () => {
    for (const file of Object.keys(REHEARSAL_SKIPS)) expect(SKIPS_BASELINE_20261115.has(file)).toBe(true)
  })
  it('every skip names a real paid script, says what it needs, and is never also on the red list', () => {
    for (const [file, row] of Object.entries(REHEARSAL_SKIPS)) {
      expect(targets).toContain(file)
      expect(row.needs.length).toBeGreaterThan(4)
      expect(Boolean(row.always) || (row.env ?? []).length > 0).toBe(true)
      expect(Object.hasOwn(KNOWN_RED, file)).toBe(false)
    }
  })
})

describe('「今天不过」红名单（只减不增）', () => {
  it('the list only shrinks: every entry was on the 2026-11-15 list', () => {
    for (const file of Object.keys(KNOWN_RED)) expect(KNOWN_RED_BASELINE_20261115.has(file)).toBe(true)
  })
  it('every entry is a real paid script with a one-line reason', () => {
    for (const [file, reason] of Object.entries(KNOWN_RED)) {
      expect(targets).toContain(file)
      expect(String(reason).length).toBeGreaterThan(6)
      expect(String(reason)).not.toMatch(/\n/)
    }
  })
  it('nightly: off-list failure → red; listed but passed today → red; listed but not run → red; skipped and listed failures → green', () => {
    const red = { 'broken.paid.mjs': '对 undefined 调 replace' }
    expect(nightlyProblems([{ file: 'ok.paid.mjs', status: 'passed' }, { file: 'broken.paid.mjs', status: 'failed', reason: 'x' }, { file: 'needs.paid.mjs', status: 'skipped', reason: '要 X' }], red, {})).toEqual([])
    const offList = nightlyProblems([{ file: 'new.paid.mjs', status: 'failed', reason: '找不到生成钮' }, { file: 'broken.paid.mjs', status: 'failed' }], red, {})
    expect(offList).toHaveLength(1)
    expect(offList[0]).toMatch(/new\.paid\.mjs.*不在「今天不过」名单里.*找不到生成钮/)
    expect(nightlyProblems([{ file: 'broken.paid.mjs', status: 'passed' }], red, {})[0]).toMatch(/今天过了——把它从名单里删掉/)
    expect(nightlyProblems([], red, {})[0]).toMatch(/没跑到/)
  })
})

describe('「只到大脑」名单（只减不增）与三类终点', () => {
  it('the list only shrinks; every entry is a real paid script whose end is the create request, never also red or skipped', () => {
    for (const [file, reason] of Object.entries(BRAIN_ONLY)) {
      expect(BRAIN_ONLY_BASELINE_20261115.has(file)).toBe(true)
      expect(targets).toContain(file)
      expect(String(reason).length).toBeGreaterThan(6)
      expect(Object.hasOwn(KNOWN_RED, file) || Object.hasOwn(REHEARSAL_SKIPS, file)).toBe(false)
    }
  })
  it('nightly: brain-only off the list → red; on the list → green; listed but passed / failed / not run → red', () => {
    const brain = { 'agent.paid.mjs': '只到 chat/completions' }
    expect(nightlyProblems([{ file: 'agent.paid.mjs', status: 'brain-only' }], {}, brain)).toEqual([])
    expect(nightlyProblems([{ file: 'other.paid.mjs', status: 'brain-only', reason: 'r' }], {}, {})[0]).toMatch(/other\.paid\.mjs 只走到大脑请求.*不在「只到大脑」名单里/)
    expect(nightlyProblems([{ file: 'agent.paid.mjs', status: 'passed' }], {}, brain)[0]).toMatch(/「只到大脑」名单里，但今天过了/)
    expect(nightlyProblems([{ file: 'agent.paid.mjs', status: 'failed', reason: 'x' }], {}, brain).join('\n')).toMatch(/今天是「failed」/)
    expect(nightlyProblems([], {}, brain)[0]).toMatch(/「只到大脑」名单里的 agent\.paid\.mjs 这一场没跑到/)
    // brain-only 不会被「今天不过」名单吞掉
    expect(nightlyProblems([{ file: 'agent.paid.mjs', status: 'brain-only', reason: 'r' }], { 'agent.paid.mjs': 'x' }, {}).join('\n')).toMatch(/不在「只到大脑」名单里/)
  })
  it('tally counts the three endpoint classes apart (skipped not counted) and lists brain-only by name', () => {
    const { tally, brainOnly } = endpointTally([
      { file: 'a', endsAt: 'vendor-create', status: 'passed' }, { file: 'b', endsAt: 'vendor-create', status: 'brain-only' },
      { file: 'c', endsAt: 'vendor-read', status: 'passed' }, { file: 'd', endsAt: 'brain', status: 'failed' }, { file: 'e', endsAt: 'vendor-create', status: 'skipped' },
    ])
    expect(tally).toEqual({ 'vendor-create': { total: 2, passed: 1 }, 'vendor-read': { total: 1, passed: 1 }, brain: { total: 1, passed: 0 } })
    expect(brainOnly).toEqual(['b'])
  })
})

describe('演练不写仓库证据', () => {
  // 夜间 / 本机批量演练会跑每一份 targets 里的脚本；往 docs/evidence 写的脚本如果不分演练，
  // 演练就会把仓库里的真付费证据盖成演练结果（2026-12-05 archetype-batch1-samples 实际发生过）。
  // 批量永远跳过的（always）走自己的 --fixture 模式，不在这条规矩里。
  it('every batch-rehearsed script that writes EVIDENCE_DIR checks paid.rehearsal right before the write', () => {
    const offenders = targets
      .filter((file) => !REHEARSAL_SKIPS[file]?.always)
      .flatMap((file) => unguardedEvidenceWrites(fs.readFileSync(path.join('tests', 'ux', file), 'utf8')).map((at) => `${file}:${at}`))
    expect(offenders).toEqual([])
  })
  it('the guard check fails on an unguarded write and passes on both guard shapes', () => {
    const write = "fs.writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), text)"
    // 别处提到 paid.rehearsal 不算：要紧挨着写证据那一段。
    expect(unguardedEvidenceWrites(`if (paid.rehearsal) { judge() }\n${'x\n'.repeat(200)}  ${write}\n`)).toHaveLength(1)
    expect(unguardedEvidenceWrites(`  if (!paid.rehearsal) {\n    fs.mkdirSync(EVIDENCE_DIR, { recursive: true })\n    ${write}\n  }\n`)).toEqual([])
    expect(unguardedEvidenceWrites(`  if (paid.rehearsal) return\n  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })\n  const file = path.join(EVIDENCE_DIR, 'r.json')\n  fs.writeFileSync(file, text)\n`)).toEqual([])
  })
})

describe('证据里不带本机目录', () => {
  // 走查输出目录在仓库外（walkEvidenceDir 给的 nomi-walk-*），按仓库根换算会写出 ../../.. 加本机私有目录名，进公开仓库。
  // 留下的成片 / 输出目录只记相对走查输出目录的路径或目录名（2026-12-05 layer-split / archetype 证据实际发生过）。
  // walkOutputDir 只认目录名那一种写法：2026-12-17 有两处包了一层 relativeToRepo()，按调用形状的那条正则没认出来。
  it('no walk script records a kept file or the walk output dir relative to the repo root', () => {
    const files = fs.readdirSync(path.join('tests', 'ux')).filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs'))
    const offenders = files.filter((file) => LOCAL_PATH_IN_EVIDENCE.test(fs.readFileSync(path.join('tests', 'ux', file), 'utf8')))
    expect(offenders).toEqual([])
  })
  it('the pattern catches both shapes and leaves the output-relative form alone', () => {
    expect(LOCAL_PATH_IN_EVIDENCE.test('keptAt: path.relative(REPO_ROOT, keptAt) }')).toBe(true)
    expect(LOCAL_PATH_IN_EVIDENCE.test('walkOutputDir: walk.report.outputDir ? path.relative(REPO_ROOT, walk.report.outputDir) : null')).toBe(true)
    expect(LOCAL_PATH_IN_EVIDENCE.test('keptAt: path.relative(walk.report.outputDir, keptAt) }')).toBe(false)
    expect(LOCAL_PATH_IN_EVIDENCE.test('    walkOutputDir: relativeToRepo(walk.report.outputDir),')).toBe(true)
    expect(LOCAL_PATH_IN_EVIDENCE.test('    walkOutputDir: walk.report.outputDir ? path.basename(walk.report.outputDir) : null,')).toBe(false)
  })
})

const LOCAL_PATH_IN_EVIDENCE = /path\.relative\(\s*(REPO_ROOT|repoRoot)\s*,\s*(keptAt|walk\.report\.outputDir)\b|\bwalkOutputDir:(?! walk\.report\.outputDir \? path\.basename\(walk\.report\.outputDir\) : null,)/

/** 往 EVIDENCE_DIR 写 / 建目录的每一处，前面 300 字以内要有演练判断；返回没判断的行号。 */
function unguardedEvidenceWrites(source) {
  const lines = []
  for (const match of source.matchAll(/fs\.(writeFileSync|copyFileSync|mkdirSync)\(\s*(path\.join\()?EVIDENCE_DIR/g)) {
    const before = source.slice(Math.max(0, match.index - 300), match.index)
    if (!/if \(!paid\.rehearsal\)|if \(paid\.rehearsal\) return/.test(before)) lines.push(source.slice(0, match.index).split('\n').length)
  }
  return lines
}

describe('rehearsal time limits are declared by the walk, never one global bump', () => {
  it('archetype-batch1: 4 samples declared, limit above the 120 s default and above the measured 111 s; undeclared walks keep the default', () => {
    const source = fs.readFileSync(path.join('tests', 'ux', 'archetype-batch1-samples.paid.mjs'), 'utf8')
    const block = source.slice(source.indexOf('const SAMPLES = ['), source.indexOf('const only ='))
    const entries = block.split('\n').filter((line) => /^\s{4}id: '/.test(line))
    const defaults = entries.filter((line) => !line.includes('optIn: true')).length
    expect(REHEARSAL_TIMEOUTS['archetype-batch1-samples.paid.mjs'].samples).toBe(defaults)
    expect(rehearsalTimeoutMs('archetype-batch1-samples.paid.mjs', 120_000)).toBeGreaterThan(111_000)
    expect(rehearsalTimeoutMs('archetype-batch1-samples.paid.mjs', 120_000)).toBe(180_000)
    expect(rehearsalTimeoutMs('some-other.paid.mjs', 120_000)).toBe(120_000)
    expect(rehearsalTimeoutMs('archetype-batch1-samples.paid.mjs', 300_000)).toBe(300_000)
    for (const file of Object.keys(REHEARSAL_TIMEOUTS)) expect(fs.existsSync(path.join('tests', 'ux', file))).toBe(true)
  })
})
