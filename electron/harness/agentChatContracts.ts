import type { RuntimeFinishReason, RuntimeToolCallRecord, RuntimeUsage } from '../shared/agentCapabilities/transportContracts';
import type { ProvenanceProjection } from './context/provenance';

type PromptCacheTelemetry = Readonly<{
  evidence: "provider-usage" | "unknown";
  cachedPromptTokens: number;
  stablePrefixTokens: number;
  stablePrefixHash: string;
  cacheHit: boolean;
}>;

export type AgentChatUsage = RuntimeUsage;
export type AgentChatStatus = 'finished' | 'cancelled' | 'error';
export interface AgentChatAttachment { url: string; contentType: string; fileName: string; kind: 'image' | 'file' }

export interface AgentChatResponse {
  id: string;
  text: string;
  status: AgentChatStatus;
  raw?: { cancelled: true };
  toolCalls: RuntimeToolCallRecord[];
  artifacts: unknown[];
  usage: AgentChatUsage;
  finishReason: RuntimeFinishReason;
  promptCache?: PromptCacheTelemetry;
  promptBudgetWarning?: string;
  promptWarnings?: readonly string[];
  provenance?: readonly ProvenanceProjection[];
  taintedSourceRefs?: readonly string[];
}
