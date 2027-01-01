import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { readTreeSnapshot } from './lib/walkthroughBaselineGuard.mjs'

const DEFAULT_ROOTS = ['src', 'electron']
const SOURCE_EXTENSION = /\.(?:ts|tsx|mts|cts)$/
const SKIP_PATH = /(?:^|\/)(?:node_modules|dist|release|\.tmp)(?:\/|$)|\.(?:test|spec)\.[^.]+$/

const LIFECYCLE = new Set([
  'idle',
  'pending',
  'queued',
  'waiting',
  'loading',
  'running',
  'active',
  'streaming',
  'drafting',
  'preparing',
  'recording',
  'converting',
  'generating',
  'testing',
  'repairing',
  'verifying',
  'compiling',
  'done',
  'success',
  'succeeded',
  'complete',
  'completed',
  'finished',
  'finale',
  'ready',
  'verified',
  'working',
  'ok',
  'partial',
  'error',
  'fail',
  'failed',
  'failure',
  'cancelled',
  'cancelling',
  'canceled',
  'stopped',
  'aborted',
  'recoverable',
  'retrying',
  'timeout',
  'skipped',
  'denied',
  'rejected',
  'approved',
])
const SEMANTIC_OWNER_TOKENS = new Set([
  'status',
  'statuses',
  'state',
  'states',
  'phase',
  'phases',
  'stage',
  'stages',
  'step',
  'steps',
  'lifecycle',
  'lifecycles',
  'health',
  'outcome',
  'outcomes',
])
/**
 * 线上错误码的 canonical owner（C4，2026-09-18）。
 *
 * 为什么是「读文件」而不是在这里再列一遍码：这条规则本身就是治「同一套码手抄 15 份」的，
 * 门岗自己抄第 16 份是最没资格的那一份。owner 加一个码、拆一个码，扫描器当场跟上。
 */
const CANONICAL_ERROR_CODE_OWNERS = [
  ['electron/shared/surfacePortBinding.ts', 'SURFACE_PORT_WIRE_ERROR_CODE_LIST'],
  ['electron/shared/integrationContract.ts', 'INTEGRATION_ERROR_CODES'],
  ['electron/shared/observability/errorTaxonomyDomains.ts', 'LANE_ERROR_CODES'],
]

const TYPE_SELECTOR_ARGUMENTS = new Map([
  ['Exclude', new Set([1])],
  ['Extract', new Set([1])],
  ['Omit', new Set([1])],
  ['Pick', new Set([1])],
])

function walk(directory, output = []) {
  if (!fs.existsSync(directory)) return output
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    const normalized = fullPath.split(path.sep).join('/')
    if (SKIP_PATH.test(normalized)) continue
    if (entry.isDirectory()) walk(fullPath, output)
    else if (SOURCE_EXTENSION.test(entry.name)) output.push(fullPath)
  }
  return output
}

function scriptKind(file) {
  return file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
}

export function unwrapStaticExpression(node) {
  let current = node
  while (
    current &&
    (ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isSatisfiesExpression(current))
  ) {
    current = current.expression
  }
  return current
}

export function staticStringExpression(node) {
  const current = unwrapStaticExpression(node)
  if (!current) return null
  if (ts.isStringLiteralLike(current) || ts.isNoSubstitutionTemplateLiteral(current)) return current.text
  if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticStringExpression(current.left)
    const right = staticStringExpression(current.right)
    return left === null || right === null ? null : left + right
  }
  if (ts.isTemplateExpression(current)) {
    let value = current.head.text
    for (const span of current.templateSpans) {
      const expression = staticStringExpression(span.expression)
      if (expression === null) return null
      value += expression + span.literal.text
    }
    return value
  }
  return null
}

export function createStaticResolver(sourceFile) {
  const bindings = new Map()

  function collect(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      bindings.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, collect)
  }
  collect(sourceFile)

  function expression(node, seen = new Set()) {
    const current = unwrapStaticExpression(node)
    if (!current || !ts.isIdentifier(current)) return current
    const initializer = bindings.get(current.text)
    if (!initializer || seen.has(current.text)) return current
    const nextSeen = new Set(seen)
    nextSeen.add(current.text)
    return expression(initializer, nextSeen)
  }

  function value(node, seen = new Set()) {
    const current = unwrapStaticExpression(node)
    if (!current) return null
    if (ts.isIdentifier(current)) {
      const initializer = bindings.get(current.text)
      if (!initializer || seen.has(current.text)) return null
      const nextSeen = new Set(seen)
      nextSeen.add(current.text)
      return value(initializer, nextSeen)
    }
    if (ts.isStringLiteralLike(current) || ts.isNoSubstitutionTemplateLiteral(current)) return current.text
    if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = value(current.left, seen)
      const right = value(current.right, seen)
      return typeof left === 'string' && typeof right === 'string' ? left + right : null
    }
    if (ts.isTemplateExpression(current)) {
      let result = current.head.text
      for (const span of current.templateSpans) {
        const resolved = value(span.expression, seen)
        if (typeof resolved !== 'string') return null
        result += resolved + span.literal.text
      }
      return result
    }
    if (ts.isArrayLiteralExpression(current)) {
      const items = current.elements.map((item) => value(item, seen))
      return items.every((item) => typeof item === 'string') ? items : null
    }
    if (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression) &&
      current.expression.name.text === 'join'
    ) {
      const items = value(current.expression.expression, seen)
      const separator = current.arguments.length === 0 ? ',' : value(current.arguments[0], seen)
      return Array.isArray(items) && typeof separator === 'string' ? items.join(separator) : null
    }
    return null
  }

  return {
    expression,
    string(node) {
      const resolved = value(node)
      return typeof resolved === 'string' ? resolved : null
    },
    strings(node) {
      const resolved = value(node)
      return Array.isArray(resolved) ? [...resolved].sort() : null
    },
  }
}

function propertyNameText(name, sourceFile) {
  if (!name) return null
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
    return name.text
  }
  return name.getText(sourceFile).replace(/\s+/g, '')
}

function declarationSegment(node, sourceFile) {
  if (ts.isTypeAliasDeclaration(node)) return `type:${node.name.text}`
  if (ts.isInterfaceDeclaration(node)) return `interface:${node.name.text}`
  if (ts.isClassDeclaration(node) && node.name) return `class:${node.name.text}`
  if (ts.isFunctionDeclaration(node) && node.name) return `function:${node.name.text}`
  if (ts.isMethodDeclaration(node)) return `method:${propertyNameText(node.name, sourceFile)}`
  if (ts.isVariableDeclaration(node)) {
    if (ts.isIdentifier(node.name)) return `variable:${node.name.text}`
    if (ts.isObjectBindingPattern(node.name)) return 'variable:binding'
    const declarations = ts.isVariableDeclarationList(node.parent) ? node.parent.declarations : []
    return `variable:${declarations.indexOf(node)}`
  }
  if (ts.isPropertySignature(node) || ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node)) {
    return `property:${propertyNameText(node.name, sourceFile)}`
  }
  if (ts.isParameter(node)) {
    if (ts.isIdentifier(node.name)) return `parameter:${node.name.text}`
    const parameters = node.parent.parameters ?? []
    return `parameter:${parameters.indexOf(node)}`
  }
  return null
}

function declarationPath(node, sourceFile) {
  const segments = []
  for (let current = node.parent; current && !ts.isSourceFile(current); current = current.parent) {
    const segment = declarationSegment(current, sourceFile)
    if (segment) segments.push(segment)
  }
  return segments.reverse()
}

function stringLiteralMembers(nodes) {
  if (!nodes) return null
  const members = []
  for (const node of nodes) {
    if (!ts.isStringLiteralLike(node)) return null
    members.push(node.text)
  }
  return members
}

function arrayLiteral(expression) {
  let current = expression
  while (ts.isParenthesizedExpression(current)) current = current.expression
  return ts.isArrayLiteralExpression(current) ? current : null
}

function isConstAssertion(node) {
  return (
    ts.isAsExpression(node) &&
    ts.isTypeReferenceNode(node.type) &&
    ts.isIdentifier(node.type.typeName) &&
    node.type.typeName.text === 'const'
  )
}

function isTypeSelectorArgument(node) {
  let current = node
  while (ts.isParenthesizedTypeNode(current.parent)) current = current.parent
  const parent = current.parent
  const argumentIndex = parent?.typeArguments?.indexOf(current) ?? -1
  return Boolean(
    ts.isTypeReferenceNode(parent) &&
    ts.isIdentifier(parent.typeName) &&
    TYPE_SELECTOR_ARGUMENTS.get(parent.typeName.text)?.has(argumentIndex),
  )
}

function candidateAt(node) {
  if (ts.isUnionTypeNode(node) && !isTypeSelectorArgument(node)) {
    const members = []
    for (const typeNode of node.types) {
      if (ts.isLiteralTypeNode(typeNode) && ts.isStringLiteralLike(typeNode.literal)) {
        members.push(typeNode.literal.text)
      } else if (
        typeNode.kind !== ts.SyntaxKind.UndefinedKeyword &&
        !(ts.isLiteralTypeNode(typeNode) && typeNode.literal.kind === ts.SyntaxKind.NullKeyword)
      ) {
        return { kind: 'type-union', members: null }
      }
    }
    return { kind: 'type-union', members }
  }

  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'z' &&
    node.expression.name.text === 'enum'
  ) {
    const array = arrayLiteral(node.arguments[0])
    return { kind: 'z.enum', members: stringLiteralMembers(array?.elements) }
  }

  if (isConstAssertion(node)) {
    const array = arrayLiteral(node.expression)
    return { kind: 'as-const', members: stringLiteralMembers(array?.elements) }
  }

  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Set') {
    let expression = node.arguments?.[0]
    while (expression && (ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression))) {
      expression = expression.expression
    }
    const array = expression ? arrayLiteral(expression) : null
    return { kind: 'set', members: stringLiteralMembers(array?.elements) }
  }

  return null
}

export function normalizeMembers(members) {
  return [...new Set(members)].sort()
}

function isLifecycleVocabulary(members) {
  return members.filter((member) => LIFECYCLE.has(member.toLowerCase())).length >= 2
}

/**
 * 从 owner 文件里读出 canonical 码集合。只认「顶层 const <名字> = <数组或 new Set([数组])>」，
 * 且数组必须整条都是字符串字面量——owner 自己都不是字面量时，这条规则没有判据可依。
 */
export function collectCanonicalErrorCodes(repoRoot, owners = CANONICAL_ERROR_CODE_OWNERS, files = null) {
  const codes = new Set()
  for (const [relativeFile, declarationName] of owners) {
    const fullPath = path.join(repoRoot, relativeFile)
    const text = files ? files.get(relativeFile) : fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : null
    if (text == null) continue
    const sourceFile = ts.createSourceFile(
      relativeFile,
      text,
      ts.ScriptTarget.Latest,
      true,
      scriptKind(relativeFile),
    )
    const resolver = createStaticResolver(sourceFile)
    const visit = (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === declarationName &&
        node.initializer
      ) {
        const candidate = candidateAt(unwrapStaticExpression(node.initializer))
        const members = candidate?.members ?? resolver.strings(node.initializer)
        for (const member of members ?? []) codes.add(member)
        return
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }
  return codes
}

/**
 * C4：这个字面量集合是不是「又一份手抄的线上错误码表」。
 *
 * 判据只有一条：**整条都是字面量**且其中 ≥2 个是 canonical owner 已经定义过的码。
 * 用 spread 从 owner 派生的那些（`new Set([...SURFACE_PORT_WIRE_ERROR_CODES, 'x'])`）压根
 * 走不到这里——`stringLiteralMembers` 碰到 SpreadElement 就返回 null。这不是巧合，是本规则的
 * 出口设计：**派生即隐身，手抄才现形**。想让门岗别红你，办法就是从 owner 派生。
 *
 * 为什么按「≥2 个已知码」而不是按名字（*_CODES）：今天这 15 份里叫 PUBLIC_FAILURE_CODES、
 * POLICY_CODES、SAFE_CANVAS_READ_CODES、PUBLIC_CODES 的都有，按名字扫必然漏。码本身才是身份。
 */
function isWireErrorCodeVocabulary(members, canonicalCodes) {
  if (!canonicalCodes || canonicalCodes.size === 0) return false
  let hits = 0
  for (const member of members) {
    if (canonicalCodes.has(member) && (hits += 1) >= 2) return true
  }
  return false
}

function isSemanticOwner(owner) {
  const ownerDeclaration = owner.at(-1)
  if (!ownerDeclaration) return false
  const identifier = ownerDeclaration.slice(ownerDeclaration.indexOf(':') + 1)
  const tokens = identifier
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((token) => token.toLowerCase())
  return tokens.some((token) => SEMANTIC_OWNER_TOKENS.has(token))
}

function scanFile(relativeFile, text, canonicalCodes) {
  const vocabularies = []
  const sourceFile = ts.createSourceFile(
    relativeFile,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(relativeFile),
  )
  const baseSiteCounts = new Map()

  function visit(node) {
    const candidate = candidateAt(node)
    const owner = candidate ? declarationPath(node, sourceFile) : []
    const members = candidate?.members ? normalizeMembers(candidate.members) : []
    if (
      candidate &&
      members.length >= 2 &&
      (isLifecycleVocabulary(members) ||
        isSemanticOwner(owner) ||
        isWireErrorCodeVocabulary(members, canonicalCodes))
    ) {
      const baseSite = `${relativeFile}::${[...owner, candidate.kind].join('/')}`
      const occurrence = (baseSiteCounts.get(baseSite) ?? 0) + 1
      baseSiteCounts.set(baseSite, occurrence)
      vocabularies.push({
        site: occurrence === 1 ? baseSite : `${baseSite}#${occurrence}`,
        members,
        kind: candidate.kind,
      })
      return
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return vocabularies
}

export function scanRepository(repoRoot, roots = DEFAULT_ROOTS) {
  return scanTrees(repoRoot, { roots }).current
}

// 复用已有 Git 批读。只对改过的源码再解析一次，删掉的文件只算在分叉点一侧。
export function scanTrees(repoRoot, { roots = DEFAULT_ROOTS, revision = null } = {}) {
  const current = []
  const previous = []
  const oldFiles = revision
    ? readTreeSnapshot(repoRoot, revision, roots, {
      test: (name) => SOURCE_EXTENSION.test(name) && !SKIP_PATH.test(name),
    }).texts
    : new Map()
  const codes = collectCanonicalErrorCodes(repoRoot)
  const oldCodes = collectCanonicalErrorCodes(repoRoot, CANONICAL_ERROR_CODE_OWNERS, oldFiles)
  const sameCodes = codes.size === oldCodes.size && [...codes].every((code) => oldCodes.has(code))
  for (const root of roots) {
    for (const file of walk(path.join(repoRoot, root))) {
      const name = path.relative(repoRoot, file).split(path.sep).join('/')
      const text = fs.readFileSync(file, 'utf8')
      const found = scanFile(name, text, codes)
      current.push(...found)
      if (oldFiles.has(name)) {
        const old = oldFiles.get(name)
        const unchanged = sameCodes && (old === text || old.replaceAll('\r\n', '\n') === text.replaceAll('\r\n', '\n'))
        previous.push(...(unchanged ? found : scanFile(name, old, oldCodes)))
        oldFiles.delete(name)
      }
    }
  }
  for (const [name, old] of oldFiles) previous.push(...scanFile(name, old, oldCodes))
  current.sort((left, right) => left.site.localeCompare(right.site))
  return { current, previous }
}
