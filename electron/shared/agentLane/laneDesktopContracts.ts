import type { LaneUnsentClient, LaneUnsentOpen } from './laneUnsentContracts'
import type { AgentModelEntry } from "../agentCapabilities/availableModels"
import type { StoryboardRequestTarget } from '../agentCapabilities/generationInvocationContext'
import type { StarterVideoResolution } from '../contracts/generationModelDefaultsContract'
import type { ProjectAgentAttachmentRef } from '../workbenchInput'
import type { ProjectAgentAttachmentClaim } from '../workbenchInput'
import type { ProjectBinding } from '../projectBinding'
import type { ProjectAgentApprovalPolicy } from '../agentCapabilities/capabilityApprovalPolicy';
import { MAX_AGENT_CONTEXT_SNAPSHOT_HANDLES, type AgentContextSnapshot } from '../agentContextSnapshot'
import type { PreconditionSet, TargetRef } from '../capabilityTargeting'
import type { LaneCommand, LaneCommandOutcome, LaneConversationRef, LaneProjection, LaneQueuedMessage, LaneThinkingLevel, LaneTidyAt } from './laneContracts'
import type { LaneErrorCode } from '../observability/errorTaxonomy'
import type { ProjectAgentProposalReceiptWrite, ProjectAgentProposalReceiptTransition, ProjectAgentProposalReceiptClear, ProjectAgentProposalReceiptView } from '../projectAgentProposalReceipt'

/** Single-source IPC boundary limits for LaneComposerContext (shared by renderer capture and main validation). */
export const LANE_COMPOSER_CONTEXT_LIMITS = Object.freeze({
  maxBytes: 256 * 1024,
  maxTextLength: 128 * 1024,
  maxTextBytes: 128 * 1024,
  maxStoryboardPlans: 256,
  maxStoryboardPlanTitleLength: 500,
  maxStoryboardShotIds: 128,
  maxAttachments: 64,
  maxContextHandles: MAX_AGENT_CONTEXT_SNAPSHOT_HANDLES,
} as const)

const encoder = new TextEncoder()

export function truncateUtf8ToBytes(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return ''
  if (value.length * 3 <= maxBytes) return value
  // encodeInto stops before a whole code point that cannot fit, including a surrogate pair.
  const { read } = encoder.encodeInto(value, new Uint8Array(maxBytes))
  return value.slice(0, read)
}

/** User input only. Model credentials and capability authority are resolved in main. */
export interface LaneComposerContext {
  storyboardTarget?: StoryboardRequestTarget
  model?: { vendorKey: string; modelKey: string }
  thinkingLevel?: LaneThinkingLevel
  approvalPolicy: ProjectAgentApprovalPolicy
  documentId?: string
  target?: TargetRef
  preconditions?: PreconditionSet
  contextSnapshot?: AgentContextSnapshot
  availableModels?: readonly AgentModelEntry[]
  attachments?: readonly ProjectAgentAttachmentClaim[]
  systemPrompt?: string
  /** Main-resolved skill contribution, separate from the original template instructions. */
  skillPrompt?: string
  /** Captured on each new admission; historical target selectors cannot grant surface authority. */
  admissionSurface?: TargetRef['kind']
  /** Main-derived on activation of a consumed input. Never accepted from the composer or persisted. */
  generationHeld?: true
  displayText?: string
  skillKey?: string
  /** Optional pinned version for restored drafts; main rejects a changed installed skill. */
  expectedSkillHash?: string
  /**
   * Main-resolved proof of which skill version was injected, never accepted from renderer input.
   * `name` is the SKILL.md identifier (the same value as `skillKey`), **not a display label** — the
   * renderer names a skill only through `skillLabelForKey`.
   */
  skillSnapshot?: { name: string; contentHash: string }
  /** Untrusted selector: main validates the stopped entry on this lane's current branch. */
  continueFromEntryId?: string
  /** Original input selector, validated against the current pi branch by main. */
  retryFromEntryId?: string
  /** Unsent historical intent, separate from this admission's current surface and policy. */
  restoredIntent?: LaneDraftIntent
}

export type LaneReceiptCommand =
  | { kind: 'receipt-read' }
  | { kind: 'receipt-write'; input: ProjectAgentProposalReceiptWrite }
  | { kind: 'receipt-transition'; input: ProjectAgentProposalReceiptTransition }
  | { kind: 'receipt-clear'; input: ProjectAgentProposalReceiptClear }

export interface LaneSingleShotRequest {
  requestId: string
  projectId?: string
  featureKey: string
  prompt: string
  context: LaneComposerContext
}

export type LaneConversationAddress = LaneConversationRef & Readonly<{ workspaceId: string }>
/** Restorable user intent; current model, policy and capability authority are deliberately excluded. */
export type LaneDraftIntent = Pick<LaneComposerContext, 'documentId' | 'target' | 'preconditions' | 'contextSnapshot' | 'systemPrompt' | 'storyboardTarget'>

export type LaneDesktopCommand = (LaneCommand | LaneReceiptCommand
  | ({ kind: 'single-shot' } & LaneSingleShotRequest)
  | { kind: 'single-shot-abort'; requestId: string }
  | { kind: 'workspace-open'; binding: ProjectBinding; model?: LaneComposerContext['model'] }
  | { kind: 'workspace-close' }
  | { kind: 'unsent-save'; client: LaneUnsentClient }
  | { kind: 'workspace-policy'; policy: ProjectAgentApprovalPolicy; expectedResolution?: StarterVideoResolution | null }
  | { kind: 'workspace-tidy-at'; at: LaneTidyAt }
  | { kind: 'workspace-model'; model?: LaneComposerContext['model'] }
) & { workspaceId?: string; expectedLane?: string; expectedSessionId?: string; context?: LaneComposerContext }

export interface LaneRestoredDesktopInput extends Partial<Pick<LaneQueuedMessage, 'entryId' | 'kind'>> {
  text: string
  displayText?: string
  skillKey?: string
  skillSnapshot?: { name: string; contentHash: string }
  intent?: LaneDraftIntent
  attachments?: readonly (ProjectAgentAttachmentClaim & Partial<ProjectAgentAttachmentRef>)[]
}

export type LaneDesktopResult =
  | ({ ok: true; workspaceId?: string; approvalPolicy?: ProjectAgentApprovalPolicy; receipt?: ProjectAgentProposalReceiptView | null; unsent?: LaneUnsentOpen; cleared?: true; singleShot?: LaneProjection } & Omit<LaneCommandOutcome, 'restoredInput'> & { restoredInput?: readonly LaneRestoredDesktopInput[] })
  // 失败只出**码**。第二格刻意不叫 `message`——它不是给人看的话，是给日志/「技术详情」的诊断串
  // （可能是内部不变量断言、第三方栈文本，或一句没翻译的英文）。界面文案由渲染层按
  // `LANE_ERROR_TEXT_KEY[code]` 取；把这一格印到界面上就是 2026-09-11 那次红色英文原文泄漏。
  // `assetIds` 只有附件用不了时才有：界面拿它对回输入框里那几颗小块的文件名。
  // 切换没成功仍是失败。已从原对话取出的待发原话只随本次命令返回，不进错误诊断。
  | { ok: false; code: LaneErrorCode; diagnostic: string; assetIds?: readonly string[]; restoredInput?: readonly LaneRestoredDesktopInput[] }

/**
 * 创作者说的一句话，存成 pi 自带的「带附加数据的消息」（`custom_message`）：正文 pi 自己会发给模型、会算进整理，
 * 选区和附件跟在 `details` 里。它是记录，不是可执行的授权。
 */
export interface LaneInputMessage {
  role: 'custom'
  customType: 'nomi.input'
  content: string
  display: true
  details: LaneComposerContext
  timestamp: number
}
