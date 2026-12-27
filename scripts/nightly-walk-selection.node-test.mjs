import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import { load } from 'js-yaml'
import { loadNightlyExclusions, namedWalksForBatch, NIGHTLY_WALK_BATCH_COUNT, nightlyWalkBatchIds, nightlyWalkInventory, selectNightlyWalks, walksForBatch } from './nightly-walk-selection.mjs'
import { expectedBatches } from './nightly-walk-summary.mjs'
import { ESLint } from 'eslint'
import { walkEvidenceArgs, walkEvidenceDir } from '../tests/ux/_walkEvidence.mjs'
import { readApprovedBoardHtml } from '../tests/ux/_boardAnchorAssert.mjs'
import { gitPaths } from './lib/gitPaths.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('nightly exclusions are a reviewed B-category data registry', () => {
  const source = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/ux/nightly-ci-exclusions.json'), 'utf8'))
  assert.equal(source.version, 1)
  assert.ok(source.exclusions.length > 0)
  const paths = source.exclusions.map((entry) => entry.path)
  assert.equal(new Set(paths).size, paths.length)
  for (const entry of source.exclusions) {
    assert.equal(entry.category, 'B')
    assert.match(entry.path, /^tests\/ux\/.*\.(walk|e2e)\.mjs$/)
    assert.ok(fs.existsSync(path.join(repoRoot, entry.path)), entry.path)
    assert.ok(entry.reason.length > 10, entry.path)
    assert.ok(['manual-by-hand', 'release-checklist'].includes(entry.owner), `${entry.path} 要写清归谁跑`)
  }
  const releaseOwned = source.exclusions.filter((entry) => entry.owner === 'release-checklist').map((entry) => entry.path).sort()
  assert.deepEqual(releaseOwned, ['tests/ux/browser-extract-real.rehearsal.walk.mjs', 'tests/ux/real-media-import.walk.mjs', 'tests/ux/release-core-compare.rehearsal.walk.mjs', 'tests/ux/video-depth-real-task.walk.mjs'], '发版清单名下恰好这四条；加条目要在这里同提交点名')
})

test('nightly selection removes only registered exclusions and paid walks', () => {
  const excluded = [...loadNightlyExclusions().keys()]
  const files = [
    'tests/ux/z.walk.mjs',
    'tests/ux/agent-askback-real-model.walk.mjs',
    'tests/ux/paid.paid.mjs',
    'tests/ux/a.walk.mjs',
  ]
  assert.deepEqual(selectNightlyWalks(files), ['tests/ux/a.walk.mjs', 'tests/ux/z.walk.mjs'])
  assert.ok(excluded.includes('tests/ux/agent-askback-real-model.walk.mjs'))
})

test('the repository nightly inventory is reduced exactly by the B registry', () => {
  const source = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/ux/nightly-ci-exclusions.json'), 'utf8'))
  const files = fs.readdirSync(path.join(repoRoot, 'tests/ux'))
    .map((file) => `tests/ux/${file}`)
  const allWalks = files.filter((file) => /\.(walk|e2e)\.mjs$/.test(file))
  const selected = selectNightlyWalks(files)
  assert.equal(selected.length, allWalks.length - source.exclusions.length)
  assert.equal(new Set(selected).size, selected.length)
})

test('夜跑清单就是工作流跑的那份：CLI 输出 = nightlyWalkInventory()', () => {
  const cli = execFileSync(process.execPath, [path.join(repoRoot, 'scripts/nightly-walk-selection.mjs'), 'tests/ux'], { cwd: repoRoot, encoding: 'utf8' })
  assert.deepEqual(cli.trim().split('\n'), nightlyWalkInventory())
})

test('真素材演练不在夜跑清单里（CI 上永远没有创作者的素材，归发版清单）', () => {
  const inventory = nightlyWalkInventory()
  for (const walk of ['tests/ux/browser-extract-real.rehearsal.walk.mjs', 'tests/ux/real-media-import.walk.mjs']) assert.ok(!inventory.includes(walk), walk)
})

test('walk evidence defaults to a fresh external directory and preserves explicit overrides', (t) => {
  const first = walkEvidenceDir({ argv: [] })
  const second = walkEvidenceDir({ argv: [] })
  t.after(() => [first, second].forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })))
  assert.notEqual(first, second)
  for (const dir of [first, second]) {
    assert.equal(path.dirname(dir), fs.realpathSync(os.tmpdir()))
    assert.match(path.basename(dir), /^nomi-walk-/)
    assert.ok(fs.statSync(dir).isDirectory())
  }
  const checkout = path.join(first, 'checkout')
  const configured = path.join(first, 'from-env')
  const explicit = path.join(second, 'from-cli')
  assert.equal(walkEvidenceDir({ argv: [], configured, checkouts: [checkout] }), configured)
  assert.equal(walkEvidenceDir({ argv: ['--out', explicit], configured, checkouts: [checkout] }), explicit)
  assert.ok(fs.statSync(explicit).isDirectory())
  for (const out of [checkout, path.join(checkout, 'screenshots')]) {
    assert.throws(() => walkEvidenceDir({ argv: ['--out', out], checkouts: [checkout] }), /outside the checkout/)
  }
  assert.equal(fs.existsSync(checkout), false)
  // 两种写法都收（util.parseArgs）；给多次以最后一个为准，和驱动 parseDriverArgs 一致；走查自己的其它参数不挡路。
  const inline = path.join(second, 'inline')
  assert.equal(walkEvidenceDir({ argv: [`--out=${inline}`], configured }), inline)
  assert.equal(walkEvidenceDir({ argv: ['--out', explicit, ...walkEvidenceArgs(inline)] }), inline)
  assert.equal(walkEvidenceDir({ argv: ['--nightly', '--timeout-ms', '120000', '--only', 'a.paid.mjs,b.paid.mjs', '--out', explicit], configured }), explicit)
  // 给了 --out 却没给目录：停下，不悄悄落到临时区或 configured。
  for (const argv of [['--out'], ['--out='], ['--out', '--modes'], ['--modes', 'guard', '--out']]) {
    assert.throws(() => walkEvidenceDir({ argv, configured }), /requires a directory/, JSON.stringify(argv))
  }
  assert.throws(() => walkEvidenceDir({ argv: ['--out', 'relative'], absolute: true }), /absolute directory/)
  assert.throws(() => walkEvidenceDir({ argv: ['--out=relative'], absolute: true }), /absolute directory/)
})

test('walk evidence survives process exit while scratch storage is reclaimed', (t) => {
  const script = `
    import { walkEvidenceDir } from './tests/ux/_walkEvidence.mjs'
    import { makeTempDir } from './scripts/_test-temp.mjs'
    console.log(JSON.stringify({ evidence: walkEvidenceDir(), scratch: makeTempDir('nomi-walk-scratch-') }))
  `
  const { evidence, scratch } = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: repoRoot, encoding: 'utf8' }))
  t.after(() => fs.rmSync(evidence, { recursive: true, force: true }))
  assert.ok(fs.statSync(evidence).isDirectory())
  assert.equal(fs.existsSync(scratch), false)
})

// ---- 夜跑选中的走查自己不许去拿用户真实资料（2026-10-24，夜跑 run 40035294026；N-nightly 第 2 轮并入）----
// 同一条走查在作者本机读真实资料、夜跑机器上读不到：本机绿、夜跑红，而且本机那一遍碰了用户的东西。
// 判据只看代码里真正的调用（注释、字符串里写一句跑法不算）：
//   · 不调真实资料 owner（tests/ux/_realProfile.mjs）读 / 拷 / 删真实资料的那几个口；
//   · prepareIsolation 必须显式 `requireCatalog: false`（缺省就是去拷真实模型目录）；
//   · 不许 launchNomiApp({ isolate: false })（= 用户真实 profile）。
// 确实要真实资料的走查登记进 tests/ux/nightly-ci-exclusions.json（写明去处），或改成 .paid.mjs。
// 已知限制：只认走查文件里亲手写的调用；经辅助模块间接拿的，靠辅助模块自己的隔离（evals/lib/isoApp.mjs、tests/ux/_paidRun.mjs）。

/** _realProfile.mjs 里会读、拷或删用户真实资料的导出。 */
const REAL_DATA_DOORS = ['realNomiProfile', 'readRealCatalog', 'seedRealCredentials', 'seedRealCredentialStore', 'seedRealModels', 'realProfileFingerprint', 'removeRealCredentials']
/** _realProfile.mjs 里不碰资料的导出：常量，和「真 Nomi 在不在跑」的进程探测。 */
const REAL_PROFILE_NO_DATA = ['REAL_PROFILE_ENV', 'REAL_CATALOG_FILE', 'REAL_CREDENTIAL_MARKER', 'realNomiIsRunning', 'realNomiProcessesAlive']

function exportedNames(text, fileName) {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const names = []
  for (const statement of source.statements) {
    const exported = ts.canHaveModifiers(statement) && (ts.getModifiers(statement) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    if (exported && (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) names.push(statement.name.text)
    if (exported && ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) if (ts.isIdentifier(declaration.name)) names.push(declaration.name.text)
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) names.push(element.name.text)
    }
  }
  return names
}

function hasFalseProperty(node, name, source) {
  return Boolean(node && ts.isObjectLiteralExpression(node) && node.properties.some((property) =>
    ts.isPropertyAssignment(property) && property.name.getText(source) === name && property.initializer.kind === ts.SyntaxKind.FalseKeyword))
}

/** 一份走查里亲手写的「去拿真实资料」的调用。 */
function realDataCalls(text, fileName = 'walk.mjs') {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const calls = []
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : null
      if (callee && REAL_DATA_DOORS.includes(callee)) calls.push({ line: lineOf(node), detail: `${callee}()` })
      if (callee === 'prepareIsolation' && !hasFalseProperty(node.arguments[1], 'requireCatalog', source)) calls.push({ line: lineOf(node), detail: 'prepareIsolation() 没写 requireCatalog: false（缺省就是要真实目录）' })
      if (callee === 'launchNomiApp' && hasFalseProperty(node.arguments[0], 'isolate', source)) calls.push({ line: lineOf(node), detail: 'launchNomiApp({ isolate: false })（= 用户真实 profile）' })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return calls
}

function nightlyRealDataViolations(root) {
  return nightlyWalkInventory({ root }).flatMap((file) => realDataCalls(fs.readFileSync(path.join(root, file), 'utf8'), file)
    .map(({ line, detail }) => `${file}:${line} ${detail}`))
}

test('夜跑选中的走查自己不去拿用户真实资料（要真实资料就登记进 nightly-ci-exclusions.json 或改成 .paid.mjs）', () => {
  assert.deepEqual(nightlyRealDataViolations(repoRoot), [])
})

test('_realProfile.mjs 的每个导出都归了类：拿真实资料的口，或不碰资料的常量 / 进程探测——新加的导出不归类就红', () => {
  const file = path.join(repoRoot, 'tests/ux/_realProfile.mjs')
  assert.deepEqual(exportedNames(fs.readFileSync(file, 'utf8'), file).sort(), [...REAL_DATA_DOORS, ...REAL_PROFILE_NO_DATA].sort())
})

test('夜跑走查自己去拿真实资料的几种写法都认得出；注释与字符串不算', () => {
  const details = (code) => realDataCalls(code).map((entry) => entry.detail)
  assert.deepEqual(details('seedRealCredentials({ settingsDir, userDataDir })'), ['seedRealCredentials()'])
  assert.deepEqual(details('if (fs.existsSync(realNomiProfile().catalogPath)) x()'), ['realNomiProfile()'])
  assert.deepEqual(details('profileTools.readRealCatalog()'), ['readRealCatalog()'])
  assert.equal(details('const iso = prepareIsolation(dir)').length, 1, '缺省 requireCatalog 就是要真实目录')
  assert.equal(details('const iso = prepareIsolation(dir, { requireCatalog: true })').length, 1)
  assert.deepEqual(details('const iso = prepareIsolation(dir, { requireCatalog: false })'), [])
  assert.equal(details("await launchNomiApp({ name: 'x', isolate: false })").length, 1)
  assert.deepEqual(details("await launchNomiApp({ name: 'x' })"), [])
  assert.deepEqual(details('// seedRealCredentials({ settingsDir })\nconst s = "realNomiProfile()"'), [])
})

test('夜跑清单里的走查碰真实资料就红；登记进排除表（写明去处）或改成 .paid.mjs 就不在夜跑里、不红', (t) => {
  const root = makeTempDir('nomi-walk-real-data-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text) }
  const realDataWalk = "import { seedRealCredentials } from './_realProfile.mjs'\nseedRealCredentials({ settingsDir: 's', userDataDir: 'u' })\n"
  write('tests/ux/hermetic.walk.mjs', 'const iso = prepareIsolation(dir, { requireCatalog: false })\n')
  write('tests/ux/real.walk.mjs', realDataWalk)
  write('tests/ux/registered.walk.mjs', realDataWalk)
  write('tests/ux/spend.paid.mjs', realDataWalk)
  write('tests/ux/nightly-ci-exclusions.json', JSON.stringify({ version: 1, exclusions: [{ path: 'tests/ux/registered.walk.mjs', category: 'B', reason: 'requires the real profile; run by hand' }] }))
  assert.deepEqual(nightlyRealDataViolations(root), ['tests/ux/real.walk.mjs:2 seedRealCredentials()'])
})

// ── 证据目录只有一个主人：tests/ux/_walkEvidence.mjs（eslint.config.mjs 的 walk-evidence-flag 拦） ──
const evidenceLint = new ESLint({ cwd: repoRoot, overrideConfigFile: path.join(repoRoot, 'eslint.config.mjs') })
const evidenceFlagHits = async (code, filePath = 'tests/ux/probe.walk.mjs') => (await evidenceLint.lintText(code, { filePath: path.join(repoRoot, filePath) }))[0]
  .messages.filter((message) => message.ruleId === 'walk-evidence-flag/no-restricted-syntax').map((message) => message.line)

test('走查自己读或手写 --out 就红：迁移前那 9 处的写法、转交时手写参数名都认得出', async () => {
  // 旧案：agent-errorbar-failure-table 迁移前（12-16 夜跑无参即红，run 49820308325）。
  const errorbar = "const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []))\n"
    + "assert.ok(args.out && path.isAbsolute(args.out), 'needs an absolute dir')\nconst out = args.out\n"
  assert.deepEqual(await evidenceFlagHits(errorbar), [2, 2, 3])
  const red = [
    "const options = parseDriverArgs(['--vendor', 'fake-apimart', ...process.argv.slice(2)])\nconst out = options.out",
    "const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i < 0 ? fallback : process.argv[i + 1] }\nconst o = arg('--out', '/tmp/x')",
    "const argValues = (flag) => process.argv.filter((a, i) => process.argv[i - 1] === flag)\nconst o = argValues('--out')[0]",
    "const argv = process.argv.slice(2)\nconst option = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)\nconst o = option('out')",
    "const i = process.argv.indexOf('--out')",
    "const v = process.argv.find((a) => a.startsWith('--out='))",
    "const v = process.argv.find((a) => /^--out=(.+)$/.test(a))",
    "const { values } = parseArgs({ options: { out: { type: 'string' } }, strict: false })",
    "const { out } = options",
    "await ui('up', '--locale', locale, '--out', out)",
    "spawnSync(process.execPath, [script, `--out=${dir}`])",
  ]
  for (const code of red) assert.notDeepEqual(await evidenceFlagHits(code), [], code)
  // 辅助文件同样管（夜跑的付费演练批跑也在这一层）。
  assert.notDeepEqual(await evidenceFlagHits("const outDir = option('--out', 'x')", 'tests/ux/_probeHelper.mjs'), [])
})

test('从主人拿、用 walkEvidenceArgs 转交、别的意思的 out、注释和用法说明不红；主人文件与登记的性能仪器放行', async () => {
  const green = [
    "const out = walkEvidenceDir()\nawait ui('up', '--locale', locale, ...walkEvidenceArgs(out))\nconst options = parseDriverArgs(['--vendor', 'fake-apimart', ...process.argv.slice(2), ...walkEvidenceArgs(out)])\nuse(options.locale)",
    "await canvasZoomStep(win, 'out')\nconst x0 = (edge === 'left' ? now.in : now.out) * pxPerSecond\nif (full.out.length) fail()",
    "// node tests/ux/probe.walk.mjs [--out <dir>]\nconst usage = 'node tests/ux/probe.walk.mjs [--out <dir>]'",
  ]
  for (const code of green) assert.deepEqual(await evidenceFlagHits(code), [], code)
  assert.deepEqual(await evidenceFlagHits("export const walkEvidenceArgs = (dir) => ['--out', dir]", 'tests/ux/_walkEvidence.mjs'), [])
  // 性能仪器的 --out 是测量协议的结果文件：由 tests/perf/scenarios 里 node-json-bench 的 --instrument 算出来放行，不手写名单。
  const instruments = fs.readdirSync(path.join(repoRoot, 'tests/perf/scenarios')).filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/perf/scenarios', name), 'utf8')))
    .filter(({ script, args = [] }) => script === 'tests/perf/node-json-bench.mjs' && args.includes('--instrument'))
    .map(({ args }) => args[args.indexOf('--instrument') + 1]).filter((file) => file.endsWith('.walk.mjs'))
  assert.ok(instruments.length > 0, '场景登记里该有走查形态的性能仪器')
  for (const file of instruments) assert.deepEqual(await evidenceFlagHits("const perfFile = process.argv[process.argv.indexOf('--out') + 1]", file), [], file)
})

// ── 走查的截图和报告只放 walkEvidenceDir() 给的目录（eslint.config.mjs 的 walk-evidence-dir 拦） ──
const evidenceDirHits = async (code, filePath = 'tests/ux/probe.walk.mjs') => (await evidenceLint.lintText(code, { filePath: path.join(repoRoot, filePath) }))[0]
  .messages.filter((message) => message.ruleId === 'walk-evidence-dir/no-restricted-syntax').map((message) => message.line)

test('证据放系统临时区固定名、检出目录的隐藏目录、退出就删的临时目录就红：12-17 迁移前三类的原样写法都认得出', async () => {
  // 旧案（12-17 修前对照，故意弄红后收图）：甲 shot-cut-empty-states 收不到图；乙 library-language-switcher 弄脏检出目录；丙 focus-indication 一张不剩。
  const red = [
    // 甲：系统临时区固定名
    "const shot = (name) => path.join(os.tmpdir(), `nomi-shot-cut-${name}.png`)",
    "const shotsDir = path.join(tmpdir(), 'nomi-x')",
    // 资料目录放系统临时区固定名也红（用 makeTempDir）：两次并跑互相踩，被杀了没人收
    "const iso = prepareIsolation(path.join(os.tmpdir(), 'nomi-mu-A'), { requireCatalog: false })",
    // 乙：检出目录里的 .tmp/ 和隐藏目录
    "const shotsDir = path.join(repoRoot, '.library-lang-walk')",
    "const outDir = process.env.NARROW_ROW_WALK_OUT || path.join(repoRoot, '.tmp', 'storyboard-narrow-row')",
    "const output = path.resolve('.tmp/toast-policy-evidence')",
    "const outDir = path.join(repoRoot, '.project-asset-healthcheck-lab')",
    "const failShotDir = path.join(repoRoot, '.tmp/walk-fail')",
    "await win.screenshot({ path: '.tmp/x.png' })",
    "await page.screenshot({ path: path.join(tempRoot, 'baseline-fail.png') })",
    // 丙：makeTempDir 本身或它下面的子目录（进程一退就删）
    "const shotsDir = assertOutsideRepo(makeTempDir('nomi-plangate-evidence-'))",
    "const shotsDir = process.env.EVIDENCE_DIR ? assertOutsideRepo(process.env.EVIDENCE_DIR) : makeTempDir('x-')",
    "const shotsDir = path.join(tempRoot, 'shots')",
    "process.env.EVIDENCE_DIR = makeTempDir('nomi-x-')",
    "process.env.EVIDENCE_DIR ??= path.join(tempRoot, 'feel')",
    "process.env.NOMI_WALK_OUT = tempRoot",
    "const shotDir = process.env.NOMI_WALK_SHOT_DIR || base",
  ]
  for (const code of red) assert.notDeepEqual(await evidenceDirHits(code), [], code)
})

test('从 walkEvidenceDir 拿证据、资料用 makeTempDir、拼出来的是文件、点名进仓库留档目录不红', async () => {
  const green = [
    "const shotsDir = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR, checkouts: [repoRoot] })\nprocess.env.EVIDENCE_DIR = shotsDir",
    "const tempRoot = makeTempDir('nomi-x-')\nconst settingsDir = path.join(tempRoot, 'settings')\nconst iso = prepareIsolation(makeTempDir('nomi-mu-A-'), { requireCatalog: false })",
    // 夹具图、导出包是文件，不是证据目录
    "const out = path.join(tmpDir, `sheet-${c.name}.png`)\nconst out2 = path.join(root, 'still.png')",
    // 点名写进 tests/ux/shots（整目录忽略，夜跑红了按它收图）这条不管；docs/ 见下一条
    "const shotsDir = path.join(repoRoot, 'tests/ux/shots/diagnostics-bundle')",
    "const shotDir = process.env.NOMI_WALK_SHOT_DIR || walkEvidenceDir()",
  ]
  for (const code of green) assert.deepEqual(await evidenceDirHits(code), [], code)
  // 只管走查：辅助文件和别处的临时目录不在这条里。
  assert.deepEqual(await evidenceDirHits("const shotsDir = path.join(os.tmpdir(), 'x')", 'tests/ux/_probeHelper.mjs'), [])
})

test('走查默认往 docs/ 写就红：12-17 第二轮迁移前的原样写法都认得出', async () => {
  // 旧案：12-17 迁移前 40 多条走查默认往 docs/evidence、docs/plan、mockups、看板目录写，每跑一次检出目录多一堆没人跟踪的图，
  // 红了也收不到（收图不看 docs/）。下面是当时各种写法的原样片段（只换了个别变量名前后文）。
  const red = [
    "const shotsDir = path.join(repoRoot, 'docs/evidence/2026-11-01-feedback-delivery/walk')",
    "const out = path.resolve('docs/design/verification/2026-09-09-skill-ui-b')",
    "const outDir = path.join(root, 'docs/evidence/2026-10-10-group-header', caseName)",
    "const outDir = path.join(repoRoot, `docs/design/mockups/2026-08-20-grid-split-freeze/${GRID}x${GRID}`)",
    // 环境变量给了用它、没给落 docs/：默认落点就是 docs/
    "const output = path.resolve(root, process.env.NOMI_WALK_OUT || 'docs/evidence/2026-11-24-t6a-model-settings')",
    "const evidence = process.env.RUN_RETRIEVAL_RECOVERY_OUT || path.join(repoRoot, 'docs/evidence/2026-10-31-run-retrieval-recovery')",
    "const out = process.env.EVIDENCE_DIR\n  ? path.join(process.env.EVIDENCE_DIR, 't5-onboarding-s6')\n  : path.join(repoRoot, 'docs/evidence/2026-11-24-t5-onboarding-s6')",
    // 看板落点（12-17 第一轮按文件名放行过，第二轮核出没人读，不留例外）
    "const outDir = process.env.NOMI_WALK_OUT || path.join(repoRoot, 'docs/design/boards/2026-12-05/implemented')",
    "await walkDesignLabScreen({ screen: 'retired-models', outDir: process.env.NOMI_WALK_OUT ?? path.join(REPO_ROOT, 'docs/design/boards/2026-12-05/preview') })",
    // 截图、写文件、建目录、复制的目的地直接写 docs/
    "await win.screenshot({ path: 'docs/evidence/x/zh.png' })",
    "fs.mkdirSync('docs/evidence/x', { recursive: true })",
    "fs.writeFileSync(path.join(repoRoot, 'docs/evidence/x', 'calls.json'), text)",
    "fs.copyFileSync(file, path.join('../../docs/evidence/x', path.basename(file)))",
  ]
  for (const code of red) assert.notDeepEqual(await evidenceDirHits(code), [], code)
  // 走查顺着 import 用到的辅助文件也一样：辅助里写死 docs/ 落点，调它的走查就往 docs/ 写（12-17 前 5 个辅助就是这样）。
  for (const [file, code] of [
    ['tests/ux/_agentImageInputScore.mjs', "export const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-10-27-vision-capability-declared')"],
    ['tests/ux/_agentShotScopeSteps.mjs', "export const SHOT_SCOPE_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-10-27-shot-scope-undecided')"],
    ['tests/ux/_browserExtractSteps.mjs', "export const EXTRACT_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-10-27-browser-extract-grant')"],
    ['tests/ux/_lookAtCanvasSelectionSteps.mjs', "export const SELECTION_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-10-22-look-at-canvas-selection-truncation/paid')"],
    ['tests/ux/agent-prompt-language-judge.mjs', "export const PROMPT_LANGUAGE_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-12-13-agent-prompt-language')"],
  ]) assert.notDeepEqual(await evidenceDirHits(code, file), [], file)
})

test('读 docs/ 下的资料、点名 --out 刷新留档、付费脚本和手动出图脚本的留档目录不红', async () => {
  const green = [
    "import intent from '../../docs/design/mockups/contracts/2026-09-25-agent-panel-tidy-task-center.intent.mjs'",
    "const red = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/evidence/2026-12-01-anchor/red.json'), 'utf8'))",
    "const boardPreviewDir = path.join(repoRoot, 'docs/design/boards/2026-11-07-onboarding/preview')",
    "const AUDIT = 'docs/audit'\nfs.copyFileSync(path.join(repoRoot, AUDIT, source), file)",
    "fs.copyFileSync(path.join(repoRoot, 'docs/design/covers/anchors/anchor-1.png'), fixtureImage)",
    "await run.win.goto(`${base}/docs/design/verification/2026-09-09-skill-library/specimen.html`)",
    // 要刷新留档的人在命令行点名：node tests/ux/x.walk.mjs --out docs/…
    "const outDir = walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT })",
  ]
  for (const code of green) assert.deepEqual(await evidenceDirHits(code), [], code)
  const docsWrite = "const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/x/paid')\nfs.writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), text)"
  // 付费脚本、走查没用到的手动出图脚本：留档进仓库是它们的本职，不归这条管。
  for (const file of ['tests/ux/agent-image-input-real.paid.mjs', 'tests/ux/b5-density-component-evidence.mjs']) assert.deepEqual(await evidenceDirHits(docsWrite, file), [], file)
})

/** 源码里把 tests/ux/shots/<dir> 当落点的地方：字符串里含 shots/<dir>，或参数里 'shots' 后面紧跟 '<dir>'（注释不算）。 */
function shotsDirTargets(source, dirs, fileName = 'probe.mjs') {
  const hits = []
  const visit = (node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateLiteralLikeNode?.(node)) && dirs.some((dir) => node.text.includes(`shots/${dir}`))) hits.push(node.text)
    if (ts.isCallExpression(node)) {
      node.arguments.forEach((arg, index) => {
        const next = node.arguments[index + 1]
        if (ts.isStringLiteral(arg) && arg.text === 'shots' && next && ts.isStringLiteral(next) && dirs.includes(next.text)) hits.push(`shots/${next.text}`)
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true))
  return hits
}

test('tests/ux/shots 里还跟踪着的图，没有走查或辅助默认往它的目录写：跟踪的那张只在人手动 --out 时刷新', () => {
  // 旧案：12-17 前 attention-sound 默认写 tests/ux/shots/attention-sound（覆盖方案文档引用的那张），
  // agent-ui-exception-states-runtime 跑完把截图复制进 shots/agent-exception-states-runtime（跟踪着、没人引用）。
  assert.deepEqual(shotsDirTargets("const shots = path.join(repoRoot, 'tests/ux/shots/attention-sound')", ['attention-sound']), ['tests/ux/shots/attention-sound'])
  assert.deepEqual(shotsDirTargets("const SHOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shots', 'agent-exception-states-runtime')", ['agent-exception-states-runtime']), ['shots/agent-exception-states-runtime'])
  // 正例：注释里写手动刷新的命令、同名的走查名字不算。
  assert.deepEqual(shotsDirTargets("// 要刷新就加 --out tests/ux/shots/attention-sound\nawait launchNomiApp({ name: 'attention-sound' })", ['attention-sound']), [])
  // 真源：git 里跟踪的 tests/ux/shots 目录，对 tests/ux 下每个脚本算一遍。
  const tracked = gitPaths(['ls-files', 'tests/ux/shots'], { cwd: repoRoot })
  const dirs = [...new Set(tracked.map((file) => file.split('/')[3]))]
  assert.ok(dirs.length > 0, 'tests/ux/shots 里该还有方案文档引用的留档')
  const sources = gitPaths(['ls-files', 'tests/ux/*.mjs', 'tests/ux/**/*.mjs'], { cwd: repoRoot })
  const offenders = sources.flatMap((file) => shotsDirTargets(fs.readFileSync(path.join(repoRoot, file), 'utf8'), dirs, file).map((hit) => `${file}: ${hit}`))
  assert.deepEqual(offenders, [])
})

test('性能量具形态的走查从 walkEvidenceDir 拿证据时不读命令行：--out 是量具的结果文件', async () => {
  // 12-17 迁移时 send-cost-estimate.rehearsal 先写成 walkEvidenceDir()，量具传 --out <结果.json> 会被建成目录。
  const instruments = fs.readdirSync(path.join(repoRoot, 'tests/perf/scenarios')).filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/perf/scenarios', name), 'utf8')))
    .filter(({ script, args = [] }) => script === 'tests/perf/node-json-bench.mjs' && args.includes('--instrument'))
    .map(({ args }) => args[args.indexOf('--instrument') + 1]).filter((file) => file.endsWith('.walk.mjs'))
  assert.ok(instruments.length > 0, '场景登记里该有走查形态的性能仪器')
  for (const file of instruments) {
    assert.notDeepEqual(await evidenceDirHits('const output = walkEvidenceDir()', file), [], file)
    assert.deepEqual(await evidenceDirHits('const output = walkEvidenceDir({ argv: [] })', file), [], file)
  }
  // 普通走查照常读 --out。
  assert.deepEqual(await evidenceDirHits('const output = walkEvidenceDir()'), [])
})

// ── 夜跑分批：批次数只有一处，而且要跑得完 ──
// 2026-11-21 之前批次数写死 4，分散在工作流的列表、工作流里的取模、汇总脚本的取模三处。
// 11-20 那晚（run 44730628678）：四批各 103 条，实测单条平均 50–89 秒，作业上限 90 分钟——
// 两批只跑到 59 条就被取消，应跑 414 条里 91 条当晚没有结果，这样已连续多晚。
const nightlyWorkflow = () => load(fs.readFileSync(path.join(repoRoot, '.github/workflows/nightly-walkthroughs.yml'), 'utf8'))

test('每条走查恰好落在一批里；不是批号的输入当场报错，不悄悄给空清单', () => {
  const inventory = nightlyWalkInventory()
  const batches = nightlyWalkBatchIds().map((batch) => walksForBatch(inventory, batch))
  assert.deepEqual(batches.flat().sort(), [...inventory].sort())
  assert.equal(new Set(batches.flat()).size, inventory.length)
  for (const bad of [String(NIGHTLY_WALK_BATCH_COUNT), '-1', 'packaged-mac', '', '1.5']) assert.throws(() => walksForBatch(inventory, bad), /夜跑批号只有/, bad)
})

test('工作流的批次列表、它跑的清单、汇总脚本的应跑清单，都出自同一处', () => {
  const walks = nightlyWorkflow().jobs.walks
  const scheduled = JSON.parse(walks.strategy.matrix.batch.match(/\|\| '(\[[^\]]*\])'\) \}\}$/)[1])
  assert.deepEqual(scheduled.map(String), nightlyWalkBatchIds(), '工作流的批次列表要和 NIGHTLY_WALK_BATCH_COUNT 一致')
  const run = walks.steps.find((step) => step.name === 'Run non-paid walkthrough batch').run
  assert.match(run, /nightly-walk-selection\.mjs tests\/ux --batch "\$BATCH"/)
  assert.doesNotMatch(run, /%\s*\d/, '工作流里不许再自己取模分批')
  const inventory = nightlyWalkInventory()
  const expected = expectedBatches().filter((entry) => entry.batch !== 'packaged-mac' && entry.batch !== 'perf-smoke')
  assert.deepEqual(expected.map((entry) => entry.batch), nightlyWalkBatchIds())
  for (const entry of expected) assert.deepEqual(entry.walks, walksForBatch(inventory, entry.batch))
})

test('按 11-20 实测的速度，最大的一批在作业上限内跑得完（留余量）；走查多到跑不完时，这里先红', () => {
  // 实测：最慢的两批单条平均 85、89 秒；装依赖 + 装浏览器 + 构建约 6 分钟。
  const SLOWEST_AVERAGE_SECONDS = 89
  const SETUP_MINUTES = 6
  const minutesFor = (count) => SETUP_MINUTES + (count * SLOWEST_AVERAGE_SECONDS) / 60
  const limit = nightlyWorkflow().jobs.walks['timeout-minutes']
  const inventory = nightlyWalkInventory()
  const largest = Math.max(...nightlyWalkBatchIds().map((batch) => walksForBatch(inventory, batch).length))
  assert.ok(minutesFor(largest) <= limit * 0.85, `最大一批 ${largest} 条约 ${Math.round(minutesFor(largest))} 分钟，超过上限 ${limit} 分钟的 85%：调大 NIGHTLY_WALK_BATCH_COUNT`)
  // 旧案对照：改之前每批 104 条，同一把尺子量出来是跑不完的。
  assert.ok(minutesFor(Math.ceil(inventory.length / 4)) > limit, '4 批的旧分法按同一口径应当超时（这条不成立说明尺子量不出旧问题）')
})

test('点名跑：点几条就跑几条、最多分两份；写错、不存在、付费、CI 跑不了的当场红并说出是哪个', () => {
  const [a, b, c] = ['mcp-l1-handshake.e2e.mjs', 'mcp-l2-journeys.e2e.mjs', 'tidy-group-frames.walk.mjs']
  const cli = (...args) => execFileSync(process.execPath, ['scripts/nightly-walk-selection.mjs', 'tests/ux', ...args], { cwd: repoRoot, encoding: 'utf8', stdio: 'pipe' }).split('\n').filter(Boolean)
  assert.deepEqual(cli('--batch', '0', '--named', a), [`tests/ux/${a}`])
  assert.deepEqual([...cli('--batch', '0', '--named', `${a} ${b} ${c}`), ...cli('--batch', '1', '--named', `${a} ${b} ${c}`)].sort(), [a, b, c].map((name) => `tests/ux/${name}`))
  assert.throws(() => cli('--batch', '1', '--named', a), /没有第 1 个任务/)
  const excluded = [...loadNightlyExclusions().keys()][0].slice('tests/ux/'.length)
  for (const bad of ['nope.walk.mjs', 'agent-editing-eval.paid.mjs', '_launchApp.mjs', excluded]) assert.throws(() => namedWalksForBatch(`${a} ${bad}`, 0), (error) => error.message.includes(bad), bad)
  for (const bad of [`${a} `, `${a}  ${b}`, `${a} ${a}`]) assert.throws(() => namedWalksForBatch(bad, 0), /单个空格/, bad)
})

test('点名跑只开走查任务：清单走点名、跳过算红，打包、性能、付费演练、汇总和问题单都不动', () => {
  const { jobs } = nightlyWorkflow()
  for (const job of ['packaged-mac', 'perf-smoke', 'report']) assert.match(jobs[job].if, /!inputs\.walks/, job)
  const step = (name) => jobs.walks.steps.find((entry) => entry.name === name)
  assert.match(step('Run paid-walk rehearsals (no key, zero spend)').if, /!inputs\.walks/)
  const run = step('Run non-paid walkthrough batch').run
  assert.ok(run.includes('${WALKS:+--named "$WALKS"}') && run.includes('${WALKS:+strict}'))
  assert.equal(step('Run non-paid walkthrough batch').env.WALKS, '${{ inputs.walks }}')
})

test('点名比性能：只开比的那一个任务，别的任务都不动；定时跑时它不开', () => {
  const { on, jobs } = nightlyWorkflow()
  assert.equal(on.workflow_dispatch.inputs.perf.default, '')
  assert.equal(jobs['perf-compare'].if, '${{ inputs.perf }}')
  for (const [name, job] of Object.entries(jobs)) if (name !== 'perf-compare') assert.match(job.if, /!inputs\.perf/, name)
  assert.ok(!jobs.report.needs.includes('perf-compare'))
})

// ── 走查能算 merge-base(HEAD, origin/main)：检出深度归工作流，不归每条走查 ──
// 12-17 分支派跑（run 50084827270）：t5-onboarding-s7a 读拍板稿要 merge-base，checkout 默认深度 1 只取被派跑的分支，
// 报「fatal: Not a valid object name origin/main」；main 上定时跑 origin/main 碰巧就是自己，一直绿。
// 这里按 actions/checkout 的取法（action.yml：fetch-depth 默认 1、只取被检出的那个提交；0 = 全部分支与标签的完整历史）
// 在合成小仓里照工作流写的深度检出，再让走查自己的 readApprovedBoardHtml 去读：工作流的深度改回默认，分支那一格就红。
function checkoutLikeActions(originUrl, dir, { sha, branch, fetchDepth }) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
  fs.mkdirSync(dir, { recursive: true })
  git('init', '-q')
  git('remote', 'add', 'origin', originUrl)
  if (fetchDepth === 0) git('fetch', '-q', '--prune', '--no-recurse-submodules', 'origin', '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*')
  else git('fetch', '-q', '--no-tags', '--prune', '--no-recurse-submodules', `--depth=${fetchDepth}`, 'origin', `+${sha}:refs/remotes/origin/${branch}`)
  git('checkout', '-q', '--detach', sha)
}

function syntheticOrigin(root) {
  const dir = path.join(root, 'origin')
  const git = (...args) => execFileSync('git', ['-c', 'user.email=walk@test', '-c', 'user.name=walk', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim()
  const board = 'docs/design/boards/demo/preview/Demo.html'
  fs.mkdirSync(path.join(dir, path.dirname(board)), { recursive: true })
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, board), '<html><head></head><body><b data-board="cta">基准版拍板稿</b></body></html>')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'fix/walk')
  fs.writeFileSync(path.join(dir, board), '<html><head></head><body><b data-board="cta">分支上改过的稿</b></body></html>')
  git('commit', '-qam', 'branch edit')
  git('checkout', '-q', 'main')
  fs.writeFileSync(path.join(dir, 'later.txt'), 'main moved on\n')
  git('add', '.')
  git('commit', '-qm', 'main later')
  return { url: pathToFileURL(dir).href, board, branchSha: git('rev-parse', 'fix/walk'), mainSha: git('rev-parse', 'main') }
}

test('夜跑走查的检出带得出 origin/main：分支派跑（12-17 旧案）和 main 定时跑，拍板稿都从 merge-base 读到', (t) => {
  const checkout = nightlyWorkflow().jobs.walks.steps.find((step) => String(step.uses ?? '').startsWith('actions/checkout@'))
  assert.ok(checkout, 'walks 作业要有 actions/checkout 这一步')
  const fetchDepth = Number(checkout.with?.['fetch-depth'] ?? 1)
  const root = makeTempDir('nomi-walk-checkout-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const origin = syntheticOrigin(root)
  const read = (dir) => readApprovedBoardHtml(path.join(dir, origin.board), 'cta', { repoRoot: dir })

  // 尺子先量得出旧问题：默认深度、分支派跑 = run 50084827270 那一晚的报错原文。
  const old = path.join(root, 'old-branch-depth1')
  checkoutLikeActions(origin.url, old, { sha: origin.branchSha, branch: 'fix/walk', fetchDepth: 1 })
  assert.throws(() => read(old), /Not a valid object name origin\/main/)

  // 照工作流写的深度：分支派跑读到基准版的稿（merge-base 算出来了，不是分支上改过的那份）。
  const branch = path.join(root, 'branch')
  checkoutLikeActions(origin.url, branch, { sha: origin.branchSha, branch: 'fix/walk', fetchDepth })
  assert.match(read(branch), /基准版拍板稿/, `walks 作业的检出深度 ${fetchDepth}：分支派跑时算不出 merge-base(HEAD, origin/main)`)

  // 正例：main 上定时跑照样读到（不误伤）。
  const main = path.join(root, 'main')
  checkoutLikeActions(origin.url, main, { sha: origin.mainSha, branch: 'main', fetchDepth })
  assert.match(read(main), /基准版拍板稿/)
})

// ── 走查不替产品写节点进度（eslint.config.mjs 的 walk-node-progress 拦） ──
const nodeProgressHits = async (code, filePath = 'tests/ux/probe.walk.mjs') => (await evidenceLint.lintText(code, { filePath: path.join(repoRoot, filePath) }))[0]
  .messages.filter((message) => message.ruleId === 'walk-node-progress/no-restricted-syntax').map((message) => message.line)

test('走查直接写节点进度就红：12-17 generation-idle 修前原样（run 50084827270）和换个写法的同一件事都认得出', async () => {
  // 旧案：generation-idle.walk.mjs 修前第 57–61 行原样。
  const idleBefore = "await page.evaluate(id => {\n  const store = window.__nomiCanvasStore.getState()\n  const node = store.nodes.find(node => node.id === id)\n"
    + "  store.setNodeProgress(id, { ...node.progress, percent: 75 })\n}, ids[0])\n"
  assert.deepEqual(await nodeProgressHits(idleBefore), [4])
  assert.deepEqual(await nodeProgressHits("const { setNodeProgress } = window.__nomiCanvasStore.getState()\nsetNodeProgress(id, { percent: 40 })\n"), [2])
  assert.deepEqual(await nodeProgressHits("window.__nomiCanvasStore.getState().applyRunOutcome(id, { kind: 'progress', progress: { percent: 40 } })\n"), [1])
  // 性能场景和走查辅助文件同样管。
  assert.deepEqual(await nodeProgressHits(idleBefore, 'tests/perf/canvas-scale/probeScenario.mjs'), [4])
  assert.deepEqual(await nodeProgressHits(idleBefore, 'tests/ux/_probeHelper.mjs'), [4])
})

test('让回环替身报进度、注释里提到 setNodeProgress、单元测试测 store，都不红', async () => {
  // 正例：修后的写法——给替身的那笔 job 设 progress，产品自己的轮询写进节点。
  assert.deepEqual(await nodeProgressHits("// 不用 setNodeProgress 直接写\nconst job = extras.provider.jobs.find(job => job.id === taskId)\njob.progress = 75\n"), [])
  assert.deepEqual(await nodeProgressHits("const text = 'setNodeProgress'\n"), [])
  assert.deepEqual(await nodeProgressHits("store.setNodeProgress(id, { percent: 1 })\n", 'tests/ux/probe.test.mjs'), [])
})

test('没跑不许报通过：走查打印「跳过」后退出码不能是 0', () => {
  const offenders = fs.readdirSync(path.join(repoRoot, 'tests/ux'))
    .filter((file) => /\.(walk|e2e)\.mjs$/.test(file))
    .filter((file) => /console\.log\([^\n]*(SKIP|跳过|'skipped'|'blocked')[^\n]*\)\s*;?\s*(\n\s*)?process\.exit\(0\)/.test(fs.readFileSync(path.join(repoRoot, 'tests/ux', file), 'utf8')))
  assert.deepEqual(offenders, [], '改用 process.exit(WALK_SKIPPED_EXIT_CODE)（tests/ux/_walkSkipCode.mjs）')
})
