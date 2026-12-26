// 动手前先有全图：一件事现在一共在哪几处（2026-12-27）。
//
// 家还是概念登记那个目录（docs/engineering/concept-owners/），一件事一个文件，认 `places` 字段。一件事只记三样：
//   name + says  名字，和创作者会怎么说
//   owner        听谁的：文件 + 函数名；`through` 是隔着进程或转了一手的问法，问它等于问主人。没有主人就写 "没有"
//   places       有哪几处：文件 + 最小的具名函数（文档写那一节的标题），不记行号
//   unrelated    看着像、其实不是的，写清为什么（文档里指到主人却说别的事；以前是一处、改完不再是的函数）
// 哪几屏看得到、哪些测试守着不存，派工时现算（whole-map-view.mjs，不解析源码，派工钩子跑得快）。
//
// 三个用处共用这里的「找到那一处」：
//   · 树上查（check-concept-owners）：记着的那一处没了 = 红；有代码拿了主人的答案去用、图里却没有 = 红；
//   · 派工（check-dispatch-brief）：把全部地方写进任务书末尾；
//   · 回放一次提交（check-concept-owners --commit）：碰到其中一处，点名没动的那几处。
//
// 新来的一处算不算，不靠写的人自觉：代码由机器看它有没有拿走主人的答案（answerUses），拿走了就只能算一处，
// 答「无关」不收；没拿走（只问有没有、丢掉不用、只提类型）的，机器自己就放过，不问人。文档那一节讲的就是这件事的，也不许答「无关」。
//
// 守不住的：谁的主人都不问、从头再写一份；没有主人的事，新长出来的一份；转了一手又没记进 through 的。
import ts from 'typescript'

import { matchReferenceConcept } from './concept-owners-lib.mjs'
import { EQUALITY, isScannableSource, normalizePath, parseSource, PRODUCTION_ROOTS, underRoots, unwrapExpression } from './concept-owners-source.mjs'
import { liveRuleFiles, POINTER, RULES_JSON } from './gen-rules-view.mjs'
import { membersOf, NO_OWNER, ownersOf, TEST_FILE } from './whole-map-view.mjs'

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
const THING_KEYS = new Set(['name', 'subject', 'says', 'owner', 'places', 'unrelated'])
/** 产品自己的代码：测试和替身照抄一份答案不是「又一处」。 */
const isProductSource = (file) => underRoots(file, PRODUCTION_ROOTS) && isScannableSource(file) && !TEST_FILE.test(file)

const placeKey = (place) => `${normalizePath(place.path)}#${place.symbol}`
/** 给「谁登记了什么」那几条旧判据看的样子：图里的每一处都算有人认领。 */
export const claimsOf = (thing) => ({
  name: thing.name,
  write_api: [...membersOf(thing), ...(thing.unrelated ?? [])].map(({ path: file, symbol }) => ({ path: file, symbol })),
})

/** 参照提交上的旧登记里，去掉并进了一件事的：现在没人登记它，它的每个写接口又都成了图里的一处，才算并完。漏一个就照旧追它去哪了。 */
export function withoutAbsorbed(referenceConcepts, { concepts, things }) {
  const claimed = new Set(things.flatMap((thing) => claimsOf(thing).write_api.map(placeKey)))
  const absorbed = (old) => old?.write_api?.length > 0 && old.write_api.every((entry) => claimed.has(placeKey(entry)))
  return referenceConcepts.filter((old) => !absorbed(old) || concepts.some((concept) => matchReferenceConcept(concept, [old])))
}

/** 其中对外导出的那些：名字全仓唯一，别处再定义一份就是第二个写口。文件自己用的小名（`isActive`、对象里的 `quote:`）谁都能取，不查。 */
export function uniqueClaimsOf(thing, read) {
  const claimed = claimsOf(thing).write_api.filter(({ path: file }) => isScannableSource(file))
  const exported = new Set(claimed.filter(({ path: file, symbol }) => spansOf(file, read(file), symbol).some((unit) => unit.exported)).map(({ symbol }) => symbol))
  return { name: thing.name, write_api: claimed.filter(({ symbol }) => exported.has(symbol)) }
}

// ─── 找到那一处 ──────────────────────────────────────────────────────────────

const FUNCTION_HOLDER = /^(?:React\.)?(?:useCallback|memo|forwardRef)$/

function isFunctionValue(node) {
  const value = unwrapExpression(node)
  if (!value) return false
  if (ts.isArrowFunction(value) || ts.isFunctionExpression(value) || ts.isClassExpression(value)) return true
  return ts.isCallExpression(value) && FUNCTION_HOLDER.test(value.expression.getText()) && value.arguments.some(isFunctionValue)
}

/** `ipcMain.handle('频道', () => …)` 这种登记：没有函数名，它的名字就是那个字符串。 */
function registrationName(node) {
  if (!ts.isCallExpression(node) || !node.arguments.slice(1).some(isFunctionValue)) return null
  const [first] = node.arguments
  return ts.isStringLiteralLike(first) ? first.text : null
}

function unitName(node) {
  if (ts.isCallExpression(node)) return registrationName(node)
  const name = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : null
  if (!name) return null
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)
    || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isMethodDeclaration(node)) return name
  if (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) return isFunctionValue(node.initializer) ? name : null
  // catch (error) 里的 error 也是变量声明，但它没有声明列表，也不是一处。
  if (!ts.isVariableDeclaration(node) || !ts.isVariableDeclarationList(node.parent)) return null
  const topLevel = ts.isSourceFile(node.parent?.parent?.parent ?? node)
  return topLevel || isFunctionValue(node.initializer) ? name : null
}

const parsed = new Map()
/** 一个源码文件里所有具名的块（函数、方法、组件、类型、顶层常量），含它上面那段注释；外层在前。 */
export function codeUnits(file, text) {
  const cached = parsed.get(file)
  if (cached?.text === text) return cached
  const source = parseSource(file, text)
  const units = []
  const lineAt = (position) => source.getLineAndCharacterOfPosition(position).line + 1
  const visit = (node) => {
    const name = unitName(node)
    if (name) {
      const holder = ts.isVariableDeclaration(node) && node.parent.declarations.length === 1 ? node.parent.parent : node
      const leading = ts.getLeadingCommentRanges(text, holder.getFullStart())?.[0]?.pos ?? holder.getStart(source)
      units.push({ name, start: lineAt(leading), end: lineAt(holder.getEnd()), exported: holder.parent === source && Boolean(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) })
    }
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(source, visit)
  const value = { text, source, units, lineAt }
  parsed.set(file, value)
  return value
}

function markdownUnits(text) {
  const units = []
  let fenced = false
  const lines = text.split('\n')
  for (const [index, line] of lines.entries()) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced
    if (fenced || !/^#{1,6}\s/.test(line)) continue
    if (units.length) units.at(-1).end = index
    units.push({ name: line.replace(/^#+\s+/, '').trim(), start: index + 1, end: lines.length })
  }
  return units
}

/** `"id": "P5"` 所在的那个对象：按缩进找它的括号。 */
function jsonObjectSpan(lines, id) {
  const at = lines.findIndex((line) => line.includes(`"id": ${JSON.stringify(id)}`))
  if (at < 0) return null
  const indent = /^\s*/.exec(lines[at])[0].length
  let start = at
  while (start > 0 && !(lines[start].trim().endsWith('{') && /^\s*/.exec(lines[start])[0].length < indent)) start -= 1
  const edge = /^\s*/.exec(lines[start])[0]
  const end = lines.findIndex((line, index) => index > at && line.startsWith(`${edge}}`))
  return { start: start + 1, end: end < 0 ? lines.length : end + 1 }
}

/** 这一处在这个文件里是哪几行；找不到 → 空数组。 */
export function spansOf(file, text, symbol) {
  if (typeof text !== 'string') return []
  if (isScannableSource(file)) {
    const named = codeUnits(file, text).units.filter((unit) => unit.name === symbol)
    if (named.length || IDENTIFIER.test(symbol)) return named
  }
  const lines = text.split('\n')
  if (file.endsWith('.json')) {
    const span = jsonObjectSpan(lines, symbol)
    if (span) return [span]
  }
  if (file.endsWith('.md')) {
    const sections = markdownUnits(text).filter((unit) => unit.name.includes(symbol))
    if (sections.length) return sections
  }
  return lines.flatMap((line, index) => (line.includes(symbol) ? [{ start: index + 1, end: index + 1 }] : []))
}

/** 某一行落在哪些具名块里，最里面的在前；没有 → 空数组。 */
export function unitsAt(file, text, line) {
  const units = file.endsWith('.md') ? markdownUnits(text) : isScannableSource(file) ? codeUnits(file, text).units : []
  return units.filter((unit) => unit.start <= line && line <= unit.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))
}

// ─── 谁拿了主人的答案 ─────────────────────────────────────────────────────────

const isNothing = (node) => node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === 'undefined')

/** 从这个值往外看：是丢掉、只问有没有，还是真拿去用了。 */
function valueIsUsed(node, hops = 0) {
  let value = node
  let parent = node.parent
  while (ts.isParenthesizedExpression(parent) || ts.isAwaitExpression(parent) || ts.isAsExpression(parent) || ts.isNonNullExpression(parent)) {
    value = parent
    parent = parent.parent
  }
  if (ts.isExpressionStatement(parent) || ts.isVoidExpression(parent) || ts.isTypeOfExpression(parent)) return false
  if (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken) return false
  if ((ts.isIfStatement(parent) || ts.isWhileStatement(parent)) && parent.expression === value) return false
  if (ts.isConditionalExpression(parent) && parent.condition === value) return false
  if (ts.isBinaryExpression(parent) && EQUALITY.has(parent.operatorToken.kind)) {
    return !isNothing(parent.left === value ? parent.right : parent.left)
  }
  if (ts.isVariableDeclaration(parent) && parent.initializer === value && ts.isIdentifier(parent.name) && hops < 3) {
    return readsOf(parent.name).some((read) => valueIsUsed(read, hops + 1))
  }
  return true
}

/** 一个局部变量在它那个作用域里的每次读取。 */
function readsOf(name) {
  let scope = name.parent
  while (scope.parent && !ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent
  const reads = []
  const visit = (node) => {
    if (ts.isIdentifier(node) && node !== name && node.text === name.text
      && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
      && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) reads.push(node)
    ts.forEachChild(node, visit)
  }
  visit(scope)
  return reads
}

const isBinding = (node) => {
  const parent = node.parent
  return ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)
    || (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node))
    || (parent.name === node && !ts.isPropertyAccessExpression(parent) && !ts.isShorthandPropertyAssignment(parent))
}

/** 这个文件里管主人叫什么（改名导入、动态导入解构都认）；不是从别处拿来、也不是主人自己那份文件 → 不算。 */
function localNames(source, file, watched) {
  const names = new Map()
  for (const owner of watched) if (normalizePath(owner.path) === file) names.set(owner.symbol, owner.symbol)
  const symbols = new Set(watched.map((owner) => owner.symbol))
  const visit = (node) => {
    if ((ts.isImportSpecifier(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name)) {
      const original = node.propertyName?.text ?? node.name.text
      if (symbols.has(original)) names.set(node.name.text, original)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return names
}

/** 生产代码里每一次真拿走主人答案的地方：`[{ path, line, symbol }]`。只问有没有、丢掉不用、只提类型的不算。 */
export function answerUses({ owners, files, read }) {
  const code = owners.filter((owner) => isScannableSource(owner.path) && IDENTIFIER.test(owner.symbol))
  const symbols = new Set(code.map((owner) => owner.symbol))
  const uses = []
  if (!symbols.size) return uses
  for (const raw of files) {
    const file = normalizePath(raw)
    if (!isProductSource(file)) continue
    const text = read(file)
    if (typeof text !== 'string' || ![...symbols].some((symbol) => text.includes(symbol))) continue
    const { source, lineAt } = codeUnits(file, text)
    const names = localNames(source, file, code)
    const visit = (node) => {
      if (ts.isTypeNode(node)) return
      if (ts.isIdentifier(node)) {
        const member = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
        const symbol = member ? (symbols.has(node.text) ? node.text : null) : (isBinding(node) ? null : names.get(node.text))
        if (symbol) {
          const target = member ? node.parent : node
          // 原名转手（`{ quote }`、`{ quote: deps.quote }`）不算：接手的人问它时还叫这个名字，会在那边被看见。
          const handedOn = ts.isShorthandPropertyAssignment(target.parent) || (ts.isPropertyAssignment(target.parent) && target.parent.name.getText(source) === symbol)
          const called = ts.isCallExpression(target.parent) && target.parent.expression === target
          if (!handedOn && valueIsUsed(called ? target.parent : target)) uses.push({ path: file, line: lineAt(node.getStart(source)), symbol })
        }
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(source, visit)
  }
  return uses
}

/** 主人是一条规矩时，哪几份活着的规矩文件指到它（指路的写法和文件范围都用 gen-rules-view 那一套）。 */
export function ruleReferrers({ owner, files, read }) {
  if (normalizePath(owner?.path) !== RULES_JSON) return []
  return liveRuleFiles(files).flatMap((file) => String(read(file) ?? '').split('\n').flatMap((line, index) =>
    [...line.matchAll(POINTER)].some((match) => match[1] === owner.symbol) ? [{ path: file, line: index + 1, symbol: owner.symbol, doc: true }] : []))
}

// ─── 树上查 ──────────────────────────────────────────────────────────────────

const answerHint = (thing, file, symbol) => `node scripts/check-concept-owners.mjs --thing ${thing.name} --answer '${file}#${symbol}' --as 一处`

function shapeProblems(thing) {
  const problems = []
  const place = (value) => value && typeof value === 'object' && typeof value.path === 'string' && value.path && typeof value.symbol === 'string' && value.symbol
  for (const key of Object.keys(thing)) if (!THING_KEYS.has(key)) problems.push(`一件事只记三样，不认识的字段 ${key}`)
  if (!thing.name) problems.push('缺名字 name')
  if (!Array.isArray(thing.says) || !thing.says.length || !thing.says.every((word) => typeof word === 'string' && word.trim())) problems.push('缺 says：创作者会怎么说')
  if (thing.owner !== NO_OWNER && !place(thing.owner)) problems.push('owner 写文件加函数名；没有主人就写 "没有"')
  if (thing.owner !== NO_OWNER && !(thing.owner?.through ?? []).every(place)) problems.push('owner.through 每一条写文件加函数名')
  if (!Array.isArray(thing.places) || !thing.places.length || !thing.places.every(place)) problems.push('places 每一处写文件加最小的具名函数（文档写那一节的标题）')
  if (!(thing.unrelated ?? []).every((entry) => place(entry) && String(entry.why ?? '').trim().length >= 8)) problems.push('unrelated 每一条写文件、哪一节、为什么无关')
  return problems
}

/** 一件事在这棵树上还站不站得住。findings 的形状和 concept-owners-lib 一致。 */
export function evaluateThings({ things, concepts = [], files, ruleFiles = files, read }) {
  const findings = []
  const names = new Map(concepts.map((concept) => [concept.name, concept.subject]))
  const words = new Map()
  for (const thing of things) {
    const report = (rule, message, at = {}) => findings.push({ rule, concept: thing.name, ...at, message })
    const broken = shapeProblems(thing)
    for (const problem of broken) report('registry-invalid', problem)
    if (broken.length) continue
    if (names.has(thing.name)) report('registry-invalid', `名字和 ${names.get(thing.name)} 重了`)
    names.set(thing.name, thing.subject)
    for (const word of [thing.name, ...thing.says]) {
      if (words.has(word) && words.get(word) !== thing.name) report('registry-invalid', `「${word}」同时是「${words.get(word)}」的说法，派工时分不清是哪件`)
      words.set(word, thing.name)
    }
    const all = [...membersOf(thing), ...(thing.unrelated ?? [])]
    const seen = new Set()
    for (const entry of all) {
      if (seen.has(placeKey(entry))) report('registry-invalid', '同一处记了两遍', entry)
      seen.add(placeKey(entry))
    }
    for (const entry of all) {
      if (spansOf(entry.path, read(entry.path), entry.symbol).length) continue
      report('map-place-gone', read(entry.path) === null ? '这个文件不在了' : '这个文件里找不到它了', { path: entry.path, symbol: entry.symbol })
    }
    const spansIn = (entries, file) => entries.filter((entry) => normalizePath(entry.path) === file).flatMap((entry) => spansOf(file, read(file), entry.symbol))
    const hits = [...answerUses({ owners: ownersOf(thing), files, read }), ...ruleReferrers({ owner: thing.owner, files: ruleFiles, read })]
    for (const hit of hits) {
      const inside = (entries) => spansIn(entries, hit.path).some((span) => span.start <= hit.line && hit.line <= span.end)
      if (inside(membersOf(thing))) continue
      const [unit] = unitsAt(hit.path, read(hit.path), hit.line)
      const at = { path: hit.path, line: hit.line, symbol: unit?.name ?? '（文件顶层）' }
      if (!inside(thing.unrelated ?? [])) report('map-new-place', `用了「${thing.name}」主人 ${hit.symbol} 的答案，图里却没有它。跑 ${answerHint(thing, hit.path, at.symbol)}`, at)
      else if (!hit.doc) report('map-false-unrelated', `答的是「无关」，这一行却拿了 ${hit.symbol} 的答案去用，只能算一处`, at)
    }
    for (const entry of thing.unrelated ?? []) {
      if (!entry.path.endsWith('.md')) continue
      const text = String(read(entry.path) ?? '')
      const said = talksAbout(thing, text, spansOf(entry.path, text, entry.symbol))
      if (said) report('map-false-unrelated', `答的是「无关」，这一节却在讲「${said}」，只能算一处`, { path: entry.path, symbol: entry.symbol })
    }
  }
  return findings
}

/** 参照提交上记着的一处，函数还在、图里却没了：想拿掉它，要么它真没了，要么答「无关」写清为什么。 */
export function droppedPlaces({ things, referenceThings, read }) {
  const kept = new Set(things.flatMap((thing) => claimsOf(thing).write_api.map(placeKey)))
  return referenceThings.flatMap((thing) => thing.places
    .filter((place) => !kept.has(placeKey(place)) && spansOf(place.path, read(place.path), place.symbol).length)
    .map((place) => ({ rule: 'map-place-dropped', concept: thing.name, ...place, message: '它还在，图里却把它拿掉了' })))
}

/** 文档这几节里出现了这件事的哪个说法（指路那一句本身不算）。 */
function talksAbout(thing, text, spans) {
  const lines = text.split('\n')
  const body = spans.map((span) => lines.slice(span.start - 1, span.end).join('\n')).join('\n').replace(POINTER, '')
  return [thing.name, ...thing.says].find((word) => body.includes(word)) ?? null
}

/** 写的人答一句，名单自己改：返回改好的这件事；答得不对抛错，说清为什么不收。 */
export function answerThing(thing, { place, as, why = '', files, ruleFiles = files, read }) {
  const [file, ...rest] = String(place).split('#')
  const entry = { path: normalizePath(file), symbol: rest.join('#') }
  const here = spansOf(entry.path, read(entry.path), entry.symbol)
  const without = (list) => (list ?? []).filter((other) => placeKey(other) !== placeKey(entry))
  if (as === '没了') {
    if (here.length) throw new Error(`${placeKey(entry)} 还在，不能答「没了」`)
    return { ...thing, places: without(thing.places), ...(thing.unrelated ? { unrelated: without(thing.unrelated) } : {}) }
  }
  if (!here.length) throw new Error(`找不到 ${placeKey(entry)}：写文件加最小的具名函数（文档写那一节的标题）`)
  if (as === '一处') {
    // 搬了家的：同名那一条的老地方已经没有它了，就换成新地方。
    const stayed = without(thing.places).filter((other) => other.symbol !== entry.symbol || spansOf(other.path, read(other.path), other.symbol).length)
    const next = { ...thing, places: [...stayed, entry].sort((a, b) => (placeKey(a) < placeKey(b) ? -1 : 1)) }
    if (thing.unrelated) next.unrelated = without(thing.unrelated)
    return next
  }
  if (as !== '无关') throw new Error('--as 只有三种：一处 / 无关 / 没了')
  if (String(why).trim().length < 8) throw new Error('答「无关」要用 --why 写清为什么')
  const next = { ...thing, places: without(thing.places), unrelated: [...without(thing.unrelated), { ...entry, why: String(why).trim() }] }
  const refused = evaluateThings({ things: [next], files, ruleFiles, read }).find((item) => item.rule === 'map-false-unrelated')
  if (refused) throw new Error(`「无关」不收：${refused.path}${refused.line ? `:${refused.line}` : ''} ${refused.message}`)
  return next
}

// ─── 一次改动碰到了哪几处 ─────────────────────────────────────────────────────

/** `git diff -U0 --no-renames` → 每个文件改前、改后各动了哪些行。 */
export function changedLines(diff) {
  const files = new Map()
  let before = null
  let after = null
  const add = (file, side, start, count) => {
    if (!file) return
    if (!files.has(file)) files.set(file, { before: [], after: [] })
    for (let line = start; line < start + count; line += 1) files.get(file)[side].push(line)
  }
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) before = line === '--- /dev/null' ? null : line.slice(6)
    else if (line.startsWith('+++ ')) after = line === '+++ /dev/null' ? null : line.slice(6)
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (!hunk) continue
    add(before, 'before', Number(hunk[1]), Number(hunk[2] ?? 1))
    add(after, 'after', Number(hunk[3]), Number(hunk[4] ?? 1))
  }
  return files
}

/** 空行和整行注释动了不算动了这一处。 */
const isQuiet = (file, line) => !line.trim() || (isScannableSource(file) && /^\s*(?:\/\/|\/?\*)/.test(line))

/** 今天记着的一处，在那棵树上在哪：原地方；不在原地方就按函数名找，只有一处同名才认。 */
function locateIn(tree, member) {
  const file = normalizePath(member.path)
  const spans = spansOf(file, tree.read(file), member.symbol)
  if (spans.length) return { file, spans }
  if (!IDENTIFIER.test(member.symbol) || !isScannableSource(file)) return null
  const found = tree.files.filter((other) => isProductSource(other) && String(tree.read(other) ?? '').includes(member.symbol))
    .map((other) => ({ file: other, spans: spansOf(other, tree.read(other), member.symbol) })).filter((other) => other.spans.length)
  return found.length === 1 ? found[0] : null
}

/** 每件事：这次动了哪几处、没动哪几处（当时还没有的不算）。一处都没碰到的事不出现。 */
export function touchedThings({ things, before, after, diff }) {
  const changes = changedLines(diff)
  const loud = (tree, side) => new Map([...changes].map(([file, sides]) => {
    const lines = String(tree.read(file) ?? '').split('\n')
    return [file, sides[side].filter((line) => !isQuiet(file, lines[line - 1] ?? ''))]
  }))
  const sides = [[before, loud(before, 'before')], [after, loud(after, 'after')]]
  return things.map((thing) => {
    const seen = membersOf(thing).map((member) => ({ member, at: sides.map(([tree]) => locateIn(tree, member)) }))
    const moved = new Set()
    for (const [index, [, lines]] of sides.entries()) {
      const spans = seen.flatMap(({ member, at }) => (at[index]?.spans ?? []).map((span) => ({ member, file: at[index].file, ...span })))
      for (const [file, numbers] of lines) for (const line of numbers) {
        const [inner] = spans.filter((span) => span.file === file && span.start <= line && line <= span.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))
        if (inner) moved.add(inner.member)
      }
    }
    const describe = ({ member, at }) => {
      const then = (at[1] ?? at[0]).file
      return { path: member.path, symbol: member.symbol, ...(then === normalizePath(member.path) ? {} : { then }) }
    }
    const there = seen.filter(({ at }) => at[0] || at[1])
    // 只管转手的不催：它没有自己的一份答案。
    const relays = new Set(thing.owner.through ?? [])
    return {
      thing: thing.name,
      moved: there.filter(({ member }) => moved.has(member)).map(describe),
      left: there.filter(({ member }) => !moved.has(member) && !relays.has(member)).map(describe),
    }
  }).filter((item) => item.moved.length)
}
