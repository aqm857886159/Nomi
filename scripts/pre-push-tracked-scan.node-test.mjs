import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { contractGates } from './run-gates-contracts.mjs'
import { loadTypeScript } from './lib/moduleReferences.mjs'
import { gateFiles } from './lib/implementationFiles.mjs'
import { trackedFiles } from './lib/gitPaths.mjs'
import { makeTempDir } from './_test-temp.mjs'

/** 已存在、尚未迁移的推送前脚本扫描路径；只减不增，迁走时同提交删除。 */
export const REPO_SCAN_BASELINE = Object.freeze([
  'scripts/check-board-parity.mjs',
  'scripts/check-control-contract.mjs',
  'scripts/check-design-lab.mjs',
  'scripts/check-error-surface.mjs',
  'scripts/check-framework-boundary.mjs',
  'scripts/check-git-path-quoting.mjs',
  'scripts/check-heavy-path.mjs',
  'scripts/check-icon-semantics.mjs',
  'scripts/check-ipc-sender-binding.mjs',
  'scripts/check-no-default-overwrite.mjs',
  'scripts/check-read-path-writes.mjs',
  'scripts/check-store-lifetime.mjs',
  'scripts/check-storyboard-owner.mjs',
  'scripts/check-supply-chain-pins.mjs',
  'scripts/check-walkthroughs.mjs',
])

// 检查脚本（含移至云端的检查）仍受原有仓库递归扫描棘轮约束。
export function prePushScriptFiles() {
  const { scripts } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  return [...new Set(contractGates(scripts).flatMap((name) => gateFiles(name, scripts)))]
    .filter((file) => !/(?:\.test\.|node-test)/.test(file) && fs.existsSync(file))
    .sort()
}

const ANCHOR_TEXT = /__dirname|import\.meta\.(?:url|dirname)|process\.cwd\b|\b(?:repoRoot|REPO_ROOT|ROOT)\b/
/** 把实参的路径值传出来的调用（拼路径 / 取目录 / 字符串处理 / 名字里带 root dir path repo 的辅助函数，如 findRepoRoot）；其余调用不钻实参。 */
const PATH_CALLEE = /^(?:join|resolve|dirname|relative|normalize|fileURLToPath|pathToFileURL|URL|String|replace|replaceAll|slice|split|concat|trim|toString|realpathSync|decodeURIComponent|at)$|root|dir|path|repo/i
const TEMP_TEXT = /mkdtemp|tmpdir|makeTemp|createTemp|makeTestTemp|tempDir|tmpDir|\bTEMP\b|useTempDir|withTemp/i
const SCOPE_DEPTH = 6

function parse(file, text) {
  const ts = loadTypeScript()
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[cm]?tsx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
}

/** 识别从仓库目录出发的 readdirSync，临时目录不计入。 */
function walkSites(file, text) {
  const ts = loadTypeScript()
  const ast = parse(file, text)
  const calleeName = (call) => {
    const expr = call.expression
    if (ts.isIdentifier(expr)) return expr.text
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text
    return ''
  }
  // 名字 → 所有初始值表达式（不分作用域；粗但够用：同名不同义最多多判成「锚在仓库」，由必红 / 必绿用例盯着）
  const initializers = new Map()
  // 函数名 → [{ params, calls }]
  const functionParams = new Map()
  const callSites = new Map()
  const addTo = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value) }
  const collect = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (ts.isIdentifier(node.name)) {
        addTo(initializers, node.name.text, node.initializer)
        if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) addTo(functionParams, node.name.text, node.initializer.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')))
      } else if (ts.isObjectBindingPattern(node.name) || ts.isArrayBindingPattern(node.name)) {
        for (const el of node.name.elements) if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) addTo(initializers, el.name.text, node.initializer)
      }
    }
    if (ts.isParameter(node) && node.initializer && ts.isIdentifier(node.name)) addTo(initializers, node.name.text, node.initializer)
    if (ts.isFunctionDeclaration(node) && node.name) addTo(functionParams, node.name.text, node.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')))
    if ((ts.isMethodDeclaration(node)) && ts.isIdentifier(node.name)) addTo(functionParams, node.name.text, node.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')))
    if (ts.isCallExpression(node)) addTo(callSites, calleeName(node), node)
    // 后赋值：let root; … root = path.resolve(__dirname)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) addTo(initializers, node.left.text, node.right)
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      if (ts.isVariableDeclarationList(node.initializer)) for (const d of node.initializer.declarations) if (ts.isIdentifier(d.name)) addTo(initializers, d.name.text, node.expression)
    }
    ts.forEachChild(node, collect)
  }
  collect(ast)

  /**
   * 路径表达式的叶子：只顺着「拼路径」的写法往里看（path.join / resolve / dirname 等、模板串、加号、三元、括号、对象字面量里的 cwd），
   * 不钻进任意函数调用的实参——writeAsset(mediaFixture(...)) 这种里的 __dirname 是读夹具文件内容用的，不是遍历的起点。
   * 返回 { ids: 要继续追的标识符, texts: 叶子文本（锚点 / 临时目录的判定对象） }。
   */
  const leaves = (expr, out = { ids: [], texts: [] }) => {
    if (!expr) return out
    if (ts.isIdentifier(expr)) { out.ids.push(expr); out.texts.push(expr.text); return out }
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr) || ts.isAwaitExpression(expr) || ts.isSpreadElement(expr) || (ts.isTypeAssertionExpression && ts.isTypeAssertionExpression(expr))) return leaves(expr.expression, out)
    if (ts.isPropertyAccessExpression(expr)) {
      const text = expr.getText(ast)
      if (/^(?:import\.meta|process\.env)/.test(text)) { out.texts.push(text); return out }
      out.texts.push(text)
      return leaves(expr.expression, out)
    }
    if (ts.isElementAccessExpression(expr)) return leaves(expr.expression, out)
    if (ts.isTemplateExpression(expr)) { for (const span of expr.templateSpans) leaves(span.expression, out); return out }
    if (ts.isBinaryExpression(expr)) { leaves(expr.left, out); leaves(expr.right, out); return out }
    if (ts.isConditionalExpression(expr)) { leaves(expr.whenTrue, out); leaves(expr.whenFalse, out); return out }
    if (ts.isArrayLiteralExpression(expr)) { for (const el of expr.elements) leaves(el, out); return out }
    if (ts.isObjectLiteralExpression(expr)) { for (const prop of expr.properties) if (ts.isPropertyAssignment(prop)) leaves(prop.initializer, out); return out }
    if (ts.isNewExpression(expr) || ts.isCallExpression(expr)) {
      const callee = expr.expression.getText(ast)
      out.texts.push(callee) // 叶子文本：callee（process.cwd / fs.mkdtempSync / os.tmpdir / makeTempDir …）
      const base = callee.split('.').pop()
      if (PATH_CALLEE.test(base) || PATH_CALLEE.test(callee)) {
        if (ts.isPropertyAccessExpression(expr.expression)) leaves(expr.expression.expression, out) // x.replace(...) 的 x
        for (const arg of expr.arguments ?? []) leaves(arg, out)
      }
      return out
    }
    out.texts.push(expr.getText(ast))
    return out
  }

  /**
   * 表达式的来路（内联同文件 const 初始值与函数形参的调用点实参）。返回 { anchor, temp }：
   * 同一个名字有多个来路时取「锚在仓库且不是临时目录」的那条（同名变量在别的用例里指向临时目录，不能把这处也带成临时）。
   */
  const trace = (expr, seen = new Set(), depth = 0) => {
    const result = { anchor: false, temp: false }
    if (depth > SCOPE_DEPTH || !expr) return result
    const { ids, texts } = leaves(expr)
    for (const text of texts) {
      if (ANCHOR_TEXT.test(text)) result.anchor = true
      if (TEMP_TEXT.test(text)) result.temp = true
    }
    for (const id of ids) {
      const name = id.text
      if (seen.has(name)) continue
      const branches = []
      const nextSeen = new Set([...seen, name])
      for (const init of initializers.get(name) ?? []) branches.push(trace(init, nextSeen, depth + 1))
      // 形参：追到同文件内所有调用点的对应实参
      for (const [fnName, paramLists] of functionParams) {
        for (const params of paramLists) {
          const index = params.indexOf(name)
          if (index < 0) continue
          for (const call of callSites.get(fnName) ?? []) branches.push(trace(call.arguments[index], nextSeen, depth + 1))
        }
      }
      const clean = branches.find((branch) => branch.anchor && !branch.temp)
      if (clean) { result.anchor = true; continue }
      for (const branch of branches) { result.anchor ||= branch.anchor; result.temp ||= branch.temp }
    }
    return result
  }

  const sites = []
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node)
      const line = ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1
      if (name === 'readdirSync') {
        const info = trace(node.arguments[0])
        const whole = node.arguments.length > 1 ? trace(node.arguments[node.arguments.length - 1]) : { anchor: false, temp: false }
        const anchor = info.anchor || whole.anchor
        const temp = info.temp || whole.temp
        sites.push({ line, kind: name, anchored: anchor && !temp })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return sites
}

export function repositoryWalkFiles(files, readSource = (file) => fs.readFileSync(file, 'utf8')) {
  return files.filter((file) => walkSites(file, readSource(file)).some((site) => site.kind === 'readdirSync' && site.anchored))
}

export function baselineProblems({ files, baseline = REPO_SCAN_BASELINE, readSource }) {
  const actual = new Set(repositoryWalkFiles(files, readSource))
  const expected = new Set(baseline)
  return [
    ...[...actual].filter((file) => !expected.has(file)).map((file) => `${file}：新增 readdirSync 仓库递归遍历，请改用 trackedFiles()`),
    ...[...expected].filter((file) => !actual.has(file)).map((file) => `${file}：冻结基线仍列此路径，但文件已迁走；同提交删除基线项`),
  ]
}

test('扫描脚本从实际检查命令推导，现有 readdirSync 路径与冻结基线一致', () => {
  assert.deepEqual(baselineProblems({ files: prePushScriptFiles() }), [])
})

test('反例：不在基线里的推送前检查写回 readdirSync 时点名文件', () => {
  const target = prePushScriptFiles().find((file) => !REPO_SCAN_BASELINE.includes(file))
  assert.ok(target, '门表应至少有一个已迁移脚本用于反例')
  const problems = baselineProblems({ files: [target], readSource: () => 'fs.readdirSync(repoRoot, { recursive: true })' })
  assert.ok(problems.some((problem) => problem.startsWith(`${target}：`)), problems.join('\n'))
})

test('反例：基线删掉仍在遍历的路径时点名文件', () => {
  const target = REPO_SCAN_BASELINE[0]
  const problems = baselineProblems({
    files: prePushScriptFiles(),
    baseline: REPO_SCAN_BASELINE.filter((file) => file !== target),
  })
  assert.ok(problems.some((problem) => problem.startsWith(`${target}：新增`)), problems.join('\n'))
})

test('反例：文件已迁走但冻结基线未删时点名文件', () => {
  const target = REPO_SCAN_BASELINE[0]
  const problems = baselineProblems({
    files: prePushScriptFiles(),
    readSource: (file) => file === target ? '' : fs.readFileSync(file, 'utf8'),
  })
  assert.ok(problems.some((problem) => problem.startsWith(`${target}：冻结`)), problems.join('\n'))
})

test('trackedFiles 过滤索引仍跟踪但磁盘已删除的文件', () => {
  const root = makeTempDir('nomi-tracked-deleted-')
  try {
    execFileSync('git', ['init', '-q'], { cwd: root })
    fs.writeFileSync(path.join(root, 'deleted.json'), 'deleted\n')
    execFileSync('git', ['add', 'deleted.json'], { cwd: root })
    fs.rmSync(path.join(root, 'deleted.json'))
    assert.deepEqual(trackedFiles({ cwd: root }), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('trackedFiles 只返回会进提交的文件，gitignore 产物不算', () => {
  const root = makeTempDir('nomi-tracked-scan-')
  try {
    execFileSync('git', ['init', '-q'], { cwd: root })
    fs.writeFileSync(path.join(root, '.gitignore'), 'ignored.json\n')
    fs.writeFileSync(path.join(root, 'ignored.json'), 'ignored\n')
    fs.writeFileSync(path.join(root, 'tracked.json'), 'tracked\n')
    execFileSync('git', ['add', '.gitignore', 'tracked.json'], { cwd: root })
    assert.deepEqual(trackedFiles({ cwd: root }), ['.gitignore', 'tracked.json'])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
