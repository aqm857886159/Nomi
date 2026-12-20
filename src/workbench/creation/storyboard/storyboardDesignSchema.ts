import { z } from 'zod'
import { STORYBOARD_DESIGN_STATUSES } from '../../workbenchTypes'
import { storyboardDraftPlanSchema } from '../../generationCanvas/agent/storyboardPlanSchema'

/**
 * 一份分镜设计能不能存进项目的**唯一判据**（草稿面）。
 *
 * 三处共用这一份，不许各抄一份：
 *   ① store 的写入口（`setStoryboardPlan` / `addStoryboardDesign` / `restoreStoryboardDesign`）——不过就不写；
 *   ② 存盘（`projectNormalize`）——兜底，坏的那一项隔离、其余照存；
 *   ③ 读盘（`normalizeRecord`）——盘上已有不合格的一项，项目照常打开，那一项进隔离区。
 * 写入口挡住之后，②③ 在正常情况下一次都不会触发（设计卡 ★9 A1–A3 / A5）。
 */
export const storyboardDesignSchema = z.object({
  id: z.string().min(1),
  documentId: z.string().min(1),
  title: z.string(),
  plan: storyboardDraftPlanSchema,
  committed: z.boolean(),
  status: z.enum(STORYBOARD_DESIGN_STATUSES),
  sourceDocumentUpdatedAt: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

/** 一处不合格：`path` 是字段路径（`shots[2].durationSec`），`problem` 是人话（不带收到的值，也不是 zod 原文）。 */
export type SchemaFieldIssue = Readonly<{ path: string; problem: string }>

type RawIssue = z.core.$ZodIssue

/** `['shots', 2, 'durationSec']` → `shots[2].durationSec`。 */
export function fieldPathText(path: readonly PropertyKey[]): string {
  return path.reduce<string>((text, part) => (typeof part === 'number'
    ? `${text}[${part}]`
    : text ? `${text}.${String(part)}` : String(part)), '') || '(root)'
}

/** Zod union branches report paths relative to the enclosing union. */
export function issueLeaves(issues: readonly RawIssue[], prefix: PropertyKey[] = []): RawIssue[] {
  return issues.flatMap(issue => {
    const path = [...prefix, ...issue.path]
    return issue.code === 'invalid_union' && issue.errors.length
      ? issue.errors.flatMap(branch => issueLeaves(branch, path))
      : [{ ...issue, path }]
  })
}

/** Only use the type of the original value. Never echo project text. */
function problemOf(issue: RawIssue, input: unknown): string {
  if (issue.code !== 'invalid_type') return issue.message
  if (input === undefined) return `needs ${issue.expected}`
  const value = issue.path.reduce<unknown>((node, key) =>
    node && typeof node === 'object' ? Reflect.get(node, key) : undefined, input)
  return value === undefined ? `is required (${issue.expected})` : `needs ${issue.expected}, got ${z.core.util.parsedType(value)}`
}

export function issuesOfZodError(issues: readonly RawIssue[], input?: unknown, limit = 8): SchemaFieldIssue[] {
  const seen = new Set<string>()
  const out: SchemaFieldIssue[] = []
  for (const issue of issueLeaves(issues)) {
    const path = fieldPathText(issue.path)
    const key = `${path}|${issue.code}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ path, problem: problemOf(issue, input) })
    if (out.length >= limit) break
  }
  return out
}

export function storyboardDesignIssues(design: unknown): SchemaFieldIssue[] {
  const parsed = storyboardDesignSchema.safeParse(design)
  return parsed.success ? [] : issuesOfZodError(parsed.error.issues, design)
}

/** 只校验方案（Agent 写口用它回「哪个字段、要什么」）。 */
export function storyboardPlanIssues(plan: unknown): SchemaFieldIssue[] {
  const parsed = storyboardDraftPlanSchema.safeParse(plan)
  return parsed.success ? [] : issuesOfZodError(parsed.error.issues, plan)
}

/** 写给模型读的一句话：哪些字段、要什么、状态没变。 */
export function storyboardRejectionText(issues: readonly SchemaFieldIssue[]): string {
  return `The storyboard plan was not saved; nothing changed. Fix these fields and send it again: ${issues.map(issue => `${issue.path} ${issue.problem}`).join('; ')}.`
}
