// The automatic route carries one turn. Basic consent has no field for messages or tool values.
import { z } from 'zod'
import { isProblemIdentity, type NomiProblemIdentity } from '../observability/errorTaxonomy'
import { GENERATION_STAGE_DURATIONS } from './telemetry'
import { isSecretFieldName, redactKernel } from '../redaction/redactKernel'

export const TURN_TEXT_LIMIT = 4000
export const TURN_STEP_LIMIT = 50
const identifier = z.string().min(1).max(120).regex(/^[a-zA-Z0-9_.[\]-]+$/)
const model = z.string().min(1).max(120).regex(/^[a-zA-Z0-9_.:/-]+$/)
const duration = z.enum(GENERATION_STAGE_DURATIONS)
const text = z.string().max(TURN_TEXT_LIMIT)
const step = z.object({
  tool: identifier, argumentKeys: z.array(identifier).max(40),
  issues: z.array(identifier).max(40), durationBucket: duration,
  problem: z.custom<NomiProblemIdentity>(v => !!v && typeof v === 'object' &&
    Object.keys(v).length === 2 && isProblemIdentity(v)).nullable(),
  result: z.enum(['success', 'failure', 'incomplete']),
}).strict().refine(s => (s.result === 'failure') === (s.problem !== null))

export const trajectoryPropsSchema = z.object({
  model, steps: z.array(step).max(TURN_STEP_LIMIT),
  outcome: z.enum(['completed', 'stopped', 'error', 'interrupted']),
  retryCount: z.number().int().nonnegative().safe(), durationBucket: duration,
  tokenBucket: z.enum(['0', '<1k', '1k-16k', '16k-64k', '64k+']),
  attachments: z.array(z.object({
    type: z.enum(['image', 'video', 'audio', 'file']),
    sizeBucket: z.enum(['unknown', '<1MiB', '1-10MiB', '10MiB+']),
  }).strict()).max(32),
  truncated: z.boolean(),
  messages: z.object({
    input: text, output: text,
    tools: z.array(z.object({ arguments: text, result: text }).strict()).max(TURN_STEP_LIMIT),
  }).strict().optional(),
}).strict().refine(({ steps, messages }) => !messages || (steps.length === messages.tools.length &&
  messages.tools.reduce((n, t) => n + t.arguments.length + t.result.length,
    messages.input.length + messages.output.length) <= TURN_TEXT_LIMIT))

export type TrajectorySubmissionProps = z.infer<typeof trajectoryPropsSchema>
export function isTrajectorySubmissionProps(value: unknown): value is TrajectorySubmissionProps {
  return trajectoryPropsSchema.safeParse(value).success
}

export function withoutTrajectoryContent(props: TrajectorySubmissionProps): TrajectorySubmissionProps {
  const structure = { ...props }
  delete structure.messages
  return structure
}

export const trajectoryEnvelopeSchema = z.object({
  schemaVersion: z.literal(1), eventName: z.literal('agent.trajectory.submitted'),
  timestamp: z.string().datetime(), sessionId: z.string().regex(/^[A-Za-z0-9_-]{16,80}$/),
  systemProps: z.object({
    locale: z.enum(['zh-CN', 'en']), osFamily: z.enum(['macos', 'windows', 'linux', 'other']),
    appMajor: z.number().int().nonnegative(), appMinor: z.number().int().nonnegative(),
    appPatch: z.number().int().nonnegative(), automated: z.literal(true).optional(),
  }).strict(),
  props: trajectoryPropsSchema,
}).strict()

export function trajectoryIdentifier(value: string): string {
  const clean = redactKernel(value)
  return identifier.safeParse(clean).success ? clean : 'unknown'
}

export function trajectoryModel(value: string): string {
  const clean = redactKernel(value)
  return model.safeParse(clean).success ? clean : 'unknown'
}

/** Never serialize media parts, file contents or credential fields as tool argument text. */
export function trajectoryArgumentText(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) => {
    if (isSecretFieldName(key)) return '<redacted>'
    if (/^(?:data|base64|bytes|buffer|blob|attachments?|files?|fileName|filePath|fileContent|contentHash|assetId|path|absolutePath|relativePath|url)$/i.test(key)) return undefined
    if (item && typeof item === 'object' && 'type' in item &&
      /^(?:image|input_image|image_url|audio|input_audio|video|file|document|buffer)$/i.test(String(item.type))) return undefined
    return typeof item === 'string' ? redactKernel(item) : item
  }) ?? ''
}

export function trajectoryResultText(value?: string | null): string {
  if (!value) return ''
  if (/^\s*[[{]/.test(value)) {
    try { return trajectoryArgumentText(JSON.parse(value)) } catch { /* Some tools reply in prose. */ }
  }
  return value
}

export function turnTextBudget() {
  let remaining = TURN_TEXT_LIMIT
  return {
    truncated: false,
    take(value: string | null | undefined) {
      if (!value) return ''
      const clean = redactKernel(value)
      if (clean.length > remaining) this.truncated = true
      const text = clean.slice(0, remaining)
      remaining -= text.length
      return text
    },
  }
}

// Worker repeats the same text policy on all open slots after rejecting unknown fields.
export function cleanTrajectorySubmission(props: TrajectorySubmissionProps): TrajectorySubmissionProps {
  const budget = turnTextBudget()
  const messages = props.messages && {
    input: budget.take(props.messages.input), output: budget.take(props.messages.output),
    tools: props.messages.tools.map(t => ({
      arguments: budget.take(trajectoryResultText(t.arguments)), result: budget.take(trajectoryResultText(t.result)),
    })),
  }
  return {
    ...props, truncated: props.truncated || budget.truncated, model: trajectoryModel(props.model),
    steps: props.steps.map(step => ({
      ...step, tool: trajectoryIdentifier(step.tool),
      argumentKeys: step.argumentKeys.map(trajectoryIdentifier), issues: step.issues.map(trajectoryIdentifier),
    })),
    ...(messages && { messages }),
  }
}
