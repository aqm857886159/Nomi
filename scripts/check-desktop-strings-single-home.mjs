import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { trackedFiles } from './lib/gitPaths.mjs'

// 只降不升。主进程和裸 Node launcher 都能直接引用 electron/desktopStrings.ts。
export const CAP = 0

const languageCode = node => ts.isStringLiteralLike(node) && /^(en|zh|zh-CN)$/.test(node.text)
const comparisons = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
])

function selectsLanguage(node) {
  if (ts.isParenthesizedExpression(node)) return selectsLanguage(node.expression)
  if (ts.isIdentifier(node)) return /^(en|isEn|isEnglish)$/.test(node.text)
  if (!ts.isBinaryExpression(node) || !comparisons.has(node.operatorToken.kind)) return false
  const target = languageCode(node.right) ? node.left : languageCode(node.left) ? node.right : null
  return target && /(?:locale|language|lang)(?:\?\.)?(?:\(\))?$/i.test(target.getText())
}

// isInLocale 等判断返回布尔值，双方互为取反，不产生文案。
function isBooleanChoice({ whenTrue, whenFalse }) {
  return ts.isPrefixUnaryExpression(whenFalse) && whenFalse.operator === ts.SyntaxKind.ExclamationToken
    && whenFalse.operand.getText() === whenTrue.getText()
}

export function inlineSelections(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const hits = []
  function visit(node) {
    // 上游协议的语言码映射（例如 en / zh-CN → en / zh）不是文案。
    const branch = ts.isConditionalExpression(node) && selectsLanguage(node.condition)
      && !isBooleanChoice(node)
      && !(languageCode(node.whenTrue) && languageCode(node.whenFalse))
    const legacyCall = ts.isCallExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === 'L' && node.arguments.length === 3
    if (branch || legacyCall || (ts.isIfStatement(node) && selectsLanguage(node.expression))) {
      hits.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return hits
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = trackedFiles({ roots: ['electron'] }).filter(file =>
    /\.tsx?$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file) && !file.includes('/__tests__/')
    && file !== 'electron/desktopStrings.ts' && file !== 'electron/i18n.ts')
  const hits = files.flatMap(file => inlineSelections(file, readFileSync(file, 'utf8')))
  console.log(`desktop-strings-single-home: ${files.length} files, ${hits.length} inline selections (cap ${CAP})`)
  if (hits.length > CAP) {
    console.error('请将双语文案放入 electron/desktopStrings.ts 并调用 desktopT：\n' + hits.join('\n'))
    process.exitCode = 1
  }
}
