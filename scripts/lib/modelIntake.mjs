import ts from 'typescript'
import { BILLING_MODEL_KINDS } from '../../electron/shared/contracts/modelAccessCapabilities.ts'

const identity = (vendor, kind, model) => JSON.stringify([vendor, kind, model])

function invalid(reason) {
  throw new Error('Step 0：无法读取 base 的 ActiveBuiltinCatalog，' + reason)
}

function fields(type) {
  if (!type || !ts.isTypeLiteralNode(type) || !type.members.length) invalid('需要非空的供应商和模型类型表')
  const result = new Map()
  for (const field of type.members) {
    if (!ts.isPropertySignature(field) || !field.type || field.questionToken ||
        !(ts.isStringLiteral(field.name) || ts.isIdentifier(field.name))) invalid('属性格式错误')
    const key = field.name.text
    if (!key.trim() || result.has(key)) invalid('属性名为空或重复')
    result.set(key, field.type)
  }
  return result
}

// 只解析 base 的生成类型，不执行旧代码。解析器容错产出的残缺语法树不能当作完整清单。
function previousModels(text) {
  if (typeof text !== 'string' || !text.trim()) invalid('缺少基准文件')
  const source = ts.createSourceFile('activeBuiltinCatalog.generated.ts', text, ts.ScriptTarget.Latest)
  const aliases = source.statements.filter((s) => ts.isTypeAliasDeclaration(s) && s.name.text === 'ActiveBuiltinCatalog')
  if (source.parseDiagnostics.length || aliases.length !== 1) invalid('语法错误或清单声明不唯一')
  const seen = new Set()
  for (const [vendor, kinds] of fields(aliases[0].type)) {
    for (const [kind, models] of fields(kinds)) {
      if (!BILLING_MODEL_KINDS.includes(kind)) invalid('未知模型类型 ' + kind)
      for (const item of ts.isUnionTypeNode(models) ? models.types : [models]) {
        if (!ts.isLiteralTypeNode(item) || !ts.isStringLiteral(item.literal) || !item.literal.text.trim()) invalid('型号须为非空字符串字面量')
        seen.add(identity(vendor, kind, item.literal.text))
      }
    }
  }
  return seen
}

export function missingIntakeProofs({ baseText, models, tables }) {
  const previous = previousModels(baseText)
  const missing = []
  for (const { vendorKey, kind, modelKey, meta } of models) {
    if (kind === 'text' || previous.has(identity(vendorKey, kind, modelKey))) continue
    const id = meta?.archetypeId
    const model = [vendorKey, kind, modelKey].join('/')
    if (typeof id !== 'string' || !id.trim()) missing.push(model + ' 缺少 meta.archetypeId')
    else if (!tables.some((t) => t.vendor === vendorKey && t.archetypeId === id)) {
      missing.push(model + ' 缺少本渠道的能力表（archetype: ' + id + '）')
    }
  }
  return missing.sort()
}
