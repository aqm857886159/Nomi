import type { RequestPermissionRequest, ToolCall, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { LocalAgentId } from '../../agentHost/localAgentDiscovery'
import type { AcpHostState } from '../../agentHost/acpHost'
import type { AdapterInstallProgress } from '../../agentHost/acpAdapterStore'
import type { AskUserQuestion, AskUserReply } from '../agentCapabilities/askUser'

export type AcpHostId = 'nomi' | LocalAgentId

export const ACP_HOST_IPC_CHANNELS = {
  discover: 'nomi:acp-host:discover',
  startOrSwitch: 'nomi:acp-host:start-or-switch',
  prompt: 'nomi:acp-host:prompt',
  cancel: 'nomi:acp-host:cancel',
  respondPermission: 'nomi:acp-host:respond-permission',
  respondQuestion: 'nomi:acp-host:respond-question',
  event: 'nomi:acp-host:event',
} as const

export const ACP_LOCAL_INSTALL_COMMANDS: Readonly<Record<LocalAgentId, string>> = {
  codex: 'npm install -g @openai/codex @agentclientprotocol/codex-acp',
  'claude-agent': 'npm install -g @zed-industries/claude-agent-acp',
  gemini: 'npm install -g @google/gemini-cli',
  opencode: 'npm install -g opencode-ai',
  kimi: 'uv tool install kimi-cli',
  copilot: 'npm install -g @github/copilot',
  qwen: 'npm install -g @qwen-code/qwen-code',
  'cursor-agent': 'curl https://cursor.com/install -fsS | bash',
}

export type AcpDiscoveredAgent = Readonly<{
  id: LocalAgentId; displayName: string; installed: boolean; path: string | null; source: 'env' | 'path' | 'missing'
  acpArgs: readonly string[]; requiresAdapter?: string; installCommand: string; error?: string
}>
export type AcpPermissionPromptPayload = Readonly<{ requestId: string; agentId: LocalAgentId; request: RequestPermissionRequest }>
export type AcpQuestionPromptPayload = Readonly<{ requestId: string; agentId: LocalAgentId; questions: readonly AskUserQuestion[] }>
export type AcpHostStartResult =
  | Readonly<{ ok: true; activeHostId: 'nomi'; state: 'ready'; sessionId: null }>
  | Readonly<{ ok: true; activeHostId: LocalAgentId; state: AcpHostState; sessionId: string }>
  | Readonly<{ ok: false; code: 'not-installed' | 'adapter-not-installed' | 'start-failed' | 'invalid-request'; message: string }>
export type AcpHostActionResult = Readonly<{ ok: true }> | Readonly<{ ok: false; message: string }>
export type AcpHostEvent =
  | Readonly<{ kind: 'state'; agentId: LocalAgentId; state: AcpHostState; sessionId: string | null; error?: string }>
  | Readonly<{ kind: 'adapter-progress'; agentId: LocalAgentId; progress: AdapterInstallProgress }>
  | Readonly<{ kind: 'message-chunk' | 'thought-chunk'; agentId: LocalAgentId; text: string }>
  | Readonly<{ kind: 'tool-call'; agentId: LocalAgentId; call: ToolCall }>
  | Readonly<{ kind: 'tool-call-update'; agentId: LocalAgentId; update: ToolCallUpdate }>
  | Readonly<{ kind: 'permission-request'; prompt: AcpPermissionPromptPayload }>
  | Readonly<{ kind: 'permission-resolved'; requestId: string }>
  | Readonly<{ kind: 'question-request'; prompt: AcpQuestionPromptPayload }>
  | Readonly<{ kind: 'question-resolved'; requestId: string }>
export type AcpHostBridge = Readonly<{
  discover: () => Promise<readonly AcpDiscoveredAgent[]>
  startOrSwitch: (hostId: AcpHostId, cwd?: string, projectId?: string) => Promise<AcpHostStartResult>
  prompt: (text: string) => Promise<AcpHostActionResult>
  cancel: () => Promise<AcpHostActionResult>
  respondPermission: (requestId: string, optionId: string | null) => Promise<AcpHostActionResult>
  respondQuestion: (requestId: string, reply: AskUserReply | null) => Promise<AcpHostActionResult>
  onEvent: (handler: (event: AcpHostEvent) => void) => () => void
}>
