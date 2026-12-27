import { desktopT } from '../desktopStrings'
import { fromJsonSchema, specTypeSchemas } from '@modelcontextprotocol/server'
import { issuesFromJsonSchema, issuesFromToolError, publicToolInputIssues, type ToolInputIssue } from '../shared/agentLane/toolInputIssues'
import { toolField } from '../shared/agentCapabilities/capabilityErrorProjection'
import { placeShotsCall } from '../shared/agentCapabilities/timelineWrite'

type McpInputValidationIssue = Readonly<{ field: string; reason: string; nearest?: string; expected?: string; allowedValues?: readonly string[] }>

export type McpInputValidationDetails = Readonly<{ fields: readonly string[]; issues: readonly McpInputValidationIssue[] }>

type ResultLocale = 'zh-CN' | 'en'

const MAX_RENDERED_CHARS = 600

const placeShots = placeShotsCall(['shot node id'])

/** Wire names are stable. The actual facts are shared with pi. */
function wireDetails(input: readonly ToolInputIssue[]): McpInputValidationDetails | null {
  const issues = publicToolInputIssues(input).slice(0, 6).map(issue => {
    const allowedValues = issue.allowed
    const expected = allowedValues?.length ? allowedValues.join(', ')
      : issue.expected ?? (issue.min !== undefined && issue.max !== undefined ? `${issue.min}–${issue.max}`
        : issue.min !== undefined ? `≥ ${issue.min}` : issue.max !== undefined ? `≤ ${issue.max}` : undefined)
    return {
      field: issue.path, reason: issue.kind === 'missing' ? 'required' : issue.kind ?? 'invalid',
      ...(expected ? { expected } : {}), ...(issue.nearest ? { nearest: issue.nearest } : {}), ...(allowedValues?.length ? { allowedValues } : {}),
    }
  })
  return issues.length ? { fields: [...new Set(issues.map(issue => issue.field))], issues } : null
}

function extractSchemaValidationDetails(rawIssues: readonly { message: string }[], schema: unknown, args: unknown): McpInputValidationDetails | null {
  return wireDetails(issuesFromJsonSchema(rawIssues, args, schema))
}

export const normalizeInvalidInputDetails = (error: unknown): McpInputValidationDetails | null => wireDetails(issuesFromToolError(error))

function localizedReason(reason: string, locale: ResultLocale): string {
  switch (reason) {
    case 'required':
      return desktopT('input.required', {}, locale)
    case 'not_allowed':
      return desktopT('input.invalidChoice', {}, locale)
    case 'unknown_field':
      return desktopT('input.unknownField', {}, locale)
    case 'wrong_type':
      return desktopT('input.wrongType', {}, locale)
    case 'out_of_range':
      return desktopT('input.outOfRange', {}, locale)
    case 'too_few':
      return desktopT('input.tooFew', {}, locale)
    case 'too_many':
      return desktopT('input.tooMany', {}, locale)
    default:
      return desktopT('input.invalid', {}, locale)
  }
}

/** Render concise, bounded rejected-field lines for MCP error `text` in zh-CN or en. */
export function formatInvalidInputLines(details: McpInputValidationDetails, locale: ResultLocale): string[] {
  const header = desktopT('input.header', {}, locale)
  const lines: string[] = [header]
  let totalChars = header.length
  for (const issue of details.issues) {
    const reason = localizedReason(issue.reason, locale) + (issue.nearest
      ? desktopT('input.nearest', { nearest: issue.nearest }, locale) : '')
    const expectedSuffix = issue.expected
      ? desktopT(issue.reason === 'not_allowed' ? 'input.expectedChoice' : 'input.expected', { expected: issue.expected }, locale)
      : ''
    const line = desktopT('input.line', { field: issue.field, reason, expectedSuffix }, locale)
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

function invalidInput(toolName: string, details: McpInputValidationDetails | null) {
  const fields = details?.fields.join(', ') ?? ''
  const modelTool = ['nomi_operation_plan', 'nomi_canvas_edit', 'nomi_read'].includes(toolName)
  const undoTool = ['nomi_timeline_edit', 'nomi_canvas_maintenance'].includes(toolName)
  // Give both the localized field errors and the machine action the same replacement.
  const issues = details?.issues.map(issue => {
    if (issue.reason !== 'unknown_field') return issue
    if (modelTool && /(?:^|\.)(vendor|modelKey|modelVendor|providerId|modelId)$/.test(issue.field)) return { ...issue, nearest: 'model' }
    if (undoTool && issue.field === 'undoToken') return { ...issue, nearest: 'changeId' }
    if (toolName === placeShots.tool && issue.field === 'operations') return { ...issue, nearest: placeShots.field }
    return issue
  })
  const nextAction = issues?.some(issue => issue.nearest === 'model') ? 'Use model with the full name returned by nomi_read(target="models").'
    : issues?.some(issue => issue.nearest === 'changeId') ? 'Use changeId from the write receipt.'
    : issues?.some(issue => issue.nearest === placeShots.field) ? `Move operations into plan (${placeShots.field}) and retry.`
      : 'Review the tool parameters, correct the listed fields and retry.'
  return Object.assign(new Error(`参数不符合 ${toolField(toolName) || 'tools/call'} 的契约 ${fields}`.trim()), {
    code: 'capability_input_invalid', nextAction, ...(details ? { details: { ...details, issues } } : {}),
  })
}

export function validateToolEnvelope(message: unknown): Error | null {
  const { issues } = specTypeSchemas.CallToolRequest['~standard'].validate(message)
  if (!issues) return null
  return invalidInput('tools/call', wireDetails(issues.map(issue => ({
    path: (issue.path ?? []).map(part => String(typeof part === 'object' ? part.key : part)).join('.'), kind: 'wrong_type',
  }))))
}

const compiledSchemas = new WeakMap<object, ReturnType<typeof fromJsonSchema>>()

/** Input and output validators are cached by the catalog's immutable schema identity. */
export function validateMcpSchema(schema: object, value: unknown) {
  const compiled = compiledSchemas.get(schema) ?? fromJsonSchema(schema as Parameters<typeof fromJsonSchema>[0])
  compiledSchemas.set(schema, compiled)
  return compiled['~standard'].validate(value)
}

/** 搬去别的工具的操作：外部 Agent 照旧文档调过来，拒绝里就是照抄能用的新写法，不只是一句「没有这个取值」。 */
const MOVED_OPERATIONS: Readonly<Record<string, string>> = {
  arrange_storyboard_to_timeline: `${placeShots.tool} with ${placeShots.field} ${placeShots.operations}, one item per shot in order`,
}

function movedOperation(toolName: string, args: unknown): Error | null {
  const nearest = MOVED_OPERATIONS[String((args as { operation?: unknown } | null)?.operation)]
  if (!nearest) return null
  return Object.assign(invalidInput(toolName, { fields: ['operation'], issues: [{ field: 'operation', reason: 'not_allowed', nearest }] }), { nextAction: `Call ${nearest}.` })
}

/** The SDK alone decides validity. Its raw diagnostic strings never travel in an Error. */
export function validateToolArguments(toolName: string, schema: unknown, args: unknown): Error | null {
  if (!schema || typeof schema !== 'object') return null
  try {
    const verdict = validateMcpSchema(schema, args)
    if (verdict instanceof Promise) return invalidInput(toolName, null)
    return verdict.issues ? movedOperation(toolName, args) ?? invalidInput(toolName, extractSchemaValidationDetails(verdict.issues, schema, args)) : null
  } catch {
    return Object.assign(new Error(`无法核验 ${toolField(toolName) || 'tools/call'} 的参数。`), {
      code: 'capability_execution_failed', nextAction: 'Refresh tools/list and check the tool definition before continuing.',
    })
  }
}
