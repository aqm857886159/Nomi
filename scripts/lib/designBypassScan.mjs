// 「绕开设计系统原子」三道只减不增门岗的共用扫描器（2026-11-29，用户原话：设计系统里不该有太多写死的、不用现成组件的做法，
// 而且没有门）。三件事同一个根：现成原子（WorkbenchButton / NomiLoadingMark / ICON_TIERS）早就在，却没有任何东西拦住
// 「不用它、自己手写一份」，于是存量只增不减。同一个根，所以一份扫描器、一份基线（scripts/design-bypass-baseline.json）：
//   nativeButtons       design 原子之外的原生 `<button>`          → 用 WorkbenchButton / WorkbenchIconButton / NomiSegmented 等原子
//   loadingSpinners     `IconLoader*` 与 `animate-spin` 加载圈     → 用 NomiLoadingMark（或按钮自带的 loading 态）
//   iconTierDeviations  Tabler 图标手传 size / stroke 不在四档     → 引用 ICON_TIERS，或让按钮 / 容器按 iconTier 说了算
// 门岗挂在现有家族里：nativeButtons 归 check:controls，另两条归 check:icon-semantics（同一份基线文件，各读各的段）。
//
// 单位：一个 JSX 元素 / 一个加载圈 = 1 处（同一个元素上 IconLoader2 + animate-spin 只算一处，换成 NomiLoadingMark 才扣得干净）。
// 局限（诚实写出）：静态扫描只认字面量——`size={ICON_TIERS.bar.size}`、`size={n}` 判不了也不算偏离；
// 尺寸与描边按各自的值判，不判「是否同属一档」（16 + 1.8 两个值各自在档内，放行）。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { gitPaths } from './gitPaths.mjs'

export const DESIGN_BYPASS_BASELINE_REL = 'scripts/design-bypass-baseline.json'
export const DESIGN_BYPASS_SECTIONS = Object.freeze(['nativeButtons', 'loadingSpinners', 'iconTierDeviations'])

/**
 * 定义原子的文件：它们自己要用原生 `<button>` 才造得出原子，不算绕开。每条写理由，登记新原子要在这里过一遍
 * 「design 里有没有现成的」。（原子之外的调用方不在此列，一律走基线。）
 */
export const NATIVE_BUTTON_ATOM_FILES = Object.freeze({
  'src/design/actions.tsx': 'WorkbenchButton / WorkbenchIconButton / ActionCard 的宿主：原子本体，必须自己渲染 <button>',
  'src/design/NomiSegmented.tsx': '分段控件原子：每一段是一个 <button>（role=radio 语义由原子保证）',
  'src/design/NomiSelect.tsx': '下拉选择原子：触发器与选项行是 <button>（combobox 语义由原子保证）',
  'src/design/NomiOverflowRow.tsx': '溢出行原子：「更多」触发器是 <button>',
  'src/design/identity.tsx': '品牌身份原子：可点的 logo 是 <button>（NomiLogo 的 onClick 形态）',
})

/** 加载圈的定义处：NomiLoadingMark 自己要用 animate-spin 才转得起来。 */
export const LOADING_SPINNER_ATOM_FILES = Object.freeze({
  'src/design/identity.tsx': 'NomiLoadingMark 本体：全仓唯一的加载动画，转动由它自己的 animate-spin 实现',
})

/** 图标的两个入口：包本身，和 src/vendor/tablerIcons（按需 re-export 的瘦身入口）。 */
const isTablerModule = (specifier) => specifier === '@tabler/icons-react' || /(?:^|\/)vendor\/tablerIcons$/.test(specifier)
const SPINNER_ICON = /^IconLoader\d?$/
const ANIMATE_SPIN = /(?:^|[\s:])animate-spin(?:\s|$)/

/** 哪些文件归这三道门岗：生产 src 的 tsx；不含测试与设计实验室（陈列场景不是产品面）。 */
export function isDesignBypassScanned(rel) {
  if (!rel.startsWith('src/') || !rel.endsWith('.tsx')) return false
  if (/\.(test|spec)\.tsx$/.test(rel)) return false
  if (rel.startsWith('src/devlab/')) return false
  return true
}

/** 从 src/design/iconTiers.ts 读四档的 size / stroke——数字只有一份，读不到就红，不退回硬编码。 */
export function readIconTiers(iconTiersSource) {
  const body = /export const ICON_TIERS\s*=\s*\{([\s\S]*?)\}\s*as const/.exec(iconTiersSource)?.[1]
  if (!body) throw new Error('iconTiers.ts 里读不到 ICON_TIERS：四档是图标尺寸门岗的判据，必须登记在这份常量里')
  const sizes = new Set()
  const strokes = new Set()
  const tierPattern = /\w+\s*:\s*\{\s*size\s*:\s*(\d+(?:\.\d+)?)\s*,\s*stroke\s*:\s*(\d+(?:\.\d+)?)\s*\}/g
  let match
  while ((match = tierPattern.exec(body)) !== null) {
    sizes.add(Number(match[1]))
    strokes.add(Number(match[2]))
  }
  if (sizes.size === 0) throw new Error('ICON_TIERS 里一档都没解析出来：格式应为 `name: { size: N, stroke: N }`')
  return { sizes, strokes }
}

function numberOf(expression) {
  if (!expression) return null
  if (ts.isNumericLiteral(expression)) return Number(expression.text)
  if ((ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) && /^\d+(?:\.\d+)?$/.test(expression.text.trim())) {
    return Number(expression.text.trim())
  }
  return null
}

function openingOf(node) {
  if (ts.isJsxSelfClosingElement(node)) return node
  if (ts.isJsxOpeningElement(node)) return node
  return null
}

function enclosingOpening(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxOpeningElement(current) || ts.isJsxSelfClosingElement(current)) return current
    if (ts.isJsxElement(current) || ts.isBlock(current) || ts.isSourceFile(current)) return null
  }
  return null
}

/** 一个文件里三类绕开的命中（行号升序）。`tiers` 来自 readIconTiers。 */
export function scanDesignBypassFile(rel, text, tiers) {
  const found = { nativeButtons: [], loadingSpinners: [], iconTierDeviations: [] }
  if (!/<button|IconLoader|animate-spin|@tabler\/icons-react|tablerIcons/.test(text)) return found
  const sourceFile = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lineOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1

  /** 本地名 → Tabler 原名（`import { IconLoader2 as Spinner }` 也认得）。 */
  const tabler = new Map()
  sourceFile.forEachChild((node) => {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return
    if (!isTablerModule(node.moduleSpecifier.text)) return
    const named = node.importClause?.namedBindings
    if (named && ts.isNamedImports(named)) for (const el of named.elements) tabler.set(el.name.text, (el.propertyName ?? el.name).text)
  })

  const skipButtons = rel in NATIVE_BUTTON_ATOM_FILES
  const skipSpinners = rel in LOADING_SPINNER_ATOM_FILES
  const spinnerElements = new Set()

  const visit = (node) => {
    const opening = openingOf(node)
    if (opening) {
      const tag = opening.tagName.getText(sourceFile)
      if (tag === 'button' && !skipButtons) found.nativeButtons.push({ line: lineOf(opening), detail: '<button>' })
      const iconName = tabler.get(tag)
      if (iconName) {
        if (SPINNER_ICON.test(iconName) && !skipSpinners) {
          spinnerElements.add(opening)
          found.loadingSpinners.push({ line: lineOf(opening), detail: `<${iconName}>` })
        }
        const offenders = []
        for (const attr of opening.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || !attr.initializer) continue
          const name = attr.name.getText(sourceFile)
          if (name !== 'size' && name !== 'stroke') continue
          const value = numberOf(ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer)
          if (value === null) continue
          if (!(name === 'size' ? tiers.sizes : tiers.strokes).has(value)) offenders.push(`${name}=${value}`)
        }
        if (offenders.length > 0) found.iconTierDeviations.push({ line: lineOf(opening), detail: `<${iconName} ${offenders.join(' ')}>` })
      }
    }
    node.forEachChild(visit)
  }
  visit(sourceFile)

  // animate-spin：类名里的转圈（motion-reduce: 之类的前缀也认）。已经算在同元素 IconLoader 上的不重复计。
  if (!skipSpinners && text.includes('animate-spin')) {
    const spin = (node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        if (ANIMATE_SPIN.test(node.text)) {
          const host = enclosingOpening(node)
          if (!host || !spinnerElements.has(host)) found.loadingSpinners.push({ line: lineOf(node), detail: 'animate-spin' })
        }
      }
      node.forEachChild(spin)
    }
    spin(sourceFile)
  }

  for (const section of DESIGN_BYPASS_SECTIONS) found[section].sort((a, b) => a.line - b.line)
  return found
}

/** 全仓扫描：{ 段: { 文件: 命中[] } }（只含有命中的文件）。 */
export function scanDesignBypassRepo(root) {
  const tiers = readIconTiers(fs.readFileSync(path.join(root, 'src/design/iconTiers.ts'), 'utf8'))
  const result = Object.fromEntries(DESIGN_BYPASS_SECTIONS.map((section) => [section, {}]))
  const files = Array.from(new Set(gitPaths(['ls-files', '--cached', '--others', '--exclude-standard', 'src'], { cwd: root })))
    .filter(isDesignBypassScanned)
    .filter((rel) => fs.existsSync(path.join(root, rel)))
    .sort()
  for (const rel of files) {
    const found = scanDesignBypassFile(rel, fs.readFileSync(path.join(root, rel), 'utf8'), tiers)
    for (const section of DESIGN_BYPASS_SECTIONS) if (found[section].length > 0) result[section][rel] = found[section]
  }
  return result
}

export function loadDesignBypassBaseline(root) {
  const file = path.join(root, DESIGN_BYPASS_BASELINE_REL)
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  return Object.fromEntries(DESIGN_BYPASS_SECTIONS.map((section) => [section, saved[section] ?? {}]))
}

/**
 * 棘轮判定：逐文件计数，新增 / 超出 → errors；清理了 → warnings（提示把基线收紧）。
 * baseline 里的文件已无命中同样给黄牌。没有「先放过」的开关。
 */
export function judgeDesignBypassSection(found, baseline, { label, hint, writeCommand }) {
  const errors = []
  const warnings = []
  for (const [rel, hits] of Object.entries(found)) {
    const limit = baseline[rel] ?? 0
    if (hits.length > limit) {
      errors.push(
        `✗ ${label}：${rel} ${hits.length} 处 > 基线 ${limit}\n`
        + hits.map((hit) => `    ${rel}:${hit.line}  ${hit.detail}`).join('\n')
        + `\n    修法：${hint}`,
      )
    } else if (hits.length < limit) {
      warnings.push(`↓ ${label}：${rel} ${hits.length} 处 < 基线 ${limit}（已清理，请跑 ${writeCommand} 收紧基线）`)
    }
  }
  for (const rel of Object.keys(baseline)) {
    if (!(rel in found)) warnings.push(`↓ ${label}基线 ${rel} 已无命中（请跑 ${writeCommand} 删掉这条）`)
  }
  return { errors, warnings }
}

export const DESIGN_BYPASS_WRITE_COMMAND = 'node scripts/lib/designBypassScan.mjs --write-baseline'

const countsOf = (bySection) => Object.fromEntries(Object.entries(bySection).map(([rel, hits]) => [rel, hits.length]))
export const designBypassTotals = (found) => Object.fromEntries(
  DESIGN_BYPASS_SECTIONS.map((section) => [section, Object.values(found[section]).reduce((sum, hits) => sum + hits.length, 0)]),
)

export function designBypassBaselineText(found) {
  return `${JSON.stringify({
    _comment: [
      '绕开设计系统原子的存量棘轮（逐文件计数，只减不增）。规则、单位与局限见 scripts/lib/designBypassScan.mjs 头注，规则本体见设计系统 §1.8 / §6。',
      'nativeButtons：design 原子之外的原生 <button>（门岗 check:controls）；loadingSpinners：IconLoader* / animate-spin 加载圈，应为 NomiLoadingMark；',
      'iconTierDeviations：Tabler 图标手传的 size / stroke 不在 ICON_TIERS 四档（后两条门岗 check:icon-semantics）。',
      '改好一处就把对应文件的数字降下来或删掉条目；不许往里加新条目、不许调大数字。重拍（只在真的清掉存量之后）：node scripts/lib/designBypassScan.mjs --write-baseline',
    ],
    ...Object.fromEntries(DESIGN_BYPASS_SECTIONS.map((section) => [section, countsOf(found[section])])),
  }, null, 2)}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href && process.argv.includes('--write-baseline')) {
  const root = process.cwd()
  const found = scanDesignBypassRepo(root)
  const saved = loadDesignBypassBaseline(root)
  const grown = []
  for (const section of DESIGN_BYPASS_SECTIONS) {
    for (const [rel, hits] of Object.entries(found[section])) {
      if (hits.length > (saved[section][rel] ?? 0)) grown.push(`${section} ${rel} ${saved[section][rel] ?? 0} → ${hits.length}`)
    }
  }
  if (grown.length > 0 && !process.argv.includes('--init')) {
    console.error(`✗ 基线只许收紧不许放宽，这些会变大（先清掉新增，或首次建基线加 --init）：\n  ${grown.join('\n  ')}`)
    process.exit(1)
  }
  fs.writeFileSync(path.join(root, DESIGN_BYPASS_BASELINE_REL), designBypassBaselineText(found))
  console.log(`✓ 已重写 ${DESIGN_BYPASS_BASELINE_REL}：${JSON.stringify(designBypassTotals(found))}`)
}
