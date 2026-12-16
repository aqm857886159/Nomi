// 夜跑走查的证据目录只有一个读口：tests/ux/_walkEvidence.mjs 的 walkEvidenceDir（2026-12-17）。
// 11-24 七条走查迁到这个读口（docs/fixes/2026-11-24-nightly-walk-prerequisites），当时没上门岗；12-16 新写的
// agent-errorbar-failure-table 又自己读 --out、不给就断言失败，夜跑无参一跑即红（run 49820308325）。
// 这里把「走查亲手读 --out」的几种写法认出来，由 scripts/nightly-walk-selection.node-test.mjs 对夜跑清单逐条判红。
// 为什么是门岗、不是写不出来：走查是各自独立的 node 入口脚本，能直接读全局 process.argv；要让它物理上读不到，
// 得把约 480 条走查改成由统一启动器注入参数，那是另一场重构。
// 只认「读」：把自己的证据目录用 '--out', out 转交给驱动或子进程是转交，不算。
// 单独成文件、不并进 nightly-walk-selection.mjs：那个文件在夜跑装依赖之前就要被加载（--manifest），不能静态引 typescript。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { nightlyWalkInventory } from './nightly-walk-selection.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ARGV_PARSERS = new Set(['parseDriverArgs', 'parseArgs'])
const ARGV_READ_METHODS = new Set(['indexOf', 'lastIndexOf', 'includes', 'startsWith', 'endsWith', 'split', 'replace', 'replaceAll', 'findIndex'])
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken])

/** 一份走查里亲手读 --out 的地方（取值、比对、找下标、按名取参）。 */
export function ownEvidenceFlagReads(text, fileName = 'walk.mjs') {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1
  const calleeName = (call) => ts.isIdentifier(call.expression) ? call.expression.text : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null
  const isProcessArgv = (node) => ts.isPropertyAccessExpression(node) && node.name.text === 'argv' && ts.isIdentifier(node.expression) && node.expression.text === 'process'
  const argvNames = new Set()
  const readers = new Set()
  const fromArgv = (node) => {
    let found = false
    const walk = (child) => {
      if (found) return
      const namedArgv = ts.isIdentifier(child) && argvNames.has(child.text) && !(ts.isPropertyAccessExpression(child.parent) && child.parent.name === child)
      if (isProcessArgv(child) || namedArgv || (ts.isCallExpression(child) && ARGV_PARSERS.has(calleeName(child)))) found = true
      else ts.forEachChild(child, walk)
    }
    walk(node)
    return found
  }
  const boundNames = (name) => ts.isIdentifier(name) ? [name.text]
    : ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name) ? name.elements.flatMap((element) => ts.isOmittedExpression(element) ? [] : boundNames(element.name)) : []
  // 不动点：哪些变量出自命令行，哪些本地函数是「按名取参」（函数体读命令行）。
  for (let changed = true; changed;) {
    changed = false
    const collect = (node) => {
      if (ts.isVariableDeclaration(node) && node.initializer) {
        const fn = ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer) ? node.initializer : null
        if (fn && ts.isIdentifier(node.name)) {
          if (!readers.has(node.name.text) && fromArgv(fn.body)) { readers.add(node.name.text); changed = true }
        } else if (!fn && fromArgv(node.initializer)) {
          for (const name of boundNames(node.name)) if (!argvNames.has(name)) { argvNames.add(name); changed = true }
        }
      }
      if (ts.isFunctionDeclaration(node) && node.name && node.body && !readers.has(node.name.text) && fromArgv(node.body)) { readers.add(node.name.text); changed = true }
      ts.forEachChild(node, collect)
    }
    collect(source)
  }
  const reads = []
  const read = (node, detail) => reads.push({ line: lineOf(node), detail })
  const isOutFlag = (node) => ts.isStringLiteralLike(node) && (node.text === '--out' || node.text.startsWith('--out='))
  const firstArgOfReader = (node) => ts.isCallExpression(node.parent) && node.parent.arguments[0] === node && ts.isIdentifier(node.parent.expression) && readers.has(node.parent.expression.text)
  const visit = (node) => {
    if (isOutFlag(node)) {
      const parent = node.parent
      if (ts.isBinaryExpression(parent) && EQUALITY.has(parent.operatorToken.kind)) read(node, `拿 '${node.text}' 比对参数`)
      else if (ts.isCaseClause(parent)) read(node, `case '${node.text}'`)
      else if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && ARGV_READ_METHODS.has(parent.expression.name.text) && parent.arguments.includes(node)) read(node, `.${parent.expression.name.text}('${node.text}')`)
      else if (firstArgOfReader(node)) read(node, `${parent.expression.text}('${node.text}')`)
    }
    if (ts.isStringLiteralLike(node) && node.text === 'out' && firstArgOfReader(node)) read(node, `${node.parent.expression.text}('out')`)
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'out' && fromArgv(node.expression)) read(node, node.getText(source))
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'out' && fromArgv(node.expression)) read(node, node.getText(source))
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer && fromArgv(node.initializer)
      && node.name.elements.some((element) => (element.propertyName ?? element.name).getText(source) === 'out')) read(node, '从命令行解构出 out')
    if (ts.isCallExpression(node) && calleeName(node) === 'parseArgs' && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
      const options = node.arguments[0].properties.find((property) => ts.isPropertyAssignment(property) && property.name.getText(source) === 'options')
      if (options && ts.isObjectLiteralExpression(options.initializer) && options.initializer.properties.some((property) => property.name?.getText(source) === 'out')) read(node, 'parseArgs({ options: { out } })')
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return [...new Map(reads.map((entry) => [`${entry.line} ${entry.detail}`, entry])).values()]
}

/** 性能仪器：tests/perf/scenarios 里 node-json-bench 的 --instrument。它们的 --out 是测量协议的结果文件、不是证据目录；由场景登记派生，不手写名单。 */
function perfInstruments(root) {
  const dir = path.join(root, 'tests/perf/scenarios')
  if (!fs.existsSync(dir)) return new Set()
  return new Set(fs.readdirSync(dir).filter((name) => name.endsWith('.json')).flatMap((name) => {
    const { script, args = [] } = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
    const at = args.indexOf('--instrument')
    return script === 'tests/perf/node-json-bench.mjs' && at >= 0 ? [path.normalize(args[at + 1])] : []
  }))
}

/** 夜跑清单里亲手读 --out 的走查：`<文件>:<行> <写法>`，空数组 = 都从 walkEvidenceDir 拿证据目录。 */
export function nightlyEvidenceFlagViolations(root = repoRoot) {
  const instruments = perfInstruments(root)
  return nightlyWalkInventory({ root }).filter((file) => !instruments.has(path.normalize(file)))
    .flatMap((file) => ownEvidenceFlagReads(fs.readFileSync(path.join(root, file), 'utf8'), file).map(({ line, detail }) => `${file}:${line} ${detail}`))
}
