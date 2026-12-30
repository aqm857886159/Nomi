/**
 * 测试用：软件里的助手写分镜的那条路，从它填的动作入参一直走到文稿里的方案。
 * 动作入参过真的 schema → 真的翻译层 → 真的规划 → 真的渲染层写入口；只有目录由调用方给。
 */
import { createInMemoryGenerationOperationStore } from "../../electron/capabilityCore/mcpGenerationOperationMemoryStore";
import { createGenerationPlanningHandler, type GenerationPlanningHandlerDependencies } from "../../electron/capabilityCore/mcpGenerationTools";
import { createPiGenerationTransportAdapterForTest } from "../../electron/capabilityCore/generationPlanning.testkit";
import type { ProjectLeaseV2 } from "../../electron/capabilityCore/projectLease";
import { verbToTransportCall } from "../../electron/agentLane/laneVerbTransport";
import { appendedStoryboardVerbs, writeVerbs } from "../../electron/shared/agentCapabilities/verbs/writeVerbs";
import type { StoryboardRequestTarget } from "../../electron/shared/agentCapabilities/generationInvocationContext";
import { extendAgentStoryboardDesign, arrangeAgentStoryboardDesign, hasAgentStoryboardDesign, patchAgentStoryboardDesign, upsertAgentStoryboardDesign } from "../../src/workbench/creation/storyboard/agentStoryboardDesign";
import { withStoryboardRowCosts } from "../../src/workbench/creation/storyboard/exec/storyboardReceiptCosts";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";

/** 渲染层那一侧：`capabilityApplyHandler` 与真实宿主共用寻址、写入、追加和报价函数。 */
const renderer = async (op: string, payload: unknown): Promise<unknown> => {
  const data = payload as Record<string, unknown>;
  if (op === "storyboard.has-design") return hasAgentStoryboardDesign(data);
  if (op === "storyboard.upsert-design") return withStoryboardRowCosts(data, upsertAgentStoryboardDesign(data));
  if (op === "storyboard.patch-design") return withStoryboardRowCosts(data, patchAgentStoryboardDesign(data));
  if (op === "storyboard.extend-design") return withStoryboardRowCosts(data, extendAgentStoryboardDesign(data));
  if (op === "storyboard.arrange-design") return withStoryboardRowCosts(data, arrangeAgentStoryboardDesign(data));
  throw new Error(`unexpected renderer op ${op}`);
};

export type AgentStoryboardReply = { ok: boolean; result?: Record<string, unknown>; message?: string; code?: string; admission?: string };

export function agentStoryboardLane(options: {
  projectId: string;
  documentId: string;
  models: Parameters<typeof verbToTransportCall>[1];
  dependencies: (shared: Pick<GenerationPlanningHandlerDependencies, "operations" | "requestRenderer" | "now">) => GenerationPlanningHandlerDependencies;
}) {
  const { projectId, documentId, models } = options;
  const binding = { projectId, immutableProjectUuid: "11111111-1111-4111-8111-111111111111", projectGeneration: 1 };
  const lease = { ...binding, version: 2, keyId: "k", algorithm: "HMAC-SHA256", issuer: "nomi-main", canonicalRootDigest: "r",
    leasePrincipal: "mcp:codex", sessionId: "mcp-session:test", connectionNonce: "n", manifestDigest: "m", audience: "nomi-mcp",
    issuedAt: "2026-10-27T00:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z", nonce: "x", scopeSet: ["generation:create", "generation:plan"],
    scopeHash: "h", revocationEpoch: 0, mac: "mac" } as ProjectLeaseV2;
  const planning = createGenerationPlanningHandler(options.dependencies({
    operations: createInMemoryGenerationOperationStore(), requestRenderer: renderer, now: () => "2026-10-27T00:00:00.000Z",
  }));
  const adapter = createPiGenerationTransportAdapterForTest(binding, { planning, leaseFor: () => lease });
  let seq = 0;
  return (requestId: string) => {
    const plans = (useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId] ?? []).map((design) => ({ id: design.id, title: design.title }));
    const target: StoryboardRequestTarget = { projectId, sourceDocumentId: documentId, sourceDocumentRevision: 1,
      sourceDocumentContentHash: "hash", targetKind: "storyboard", requestId, plans };
    return async (args: Record<string, unknown>): Promise<AgentStoryboardReply> => {
      const { toolName: explicitTool, ...rest } = args;
      const toolName = typeof explicitTool === "string"
        ? explicitTool
        : "items" in rest ? "update_shots" : "anchors" in rest ? "add_anchors" : "add_shots";
      const verb = [...writeVerbs(), ...appendedStoryboardVerbs()].find((entry) => entry.name === toolName)!;
      const admitted = verb.schema.parse(verb.prepareArguments ? verb.prepareArguments(rest) : rest);
      const translated = verbToTransportCall({ toolCallId: `call-${++seq}`, toolName, args: admitted }, models)!;
      return adapter.tryExecute(translated.call, new AbortController().signal, {
        storyboardTarget: target, sourceDocument: { documentId, revision: 1, contentHash: "hash" },
      }) as Promise<AgentStoryboardReply>;
    };
  };
}
