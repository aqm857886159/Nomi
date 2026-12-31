// check:concept-owners 的取证层：找「这件事在别处又写了一份」。
// 失败判定那种在 concept-owners-failure-scan.mjs，花钱批准那种在 concept-owners-approval.mjs，其余三种在这里。
import ts from 'typescript'
import { EQUALITY, PRODUCTION_ROOTS, isScannableSource, normalizePath, parseSource, rootOf, unwrapExpression } from './concept-owners-source.mjs'

export { PRODUCTION_ROOTS, isScannableSource, normalizePath, parseSource, rootOf } from './concept-owners-source.mjs'
export { FAILURE_DECISION_OWNER_FILES, findFailureDecisionBypass } from './concept-owners-failure-scan.mjs'

// ─── 身份比对 ─────────────────────────────────────────────────────────────────

/**
 * 已知的身份维度。**不是随便一个字段名**——这些是「认错了就会把另一个项目/窗口/会话当成自己」的那几个
 * （审计 docs/audit/2026-09-17-ownership-lifetime-census.md §2）。加维度要连同比对函数一起加。
 */
const IDENTITY_DIMENSIONS = new Set([
  'projectId', 'immutableProjectUuid', 'projectGeneration', 'canonicalRootDigest',
  'bindingId', 'surfaceInstanceId', 'portRevision', 'nonce',
  'webContentsId', 'processId', 'frameRoutingId',
])
/** 仓里只有这五个函数逐字比身份，各比哪几维写死在这里：多一个、少一维都红。要认身份就 import 它们。 */
export const IDENTITY_COMPARATOR_HOMES = Object.freeze({
  'electron/capabilityCore/canvasReadSurfaceRegistry.ts#sameSuspensionWire': ['nonce', 'portRevision', 'surfaceInstanceId'],
  'electron/shared/projectBinding.ts#sameProjectAgentBinding': ['immutableProjectUuid', 'projectGeneration', 'projectId'],
  'electron/shared/surfacePortBinding.ts#sameSurfaceFrameOwner': ['frameRoutingId', 'processId', 'webContentsId'],
  'electron/shared/surfacePortBinding.ts#sameSurfacePortBindingWire': ['bindingId', 'frameRoutingId', 'immutableProjectUuid', 'nonce', 'portRevision', 'processId', 'projectGeneration', 'projectId', 'surfaceInstanceId', 'webContentsId'],
  'electron/workspace/workspaceManifest.ts#sameCompleteIdentity': ['immutableProjectUuid', 'projectGeneration'],
})
const COMPARATOR_NAME = /^(same|matches)[A-Z]|^is[A-Z].*Same/
const MENTIONS_COMPARATOR = /\b(?:same|matches)[A-Z]|\bis[A-Z]\w*Same/

/**
 * 找「长得像身份比对」的函数：名字像比对（`same*` / `matches*` / `is*Same*`）、函数体里逐字比了
 * ≥2 个已知身份维度（`a.projectId === b.projectId`）。**从主人 import 就隐身**：
 * `return sameOwner(a, b)` 的函数体里没有维度字面量，扫描器看不到它——想不被判红，办法就是别再列字段。
 */
export function findIdentityComparators({ files, read }) {
  const found = []
  for (const file of files) {
    const rel = normalizePath(file)
    if (!isScannableSource(rel) || !PRODUCTION_ROOTS.includes(rootOf(rel))) continue
    const text = read(file)
    if (typeof text !== 'string' || !MENTIONS_COMPARATOR.test(text)) continue
    const source = parseSource(rel, text)
    const visit = (node) => {
      const fnName = (ts.isFunctionDeclaration(node) && node.name?.text)
        || (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
          && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
          ? node.name.text : null)
      if (fnName && COMPARATOR_NAME.test(fnName)) {
        const dimensions = new Set()
        const scan = (candidate) => {
          if (ts.isBinaryExpression(candidate)
            && (candidate.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
              || candidate.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) {
            for (const side of [candidate.left, candidate.right]) {
              if (ts.isPropertyAccessExpression(side) && IDENTITY_DIMENSIONS.has(side.name.text)) dimensions.add(side.name.text)
              if (ts.isElementAccessExpression(side) && ts.isStringLiteralLike(side.argumentExpression)
                && IDENTITY_DIMENSIONS.has(side.argumentExpression.text)) dimensions.add(side.argumentExpression.text)
            }
          }
          ts.forEachChild(candidate, scan)
        }
        scan(node)
        if (dimensions.size >= 2) found.push({ path: rel, symbol: fnName, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, dimensions: [...dimensions].sort() })
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return found.sort((left, right) => `${left.path}::${left.symbol}`.localeCompare(`${right.path}::${right.symbol}`))
}

/** 那张表之外的比对、和表里对不上的比对（维度变了、改成委托、改名、删了）。 */
export function findIdentityDrift({ files, read, homes = IDENTITY_COMPARATOR_HOMES }) {
  const found = findIdentityComparators({ files, read })
  const siteOf = new Map(found.map((site) => [`${site.path}#${site.symbol}`, site]))
  const extra = found.filter((site) => !homes[`${site.path}#${site.symbol}`]).map((site) => ({ ...site, value: `比了 ${site.dimensions.join(' / ')}` }))
  const drifted = Object.entries(homes).flatMap(([home, expected]) => {
    const site = siteOf.get(home)
    if (site?.dimensions.join() === expected.join()) return []
    const [file, symbol] = home.split('#')
    return [{ path: file, symbol, line: site?.line, value: `该比 ${expected.join(' / ')}，现在比 ${site?.dimensions.join(' / ') || '（不逐字比了）'}` }]
  })
  return [...extra, ...drifted]
}

// shortcut: 仅识别已知 AST 形状，出现新旁路时升级为不暴露账本的读取接口。
export function findShotJobSelections({ files, read }) {
  const found = []
  for (const file of files) {
    if (!isScannableSource(file) || !PRODUCTION_ROOTS.includes(rootOf(file))) continue
    const text = read(file)
    if (!text || !/\b(?:jobs|ProductionJob|jobsForShot)\b/.test(text)) continue
    const rel = normalizePath(file)
    if (rel === 'electron/shared/productionShotJobs.ts') continue
    const source = parseSource(rel, text)
    const producers = new Set(['jobsForShot'])
    const scopes = new Map()
    const scopeOf = (node) => {
      for (let at = node; at; at = at.parent) {
        if (ts.isSourceFile(at) || ts.isBlock(at) || ts.isFunctionLike(at)) return at
      }
    }
    const bind = (node, name, value) => {
      const scope = scopeOf(node.parent)
      if (!scopes.has(scope)) scopes.set(scope, new Map())
      scopes.get(scope).set(name, value)
    }
    const collect = (node) => {
      if (ts.isImportSpecifier(node) && (node.propertyName ?? node.name).text === 'jobsForShot') producers.add(node.name.text)
      if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
        if (ts.isIdentifier(node.name)) bind(node, node.name.text, node)
        else if (ts.isObjectBindingPattern(node.name)) {
          for (const element of node.name.elements) {
            if (ts.isIdentifier(element.name) && (element.propertyName ?? element.name).getText(source) === 'jobs') {
              bind(node, element.name.text, { ledgerBinding: true })
            }
          }
        }
      }
      ts.forEachChild(node, collect)
    }
    collect(source)
    const declarationOf = (node) => {
      for (let at = node.parent; at; at = at.parent) {
        const declaration = scopes.get(at)?.get(node.text)
        if (declaration) return declaration
      }
    }
    const isJobListCall = (expression) => {
      let callee = unwrapExpression(expression)
      const seen = new Set()
      while (callee && ts.isIdentifier(callee) && !seen.has(callee.text)) {
        if (producers.has(callee.text)) return true
        seen.add(callee.text)
        callee = unwrapExpression(declarationOf(callee)?.initializer)
      }
      return Boolean(callee && ((ts.isPropertyAccessExpression(callee) && callee.name.text === 'jobsForShot')
        || (ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression) && callee.argumentExpression.text === 'jobsForShot')))
    }
    const ledger = (expression, seen = new Set()) => {
      const node = unwrapExpression(expression)
      if (!node || seen.has(node)) return false
      seen.add(node)
      if (ts.isPropertyAccessExpression(node)) return node.name.text === 'jobs'
      if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text === 'jobs'
      if (ts.isIdentifier(node)) {
        const declaration = declarationOf(node)
        return Boolean(declaration && (declaration.ledgerBinding
          || (declaration.type && /(?:ProductionJob\s*\[|(?:ReadonlyArray|Array)\s*<\s*ProductionJob\b|ProductionRun\s*\[\s*['"]jobs['"])/.test(declaration.type.getText(source)))
          || ledger(declaration.initializer, seen)))
      }
      if (ts.isArrayLiteralExpression(node)) return node.elements.some((item) => ts.isSpreadElement(item) && ledger(item.expression, seen))
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
        return ledger(node.left, seen) || ledger(node.right, seen)
      }
      if (ts.isCallExpression(node) && isJobListCall(node.expression)) return true
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && node.expression.getText(source) === 'Array.from') return ledger(node.arguments[0], seen)
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ['filter', 'slice', 'sort', 'toSorted', 'reverse', 'toReversed'].includes(node.expression.name.text)) {
        return ledger(node.expression.expression, seen)
      }
      return false
    }
    const symbolOf = (node) => {
      for (let at = node.parent; at; at = at.parent) {
        if (!ts.isFunctionLike(at)) continue
        if (at.name && ts.isIdentifier(at.name)) return at.name.text
        if (ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) return at.parent.name.text
      }
      return '<inline>'
    }
    const visit = (node) => {
      let selection = ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && ledger(node.initializer)
      selection ||= ts.isElementAccessExpression(node) && ledger(node.expression)
        && /^(?:0|-1)$|\.length\s*-\s*1$/.test(node.argumentExpression.getText(source))
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ledger(node.expression.expression)) {
        const method = node.expression.name.text
        const predicate = node.arguments.map((arg) => arg.getText(source)).join(' ')
        const callback = node.arguments[0]
        const numericFold = node.arguments[1] && ts.isNumericLiteral(unwrapExpression(node.arguments[1]))
          && callback && ts.isArrowFunction(callback) && ts.isCallExpression(callback.body)
          && /^Math\.(?:max|min)$/.test(callback.body.expression.getText(source))
        selection ||= ['at', 'pop', 'shift'].includes(method)
          || (['find', 'findLast'].includes(method) && /\b(?:shotId|shotNodeId|nodeId)\b/.test(predicate) && !/\bjobId\b/.test(predicate))
          || (method === 'reduce' && /\b(?:attempt|createdAt|updatedAt)\b/.test(predicate) && !numericFold)
      }
      if (selection) {
        const symbol = symbolOf(node)
        // 已登记的专用问题：冻结合同内重做、整个 Run 最近活动导航。它们不按镜/节点挑当前任务。
        const specialized = (rel === 'electron/productionRun/prepareProductionGenerationAuthorization.ts' && symbol === 'latestJobFor')
          || (rel === 'src/workbench/production/productionRunView.ts' && symbol === 'latestJob')
          || (rel === 'src/workbench/production/useProductionStatus.ts' && symbol === 'useProductionStatus')
          || (rel === 'electron/productionRun/productionGenerationHistory.ts' && symbol === 'findGenerationExecutionJob')
          || (rel === 'electron/productionRun/productionGenerationAuthorizationState.ts' && symbol === 'deriveGenerationReauthorizationState')
          || (rel === 'electron/productionRun/productionGenerationSeal.ts' && symbol === 'applyGenerationSeal')
          || (rel === 'electron/productionRun/singleShotRunLifecycle.ts' && symbol === 'markSingleShotCompleted')
          || (rel === 'electron/productionRun/submissionIntent.ts' && ['inspect', 'claim'].includes(symbol))
        if (!specialized) found.push({ path: rel, symbol, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 })
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return found
}

// ─── 重发放行旁路（canvas.shot-run：失败后再发一次只由主进程一处定）──────────────
/** 「结果未知」这张状态表的唯一住处；别处按状态自列这两个就是第二份清单。 */
export const OPEN_AS_OWNER_FILE = 'electron/shared/productionJobOpenAs.ts'
const RESULT_UNKNOWN_STATES = ['submission_unknown', 'reconciling']
/**
 * 标「已收尾」（放掉节点占用）只许在这几处：自己收尾、撤回还没交的出价、交给观察者、找回后摇铃——
 * 以及唯一一处替别的 Run 放：重发主人的准入（`assertNodeIdle`，只放决定号里那几笔）。
 */
export const OCCUPANCY_RELEASE_OWNERS = new Map([
  ['electron/capabilityCore/appIntegrationCanvasShot.ts', new Set(['settle', 'withdrawConsent', 'assertNodeIdle', 'handOff'])],
  ['electron/capabilityCore/canvasShotSettledBell.ts', null],
  ['electron/productionRun/canvasShotRunIndex.ts', null],
])
const OCCUPANCY_RELEASE = 'markCanvasRunSettled'
const OCCUPANCY_MODULE = /(?:^|\/)canvasShotRunIndex(?:\.[cm]?[jt]s)?$/
const LIST_BUILDERS = ['assign', 'concat', 'of', 'from']

/**
 * 两个落点，都锚在落点不锚名字：
 * - `result-unknown-list`：主人表之外，一个字面量清单（数组 / Set / `||` 比较链 / 展开 / Object.assign / concat）里的状态恰好是
 *   「结果未知」那两个——改名、内联、常量别名、属性赋值、展开拼接都会把同一组字面量带进来；
 * - `occupancy-release`：主人之外拿到「标已收尾」这个写口（具名 / 改名 / 整模块 / 动态 import），或主人文件里在登记的函数之外碰它。
 */
export function findResendOwnerBypass({ files, read }) {
  const found = []
  for (const file of files) {
    const rel = normalizePath(file)
    if (!isScannableSource(rel) || !PRODUCTION_ROOTS.includes(rootOf(rel))) continue
    const text = read(rel)
    if (typeof text !== 'string') continue
    const listCandidate = rel !== OPEN_AS_OWNER_FILE && RESULT_UNKNOWN_STATES.every((state) => text.includes(state))
    const owners = OCCUPANCY_RELEASE_OWNERS.get(rel)
    const releaseCandidate = owners !== null && (text.includes(OCCUPANCY_RELEASE) || text.includes('canvasShotRunIndex'))
    if (!listCandidate && !releaseCandidate) continue
    const source = parseSource(rel, text)
    const report = (node, shape) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      if (found.some((item) => item.path === rel && item.line === line && item.shape === shape)) return
      found.push({ path: rel, line, symbol: enclosing(node), shape, value: node.getText(source).slice(0, 120) })
    }
    const enclosing = (node) => {
      for (let at = node.parent; at; at = at.parent) {
        if (ts.isFunctionDeclaration(at) && at.name) return at.name.text
        if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) return at.parent.name.text
        if (ts.isMethodDeclaration(at) && at.name && ts.isIdentifier(at.name)) return at.name.text
      }
      return '<module>'
    }
    // 同一文件里的常量：名字 → 初值（别名、展开、拼接都顺着它解）。
    const constants = new Map()
    const collect = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, node.initializer)
      ts.forEachChild(node, collect)
    }
    collect(source)
    const members = (expression, seen = new Set()) => {
      const node = unwrapExpression(expression)
      const out = new Set()
      if (!node || seen.has(node)) return out
      seen.add(node)
      const add = (child) => { for (const value of members(child, seen)) out.add(value) }
      if (ts.isStringLiteralLike(node)) out.add(node.text)
      else if (ts.isIdentifier(node) && constants.has(node.text)) add(constants.get(node.text))
      else if (ts.isArrayLiteralExpression(node)) node.elements.forEach((element) => add(ts.isSpreadElement(element) ? element.expression : element))
      else if (ts.isNewExpression(node) && node.arguments?.length) add(node.arguments[0])
      else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && LIST_BUILDERS.includes(node.expression.name.text)) {
        if (node.expression.name.text === 'concat') add(node.expression.expression)
        node.arguments.forEach(add)
      } else if (ts.isBinaryExpression(node) && ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(node.operatorToken.kind) || EQUALITY.has(node.operatorToken.kind))) {
        add(node.left); add(node.right)
      }
      return out
    }
    const isResultUnknownList = (node) => {
      const values = members(node)
      return RESULT_UNKNOWN_STATES.every((state) => values.has(state)) && [...values].every((value) => RESULT_UNKNOWN_STATES.includes(value))
    }
    const orChainTop = (node) => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken
      && !(ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    const listShape = (node) => ts.isArrayLiteralExpression(node) || ts.isNewExpression(node) || orChainTop(node)
      || (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && LIST_BUILDERS.includes(node.expression.name.text))
    // 数组里套着的、被展开 / 拼接的子清单不重复报：只报最外层那一个。
    const insideReportedList = (node) => {
      for (let at = node.parent; at; at = at.parent) if (listShape(at) && isResultUnknownList(at)) return true
      return false
    }
    const releaseAllowed = (node) => owners !== undefined && owners.has(enclosing(node))
    const localNames = new Set([OCCUPANCY_RELEASE])
    const visit = (node) => {
      if (listCandidate && listShape(node) && isResultUnknownList(node) && !insideReportedList(node)) report(node, 'result-unknown-list')
      if (releaseCandidate) {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && OCCUPANCY_MODULE.test(node.moduleSpecifier.text)) {
          const bindings = node.importClause?.namedBindings
          if (bindings && ts.isNamespaceImport(bindings) && owners === undefined) report(node, 'occupancy-release')
          if (bindings && ts.isNamedImports(bindings)) {
            for (const element of bindings.elements) {
              if ((element.propertyName ?? element.name).text !== OCCUPANCY_RELEASE) continue
              localNames.add(element.name.text)
              if (owners === undefined) report(element, 'occupancy-release')
            }
          }
        } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && OCCUPANCY_MODULE.test(node.arguments[0].text) && owners === undefined) {
          report(node, 'occupancy-release')
        } else if (ts.isIdentifier(node) && localNames.has(node.text) && !ts.isImportSpecifier(node.parent)
          && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) && !releaseAllowed(node)) {
          report(node, 'occupancy-release')
        } else if (((ts.isPropertyAccessExpression(node) && node.name.text === OCCUPANCY_RELEASE)
          || (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === OCCUPANCY_RELEASE))
          && !releaseAllowed(node)) {
          report(node, 'occupancy-release')
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return found.sort((left, right) => `${left.path}:${left.line}`.localeCompare(`${right.path}:${right.line}`))
}
