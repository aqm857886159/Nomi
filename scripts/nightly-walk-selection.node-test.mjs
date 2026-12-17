import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { load } from 'js-yaml'
import { loadNightlyExclusions, NIGHTLY_WALK_BATCH_COUNT, nightlyWalkBatchIds, nightlyWalkInventory, selectNightlyWalks, walksForBatch } from './nightly-walk-selection.mjs'
import { expectedBatches } from './nightly-walk-summary.mjs'
import { ESLint } from 'eslint'
import { walkEvidenceArgs, walkEvidenceDir } from '../tests/ux/_walkEvidence.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('nightly exclusions are a reviewed B-category data registry', () => {
  const source = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/ux/nightly-ci-exclusions.json'), 'utf8'))
  assert.equal(source.version, 1)
  assert.ok(source.exclusions.length > 0)
  const paths = source.exclusions.map((entry) => entry.path)
  assert.equal(new Set(paths).size, paths.length)
  for (const entry of source.exclusions) {
    assert.equal(entry.category, 'B')
    assert.match(entry.path, /^tests\/ux\/.*\.walk\.mjs$/)
    assert.ok(fs.existsSync(path.join(repoRoot, entry.path)), entry.path)
    assert.ok(entry.reason.length > 10, entry.path)
  }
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
  const allWalks = files.filter((file) => file.endsWith('.walk.mjs') && !file.endsWith('.paid.mjs'))
  const selected = selectNightlyWalks(files)
  assert.equal(selected.length, allWalks.length - source.exclusions.length)
  assert.equal(new Set(selected).size, selected.length)
})

test('夜跑清单就是工作流跑的那份：CLI 输出 = nightlyWalkInventory()', () => {
  const cli = execFileSync(process.execPath, [path.join(repoRoot, 'scripts/nightly-walk-selection.mjs'), 'tests/ux', '--include-skips'], { cwd: repoRoot, encoding: 'utf8' })
  assert.deepEqual(cli.trim().split('\n').map((line) => line.split('\t')[0]), nightlyWalkInventory())
})

test('nightly skips only the two media walks when the registered directory is unavailable', (t) => {
  const root = makeTempDir('nomi-nightly-media-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'not-a-directory')
  fs.writeFileSync(file, '')
  const media = ['tests/ux/browser-extract-real.rehearsal.walk.mjs', 'tests/ux/real-media-import.walk.mjs']
  const control = 'tests/ux/preview-control-scope.walk.mjs'
  const inventory = nightlyWalkInventory()
  const cli = (dir, ...args) => {
    const env = { ...process.env }
    delete env.NOMI_REAL_MEDIA_DIR
    if (dir !== undefined) env.NOMI_REAL_MEDIA_DIR = dir
    const result = spawnSync(process.execPath, ['scripts/nightly-walk-selection.mjs', 'tests/ux', ...args], { cwd: repoRoot, encoding: 'utf8', env })
    assert.equal(result.status, 0, result.stderr)
    return { walks: result.stdout.trim().split('\n'), reasons: result.stderr }
  }
  for (const [dir, reason] of [[undefined, 'is unset'], [path.join(root, 'missing'), 'is not a directory'], [file, 'is not a directory']]) {
    const selected = cli(dir)
    assert.deepEqual(selected.walks, inventory.filter((walk) => !media.includes(walk)))
    for (const walk of media) {
      assert.ok(selected.reasons.includes(`${walk}: NOMI_REAL_MEDIA_DIR ${reason}`))
      const batch = String(inventory.indexOf(walk) % NIGHTLY_WALK_BATCH_COUNT)
      const planned = cli(dir, '--batch', batch, '--include-skips')
      assert.ok(planned.walks.includes(`${walk}\tNOMI_REAL_MEDIA_DIR ${reason}`))
      assert.deepEqual(planned.walks.map((line) => line.split('\t')[0]), walksForBatch(inventory, batch))
    }
    assert.ok(selected.walks.includes(control))
  }
  assert.deepEqual(cli(root), { walks: inventory, reasons: '' })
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
  const tracked = execFileSync('git', ['ls-files', 'tests/ux/shots'], { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean)
  const dirs = [...new Set(tracked.map((file) => file.split('/')[3]))]
  assert.ok(dirs.length > 0, 'tests/ux/shots 里该还有方案文档引用的留档')
  const sources = execFileSync('git', ['ls-files', 'tests/ux/*.mjs', 'tests/ux/**/*.mjs'], { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean)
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
  assert.deepEqual(walks.strategy.matrix.batch.map(String), nightlyWalkBatchIds(), '工作流的批次列表要和 NIGHTLY_WALK_BATCH_COUNT 一致')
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
