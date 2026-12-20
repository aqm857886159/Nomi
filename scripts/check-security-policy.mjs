#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { trackedFiles } from './lib/gitPaths.mjs'
import { nightlyWalkInventory } from './nightly-walk-selection.mjs'

const owner = 'electron/security/permissionPolicy.ts'
const handlers = new Set(['setPermissionRequestHandler', 'setPermissionCheckHandler'])

function parse(file, text) {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
}

function scanHandlers(source, errors) {
  function visit(node) {
    let name
    if (ts.isPropertyAccessExpression(node)) name = node.name.text
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      name = node.argumentExpression.text
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const propName = node.propertyName ?? node.name
      if (ts.isComputedPropertyName(propName)) {
        if (ts.isStringLiteralLike(propName.expression)) name = propName.expression.text
      } else {
        name = propName.text
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) name = node.expression.text
    if (handlers.has(name)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart())
      errors.push(`${source.fileName}:${line + 1} ${name} must be installed by ${owner}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

// Read literal entries without executing Electron code. A dynamic row must never silently bypass the walk check.
function scanTable(source, walks, errors) {
  const declarations = source.statements.filter(ts.isVariableStatement).flatMap((s) => s.declarationList.declarations)
  let table = declarations.find((d) => d.name.text === 'PERMISSION_POLICY')?.initializer
  while (table && (ts.isSatisfiesExpression(table) || ts.isAsExpression(table) || ts.isParenthesizedExpression(table))) {
    table = table.expression
  }
  if (!table || !ts.isArrayLiteralExpression(table) || !table.elements.length) {
    errors.push(`${owner} requires a literal PERMISSION_POLICY table`)
    return
  }
  for (const row of table.elements) {
    const at = `${owner}:${source.getLineAndCharacterOfPosition(row.getStart()).line + 1}`
    if (!ts.isObjectLiteralExpression(row) || !row.properties.every((prop) =>
      ts.isPropertyAssignment(prop) && !ts.isComputedPropertyName(prop.name) && ts.isStringLiteralLike(prop.initializer))) {
      errors.push(`${at} permission entries must use literal fields`)
      continue
    }
    const { mode, positiveWalk } = Object.fromEntries(row.properties.map((prop) => [prop.name.text, prop.initializer.text]))
    if (mode === 'allow' && !walks.has(positiveWalk)) {
      errors.push(`${at} allow requires an existing, non-excluded nightly positiveWalk under tests/ux/: ${positiveWalk}`)
    }
  }
}

export function checkSecurityPolicy(root, files = trackedFiles({ cwd: root })) {
  const errors = []
  const policy = parse(owner, fs.readFileSync(path.join(root, owner), 'utf8'))
  scanTable(policy, new Set(nightlyWalkInventory({ root })), errors)
  for (const file of files) {
    if (file === owner || !/\.[cm]?[jt]sx?$/.test(file)) continue
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    if (text.includes('setPermission') || text.includes('\\u') || text.includes('\\x')) scanHandlers(parse(file, text), errors)
  }
  return errors
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkSecurityPolicy(fileURLToPath(new URL('../', import.meta.url)))
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else {
    console.log('Security policy OK: single permission owner and nightly coverage for all allow entries.')
  }
}
