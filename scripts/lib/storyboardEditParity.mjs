// 分镜表改法 ↔ 助手能力对齐检查（#464 条 6 · check:storyboard-owner 第六段）。
//
// 为什么要有它：人在分镜表上做得到（删镜、挪镜、复制、插在中间、删参考卡、换参考卡种类、改标题…），
// 助手却说「做不到、自己去左侧栏删」。每次分镜表加一种新改法，如果不在这张表和助手工具面上同步补齐，
// 这道门岗会立刻红。
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { importLocal, repoRoot } from './repoPaths.mjs'

/** 分镜表里所有把改法交给 `EditStoryboardPlan` 的 UI 源码。 */
export const STORYBOARD_UI_EDIT_FILES = Object.freeze([
  'src/workbench/creation/storyboard/StoryboardPlanEditor.tsx',
  'src/workbench/creation/storyboard/StoryboardShotTable.tsx',
  'src/workbench/creation/storyboard/StoryboardFilmAspect.tsx',
  'src/workbench/creation/storyboard/StoryboardPlanStrategyPanel.tsx',
])

/** 不是人主动做的「表上改法」（撤销恢复、参考图出图后的自动挂载）。 */
export const STORYBOARD_UI_SYSTEM_REACTIONS = Object.freeze(new Set([
  'restoredStoryboardPlan',
  'autoReferenceFromCanvas',
]))

/**
 * 分镜表上每一种人能做的改法 → 对应的助手模型可见动词与字段路径。
 * 改法函数名从 UI AST 现扫，动词与字段从 `VERB_DECLARATIONS` 现核——两边少一边都红。
 */
export const STORYBOARD_UI_EDIT_PARITY = Object.freeze({
  addShot: { verb: 'add_shots', field: 'shots' },
  insertShotAt: { verb: 'add_shots', field: 'beforeShotId' },
  editShot: { verb: 'update_shots', field: 'items' },
  setShotAspectOverride: { verb: 'update_shots', field: 'items.aspectRatio' },
  duplicateShotAt: { verb: 'arrange_shots', field: 'duplicate' },
  moveShot: { verb: 'arrange_shots', field: 'move' },
  withoutStoryboardRows: { verb: 'arrange_shots', field: 'remove' },
  addAnchor: { verb: 'add_anchors', field: 'anchors' },
  editAnchor: { verb: 'update_shots', field: 'items' },
  changeAnchorKind: { verb: 'update_shots', field: 'items.kind' },
  removeAnchor: { verb: 'arrange_shots', field: 'remove' },
  updateTitle: { verb: 'arrange_shots', field: 'title' },
  setPlanDefaultAspect: { verb: 'add_shots', field: 'aspectRatio' },
  applyMergeSuggestion: { verb: 'arrange_shots', field: 'remove' },
  applySplitSuggestion: { verb: 'add_shots', field: 'beforeShotId' },
})

const EDIT_DISPATCHERS = new Set(['editPlan', 'editHere', 'onChange'])

function unwrap(node) {
  let current = node
  while (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current) || ts.isAsExpression(current)) {
    current = current.expression
  }
  return current
}

/** 从一段分镜表 UI 源码里，找出所有通过 `editPlan` / `editHere` / `onChange` 传入的方案改法函数名。 */
export function findStoryboardUiEditFunctions(source, fileName = 'file.tsx') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found = []
  const recordCall = (expr, latestParam) => {
    const target = unwrap(expr)
    if (!ts.isCallExpression(target)) return
    const firstArg = target.arguments[0]
    if (!firstArg || !ts.isIdentifier(unwrap(firstArg)) || unwrap(firstArg).text !== latestParam) return
    const callee = unwrap(target.expression)
    const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null
    if (!name) return
    const line = file.getLineAndCharacterOfPosition(callee.getStart(file)).line + 1
    found.push({ name, line })
  }
  const inspectCallback = (callback) => {
    const fn = unwrap(callback)
    if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return
    const firstParam = fn.parameters[0]?.name
    if (!firstParam || !ts.isIdentifier(firstParam)) return
    const latestParam = firstParam.text
    if (ts.isBlock(fn.body)) {
      for (const stmt of fn.body.statements) {
        if (ts.isReturnStatement(stmt) && stmt.expression) recordCall(stmt.expression, latestParam)
      }
    } else {
      recordCall(fn.body, latestParam)
    }
  }
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      const calleeName = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null
      if (calleeName && EDIT_DISPATCHERS.has(calleeName) && node.arguments.length >= 1) {
        inspectCallback(node.arguments[0])
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

function schemaHasFieldPath(schema, fieldPath) {
  let current = schema
  for (const segment of fieldPath.split('.')) {
    if (!current || typeof current !== 'object') return false
    const props = current.properties ?? current.items?.properties
    if (!props || typeof props !== 'object' || !(segment in props)) return false
    current = props[segment]
  }
  return true
}

async function loadPublishedSchemas() {
  try {
    const [{ VERB_DECLARATIONS }, { toPublishedJsonSchema }] = await Promise.all([
      importLocal('electron/shared/agentCapabilities/verbDeclarations.ts'),
      importLocal('electron/shared/agentCapabilities/modelVisibleJsonSchema.ts'),
    ])
    return new Map(VERB_DECLARATIONS.map((verb) => [verb.name, toPublishedJsonSchema(verb.schema)]))
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    // 纯 node 进程（如 pnpm run check:storyboard-owner）不加载无后缀 .ts 导入；
    // 回退读 scripts/model-face-baseline/（由 scripts/check-model-face-frozen.mjs 保证与 VERB_DECLARATIONS 逐字节一致）。
    const baseDir = path.join(repoRoot, 'scripts/model-face-baseline')
    const meta = JSON.parse(fs.readFileSync(path.join(baseDir, '_meta.json'), 'utf8'))
    const map = new Map()
    for (const name of meta.order ?? []) {
      const record = JSON.parse(fs.readFileSync(path.join(baseDir, `${name}.json`), 'utf8'))
      if (record.publishedJsonSchema) map.set(name, record.publishedJsonSchema)
    }
    return map
  }
}

/**
 * 核对分镜表 UI 的全部改法是否都在助手模型可见工具面里有真落脚点。
 * @param {{ extraUiFiles?: Array<{ file: string; source: string }>; overrideParityMap?: Record<string, { verb: string; field: string }> }} [options]
 */
export async function checkStoryboardEditParity(options = {}) {
  const parityMap = { ...STORYBOARD_UI_EDIT_PARITY, ...(options.overrideParityMap ?? {}) }
  const publishedByVerb = await loadPublishedSchemas()

  const violations = []
  const discovered = new Set()
  const sources = [
    ...STORYBOARD_UI_EDIT_FILES.map((file) => ({ file, source: fs.readFileSync(path.join(repoRoot, file), 'utf8') })),
    ...(options.extraUiFiles ?? []),
  ]

  for (const { file, source } of sources) {
    for (const hit of findStoryboardUiEditFunctions(source, file)) {
      if (STORYBOARD_UI_SYSTEM_REACTIONS.has(hit.name)) continue
      discovered.add(hit.name)
      const mapping = parityMap[hit.name]
      if (!mapping) {
        violations.push(`${file}:${hit.line}: storyboard UI edit "${hit.name}" has no matching agent capability in STORYBOARD_UI_EDIT_PARITY`)
        continue
      }
      const schema = publishedByVerb.get(mapping.verb)
      if (!schema) {
        violations.push(`${file}:${hit.line}: "${hit.name}" maps to missing agent verb "${mapping.verb}"`)
      } else if (!schemaHasFieldPath(schema, mapping.field)) {
        violations.push(`${file}:${hit.line}: "${hit.name}" maps to "${mapping.verb}.${mapping.field}", which does not exist in its published schema`)
      }
    }
  }

  for (const [editName, mapping] of Object.entries(parityMap)) {
    const schema = publishedByVerb.get(mapping.verb)
    if (!schema) {
      violations.push(`STORYBOARD_UI_EDIT_PARITY.${editName}: verb "${mapping.verb}" is not declared in VERB_DECLARATIONS`)
    } else if (!schemaHasFieldPath(schema, mapping.field)) {
      violations.push(`STORYBOARD_UI_EDIT_PARITY.${editName}: field "${mapping.field}" does not exist on verb "${mapping.verb}"`)
    }
  }

  return { discovered: [...discovered].sort(), violations }
}
