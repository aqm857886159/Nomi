import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { collectClockDeltaNames, collectTestFiles, waitScanFiles, injectedDeadlineWaitLines, unownedLaneCleanupLines } from './check-test-waits.mjs'

test('injected product deadlines reject real clocks across unit test paths', () => {
  const withClock = 'vi.useFakeTimers();\nvi.useRealTimers();\n'
  assert.deepEqual([...injectedDeadlineWaitLines('trial(args, { pollTimeoutMs: 100 });', 'electron/other.test.ts')], [0])
  assert.deepEqual([...injectedDeadlineWaitLines('readTask({ queryBudgetMs: 50 });', 'src/other.spec.ts')], [0])
  assert.deepEqual([...injectedDeadlineWaitLines('function run(pollTimeoutMs = 5000) {}', 'tests/another.test.ts')], [0])
  assert.deepEqual([...injectedDeadlineWaitLines('deps.pollTimeoutMs = 5000;', 'tests/another.test.ts')], [0])
  assert.deepEqual([...injectedDeadlineWaitLines('trial(args, { pollTimeoutMs: 0 });', 'electron/other.test.ts')], [])
  assert.deepEqual([...injectedDeadlineWaitLines(`${withClock}trial(args, { pollTimeoutMs: 100 });`, 'electron/other.test.ts')], [])
  assert.deepEqual([...injectedDeadlineWaitLines('vi.useFakeTimers(); trial(args, { pollTimeoutMs: 100 });', 'electron/other.test.ts')], [0])
  assert.deepEqual([...injectedDeadlineWaitLines('trial(args, { pollTimeoutMs: 100 });', 'electron/model.ts')], [])
  assert.deepEqual([...injectedDeadlineWaitLines('const defaults = { pollTimeoutMs: 100 };', 'src/runner.ts')], [])
  // Sibling describe/it fake timers must not exempt an unrelated real-clock suite or test.
  const siblingDescribe = [
    'describe("real-clock suite", () => {',
    '  async function run(pollTimeoutMs = 5_000) { return pollTimeoutMs; }',
    '  it("slow", () => run(150));',
    '});',
    'describe("fake-clock suite", () => {',
    '  it("cap", () => { vi.useFakeTimers(); try {} finally { vi.useRealTimers(); } });',
    '});',
  ].join('\n')
  assert.deepEqual([...injectedDeadlineWaitLines(siblingDescribe, 'electron/async.test.ts')], [1])
  const siblingIt = [
    'describe("mixed suite", () => {',
    '  it("real-clock", () => trial(args, { pollTimeoutMs: 150 }));',
    '  it("fake-clock", () => { vi.useFakeTimers(); try {} finally { vi.useRealTimers(); } });',
    '});',
  ].join('\n')
  assert.deepEqual([...injectedDeadlineWaitLines(siblingIt, 'electron/mixed.test.ts')], [1])
  const scopedDescribe = [
    'describe("controlled suite", () => {',
    '  beforeEach(() => vi.useFakeTimers());',
    '  afterEach(() => vi.useRealTimers());',
    '  async function run(pollTimeoutMs = 2_000) { return pollTimeoutMs; }',
    '  it("slow", () => run(150));',
    '});',
  ].join('\n')
  assert.deepEqual([...injectedDeadlineWaitLines(scopedDescribe, 'electron/scoped.test.ts')], [])
})

test('lane cleanup rejects rm-first hooks and separate or unawaited close hooks', () => {
  const source = [
    't.after(() => rm(projectDir, { recursive: true, force: true }));',
    't.after(() => lane.close());',
    'afterEach(async () => { lane.close(); await rm(fixture.projectDir, { recursive: true }); });',
    't.after(async () => { await lane.close(); await rm(projectDir, { recursive: true }); });',
  ].join('\n')
  assert.deepEqual([...unownedLaneCleanupLines(source, 'tests/agent-runtime/laneFixture.mts')], [0, 2, 3])
})

test('lane cleanup recognizes aliases, multiline callbacks and bracket access', () => {
  const source = [
    "import { rm as remove } from 'node:fs/promises';",
    "import { afterEach as teardown } from 'node:test';",
    'const directory = fixture["projectDir"];',
    'const cleanup = () => remove(directory, { recursive: true });',
    'teardown(cleanup);',
    'function setup(ctx: TestContext) {',
    '  ctx["after"](',
    '    async () => { await fs.rm(projectDir, { recursive: true }); });',
    '}',
    'const projectDir = await mkdtemp("nomi-lane-");',
    'const alias = projectDir;',
    'afterEach(() => rm(alias));',
  ].join('\n')
  assert.deepEqual([...unownedLaneCleanupLines(source, 'tests/agent-runtime/helper.mts')], [3, 7, 11])
})

test('lane cleanup leaves owner-managed teardown, completed evidence and ordinary directories alone', () => {
  const source = [
    '// t.after(() => rm(projectDir));',
    'const example = "t.after(() => rm(projectDir))";',
    'fixture.after(() => lane.close());',
    'registerFixtureCleanup(t, async () => { await close(); await rm(projectDir); });',
    'cleanup.after(() => rm(projectDir));',
    'await rm(fixture.projectDir);',
    't.after(() => rm(snapshotDir));',
  ].join('\n')
  assert.equal(unownedLaneCleanupLines(source, 'tests/agent-runtime/helper.mts').size, 0)
  assert.equal(unownedLaneCleanupLines('t.after(() => rm(projectDir))', 'tests/ux/example.test.mjs').size, 0)
})

test('lane cleanup recognizes inferred test contexts instead of depending on the name t', () => {
  const source = 'test("example", async (context) => { context.after(() => rm(projectDir)); });'
  assert.deepEqual([...unownedLaneCleanupLines(source, 'tests/agent-runtime/example.test.mts')], [0])
})

test('discovers real walk/e2e/helper scripts and unit tests while skipping generated dependencies', () => {
  const root = makeTempDir('nomi-test-waits-')
  try {
    const included = ['tests/ux/a.walk.mjs', 'tests/ux/b.e2e.mjs', 'tests/ux/_read.mjs', 'tests/example.spec.ts', 'electron/example.test.ts', 'scripts/check.node-test.mjs']
    const excluded = ['tests/ux/notes.md', 'tests/node_modules/hidden.test.ts', 'tests/dist/generated.mjs', 'src/product.ts']
    for (const file of [...included, ...excluded]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      fs.writeFileSync(path.join(root, file), '')
    }
    execFileSync('git', ['init', '-q'], { cwd: root })
    execFileSync('git', ['add', ...included], { cwd: root })
    assert.deepEqual(collectTestFiles(root).map((file) => path.relative(root, file).replaceAll(path.sep, '/')).sort(), included.sort())
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a draft checks the edited or newly named tests, never the deleted path', () => {
  const root = makeTempDir('nomi-draft-test-waits-')
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root })
  const changed = () => waitScanFiles(root, true).files.map(file => path.basename(file)).sort()
  const at = file => path.join(root, 'src', file)
  fs.mkdirSync(path.join(root, 'src'))
  git('init', '-q')
  for (const name of ['stay.test.ts', 'old.test.ts', 'drop.test.ts', 'a.ts']) fs.writeFileSync(at(name), '// ' + name)
  git('add', 'src')
  git('commit', '-qm', 'initial')
  assert.deepEqual(changed(), ['drop.test.ts', 'old.test.ts', 'stay.test.ts']) // No base yet.
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  assert.deepEqual(changed(), [])
  fs.renameSync(at('old.test.ts'), at('另存 回执.test.ts'))
  fs.unlinkSync(at('drop.test.ts'))
  fs.writeFileSync(at('new.test.ts'), 'await vi.waitFor(done, { timeout: 500 })')
  fs.writeFileSync(at('a.ts'), 'export const a = 1')
  git('add', '-A')
  git('commit', '-qm', 'new and moved tests')
  assert.deepEqual(changed(), ['new.test.ts', '另存 回执.test.ts'])
  assert.deepEqual(waitScanFiles(root).files.map(file => path.basename(file)).sort(), ['new.test.ts', 'stay.test.ts', '另存 回执.test.ts'])
  // An untracked file at a deleted path must not turn a deletion into a scan.
  fs.writeFileSync(at('drop.test.ts'), '// untracked')
  assert.deepEqual(changed(), ['new.test.ts', '另存 回执.test.ts'])
  fs.writeFileSync(at('stay.test.ts'), 'await vi.waitFor(done)')
  git('add', 'src/stay.test.ts')
  git('commit', '-qm', 'edit an existing test')
  assert.deepEqual(changed(), ['new.test.ts', 'stay.test.ts', '另存 回执.test.ts'])
})

test('station waits reject all three incidents, aliases and arithmetic, but accept budget helpers', async () => {
  const { stationWaitHits } = await import('./check-test-waits.mjs')
  const source = [
    'await page.waitForFunction(() => ready, null, { timeout: 180_000 })',
    'await approval.toBeVisible({ timeout: 15_000 })',
    'await button.click({ timeout: 30_000 })',
    'const limit = 30 * 1000; await expect.poll(sample, { timeout: limit }).toBe(true)',
    'await page.waitForFunction(sample, null, { timeout: stationTimeout(budget) })',
    'await approval.toBeVisible({ timeout: 4999 })',
    '// await approval.toBeVisible({ timeout: 9000 })',
  ].join('\n')
  assert.deepEqual(stationWaitHits(source, 'tests/ux/example.walk.mjs').map(h => h.line), [1, 2, 3, 4])
  assert.deepEqual(stationWaitHits(source, 'src/example.ts'), [])
})


test('vi.waitFor with a literal timeout is caught only in electron/src tests', async () => {
  const { viWaitForLiteralTimeoutLines } = await import('./check-test-waits.mjs')
  const source = [
    "await vi.waitFor(() => ok(), { timeout: 3000 })",
    "await vi.waitFor(() => ok())",
    "await vi.waitFor(() => ok(), { interval: 5 })",
    "// await vi.waitFor(() => ok(), { timeout: 3000 })",
    "await vi.waitFor(() => ok(),\n  { timeout: 2 * 1000 })",
  ].join('\n')
  assert.deepEqual(viWaitForLiteralTimeoutLines(source, 'electron/x/a.test.ts'), [1, 5])
  assert.deepEqual(viWaitForLiteralTimeoutLines(source, 'src/a.test.tsx'), [1, 5])
  assert.deepEqual(viWaitForLiteralTimeoutLines(source, 'tests/a.test.ts'), [])
  assert.deepEqual(viWaitForLiteralTimeoutLines(source, 'electron/a.ts'), [])
})

test('timings collected into an array count as clock deltas; results beside a timer do not', () => {
  const names = source => [...collectClockDeltaNames(source)].sort()
  // 2026-12-27 真漏过去的那一条：量 24 次、排好序、拿第 6 个去比 5 毫秒。
  assert.deepEqual(names(`const spent = Array.from({ length: 24 }, () => {
    const from = performance.now()
    expect(run().length).toBeGreaterThan(0)
    return performance.now() - from
  }).sort((a, b) => a - b)`), ['spent'])
  assert.deepEqual(names('const times = starts.map(start => Date.now() - start)'), ['times'])
  assert.deepEqual(names(`const rows = inputs.map(input => {
    const elapsed = performance.now() - began
    console.info(elapsed)
    return parse(input)
  })`), ['elapsed'])
  assert.deepEqual(names('const past = [1, 2].map(day => new Date(Date.now() - day))'), [])
})
