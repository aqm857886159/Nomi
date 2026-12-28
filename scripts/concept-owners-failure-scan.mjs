import ts from 'typescript'
import { EQUALITY, PRODUCTION_ROOTS, isScannableSource, mentionsAny, normalizePath, parseSource, rootOf, unwrapExpression } from './concept-owners-source.mjs'

// ─── 失败判定旁路（diagnostics.generation-failure-decision）─────────────────────
export const FAILURE_DECISION_OWNER_FILES = new Set([
  'electron/shared/observability/errorTaxonomy.ts', 'electron/shared/observability/errorTaxonomyDomains.ts',
  'electron/shared/generationFailureWire.ts', 'electron/shared/generationFailureDetect.ts',
  'electron/shared/generationFailureCopy.ts',
])
const FAILURE_FAMILY = new Set([
  'classifyGenerationError', 'GenerationErrorReport', 'GenerationErrorAction',
  'decideProblem', 'projectDomainProblem', 'NomiProblemDetails', 'projectGenerationFailure', 'failureActionsFor',
  'narrateGenerationError', 'buildToolErrorOutcome', 'confirmPublicError', 'generationFailureActions',
])
const FAILURE_FIELDS = new Set(['kind', 'code', 'class', 'errorCode', 'publicCode', 'primary', 'secondary', 'vendorSide'])
const FAILURE_COPY_FIELDS = new Set([...FAILURE_FIELDS, 'reason', 'hint', 'key', 'recoveryActions', 'nextActions'])
const FAILURE_PRODUCERS = new Set(['decideProblem', 'projectDomainProblem', 'classifyGenerationError', 'projectGenerationFailure', 'buildToolErrorOutcome', 'confirmPublicError', 'failureActionsFor', 'generationFailureActions'])
const RAW_NAME = /(?:message|raw|msg|text|stderr)$/i
const RAW_METHODS = new Set(['includes', 'indexOf', 'startsWith', 'endsWith', 'match', 'matchAll', 'test', 'search', 'exec'])

/** 跟踪原文到判断、判断到判定字段；原文仅用于显示或传给主人不算第二次判定。 */
export function findFailureDecisionBypass({ files, read }) {
  const found = []
  for (const file of files) {
    const rel = normalizePath(file)
    if (!isScannableSource(rel) || !PRODUCTION_ROOTS.includes(rootOf(rel)) || FAILURE_DECISION_OWNER_FILES.has(rel)) continue
    const text = read(rel)
    if (typeof text !== 'string') continue
    if (!mentionsAny(text, FAILURE_FAMILY)) continue
    const source = parseSource(rel, text)
    // 用 TS 的词法绑定区分别名与同名局部变量；不加载依赖或类型库。
    const host = { getSourceFile: (name) => name === rel ? source : undefined, getDefaultLibFileName: () => '',
      writeFile() {}, getCurrentDirectory: () => '', getDirectories: () => [], fileExists: (name) => name === rel,
      readFile: (name) => name === rel ? text : undefined, getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true, getNewLine: () => '\n' }
    const checker = ts.createProgram([rel], { noResolve: true, noLib: true }, host).getTypeChecker()
    const producers = new Set(FAILURE_PRODUCERS)
    const decisionTypes = new Set(['NomiProblemDetails', 'GenerationErrorReport'])
    let family = false
    const findFamily = (node) => {
      if (ts.isIdentifier(node) && FAILURE_FAMILY.has(node.text)) family = true
      if (ts.isImportSpecifier(node)) {
        const imported = (node.propertyName ?? node.name).text
        if (FAILURE_PRODUCERS.has(imported)) producers.add(node.name.text)
        if (decisionTypes.has(imported)) decisionTypes.add(node.name.text)
      }
      ts.forEachChild(node, findFamily)
    }
    findFamily(source)
    const writes = new Map()
    const collectWrites = (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
        const symbol = checker.getSymbolAtLocation(node.left)
        if (!symbol) return
        if (!writes.has(symbol)) writes.set(symbol, [])
        writes.get(symbol).push(node)
      }
      ts.forEachChild(node, collectWrites)
    }
    collectWrites(source)
    const member = (node) => ts.isPropertyAccessExpression(node) ? node.name.text
      : ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : ''
    const callee = (node) => ts.isIdentifier(node) ? node.text : member(node)
    const symbolOfIdentifier = (node) => ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)
    const declarations = (node) => symbolOfIdentifier(node)?.declarations ?? []
    // raw / judgment / decision / controlled 问的都是「走得到吗」：一次查询共用一份 seen，每个节点只走一遍，结果不变。
    // 按岔口各复制一份 seen，几个互相引用的变量就会让同一段代码被走上指数遍（云端跑满半小时被停）。只有 displayRaw 要两边都成立，才各带一份。
    const anyChild = (node, predicate, seen) => ts.forEachChild(node, (child) => predicate(child, seen) || undefined) || false
    const fromDeclaration = (node, predicate, seen) => declarations(node).map((declaration) => {
      if (declaration.initializer) return predicate(declaration.initializer, seen)
      if (ts.isBindingElement(declaration)) {
        const binding = declaration.parent.parent
        return binding.initializer && predicate(binding.initializer, seen)
      }
      return false
    }).find(Boolean) || false
    const raw = (expression, seen = new Set()) => {
      const node = unwrapExpression(expression)
      if (!node || seen.has(node)) return false
      seen.add(node)
      if (['raw', 'message'].includes(member(node))) return true
      if (FAILURE_COPY_FIELDS.has(member(node)) && decision(node.expression)) return false
      if (ts.isCallExpression(node) && producers.has(callee(node.expression))) return false
      if (ts.isIdentifier(node)) {
        if (declarations(node).some((d) => ts.isBindingElement(d) && ['raw', 'message'].includes((d.propertyName ?? d.name).getText(source)))) return true
        if (fromDeclaration(node, raw, seen)) return true
        return RAW_NAME.test(node.text) && declarations(node).some((d) => ts.isParameter(d))
      }
      if (ts.isCallExpression(node) && callee(node.expression) === 'String' && node.arguments.some((arg) => /^(?:e|err|error)$/i.test(arg.getText(source)))) return true
      return anyChild(node, raw, seen)
    }
    const displayRaw = (expression, seen = new Set()) => {
      const node = unwrapExpression(expression)
      if (!node || seen.has(node)) return false
      seen.add(node)
      if (['raw', 'message'].includes(member(node))) return true
      if (ts.isStringLiteralLike(node)) return node.text === ''
      if (ts.isIdentifier(node)) return fromDeclaration(node, displayRaw, seen)
        || (RAW_NAME.test(node.text) && declarations(node).some((d) => ts.isParameter(d)))
      if (ts.isConditionalExpression(node)) return displayRaw(node.whenTrue, new Set(seen)) && displayRaw(node.whenFalse, new Set(seen))
      if (ts.isCallExpression(node) && ['trim', 'slice', 'substring', 'replace', 'replaceAll'].includes(member(node.expression))) return displayRaw(node.expression.expression, seen)
      return false
    }
    const judgment = (expression, seen = new Set()) => {
      const node = unwrapExpression(expression)
      if (!node || seen.has(node)) return false
      seen.add(node)
      if (ts.isConditionalExpression(node) && displayRaw(node)) return false
      if (ts.isIdentifier(node)) return fromDeclaration(node, judgment, seen) || writtenFrom(symbolOfIdentifier(node), seen)
      if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind) && (raw(node.left) || raw(node.right))) return node
      if (ts.isCallExpression(node) && RAW_METHODS.has(member(node.expression)) && raw(node)) return node
      return anyChild(node, judgment, seen)
    }
    const writtenFrom = (symbol, seen) => {
      if (!symbol || seen.has(symbol)) return false
      seen.add(symbol)
      return (writes.get(symbol) ?? []).map((write) => judgment(write.right, seen) || controlled(write, seen)).find(Boolean) || false
    }
    const decision = (expression, seen = new Set()) => {
      const node = unwrapExpression(expression)
      if (!node || seen.has(node)) return false
      seen.add(node)
      if (ts.isCallExpression(node) && producers.has(callee(node.expression))) return true
      if (ts.isIdentifier(node)) {
        if (declarations(node).some((d) => d.type && [...decisionTypes].some((name) => new RegExp(`\\b${name}\\b`).test(d.type.getText(source))))) return true
        return fromDeclaration(node, decision, seen)
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return decision(node.expression, seen)
      return ts.isObjectLiteralExpression(node) && node.properties.some((p) => ts.isSpreadAssignment(p) && decision(p.expression, seen))
    }
    const controlled = (node, seen = new Set()) => {
      for (let at = node.parent; at && !ts.isFunctionLike(at); at = at.parent) {
        if (ts.isIfStatement(at)) { const origin = judgment(at.expression, seen); if (origin) return origin }
        if (ts.isConditionalExpression(at) && at.condition !== node) { const origin = judgment(at.condition, seen); if (origin) return origin }
        if (ts.isCaseBlock(at) && raw(at.parent.expression)) return at.parent.expression
      }
      return false
    }
    const reported = new Set()
    const report = (node, shape) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      const identity = `${line}:${shape}`
      if (reported.has(identity)) return
      reported.add(identity)
      let symbol = '<module>'
      for (let at = node.parent; at; at = at.parent) {
        if (!ts.isFunctionLike(at)) continue
        symbol = at.name?.getText(source) ?? (ts.isVariableDeclaration(at.parent) ? at.parent.name.getText(source) : '<callback>')
        break
      }
      found.push({ path: rel, line,
        symbol, shape, value: node.getText(source).slice(0, 120) })
    }
    const visit = (node) => {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
        && FAILURE_FIELDS.has(member(node.left)) && decision(node.left.expression)) report(node, 'decision-field-write')
      if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
        const name = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) ? node.name.text : ''
        const value = ts.isPropertyAssignment(node) ? node.initializer : node.name
        const spreadDecision = ts.isObjectLiteralExpression(node.parent) && node.parent.properties.some((p) => ts.isSpreadAssignment(p) && decision(p.expression))
        if (FAILURE_FIELDS.has(name) && spreadDecision && !(member(value) === name && decision(value.expression))) report(node, 'decision-field-override')
        else if (family && FAILURE_COPY_FIELDS.has(name)) {
          const origin = judgment(value) || controlled(node)
          if (origin) report(origin, 'raw-judgment-to-decision')
        }
      }
      if (family && ts.isCallExpression(node) && ['classifyGenerationError', 'decideProblem'].includes(callee(node.expression))) {
        const first = node.arguments[0] && unwrapExpression(node.arguments[0])
        const message = first && ts.isObjectLiteralExpression(first)
          ? first.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(source) === 'message')?.initializer : first
        if (message && ts.isStringLiteralLike(message) && message.text.trim()) report(node, 'synthetic-rejudge')
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return found.sort((left, right) => `${left.path}:${left.line}`.localeCompare(`${right.path}:${right.line}`))
}
