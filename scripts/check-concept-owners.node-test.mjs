import { makeTempDir } from './_test-temp.mjs'
// check:concept-owners 的阳性对照（R17.0：加规则前先验它会红；有豁免的规则再补一发反向控制）。
// 每条判据都在一个临时 git 仓库里先造一处违规看它红、再改回来看它绿；豁免条件（别名、另一个概念认领的同名定义、
// 旧形状住在主人文件里）各有一条「把豁免条件拿掉就红」的反向控制。
// 这里还放：原文改判守门及真实显示正例；重发判定只一处（「结果未知」清单 / 替别的 Run 放占用）。
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { registryProblems } from './check-error-registries.mjs'
import { OPEN_AS_OWNER_FILE, findFailureDecisionBypass, findIdentityComparators, findResendOwnerBypass, findShotJobSelections, workingTreeSource } from './concept-owners-scan.mjs'
import { boundaryLedgerFiles } from './_test-boundary-ledger.mjs'
import { BOUNDARIES_DIR, RETIRED_LEDGER_FILE, readLedger } from './boundary-owners.mjs'
import { trustDomainOfPath } from './concept-owners-lib.mjs'
import { CONCEPT_OWNERS_DIR, conceptFileName } from './concept-registry-lib.mjs'
import { META_FILE, formatEntryJson, parseCatFileBatch } from './lib/entryDirectory.mjs'

const checker = fileURLToPath(new URL('./check-concept-owners.mjs', import.meta.url))
/** 登记表是目录（一个概念一个文件）：write() 遇到这个键就整目录重写。 */
const REGISTRY = CONCEPT_OWNERS_DIR
const BASELINE = 'scripts/concept-owners-baseline.json'
/** 归属账也是目录（一份合同一个文件）：write() 遇到这个键就把整本账重写一遍，null = 整个目录删掉。 */
const LEDGER = BOUNDARIES_DIR

function concept(overrides = {}) {
  return {
    name: '落家',
    subject: 'catalog.landing',
    lifecycle: 'catalog',
    authority_kind: 'decision',
    trust_domain: 'shared',
    fact_kind: 'rule',
    migration_status: 'converged',
    owner: { path: 'electron/shared/landing.ts', symbol: 'compareLanding' },
    write_api: [
      { path: 'electron/shared/landing.ts', symbol: 'compareLanding' },
      { path: 'electron/shared/landing.ts', symbol: 'TIER_KEYS' },
    ],
    forbidden_derivations: [],
    allowed_consumers: ['src/consumer.ts'],
    since: '2026-09-22',
    notes: '测试用概念',
    ...overrides,
  }
}

function registry(concepts) {
  return { _schema: 'test', schema_version: 2, concepts }
}

function baseline(overrides = {}) {
  return { version: 1, note: 'test', second_write_ports: [], pending_write_doors: [], unregistered_boundaries: [], ...overrides }
}

function ledger(overrides = {}) {
  return { reanchored: [], retirements: [], unverified: [], unreadable_symbols: [], ...overrides }
}

const BASE_FILES = {
  'electron/shared/landing.ts': [
    "export const TIER_KEYS = new Set(['official', 'relay'])",
    'export function compareLanding(left: string, right: string): number {',
    '  return Number(TIER_KEYS.has(right)) - Number(TIER_KEYS.has(left))',
    '}',
  ].join('\n'),
  'src/consumer.ts': [
    "import { compareLanding } from '../electron/shared/landing'",
    "export const ordered = ['a', 'b'].sort(compareLanding)",
  ].join('\n'),
}

/** 把一份登记表对象落成目录：_meta.json + 每个概念一个 <subject>.json；字符串 = 一个坏掉的概念文件。 */
function writeRegistry(root, value) {
  const dir = path.join(root, REGISTRY)
  fs.mkdirSync(dir, { recursive: true })
  // 只清概念文件：归属账住在同一个目录的 boundaries/ 里，各写各的
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) if (entry.isFile()) fs.rmSync(path.join(dir, entry.name))
  if (typeof value === 'string') {
    fs.writeFileSync(path.join(dir, META_FILE), formatEntryJson({ _schema: 'test', schema_version: 2 }))
    fs.writeFileSync(path.join(dir, 'catalog.broken.json'), value)
    return
  }
  const { concepts, ...meta } = value
  fs.writeFileSync(path.join(dir, META_FILE), formatEntryJson(meta))
  for (const item of concepts) fs.writeFileSync(path.join(dir, conceptFileName(item.subject)), formatEntryJson(item))
}

function write(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    if (file === REGISTRY) {
      writeRegistry(root, contents)
      continue
    }
    if (file === LEDGER) {
      fs.rmSync(path.join(root, LEDGER), { recursive: true, force: true })
      if (contents) write(root, boundaryLedgerFiles(contents))
      continue
    }
    const target = path.join(root, file)
    if (contents === null) {
      fs.rmSync(target, { force: true })
      continue
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, typeof contents === 'string' ? contents : `${JSON.stringify(contents, null, 2)}\n`)
  }
}

function git(root, ...args) {
  const result = spawnSync('git', ['-c', 'user.email=gate@test.local', '-c', 'user.name=gate', ...args], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  return result.stdout.trim()
}

/** 一个临时仓库：基础文件 + 登记表 + 基线，提交一次作为参照提交。 */
function makeRepo({ files = {}, concepts = [concept()], base = baseline() } = {}) {
  const root = makeTempDir('nomi-concept-owners-')
  write(root, { ...BASE_FILES, [LEDGER]: ledger(), ...files, [REGISTRY]: registry(concepts), [BASELINE]: base })
  git(root, 'init', '-q')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  const baseRef = git(root, 'rev-parse', 'HEAD')
  return { root, baseRef }
}

function run(repo, args = [], { baseRef = repo.baseRef, today } = {}) {
  const env = { ...process.env, CONCEPT_OWNERS_BASE_REF: baseRef }
  if (today) env.DATED_DEBT_TODAY = today
  delete env.ROOT_CAUSE_BASE_REF
  const result = spawnSync(process.execPath, [checker, '--repo-root', repo.root, ...args], { encoding: 'utf8', env })
  return { status: result.status, output: `${result.stdout}\n${result.stderr}` }
}

function cleanup(repo) {
  fs.rmSync(repo.root, { recursive: true, force: true })
}

test('干净的登记表与代码是绿的', () => {
  const repo = makeRepo()
  try {
    const result = run(repo)
    assert.equal(result.status, 0, result.output)
    assert.match(result.output, /✅ 概念 owner 门岗/)
  } finally {
    cleanup(repo)
  }
})

test('例外登记跨日保持通过，提醒从临期变为过期', () => {
  const repo = makeRepo({ concepts: [concept({
    exception_deadlines: [{ id: 'legacy', due: '2026-12-15', paths: ['electron/shared/landing.ts'], reason: '等待迁移到统一执行入口' }],
  })] })
  try {
    const dueDay = run(repo, [], { today: '2026-12-15' })
    assert.equal(dueDay.status, 0, dueDay.output)
    assert.match(dueDay.output, /⚠️ \[14 天内到期\] 概念例外.*#legacy：今天（2026-12-15）到期/)
    const expired = run(repo, [], { today: '2026-12-16' })
    assert.equal(expired.status, 0, expired.output)
    assert.match(expired.output, /⚠️ \[已过期\] 概念例外.*#legacy：已于 2026-12-15 到期.*等待迁移.*catalog.landing.json/)
  } finally {
    cleanup(repo)
  }
})

test('例外登记非法日历日仍是结构错误', () => {
  const repo = makeRepo({ concepts: [concept({
    exception_deadlines: [{ id: 'legacy', due: '2026-02-30', paths: ['electron/shared/landing.ts'], reason: '等待迁移' }],
  })] })
  try {
    const invalid = run(repo, [], { today: '2026-12-16' })
    assert.equal(invalid.status, 1, invalid.output)
    assert.match(invalid.output, /YYYY-MM-DD/)
  } finally { cleanup(repo) }
})

test('例外登记 14 天内到期：门岗仍绿但打 ⚠️ 警告（12-01 就该看见 12-15 的 legacy-spend-ports）；30 天外不出声', () => {
  const repo = makeRepo({ concepts: [concept({
    exception_deadlines: [{ id: 'legacy', due: '2026-12-15', paths: ['electron/shared/landing.ts'], reason: '等待迁移到统一执行入口' }],
  })] })
  try {
    const early = run(repo, [], { today: '2026-12-01' })
    assert.equal(early.status, 0, early.output)
    assert.match(early.output, /⚠️ \[14 天内到期\] 概念例外.*#legacy：14 天后（2026-12-15）到期/)
    const far = run(repo, [], { today: '2026-11-15' })
    assert.equal(far.status, 0, far.output)
    assert.doesNotMatch(far.output, /14 天内到期/)
  } finally {
    cleanup(repo)
  }
})

test('第二写口（09-22 供应商落家的形状）：渲染层再定义一份比较子与分级表 → 红；删掉 → 绿', () => {
  const repo = makeRepo()
  try {
    write(repo.root, {
      'src/config/modelIdentity.ts': [
        "const TIER_KEYS = new Set(['official'])",
        'export function compareLanding(left: string, right: string): number {',
        '  return Number(TIER_KEYS.has(left)) - Number(TIER_KEYS.has(right))',
        '}',
      ].join('\n'),
    })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /second-write-port/)
    assert.match(red.output, /src\/config\/modelIdentity\.ts:2 · compareLanding/)
    assert.match(red.output, /src\/config\/modelIdentity\.ts:1 · TIER_KEYS/)

    write(repo.root, { 'src/config/modelIdentity.ts': "export { compareLanding } from '../../electron/shared/landing'\n" })
    const green = run(repo)
    assert.equal(green.status, 0, green.output)
  } finally {
    cleanup(repo)
  }
})

test('反向控制：选择器别名不算定义；同一处改成自己实现一份就红', () => {
  const repo = makeRepo()
  try {
    write(repo.root, {
      'src/consumer.ts': [
        "declare function useStore<T>(select: (state: { compareLanding: (a: string, b: string) => number }) => T): T",
        'export function useOrder(): string[] {',
        '  const compareLanding = useStore((state) => state.compareLanding)',
        "  return ['a'].sort(compareLanding)",
        '}',
      ].join('\n'),
    })
    assert.equal(run(repo).status, 0)
    write(repo.root, {
      'src/consumer.ts': [
        'export function useOrder(): string[] {',
        '  const compareLanding = (left: string, right: string) => left.localeCompare(right)',
        "  return ['a'].sort(compareLanding)",
        '}',
      ].join('\n'),
    })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /src\/consumer\.ts:2 · compareLanding/)
  } finally {
    cleanup(repo)
  }
})

test('误报回放（2026-12-20 #2082）：参数、解构、对象里「键: 数据」叫写接口的名字不算第二写口；真的在主人之外 export function 还是红', () => {
  const repo = makeRepo()
  try {
    // 旧扫描器把下面三种都当「又定义了一份」（对象键 `compareLanding: x.filter(...)` 判红），新的只认声明
    write(repo.root, {
      'src/consumer.ts': [
        'export function check({ compareLanding }: { compareLanding: string[] }, compareLandingArg: string) {',
        '  return compareLanding.concat(compareLandingArg)',
        '}',
        "export const call = check({ compareLanding: ['a'].filter(Boolean) }, 'b')",
        'export function other(compareLanding: string) { return { compareLanding: compareLanding.trim() } }',
      ].join('\n'),
    })
    const green = run(repo)
    assert.equal(green.status, 0, green.output)
    write(repo.root, {
      'src/consumer.ts': "export function compareLanding(left: string, right: string): number { return left.localeCompare(right) }\n",
    })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /src\/consumer\.ts:1 · compareLanding/)
  } finally {
    cleanup(repo)
  }
})

test('反向控制：另一个概念明确认领的同名定义是账上写明的判断；撤掉那条登记就红', () => {
  const homonym = concept({
    name: '出站模型名归一',
    subject: 'provider.wire-model-id',
    lifecycle: 'execution',
    trust_domain: 'main',
    owner: { path: 'electron/wire.ts', symbol: 'TIER_KEYS' },
    write_api: [{ path: 'electron/wire.ts', symbol: 'TIER_KEYS' }],
    allowed_consumers: [],
  })
  const repo = makeRepo({ files: { 'electron/wire.ts': "export const TIER_KEYS = new Set(['wire'])\n" }, concepts: [concept(), homonym] })
  try {
    assert.equal(run(repo).status, 0)
    write(repo.root, { [REGISTRY]: registry([concept()]) })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /electron\/wire\.ts:1 · TIER_KEYS/)
  } finally {
    cleanup(repo)
  }
})

test('契约槽位：写接口登记在接口成员上（注入的钩子）时，别处给槽位填实现不算第二写口；槽位删了就是主人不在', () => {
  const slotConcept = concept({
    name: '提交准入口',
    subject: 'production.submission-admission',
    lifecycle: 'execution',
    authority_kind: 'gateway',
    trust_domain: 'main',
    owner: { path: 'electron/outbox.ts', symbol: 'submitOnce' },
    write_api: [
      { path: 'electron/outbox.ts', symbol: 'submitOnce' },
      { path: 'electron/outbox.ts', symbol: 'beforeDispatch' },
    ],
    allowed_consumers: [],
  })
  const repo = makeRepo({
    files: {
      'electron/outbox.ts': [
        'export interface OutboxDependencies { beforeDispatch?: (job: string) => void }',
        'export function submitOnce(deps: OutboxDependencies, job: string): void { deps.beforeDispatch?.(job) }',
      ].join('\n'),
      'electron/wiring.ts': [
        "import { submitOnce } from './outbox'",
        "export const run = () => submitOnce({ beforeDispatch: (job) => { if (!job) throw new Error('no') } }, 'j')",
      ].join('\n'),
    },
    concepts: [concept(), slotConcept],
  })
  try {
    const green = run(repo)
    assert.equal(green.status, 0, green.output)

    write(repo.root, { 'electron/rival.ts': 'export function submitOnce(): void {}\n' })
    const rival = run(repo)
    assert.equal(rival.status, 1, rival.output)
    assert.match(rival.output, /electron\/rival\.ts:1 · submitOnce/)
    assert.doesNotMatch(rival.output, /wiring\.ts:\d+ · beforeDispatch/)

    write(repo.root, {
      'electron/rival.ts': null,
      'electron/outbox.ts': 'export function submitOnce(job: string): void { void job }\n',
    })
    const slotGone = run(repo)
    assert.equal(slotGone.status, 1, slotGone.output)
    assert.match(slotGone.output, /owner-unresolved/)
    assert.match(slotGone.output, /electron\/outbox\.ts · beforeDispatch/)
  } finally {
    cleanup(repo)
  }
})

test('禁止的旧形状：住在主人文件里放行，别处再定义就红', () => {
  const withForbidden = concept({
    forbidden_derivations: [{ symbol: 'LEGACY_TIER_KEYS', kind: 'definition', why: '旧的第二张分级表' }],
  })
  const repo = makeRepo({
    files: { 'electron/shared/landing.ts': `${BASE_FILES['electron/shared/landing.ts']}\nexport const LEGACY_TIER_KEYS = TIER_KEYS\n` },
    concepts: [withForbidden],
  })
  try {
    assert.equal(run(repo).status, 0)
    write(repo.root, { 'src/legacy.ts': "export const LEGACY_TIER_KEYS = new Set(['official'])\n" })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /列为禁止的旧形状 LEGACY_TIER_KEYS/)
  } finally {
    cleanup(repo)
  }
})

test('主人不在了：写接口在登记的文件里找不到定义 → 红', () => {
  const repo = makeRepo()
  try {
    write(repo.root, { 'electron/shared/landing.ts': "export const TIER_KEYS = new Set(['official'])\n" })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /owner-unresolved/)
    assert.match(red.output, /electron\/shared\/landing\.ts · compareLanding/)
  } finally {
    cleanup(repo)
  }
})

test('登记表结构：缺字段、旧字段名、枚举错、trust_domain 与路径不符、计数键重复都红', () => {
  const cases = [
    [(c) => { delete c.lifecycle; return [c] }, /缺必填字段 lifecycle/],
    [(c) => { c.consumers = c.allowed_consumers; delete c.allowed_consumers; return [c] }, /不认识的字段 consumers（v2 里叫 allowed_consumers）/],
    [(c) => { c.fact_kind = 'vibe'; return [c] }, /fact_kind 不在取值表里/],
    [(c) => { c.trust_domain = 'renderer'; return [c] }, /trust-domain-mismatch/],
    [(c) => [c, concept({ name: '落家二号', subject: 'catalog.landing-two', owner: { path: 'electron/shared/landing.ts', symbol: 'TIER_KEYS' }, write_api: [{ path: 'electron/shared/landing.ts', symbol: 'TIER_KEYS' }] })], /duplicate-owner/],
    [(c) => { c.migration_status = 'pending'; return [c] }, /pending 概念必须写 migration_strategy/],
    [(c) => { c.write_api = [{ path: 'electron/shared/landing.ts', symbol: 'TIER_KEYS' }]; return [c] }, /owner 必须同时出现在 write_api 里/],
  ]
  for (const [mutate, expected] of cases) {
    const repo = makeRepo()
    try {
      write(repo.root, { [REGISTRY]: registry(mutate(concept())) })
      const red = run(repo)
      assert.equal(red.status, 1, red.output)
      assert.match(red.output, expected)
    } finally {
      cleanup(repo)
    }
  }
})

test('登记表坏掉时是干净的红（点名哪条判据），不是一串堆栈；读不了 JSON 也是红', () => {
  const repo = makeRepo()
  try {
    write(repo.root, { [REGISTRY]: registry([concept({ write_api: { path: 'x' }, forbidden_derivations: 'none', allowed_consumers: {} })]) })
    const broken = run(repo)
    assert.equal(broken.status, 1, broken.output)
    assert.match(broken.output, /write_api 必须是非空数组/)
    assert.match(broken.output, /forbidden_derivations 必须是数组/)
    assert.doesNotMatch(broken.output, /TypeError|at run \(/)

    write(repo.root, { [REGISTRY]: '{ not json' })
    const unreadable = run(repo)
    assert.equal(unreadable.status, 1, unreadable.output)
    assert.match(unreadable.output, /概念 owner 门岗无法开始/)
  } finally {
    cleanup(repo)
  }
})

function pendingConcept(consumers) {
  return concept({
    name: '待决身份',
    subject: 'spend.pending-identity',
    lifecycle: 'spend-authority',
    authority_kind: 'schema',
    fact_kind: 'value-object',
    migration_status: 'pending',
    migration_strategy: '迁到 operationId 之后收口，由测试施工卡负责',
    owner: { path: 'electron/shared/pending.ts', symbol: 'PendingSpend' },
    write_api: [{ path: 'electron/shared/pending.ts', symbol: 'PendingSpend' }],
    forbidden_derivations: [{ symbol: 'mintLegacyGrant', kind: 'reference', why: '按 quoteId 铸令牌的旧路' }],
    allowed_consumers: consumers,
  })
}

const PENDING_FILES = {
  'electron/shared/pending.ts': 'export type PendingSpend = { operationId: string }\n',
  'electron/legacyGrant.ts': 'export function mintLegacyGrant(quoteId: string): string { return quoteId }\n',
  'electron/canvasSpend.ts': "import { mintLegacyGrant } from './legacyGrant'\nexport const grant = mintLegacyGrant('q')\n",
}

test('pending：旧路冻结——例外账里的文件多一扇写门也红；删掉冻结的那扇 → 基线陈旧也红', () => {
  const frozen = { concept: '待决身份', path: 'electron/canvasSpend.ts', symbol: 'mintLegacyGrant' }
  const consumers = ['electron/legacyGrant.ts', 'electron/canvasSpend.ts', 'electron/agentSpend.ts']
  const repo = makeRepo({
    files: { ...PENDING_FILES, 'electron/agentSpend.ts': 'export const agent = 1\n' },
    concepts: [concept(), pendingConcept(consumers)],
    base: baseline({ pending_write_doors: [frozen] }),
  })
  try {
    const green = run(repo)
    assert.equal(green.status, 0, green.output)
    write(repo.root, { 'electron/agentSpend.ts': "import { mintLegacyGrant } from './legacyGrant'\nexport const again = mintLegacyGrant('x')\n" })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /pending-new-write-door/)
    assert.match(red.output, /electron\/agentSpend\.ts · mintLegacyGrant/)
    assert.doesNotMatch(red.output, /pending-unlisted-consumer/, '例外账里的文件不报读者越界，只报旧路新写门')

    write(repo.root, { 'electron/agentSpend.ts': 'export const agent = 1\n', 'electron/canvasSpend.ts': 'export const grant = 1\n' })
    const stale = run(repo)
    assert.equal(stale.status, 1, stale.output)
    assert.match(stale.output, /baseline-stale/)
  } finally {
    cleanup(repo)
  }
})

test('pending：例外账之外的读者也红（暂定主人的接口只许例外账里的文件碰）', () => {
  const frozen = { concept: '待决身份', path: 'electron/canvasSpend.ts', symbol: 'mintLegacyGrant' }
  const repo = makeRepo({
    files: PENDING_FILES,
    concepts: [concept(), pendingConcept(['electron/legacyGrant.ts', 'electron/canvasSpend.ts'])],
    base: baseline({ pending_write_doors: [frozen] }),
  })
  try {
    write(repo.root, { 'src/card.ts': "import type { PendingSpend } from '../electron/shared/pending'\nexport type Card = PendingSpend\n" })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /pending-unlisted-consumer/)
    assert.match(red.output, /src\/card\.ts · PendingSpend/)
  } finally {
    cleanup(repo)
  }
})

const IDENTITY_FILES = {
  'electron/shared/binding.ts': [
    'export function sameBinding(left: { projectId: string; nonce: string }, right: { projectId: string; nonce: string }): boolean {',
    '  return left.projectId === right.projectId && left.nonce === right.nonce',
    '}',
  ].join('\n'),
}

function identityConcept(fields) {
  return concept({
    name: '端口绑定身份',
    subject: 'identity.binding',
    lifecycle: 'session',
    owner: { path: 'electron/shared/binding.ts', symbol: 'sameBinding' },
    write_api: [{ path: 'electron/shared/binding.ts', symbol: 'sameBinding' }],
    identity_fields: fields,
    allowed_consumers: [],
  })
}

test('身份比对（原 check:identity-compare）：登记之外的比对红；维度漂了红；对得上绿', () => {
  const repo = makeRepo({ files: IDENTITY_FILES, concepts: [concept(), identityConcept(['projectId', 'nonce'])] })
  try {
    assert.equal(run(repo).status, 0)
    write(repo.root, {
      'src/copy.ts': 'export const sameCopy = (a: { projectId: string; nonce: string }, b: { projectId: string; nonce: string }) => a.projectId === b.projectId && a.nonce === b.nonce\n',
    })
    const unregistered = run(repo)
    assert.equal(unregistered.status, 1, unregistered.output)
    assert.match(unregistered.output, /identity-comparator/)
    assert.match(unregistered.output, /src\/copy\.ts · sameCopy/)

    write(repo.root, { 'src/copy.ts': null, [REGISTRY]: registry([concept(), identityConcept(['projectId'])]) })
    const drift = run(repo)
    assert.equal(drift.status, 1, drift.output)
    assert.match(drift.output, /identity-drift/)
  } finally {
    cleanup(repo)
  }
})

test('合同：受管合同的共享边界没登记 → 红；登记进写接口 → 绿；早于起点的合同不受管', () => {
  const contract = (symbol) => ({
    schema_version: 3,
    shared_boundaries: [{ path: 'electron/shared/landing.ts', symbol, responsibility: 'test' }],
  })
  const repo = makeRepo({
    files: {
      'electron/shared/landing.ts': `${BASE_FILES['electron/shared/landing.ts']}\nexport function landingDefault(): string { return 'relay' }\n`,
      'docs/fixes/2026-09-20-old.root-cause.json': contract('landingDefault'),
    },
  })
  try {
    assert.equal(run(repo).status, 0, '早于 CONCEPT_OWNERS_SINCE 的合同不受管')
    write(repo.root, { 'docs/fixes/2026-09-29-new.root-cause.json': contract('landingDefault / compareLanding') })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /unregistered-boundary/)
    assert.match(red.output, /electron\/shared\/landing\.ts#landingDefault/)
    assert.doesNotMatch(red.output, /landing\.ts#compareLanding 不是/)

    const registered = concept({
      write_api: [...concept().write_api, { path: 'electron/shared/landing.ts', symbol: 'landingDefault' }],
    })
    write(repo.root, { [REGISTRY]: registry([registered]) })
    const green = run(repo, ['--map'])
    assert.equal(green.status, 0, green.output)
    assert.match(green.output, /2026-09-29-new\.root-cause\.json → 落家/)
  } finally {
    cleanup(repo)
  }
})

// ─── 改锚：合同声明的边界挪走了，只记在归属账的 reanchored 一处，经同一个改锚解析读 ───
const MOVED_CONTRACT = 'docs/fixes/2026-10-16-moved.root-cause.json'
const MOVED = { contract: MOVED_CONTRACT, path: 'electron/old/registry.ts', symbol: 'createOldRegistry' }
/** 合同立约时的旧锚 electron/old/registry.ts 已经删了；landing.ts 里另有一个在位、但没登记成写接口的 landingDefault。 */
const REANCHOR_FILES = {
  'electron/shared/landing.ts': `${BASE_FILES['electron/shared/landing.ts']}\nexport function landingDefault(): string { return 'relay' }\n`,
  [MOVED_CONTRACT]: { schema_version: 3, shared_boundaries: [{ path: MOVED.path, symbol: MOVED.symbol, responsibility: 'test' }] },
}
const reanchoredTo = (symbol) => ledger({
  reanchored: [{ ...MOVED, anchor: { path: 'electron/shared/landing.ts', symbol }, reason: '挪进 landing.ts（测试）' }],
})
const retiredInLedger = () => ledger({ retirements: [{ ...MOVED, reason: '那条不变量不再适用（测试）' }] })

test('改锚：合同边界在台账里改锚到某个概念的写接口 → 不报，合同归到新锚的概念', () => {
  const repo = makeRepo({ files: { ...REANCHOR_FILES, [LEDGER]: reanchoredTo('compareLanding') } })
  try {
    const green = run(repo, ['--map'])
    assert.equal(green.status, 0, green.output)
    assert.doesNotMatch(green.output, /unregistered-boundary/)
    assert.match(green.output, /2026-10-16-moved\.root-cause\.json → 落家/)
  } finally {
    cleanup(repo)
  }
})

test('改锚：新锚不是任何写接口 → 照报 unregistered-boundary，报错里写明合同里的旧锚 → 台账里的新锚', () => {
  const repo = makeRepo({ files: { ...REANCHOR_FILES, [LEDGER]: reanchoredTo('landingDefault') } })
  try {
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /unregistered-boundary/)
    assert.match(red.output, /合同里的旧锚 electron\/old\/registry\.ts#createOldRegistry → 台账里的新锚 electron\/shared\/landing\.ts#landingDefault/)
  } finally {
    cleanup(repo)
  }
})

test('改锚：台账里没有这一条 → 照旧拿合同里的锚报', () => {
  const repo = makeRepo({ files: REANCHOR_FILES })
  try {
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /electron\/old\/registry\.ts#createOldRegistry 不是任何登记概念的写接口/)
    assert.doesNotMatch(red.output, /合同里的旧锚/)
  } finally {
    cleanup(repo)
  }
})

test('台账每个桶：声明过的主人在不在、边界是不是写接口，两条判据对同一份台账各怎么认', () => {
  const repo = makeRepo({ files: REANCHOR_FILES })
  const unregistered = /electron\/old\/registry\.ts#createOldRegistry 不是任何登记概念的写接口/
  // 每一行：台账怎么写 → 退出码 → 主人在不在的输出 → 是不是写接口的输出。改锚：两条判据要么都核新锚，要么都核旧锚。
  const cases = [
    ['改锚到写接口', reanchoredTo('compareLanding'), 0, /改锚 1 ｜/, /✅ 概念 owner 门岗/],
    ['改锚到在位、但不是写接口的符号', reanchoredTo('landingDefault'), 1, /改锚 1 ｜/, /台账里的新锚 electron\/shared\/landing\.ts#landingDefault/],
    ['改锚到已经不在的符号', reanchoredTo('ghostRegistry'), 1, /登记的新锚 electron\/shared\/landing\.ts :: ghostRegistry/, /台账里的新锚 electron\/shared\/landing\.ts#ghostRegistry/],
    // 退役要有凭据：这一行是今天才冒出来的，而参照提交上这条边界的主人根本不在那个文件里 → 「今天不在」成立，但没登记照报。
    // 有凭据的退役（参照提交上主人确实在位，这次改动把它删了）与历史退役在下面的「退役凭据」表里。
    ['退役：今天才记的，参照提交上主人从没在位过', retiredInLedger(), 1, /退役 1 ｜/, unregistered],
    // 待查是欠账：记着它，但不许新合同靠它躲开登记（存量走冻结账）
    ['待查：主人状态没核过', ledger({ unverified: [{ ...MOVED, reason: '还没核（测试）' }] }), 1, /待查 1 ｜/, unregistered],
    ['普查表说读不了，其实读得了', ledger({ unreadable_symbols: [{ ...MOVED, reason: '（测试）' }] }), 1, /普查表条目已经可读了/, unregistered],
    ['台账没有这一条', ledger(), 1, /合同声明过的主人不在了：docs\/fixes\/2026-10-16-moved\.root-cause\.json::electron\/old\/registry\.ts::createOldRegistry/, unregistered],
  ]
  // 真台账每个桶都要在上面有一行：再加一个桶、不写清两条判据各怎么认，这里就红
  const real = readLedger(fileURLToPath(new URL('..', import.meta.url)))
  const realBuckets = Object.keys(real).filter((key) => Array.isArray(real[key]) && key !== 'moved').sort()
  const coveredBuckets = [...new Set(cases.flatMap(([, value]) => Object.keys(value).filter((key) => value[key].length > 0)))].sort()
  assert.deepEqual(coveredBuckets, realBuckets)
  try {
    for (const [name, ledgerFile, status, ownerOutput, conceptOutput] of cases) {
      write(repo.root, { [LEDGER]: ledgerFile })
      const result = run(repo)
      assert.equal(result.status, status, `${name}：${result.output}`)
      assert.match(result.output, ownerOutput, `${name}｜主人在不在`)
      assert.match(result.output, conceptOutput, `${name}｜是不是写接口`)
    }
  } finally {
    cleanup(repo)
  }
})

// ─── 退役凭据（验收 V-relay-protocol 的 B1）：退役只认参照提交上已经声明过、主人当时在位的边界 ───
// 一行台账曾经能让「新合同声明一个不存在的符号」什么都不报（主人在不在只核「今天不在」）。每一行：参照提交（base）和这次改动（work）
// 各写了什么 → 退出码 → 两条判据各自的输出。台账行用的是 retirements 的合法写法，只有「凭据」不同。
test('退役凭据：只认参照提交上声明过、主人当时在位的边界；今天才冒出来的边界、写错文件的真符号、没写理由的行都不认', () => {
  const landing = BASE_FILES['electron/shared/landing.ts']
  const owner = 'export function createOldRegistry(): void {}\n'
  const retire = (row) => ledger({ retirements: [{ reason: '那条不变量不再适用（测试）', ...row }] })
  const GHOST_CONTRACT = 'docs/fixes/2026-10-31-ghost.root-cause.json'
  const declares = (path, symbol) => ({ schema_version: 3, shared_boundaries: [{ path, symbol, responsibility: 'test' }] })
  const ghostRow = { contract: GHOST_CONTRACT, path: 'electron/shared/landing.ts', symbol: 'ghostOwnerThatNeverExisted' }
  const archived = { [MOVED.contract]: null, [MOVED.contract.replace('docs/fixes/', 'docs/fixes/archive/2026-10/')]: REANCHOR_FILES[MOVED.contract] }
  const cases = [
    {
      name: '有凭据：参照提交上合同声明过、主人在位，这次改动删了主人并记退役',
      base: { ...REANCHOR_FILES, [MOVED.path]: owner },
      work: { [MOVED.path]: null, [LEDGER]: retire(MOVED) },
      status: 0, owner: /退役 1 ｜/, concept: /✅ 概念 owner 门岗/,
    },
    // 合同归档只换位置、不换名字：台账那一行一个字不用动，凭据照旧找得到
    {
      name: '有凭据：同一次改动里合同归了档',
      base: { ...REANCHOR_FILES, [MOVED.path]: owner },
      work: { [MOVED.path]: null, ...archived, [LEDGER]: retire(MOVED) },
      status: 0, owner: /退役 1 ｜/, concept: /✅ 概念 owner 门岗/,
    },
    {
      name: '有凭据：参照提交上合同已经在归档里',
      base: { ...REANCHOR_FILES, ...archived, [MOVED.path]: owner },
      work: { [MOVED.path]: null, [LEDGER]: retire(MOVED) },
      status: 0, owner: /退役 1 ｜/, concept: /✅ 概念 owner 门岗/,
    },
    {
      name: '归档的合同照样读：它点过名的主人没了、又没登记 → 照报',
      base: { ...REANCHOR_FILES, ...archived, [MOVED.path]: owner },
      work: { [MOVED.path]: null },
      status: 1, owner: /合同声明过的主人不在了：docs\/fixes\/2026-10-16-moved\.root-cause\.json/, concept: /createOldRegistry 不是任何登记概念的写接口/,
    },
    {
      name: '历史：参照提交的台账已经记着这一行（主人早就没了）',
      base: { ...REANCHOR_FILES, [LEDGER]: retire(MOVED) },
      work: {},
      status: 0, owner: /退役 1 ｜/, concept: /✅ 概念 owner 门岗/,
    },
    {
      name: '对照：新合同声明一个不存在的符号，不记退役 → 两条判据都报',
      base: {},
      work: { [GHOST_CONTRACT]: declares(ghostRow.path, ghostRow.symbol) },
      status: 1, owner: /合同声明过的主人不在了/, concept: /ghostOwnerThatNeverExisted 不是任何登记概念的写接口/,
    },
    {
      name: '绕过一：新合同声明一个不存在的符号 + 记一行退役 → 「今天不在」成立，没登记照报',
      base: {},
      work: { [GHOST_CONTRACT]: declares(ghostRow.path, ghostRow.symbol), [LEDGER]: retire(ghostRow) },
      status: 1, owner: /退役 1 ｜/, concept: /ghostOwnerThatNeverExisted 不是任何登记概念的写接口[\s\S]*新增：不在冻结的存量债里/,
    },
    {
      name: '绕过二：真符号写到它不在的文件（新合同）+ 记一行退役 → 照报',
      base: { 'electron/shared/landing.ts': `${landing}\n${owner}` },
      work: { [GHOST_CONTRACT]: declares('electron/old/registry.ts', 'createOldRegistry'), [LEDGER]: retire({ contract: GHOST_CONTRACT, path: 'electron/old/registry.ts', symbol: 'createOldRegistry' }) },
      status: 1, owner: /退役 1 ｜/, concept: /electron\/old\/registry\.ts#createOldRegistry 不是任何登记概念的写接口/,
    },
    {
      name: '绕过三：合同参照提交上就有，但符号当时不在声明的文件里（真符号在别处）→ 照报',
      base: { ...REANCHOR_FILES, 'electron/shared/landing.ts': `${REANCHOR_FILES['electron/shared/landing.ts']}\n${owner}`, [MOVED.path]: 'export function somethingElse(): void {}\n' },
      work: { [MOVED.path]: null, [LEDGER]: retire(MOVED) },
      status: 1, owner: /退役 1 ｜/, concept: /electron\/old\/registry\.ts#createOldRegistry 不是任何登记概念的写接口/,
    },
    {
      name: '退役没写理由 → 读台账的时候就红，检查开不了工',
      base: { ...REANCHOR_FILES, [MOVED.path]: owner },
      work: { [MOVED.path]: null, [LEDGER]: ledger({ retirements: [{ ...MOVED }] }) },
      status: 1, owner: /retirements 条目要写理由/, concept: /概念 owner 门岗无法开始[\s\S]*retirements 条目要写理由/,
    },
    {
      name: '理由是空白也不行',
      base: { ...REANCHOR_FILES, [MOVED.path]: owner },
      work: { [MOVED.path]: null, [LEDGER]: ledger({ retirements: [{ ...MOVED, reason: '   ' }] }) },
      status: 1, owner: /retirements 条目要写理由/, concept: /概念 owner 门岗无法开始[\s\S]*retirements 条目要写理由/,
    },
  ]
  for (const { name, base, work, status, owner: ownerOutput, concept: conceptOutput } of cases) {
    const repo = makeRepo({ files: base })
    try {
      write(repo.root, work)
      const result = run(repo)
      assert.equal(result.status, status, `${name}：${result.output}`)
      assert.match(result.output, ownerOutput, `${name}｜主人在不在`)
      assert.match(result.output, conceptOutput, `${name}｜是不是写接口`)
    } finally {
      cleanup(repo)
    }
  }
})

test('退役凭据：复验模式（--source-ref）没有参照可对，退役照旧全认——它判的是那份旧代码，不是这次改动', () => {
  const GHOST_CONTRACT = 'docs/fixes/2026-10-31-ghost.root-cause.json'
  const row = { contract: GHOST_CONTRACT, path: 'electron/shared/landing.ts', symbol: 'ghostOwnerThatNeverExisted', reason: '（测试）' }
  const repo = makeRepo({ files: {
    [GHOST_CONTRACT]: { schema_version: 3, shared_boundaries: [{ path: row.path, symbol: row.symbol, responsibility: 'test' }] },
    [LEDGER]: ledger({ retirements: [row] }),
  } })
  try {
    const replay = run(repo, ['--source-ref', repo.baseRef])
    assert.equal(replay.status, 0, replay.output)
  } finally {
    cleanup(repo)
  }
})

test('参照提交上的归属账两种写法都认：换写法那次的参照还是一份大文件，历史退役不会被当成今天才冒出来的', () => {
  const bigFile = (value) => ({ [LEDGER]: null, [RETIRED_LEDGER_FILE]: value })
  const cases = [
    ['参照是大文件、那时就记着', bigFile(retiredInLedger()), 0, /✅ 概念 owner 门岗/],
    ['参照是大文件、那时没有这一行', bigFile(ledger()), 1, /createOldRegistry 不是任何登记概念的写接口/],
    ['参照是目录、文件坏了', { [`${LEDGER}/2026-10-16-moved.json`]: '{ 半截' }, 1, /参照提交上的归属账读不了[\s\S]*2026-10-16-moved\.json/],
    ['参照是目录、有认不出的栏', { [`${LEDGER}/2026-10-16-moved.json`]: { retired: [MOVED] } }, 1, /参照提交上的归属账读不了[\s\S]*不认识的 retired/],
  ]
  for (const [name, base, status, output] of cases) {
    const repo = makeRepo({ files: { ...REANCHOR_FILES, ...base } })
    try {
      write(repo.root, { [RETIRED_LEDGER_FILE]: null, [LEDGER]: retiredInLedger() })
      const owners = run(repo)
      assert.equal(owners.status, status, `${name}：${owners.output}`)
      assert.match(owners.output, output, name)
    } finally {
      cleanup(repo)
    }
  }
})

test('退役不是放行口：主人其实还在 → 报台账条目自己好了；另一份合同的同名边界没退役 → 照报没登记', () => {
  const OTHER_CONTRACT = 'docs/fixes/2026-10-17-other.root-cause.json'
  const repo = makeRepo({
    files: {
      ...REANCHOR_FILES,
      [LEDGER]: retiredInLedger(),
      [MOVED.path]: 'export function createOldRegistry(): void {}\n',
      [OTHER_CONTRACT]: { schema_version: 3, shared_boundaries: [{ path: MOVED.path, symbol: MOVED.symbol, responsibility: 'test' }] },
    },
  })
  try {
    const owners = run(repo)
    assert.equal(owners.status, 1, owners.output)
    assert.match(owners.output, /台账条目已经自己好了/)
    assert.match(owners.output, /2026-10-17-other\.root-cause\.json 声明的共享边界 electron\/old\/registry\.ts#createOldRegistry/)
    assert.doesNotMatch(owners.output, /2026-10-16-moved\.root-cause\.json 声明的共享边界/)
  } finally {
    cleanup(repo)
  }
})

test('退役：冻结账里还留着这一条 → 陈旧要删（棘轮只减不增）', () => {
  const frozen = { contract: MOVED_CONTRACT, path: MOVED.path, symbol: MOVED.symbol }
  const repo = makeRepo({
    files: { ...REANCHOR_FILES, [LEDGER]: retiredInLedger() },
    base: baseline({ unregistered_boundaries: [frozen] }),
  })
  try {
    const stale = run(repo)
    assert.equal(stale.status, 1, stale.output)
    assert.match(stale.output, /baseline-stale/)
    assert.match(stale.output, /已经登记、退役或合同已删/)
  } finally {
    cleanup(repo)
  }
})

test('改锚：欠账仍记在合同声明的那条边界上——新锚没登记，冻结账照旧放行；新锚登记了，冻结账陈旧要删', () => {
  const frozen = { contract: MOVED_CONTRACT, path: MOVED.path, symbol: MOVED.symbol }
  const repo = makeRepo({
    files: { ...REANCHOR_FILES, [LEDGER]: reanchoredTo('landingDefault') },
    base: baseline({ unregistered_boundaries: [frozen] }),
  })
  try {
    const frozenGreen = run(repo)
    assert.equal(frozenGreen.status, 0, frozenGreen.output)
    const registered = concept({ write_api: [...concept().write_api, { path: 'electron/shared/landing.ts', symbol: 'landingDefault' }] })
    write(repo.root, { [REGISTRY]: registry([registered]) })
    const paidOff = run(repo)
    assert.equal(paidOff.status, 1, paidOff.output)
    assert.match(paidOff.output, /baseline-stale/)
    assert.match(paidOff.output, /2026-10-16-moved\.root-cause\.json\|electron\/old\/registry\.ts\|createOldRegistry/)
  } finally {
    cleanup(repo)
  }
})

test('台账读不了 → 检查无法开始（红），不当成「没有改锚」放行；合主干时把旧大文件留下了也红', () => {
  const repo = makeRepo()
  try {
    write(repo.root, { [LEDGER]: null })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /概念 owner 门岗无法开始/)
    assert.match(red.output, /归属账目录不存在：docs\/engineering\/concept-owners\/boundaries/)
    write(repo.root, { [LEDGER]: ledger(), [RETIRED_LEDGER_FILE]: ledger() })
    const leftover = run(repo)
    assert.equal(leftover.status, 1, leftover.output)
    assert.match(leftover.output, /boundary-owners-ledger\.json/)
  } finally {
    cleanup(repo)
  }
})

test('声明过的主人不在了 → 红，写明归属账在哪、怎么处置；记了改锚 → 绿且计进改锚；--source-ref 判旧代码，不核这一条', () => {
  const old = 'docs/fixes/2026-08-01-old.root-cause.json'
  const repo = makeRepo({ files: { [old]: { shared_boundaries: [{ path: 'electron/gone.ts', symbol: 'goneOwner', responsibility: 'test' }] } } })
  try {
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /declared-owner-gone[\s\S]*2026-08-01-old\.root-cause\.json::electron\/gone\.ts::goneOwner[\s\S]*concept-owners\/boundaries\/<合同名>\.json/)
    assert.equal(run(repo, ['--source-ref', repo.baseRef]).status, 0)
    write(repo.root, { [LEDGER]: ledger({ reanchored: [{ contract: old, path: 'electron/gone.ts', symbol: 'goneOwner', anchor: { path: 'electron/shared/landing.ts', symbol: 'compareLanding' }, reason: '搬了（测试）' }] }) })
    const green = run(repo)
    assert.equal(green.status, 0, green.output)
    assert.match(green.output, /改锚 1 ｜/)
  } finally {
    cleanup(repo)
  }
})

test('入口只认自己的开关：位置参数和别的开关不能被静默忽略（忽略的结果是悄悄检查脚本所在的这棵树，还报绿）', () => {
  const repo = makeRepo()
  try {
    for (const args of [[repo.root], ['--update'], ['extra'], [`--repo-root=${repo.root}`]]) {
      const out = run(repo, args)
      assert.equal(out.status, 2, `${args.join(' ')}：${out.output}`)
      assert.match(out.output, /不认识的参数/)
    }
  } finally {
    cleanup(repo)
  }
})

test('历史棘轮：已登记概念的第二写口塞进基线 → 红；新登记概念带着现状债进来 → 放行', () => {
  const repo = makeRepo()
  try {
    write(repo.root, {
      'src/dup.ts': 'export function compareLanding(): number { return 0 }\n',
      [BASELINE]: baseline({
        second_write_ports: [{ concept: '落家', path: 'src/dup.ts', symbol: 'compareLanding', reason: '想靠抬基线挤过门岗的那一条' }],
      }),
    })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /baseline-grew/)

    const fresh = concept({
      name: '新概念',
      subject: 'catalog.fresh',
      owner: { path: 'electron/shared/fresh.ts', symbol: 'freshRule' },
      write_api: [{ path: 'electron/shared/fresh.ts', symbol: 'freshRule' }],
      allowed_consumers: [],
    })
    write(repo.root, {
      'src/dup.ts': null,
      'electron/shared/fresh.ts': 'export function freshRule(): number { return 1 }\n',
      'src/freshCopy.ts': 'export function freshRule(): number { return 2 }\n',
      [REGISTRY]: registry([concept(), fresh]),
      [BASELINE]: baseline({
        second_write_ports: [{ concept: '新概念', path: 'src/freshCopy.ts', symbol: 'freshRule', reason: '登记那一刻就存在的第二份，收口前记账' }],
      }),
    })
    const seeded = run(repo)
    assert.equal(seeded.status, 0, seeded.output)
  } finally {
    cleanup(repo)
  }
})

test('概念消失但主人还在 → 红（改名不算：按名字、主人、计数键都认得出）', () => {
  const repo = makeRepo()
  try {
    write(repo.root, { [REGISTRY]: registry([]) })
    const dropped = run(repo)
    assert.equal(dropped.status, 1, dropped.output)
    assert.match(dropped.output, /concept-dropped/)

    write(repo.root, { [REGISTRY]: registry([concept({ name: '落家（改名）' })]) })
    assert.equal(run(repo).status, 0, '同一个主人换了名字仍是同一个概念')
  } finally {
    cleanup(repo)
  }
})

test('--source-ref：拿现在这本账去判历史上的那份代码（先红后绿的复验入口）', () => {
  const repo = makeRepo()
  try {
    write(repo.root, { 'src/config/modelIdentity.ts': "export const TIER_KEYS = new Set(['official'])\n" })
    git(repo.root, 'add', '-A')
    git(repo.root, 'commit', '-q', '-m', 'split owner')
    const splitRef = git(repo.root, 'rev-parse', 'HEAD')
    write(repo.root, { 'src/config/modelIdentity.ts': null })
    git(repo.root, 'add', '-A')
    git(repo.root, 'commit', '-q', '-m', 'converge owner')

    const red = run(repo, ['--source-ref', splitRef, '--concept', 'catalog.landing'])
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /src\/config\/modelIdentity\.ts:1 · TIER_KEYS/)
    const green = run(repo, ['--source-ref', 'HEAD', '--concept', '落家'])
    assert.equal(green.status, 0, green.output)
  } finally {
    cleanup(repo)
  }
})

test('--concept 点名不存在的概念是红，不是静默跳过', () => {
  const repo = makeRepo()
  try {
    const result = run(repo, ['--concept', '不存在的概念'])
    assert.equal(result.status, 1, result.output)
    assert.match(result.output, /filter-unknown/)
  } finally {
    cleanup(repo)
  }
})

test('parseCatFileBatch 按头里的字节数切内容（多字节中文不错位），missing 记 null', () => {
  const first = Buffer.from('第一份\n')
  const buffer = Buffer.concat([
    Buffer.from(`aaaa blob ${first.length}\n`), first, Buffer.from('\n'),
    Buffer.from('HEAD:gone.ts missing\n'),
  ])
  const parsed = parseCatFileBatch(buffer, ['HEAD:a.ts', 'HEAD:gone.ts'])
  assert.equal(parsed.get('HEAD:a.ts'), '第一份\n')
  assert.equal(parsed.get('HEAD:gone.ts'), null)
})

test('身份比对探测与原门岗同一判据：点号与方括号取维度都算，委托给 owner 的函数隐身', () => {
  const files = {
    'src/a.ts': 'export function matchesX(a: any, b: any) { return a.projectId === b.projectId && a["nonce"] === b["nonce"] }',
    'src/b.ts': 'import { sameBinding } from "./owner"\nexport function sameY(a: any, b: any) { return sameBinding(a, b) }',
    'src/c.test.ts': 'export function sameZ(a: any, b: any) { return a.projectId === b.projectId && a.nonce === b.nonce }',
  }
  const found = findIdentityComparators({ files: Object.keys(files), read: (file) => files[file] })
  assert.deepEqual(found, [{ path: 'src/a.ts', symbol: 'matchesX', dimensions: ['nonce', 'projectId'] }])
})

test('trust_domain 由路径派生', () => {
  assert.equal(trustDomainOfPath('electron/shared/x.ts'), 'shared')
  assert.equal(trustDomainOfPath('electron/preload.ts'), 'preload')
  assert.equal(trustDomainOfPath('electron/x.ts'), 'main')
  assert.equal(trustDomainOfPath('src/x.ts'), 'renderer')
  assert.equal(trustDomainOfPath('tests/ux/_paidRun.mjs'), 'test')
  assert.equal(trustDomainOfPath('scripts/x.mjs'), 'tooling')
  assert.equal(trustDomainOfPath('worker/byteRange.ts'), 'site')
  assert.equal(trustDomainOfPath('wrangler.json'), 'site')
})

test('未登记的合同边界冻结成存量债棘轮：冻结的放行；新增 → 红；登记 / 合同删了而基线还留着 → 陈旧红；基线往上抬 → 红', () => {
  const contract = (symbol) => ({
    schema_version: 3,
    shared_boundaries: [{ path: 'electron/shared/landing.ts', symbol, responsibility: 'test' }],
  })
  const frozen = { contract: 'docs/fixes/2026-09-29-new.root-cause.json', path: 'electron/shared/landing.ts', symbol: 'landingDefault' }
  const repo = makeRepo({
    files: {
      'electron/shared/landing.ts': `${BASE_FILES['electron/shared/landing.ts']}\nexport function landingDefault(): string { return 'relay' }\nexport function landingOther(): string { return 'x' }\n`,
      'docs/fixes/2026-09-29-new.root-cause.json': contract('landingDefault'),
    },
    base: baseline({ unregistered_boundaries: [frozen] }),
  })
  try {
    const green = run(repo)
    assert.equal(green.status, 0, green.output)
    assert.match(green.output, /冻结在基线/)
    // 新增一处未登记的边界：红，并写明「新增」
    write(repo.root, { 'docs/fixes/2026-09-30-more.root-cause.json': contract('landingOther') })
    const red = run(repo)
    assert.equal(red.status, 1, red.output)
    assert.match(red.output, /landingOther/)
    assert.match(red.output, /新增：不在冻结的存量债里/)
    // 还原后变绿
    write(repo.root, { 'docs/fixes/2026-09-30-more.root-cause.json': null })
    assert.equal(run(repo).status, 0)
    // 合同删了、基线还冻着它：陈旧红
    write(repo.root, { 'docs/fixes/2026-09-29-new.root-cause.json': null })
    const stale = run(repo)
    assert.equal(stale.status, 1, stale.output)
    assert.match(stale.output, /baseline-stale/)
    write(repo.root, { 'docs/fixes/2026-09-29-new.root-cause.json': contract('landingDefault') })
    // 基线往上抬（把新边界塞进冻结账）：对照参照提交 → baseline-grew
    write(repo.root, {
      'docs/fixes/2026-09-30-more.root-cause.json': contract('landingOther'),
      [BASELINE]: baseline({ unregistered_boundaries: [frozen, { ...frozen, contract: 'docs/fixes/2026-09-30-more.root-cause.json', symbol: 'landingOther' }] }),
    })
    const grew = run(repo)
    assert.equal(grew.status, 1, grew.output)
    assert.match(grew.output, /baseline-grew/)
  } finally {
    cleanup(repo)
  }
})


test('当前任务：真实旧阶段与单镜旁路、改名、内联、别名均红，专用查询不误伤', () => {
  const snippets = [
    // 原阶段 latestJob：只比创建时间、相等取后。
    'function latestJob(jobs: readonly ProductionJob[]) { return jobs.reduce((latest, job) => Date.parse(job.createdAt) >= Date.parse(latest.createdAt) ? job : latest) }',
    // 原单镜交接：整本账按 attempt 排后取第一条。
    'function settleFromRun(run: ProductionRun) { return [...run.jobs].sort((left, right) => right.attempt - left.attempt)[0] }',
    'function renamed(r: ProductionRun, shotId: string) { const ledger = r.jobs; const scoped = ledger.filter(j => j.metadata?.shotId === shotId); const ordered = scoped.sort((a,b) => b.attempt-a.attempt); return ordered.at(0) }',
    'export const inline = (r: ProductionRun) => r.jobs.at(-1)',
    'function alias(r: ProductionRun) { const { jobs: ledger } = r; const copied = [...ledger]; return copied[copied.length - 1] }',
    'function viaOwner(r: ProductionRun) { return jobsForShot(r,"s").sort((a,b) => b.attempt-a.attempt)[0] }',
    'import {jobsForShot as ofShot} from "./shared/productionShotJobs"; function imported(r: ProductionRun) { const tasks=ofShot(r,"s"); return tasks.at(-1) }',
    'import * as owner from "./shared/productionShotJobs"; const named = (r: ProductionRun) => owner.jobsForShot(r,"s").sort((a,b) => b.attempt-a.attempt)[0]',
    'function functionAlias(r: ProductionRun) { const first = jobsForShot; const second = first; return second(r,"s").at(0) }',
    'function maxJob(r: ProductionRun) { return r.jobs.reduce((a,b) => a.attempt === Math.max(a.attempt,b.attempt) ? a : b) }',
    'function destructure(r: ProductionRun) { const ordered = Array.from(r.jobs).sort((a,b) => b.attempt-a.attempt); const [current] = ordered; return current }',
    'function bracket(r: ProductionRun) { const ledger = r["jobs"]; return ledger.at(-1) }',
    'function node(r: ProductionRun, nodeId: string) { return r.jobs.find(j => j.nodeId === nodeId) }',
    'function inline(r: ProductionRun) { return r.jobs.filter(j => j.metadata?.shotId === "s").sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0] }',
  ]
  for (const snippet of snippets) {
    const files = ['electron/new-home.ts']
    assert.ok(findShotJobSelections({ files, read: () => snippet }).length, snippet)
    assert.deepEqual(findShotJobSelections({ files, read: () => 'export const current = latestJobForShot(run, shotId)' }), [])
  }
  const negative = {
    'electron/productionRun/prepareProductionGenerationAuthorization.ts': 'function nextGenerationAttempt(run) { return 1 + run.jobs.filter(job => job.metadata?.shotId === shotId).reduce((latest,job) => Math.max(latest,job.attempt),0) }',
    'electron/productionRun/batchScheduleDerivation.ts': 'function jobForShot(run, shot, jobId) { return jobsForShot(run, shot.shotId).find(candidate => candidate.jobId === jobId) }',
    'electron/productionRun/productionGenerationHistory.ts': 'function findGenerationExecutionJob(run, input) { const matches = run.jobs.filter(job => job.metadata?.shotId === input.shotId && job.attempt === input.attempt); return matches.length === 1 ? matches[0] : undefined }',
    'electron/capabilityCore/safe.ts': 'function blockingReason(run) { return run.jobs.some(job => job.status === "submission_unknown") }',
    'src/workbench/production/productionRunView.ts': 'function latestJob(run: ProductionRun) { return [...run.jobs].sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0] }',
  }
  // 精确身份查询不是「最新」；仅在其原有专用范围内允许。
  assert.deepEqual(findShotJobSelections({ files: Object.keys(negative), read: (file) => negative[file] }), [])
})

const taxonomyOwner = 'electron/shared/observability/errorTaxonomy.ts'
const taxonomyDomains = 'electron/shared/observability/errorTaxonomyDomains.ts'
const transport = 'electron/shared/surfacePortBinding.ts'

test('registry declarations are restricted by symbol and location, including private declarations', () => {
  for (const [path, text] of [
    ['electron/telemetry/telemetryEvents.ts', "export type UpdateFailureReason = 'network' | 'parse' | 'other'"],
    ['electron/new.ts', "type AnotherFailureReason = 'one' | 'two'"],
    [transport, "export const NEW_PROBLEM_CODES = ['other'] as const"],
    ['src/new.ts', "enum NewProblemCode { Unknown = 'unknown' }"],
    ['electron/shared/generationFailureWire.ts', 'const PUBLIC_ERROR_CODES = collect()'],
    ['electron/shared/generationFailureCopy.ts', 'const TOOL_ERROR_HINT: Record<string, Copy> = {}'],
    ['src/desktop/onboardingBridgeTypes.ts', 'export type { ExistingConnectionErrorCode } from "./duplicate"'],
    ['electron/telemetry/telemetryEvents.ts', "type AnotherFailureReason = 'new'"],
    ['electron/capabilityCore/verifiedCapabilityInvocationRuntime.ts', "type CapabilityInvocationErrorCode = 'copy'"],
    [transport, 'const CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES = new Set(codes)'],
    [taxonomyOwner, 'const parsed = /forbidden/.test(message)'],
    [taxonomyOwner, 'const parsed = new RegExp(pattern)'],
    [taxonomyDomains, 'const parsed = /forbidden/.test(message)'],
    [taxonomyDomains, "type NomiErrorCode = 'duplicate'"],
    [taxonomyOwner, "type BrowserCaptureErrorCode = 'duplicate'"],
    [taxonomyOwner, 'const classified = facts.providerMessage.includes("failed")'],
    [taxonomyOwner, 'const classified = raw === "permission denied"'],
  ]) assert.ok(registryProblems(path, text).length, text)
})

test('protocol definitions, structured projections and consumers stay valid', () => {
  for (const [path, text] of [
    [taxonomyOwner, 'const reason = facts.category'],
    [taxonomyDomains, "type BrowserCaptureErrorCode = DomainWireCode<'capture'>"],
    ['electron/shared/vendorFailure.ts', "export type VendorErrorCategory = 'auth' | 'unknown'"],
    ['electron/capabilityCore/verifiedCapabilityInvocationRuntime.ts',
      "type CapabilityInvocationErrorCode = Extract<CapabilityTransportPublicErrorCode, 'capability_input_invalid'>"],
    [transport, 'const CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES = [...wire, ...verification] as const'],
    ['src/consumer.ts', 'import type { BrowserCaptureErrorCode } from "./errorTaxonomy"'],
    ['electron/shared/generationFailureCopy.ts', 'const TOOL_ERROR_HINT: Record<ToolHintCode, Copy> = hints'],
  ]) assert.deepEqual(registryProblems(path, text), [], text)
})

// 按数据流认原文判断和判定写入，不按某个码、词条或对象字面量写法枚举。
test('failure-decision-bypass 拦原文改判与决定写入', () => {
  const file = 'src/workbench/exit.ts'
  const prefix = "import { decideProblem, type NomiProblemDetails } from '../shared/observability/errorTaxonomy';\n"
  const scan = (snippet) => findFailureDecisionBypass({ files: [file], read: () => prefix + snippet })
  const bad = [
    // 验收发现的三种动态码表；原表、别名和内联共用同一个原文判断判据。
    ...['TOOL_ERROR_HINT', 'renamedHints', '{ node_not_found: true }'].map((table) =>
      `function f(error: Error) { const rawMessage = error.message; const code = Object.keys(${table}).find(key => rawMessage.includes(key)); return { errorCode: code } }`),
    "function f(decision: NomiProblemDetails) { const reason = decision.raw === 'independent_probe_trigger' ? i18n.t('generationCommon.observability.error.auth.reason') : narrateFailureText(decision.reason); return { reason } }",
    "function f(decision: NomiProblemDetails) { if (decision.raw === 'independent_probe_trigger') decision.primary = 'open-model-access' }",
    "function f(decision: NomiProblemDetails) { return { vendorSide: decision.raw === 'independent_probe_trigger' ? true : decision.vendorSide } }",
    // 原文 / 判断别名、所有列明的方法、switch；词条和码可以完全不在已知词表里。
    ...['includes', 'indexOf', 'startsWith', 'endsWith', 'match', 'search'].map((method) =>
      `function f(error: Error) { const renamed = error.message; const match = renamed.${method}('new-failure'); return { primary: match ? 'retry' : 'open-model-access' } }`),
    ...['test', 'exec'].map((method) =>
      `function f(error: Error) { const renamed = String(error); return { kind: /new-failure/.${method}(renamed) ? 'auth' : 'unknown' } }`),
    ...['===', '!=='].map((op) =>
      `function f(decision: NomiProblemDetails) { const renamed = decision.raw; const match = renamed ${op} 'unlisted'; return { errorCode: match ? 'new-code' : null } }`),
    "function f(error: Error) { const renamed = error.message; switch (renamed) { case 'unlisted': return { kind: 'auth' }; default: return {} } }",
    "function f(decision: NomiProblemDetails) { let reason = narrateFailureText(decision.reason); if (decision.raw === 'unlisted') reason = 'wrong'; return { reason } }",
    // 真实旧案 cb2cced31：端口 59401 中找 401，不能在出口产生 auth。
    "function f(error: Error) { return { kind: error.message.includes('401') ? 'auth' : 'unknown' } }",
    ...['kind', 'class', 'code', 'errorCode', 'publicCode', 'primary', 'secondary', 'vendorSide'].flatMap((field) => [
      `function f(decision: NomiProblemDetails) { const alias = decision; alias['${field}'] = replacement }`,
      `function f(message: string) { const d = decideProblem({ message }); return { ...d, ${field}: replacement } }`,
    ]),
    "function f(raw: string) { const d = decideProblem({ message: raw }); return d.kind === 'unknown' ? { ...d, kind: 'network' } : d }",
    "function f(raw: string) { return decideProblem({ message: 'network error' }) }",
    "function f(decision: NomiProblemDetails) { const { raw: renamed } = decision; return { kind: renamed.includes('x') ? 'auth' : 'unknown' } }",
  ]
  for (const snippet of bad) assert.ok(scan(snippet).length, snippet)
  assert.ok(scan("import type { NomiProblemDetails as D } from './failure'; function f(d: D) { d.primary = 'retry' }").length)
  assert.ok(scan("import { decideProblem as decide } from './failure'; function f(message: string) { const d = decide({ message }); d.vendorSide = true }").length)
  const projectionFile = 'electron/consumer.ts'
  const projection = "import { projectDomainProblem as project } from './errorTaxonomy'; const result = project('capture', 'network');"
  const scanProjection = (body) => findFailureDecisionBypass({ files: [projectionFile], read: () => projection + body })
  assert.deepEqual(scanProjection('const copy = { ...result, code: result.code }'), [])
  assert.ok(scanProjection("result.class = 'user'").some((hit) => hit.shape === 'decision-field-write'))
  const located = scan("function f(error: Error) {\n const code = error.message.includes('unlisted') ? 'new-code' : null;\n return { errorCode: code };\n}")
  assert.ok(located.some((hit) => hit.line === 3), '指向原文判断所在行，而不是下游投影行')
  // 数据流绑定按词法作用域隔离，不把同名参数/局部变量串起来。
  assert.deepEqual(scan("function f(error: Error) { const probe = error.message; return probe.includes('x') } function g() { const probe = 'safe'; return { kind: probe === 'safe' ? 'auth' : 'unknown' } }"), [])
})

test('failure-decision-bypass 正例：显示、标记、原样传给主人与字段投影保持绿', () => {
  const good = {
    // storyboardFailureCopy：原文只进入技术详情，reason/hint 继续用共享决定。
    'src/workbench/storyboardFailureCopy.ts': "import { generationFailureActions } from './failure'; function f(message: string) { const report = generationFailureActions(message); const detail = report.raw.includes('HTTP 500') ? report.raw : ''; return { reason: report.reason, hint: `${report.hint} ${detail}` } }",
    // laneProviderGuard：追加 pi 标记，不产出类别/公开码/词条/动作。
    'electron/agentLane/laneProviderGuard.mts': "function normalizeProviderErrorText(text: string) { const hit = rules.find(rule => rule.match.test(text)); return hit ? `${text} [nomi-classified: ${hit.marker}]` : text }",
    // laneCommandFailure：判断原文能不能印，只决定显示。
    'src/workbench/ai/lane/laneCommandFailure.ts': "import { classifyGenerationError } from './failure'; function showableRaw(raw: string) { const text = raw.trim(); if (/^machine/.test(text)) return false; return text.includes('汉字') } function f(raw: string) { const report = classifyGenerationError(raw); return { text: showableRaw(raw) ? report.reason : 'fallback', unclassified: !showableRaw(raw) } }",
    'electron/capabilityCore/mcpToolErrorResults.ts': "import { confirmPublicError } from '../shared/generationFailureWire'; function f(rawMessage: string) { const confirmed = confirmPublicError(undefined, rawMessage); return { errorCode: confirmed.code, message: rawMessage } }",
    'src/workbench/observability/classifyError.ts': "import { decideProblem } from './failure'; function f(message: string) { const d = decideProblem({ message }); return { kind: d.kind, reason: narrateFailureText(d.reason), primary: d.primary, vendorSide: d.vendorSide, raw: d.raw } }",
    'src/workbench/actions.ts': "import { decideProblem, failureActionsFor } from './failure'; function f(message: string) { const d = decideProblem({ message }); const actions = failureActionsFor(d, {}); return { ...d, primary: actions.primary, secondary: actions.secondary } }",
    'src/workbench/unrelated.ts': "function f(code: string) { return { kind: code === 'node_not_found' ? 'auth' : 'unknown' } }",
  }
  for (const [file, snippet] of Object.entries(good)) {
    assert.deepEqual(findFailureDecisionBypass({ files: [file], read: () => snippet }), [], file)
  }
  // 验收的 positive-controls-hits.json 原本就是 []；另读真实文件防止用简化片段冒充实际正例。
  const files = ['src/workbench/creation/storyboard/exec/storyboardFailureCopy.ts', 'electron/agentLane/laneProviderGuard.mts', 'src/workbench/ai/lane/laneCommandFailure.ts', 'src/workbench/observability/generationFailureActions.ts']
  assert.deepEqual(findFailureDecisionBypass({ files, read: (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8') }), [])
})

test('failure-decision-bypass ESLint 禁止两个进程的出口读整表或码清单，允许按码查询', async () => {
  const eslint = new ESLint()
  for (const filePath of ['src/workbench/observability/classifyError.ts', 'electron/capabilityCore/mcpToolErrorResults.ts']) {
    for (const code of [
      "import { TOOL_ERROR_HINT as hints } from '../shared/generationFailureCopy'; console.log(hints)",
      "import { PUBLIC_ERROR_CODES as codes } from '../shared/observability/errorTaxonomy'; console.log(codes)",
      "import { PUBLIC_ERROR_CODES as codes } from '../shared/observability/errorTaxonomyDomains'; console.log(codes)",
      "const { GENERATION } = await import('../shared/observability/errorTaxonomyDomains'); console.log(GENERATION)",
      "import * as hints from '../shared/generationFailureCopy'; console.log(hints.TOOL_ERROR_HINT)",
      "const { TOOL_ERROR_HINT: hints } = await import('../shared/generationFailureCopy'); console.log(hints)",
    ]) {
      const [result] = await eslint.lintText(code, { filePath })
      assert.ok(result.messages.some((m) => m.ruleId?.startsWith('failure-copy-owner/')), `${filePath}: ${code}`)
    }
    const [result] = await eslint.lintText("import { toolErrorHint } from '../shared/generationFailureCopy'; console.log(toolErrorHint('node_not_found'))", { filePath })
    assert.deepEqual(result.messages.filter((m) => m.ruleId?.startsWith('failure-copy-owner/')), [])
  }
})

// check:concept-owners 的 CLI 在 CI；本测试登记进推送前 SCAN_GUARDS，同一规则必须检查真实改动。
test('failure-decision-bypass 全仓无第二判定，推送前扫描真实源码', () => {
  const source = workingTreeSource(fileURLToPath(new URL('..', import.meta.url)))
  assert.deepEqual(findFailureDecisionBypass({ files: source.listFiles(), read: source.read }), [])
})

// 「失败后再发一次」只由画布单镜主人一处定：结果未知那张表一处住、替别的 Run 放占用只在重发准入里。
// 两个落点都锚在落点（字面量清单 / 那个写口），不锚名字：改名、内联、别名、属性赋值、展开 / Object.assign 都要拦。
test('resend-owner-bypass 拦第二份「结果未知」清单：改名、内联、别名、属性赋值、展开 / 拼接', () => {
  const file = 'electron/shared/elsewhere.ts'
  const scan = (snippet) => findResendOwnerBypass({ files: [file], read: () => snippet })
  const bad = {
    rename: "const PENDING_CHECK = new Set(['submission_unknown', 'reconciling']); export const f = (s: string) => PENDING_CHECK.has(s)",
    inline: "export function f(job: { status: string }) { return job.status === 'submission_unknown' || job.status === 'reconciling' }",
    alias: "const A = 'submission_unknown'; const B = 'reconciling'; const list = [A, B]; export const f = (s: string) => list.includes(s)",
    property: "const table: Record<string, string[]> = {}; table.unknown = ['reconciling', 'submission_unknown']; export const f = (s: string) => table.unknown.includes(s)",
    spread: "const a = ['submission_unknown']; const b = ['reconciling']; export const f = (s: string) => [...a, ...b].includes(s)",
    assign: "const a = ['submission_unknown']; export const list = Object.assign([], a, ['reconciling'])",
    concat: "const a = ['submission_unknown']; export const list = a.concat(['reconciling'])",
  }
  for (const [kind, snippet] of Object.entries(bad)) {
    const hits = scan(snippet)
    assert.ok(hits.length >= 1 && hits.every((hit) => hit.shape === 'result-unknown-list'), `${kind}: ${snippet}`)
  }
  // 只报最外层那一份，不在同一行把子清单再报一次。
  assert.equal(scan(bad.spread).length, 1)
  // 不是这一组的清单不算：多一个状态、只有一个、主人表自己、单测。
  assert.deepEqual(scan("export const TERMINAL = ['submission_unknown', 'reconciling', 'needs_attention']"), [])
  assert.deepEqual(scan("export const f = (s: string) => s === 'submission_unknown'"), [])
  assert.deepEqual(findResendOwnerBypass({ files: [OPEN_AS_OWNER_FILE], read: () => bad.rename }), [])
  assert.deepEqual(findResendOwnerBypass({ files: ['electron/shared/elsewhere.test.ts'], read: () => bad.rename }), [])
})

test('resend-owner-bypass 拦主人之外替别的 Run 放节点占用：改名、动态 import、别名、整模块 / 属性、展开 / Object.assign', () => {
  const file = 'electron/capabilityCore/elsewhere.ts'
  const scan = (snippet, at = file) => findResendOwnerBypass({ files: [at], read: () => snippet })
  const from = "'../productionRun/canvasShotRunIndex'"
  const bad = {
    rename: `import { markCanvasRunSettled as settleRun } from ${from}; export function f(root: string, id: string) { settleRun(root, id) }`,
    inline: `export async function f(root: string, id: string) { (await import(${from})).markCanvasRunSettled(root, id) }`,
    alias: `import { markCanvasRunSettled } from ${from}; const alias = markCanvasRunSettled; export function f(root: string, id: string) { alias(root, id) }`,
    property: `import * as index from ${from}; export function f(root: string, id: string) { index['markCanvasRunSettled'](root, id) }`,
    spread: `import * as index from ${from}; const api = { ...index }; export function f(root: string, id: string) { api.markCanvasRunSettled(root, id) }`,
    assign: `const api = Object.assign({}, globalThis.runIndex); export function f(root: string, id: string) { api.markCanvasRunSettled(root, id) }`,
  }
  for (const [kind, snippet] of Object.entries(bad)) {
    const hits = scan(snippet)
    assert.ok(hits.length >= 1 && hits.every((hit) => hit.shape === 'occupancy-release'), `${kind}: ${snippet}`)
  }
  // 渲染层也一样拿不到这个写口。
  assert.ok(scan(bad.rename, 'src/workbench/production/elsewhere.ts').length)
  // 主人文件里：登记的函数之外（例如重发判定本身）碰它也拦；模块级起别名也拦。
  const owner = 'electron/capabilityCore/appIntegrationCanvasShot.ts'
  const ownerImport = `import { markCanvasRunSettled } from ${from};\n`
  assert.ok(scan(`${ownerImport}function decideResend(root: string, id: string) { markCanvasRunSettled(root, id) }`, owner).length)
  assert.ok(scan(`${ownerImport}const settleLater = markCanvasRunSettled; function settle() {}`, owner).length)
  // 正例：登记的那几个函数里、摇铃 / 索引本身、只读这个模块的其它东西。
  assert.deepEqual(scan(`${ownerImport}function settle(root: string, id: string) { markCanvasRunSettled(root, id) } function assertNodeIdle(root: string, id: string) { markCanvasRunSettled(root, id) }`, owner), [])
  assert.deepEqual(scan(bad.rename, 'electron/capabilityCore/canvasShotSettledBell.ts'), [])
  assert.deepEqual(scan("export function markCanvasRunSettled(dir: string, id: string) {} export function g() { markCanvasRunSettled('d', 'i') }", 'electron/productionRun/canvasShotRunIndex.ts'), [])
  assert.deepEqual(scan(`import { canvasRunIdFor } from ${from}; export const f = (id: string) => canvasRunIdFor(id)`), [])
})

// 本测试登记进推送前 SCAN_GUARDS：真实源码里两个落点都是零。
test('resend-owner-bypass 全仓无第二份清单、无第二个放占用的口，推送前扫描真实源码', () => {
  const source = workingTreeSource(fileURLToPath(new URL('..', import.meta.url)))
  assert.deepEqual(findResendOwnerBypass({ files: source.listFiles(), read: source.read }), [])
})

test('单源演进（superseded-owner-retained & supersedes）：推翻旧决定换新主人时保留旧实现必红，同提交删旧并记 supersedes 即绿', () => {
  const repo = makeRepo()
  try {
    // 反例 1：converged 概念把 owner 换成新实现，却把旧主人 compareLanding 留在源码里当双轨 → 红
    write(repo.root, {
      'electron/shared/newLanding.ts': 'export function rankLanding(a: string, b: string) { return a.localeCompare(b) }\n',
      [REGISTRY]: registry([concept({
        owner: { path: 'electron/shared/newLanding.ts', symbol: 'rankLanding' },
        write_api: [{ path: 'electron/shared/newLanding.ts', symbol: 'rankLanding' }],
        supersedes: '2026-09-22 旧落家顺序 compareLanding（双轨易漂移，统一收归 rankLanding）',
      })]),
    })
    const retained = run(repo)
    assert.equal(retained.status, 1)
    assert.match(retained.output, /superseded-owner-retained/)
    assert.match(retained.output, /compareLanding/)

    // 反例 2：supersedes 字段过短或为空 → registry-invalid 红
    write(repo.root, {
      'electron/shared/landing.ts': null,
      [REGISTRY]: registry([concept({
        owner: { path: 'electron/shared/newLanding.ts', symbol: 'rankLanding' },
        write_api: [{ path: 'electron/shared/newLanding.ts', symbol: 'rankLanding' }],
        supersedes: '太短',
      })]),
    })
    const badSupersedes = run(repo)
    assert.equal(badSupersedes.status, 1)
    assert.match(badSupersedes.output, /registry-invalid/)
    assert.match(badSupersedes.output, /supersedes/)

    // 正例：同提交物理删除旧主人文件/定义，并在概念真源写实 supersedes → 绿
    write(repo.root, {
      [REGISTRY]: registry([concept({
        owner: { path: 'electron/shared/newLanding.ts', symbol: 'rankLanding' },
        write_api: [{ path: 'electron/shared/newLanding.ts', symbol: 'rankLanding' }],
        supersedes: ['2026-09-22 旧落家顺序 electron/shared/landing.ts#compareLanding'],
      })]),
    })
    const clean = run(repo)
    assert.equal(clean.status, 0, clean.output)
  } finally {
    fs.rmSync(repo.root, { recursive: true, force: true })
  }
})
