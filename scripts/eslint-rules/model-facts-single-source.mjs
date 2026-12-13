// 模型事实与鉴权词表单一真相源 ESLint 规则（Arch Wave W0-B · Proposal #7）。
//
// 源头防呆边界（Impossible by Construction）：
//   1. 禁止生产代码手写 `thinkingLevelMap: { ... }` 对象字面量——一律由 `scripts/gen-model-facts.mjs`
//      从 `@earendil-works/pi-ai` + `electron/catalog/piOwnerMap.json` 确定性生成到 `electron/shared/modelFacts.generated.ts`。
//   2. 禁止生产代码手抄 `VendorAuthType` 联合类型（≥3 项）或字面量数组（≥3 项）——一律从
//      `electron/shared/catalog/vendorAuth.ts` 导入（唯一字面量源为 `electron/shared/contracts/modelAccessCapabilities.ts`）。
//   3. 禁止生产代码手抄思考档位全量列表/联合类型（含 `off` 或 `minimal` 且 ≥4 项思考档位字面量）——一律从
//      `electron/shared/modelFacts.generated.ts` 或 `electron/shared/agentLane/laneContracts.ts` 导入。
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const AUTH_LITERALS = new Set(['none', 'bearer', 'x-api-key', 'query'])
const THINKING_LITERALS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
const THINKING_ANCHORS = new Set(['off', 'minimal'])

const MODEL_FACTS_GENERATED = 'electron/shared/modelFacts.generated.ts'
const ACTIVE_CATALOG_GENERATED = 'electron/shared/activeBuiltinCatalog.generated.ts'
const VENDOR_AUTH_CONTRACT = 'electron/shared/contracts/modelAccessCapabilities.ts'

const TEST_IGNORES = [
  '**/*.test.{ts,tsx,mts,cts}',
  '**/*.spec.{ts,tsx,mts,cts}',
  '**/*.e2e.{ts,tsx,mts,cts}',
  '**/__tests__/**',
  '**/__fixtures__/**',
  '**/testSupport/**',
  '**/*TestUtils.ts',
  '**/*.testkit.ts',
  'src/devlab/**',
]

export const MODEL_FACTS_RULE_ID = 'model-facts-single-source/no-duplicate-model-facts'

function stringLiteralValue(node) {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0 && node.quasis.length === 1) {
    return node.quasis[0].value.cooked ?? null
  }
  if (node.type === 'TSLiteralType') return stringLiteralValue(node.literal)
  return null
}

function collectExactStringLiterals(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return null
  const values = new Set()
  for (const node of nodes) {
    const value = stringLiteralValue(node)
    if (value === null) return null
    values.add(value)
  }
  return values
}

function isSubset(values, allowed) {
  for (const value of values) {
    if (!allowed.has(value)) return false
  }
  return true
}

function isDuplicateAuthCollection(values) {
  return values !== null && values.size >= 3 && isSubset(values, AUTH_LITERALS)
}

function isDuplicateThinkingCollection(values) {
  if (values === null || values.size < 4 || !isSubset(values, THINKING_LITERALS)) return false
  for (const anchor of THINKING_ANCHORS) {
    if (values.has(anchor)) return true
  }
  return false
}

function propertyKeyName(property) {
  if (!property || property.computed) return null
  if (property.key?.type === 'Identifier') return property.key.name
  if (property.key?.type === 'Literal' && typeof property.key.value === 'string') return property.key.value
  return null
}

export const modelFactsSingleSourceRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      handwrittenThinkingMap:
        '禁止手写 thinkingLevelMap 对象字面量：推理档位与 offToken 只能由 scripts/gen-model-facts.mjs 从 pi-ai + piOwnerMap.json 生成到 electron/shared/modelFacts.generated.ts（使用 declaredTextModelMeta()）。',
      duplicateVendorAuth:
        '禁止手抄 VendorAuthType 联合类型或字面量数组：请从 electron/shared/catalog/vendorAuth.ts 导入 VendorAuthType / VENDOR_AUTH_TYPES / VENDOR_AUTH_TYPE_SET。',
      duplicateThinkingLevels:
        '禁止手抄思考档位字面量列表或联合类型：请从 electron/shared/modelFacts.generated.ts 导入 GENERATED_THINKING_LEVELS / ThinkingLevel（或从 laneContracts.ts 导入 LANE_THINKING_LEVELS）。',
    },
  },
  create(context) {
    const relative = path.relative(REPO_ROOT, context.filename).split(path.sep).join('/')
    if (relative === MODEL_FACTS_GENERATED || relative === ACTIVE_CATALOG_GENERATED) return {}
    const allowVendorAuthLiterals = relative === VENDOR_AUTH_CONTRACT

    return {
      Property(node) {
        if (propertyKeyName(node) === 'thinkingLevelMap' && node.value?.type === 'ObjectExpression') {
          context.report({ node, messageId: 'handwrittenThinkingMap' })
        }
      },
      TSUnionType(node) {
        const values = collectExactStringLiterals(node.types)
        if (!allowVendorAuthLiterals && isDuplicateAuthCollection(values)) {
          context.report({ node, messageId: 'duplicateVendorAuth' })
          return
        }
        if (isDuplicateThinkingCollection(values)) {
          context.report({ node, messageId: 'duplicateThinkingLevels' })
        }
      },
      ArrayExpression(node) {
        const values = collectExactStringLiterals(node.elements)
        if (!allowVendorAuthLiterals && isDuplicateAuthCollection(values)) {
          context.report({ node, messageId: 'duplicateVendorAuth' })
          return
        }
        if (isDuplicateThinkingCollection(values)) {
          context.report({ node, messageId: 'duplicateThinkingLevels' })
        }
      },
    }
  },
}

export const modelFactsSingleSourcePlugin = {
  rules: {
    'no-duplicate-model-facts': modelFactsSingleSourceRule,
  },
}

export const modelFactsSingleSourceBlocks = [
  {
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.{ts,tsx,mts,cts}'],
    ignores: [...TEST_IGNORES, MODEL_FACTS_GENERATED, ACTIVE_CATALOG_GENERATED],
    plugins: { 'model-facts-single-source': modelFactsSingleSourcePlugin },
    rules: {
      [MODEL_FACTS_RULE_ID]: 'error',
    },
  },
]
