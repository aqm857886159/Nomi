import { redactKernel } from '../shared/redaction/redactKernel'
// Shared MCP `capability_input_invalid` detail extraction, sanitization, and zh/en formatting.
//
// Single source of truth for turning schema validation issues (from `@modelcontextprotocol/server`'s
// `fromJsonSchema` validator, ZodError, RpcError, or SurfacePortWireError) into bounded, safe,
// human- and model-readable field diagnostics on the MCP error surface.
import { fromJsonSchema, specTypeSchemas } from '@modelcontextprotocol/server'
import { closestKey, issuesFromZod, zodIssuesOfError } from '../shared/agentLane/toolInputIssues'

export type McpInputValidationIssue = Readonly<{
  field: string
  reason: string
  expected?: string
}>

export type McpInputValidationDetails = Readonly<{
  fields: readonly string[]
  issues: readonly McpInputValidationIssue[]
}>

type ResultLocale = 'zh-CN' | 'en'

type JsonSchemaNode = Readonly<{
  type?: unknown
  enum?: readonly unknown[]
  const?: unknown
  properties?: Readonly<Record<string, JsonSchemaNode>>
  additionalProperties?: unknown
  items?: unknown
  anyOf?: readonly JsonSchemaNode[]
  oneOf?: readonly JsonSchemaNode[]
  allOf?: readonly JsonSchemaNode[]
}>

const MAX_ISSUES = 6
const MAX_FIELD_LEN = 80
const MAX_REASON_LEN = 160
const MAX_EXPECTED_LEN = 180
const MAX_ALLOWED_ENUM_VALUES = 8
const MAX_ALLOWED_KEYS = 8
const MAX_RENDERED_CHARS = 600

/** Strip stack traces, collapse newlines, redact local paths/secrets, and bound length. */
export function sanitizeValidationText(raw: string, maxLen = MAX_REASON_LEN): string {
  const withoutStack = String(raw || '').split(/\r?\n\s*at\s+/)[0] ?? ''
  const clean = redactKernel(withoutStack, { mask: '[redacted]', pathMask: '[redacted]' })
    .replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean
}

function schemaBranches(node: JsonSchemaNode): JsonSchemaNode[] {
  return [node, ...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])]
}

function schemaNodeAt(schema: unknown, segments: readonly string[]): JsonSchemaNode | undefined {
  let node = schema && typeof schema === 'object' ? (schema as JsonSchemaNode) : undefined
  for (const segment of segments) {
    if (!node) return undefined
    let next: JsonSchemaNode | undefined
    for (const branch of schemaBranches(node)) {
      if (branch.properties && Object.prototype.hasOwnProperty.call(branch.properties, segment)) {
        next = branch.properties[segment]
        break
      }
      if (/^\d+$/.test(segment) && branch.items && typeof branch.items === 'object' && !Array.isArray(branch.items)) {
        next = branch.items as JsonSchemaNode
        break
      }
      if (branch.additionalProperties && typeof branch.additionalProperties === 'object') {
        next = branch.additionalProperties as JsonSchemaNode
        break
      }
    }
    node = next
  }
  return node
}

function allowedValuesAt(schema: unknown, segments: readonly string[]): string[] {
  const node = schemaNodeAt(schema, segments)
  if (!node) return []
  const values: string[] = []
  const seen = new Set<string>()
  for (const branch of schemaBranches(node)) {
    if (Array.isArray(branch.enum)) {
      for (const item of branch.enum) {
        const text = String(item)
        if (!seen.has(text)) {
          seen.add(text)
          values.push(text)
        }
      }
    }
    if (branch.const !== undefined) {
      const text = String(branch.const)
      if (!seen.has(text)) {
        seen.add(text)
        values.push(text)
      }
    }
  }
  return values
}

function allowedKeysAt(schema: unknown, segments: readonly string[]): string[] {
  const node = schemaNodeAt(schema, segments)
  if (!node) return []
  const keys: string[] = []
  const seen = new Set<string>()
  for (const branch of schemaBranches(node)) {
    for (const key of Object.keys(branch.properties ?? {})) {
      if (!seen.has(key)) {
        seen.add(key)
        keys.push(key)
      }
    }
  }
  return keys
}

function valueAt(root: unknown, segments: readonly string[]): unknown {
  let current: unknown = root
  for (const segment of segments) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function formatBoundedList(values: readonly string[], limit: number): string {
  if (values.length === 0) return ''
  const shown = values.slice(0, limit).join(', ')
  return values.length > limit ? `${shown}, …` : shown
}

function pointerSegments(rawPointer: string | undefined): string[] {
  if (!rawPointer) return []
  return rawPointer
    .split('/')
    .filter(Boolean)
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
}

function joinFieldPath(segments: readonly string[]): string {
  const joined = segments.length > 0 ? segments.join('.') : '(root)'
  return sanitizeValidationText(joined, MAX_FIELD_LEN) || '(root)'
}

function finalizeIssues(rawIssues: readonly McpInputValidationIssue[]): McpInputValidationDetails | null {
  const issues: McpInputValidationIssue[] = []
  const seen = new Set<string>()
  for (const item of rawIssues) {
    const field = sanitizeValidationText(item.field, MAX_FIELD_LEN) || '(root)'
    const reason = sanitizeValidationText(item.reason, MAX_REASON_LEN) || 'invalid'
    const expected = item.expected ? sanitizeValidationText(item.expected, MAX_EXPECTED_LEN) : undefined
    const key = `${field}|${reason}|${expected ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    issues.push(expected ? { field, reason, expected } : { field, reason })
    if (issues.length >= MAX_ISSUES) break
  }
  if (issues.length === 0) return null
  const fields: string[] = []
  const seenFields = new Set<string>()
  for (const issue of issues) {
    if (!seenFields.has(issue.field)) {
      seenFields.add(issue.field)
      fields.push(issue.field)
    }
  }
  return { fields, issues }
}

/**
 * Extract structured field-level diagnostics from `@modelcontextprotocol/server`'s `fromJsonSchema`
 * validation output plus the tool's JSON Schema and rejected arguments.
 */
export function extractSchemaValidationDetails(
  rawIssues: ReadonlyArray<{ message: string; path?: ReadonlyArray<unknown> }>,
  schema: unknown,
  args: unknown,
): McpInputValidationDetails | null {
  const collected: McpInputValidationIssue[] = []
  const parts = rawIssues.flatMap((issue) =>
    String(issue.message || '')
      .split(/,\s+(?=data(?:\b|\/))/)
      .map((part) => part.trim())
      .filter(Boolean),
  )

  for (const part of parts) {
    const reqMatch = /^data(?:\/([^\s]+))?\s+must have required property '([^']+)'$/.exec(part)
    if (reqMatch) {
      const segments = [...pointerSegments(reqMatch[1]), reqMatch[2]!]
      collected.push({ field: joinFieldPath(segments), reason: 'required' })
      continue
    }

    const enumMatch = /^data(?:\/([^\s]+))?\s+must be equal to one of the allowed values$/.exec(part)
    if (enumMatch) {
      const segments = pointerSegments(enumMatch[1])
      const allowed = allowedValuesAt(schema, segments)
      collected.push({
        field: joinFieldPath(segments),
        reason: 'not_allowed',
        ...(allowed.length > 0 ? { expected: formatBoundedList(allowed, MAX_ALLOWED_ENUM_VALUES) } : {}),
      })
      continue
    }

    const additionalMatch = /^data(?:\/([^\s]+))?\s+must NOT have additional properties$/.exec(part)
    if (additionalMatch) {
      const segments = pointerSegments(additionalMatch[1])
      const allowedKeys = allowedKeysAt(schema, segments)
      const targetValue = valueAt(args, segments)
      const unknownKeys =
        targetValue && typeof targetValue === 'object' && !Array.isArray(targetValue)
          ? Object.keys(targetValue as Record<string, unknown>).filter((key) => !allowedKeys.includes(key))
          : []
      if (unknownKeys.length > 0) {
        for (const key of unknownKeys.slice(0, 3)) {
          const nearest = allowedKeys.length > 0 ? closestKey(key, allowedKeys) : undefined
          const expectedParts = [
            nearest ? `did you mean "${nearest}"` : '',
            allowedKeys.length > 0 ? formatBoundedList(allowedKeys, MAX_ALLOWED_KEYS) : '',
          ].filter(Boolean)
          collected.push({
            field: joinFieldPath([...segments, key]),
            reason: 'unknown_field',
            ...(expectedParts.length > 0 ? { expected: expectedParts.join('; ') } : {}),
          })
        }
      } else {
        collected.push({
          field: joinFieldPath(segments),
          reason: 'unknown_field',
          ...(allowedKeys.length > 0 ? { expected: formatBoundedList(allowedKeys, MAX_ALLOWED_KEYS) } : {}),
        })
      }
      continue
    }

    const genericMatch = /^data(?:\/([^\s]+))?\s+(.+)$/.exec(part)
    if (genericMatch) {
      const segments = pointerSegments(genericMatch[1])
      collected.push({
        field: joinFieldPath(segments),
        reason: genericMatch[2]!,
      })
    }
  }

  return finalizeIssues(collected)
}

function asStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    return value
      .split(/[;,]/)
      .map((item) => item.trim())
      .filter(Boolean)
  }
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string | number => typeof item === 'string' || typeof item === 'number')
      .map((item) => String(item).trim())
      .filter(Boolean)
  }
  return []
}

/**
 * Normalize structured invalid-input details from any MCP error producer:
 * `details.issues`, `details.field`/`fields`/`rejectedFields`, `error.fields`, `ZodError`, or `nextAction`.
 */
export function normalizeInvalidInputDetails(
  errorRecord: Record<string, unknown>,
  rawError?: unknown,
): McpInputValidationDetails | null {
  const detailsObj =
    errorRecord.details && typeof errorRecord.details === 'object' && !Array.isArray(errorRecord.details)
      ? (errorRecord.details as Record<string, unknown>)
      : null

  const collected: McpInputValidationIssue[] = []

  if (detailsObj && Array.isArray(detailsObj.issues)) {
    for (const raw of detailsObj.issues) {
      if (!raw || typeof raw !== 'object') continue
      const rec = raw as Record<string, unknown>
      const field =
        typeof rec.field === 'string'
          ? rec.field
          : typeof rec.path === 'string'
            ? rec.path
            : Array.isArray(rec.path)
              ? rec.path.map(String).join('.')
              : '(root)'
      const reason =
        typeof rec.reason === 'string'
          ? rec.reason
          : typeof rec.message === 'string'
            ? rec.message
            : 'invalid'
      const expected =
        typeof rec.expected === 'string'
          ? rec.expected
          : Array.isArray(rec.allowed)
            ? formatBoundedList(rec.allowed.map(String), MAX_ALLOWED_ENUM_VALUES)
            : Array.isArray(rec.allowedValues)
              ? formatBoundedList(rec.allowedValues.map(String), MAX_ALLOWED_ENUM_VALUES)
              : undefined
      collected.push({ field, reason, ...(expected ? { expected } : {}) })
    }
  }

  if (collected.length === 0 && detailsObj) {
    const fieldNames = [
      ...asStringList(detailsObj.field),
      ...asStringList(detailsObj.fields),
      ...asStringList(detailsObj.rejectedFields),
      ...asStringList(detailsObj.path),
    ]
    const reason =
      typeof detailsObj.reason === 'string'
        ? detailsObj.reason
        : typeof detailsObj.expected === 'string' || Array.isArray(detailsObj.allowedValues) || Array.isArray(detailsObj.allowed)
          ? 'not_allowed'
          : 'invalid'
    const expected =
      typeof detailsObj.expected === 'string'
        ? detailsObj.expected
        : Array.isArray(detailsObj.allowedValues)
          ? formatBoundedList(detailsObj.allowedValues.map(String), MAX_ALLOWED_ENUM_VALUES)
          : Array.isArray(detailsObj.allowed)
            ? formatBoundedList(detailsObj.allowed.map(String), MAX_ALLOWED_ENUM_VALUES)
            : undefined
    for (const field of fieldNames) {
      collected.push({ field, reason, ...(expected ? { expected } : {}) })
    }
  }

  if (collected.length === 0 && errorRecord.fields !== undefined) {
    for (const entry of asStringList(errorRecord.fields)) {
      const spaceIdx = entry.indexOf(' ')
      if (spaceIdx > 0) {
        collected.push({ field: entry.slice(0, spaceIdx), reason: entry.slice(spaceIdx + 1) })
      } else {
        collected.push({ field: entry, reason: 'invalid' })
      }
    }
  }

  if (collected.length === 0) {
    for (const issue of issuesFromZod(zodIssuesOfError(rawError) ?? [], undefined)) {
      const expected = issue.allowed?.length
        ? formatBoundedList(issue.allowed, MAX_ALLOWED_ENUM_VALUES)
        : issue.expected ?? (issue.min !== undefined ? `≥ ${issue.min}` : issue.max !== undefined ? `≤ ${issue.max}` : undefined)
      collected.push({
        field: issue.path,
        reason: issue.kind === 'missing' ? 'required' : issue.note || issue.kind || 'invalid',
        ...(expected ? { expected } : {}),
      })
    }
  }

  return finalizeIssues(collected)
}

/** Both SDK envelope failures and Zod branch failures have one public identity.
 * Never stringify ZodError.message: the JSON issue list can include received values. */
export function mcpValidationErrorCode(error: unknown) {
  return zodIssuesOfError(error) ? 'capability_input_invalid' : undefined
}

function localizedReason(reason: string, locale: ResultLocale): string {
  const en = locale === 'en'
  switch (reason) {
    case 'required':
      return en ? 'required field is missing' : '缺少必填字段'
    case 'not_allowed':
      return en ? 'value is not allowed' : '取值不合法'
    case 'unknown_field':
      return en ? 'unknown field' : '未识别字段'
    case 'wrong_type':
      return en ? 'wrong type' : '类型不符'
    case 'out_of_range':
      return en ? 'outside the valid range' : '超出范围'
    case 'too_few':
      return en ? 'too few items' : '项目过少'
    case 'too_many':
      return en ? 'too many items' : '项目过多'
    case 'invalid':
      return en ? 'invalid value' : '参数无效'
    default:
      return reason
  }
}

/** Render concise, bounded rejected-field lines for MCP error `text` in zh-CN or en. */
export function formatInvalidInputLines(details: McpInputValidationDetails, locale: ResultLocale): string[] {
  const en = locale === 'en'
  const header = en ? 'Rejected fields:' : '被拒字段：'
  const lines: string[] = [header]
  let totalChars = header.length

  for (const issue of details.issues) {
    const reason = localizedReason(issue.reason, locale)
    const expectedSuffix = issue.expected
      ? en
        ? ` (expected: ${issue.expected})`
        : issue.reason === 'not_allowed' ? `（可选：${issue.expected}）` : `（应为：${issue.expected}）`
      : ''
    const line = en
      ? `  - ${issue.field}: ${reason}${expectedSuffix}`
      : `  - ${issue.field}：${reason}${expectedSuffix}`
    if (totalChars + line.length + 1 > MAX_RENDERED_CHARS) {
      const remaining = MAX_RENDERED_CHARS - totalChars - 2
      if (remaining > 12) lines.push(`${line.slice(0, remaining)}…`)
      break
    }
    lines.push(line)
    totalChars += line.length + 1
  }

  return lines
}

function invalidInput(toolName: string, detail: string, details?: McpInputValidationDetails | null) {
  return Object.assign(new Error(`参数不符合 ${toolName} 的契约 —— ${detail}`), {
    code: 'capability_input_invalid',
    ...(details ? { details } : {}),
  })
}

/** SDK rejects a malformed envelope before the tool handler runs. Use its own
 * synchronous spec schema to keep -32602 but project safe field diagnostics. */
export function validateToolEnvelope(message: unknown): Error | null {
  const { issues } = specTypeSchemas.CallToolRequest['~standard'].validate(message)
  if (!issues) return null
  return invalidInput('tools/call', 'invalid envelope', finalizeIssues(issues.map(issue => ({
    field: joinFieldPath((issue.path ?? []).map(part => String(typeof part === 'object' ? part.key : part))),
    reason: issue.message,
  }))))
}

const argumentSchemas = new WeakMap<object, ReturnType<typeof fromJsonSchema>>()

/**
 * tools/call 的参数校验——运行时唯一的校验边界，引擎是 SDK 的 JSON Schema 校验器。执行视图保留原约束；tools/list 仅广播同源的标准模型视图。
 * 不合契约返回 `capability_input_invalid` 并附带结构化被拒字段 details，由调用方投成工具级错误。门岗与单测也走这一个函数。
 */
export function validateToolArguments(toolName: string, schema: unknown, args: unknown): Error | null {
  if (!schema || typeof schema !== 'object') return null
  let compiled = argumentSchemas.get(schema)
  if (!compiled) {
    try {
      compiled = fromJsonSchema(schema as Parameters<typeof fromJsonSchema>[0])
      argumentSchemas.set(schema, compiled)
    } catch (error) {
      return invalidInput(toolName, `无效工具 schema：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const verdict = compiled['~standard'].validate(args)
  if (verdict instanceof Promise) return invalidInput(toolName, '校验器意外地异步返回')
  if (!verdict.issues) return null
  return invalidInput(
    toolName,
    verdict.issues.map((issue) => issue.message).join('；'),
    extractSchemaValidationDetails(verdict.issues, schema, args),
  )
}
