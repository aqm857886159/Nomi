import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { buildContextMap, classifyTrackedFile, sampleTrackedFilesDeterministic } from './audit-ai-context-map.mjs'
import { knipStats, lintStats, parseToolJson } from './lib/ai-context-map-layer-e.mjs'

const cli = fileURLToPath(new URL('./audit-ai-context-map.mjs', import.meta.url))

function fixture(t) {
  const dir = makeTempDir('nomi-context-test-')
  t.after(() => cleanupTestTemp(dir))
  const root = path.join(dir, 'repo')
  fs.mkdirSync(root)
  const git = (args, date = '2026-01-01T12:00:00Z') =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    })
  git(['init', '-q', '-b', 'main'])
  git(['config', 'user.name', 'Test'])
  git(['config', 'user.email', 'test@example.invalid'])
  git(['config', 'commit.gpgsign', 'false'])
  git(['config', 'core.hooksPath', path.join(dir, 'no-hooks')])
  function write(file, text) {
    const abs = path.join(root, file)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, text)
  }
  function commit(entries, date) {
    for (const [file, text] of Object.entries(entries)) write(file, text)
    git(['add', '-f', '--', '.'])
    git(['commit', '-qm', 'snapshot'], date)
  }
  return {
    dir,
    root,
    write,
    git,
    commit,
    audit: () => buildContextMap({ root, skipTools: true }),
    run: (...extra) =>
      execFileSync(process.execPath, [cli, '--root', root, '--skip-tools', ...extra], {
        encoding: 'utf8',
        cwd: dir,
        stdio: 'pipe',
      }),
  }
}

test('分类覆盖每个子桶，局部规则、注入脚本和测试的优先级固定', () => {
  const examples = {
    A1_root_instructions: ['CLAUDE.md', 'AGENTS.md'],
    A2_harness_config: ['.codex/config.toml', '.claude/settings.json', 'scripts/install-git-hooks.cjs'],
    A3_claude_hooks: [
      'scripts/claude-hooks/self-check.sh',
      'scripts/check-dispatch-brief.mjs',
      'scripts/edit-time-reminder.mjs',
    ],
    A4_git_hooks_and_gate_prompts: [
      'scripts/check-direction-trailer.mjs',
      'scripts/check-a.ts',
      'scripts/eslint-rules/test.mjs',
      'scripts/git-hook.mjs',
    ],
    B1_subdir_claude_md: [
      'src/nodes/CLAUDE.md',
      'electron/director/CLAUDE.md',
      'evals/t-text/a1-trim-assets/CLAUDE.md',
    ],
    B2_dev_agent_skills: ['.agents/skills/x/SKILL.md', 'agent-skills/x/SKILL.md', 'agent-skills/x/ref.md'],
    C1_architecture_now: ['docs/ARCHITECTURE-NOW.md'],
    C2_design_system: ['Design.md', 'docs/design/nomi-design-system.md', 'docs/design/peers.json'],
    C3_engineering_rules_and_registries: ['docs/engineering/rules.json', 'docs/engineering/direction-check/a.md'],
    C4_glossary_and_lessons: ['docs/lessons/INDEX.md', 'docs/GLOSSARY.md'],
    C5_other_living_docs: ['docs/integrate-with-your-agent-en.md', 'docs/release/notes.md', 'README.zh-CN.md'],
    D1_plan: ['docs/plan/a.md'],
    D2_research: ['docs/research/some.md'],
    D3_audit: ['docs/audit/a.md'],
    D4_fixes: ['docs/fixes/a.json'],
    D5_superpowers: ['docs/superpowers/plans/plan.md'],
    D6_design_boards_and_mockups: [
      'docs/design/boards/foo.json',
      'docs/design/2026-04-01-spec.md',
      'docs/design/example.html',
    ],
    D7_other_historical_docs: ['docs/direction-check/a.md', 'docs/release-notes/notes.md', 'docs/old.md'],
    E1_product_source: ['src/main.tsx', 'electron/main.ts', 'infra/a.js', 'worker/index.ts'],
    E2_tests_and_evals: [
      'scripts/check-x.node-test.mjs',
      'scripts/eslint-rules/x.test.mjs',
      'src/x.spec.tsx',
      'evals/math.json',
      'tests/fixtures/a',
    ],
    E3_scripts_and_ci: ['scripts/help.mjs', '.github/x.yml'],
    E4_product_runtime_skills: ['skills/x/SKILL.md'],
    E5_repo_config_and_static: ['package.json', 'public/mark.svg'],
  }
  const layers = {
    A: ['A_RESIDENT', '常驻'],
    B: ['B_PATH_SCOPED', '按路径'],
    C: ['C_LINKED_LIVING_DOCS', '被指到才读'],
    D: ['D_SEARCHABLE_HISTORY', '搜索命中'],
    E: ['E_CODE_TEMPLATES', '搜索命中'],
  }
  for (const [bucket, paths] of Object.entries(examples)) {
    for (const file of paths) {
      const info = classifyTrackedFile(file)
      assert.equal(info.subBucket, bucket, file)
      assert.deepEqual([info.layer, info.loadingTiming], layers[bucket[0]])
      assert.ok(info.rationale)
    }
  }
})

test('跟踪真源决定文件是否存在，锚点检查与架构索引共用声明判据，反向边按来源去重', (t) => {
  const repo = fixture(t)
  repo.commit({
    'docs/ARCHITECTURE-NOW.md': [
      '`src/live.ts#works` `src/live.ts#onlyInString` `src/lost.ts#missing`',
      '`src/live.ts:123` `src/live.ts` `settings.json#ok`',
      '[源码](../src/live.ts#works) [缺失](absent.md) [外部](https://example.invalid/path.md)',
      '[中文](<guide/中文 文档.md#title>) [转义](guide/%E4%B8%AD%E6%96%87%20%E6%96%87%E6%A1%A3.md)',
    ].join('\n'),
    'settings.json': '{"ok": true}',
    'src/live.ts': 'export function works() {}\nconst note = "onlyInString"',
    'src/CLAUDE.md': '`src/live.ts#works`\n`src/live.ts#lost`',
    '.agents/skills/tool/SKILL.md': '`src/lost.ts#ghost`',
    'agent-skills/tool/refs.md': '[ok](../../docs/plan/old.md)',
    'docs/guide/中文 文档.md': '# title',
    'scripts/claude-hooks/self-check.sh':
      'node "$ROOT/scripts/no.mjs"\necho docs/plan/old.md\necho docs/research/missing.md',
    'scripts/edit-time-reminder.mjs': 'const text = "src/live.ts#works"',
    'docs/plan/old.md': '[坏了](./gone.md) `src/lost.ts#ghost` `src/live.ts:12`',
    'tests/more.mjs': '// src/live.ts src/live.ts',
  })
  repo.write('src/lost.ts', 'export const missing = 1')
  const { layers, hookStalePlanOrResearchRefs } = repo.audit()
  const a = layers.A_RESIDENT
  assert.equal(a.deadAnchors.totalDeadAnchors, 2)
  assert.deepEqual(
    a.deadAnchors.byFile[0].anchors.map((hit) => hit.target),
    ['scripts/no.mjs', 'docs/research/missing.md'],
  )
  assert.deepEqual(
    hookStalePlanOrResearchRefs.map(({ target, exists, lastCommitDate }) => [target, exists, lastCommitDate]),
    [
      ['docs/plan/old.md', true, '2026-01-01'],
      ['docs/research/missing.md', false, null],
    ],
  )
  assert.equal(layers.B_PATH_SCOPED.deadAnchors.totalDeadAnchors, 2)
  assert.deepEqual(layers.B_PATH_SCOPED.subdirClaudeMd, [
    {
      path: 'src/CLAUDE.md',
      bytes: Buffer.byteLength('`src/live.ts#works`\n`src/live.ts#lost`'),
      lastCommitDate: '2026-01-01',
      deadAnchorCount: 1,
    },
  ])
  const c = layers.C_LINKED_LIVING_DOCS
  assert.deepEqual(c.deadAnchors.byKind, {
    missingFileSymbolAnchor: 1,
    missingSymbolAnchor: 1,
    brittleLineAnchor: 1,
    deadPathOrLinkRef: 1,
  })
  assert.equal(c.inboundRefs.totalInboundEdges, 1)
  assert.equal(layers.D_SEARCHABLE_HISTORY.deadAnchors.totalDeadAnchors, 3)
  assert.deepEqual(layers.E_CODE_TEMPLATES.inboundRefs.topReferenced[0], { path: 'src/live.ts', count: 5 })
})

test('地图排除简写、围栏和注释，保留真实引用、死锚点原行号和 hook 旧方案', (t) => {
  const repo = fixture(t)
  repo.commit({
    '.gitignore': 'outputs/\n',
    'outputs/old/evidence.json': '{}',
    'assets/real.png': '',
    'scripts/check-sample.mjs': "const out = 'outputs/design-lab/runner.json'",
    'CLAUDE.md': [
      '`rules.json` `.mjs` `.mts` `job.json` `verbs/foo.ts` `outputs/design-lab/runner.json`',
      '`short.ts#foo` `short.ts:42` `AGENTS.md` `outputs/old/evidence.json`',
      '```',
      '`src/fake/in-fence.ts`',
      '```',
      '~~~ts',
      '[example](fake.md) src/fake.ts:7',
      '~~~',
      '<!-- `src/fake.ts#foo`',
      '[comment](fake.md) --> `docs/plan/missing.md`',
      '`electron/missing.ts#foo` <!-- `docs/fake.md` --> `src/real.ts:42`',
      '[bad](missing.md)',
    ].join('\n'),
    'AGENTS.md': '',
    'src/real.ts': 'export const real = 1',
    'scripts/claude-hooks/self-check.sh': 'echo "$ROOT/docs/plan/old.md"',
    'docs/plan/old.md': 'old',
    'docs/README.md': '`neighbor.md` `./lost.md` `../lost.ts`\n![bad](missing.png) `assets/gone.png`',
    'docs/neighbor.md': '',
    'docs/short.ts': 'export const foo = 1',
    'docs/ARCHITECTURE-NOW.md': '`short.ts#foo` `short.ts:42`',
  })
  const { layers, hookStalePlanOrResearchRefs } = repo.audit()
  const a = layers.A_RESIDENT
  assert.deepEqual(
    a.deadAnchors.byFile.flatMap((file) => file.anchors),
    [
      { line: 10, kind: 'deadPathOrLinkRef', target: 'docs/plan/missing.md' },
      { line: 11, kind: 'missingFileSymbolAnchor', target: 'electron/missing.ts', symbol: 'foo' },
      { line: 11, kind: 'brittleLineAnchor', target: 'src/real.ts', targetLine: 42 },
      { line: 12, kind: 'deadPathOrLinkRef', target: 'missing.md' },
    ],
  )
  assert.deepEqual(a.inboundRefs.topReferenced, [{ path: 'AGENTS.md', count: 1 }])
  const c = layers.C_LINKED_LIVING_DOCS.deadAnchors.byFile
  assert.deepEqual(
    c.find((file) => file.path === 'docs/README.md').anchors.map((hit) => hit.target),
    ['docs/lost.md', 'lost.ts', 'docs/missing.png', 'assets/gone.png'],
  )
  assert.deepEqual(c.find((file) => file.path === 'docs/ARCHITECTURE-NOW.md').anchors, [
    { line: 1, kind: 'missingFileSymbolAnchor', target: 'short.ts', symbol: 'foo' },
    { line: 1, kind: 'brittleLineAnchor', target: 'short.ts', targetLine: 42 },
  ])
  assert.deepEqual(layers.D_SEARCHABLE_HISTORY.inboundRefs.topReferenced, [
    { path: 'docs/neighbor.md', count: 1 },
    { path: 'docs/plan/old.md', count: 1 },
  ])
  assert.deepEqual(layers.E_CODE_TEMPLATES.inboundRefs.topReferenced, [
    { path: 'outputs/old/evidence.json', count: 1 },
    { path: 'src/real.ts', count: 1 },
  ])
  assert.deepEqual(
    hookStalePlanOrResearchRefs.map(({ target, exists }) => [target, exists]),
    [['docs/plan/old.md', true]],
  )
})

test('E 层只计真实指令、类型断言、弃用引用、旧行为标题与注释中的计划', (t) => {
  const repo = fixture(t)
  repo.commit({
    'package.json': JSON.stringify({ scripts: { 'lint:ci': 'eslint . --max-warnings=95' } }),
    'eslint-suppressions.json': JSON.stringify({ 'src/a.ts': { foo: { count: 3 }, bar: { count: 1 } } }),
    'src/a.ts': [
      '/** @deprecated use modern */',
      'export function obsolete() { return 1 }',
      '// has any, as any, obsolete() and docs/plan/old.md',
      'const note = "// eslint-disable-next-line fake @ts-ignore as any obsolete() docs/plan/false.md"',
      'const sample = `/* eslint-disable bogus */`',
      '// eslint-disable-next-line one, two -- reason',
      'const actual = 1 as any[]',
      '// @ts-ignore',
      'obsolete()',
      '// @ts-expect-error',
      'const wrong: number = null',
      '/* docs/superpowers/plans/gone.md */',
    ].join('\n'),
    'electron/b.mts': '/* eslint-disable one */\nconst s = "as any"\nconst r = /as any/',
    'scripts/read.mjs': 'obsolete() // eslint-disable-line one',
    'tests/ux/sample.mjs': 'describe("兼容旧版", () => { it.skip("legacy", () => {}) })\n// it("legacy", () => {})',
    'tests/fixtures/x.dat': Buffer.from([1, 0, 2]),
    'src/__fixtures__/a.txt': 'a',
    'docs/plan/old.md': 'design',
    'arbitrary.CTS.cts': 'const z = (1 as /* skipped */ any)',
  })
  const e = repo.audit().layerECodeBoilerplate
  assert.equal(e.eslintDisable.srcAndElectronTotal, 2)
  assert.equal(e.eslintDisable.srcAndElectronRawMatchCount, 4)
  assert.equal(e.eslintDisable.repoCodeTotal, 3)
  assert.deepEqual(e.eslintDisable.byRuleTop, [
    { rule: 'one', count: 3 },
    { rule: 'two', count: 1 },
  ])
  assert.equal(e.eslintDisable.eslintSuppressionsJson.totalSuppressions, 4)
  assert.equal(e.asAnyAndTsIgnore.total, 3)
  assert.deepEqual(
    e.asAnyAndTsIgnore.details.map(({ line, kind }) => [line, kind]),
    [
      [1, 'as any'],
      [7, 'as any'],
      [8, '@ts-ignore'],
    ],
  )
  assert.equal(e.asAnyAndTsIgnore.tsExpectErrorTotal, 1)
  assert.deepEqual(e.deprecatedStillCalled, [
    {
      file: 'src/a.ts',
      line: 2,
      symbol: 'obsolete',
      comment: '/** @deprecated use modern */',
      callCount: 2,
    },
  ])
  assert.equal(e.planDocCommentsInCode.total, 2)
  assert.equal(e.planDocCommentsInCode.byPlan[0].lastCommitDate, '2026-01-01')
  assert.equal(e.planDocCommentsInCode.byPlan[1].exists, false)
  assert.deepEqual(e.legacyBehaviorTestsAndFixtures, {
    fixtureFileCount: 2,
    fixtureTotalBytes: 4,
    legacyTitleCount: 2,
    byFileTop: [{ file: 'tests/ux/sample.mjs', count: 2 }],
  })
  assert.equal(e.lintWarnings.budget, 95)
  assert.ok(e.knipDeadCode.skipped)
})

test('固定种子部分洗牌与输入枚举次序无关，不改输入，抽样数量有界', () => {
  const paths = Array.from({ length: 80 }, (_, i) => String(i))
  const original = [...paths]
  const first = sampleTrackedFilesDeterministic(paths, 'abcd')
  assert.deepEqual(paths, original)
  assert.deepEqual(first, sampleTrackedFilesDeterministic(paths.reverse(), 'abcd'))
  assert.equal(new Set(first).size, 20)
  assert.notDeepEqual(first, sampleTrackedFilesDeterministic(paths, '1234'))
  assert.deepEqual(sampleTrackedFilesDeterministic(paths, 'abcd', 3), first.slice(0, 3))
  assert.deepEqual(sampleTrackedFilesDeterministic(['a'], 'abcd', 2), ['a'])
  assert.deepEqual(sampleTrackedFilesDeterministic(paths, 'abcd', 0), [])
  assert.throws(() => sampleTrackedFilesDeterministic(paths, 'abcd', -1))
})

test('CLI 在临时仓内隔离未跟踪与忽略项，按提交日算过期，stdout 与文件逐字节相等', (t) => {
  const repo = fixture(t)
  repo.commit({
    '.gitignore': 'ignored/**\n',
    'docs/plan/中 文\n文档.md': '旧',
    'src/a.ts': 'export const item = 1',
    ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => ['public/' + i + '.txt', String(i)])),
  })
  repo.commit({ 'docs/plan/b.md': '中' }, '2026-02-01T18:00:00+08:00')
  repo.commit({ 'docs/plan/c.md': '新', 'src/a.ts': 'export const item = 2' }, '2026-03-03T01:01:01+08:00')
  repo.write('ignored/secret.md', 'hidden')
  repo.write('docs/草稿.md', '`src/other.ts#gone`')
  repo.write('local.ts', 'const test = x as any')
  const out = path.join(repo.dir, 'report.json')
  const stdout = repo.run()
  assert.equal(repo.run('--out', out), '')
  assert.equal(fs.readFileSync(out, 'utf8'), stdout)
  assert.ok(stdout.endsWith('\n'))
  assert.ok(!stdout.includes(repo.dir) && !stdout.includes(fs.realpathSync(repo.dir)))
  assert.doesNotMatch(stdout, /\/Users\//)
  const result = JSON.parse(stdout)
  const { summary, layers, untrackedUnignored, randomSample20 } = result
  assert.equal(summary.headCommit, repo.git(['rev-parse', 'HEAD']).trim())
  assert.equal(summary.headCommitDate, '2026-03-03T01:01:01+08:00')
  assert.equal(summary.totalTrackedFiles, 29)
  assert.equal(summary.docsTrackedFiles, 3)
  assert.equal(summary.untrackedUnignoredCount, 2)
  assert.deepEqual(untrackedUnignored, ['docs/草稿.md', 'local.ts'])
  assert.equal(result.layerECodeBoilerplate.asAnyAndTsIgnore.total, 0)
  assert.equal(randomSample20.length, 20)
  assert.equal(new Set(randomSample20.map((row) => row.path)).size, 20)
  assert.deepEqual(JSON.parse(repo.run('--sample-count', '4')).randomSample20, randomSample20.slice(0, 4))
  assert.equal(
    Object.values(layers).reduce((n, row) => n + row.fileCount, 0),
    summary.totalTrackedFiles,
  )
  assert.equal(layers.D_SEARCHABLE_HISTORY.totalBytes, 9)
  assert.deepEqual(layers.D_SEARCHABLE_HISTORY.lastModified, {
    oldest: '2026-01-01',
    newest: '2026-03-03',
    median: '2026-02-01',
    staleOver30dCount: 1,
    staleOver60dCount: 1,
  })
  assert.equal(layers.F_OUT_OF_REPO.macCoordinatorSelfAudit.status, 'pending_mac_coordinator_self_audit')
  assert.equal(layers.F_OUT_OF_REPO.pr1924RecentRulingsCheck.samples.length, 20)
  assert.throws(() => repo.run('--out', path.join(repo.root, 'src/a.ts')))
  repo.write('src/a.ts', 'changed')
  assert.throws(repo.audit, /HEAD/)
})

test('工具报告接受前缀日志和两种 Knip 文件表示，按跟踪路径筛选并计算警告余量', () => {
  const root = os.tmpdir()
  const files = new Set(['src/a.ts', 'src/b.ts'])
  const report = parseToolJson(
    '[INFO] scanning {example}\n' +
      JSON.stringify({
        files: ['src/b.ts'],
        issues: [
          { file: 'src/b.ts', files: [{ name: 'b' }] },
          { file: 'src/a.ts', exports: [{ name: 'fn' }], duplicates: [[{}, {}]] },
          { file: 'ignored.ts', types: [{}] },
        ],
      }),
    false,
  )
  assert.deepEqual(knipStats(root, files, report), {
    files: 1,
    dependencies: 0,
    devDependencies: 0,
    exports: 1,
    types: 0,
    duplicates: 1,
    topFiles: [
      { file: 'src/a.ts', count: 2 },
      { file: 'src/b.ts', count: 1 },
    ],
  })
  const lint = parseToolJson(
    '[INFO]\n' +
      JSON.stringify([
        {
          filePath: path.join(root, 'src/a.ts'),
          errorCount: 1,
          warningCount: 1,
          messages: [
            { severity: 1, ruleId: 'warn' },
            { severity: 2, ruleId: 'error' },
          ],
        },
      ]),
    true,
  )
  assert.deepEqual(lintStats(root, files, lint, 95), {
    filesScanned: 1,
    errorCount: 1,
    warningCount: 1,
    budget: 95,
    headroom: 94,
    topFiles: [{ file: 'src/a.ts', count: 1 }],
    topRules: [{ rule: 'warn', count: 1 }],
  })
  assert.throws(() => lintStats(root, new Set(), lint, 95), /跟踪清单/)
})

test('合并阶段才创建的文件取合并日，原分支已有文件保留其实际提交日', (t) => {
  const repo = fixture(t)
  repo.commit({ 'README.md': 'start' })
  repo.git(['checkout', '-qb', 'topic'])
  repo.commit({ 'src/CLAUDE.md': 'topic' }, '2026-01-02T03:00:00Z')
  repo.git(['checkout', '-q', 'main'])
  repo.commit({ 'electron/CLAUDE.md': 'main' }, '2026-01-03T12:00:00+08:00')
  repo.git(['merge', '--no-commit', '--no-ff', '-q', 'topic'])
  repo.commit({ 'evals/CLAUDE.md': 'resolution' }, '2026-01-04T00:01:00Z')
  const { subdirClaudeMd } = repo.audit().layers.B_PATH_SCOPED
  assert.deepEqual(
    subdirClaudeMd.map((row) => [row.path, row.lastCommitDate]),
    [
      ['electron/CLAUDE.md', '2026-01-03'],
      ['evals/CLAUDE.md', '2026-01-04'],
      ['src/CLAUDE.md', '2026-01-02'],
    ],
  )
})

test('命令以仓库为根，正则、动态模板、外链和普通 Markdown 标题不产生死锚点', (t) => {
  const repo = fixture(t)
  repo.commit({
    'scripts/check-sample.mjs': [
      '// `node ./scripts/check-sample.mjs`',
      'const candidate = `${base}.tsx`',
      'const matcher = /["\']([^"\']+)["\']/',
      'const hit = /\\.test\\./.test(candidate)',
    ].join('\n'),
    'scripts/claude-hooks/ready.sh': 'node "$ROOT/scripts/check-sample.mjs"',
    'docs/README.md': '[jump](guide/start.md#hello) [external](https://example.invalid/docs/plan/x.md)',
    'docs/guide/start.md': '# hello',
  })
  const { layers } = repo.audit()
  assert.equal(layers.A_RESIDENT.deadAnchors.totalDeadAnchors, 0)
  assert.equal(layers.A_RESIDENT.inboundRefs.totalInboundEdges, 1)
  assert.equal(layers.C_LINKED_LIVING_DOCS.deadAnchors.totalDeadAnchors, 0)
})

test('输出片段中的本机目录也会被清理，保留类型断言证据', (t) => {
  const repo = fixture(t)
  const home = ['', 'Users', 'fixture', 'local.ts'].join('/')
  repo.commit({ 'src/local.ts': 'const value = ' + JSON.stringify([home, path.join(repo.root, 'name')]) + ' as any' })
  const text = repo.run()
  assert.doesNotMatch(text, /\/Users\//)
  assert.ok(!text.includes(repo.root))
  assert.match(JSON.parse(text).layerECodeBoilerplate.asAnyAndTsIgnore.details[0].snippet, /as any/)
})

test('只把实际交给子进程的 TS 模板当源码，普通文本和未执行的夹具不计入', (t) => {
  const repo = fixture(t)
  repo.commit({
    'tests/worker.test.ts': [
      'const runner = path.join(dir, "run.ts")',
      'const unused = path.join(dir, "unused.ts")',
      'fs.writeFileSync(unused, `const fake = x as any`)',
      'fs.writeFileSync(runner, `',
      '  import mod from ${JSON.stringify(moduleName)}',
      '  const text = "as any"',
      '  // has any, as any',
      '  const real = mod as any',
      '`)',
      'spawn(process.execPath, [tsx, runner])',
    ].join('\n'),
  })
  const result = repo.audit().layerECodeBoilerplate.asAnyAndTsIgnore
  assert.equal(result.total, 1)
  assert.equal(result.inGeneratedChildScripts, 1)
  assert.deepEqual(result.details, [
    { file: 'tests/worker.test.ts', line: 8, kind: 'as any', snippet: 'const real = mod as any' },
  ])
})
