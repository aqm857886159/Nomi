#!/usr/bin/env node
// 发布清单只读代码与登记，不启动演练，不读取私有目录或凭据。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { trackedFiles } from './lib/gitPaths.mjs'
import { loadTypeScript, scanModuleReferences } from './lib/moduleReferences.mjs'
import { OTHER_LANES } from './lib/testLanes.mjs'
import { loadNightlyExclusions } from './nightly-walk-selection.mjs'
import { loadScenarios } from './perf-scenarios-lib.mjs'
import { readRealMediaRegistry } from '../tests/ux/fixtures/realMedia.mjs'
import { REHEARSAL_ENV, SPEND_OPT_IN_ENV } from '../tests/ux/_paidProviderKey.mjs'

const root = path.resolve(import.meta.dirname, '..')
const script = 'scripts/real-media-release-checklist.mjs'
const release = 'release:real-media-checklist'
const lane = OTHER_LANES.find(rule => rule.script === 'test:real-media')
const unitConfig = 'vitest.realMedia.config.ts'
const comparison = 'tests/ux/release-core-compare.rehearsal.walk.mjs'
const comparisonDriver = 'tests/ux/_releaseCoreCompare.mjs'
const comparisonInput = 'tests/ux/release-core-compare.input.json'
const comparator = 'tests/ux/release-core-compare.results.mjs'
const otherCode = /\.(?:sh|bash|ps1|py)$/
const code = /\.[cm]?[jt]sx?$/
const runner = /\.(?:paid|walk|probe|perf|e2e|record|test|node-test)\.[cm]?[jt]sx?$|-bench\.mjs$/
const localInputs = ['IMPORT_REVEAL_OUT', 'NOMI_CANVAS_PERF_REAL_ASSET_DIR']
const privateReason = /private (real-)?media|NOMI_REAL_MEDIA_DIR|external evidence directory with real media/i
const infra = new Set([
  script, script.replace('.mjs', '.node-test.mjs'), 'tests/ux/fixtures/realMedia.mjs',
  'scripts/check-real-media-fixture.mjs', 'scripts/nightly-walk-selection.mjs', 'scripts/nightly-perf-smoke.mjs',
  'scripts/nightly-walk-selection.node-test.mjs', 'scripts/eval-journey-selection.test.mjs',
])

export async function readInputs() {
  const { JOURNEYS } = await import('../evals/journeys/index.mjs')
  const { REHEARSAL_SKIPS, rehearsalTargets } = await import('../tests/ux/_paidRehearsalList.mjs')
  const read = file => fs.readFileSync(path.join(root, file), 'utf8')
  const roots = ['tests', 'scripts', 'evals', 'electron', 'src', 'vitest*.ts']
  const sources = trackedFiles({ cwd: root, roots }).filter(file => code.test(file) || otherCode.test(file) || file === comparisonInput)
  return {
    files: new Map(sources.map(file => [file, read(file)])),
    registry: readRealMediaRegistry(), scenarios: loadScenarios(root), journeys: JOURNEYS,
    rehearsals: new Set(rehearsalTargets(sources.filter(file => /^tests\/ux\/[^/]+\.paid\.mjs$/.test(file)).map(file => path.posix.basename(file)))),
    exclusions: loadNightlyExclusions(root), paidSkips: REHEARSAL_SKIPS,
    docs: read('docs/release-process.md'), scripts: JSON.parse(read('package.json')).scripts,
  }
}

// repoPath 是已经提交的成品。只有现场派生的素材才继续追来源。
function privateAsset(id, assets, seen = new Set()) {
  const asset = assets.get(id)
  if (!asset || seen.has(id)) throw new Error('素材未登记或派生链成环 ' + id)
  if (asset.repoPath) return false
  if (asset.relativePath) return true
  seen.add(id)
  return privateAsset(asset.derivedFrom?.assetId, assets, seen)
}

// 只解析命中候选词的源码。读 AST 的取材调用、声明与真实字面量，注释和示例字符串不作数。
function inspect(file, text, assets, names, env, problems) {
  const ts = loadTypeScript()
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const ids = new Set()
  const getters = new Set(['requireRealMediaAssets', 'requireRealMediaFixtures', 'resolveRealMediaDir'])
  let requested = false
  let local = false
  let declared = false
  let journeyId
  let comparisonRun = false
  const reports = new Set()
  const scenes = []
  function visit(node) {
    if (file === comparison && ts.isCallExpression(node) && node.expression.text === 'runReleaseCoreCompare') {
      const mode = node.arguments[0]
      if (mode && ts.isStringLiteralLike(mode) && mode.text === 'rehearsal') comparisonRun = true
    }
    if (ts.isImportSpecifier(node) && getters.has(node.propertyName?.text)) getters.add(node.name.text)
    if (ts.isStringLiteralLike(node)) {
      if (assets.has(node.text)) ids.add(node.text)
      const id = names.get(path.posix.basename(node.text))
      if (id) ids.add(id)
    }
    if (ts.isCallExpression(node) && getters.has(node.expression.name?.text ?? node.expression.text)) {
      requested = true
      const arg = node.arguments[0]
      if (!arg || (ts.isArrayLiteralExpression(arg) && !arg.elements.length)) {
        for (const id of assets.keys()) ids.add(id)
      } else if (ts.isArrayLiteralExpression(arg)) {
        for (const el of arg.elements) if (ts.isStringLiteralLike(el)) ids.add(el.text)
      }
    }
    if (ts.isCallExpression(node) && node.expression.name?.text === 'writeFileSync') {
      const dest = node.arguments[0]
      if (dest && ts.isCallExpression(dest)) {
        const name = dest.arguments.at(-1)
        if (name && ts.isStringLiteralLike(name) && /^(?:results?|report|journey|canvas-read)\.json$/.test(name.text)) reports.add(name.text)
      }
    }
    if (ts.isVariableDeclaration(node) && node.name.text === 'realMedia' && node.initializer &&
        node.initializer.kind !== ts.SyntaxKind.FalseKeyword) declared = true
    if (ts.isPropertyAssignment(node)) {
      const key = node.name.text
      if (key === 'realMedia' && node.initializer.kind !== ts.SyntaxKind.FalseKeyword) declared = true
      if (key === 'id' && ts.isStringLiteralLike(node.initializer) &&
          node.parent.properties.some(p => p.name?.text === 'realMedia')) journeyId = node.initializer.text
    }
    if (ts.isVariableDeclaration(node) && node.name.text === 'SCENES' && node.initializer && ts.isArrayLiteralExpression(node.initializer)) {
      for (const item of node.initializer.elements) if (ts.isStringLiteralLike(item)) scenes.push(item.text)
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const key = node.name?.text ?? node.argumentExpression?.text
      if (key === env || (runner.test(file) && localInputs.includes(key))) local = true
    }
    if (ts.isBindingElement(node) && (node.propertyName ?? node.name).text === env) local = true
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (ast.parseDiagnostics.length) problems.push(file + ' 无法解析真素材声明')
  const compares = comparisonRun && ast.statements.some(node => ts.isImportDeclaration(node) &&
    path.posix.join(path.posix.dirname(file), node.moduleSpecifier.text) === comparisonDriver)
  return { ids, requested, local, declared, journeyId, scenes, reports, compares }
}

function discover({ files, registry }, releaseWalks, problems) {
  const assets = new Map(registry.assets.map(asset => [asset.id, asset]))
  const names = new Map(registry.assets.filter(a => a.repoPath).map(a => [path.posix.basename(a.repoPath), a.id]))
  const markers = [...assets.keys(), ...names.keys(), registry.mediaEnvVar, ...localInputs, 'realMedia', 'RealMedia']
  const facts = new Map()
  const candidates = new Map()
  for (const [file, text] of files) {
    if (otherCode.test(file) && /(?:\$\{?(?:env:)?|(?:getenv|environ(?:\.get)?)[([]['"])NOMI_REAL_MEDIA_DIR\b/.test(text.replace(/^\s*#.*$/gm, ''))) {
      problems.push(file + ' 真素材入口未归类')
    }
    if (infra.has(file) || !code.test(file)) continue
    if (file === comparison && releaseWalks.includes(file)) {
      // 版本对比用随仓故事与分镜，无素材库调用。入口、驱动和收据比较器必须齐全。
      const fact = inspect(file, text, assets, names, registry.mediaEnvVar, problems)
      if (fact.compares) facts.set(file, fact)
      for (const dependency of [comparisonDriver, comparisonInput, comparator]) {
        if (!files.get(dependency)?.trim()) problems.push(file + ' 缺少 ' + dependency)
      }
    } else if (markers.some(word => text.includes(word)) || file.endsWith(lane.suffix)) {
      const fact = inspect(file, text, assets, names, registry.mediaEnvVar, problems)
      if (fact.requested || fact.local || fact.declared || (fact.ids.size && !file.startsWith('src/')) || file.endsWith(lane.suffix)) facts.set(file, fact)
    }
    // 先按相对引用建立反向索引，传播前用仓库的模块解析器排除注释与假 import。
    for (const [, spec] of text.matchAll(/['"`](\.{1,2}\/[^'"`\s]+)['"`]/g)) {
      const key = path.posix.join(path.posix.dirname(file), spec).replace(code, '')
      if (!candidates.has(key)) candidates.set(key, new Set())
      candidates.get(key).add(file)
    }
  }

  const coverage = new Map(registry.coverage.filter(row => row.status === 'live').map(row => [row.test, row.assets]))
  for (const [file, ids] of coverage) {
    const fact = facts.get(file)
    if (!fact) problems.push(file + ' 登记为 live 却未发现取材')
    else if (!fact.journeyId) for (const id of ids) fact.ids.add(id)
  }

  function needsLibrary(file, fact) {
    let needsDir = fact.local || (!fact.ids.size && !fact.compares)
    for (const id of fact.ids) {
      try { if (privateAsset(id, assets)) needsDir = true }
      catch (error) { problems.push(file + ' ' + error.message) }
    }
    return needsDir
  }

  // 只穿过共享步骤，不把导入测试对象的契约测试、汇总器或旅程注册表变成另一个运行入口。
  const refs = new Map()
  const queue = [...facts.keys()]
  const helpers = new Set()
  for (const target of queue) {
    if (runner.test(target) || /^(evals\/(journeys\/|agent-editing\/run\.)|scripts\/.*-check\.)/.test(target)) continue
    const key = target.replace(code, '')
    const from = facts.get(target)
    const bundled = !needsLibrary(target, from)
    for (const file of candidates.get(key) ?? []) {
      if (!refs.has(file)) refs.set(file, scanModuleReferences(file, files.get(file)).references)
      if (!refs.get(file).some(({ specifier }) => specifier.startsWith('.') &&
          path.posix.join(path.posix.dirname(file), specifier).replace(code, '') === key)) continue
      if (/\.(node-)?test\./.test(file) && !facts.has(file) && bundled) continue
      helpers.add(target)
      const to = facts.get(file) ?? inspect(file, files.get(file), assets, names, registry.mediaEnvVar, problems)
      const changed = !facts.has(file) || (from.local && !to.local) || [...from.ids].some(id => !to.ids.has(id))
      if (!changed) continue
      to.local ||= from.local
      for (const id of from.ids) to.ids.add(id)
      facts.set(file, to)
      queue.push(file)
    }
  }
  const sources = new Map()
  for (const [file, fact] of facts) {
    if (helpers.has(file)) continue
    const needsDir = needsLibrary(file, fact)
    // 教程录制只读随仓素材，不属于验收。它改取私有素材时必须重新分类。
    if (!needsDir && file.endsWith('.record.mjs')) continue
    sources.set(file, { ...fact, needsDir, registered: coverage.has(file) })
  }
  return sources
}

const crossPlatform = 'macOS + Windows 发版机'
const localMac = 'macOS 发版机'
const paidRule = '先免费演练，再经授权按单次硬上限跑小额最便宜档，核对用量'
const baseRule = '非零退出、skip、失败断言或缺当次证据均红'
const comparisonRule = 'skip、失败断言、缺当次证据或非零退出均红，仅接受比较器确认的前台护栏单独退出 1（foreground-guard）'
const exitRule = source => source === comparison ? comparisonRule : baseRule
const mediaRule = '缺 NOMI_REAL_MEDIA_DIR 或素材起步即红'

function entry(source, fact, { category, command, paid = false, build = true, evidence, machine, mode }) {
  const media = fact.needsDir ? 'private' : 'repository'
  const preflight = fact.needsDir ? 'test -d "$NOMI_REAL_MEDIA_DIR" && ' : ''
  const special = paid || source.endsWith('-real-model.walk.mjs')
  const owner = special ? localMac : crossPlatform
  const criteria = [fact.needsDir && mediaRule, exitRule(source), paid && paidRule, evidence].filter(Boolean).join('，')
  return {
    source, category, media, assets: [...fact.ids].sort(), paid, build,
    machine: machine ?? (fact.needsDir || special ? owner : '随仓 · CI/本机（跨平台）'),
    command: preflight + (paid ? SPEND_OPT_IN_ENV + '=1 ' : '') + command, criteria, evidence,
    ...(mode && { mode }),
  }
}

// 仅适配特殊命令与证据，不枚举移交名单。取材要求须与源码扫描一致。
function walkSpec(file) {
  switch (file) {
    case comparison:
      return {
        media: 'repository', machine: localMac + '（上一正式版与候选版各自隔离构建）',
        command: 'node ' + file + ' --target-root "${TARGET_ROOT:?}" --commit "${COMMIT:?}" --output "${OUTPUT:?}" --locale "${LOCALE:?}"',
        evidence: `取消设置 ${SPEND_OPT_IN_ENV}，两版各跑 zh-CN 和 en。源码与新证据目录均用绝对路径，填归档源码 40 位 SHA。核对 result.json 的版本、complete=true、起草四镜、五镜全成功、解除忙碌和零公网调用。按语言用 node ${comparator} 上版收据 候选收据 比较，缺证据或变差均红`,
      }
    case 'tests/ux/video-depth-real-task.walk.mjs':
      return {
        media: 'repository', machine: localMac + '（本机硬件 WebGPU）',
        evidence: '联网下载 47 MB HuggingFace 权重，①–⑧ 全绿，目视 tests/ux/shots/video-depth-real-task/ 深度图，确认参考边可撤销且产物保留',
      }
    case 'tests/ux/browser-extract-real.rehearsal.walk.mjs':
      return {
        media: 'private', machine: crossPlatform,
        evidence: '核对 rehearsal/report.json 和中英六张截图，取消与忙时零读图，确认后每种语言各请求本机夹具一次并入库一条',
      }
    case 'tests/ux/real-media-import.walk.mjs':
      return {
        media: 'private', machine: crossPlatform,
        evidence: '保留标准输出 JSON，画布选文件、素材库上传、系统拖入均能解码并持久化 4K HEVC 和 PNG，MCP 导入 PNG 返回 assetId 和 url',
      }
  }
}

function commands(file, fact, input, problems, handedOff) {
  const text = input.files.get(file)
  const node = 'node ' + file
  const result = []
  const add = (category, command, evidence, options) =>
    result.push(entry(file, fact, { category, command, evidence, ...options }))
  const liveModel = file.endsWith('-real-model.walk.mjs')
  const rehearsal = file.endsWith('.rehearsal.walk.mjs')
  const paid = !rehearsal && (file.endsWith('.paid.mjs') || liveModel || /live model credentials/.test(input.exclusions.get(file)?.reason ?? ''))
  const skip = input.paidSkips[path.posix.basename(file)]
  const excluded = input.exclusions.get(file)
  const routed = fact.registered || handedOff ||
    privateReason.test(excluded?.reason ?? '') ||
    skip?.env?.includes(input.registry.mediaEnvVar)
  if (file.endsWith(lane.suffix)) {
    if (!fact.requested && !fact.local) problems.push(file + ' 专用单测缺少取材调用')
    add('real-media-unit', 'pnpm run ' + lane.script + ' ' + file, '专用 Vitest 全部通过，保存用例输出', { build: false })
  } else if (file.startsWith('evals/journeys/')) {
    const id = fact.journeyId
    const journey = input.journeys.find(row => row.id === id)
    if (!id || !journey?.realMedia?.length || !/^[\w-]+$/.test(id) || journey.realMedia.some(asset => !fact.ids.has(asset))) problems.push(file + ' 未在 JOURNEYS 登记 realMedia 或 id')
    add('eval-journey', 'pnpm run eval:journey --only ' + id,
      '核对 real-media-cold-open.json 里程碑、output.jsonl 与 scores.json，整条通过', { paid: !!journey?.needsAgent })
  } else if (file === 'evals/agent-editing/run.mjs') {
    const smoke = ' --stage smoke --approval-mode request --single-cap-usd .38 --stage-cap-usd .50'
    add('eval-rehearsal', node + ' --dry-run',
      '核对 artifacts/agent-editing/fixture-full-*/report.json 的 complete=true、零调用和零花费，request 与 direct 各 18 项符合预期分桶，回执与撤销均为模拟',
      { mode: 'fixture', build: false })
    add('eval-rehearsal', node + ' --dry-run --ui' + smoke,
      '核对 artifacts/agent-editing/loopback-smoke-*/report.json 的 complete=true 和零花费，逐项查 T02、T07 的可见回执与撤销，N01 追问且时间轴不变',
      { mode: 'loopback' })
  } else if (file.startsWith('evals/') && text.includes("'--vision-model'") && text.includes("'--max-calls'")) {
    result.push(entry(file, { needsDir: false, ids: fact.repoIds }, {
      category: 'eval-rehearsal', command: node + ' --fixture', evidence: '核对 evals/runs 下本轮拆解 JSON', mode: 'fixture',
    }))
    add('eval-live', 'NOMI_PAID_CONFIRM=1 ' + node + ' --vision-model "${VISION_MODEL:?}" --max-calls 60',
      '逐字稿齐备，核对 evals/runs 下拆解 JSON，每片达标且未跳过', { paid: true })
  } else if (file.endsWith('.node-test.mjs')) {
    add('node-test', 'node --test ' + file, '测试全部通过', { build: false })
  } else if (/\.test\.[jt]sx?$/.test(file)) {
    add('unit', 'pnpm exec vitest run ' + file, '测试全部通过', { build: false })
  } else if (file.endsWith('-live-check.ts')) {
    add('live-check', 'pnpm exec tsx ' + file, '核对 live-check-*.json 的逐段转写与接缝', { build: false })
  } else if (file.endsWith('.probe.mjs')) {
    if (fact.scenes.length && text.includes("'--scene'")) {
      for (const mode of fact.scenes) add('probe', node + ' --scene ' + mode, '核对 report.json、4K 来源与采样', { mode })
      return result
    }
    const tsx = /\.ts['"]/.test(text)
    add('probe', tsx ? 'pnpm exec tsx ' + file : node, '探针实测值须满足脚本判据，保留输出', { build: false })
  } else if (file.endsWith('.perf.mjs') || file.endsWith('-bench.mjs')) {
    let args = ''
    if (text.includes('FAR_DENSE_SCALES')) args = ' --scales D60 --scenarios far-dense-pan'
    if (text.includes('parseBench(')) args = ' --measurement M1 --compare'
    if (text.includes("flag('--structural')")) args = ' --structural'
    add('perf-bench', node + args, '核对原始 JSON，采样完整且无失败项')
  } else if (file.endsWith('.walk.mjs') || file.endsWith('.e2e.mjs') || paid) {
    const category = paid ? 'ux-paid-live' : rehearsal ? 'ux-paid-rehearsal' : 'ux-walk'
    const spec = handedOff && walkSpec(file)
    if (spec) {
      add(category, spec.command ?? node, spec.evidence, { machine: spec.machine, paid })
      return result
    }
    let command = node
    let evidence = fact.reports.size ? '核对 ' + [...fact.reports].join('、') : '保留走查结果与脚本要求的截图或报告'
    if (paid && text.includes("flag('--fixture')")) {
      add('ux-paid-rehearsal', node + ' --fixture', '核对回环供应商报告和调用次数', { mode: 'fixture' })
    } else if (paid && text.includes("process.argv.includes('--rehearsal')")) {
      add('ux-paid-rehearsal', node + ' --rehearsal', '核对回环演练报告和转录', { mode: 'rehearsal' })
    } else if (input.rehearsals?.has(path.posix.basename(file)) && !skip?.always) {
      add('ux-paid-rehearsal', REHEARSAL_ENV + '=no-key ' + node,
        '核对 .tmp/paid-rehearsal/receipts/ 本次收据和零付费终点', { mode: 'no-key' })
    }
    if (liveModel) {
      command += ' --model "${TEXT_MODEL:?}" ' + (text.includes('values.only') ? '--only N3,N4,N5' : '--rounds 1')
      evidence = '核对 report.json 与真实工具轨迹，小样通过后按批准预算跑全套'
    } else if (paid || rehearsal) {
      evidence = '核对 report.json 与请求记录'
      if (paid && text.includes("'--vision-model'")) command = 'NOMI_PAID_CONFIRM=1 ' + node + ' --vision-model "${VISION_MODEL:?}"'
      if (paid && text.includes('evals/agent-editing/run.mjs')) {
        command += ' --stage smoke --approval-mode request --single-cap-usd .38 --stage-cap-usd .50 --rates "${A0_RATES:?}"'
        evidence = 'App 用本机已接好的账号，不用填 Key。A0_RATES 指向当日费率文件。核对 artifacts/agent-editing/live-smoke-*/report.json 的 complete=true、当前 SHA、T02 通过及 T02、T07、N01 各项 usage、spent 与总账'
      }
    } else if (text.includes('process.env.VITE_DEV_SERVER_URL') && text.includes('127.0.0.1:5199')) {
      evidence = '先启动 5199 端口的开发服务，核对截图'
    } else if (text.includes('process.env.NOMI_MEDIA_FIXTURE_DIR')) {
      command = 'NOMI_MEDIA_FIXTURE_DIR="${NOMI_MEDIA_FIXTURE_DIR:?}" ' + node
      evidence = '按脚本头部备齐矩阵夹具，核对 matrix-*.json'
    } else if (text.includes('process.env.IMPORT_REVEAL_OUT')) {
      command = 'IMPORT_REVEAL_OUT="${IMPORT_REVEAL_OUT:?}" ' + node
      evidence = '备好 assets/frame4k.png 和 assets/clip60s.mov，核对 timeline.json'
    } else if (text.includes('process.env.NOMI_CANVAS_PERF_REAL_ASSET_DIR')) {
      command = 'NOMI_CANVAS_PERF_REAL_ASSET_DIR="${NOMI_CANVAS_PERF_REAL_ASSET_DIR:?}" ' + node + ' release --scale S --runs 1'
      evidence = '目录顶层须有真图与视频，核对 canvas-release.json'
      add('perf-bench', command, evidence)
      return result
    }
    add(category, command, evidence, { paid, machine: excluded && !fact.needsDir ? localMac : undefined })
  } else {
    problems.push(file + ' 真素材入口未归类，需补运行方式与证据')
    return result
  }
  if (fact.needsDir && !routed && !file.startsWith('evals/')) {
    problems.push(file + ' 私有素材未登记，需在素材 coverage 或对应运行车道声明')
  }
  return result
}

export function buildChecklist(input) {
  const { registry, scripts, files, scenarios, journeys, exclusions, paidSkips } = input
  const problems = []
  const items = []
  const releaseWalks = [...exclusions].filter(([, row]) => row.owner === 'release-checklist').map(([file]) => file)
  const sources = discover(input, releaseWalks, problems)
  for (const file of releaseWalks) {
    if (!file.endsWith('.walk.mjs') || !sources.has(file)) problems.push(file + ' 夜跑移交发版却未找到对应入口')
  }
  for (const [file, fact] of sources) {
    fact.repoIds = registry.assets.filter(a => a.repoPath && fact.ids.has(a.id)).map(a => a.id)
    items.push(...commands(file, fact, input, problems, releaseWalks.includes(file)))
  }
  for (const { file, data, parseError } of scenarios) {
    if (!data) { problems.push(file + ' ' + parseError); continue }
    const fact = sources.get(data.script)
    const repo = data.args?.includes('--repo-media')
    if (!data.needsRealMedia && !fact) continue
    // 共用的画布基准只在远景密集场景取随仓片，其余场景不会执行这段夹具。
    if (!data.needsRealMedia && files.get(data.script)?.includes('FAR_DENSE_SCALES') && !data.args?.includes('far-dense-pan')) continue
    if (!fact || (repo && !fact.repoIds.length) || Boolean(data.needsRealMedia) !== (fact.needsDir && !repo) || !data.id || !/^[\w-]+$/.test(data.id)) {
      problems.push(file + ' needsRealMedia 与运行入口不一致或缺少有效 id')
      continue
    }
    items.push(entry(file, repo ? { ids: fact.repoIds, needsDir: false } : fact, {
      category: 'perf-smoke', command: 'pnpm run perf:scenarios -- --smoke --id ' + data.id,
      evidence: '核对当次采样报告，所有指标有数，冒烟不判预算',
    }))
  }
  const requirePrivate = file => {
    if (!sources.get(file)?.needsDir) problems.push(file + ' 已声明私有素材却未找到对应入口')
  }
  for (const [file, row] of exclusions) if (privateReason.test(row.reason)) requirePrivate(file)
  for (const [name, row] of Object.entries(paidSkips)) {
    if (row.env?.includes(registry.mediaEnvVar)) requirePrivate('tests/ux/' + name)
  }
  for (const journey of journeys) {
    if (journey.realMedia?.length && ![...sources.values()].some(fact => fact.journeyId === journey.id)) {
      problems.push(journey.id + ' 声明 realMedia 却没有旅程入口')
    }
  }
  if (!scripts[lane.script]?.includes(unitConfig) || !/include:\s*REAL_MEDIA_TESTS/.test(files.get(unitConfig) ?? '') ||
      !files.get('vitest.config.ts')?.includes('**/*' + lane.suffix)) problems.push(unitConfig + ' 专用车道断链')
  for (const key of ['eval:journey', 'perf:scenarios']) {
    if (items.some(row => row.command.includes('pnpm run ' + key)) && !scripts[key]) problems.push('package.json 缺少 ' + key)
  }
  for (const [name, command] of Object.entries(scripts)) {
    if (command.includes(registry.mediaEnvVar) && !items.some(row => command.includes(row.source))) {
      problems.push('package.json ' + name + ' 真素材入口未归类')
    }
  }
  if (scripts[release] !== 'node ./' + script) problems.push('package.json 缺少 ' + release)
  const docs = input.docs.replace(/<!--[\s\S]*?-->/g, '').split(/^### 真素材演练发版门\s*$/m)[1]?.split(/^#{1,3} /m)[0] ?? ''
  if (!/\bpnpm run release:real-media-checklist(?=[\s`]|$)/.test(docs)) problems.push('docs/release-process.md 缺少 ' + release)
  items.sort((a, b) => a.media.localeCompare(b.media) || Number(a.paid) - Number(b.paid) || a.category.localeCompare(b.category) || a.source.localeCompare(b.source))
  const count = key => items.filter(row => row.media === key).length
  const byCategory = {}
  for (const { category } of items) byCategory[category] = (byCategory[category] ?? 0) + 1
  const summary = { total: items.length, private: count('private'), repository: count('repository'), paid: items.filter(row => row.paid).length, byCategory }
  return { summary, items, releaseWalks, problems }
}

export function checklistProblems(report) {
  const problems = [...report.problems]
  for (const file of report.releaseWalks) {
    const rows = report.items.filter(row => row.source === file)
    if (rows.length !== 1) {
      problems.push(file + ' 夜跑移交必须对应一条发版清单项')
      continue
    }
    const spec = walkSpec(file)
    if (!spec) continue
    const category = file.endsWith('.rehearsal.walk.mjs') ? 'ux-paid-rehearsal' : 'ux-walk'
    const fact = { ids: [], needsDir: spec.media === 'private' }
    const expected = entry(file, fact, { category, command: 'node ' + file, ...spec })
    for (const field of ['media', 'machine', 'category', 'build', 'paid', 'command', 'criteria', 'evidence']) {
      if (rows[0][field] !== expected[field]) problems.push(file + ' 移交项不符合运行要求 ' + field)
    }
  }
  if (!report.items.some(row => row.media === 'repository')) problems.push('未发现随仓素材演练')
  if (!report.items.some(row => row.media === 'private')) problems.push('未发现私有素材演练')
  const seen = new Set()
  for (const row of report.items) {
    const key = row.source + '#' + (row.mode ?? '')
    if (seen.has(key)) problems.push(key + ' 重复')
    seen.add(key)
    if (!['private', 'repository'].includes(row.media)) problems.push(row.source + ' 未知 media')
    for (const field of ['paid', 'build']) {
      if (typeof row[field] !== 'boolean') problems.push(row.source + ' 缺少 ' + field)
    }
    for (const field of ['category', 'machine', 'command', 'criteria', 'evidence']) {
      if (!row[field]?.trim()) problems.push(row.source + ' 缺少 ' + field)
    }
    if (row.media === 'private' && (!row.criteria?.includes(mediaRule) || !row.command?.includes('NOMI_REAL_MEDIA_DIR'))) problems.push(row.source + ' 缺少私有素材起步判据')
    if (!row.criteria?.includes(exitRule(row.source)) ||
        !row.criteria?.includes(row.evidence)) problems.push(row.source + ' 缺少退出码或证据判据')
    if (row.paid && !row.command?.includes(SPEND_OPT_IN_ENV + '=1')) problems.push(row.source + ' 缺付费开关')
    if (!row.paid && row.command?.includes(SPEND_OPT_IN_ENV + '=1')) problems.push(row.source + ' 免费项误开付费')
  }
  return problems
}

function markdown({ summary, items, problems }) {
  const lines = ['## 真素材演练发版门', '',
    `共 ${summary.total} 项，私有 ${summary.private} 项，随仓 ${summary.repository} 项。其中付费 ${summary.paid} 项。`, '',
    `私有项${mediaRule}。CI 和普通夜跑不承担私有项。随仓项可复用同一提交、相同环境的有效证据。除表中注明的前台护栏外，${baseRule}。${paidRule}。按需先执行 \`pnpm build\`。`]
  for (const media of ['private', 'repository']) {
    lines.push('', media === 'private' ? '### 私有素材' : '### 随仓素材', '',
      '| 核验 | 类别 | 来源 | 机器 | 构建 | 付费 | 命令 | 绿灯证据 |', '|---|---|---|---|---|---|---|---|')
    for (const row of items.filter(item => item.media === media)) {
      const evidence = row.source === comparison ? row.criteria : row.evidence
      lines.push(`| ☐ | ${row.category} | \`${row.source}\` | ${row.machine} | ${row.build ? '是' : '否'} | ${row.paid ? '是' : '否'} | \`${row.command}\` | ${evidence} |`)
    }
  }
  if (problems.length) lines.push('', '### 阻断项', ...problems.map(problem => '- ' + problem))
  return lines.join('\n')
}

export function checkedReport(input) {
  const report = buildChecklist(input)
  report.problems = checklistProblems(report)
  return report
}

export function runCli(args, input) {
  const flags = args.filter(arg => arg !== '--')
  const mode = flags[0] ?? '--markdown'
  if (flags.length > 1 || !['--json', '--markdown', '--check'].includes(mode)) {
    return { code: 2, output: '用法：pnpm run ' + release + ' -- [--markdown | --json | --check]' }
  }
  const report = checkedReport(input)
  const code = report.problems.length ? 1 : 0
  if (mode === '--json') return { code, output: JSON.stringify(report, null, 2) }
  if (mode === '--markdown') return { code, output: markdown(report) }
  return { code, output: code ? report.problems.join('\n') : `真素材清单结构通过，共 ${report.summary.total} 项（未执行演练）` }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { code, output } = runCli(process.argv.slice(2), await readInputs())
  if (code && process.argv.includes('--check')) console.error(output)
  else console.log(output)
  process.exitCode = code
}
