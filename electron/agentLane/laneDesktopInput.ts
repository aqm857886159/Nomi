import { formatLaneAmbientFocus, formatLaneModelDelta, formatSelectedPicturePaths } from "./laneModelContext"
import { formatStoryboardRequestTarget } from '../shared/agentCapabilities/generationInvocationContext'
import { agentModelEntrySchema } from "../shared/agentCapabilities/availableModelsSchema"
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Model } from '../catalog/types'
import { LANE_THINKING_LEVELS } from '../shared/agentLane/laneContracts'
import { LANE_COMPOSER_CONTEXT_LIMITS, type LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import { LaneCommandError } from './laneCommandCodec'
import type { OpenLaneOptions } from './laneRuntimePort'
import { PROJECT_AGENT_APPROVAL_MODES } from '../shared/agentCapabilities/capabilityApprovalPolicy';
import { AGENT_CONTEXT_SNAPSHOT_VERSION, isCanvasResult, MAX_AGENT_CONTEXT_HANDLE_TEXT } from '../shared/agentContextSnapshot'
import { resolveProjectAgentAttachmentClaims } from '../assets/projectAssetStore'
import type { ProjectAgentAttachmentResolution } from '../shared/workbenchInput'
import { requireLaneAttachments } from './laneDesktopAttachments'
import { readNomiLocalAsset } from '../assets/localAssetFile'
import { extractTextFromLocalAsset } from '../files/extractText'
import { buildAgentUserContent, projectAcceptedPrompt, projectAgentPromptForSend, modelImageInputSupport, type AgentUserAttachment } from '../ai/agentUserContent'
import { pointedPicture } from '../ai/pointedPicture'
import { readProject } from '../projects/repository'
import type { ResultSource } from '../shared/canvas/canvasReferenceUrl'
import { pointedInMessage, withoutPointed } from '../shared/pointedContext'
import { readModelDeclaration } from '../catalog/modelDeclaration'
import { rewritePdfPayload, type NativePdf } from '../ai/nativePdfPayload'

const text = z.string().max(LANE_COMPOSER_CONTEXT_LIMITS.maxTextLength)
  .refine(value => Buffer.byteLength(value, 'utf8') <= LANE_COMPOSER_CONTEXT_LIMITS.maxTextBytes,
    'Text exceeds the UTF-8 byte limit')
const intentSchema = z.strictObject({
  storyboardTarget: z.strictObject({
    projectId: z.string().min(1).max(256), sourceDocumentId: z.string().min(1).max(256),
    sourceDocumentRevision: z.int().nonnegative(), sourceDocumentContentHash: z.string().min(1).max(256),
    targetKind: z.literal('storyboard'),
    plans: z.array(z.strictObject({ id: z.string().min(1).max(240), title: z.string().max(LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlanTitleLength) })).max(LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlans),
    designId: z.string().min(1).max(240).optional(),
    shotIds: z.array(z.string().min(1).max(240)).min(1).max(LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardShotIds).optional(),
    requestId: z.string().min(1).max(256),
    openResult: z.literal(true).optional(),
  }).optional(),
  documentId: z.string().max(256).optional(),
  // `admissionSurface` is deliberately absent: it says which page this turn was sent from
  // (storyboard / document source for generation), so it is main-derived from this admission's own target — never
  // submitted. Same discipline as `skillPrompt`/`skillSnapshot`: type-only, not in this schema.
  // These are untrusted selectors. The verified Surface factories validate their domain schema.
  target: z.record(z.string(), z.unknown()).optional(),
  preconditions: z.record(z.string(), z.unknown()).optional(),
  contextSnapshot: z.strictObject({ version: z.literal(AGENT_CONTEXT_SNAPSHOT_VERSION), handles: z.array(z.record(z.string(), z.unknown())).max(LANE_COMPOSER_CONTEXT_LIMITS.maxContextHandles) }).optional(),
  systemPrompt: text.optional(),
})
// Preserve legacy handles. A result selector, however, must designate one exact sent subject.
const versionHandle = z.object({
  id: z.string().trim().min(1).max(256), kind: z.literal('canvasNode'), intentRole: z.literal('subject'),
  targetId: z.string().min(1).max(160).refine(id => id === id.trim()),
  revision: z.string().regex(/^\d{1,16}$/).refine(value => Number.isSafeInteger(Number(value))),
  locator: z.strictObject({ type: z.literal('canvasSelection'), nodeIds: z.tuple([z.string()]) }),
  display: z.object({ title: z.string().max(MAX_AGENT_CONTEXT_HANDLE_TEXT), subtitle: z.string().optional() }),
  canvasResult: z.custom(isCanvasResult),
})
function validCanvasSubjects({ target, contextSnapshot }: z.infer<typeof intentSchema>): boolean {
  const rows = contextSnapshot?.handles.filter(row => row.canvasResult !== undefined)
  if (!rows?.length) return true
  if (target?.kind !== 'canvas' || !Array.isArray(target.nodeIds)) return false
  const sent = new Set(target.nodeIds)
  return rows.every(row => {
    const parsed = versionHandle.safeParse(row)
    return parsed.success && parsed.data.locator.nodeIds[0] === parsed.data.targetId && sent.delete(parsed.data.targetId)
  })
}
const composerSchema = intentSchema.extend({
  model: z.strictObject({ vendorKey: z.string().min(1).max(256), modelKey: z.string().min(1).max(256) }).optional(),
  thinkingLevel: z.enum(LANE_THINKING_LEVELS).optional(),
  approvalPolicy: z.strictObject({ mode: z.enum(PROJECT_AGENT_APPROVAL_MODES) }),
  availableModels: z.array(agentModelEntrySchema).max(2048).optional(),
  attachments: z.array(z.strictObject({ assetId: z.string().min(1).max(256), version: z.int().positive() })).max(LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments)
    .refine(claims => new Set(claims.map(claim => claim.assetId)).size === claims.length, 'Duplicate attachment').optional(),
  displayText: text.optional(),
  skillKey: z.string().max(256).optional(),
  expectedSkillHash: z.string().min(1).max(256).optional(),
  continueFromEntryId: z.string().min(1).max(256).optional(),
  retryFromEntryId: z.string().min(1).max(256).optional(),
  restoredIntent: intentSchema.refine(validCanvasSubjects).optional(),
}).refine(validCanvasSubjects).refine(value => !value.restoredIntent || !(value.retryFromEntryId || value.continueFromEntryId))

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isPlainDeepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i += 1) {
      if (!isPlainDeepEqual(left[i], right[i])) return false
    }
    return true
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    if (leftKeys.length !== rightKeys.length) return false
    for (const key of leftKeys) {
      if (!Object.prototype.hasOwnProperty.call(right, key)) return false
      if (!isPlainDeepEqual(left[key], right[key])) return false
    }
    return true
  }
  return false
}

function freezeDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    for (const item of value) freezeDeep(item)
    return Object.freeze(value)
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) freezeDeep(value[key])
    return Object.freeze(value)
  }
  return value
}

let cachedAvailableModels: LaneComposerContext['availableModels'] | undefined

function formatComposerSchemaIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues.slice(0, 5).map((issue) => {
    const path = issue.path.length ? issue.path.join('.') : '<root>'
    return `${path}: ${issue.message}`
  }).join('; ')
}

function parseComposerSchema(value: unknown): LaneComposerContext {
  const result = composerSchema.safeParse(value)
  if (!result.success) {
    throw new LaneCommandError(
      `agent_lane_invalid_command:schema_invalid:${formatComposerSchemaIssues(result.error.issues)}`,
    )
  }
  return result.data as unknown as LaneComposerContext
}

export function parseLaneComposerContext(value: unknown): LaneComposerContext {
  const bytes = Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')
  if (bytes > LANE_COMPOSER_CONTEXT_LIMITS.maxBytes) {
    // Preserve field diagnostics without parsing an arbitrarily large array or catalog.
    if (isPlainObject(value)) {
      const restored = isPlainObject(value.restoredIntent) ? value.restoredIntent : undefined
      for (const [path, field] of Object.entries({
        systemPrompt: value.systemPrompt, displayText: value.displayText, 'restoredIntent.systemPrompt': restored?.systemPrompt,
      })) {
        if (typeof field === 'string' && !text.safeParse(field).success) {
          throw new LaneCommandError(`agent_lane_invalid_command:schema_invalid:${path}:utf8_bytes_exceeded`)
        }
      }
    }
    throw new LaneCommandError(
      `agent_lane_invalid_command:context_bytes_exceeded:${bytes}>${LANE_COMPOSER_CONTEXT_LIMITS.maxBytes}`,
    )
  }
  if (
    cachedAvailableModels
    && isPlainObject(value)
    && Array.isArray(value.availableModels)
    && isPlainDeepEqual(value.availableModels, cachedAvailableModels)
  ) {
    const { availableModels: _matched, ...rest } = value
    const parsedRest = parseComposerSchema(rest)
    return { ...parsedRest, availableModels: cachedAvailableModels }
  }
  const parsed = parseComposerSchema(value)
  if (parsed.availableModels) {
    cachedAvailableModels = freezeDeep(parsed.availableModels)
  }
  return parsed
}

function canvasNodes(projectId: string): readonly (ResultSource & { id: string })[] {
  const payload = readProject(projectId)?.payload as { generationCanvas?: { nodes?: (ResultSource & { id: string })[] } } | undefined
  return payload?.generationCanvas?.nodes ?? []
}

/** 解出来、能拼进消息的那几个附件。 */
function sendable(refs: readonly ProjectAgentAttachmentResolution[]): AgentUserAttachment[] {
  return refs.flatMap((ref) => ref.missing || !ref.display ? [] : [{
    assetId: ref.assetId, url: ref.display.url, contentType: ref.display.contentType,
    fileName: ref.display.fileName, kind: ref.display.kind,
  }])
}

/** Resolve bytes only for provider requests; persisted messages keep immutable asset claims. */
export function createDesktopLaneInput(input: {
  projectId: string
  capture(): LaneComposerContext
  activate(context: LaneComposerContext): void
  prepare(context: LaneComposerContext): Promise<LaneComposerContext>
  model(): { model: Model; kind: string } | undefined
}): NonNullable<OpenLaneOptions['input']> {
  let pdfs = new Map<string, NativePdf>()
  return {
    capture: input.capture,
    prepare: async (context, content) => {
      if (context.storyboardTarget && (context.storyboardTarget.projectId !== input.projectId
        || context.storyboardTarget.sourceDocumentId !== context.documentId
        || context.storyboardTarget.sourceDocumentRevision !== context.preconditions?.document?.revision
        || context.storyboardTarget.sourceDocumentContentHash !== context.preconditions?.document?.contentHash
        || (context.storyboardTarget.shotIds !== undefined && context.storyboardTarget.designId === undefined))) {
        throw new LaneCommandError('agent_lane_invalid_command:storyboard_target_precondition_mismatch')
      }
      // 只有**还没收下**的这一条能因为附件停下。重试和接着写放的是早就收下的那条，素材后来没了归下面照实说。
      if (!context.retryFromEntryId && !context.continueFromEntryId) {
        projectAgentPromptForSend(content, sendable(await requireLaneAttachments(input.projectId, context.attachments ?? [])))
      }
      return input.prepare(context)
    },
    activate: (context) => { pdfs = new Map(); input.activate(context) },
    resetPdfStash: () => { pdfs = new Map() },
    providerContent: async (message, previous, options) => {
      // Hold this request's map across awaits, including when a sibling projection fails early.
      const requestPdfs = pdfs
      const compacting = options?.mode === 'compaction'
      const selected = input.model()
      if (!selected) throw new Error('Model is not configured')
      const refs = await resolveProjectAgentAttachmentClaims(input.projectId, message.details.attachments ?? [])
      const attachments = sendable(refs)
      const missing = (why: 'gone' | 'unread') => refs.filter((ref) => ref.missing === why).length
      const { model } = selected
      const { contextSnapshot } = message.details
      const content = await buildAgentUserContent({
        pointed: pointedInMessage(message.content, contextSnapshot),
        ...(compacting ? {} : { pointedPicture }),
        prompt: [projectAcceptedPrompt(message.content, attachments), formatLaneAmbientFocus(contextSnapshot ? { ...message.details, contextSnapshot: withoutPointed(contextSnapshot) } : message.details), formatSelectedPicturePaths(message.details, input.projectId, () => canvasNodes(input.projectId)), formatStoryboardRequestTarget(message.details.storyboardTarget), formatLaneModelDelta(message.details, previous)].filter(Boolean).join('\n\n'),
        attachments,
        missing: { gone: missing('gone'), unread: missing('unread') },
        imageInput: modelImageInputSupport(model, selected.kind),
        // Compaction summary turns serialize as prose; keep PDFs out of live native marker registration.
        supportsPdfInput: !compacting && selected.kind !== 'openai-compatible' && readModelDeclaration(model.meta).inputModalities?.includes('pdf') === true,
        resolveBytes: (url) => readNomiLocalAsset(url)?.bytes ?? null,
        extractText: (attachment) => extractTextFromLocalAsset(attachment.url, attachment.contentType, attachment.fileName),
      })
      if (typeof content === 'string') return content
      return content.map((part) => {
        if (part.type === 'text') return part
        if (part.type === 'image') return { type: 'image' as const,
          data: Buffer.from(part.image).toString('base64'), mimeType: part.mimeType ?? 'image/png' }
        const data = Buffer.from(part.data).toString('base64')
        const marker = `[nomi-pdf:${createHash('sha256').update(part.data).digest('hex')}]`
        requestPdfs.set(marker, { marker, fileName: part.fileName, data })
        return { type: 'text' as const, text: marker }
      })
    },
    rewritePayload: (payload, api) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid provider payload')
      // 目录行声明的请求体覆盖已在 createNomiProvider 的 onPayload 里套过（唯一一处），这里只管 PDF。
      const rewritten = rewritePdfPayload(payload, api, [...pdfs.values()])
      if ([...pdfs.keys()].some((marker) => !rewritten.applied.has(marker))) {
        throw new Error('Native PDF was not preserved by the provider payload adapter')
      }
      return rewritten.payload
    },
  }
}
