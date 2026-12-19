import type { AgentChatRequest } from '../../harness/agentChatContracts'

export type {
  AgentChatAttachment,
  AgentChatResponse,
  AgentChatUsage,
} from '../../harness/agentChatContracts'

/**
 * The Host is the sole author of a turn's conversation history: the thread it
 * belongs to is Host state, so a renderer-shaped request must not be able to
 * carry (or smuggle) a `history` scope. Omitting the field here makes that a
 * compile error rather than a review note.
 *
 * @public 合同 docs/fixes/2026-09-05-resident-thread-history-lossy-renarration.root-cause.json 把它登记为主人符号，
 * 渲染层按这个类型收窄请求，knip 看不到合同引用，逐符号豁免。
 */
export type ProjectAgentExecutionRequest = Omit<AgentChatRequest, 'history'>
