// 从一份主进程源码或构建产物（TS/JS）里读出它在运行时会去 Node 模块解析器要的东西（2026-09-28，发版审计 A）。
//
// 三个消费者，同一份判据（P1：扫描器只有这一个），底层用仓内已装的 Rust NAPI 解析器 `oxc-parser`（零新依赖，
// 替代原 `ts.createProgram` + `ts.createSourceFile` 的 ~30s CPU / ~2.5GB RSS 重开销）：
//   · scripts/check-packaged-deps.mjs        —— contracts 里静态判「dependencies 里每个包有没有运行时证据」；
//   · scripts/audit-package.mjs              —— 打包后判「装进包的 dist-electron 要的每个包，包里都解析得到」；
//   · scripts/real-media-release-checklist.mjs —— 校验真媒体检查引用链。
//
// 认得的写法（覆盖 TS 源码与 tsc 产出的 CJS/ESM 全部形态）：
//   import … from 'x' / export … from 'x' / import('x')（自动剔除纯类型 import/export 与仅在类型位出现的绑定）
//   require('x') / require.resolve('x') / import.meta.resolve('x') / import x = require('x')
//   createRequire(…)('x') / (0, node_module_1.createRequire)(…)('x')
//   const r = createRequire(…); r('x'); r.resolve('x')   ← 别名（electron/protocol/localRuntimeAssets.ts 就这么写）
// 参数不是字面量的加载（`require(s)`）无法静态知道要什么，单列成 unresolved 交给调用方表态。
import { builtinModules, createRequire } from 'node:module'
import { parseSync } from 'oxc-parser'

const require = createRequire(import.meta.url)
let typescript = null

/** TypeScript 是 devDependency：CI 的 contracts 与打包作业都先 `pnpm install`，所以一定在。 */
export function loadTypeScript() {
  typescript ??= require('typescript')
  return typescript
}

/** 运行时自带、不从 node_modules 解析的模块：Node 内置 + Electron 注入的两个。 */
const RUNTIME_PROVIDED_PACKAGES = new Set(['electron', 'original-fs'])
const NODE_BUILTINS = new Set(builtinModules)

/** 'x' / 'x/sub' / '@s/x' / '@s/x/sub' → 包名；不是合法包名形状时返回 null。 */
export function packageNameOf(specifier) {
  const parts = specifier.split('/')
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  if (specifier.startsWith('@') && parts.length < 2) return null
  return /^(?:@[^/\s@]+\/)?[^/\s@.][^/\s]*$/.test(name) ? name : null
}

/** 裸说明符 = 交给 node_modules 解析的那种（不是相对/绝对路径、不是 URL、不是 `#` 内部别名）。 */
export function isBareSpecifier(specifier) {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#')) return false
  if (/^[A-Za-z]:[\\/]/.test(specifier)) return false
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(specifier)) return false // node: / file: / data: / http:
  return packageNameOf(specifier) !== null
}

/** 运行时自带：Node 内置（含 `fs/promises` 这类子路径）与 Electron 注入的模块。 */
export function isRuntimeProvided(specifier) {
  if (specifier.startsWith('node:')) return true
  const name = packageNameOf(specifier)
  return NODE_BUILTINS.has(specifier) || (name !== null && (NODE_BUILTINS.has(name) || RUNTIME_PROVIDED_PACKAGES.has(name)))
}

/** 需要从 node_modules 解析的包名；内置/相对路径/URL 返回 null。 */
export function externalPackageOf(specifier) {
  if (!isBareSpecifier(specifier) || isRuntimeProvided(specifier)) return null
  return packageNameOf(specifier)
}

const SKIP_KEYS = new Set([
  'typeAnnotation', 'typeParameters', 'typeArguments', 'returnType',
  'implements', 'superTypeArguments', 'decorators',
])

const TYPE_ONLY_NODES = new Set([
  'TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSTypeAnnotation',
  'TSTypeParameterDeclaration', 'TSTypeParameterInstantiation', 'TSTypeQuery',
  'TSImportType', 'TSDeclareFunction', 'TSIndexSignature', 'TSMethodSignature',
  'TSPropertySignature', 'TSCallSignatureDeclaration', 'TSConstructSignatureDeclaration',
  'TSAbstractMethodDefinition', 'TSAbstractPropertyDefinition',
])

function isSkippedNode(node) {
  if (!node || typeof node !== 'object' || !node.type) return true
  if (TYPE_ONLY_NODES.has(node.type)) return true
  if (node.declare === true) return true
  return false
}

function walkRuntime(node, visit, parent = null, parentKey = '') {
  if (isSkippedNode(node)) return
  if (visit(node, parent, parentKey) === false) return
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || SKIP_KEYS.has(key)) continue
    if (node.type === 'TSAsExpression' && key === 'typeAnnotation') continue
    if (node.type === 'TSSatisfiesExpression' && key === 'typeAnnotation') continue
    if (node.type === 'TSTypeAssertion' && key === 'typeAnnotation') continue
    const value = node[key]
    if (!value || typeof value !== 'object') continue
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === 'object' && child.type) walkRuntime(child, visit, node, key)
      }
    } else if (value.type) {
      walkRuntime(value, visit, node, key)
    }
  }
}

function unwrap(node) {
  let current = node
  for (;;) {
    if (!current) return current
    if (current.type === 'ParenthesizedExpression'
      || current.type === 'TSAsExpression'
      || current.type === 'TSSatisfiesExpression'
      || current.type === 'TSNonNullExpression'
      || current.type === 'TSTypeAssertion'
      || current.type === 'ChainExpression') {
      current = current.expression
    } else if (current.type === 'SequenceExpression' && Array.isArray(current.expressions) && current.expressions.length > 0) {
      // tsc 的 CommonJS 产物把具名导入的调用写成 `(0, mod_1.fn)(…)`：逗号表达式取最后一个表达式。
      current = current.expressions[current.expressions.length - 1]
    } else {
      return current
    }
  }
}

function isCreateRequireCall(node) {
  const call = unwrap(node)
  if (!call || call.type !== 'CallExpression') return false
  const callee = unwrap(call.callee)
  if (!callee) return false
  return (callee.type === 'Identifier' && callee.name === 'createRequire')
    || (callee.type === 'MemberExpression' && !callee.computed && callee.property?.type === 'Identifier' && callee.property.name === 'createRequire')
}

function literalTextOf(node) {
  const inner = unwrap(node)
  if (!inner) return null
  if (inner.type === 'Literal' && typeof inner.value === 'string') return { node: inner, text: inner.value }
  if (inner.type === 'TemplateLiteral' && inner.expressions.length === 0 && inner.quasis.length === 1) {
    return { node: inner, text: inner.quasis[0].value.cooked ?? inner.quasis[0].value.raw }
  }
  return null
}

function buildLineIndex(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return (offset) => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
}

function isIdentifierInValueRefPosition(node, parent, parentKey) {
  if (!parent) return true
  const pt = parent.type
  if (pt === 'ImportSpecifier' || pt === 'ImportDefaultSpecifier' || pt === 'ImportNamespaceSpecifier') return false
  if (pt === 'ExportSpecifier') return parentKey === 'local' && parent.exportKind !== 'type'
  if (pt === 'MemberExpression' && parentKey === 'property' && !parent.computed) return false
  if (pt === 'Property' && parentKey === 'key' && !parent.computed && !parent.shorthand) return false
  if ((pt === 'MethodDefinition' || pt === 'PropertyDefinition') && parentKey === 'key' && !parent.computed) return false
  if ((pt === 'FunctionDeclaration' || pt === 'FunctionExpression' || pt === 'ClassDeclaration' || pt === 'ClassExpression') && parentKey === 'id') return false
  if (pt === 'VariableDeclarator' && parentKey === 'id') return false
  if ((pt === 'LabeledStatement' || pt === 'BreakStatement' || pt === 'ContinueStatement') && parentKey === 'label') return false
  if (pt === 'CatchClause' && parentKey === 'param') return false
  if (pt === 'TSEnumDeclaration' && parentKey === 'id') return false
  if (pt === 'TSEnumMember' && parentKey === 'id') return false
  if (pt === 'TSModuleDeclaration' && parentKey === 'id') return false
  return true
}

/**
 * @returns {{
 *   references: Array<{ specifier: string, kind: 'import' | 'resolve', line: number }>,
 *   unresolved: Array<{ kind: 'import' | 'resolve', line: number, expression: string }>,
 *   literals: Array<{ value: string, line: number }>,
 * }}
 *   references 是会真去解析模块的调用（import = 加载，resolve = 只要路径，按路径读二进制/资产）；
 *   literals 是**其余**所有运行时字符串字面量，给调用方做「按名字提到了某个包」的兜底判断。
 */
export function scanModuleReferences(fileName, text, _ts, { isTypeScript = /\.[cm]?tsx?$/.test(fileName) } = {}) {
  const lang = /\.[cm]?tsx$|\.jsx$/i.test(fileName) ? 'tsx' : (isTypeScript ? 'ts' : 'js')
  const parsed = parseSync(fileName, text, { lang })
  const program = parsed.program
  const lineOf = buildLineIndex(text)

  const requireNames = new Set(['require'])
  const valueIdentifiers = new Set()

  walkRuntime(program, (node, parent, parentKey) => {
    if (node.type === 'ImportDeclaration') return false
    if (node.type === 'ExportNamedDeclaration' && (node.exportKind === 'type' || node.source)) return false
    if (node.type === 'ExportAllDeclaration') return false
    if (node.type === 'Identifier' && isIdentifierInValueRefPosition(node, parent, parentKey)) {
      valueIdentifiers.add(node.name)
    } else if (node.type === 'JSXIdentifier' && parent?.type !== 'JSXAttribute') {
      valueIdentifiers.add(node.name)
    }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init && isCreateRequireCall(node.init)) {
      requireNames.add(node.id.name)
    } else if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left?.type === 'Identifier' && isCreateRequireCall(node.right)) {
      requireNames.add(node.left.name)
    }
    return undefined
  })

  const references = []
  const unresolved = []
  const consumed = new Set()

  const record = (argument, kind, site) => {
    const lit = literalTextOf(argument)
    if (lit) {
      consumed.add(lit.node)
      references.push({ specifier: lit.text, kind, line: lineOf(lit.node.start) })
    } else {
      unresolved.push({ kind, line: lineOf(site.start), expression: text.slice(site.start, site.end).replace(/\s+/g, ' ').slice(0, 160) })
    }
  }

  const isRequireLike = (expression) => {
    const target = unwrap(expression)
    return (target?.type === 'Identifier' && requireNames.has(target.name)) || isCreateRequireCall(target)
  }

  const isResolveCall = (callee) => {
    const target = unwrap(callee)
    if (!target || target.type !== 'MemberExpression' || target.computed) return false
    if (target.property?.type !== 'Identifier' || target.property.name !== 'resolve') return false
    const owner = unwrap(target.object)
    return isRequireLike(owner) || (owner?.type === 'MetaProperty' && owner.meta?.name === 'import' && owner.property?.name === 'meta')
  }

  const isRuntimeImportDeclaration = (node) => {
    if (node.importKind === 'type') return false
    const specifiers = node.specifiers ?? []
    if (specifiers.length === 0) return true // side-effect import: `import 'pkg'`
    if (!isTypeScript) return true
    return specifiers.some((spec) => spec.importKind !== 'type' && spec.local?.name && valueIdentifiers.has(spec.local.name))
  }

  const isRuntimeExportDeclaration = (node) => {
    if (!node.source || node.exportKind === 'type') return false
    if (node.type === 'ExportAllDeclaration') return true
    const specifiers = node.specifiers ?? []
    return specifiers.length === 0 || specifiers.some((spec) => spec.exportKind !== 'type')
  }

  walkRuntime(program, (node) => {
    if (node.type === 'ImportDeclaration') {
      if (isRuntimeImportDeclaration(node)) record(node.source, 'import', node)
      else if (node.source) consumed.add(node.source)
      return false
    }
    if (node.type === 'ExportAllDeclaration' || (node.type === 'ExportNamedDeclaration' && node.source)) {
      if (isRuntimeExportDeclaration(node)) record(node.source, 'import', node)
      else if (node.source) consumed.add(node.source)
      return false
    }
    if (node.type === 'TSImportEqualsDeclaration') {
      if (node.importKind !== 'type' && node.moduleReference?.type === 'TSExternalModuleReference') {
        record(node.moduleReference.expression, 'import', node)
      }
      return false
    }
    if (node.type === 'ImportExpression') {
      record(node.source, 'import', node)
    } else if (node.type === 'CallExpression') {
      if (isRequireLike(node.callee)) record(node.arguments[0], 'import', node)
      else if (isResolveCall(node.callee)) record(node.arguments[0], 'resolve', node)
    }
    return undefined
  })

  const literals = []
  walkRuntime(program, (node) => {
    if (node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration'
      || (node.type === 'ExportNamedDeclaration' && (node.source || node.exportKind === 'type'))) {
      return false
    }
    if (node.type === 'Literal' && typeof node.value === 'string' && !consumed.has(node)) {
      literals.push({ value: node.value, line: lineOf(node.start) })
    } else if (node.type === 'TemplateLiteral' && node.expressions.length === 0 && node.quasis.length === 1 && !consumed.has(node)) {
      literals.push({ value: node.quasis[0].value.cooked ?? node.quasis[0].value.raw, line: lineOf(node.start) })
    }
    return undefined
  })

  return { references, unresolved, literals }
}

/**
 * 字面量是不是在「按名字提到」某个已声明的包：整串等于包名，或以 `包名/` 开头。
 * 例：`path.join(dir, 'node_modules', 'onnxruntime-web')` 里的 'onnxruntime-web'。
 */
export function mentionedPackage(value, declaredNames) {
  if (!isBareSpecifier(value)) return null
  const name = packageNameOf(value)
  return name !== null && declaredNames.has(name) ? name : null
}
