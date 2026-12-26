import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import './fixtures/root-cause-change-cases.mjs'
import './fixtures/root-cause-door-cases.mjs'
import { completeContract, structuralContract, validateStructural } from './fixtures/root-cause-contract.mjs'
import { movedContracts } from './contract-files.mjs'
import { buildEditTimeIndex } from './edit-time-index.mjs'
import { readContracts } from './eng-metrics.mjs'
import { touchesGateInputs } from './pre-push-gate-inputs.mjs'
import { changedScopeEnv } from './pre-push-contracts.mjs'
import * as api from './root-cause-contracts.mjs'

const {
  DETECTED_BY,
  POKA_YOKE_SINCE,
  POKA_YOKE_SOURCE_MECHANISMS,
  POKA_YOKE_TIERS,
  classifyFindings,
  validateRootCauseChange,
} = api

/** 一个已提交的小仓库，跑的是真入口。只链接依赖，避免把 node_modules 或脚本本身算进改动。scope：推送前给的范围标记。 */
function gateRepo(files) {
  const cwd = makeTempDir('root-cause-gate-')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    fs.writeFileSync(path.join(cwd, file), text)
  }
  const commit = () => {
    git('add', '-A')
    git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'step')
    return git('rev-parse', 'HEAD').trim()
  }
  git('init', '-q')
  for (const [file, text] of Object.entries({ 'scripts/root-cause-contract-v1-baseline.json': '{}', ...files })) put(file, text)
  const base = commit()
  fs.appendFileSync(path.join(cwd, '.git/info/exclude'), '\n/scripts/\n/node_modules/\n')
  for (const file of ['check-root-cause-contracts.mjs', 'contract-files.mjs', 'root-cause-contracts.mjs', 'door-map.mjs']) {
    fs.copyFileSync(new URL(file, import.meta.url), path.join(cwd, 'scripts', file))
  }
  for (const dir of ['scripts/lib', 'node_modules']) {
    fs.symlinkSync(fileURLToPath(new URL('../' + dir, import.meta.url)), path.join(cwd, dir), 'junction')
  }
  const run = (env = {}) => spawnSync(process.execPath, ['scripts/check-root-cause-contracts.mjs'], {
    cwd, encoding: 'utf8', env: { ...process.env, NOMI_CONTRACT_SCOPE: '', ROOT_CAUSE_BASE_REF: base, ...env },
  })
  return { cwd, git, put, commit, base, run }
}

test('旧合同按对象批读，中文路径和同内容的两份合同都继承，改掉其中一份仍阻断', () => {
  const first = 'docs/fixes/旧 合同.root-cause.json'
  const second = 'docs/fixes/copy.root-cause.json'
  const raw = '{"schema_version":2,"note":"历史"}\n'
  const { cwd, run: runGate } = gateRepo({ [first]: raw, [second]: raw })
  const trace = path.join(cwd, '.git', 'events.jsonl')
  const run = () => runGate({ GIT_TRACE2_EVENT: trace })
  const ok = run()
  assert.equal(ok.status, 0, ok.stderr)
  const commands = fs.readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    .filter((event) => event.event === 'start').map((event) => event.argv.slice(1))
  assert.deepEqual(commands.filter(([cmd]) => cmd === 'cat-file'), [['cat-file', '--batch']])
  assert.ok(!commands.some(([cmd, spec]) => cmd === 'show' && spec.endsWith('.root-cause.json')))

  fs.writeFileSync(path.join(cwd, first), raw.trimEnd())
  const changed = run()
  assert.equal(changed.status, 1)
  assert.ok(changed.stderr.includes(first + ': legacy history changed'), changed.stderr)
})

const OLD = 'docs/fixes/2026-09-01-old.root-cause.json'
const OLD_ARCHIVED = 'docs/fixes/archive/2026-09/2026-09-01-old.root-cause.json'
const RECENT = 'docs/fixes/2026-12-01-recent.root-cause.json'
const LEGACY = (note) => JSON.stringify({ schema_version: 2, note }) + '\n'

test('归档只换位置不换名字：原样搬是绿的，全看和只看改到的一个结论；搬的时候改一个字、丢一份、留两份、放错月份都红', () => {
  // 每一行：在提交过的几份老合同上动什么 → 报什么（null = 绿）
  const LOOSE = 'docs/fixes/2026-09-04-loose.root-cause.json'
  const cases = [
    ['原样搬进归档', ({ git }) => git('mv', OLD, OLD_ARCHIVED), null],
    ['原样搬一份过不了今天规则的老合同：没改就不重审', ({ git }) => git('mv', LOOSE, 'docs/fixes/archive/2026-09/'), null],
    ['搬的时候碰了它，就按今天的规则审', ({ git, put }) => { git('mv', LOOSE, 'docs/fixes/archive/2026-09/'); put('docs/fixes/archive/2026-09/2026-09-04-loose.root-cause.json', '{"schema_version":3,"note":"改"}') }, /id is required/],
    ['一边搬一边改', ({ git, put }) => { git('mv', OLD, OLD_ARCHIVED); put(OLD_ARCHIVED, LEGACY('改了')) }, /2026-09-01-old\.root-cause\.json: legacy history changed/],
    ['搬丢了', ({ git }) => git('rm', '-q', OLD), /2026-09-01-old\.root-cause\.json: legacy history baseline points to a missing contract/],
    ['归档了、原处还留着一份', ({ put }) => put(OLD_ARCHIVED, LEGACY('旧')), /同一份根因合同有两处/],
    ['放错了月份', ({ git, cwd }) => { fs.mkdirSync(path.join(cwd, 'docs/fixes/archive/2026-10')); git('mv', OLD, 'docs/fixes/archive/2026-10/') }, /根因合同放错了地方/],
    ['塞进别的目录', ({ put }) => put('docs/fixes/misc/2026-12-02-x.root-cause.json', '{}'), /根因合同放错了地方/],
  ]
  for (const [name, change, expected] of cases) {
    const repo = gateRepo({ [OLD]: LEGACY('旧'), [LOOSE]: '{"schema_version":3}', [RECENT]: LEGACY('近') })
    fs.mkdirSync(path.join(repo.cwd, 'docs/fixes/archive/2026-09'), { recursive: true })
    change(repo)
    for (const scope of ['', 'changed']) {
      const { status, stderr } = repo.run({ NOMI_CONTRACT_SCOPE: scope })
      assert.equal(status, expected ? 1 : 0, `${name}（${scope || '全看'}）：${stderr}`)
      if (expected) assert.match(stderr, expected, name)
      else assert.doesNotMatch(stderr, /2026-09-01-old/, name)
    }
  }
})

test('推送前只读这次碰到的合同：没碰的老合同坏了，推送前不读、PR 上照旧红；碰到了，推送前也红', () => {
  const repo = gateRepo({ [OLD]: '{坏的', [RECENT]: LEGACY('近') })
  repo.put('docs/plan/a.md', '无关的改动\n')
  const changed = () => repo.run({ NOMI_CONTRACT_SCOPE: 'changed' })
  assert.equal(changed().status, 0, changed().stderr)
  assert.match(repo.run().stderr, /无法解析根因合同 docs\/fixes\/2026-09-01-old/)
  repo.put(OLD, '{还是坏的')
  assert.match(changed().stderr, /无法解析根因合同 docs\/fixes\/2026-09-01-old/)
  assert.deepEqual(changedScopeEnv('check:root-cause-contracts', ['docs/plan/a.md']), { NOMI_CONTRACT_SCOPE: 'changed' })
  assert.deepEqual(changedScopeEnv('check:root-cause-contracts', null), {}, '算不出改动就全看')
})

test('归档以后还写着旧位置的文档：点名文件、行号和新位置；还没归档的、写对了的不管', () => {
  const line = `见 ${OLD}、${RECENT}\n`
  const relative = '[旧案](../fixes/2026-09-01-old.root-cause.json)\n'
  const sibling = '[旧案](2026-09-01-old.root-cause.json)\n'
  const concept = 'docs/engineering/concept-owners/boundaries/a.json'
  const repo = gateRepo({ [OLD]: LEGACY('旧'), [RECENT]: LEGACY('近'), 'docs/plan/中文 计划.md': `# 标题\n${line}${relative}`, 'docs/fixes/a.md': sibling, [concept]: JSON.stringify({ notes: OLD }) })
  fs.mkdirSync(path.join(repo.cwd, 'docs/fixes/archive/2026-09'), { recursive: true })
  assert.equal(repo.run().status, 0)
  repo.git('mv', OLD, OLD_ARCHIVED)
  const red = repo.run()
  assert.equal(red.status, 1)
  assert.deepEqual(red.stderr.split('\n').filter((row) => row.includes('已经归档')).sort(), [
    `${concept}:1`, 'docs/fixes/a.md:1', 'docs/plan/中文 计划.md:2', 'docs/plan/中文 计划.md:3',
  ].map((at) => `  - ${at} 引用的根因合同已经归档，改成新位置：${OLD_ARCHIVED}`))
  const fixed = (text) => text.replaceAll(/(fixes\/|\]\()(2026-09-01)/g, '$1archive/2026-09/$2')
  repo.put('docs/plan/中文 计划.md', `# 标题\n${fixed(line + relative)}`)
  repo.put('docs/fixes/a.md', fixed(sibling))
  repo.put(concept, fixed(JSON.stringify({ notes: OLD })))
  assert.equal(repo.run().status, 0)
})

test('正文判据认得搬家：原样搬的不算新写的合同；一边搬一边改、换了名字的照算', () => {
  const repo = gateRepo({ [OLD]: LEGACY('旧'), 'docs/fixes/2026-09-02-edited.root-cause.json': LEGACY('一行\n'.repeat(40)), 'docs/fixes/2026-09-03-renamed.root-cause.json': LEGACY('换名') })
  fs.mkdirSync(path.join(repo.cwd, 'docs/fixes/archive/2026-09'), { recursive: true })
  repo.git('mv', OLD, OLD_ARCHIVED)
  repo.git('mv', 'docs/fixes/2026-09-02-edited.root-cause.json', 'docs/fixes/archive/2026-09/')
  repo.put('docs/fixes/archive/2026-09/2026-09-02-edited.root-cause.json', LEGACY('一行\n'.repeat(41)))
  repo.git('mv', 'docs/fixes/2026-09-03-renamed.root-cause.json', 'docs/fixes/archive/2026-09/2026-09-03-other.root-cause.json')
  assert.deepEqual([...movedContracts((args) => repo.git(...args), repo.base, repo.commit())], [OLD_ARCHIVED])
})

test('归档的合同在各道检查里还是根因合同：改到它照样触发推送前两道检查，正文判据不要求重新结账，也不当成超重的机器产出', () => {
  for (const gate of ['check:root-cause-contracts', 'check:concept-owners']) assert.ok(touchesGateInputs(gate, [OLD_ARCHIVED]), gate)
  const allowlist = fs.readFileSync(new URL('../docs/engineering/generated-allowlist.json', import.meta.url), 'utf8')
  const user = (note) => JSON.stringify({ schema_version: 3, detected_by: 'user', notes: [...Array(1100).fill('一行'), note] }, null, 2)
  const repo = gateRepo({ [OLD]: user('旧'), 'docs/engineering/generated-allowlist.json': allowlist, 'docs/engineering/self-written.json': '{"entries":[]}', 'docs/engineering/test-routing.json': fs.readFileSync(new URL('../docs/engineering/test-routing.json', import.meta.url), 'utf8') })
  const judge = () => {
    repo.commit()
    return spawnSync(process.execPath, [fileURLToPath(new URL('check-pr-judgement.mjs', import.meta.url))], { encoding: 'utf8', env: { ...process.env, PR_JUDGEMENT_REPO_ROOT: repo.cwd, PR_JUDGEMENT_BASE_REF: repo.base, PR_JUDGEMENT_CREATED_AT: '2026-12-26T00:00:00Z', NOMI_PR_BODY: '老合同归档', GITHUB_EVENT_NAME: '', GITHUB_EVENT_PATH: '', CI: '1' } }).stdout
  }
  fs.mkdirSync(path.join(repo.cwd, 'docs/fixes/archive/2026-09'), { recursive: true })
  repo.git('mv', OLD, OLD_ARCHIVED)
  const moved = judge()
  assert.match(moved, /没有让任何逃逸账本条目转成 fixed，合同检查跳过/, moved)
  assert.doesNotMatch(moved, /机器产出/)
  repo.put(OLD_ARCHIVED, user('改过'))
  assert.match(judge(), /根因合同声明 detected_by 为用户/)
})

test('提示索引和工程指标：合同归档前后读出来一模一样', () => {
  const contract = { ...completeContract, detected_by: 'ci' }
  const make = (at) => {
    const { cwd } = gateRepo({ [at]: JSON.stringify(contract), [RECENT]: JSON.stringify(contract) })
    const index = buildEditTimeIndex(cwd, { light: true, targetRel: contract.scope_paths[0] })
    return { metrics: readContracts(cwd), slugs: index.contracts.map((item) => item.slug), byContract: index.byContract }
  }
  const flat = make(OLD)
  assert.equal(flat.metrics.length, 2)
  assert.equal(flat.slugs.length, 2)
  assert.deepEqual(make(OLD_ARCHIVED), flat)
})

// 2026-10-02：检查降为警告档，只对 schema 不合法阻断；v3 加 detected_by / recurrence_check_on。
test('classifyFindings: schema 问题阻断，门表 / 高风险没带合同降为警告', () => {
  const { blocking, warnings } = classifyFindings([
    'x: schema_version must be 3',
    'x: detected_by is required for recurring / high-risk / escaped-bug contracts',
    'High-risk production file is not covered by a root-cause contract: electron/a.ts',
    'x: doors is required — 列出这条不变量碰到的状态的全部写入口与读入口',
    'x: invariant_owner_layer is required',
  ])
  assert.equal(blocking.length, 2)
  assert.equal(warnings.length, 3)
})

test('detected_by / recurrence_check_on: 新合同属 recurring、高风险或逃逸 bug 时必填，枚举与日期格式固定', () => {
  assert.deepEqual(DETECTED_BY, ['user', 'post-release', 'walkthrough', 'ci', 'review'])
  const base = { ...completeContract, __file: 'docs/fixes/2026-10-05-fixture-media-boundary.root-cause.json' }
  const changedFiles = [base.__file, ...base.regression_tests, ...base.scope_paths]
  const run = (contract) =>
    validateRootCauseChange({
      changedFiles,
      contracts: [contract],
      existingFiles: new Set(changedFiles),
    }).errors.join(' | ')
  assert.match(run(base), /detected_by is required/)
  assert.match(run(base), /recurrence_check_on is required/)
  assert.match(run({ ...base, detected_by: 'nobody', recurrence_check_on: '2026-11-04' }), /detected_by must be one of/)
  assert.match(
    run({ ...base, detected_by: 'user', recurrence_check_on: 'soon' }),
    /recurrence_check_on must be a YYYY-MM-DD/,
  )
  const ok = run({ ...base, detected_by: 'ci', recurrence_check_on: '2026-11-04' })
  assert.doesNotMatch(ok, /detected_by|recurrence_check_on/)
  // 老合同（日期前缀早于 2026-10-02）豁免
  const old = run({ ...completeContract, __file: 'docs/fixes/2026-09-20-fixture-media-boundary.root-cause.json' })
  assert.doesNotMatch(old, /detected_by|recurrence_check_on/)
})

test('recurrence_of: 可选且支持 null / slug / 文件名 / 字符串数组；非法格式、自指、重复或目标不存在均阻断（fail-closed）', () => {
  const prevA = 'docs/fixes/2026-10-02-paid-submit-no-blind-resend.root-cause.json'
  const prevB = 'docs/fixes/2026-10-05-try-model-submit-budget.root-cause.json'
  const selfFile = 'docs/fixes/2026-11-22-fixture-recurrence-of.root-cause.json'
  const base = {
    ...completeContract,
    __file: selfFile,
    id: '2026-11-22-fixture-recurrence-of',
    detected_by: 'ci',
    recurrence_check_on: '2026-12-22',
  }
  const changedFiles = [selfFile, ...base.regression_tests, ...base.scope_paths]
  const existingFiles = new Set([...changedFiles, prevA, prevB])
  const run = (recurrenceOf) => {
    const contract = recurrenceOf === undefined ? { ...base } : { ...base, recurrence_of: recurrenceOf }
    return validateRootCauseChange({ changedFiles, contracts: [contract], existingFiles }).errors
  }
  const recErrors = (recurrenceOf) => run(recurrenceOf).filter((err) => /recurrence_of/.test(err))

  // 合法：缺省、null、单 slug、带 .root-cause.json、数组混合形式
  assert.deepEqual(recErrors(undefined), [])
  assert.deepEqual(recErrors(null), [])
  assert.deepEqual(recErrors('2026-10-02-paid-submit-no-blind-resend'), [])
  assert.deepEqual(recErrors('2026-10-02-paid-submit-no-blind-resend.root-cause.json'), [])
  assert.deepEqual(
    recErrors(['2026-10-02-paid-submit-no-blind-resend', '2026-10-05-try-model-submit-budget.root-cause.json']),
    [],
  )

  // 非法类型 / 空值
  assert.match(recErrors('').join(' | '), /recurrence_of/)
  assert.match(recErrors([]).join(' | '), /recurrence_of/)
  assert.match(recErrors(123).join(' | '), /recurrence_of/)
  assert.match(recErrors(['']).join(' | '), /recurrence_of/)

  // 非法路径格式（含斜杠或穿越）
  assert.match(
    recErrors('docs/fixes/2026-10-02-paid-submit-no-blind-resend.root-cause.json').join(' | '),
    /invalid contract reference/,
  )
  assert.match(recErrors('../2026-10-02-paid-submit-no-blind-resend').join(' | '), /invalid contract reference/)

  // 重复指认（slug 与带后缀规范化后同指一份）
  assert.match(
    recErrors([
      '2026-10-02-paid-submit-no-blind-resend',
      '2026-10-02-paid-submit-no-blind-resend.root-cause.json',
    ]).join(' | '),
    /duplicate recurrence_of/,
  )

  // 自指（slug 或带后缀）
  assert.match(recErrors('2026-11-22-fixture-recurrence-of').join(' | '), /cannot reference itself/)
  assert.match(recErrors('2026-11-22-fixture-recurrence-of.root-cause.json').join(' | '), /cannot reference itself/)

  // 拼写错误 / 目标不存在 -> fail-closed
  const missing = recErrors('2026-10-02-nonexistent-typo')
  assert.match(missing.join(' | '), /does not exist in docs\/fixes\//)
  assert.equal(classifyFindings(missing).blocking.length, missing.length)
  assert.equal(classifyFindings(missing).warnings.length, 0)
})

test('poka-yoke: 新合同强制区分源头结构不可发生与事后扫描拦截，纯文字/规则文档或无理由事后门岗一律硬红阻断', () => {
  assert.equal(POKA_YOKE_SINCE, '2026-11-29')
  assert.deepEqual(POKA_YOKE_TIERS, ['impossible-by-construction', 'post-hoc-gate'])
  assert.deepEqual(POKA_YOKE_SOURCE_MECHANISMS, ['route-deletion', 'type-or-schema', 'shared-core'])

  const contractFile = 'docs/fixes/2026-11-29-poka-yoke-fixture.root-cause.json'
  const ownerFile = 'electron/catalog/assetLocalization.ts'
  const retiredFile = 'electron/catalog/legacyAssetPath.ts'
  const testFile = 'electron/catalog/assetLocalization.test.ts'
  const ruleJson = 'docs/engineering/rules.json'
  const skillMd = '.agents/skills/root-cause-remediation/SKILL.md'

  const baseFiles = [contractFile, ownerFile, testFile]
  const existingFiles = new Set([contractFile, ownerFile, testFile, ruleJson, skillMd])
  const fileContents = new Map([[ownerFile, 'export function localizeAssetsForVendor() {}\n']])

  const makeContract = (overrides = {}, preventionOverrides = {}) => ({
    ...completeContract,
    __file: contractFile,
    id: '2026-11-29-poka-yoke-fixture',
    detected_by: 'ci',
    recurrence_check_on: '2026-12-29',
    invariant_owner_layer: { layer: ownerFile, tests: [testFile] },
    doors: [{ kind: 'write', path: ownerFile, symbol: 'localizeAssetsForVendor' }],
    door_reduction: { before: 1, after: 1 },
    prevention: {
      ...completeContract.prevention,
      poka_yoke_tier: 'impossible-by-construction',
      source_mechanism: 'shared-core',
      ...preventionOverrides,
    },
    ...overrides,
  })

  const run = (contract, extraChanged = []) =>
    validateRootCauseChange({
      changedFiles: [...baseFiles, ...extraChanged],
      contracts: [contract],
      existingFiles,
      fileContents,
    })

  // 正例 1：源头共用唯一解析核 / 类型或 Schema 不可表达 → 绿
  const okShared = run(makeContract())
  assert.deepEqual(okShared.errors, [])
  const okType = run(makeContract({}, { kind: 'type-system', source_mechanism: 'type-or-schema' }))
  assert.deepEqual(okType.errors, [])

  // 正例 2：源头删分叉路径（有减门或删旧路径证据）→ 绿
  const okDeletedDoor = run(
    makeContract({ door_reduction: { before: 2, after: 1 } }, { source_mechanism: 'route-deletion' }),
  )
  assert.deepEqual(okDeletedDoor.errors, [])
  const okDeletedLegacy = run(
    makeContract(
      {
        scope_paths: ['electron/catalog/'],
        legacy_paths: { status: 'removed', removed_paths: [retiredFile], rationale: '同提交删除旧旁路文件' },
      },
      { source_mechanism: 'route-deletion' },
    ),
    [retiredFile],
  )
  assert.deepEqual(okDeletedLegacy.errors, [])

  // 正例 3：事后扫描门岗但写明为何无法在源头消灭（>=16 字、无 TODO）→ 绿
  const okPostHoc = run(
    makeContract(
      {},
      {
        kind: 'static-gate',
        poka_yoke_tier: 'post-hoc-gate',
        source_mechanism: undefined,
        why_not_impossible_by_construction:
          '跨进程工作流 YAML 与 shell 字符串无法由 TS 类型表达，只能在静态门岗层统一核对。',
      },
    ),
  )
  assert.deepEqual(okPostHoc.errors, [])

  // 反例 1：阈值后的新合同漏写 poka_yoke_tier → 硬红阻断
  const missingTierContract = makeContract()
  delete missingTierContract.prevention.poka_yoke_tier
  delete missingTierContract.prevention.source_mechanism
  const missingTier = run(missingTierContract)
  assert.match(missingTier.errors.join('\n'), /poka_yoke_tier is required/)
  assert.equal(classifyFindings(missingTier.errors).blocking.length, missingTier.errors.length)

  // 反例 2：static-gate 或 runtime-assertion 冒充 impossible-by-construction → 硬红阻断
  for (const postHocKind of ['static-gate', 'runtime-assertion']) {
    const fakeSource = run(
      makeContract(
        {},
        { kind: postHocKind, poka_yoke_tier: 'impossible-by-construction', source_mechanism: 'shared-core' },
      ),
    )
    assert.match(fakeSource.errors.join('\n'), /cannot use post-hoc kind/)
    assert.equal(classifyFindings(fakeSource.errors).blocking.length, fakeSource.errors.length)
  }

  // 反例 3：宣称 route-deletion 却既没删旧路径也没减门 → 硬红阻断
  const fakeDelete = run(
    makeContract({ door_reduction: { before: 1, after: 1 } }, { source_mechanism: 'route-deletion' }),
  )
  assert.match(fakeDelete.errors.join('\n'), /requires concrete deletion evidence/)
  assert.equal(classifyFindings(fakeDelete.errors).blocking.length, fakeDelete.errors.length)

  // 反例 4：post-hoc-gate 未说明为何不能在源头消灭，或带 TODO / 太短 → 硬红阻断
  for (const badWhy of [undefined, '太短了', 'TODO: 以后补上为什么不能用类型系统消除']) {
    const noWhy = run(
      makeContract(
        {},
        {
          kind: 'static-gate',
          poka_yoke_tier: 'post-hoc-gate',
          source_mechanism: undefined,
          why_not_impossible_by_construction: badWhy,
        },
      ),
    )
    assert.match(noWhy.errors.join('\n'), /why_not_impossible_by_construction/)
    assert.equal(classifyFindings(noWhy.errors).blocking.length, noWhy.errors.length)
  }

  // 反例 5：只写文字纪律 / 规则 JSON / 技能文档充当防线（即便在阈值前也立即硬红阻断）
  const proseContract = makeContract(
    {
      __file: 'docs/fixes/2026-11-20-prose-only.root-cause.json',
      scope_paths: ['docs/engineering/', 'electron/catalog/'],
      shared_boundaries: [{ path: ruleJson, symbol: 'P2', responsibility: '写进规则表提醒大家注意' }],
    },
    {
      poka_yoke_tier: undefined,
      source_mechanism: undefined,
      enforcement_path: ruleJson,
      artifacts: [ruleJson, skillMd, testFile],
    },
  )
  const proseResult = validateRootCauseChange({
    changedFiles: [proseContract.__file, ownerFile, ruleJson, skillMd, testFile],
    contracts: [proseContract],
    existingFiles: new Set([proseContract.__file, ownerFile, ruleJson, skillMd, testFile]),
    fileContents,
  })
  assert.match(proseResult.errors.join('\n'), /cannot be prose, rule docs, or skill markdown/)
  assert.match(proseResult.errors.join('\n'), /changed structural prevention/)
  assert.ok(classifyFindings(proseResult.errors).blocking.length >= 2)

  // 兼容：阈值之前且未显式携带 poka_yoke_tier 的存量/在途 v3 合同保持零误伤
  const legacyV3 = makeContract(
    { __file: 'docs/fixes/2026-11-28-in-flight.root-cause.json' },
    {
      poka_yoke_tier: undefined,
      source_mechanism: undefined,
    },
  )
  const okLegacy = validateRootCauseChange({
    changedFiles: [legacyV3.__file, ownerFile, testFile],
    contracts: [legacyV3],
    existingFiles: new Set([legacyV3.__file, ownerFile, testFile]),
    fileContents,
  })
  assert.deepEqual(okLegacy.errors, [])
})

const stale = {
  kind: 'stale-context',
  layer: 'A',
  source: 'archived checklist',
  authoritative: 'current contract',
  evidence: '旧清单仍在引导填写已删除的字段',
}

function checkContext(date, context) {
  const file = date ? `docs/fixes/${date}-fixture.root-cause.json` : completeContract.__file
  const [owner] = completeContract.scope_paths
  const contract = {
    ...completeContract,
    __file: file,
    change_kind: 'corrective',
    invariant_owner_layer: { layer: owner, tests: completeContract.regression_tests },
    doors: [{ kind: 'write', path: owner, symbol: 'localizeAssetsForVendor' }],
    door_reduction: { before: 1, after: 1 },
    detected_by: 'review',
    recurrence_check_on: '2027-01-14',
    prevention: {
      ...completeContract.prevention,
      poka_yoke_tier: 'impossible-by-construction',
      source_mechanism: 'type-or-schema',
    },
  }
  if (context !== undefined) contract.context = context
  const changedFiles = [file, owner, ...contract.regression_tests]
  return validateRootCauseChange({
    changedFiles,
    existingFiles: new Set(changedFiles),
    contracts: [contract],
    fileContents: new Map([[owner, 'export function localizeAssetsForVendor() {}']]),
  }).errors
}

test('context 生效日只约束纠正型合同，旧合同缺省和未注明日期均放行', () => {
  for (const date of [null, '2026-12-14']) assert.deepEqual(checkContext(date), [])
  for (const date of ['2026-12-15', '2027-01-01']) {
    const errors = checkContext(date)
    assert.match(errors.join(), /: context is required from 2026-12-15.*not-context-related.*未涉及上下文/)
    assert.deepEqual(classifyFindings(errors), { blocking: errors, warnings: [] })
  }
  const structural = { ...structuralContract, __file: 'docs/fixes/2026-12-16-refactor.root-cause.json' }
  assert.deepEqual(validateStructural(structural).errors, [])
  assert.deepEqual(validateStructural({ ...structural, context: stale }).errors, [])
  const { errors } = validateStructural({ ...structural, context: null })
  assert.match(errors.join(), /: context /)
  assert.deepEqual(classifyFindings(errors).blocking, errors)
})

test('context 合法四类与每一层都通过，历史缺失和明确未涉及分别归类', () => {
  assert.equal(api.CONTEXT_ATTRIBUTION_SINCE, '2026-12-15')
  assert.equal(api.CONTEXT_LAYERS.join(''), 'ABCDEF')
  const inputs = [
    ...api.CONTEXT_LAYERS.map((layer) => ({ ...stale, layer })),
    { kind: 'runtime-stale', evidence: '12345678' },
    { kind: 'multi-source-drift', evidence: stale.evidence },
    { kind: 'not-context-related' },
    { kind: 'not-context-related', evidence: '无' },
  ]
  assert.deepEqual([...new Set(inputs.map((v) => v.kind))], api.CONTEXT_ATTRIBUTION_KINDS)
  for (const context of inputs) {
    assert.deepEqual(checkContext('2026-12-15', context), [])
    assert.deepEqual(api.normalizeContextAttribution(context), {
      status: 'valid',
      kind: context.kind,
      layer: context.layer ?? null,
    })
  }
  assert.deepEqual(api.normalizeContextAttribution(), { status: 'unclassified', kind: null, layer: null })
})

test('context 显式非法值一律硬阻断，其他说明含 context 不升级', () => {
  const bad = [
    null,
    [],
    42,
    true,
    '',
    new Date(),
    {},
    { kind: 'unknown' },
    { kind: 'TODO' },
    { ...stale, extra: true },
    { ...stale, layer: 'G' },
    { ...stale, source: '  ' },
    { ...stale, authoritative: 'TBD' },
    { ...stale, evidence: ' 1234567 ' },
    { kind: 'not-context-related', evidence: ' ' },
    { kind: 'not-context-related', evidence: 'FixMe' },
  ]
  for (const key of Object.keys(stale)) {
    const partial = { ...stale }
    delete partial[key]
    bad.push(partial)
  }
  for (const kind of ['runtime-stale', 'multi-source-drift']) {
    for (const evidence of [undefined, true, ' 1234567 ', 'has todo here']) bad.push({ kind, evidence })
  }
  for (const kind of ['runtime-stale', 'multi-source-drift', 'not-context-related']) {
    for (const key of ['source', 'layer', 'authoritative'])
      bad.push({ kind, evidence: stale.evidence, [key]: stale[key] })
  }
  for (const context of bad) {
    for (const date of [null, '2026-12-14', '2026-12-15']) {
      const errors = checkContext(date, context)
      assert.ok(errors.length > 0, JSON.stringify({ date, context }))
      for (const error of errors) assert.ok(error.startsWith(`${completeContract.id}: context `), error)
      assert.deepEqual(classifyFindings(errors), { blocking: errors, warnings: [] })
    }
    assert.deepEqual(api.normalizeContextAttribution(context), {
      status: 'invalid',
      kind: typeof context?.kind === 'string' ? context.kind : null,
      layer: null,
    })
  }
  assert.deepEqual(classifyFindings(['fixture: unrelated context warning']).blocking, [])
})

test('拆分保留公共导出、归因单源与高风险覆盖，两个源文件均在 800 行内', async (t) => {
  const original = [
    'ROOT_CAUSE_CONTRACT_SCHEMA_VERSION',
    'POKA_YOKE_SINCE',
    'POKA_YOKE_TIERS',
    'POKA_YOKE_SOURCE_MECHANISMS',
    'INVARIANT_OWNER_LAYER_SINCE',
    'REWRITE_DECISIONS',
    'DOOR_MAP_SINCE',
    'RECURRENCE_FIELDS_SINCE',
    'DETECTED_BY',
    'resolveRecurrenceRef',
    'isHighRiskProductionFile',
    'classifyFindings',
    'validateRootCauseHistory',
    'inheritLegacyContractHashes',
    'validateRootCauseChange',
  ]
  for (const name of original) assert.notEqual(api[name], undefined, name)
  const shared = await import('./lib/context-attribution.mjs')
  for (const name of [
    'CONTEXT_ATTRIBUTION_SINCE',
    'CONTEXT_ATTRIBUTION_KINDS',
    'CONTEXT_ATTRIBUTION_LABELS',
    'CONTEXT_LAYERS',
    'validateContextAttribution',
    'normalizeContextAttribution',
  ]) {
    assert.notEqual(api[name], undefined, name)
    assert.equal(api[name], shared[name])
    if (typeof api[name] === 'object') assert.ok(Object.isFrozen(api[name]))
  }
  assert.ok(api.isHighRiskProductionFile('scripts/lib/context-attribution.mjs'))
  const { analyzeSource } = await import('./check-file-sizes.mjs')
  for (const file of ['scripts/root-cause-contracts.mjs', 'scripts/lib/root-cause-contract-helpers.mjs']) {
    assert.ok(api.isHighRiskProductionFile(file))
    const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    const { formattedLines } = await analyzeSource(file, source)
    t.diagnostic(`${file} · ${formattedLines} formatted code lines`)
    assert.ok(formattedLines <= 800)
    assert.ok(source.trimEnd().split('\n').length <= 800)
  }
})
