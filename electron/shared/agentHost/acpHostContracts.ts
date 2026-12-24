import type { RequestPermissionRequest, ToolCall, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { AskUserQuestion, AskUserReply } from '../agentCapabilities/askUser'
import type { AcpHostErrorCode } from '../observability/errorTaxonomyDomains'
export type { AcpHostErrorCode }

export type AcpHostState = 'connecting' | 'ready' | 'disconnected' | 'error' | 'closed'

/** S2 ships Nomi and Codex only. */
export type SupportedAcpAgentId = 'codex'
export type AcpHostId = 'nomi' | SupportedAcpAgentId

export const ACP_HOST_IPC_CHANNELS = {
  discover: 'nomi:acp-host:discover',
  startOrSwitch: 'nomi:acp-host:start-or-switch',
  authenticate: 'nomi:acp-host:authenticate',
  close: 'nomi:acp-host:close',
  prompt: 'nomi:acp-host:prompt',
  cancel: 'nomi:acp-host:cancel',
  respondPermission: 'nomi:acp-host:respond-permission',
  respondQuestion: 'nomi:acp-host:respond-question',
  event: 'nomi:acp-host:event',
} as const

export type AcpDiscoveredAgent = Readonly<{
  id: SupportedAcpAgentId
  displayName: string
  installed: boolean
  path: string | null
  source: 'env' | 'path' | 'missing'
  error?: string
}>

export type AcpPermissionPromptPayload = Readonly<{
  requestId: string
  agentId: SupportedAcpAgentId
  request: RequestPermissionRequest
}>

export type AcpQuestionPromptPayload = Readonly<{
  requestId: string
  agentId: SupportedAcpAgentId
  questions: readonly AskUserQuestion[]
}>

export type AcpHostStartResult =
  | Readonly<{ ok: true; activeHostId: 'nomi'; state: 'ready'; sessionId: null }>
  | Readonly<{ ok: true; activeHostId: SupportedAcpAgentId; state: AcpHostState; sessionId: string; resumed?: boolean }>
  | Readonly<{ ok: false; code: AcpHostErrorCode; message: string }>

export type AcpHostActionResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; code?: AcpHostErrorCode; message: string }>

export type AcpHostEvent =
  | Readonly<{ kind: 'state'; agentId: SupportedAcpAgentId; state: AcpHostState; sessionId: string | null; error?: string; errorCode?: AcpHostErrorCode }>
  | Readonly<{ kind: 'user-chunk' | 'message-chunk' | 'thought-chunk'; agentId: SupportedAcpAgentId; text: string }>
  | Readonly<{ kind: 'tool-call'; agentId: SupportedAcpAgentId; call: ToolCall }>
  | Readonly<{ kind: 'tool-call-update'; agentId: SupportedAcpAgentId; update: ToolCallUpdate }>
  | Readonly<{ kind: 'permission-request'; prompt: AcpPermissionPromptPayload }>
  | Readonly<{ kind: 'permission-resolved'; requestId: string }>
  | Readonly<{ kind: 'question-request'; prompt: AcpQuestionPromptPayload }>
  | Readonly<{ kind: 'question-resolved'; requestId: string }>

export type AcpHostBridge = Readonly<{
  discover: () => Promise<readonly AcpDiscoveredAgent[]>
  startOrSwitch: (hostId: AcpHostId, cwd?: string, projectId?: string, resumeSessionId?: string) => Promise<AcpHostStartResult>
  authenticate?: (projectId?: string) => Promise<AcpHostStartResult>
  close?: () => Promise<AcpHostActionResult>
  prompt: (text: string) => Promise<AcpHostActionResult>
  cancel: () => Promise<AcpHostActionResult>
  respondPermission: (requestId: string, optionId: string | null) => Promise<AcpHostActionResult>
  respondQuestion: (requestId: string, reply: AskUserReply | null) => Promise<AcpHostActionResult>
  onEvent: (handler: (event: AcpHostEvent) => void) => () => void
}>
