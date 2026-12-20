// `check:walkthrough-tool-args` 的判据本体（R17：判据住在 lib 里，才喂得进假仓库验「它会不会红」）。
//
// **守的不变量**：走查里手写的模型面调用，键必须在那个动词今天发布的 schema 里。
//
// **为什么建在门岗这层**：走查是 `.mjs`，宿主契约是 Zod schema，中间隔着 JSON 和 IPC——
// 两头没有共同的静态类型，改名之后字面量不会报错，只会静默少传一个字段。R17 的原话是
// 「能让编译器拦的别留给门岗」；这一处编译器**结构上**拦不住，才轮到门岗。
// （能让编译器拦的那一半在 `cancelJobProjection.ts` 的投影原型里做。）
//
// **真相源只有一个**：`MODEL_FACING_TOOL_SPECS` → `toPublishedJsonSchema()`，也就是模型此刻真正
// 读到的那份 JSON Schema。本文件里一个动词名、一个字段名都没写死，调用方把 `schemasByVerb` 传进来——
// 抄一份名单就是又造一份「不会随注册表更新的副本」，那正是这条门岗要防的病。
//
// 事故与它的形状（#814 改名、git 自动合并不报、5 处失配里 4 处在没人跑的走查里）写在
// `docs/lessons/walkthrough-tool-args-are-a-compiler-blind-spot.md`，不在这里重述。

import ts from 'typescript'

/**
 * @typedef {{ filePath: string, line: number, verb: string, key: string }} ArgKeyViolation
 * @typedef {{ filePath: string, verb: string, reason: 'spread' | 'computed-key' | 'non-literal-args' }} UncheckedSite
 * @typedef {{ violations: ArgKeyViolation[], allowed: Array<ArgKeyViolation & { reason: string }>, skipped: UncheckedSite[], checked: number, sites: number }} ArgScanResult
 */

/**
 * 「故意给错」的显式登记（2026-10-18）：有的走查**就是要**交一份坏草稿，看 Agent 读到拒绝后能不能自纠
 * （`agent-video-landing-paid.rehearsal.walk.mjs` 的夹具大脑第一回合写 `variant`，真模型就是这么写错的）。
 * 登记方式是紧贴在那个键前面的一条注释：
 *   `/* walkthrough-tool-args: intentional-bad-key <键名> — <理由> *\/`
 * 键名必须和被登记的键一致，理由不能为空；登记过的键不算违规，但会如实记进 `allowed`（不是静默放过）。
 * 按键前面的那段原文里的注释判（不按行号、不拼字符串）——登记跟着那个键走，别的键不沾光。
 */
const INTENTIONAL_BAD_KEY = /walkthrough-tool-args:\s*intentional-bad-key\s+(\S+)\s+[—-]+\s+(\S.*)$/
function intentionalBadKeyReason(property, sourceFile, key) {
  // 键前面的那段「空白 + 注释」（同一行紧跟在逗号后的块注释，TS 算前一个 token 的尾随注释，所以取原文切片而不是 leading 范围）。
  const trivia = sourceFile.text.slice(property.getFullStart(), property.getStart(sourceFile))
  for (const comment of trivia.match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g) ?? []) {
    const match = INTENTIONAL_BAD_KEY.exec(comment.replace(/^\/[*/]+\s*/, '').replace(/\*\/$/, '').trim())
    if (match && match[1] === key && match[2].trim()) return match[2].trim()
  }
  return undefined
}

/** 键路径里表示「数组的每一项」的段。只用于报错信息，不参与匹配。 */
const ITEM = '[]'

/** Follow local references and arrays until we reach the object candidates for this literal. */
function objectBranches(schema, resolve, seen = new Set(), array = false) {
  if (!schema || seen.has(schema)) return []
  const follow = (child, list = array) => objectBranches(child, resolve, new Set(seen).add(schema), list)
  if (schema.$ref) return follow(resolve(schema.$ref))
  if (schema.type === 'array') return follow(schema.items, true)
  const branches = schema.anyOf ?? schema.oneOf
  if (Array.isArray(branches)) return branches.flatMap(branch => follow(branch))
  return schema.properties ? [{ node: schema, array }] : []
}

// Narrow by literal discriminators before checking keys. Keep one complete branch so
// fields exclusive to a different action still count as unknown.
function branchFor(literal, branches) {
  if (branches.length < 2) return branches[0]
  const fields = literal.properties.filter(p => ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))
  let candidates = branches
  for (const { name, initializer } of fields) {
    if (!initializer || !ts.isStringLiteral(initializer)) continue
    const matching = candidates.filter(({ node }) => node.properties[name.text]?.enum?.includes(initializer.text))
    if (matching.length) candidates = matching
  }
  const coversKeys = ({ node }) => fields.every(({ name }) => node.properties[name.text] !== undefined)
  return candidates.find(coversKeys) ?? candidates[0]
}

/**
 * 校验一个字面量 args 对象。递归下探，遇到 `additionalProperties: true` 的层就停（宿主自己开了口子）。
 * 返回违规键路径数组，以及真正比对过的键数（非空转的证据）。
 */
function checkObject(objectLiteral, node, sourceFile, filePath, verb, out, resolve) {
  if (!node?.properties) return
  const open = node.additionalProperties === true
  for (const property of objectLiteral.properties) {
    if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) {
      // 展开（`...args`）与计算键：我们看不见它的键，如实记成「没查」，不假装查过。
      if (ts.isSpreadAssignment(property)) out.skipped.push({ filePath, verb, reason: 'spread' })
      continue
    }
    const name = property.name
    if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) {
      out.skipped.push({ filePath, verb, reason: 'computed-key' })
      continue
    }
    const key = name.text
    out.checked += 1
    const child = node.properties[key]
    if (child === undefined) {
      if (!open) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(name.getStart(sourceFile))
        const fullKey = [...out.path, key].join('.')
        const reason = intentionalBadKeyReason(property, sourceFile, key)
        if (reason) out.allowed.push({ filePath, line: line + 1, verb, key: fullKey, reason })
        else out.violations.push({ filePath, line: line + 1, verb, key: fullKey })
      }
      continue
    }
    const initializer = ts.isPropertyAssignment(property) ? property.initializer : undefined
    if (!initializer) continue
    for (const nested of objectLiteralsUnder(initializer)) {
      const branch = branchFor(nested, objectBranches(child, resolve))
      if (!branch) continue
      out.path.push(branch.array ? `${key}${ITEM}` : key)
      checkObject(nested, branch.node, sourceFile, filePath, verb, out, resolve)
      out.path.pop()
    }
  }
}

/** 一个初始化表达式下面直接挂着的对象字面量（数组字面量透明穿过）。 */
function objectLiteralsUnder(node) {
  if (ts.isObjectLiteralExpression(node)) return [node]
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(objectLiteralsUnder)
  // `SHOTS.map(x => ({...}))`：箭头函数体里的对象字面量也算，它就是每一项的形状。
  // `Array.from({ length: N }, fn)`：第一个参数是「长度描述」不是一项的形状，只有映射函数 fn 的返回值才是每一项（2026-12-14 误报：把 length 当成了镜头键）。
  if (ts.isCallExpression(node)) {
    const callee = node.expression
    const isArrayFrom = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Array' && callee.name.text === 'from'
    return (isArrayFrom ? node.arguments.slice(1) : node.arguments).flatMap(objectLiteralsUnder)
  }
  if (ts.isArrowFunction(node)) return objectLiteralsUnder(node.body)
  if (ts.isParenthesizedExpression(node)) return objectLiteralsUnder(node.expression)
  return []
}

/** 从一个对象字面量里取某个属性的初始化表达式。 */
function propertyOf(objectLiteral, key) {
  for (const property of objectLiteral.properties) {
    if (!ts.isPropertyAssignment(property)) continue
    const name = property.name
    if ((ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === key) return property.initializer
  }
  return undefined
}

/**
 * @param files `{ path, text }[]` —— 走查源码
 * @param schemasByVerb `Record<verb, publishedJsonSchema>` —— 模型此刻真正读到的 schema，注册表派生
 * @param resolvePointer Resolve a local reference against the tool root.
 * @returns {ArgScanResult}
 */
export function collectWalkthroughToolArgViolations(files, schemasByVerb, resolvePointer) {
  /** @type {ArgScanResult & { path: string[] }} */
  const out = { violations: [], allowed: [], skipped: [], checked: 0, sites: 0, path: [] }
  for (const file of files) {
    const sourceFile = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS)
    const visit = (node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const nameNode = propertyOf(node, 'name')
        const argsNode = propertyOf(node, 'args')
        if (nameNode && argsNode && ts.isStringLiteral(nameNode)) {
          const verb = nameNode.text
          const schema = schemasByVerb[verb]
          if (schema) {
            if (ts.isObjectLiteralExpression(argsNode)) {
              out.sites += 1
              out.path.length = 0
              const resolve = ref => resolvePointer(schema, ref)
              const branch = branchFor(argsNode, objectBranches(schema, resolve))
              checkObject(argsNode, branch?.node, sourceFile, file.path, verb, out, resolve)
            } else {
              // `args: createArgs` —— 变量。查不了就记成没查，不算绿。
              out.skipped.push({ filePath: file.path, verb, reason: 'non-literal-args' })
            }
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }
  const { path: _drop, ...result } = out
  return result
}
