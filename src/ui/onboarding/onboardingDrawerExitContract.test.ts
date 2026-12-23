// 普查清单：通过 TypeScript AST 动态枚举 OnboardingDrawer 返回的所有非首页子页并校验共享退出页壳。
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement
const directory = path.resolve('src/ui/onboarding')
const sources = new Map<string, ts.SourceFile>()
function source(file: string): ts.SourceFile {
  if (!sources.has(file)) {
    sources.set(file, ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true))
  }
  return sources.get(file)!
}

function component(file: ts.SourceFile, name: string): ts.Node {
  for (const declaration of file.statements) {
    if (ts.isFunctionDeclaration(declaration) && declaration.name?.text === name && declaration.body) {
      // Follow keyed wrappers that pass all page props through to a local implementation.
      const [statement] = declaration.body.statements
      if (statement && ts.isReturnStatement(statement) && statement.expression && ts.isJsxSelfClosingElement(statement.expression)) {
        const tag = statement.expression
        if (tag.attributes.properties.some(ts.isJsxSpreadAttribute)) return component(file, tag.tagName.getText())
      }
      return declaration.body
    }
    if (ts.isVariableStatement(declaration)) {
      const match = declaration.declarationList.declarations.find((item) => item.name.getText() === name)
      if (match?.initializer) return match.initializer
    }
    if (!ts.isImportDeclaration(declaration) && !ts.isExportDeclaration(declaration)) continue
    const specifier = declaration.moduleSpecifier
    if (!specifier || !ts.isStringLiteral(specifier)) continue
    const bindings = ts.isImportDeclaration(declaration) ? declaration.importClause?.namedBindings : declaration.exportClause
    if (!bindings || (!ts.isNamedImports(bindings) && !ts.isNamedExports(bindings))) continue
    const match = bindings.elements.find((item) => item.name.text === name)
    if (!match) continue
    const target = path.resolve(path.dirname(file.fileName), specifier.text + '.tsx')
    return component(source(target), match.propertyName?.text ?? name)
  }
  throw new Error('Cannot resolve ' + name + ' in ' + file.fileName)
}

function attribute(tag: Tag, name: string) {
  return tag.attributes.properties.find((prop): prop is ts.JsxAttribute =>
    ts.isJsxAttribute(prop) && prop.name.getText() === name)
}

function tagsIn(node: ts.Node): Tag[] {
  const tags: Tag[] = []
  function visit(child: ts.Node) {
    if (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) tags.push(child)
    ts.forEachChild(child, visit)
  }
  visit(node)
  return tags
}

// Only returned pages own navigation. Ignore callbacks and widgets inside page props or content.
function returnedPages(body: ts.Node): Tag[] {
  const pages: Tag[] = []
  const locals = new Map<string, ts.Expression>()
  function returned(node: ts.Node) {
    if (ts.isIdentifier(node)) {
      const value = locals.get(node.text)
      if (value) returned(value)
      return
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.getText() === 'renderInModelDialog') {
        node.arguments.forEach(returned)
      } else {
        const helper = locals.get(node.expression.getText())
        if (!helper || !ts.isArrowFunction(helper)) throw new Error('Uninspected page helper ' + node.expression.getText())
        if (ts.isBlock(helper.body)) visit(helper.body)
        else returned(helper.body)
      }
      return
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = ts.isJsxElement(node) ? node.openingElement : node
      const name = tag.tagName.getText()
      if (name === 'ModelSettingsHome') return
      if (name === 'ModelSettingsDetailBoundary' && ts.isJsxElement(node)) {
        const fallback = attribute(tag, 'fallback')?.initializer
        const child = node.children.find((item) => ts.isJsxElement(item) || ts.isJsxSelfClosingElement(item))
        if (!child || !attribute(ts.isJsxElement(child) ? child.openingElement : child, 'onBack')) {
          throw new Error('ModelSettingsDetailBoundary needs a child with onBack')
        }
        returned(child)
        if (fallback) returned(fallback)
      } else if (/^[A-Z]/.test(name)) {
        pages.push(tag)
      } else if (ts.isJsxElement(node)) {
        node.children.forEach(returned)
      }
      return
    }
    if (ts.isConditionalExpression(node)) {
      returned(node.whenTrue)
      returned(node.whenFalse)
      return
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) returned(node.right)
    if (ts.isJsxFragment(node)) node.children.forEach(returned)
    if (ts.isParenthesizedExpression(node)) returned(node.expression)
    if (ts.isJsxExpression(node) && node.expression) returned(node.expression)
  }
  function visit(node: ts.Node) {
    if (ts.isFunctionLike(node)) return
    if (ts.isVariableDeclaration(node) && node.initializer) locals.set(node.name.getText(), node.initializer)
    if (ts.isReturnStatement(node) && node.expression) returned(node.expression)
    else ts.forEachChild(node, visit)
  }
  visit(body)
  return pages
}

const drawer = source(path.join(directory, 'OnboardingDrawer.tsx'))
const pageRegistry = returnedPages(component(drawer, 'OnboardingDrawer'))
const shells = new Set(['ModelSettingsPageSurface', 'ModelSettingsPageHeader', 'SettingsPageHeader', 'ModelWorkspaceRecovery'])

describe('OnboardingDrawer exits', () => {
  it('covers direct, dialog, connection helper and recovery returns', () => {
    const names = pageRegistry.map((tag) => tag.tagName.getText())
    expect(names).toEqual(expect.arrayContaining([
      'IntegrationSelfCheckPanel', 'AdapterTaskWorkspace', 'ConnectionWorkspacePage', 'ModelWorkspacePage',
    ]))
    expect(names.filter((name) => name === 'ModelWorkspaceRecovery').length).toBeGreaterThanOrEqual(2)
  })

  for (const tag of pageRegistry) {
    const name = tag.tagName.getText()
    const line = drawer.getLineAndCharacterOfPosition(tag.getStart()).line + 1
    it(name + ' at drawer line ' + line + ' supplies an exit through a shared header', () => {
      expect(attribute(tag, 'onBack')?.initializer ?? attribute(tag, 'onClose')?.initializer).toBeDefined()
      const headers = tagsIn(component(drawer, name)).filter((item) => shells.has(item.tagName.getText()))
      expect(headers.length).toBeGreaterThan(0)
      for (const header of headers) expect(attribute(header, 'onBack')?.initializer).toBeDefined()
    })
  }

  it('only disables either self-check exit for work in flight, regardless of session availability', () => {
    const tags = tagsIn(component(drawer, 'IntegrationSelfCheckPanel'))
    const surface = tags.find((tag) => tag.tagName.getText() === 'ModelSettingsPageSurface')!
    const back = tags.find((tag) => attribute(tag, 'data-self-check-back'))!
    expect(attribute(surface, 'page')?.initializer?.getText()).toMatch(/^['"]selfCheck['"]$/)
    for (const disabled of [attribute(surface, 'backDisabled'), attribute(back, 'disabled')]) {
      expect(disabled?.initializer?.getText().replace(/\s/g, '')).toBe('{busy||backBusy}')
    }
  })
})
