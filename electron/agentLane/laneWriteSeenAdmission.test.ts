import { describe, expect, it, vi } from "vitest";
import { createDesktopLaneTools } from "./laneDesktopTools";
import { createCanvasReadSurfaceRegistry, createSurfaceOwnerAuthority } from "../capabilityCore/canvasReadSurfaceRegistry";
import { createMainCapabilityExecutorRegistry, type CanvasWritePort } from "../capabilityCore/capabilityExecutorRegistry";
import { projectCanvasRead } from "../shared/agentCapabilities/canvasRead";
import { projectCanvasForAgent } from "../shared/agentCapabilities/canvasReadCompact";
import {
  canvasTextFieldDigests,
  createSeenBaselineStore,
  isSeenWriteBaseline,
  judgeSeenWriteAdmission,
  type SeenWriteBaseline,
} from "../shared/agentCapabilities/seenWriteAdmission";
import { tiptapDocFromPlainText } from "../shared/canvas/textNodeBody";
import { createProjectAgentProposalReceiptService } from "../capabilityCore/projectAgentProposalReceiptStore";
import { LaneDomainFailure } from "../shared/agentLane/laneToolContract";
import type { DesktopCanvasReadRuntime } from "../capabilityCore/canvasReadMainRuntime";
import type { LaneComposerContext } from "../shared/agentLane/laneDesktopContracts";
import type { RuntimeToolCall } from "../shared/agentCapabilities/transportContracts";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const desktopRuntime = vi.hoisted(() => ({ registry: undefined as unknown }));
vi.mock("../capabilityCore/canvasReadSurfaceRuntime", () => ({ canvasReadSurfaceRuntime: desktopRuntime }));

type LiveTextNode = {
  id: string;
  kind: "text";
  title: string;
  prompt: string;
  status: "idle";
  position: { x: number; y: number };
  contentJson: ReturnType<typeof tiptapDocFromPlainText>;
};

function makeTextNode(id: string, body: string, title = id, index = 0): LiveTextNode {
  return {
    id,
    kind: "text",
    title,
    prompt: "",
    status: "idle",
    position: { x: index * 120, y: 0 },
    contentJson: tiptapDocFromPlainText(body),
  };
}

function nodeBodyText(node: LiveTextNode): string {
  const paragraphs = (node.contentJson as { content?: Array<{ content?: Array<{ text?: string }> }> }).content ?? [];
  return paragraphs.map((p) => (p.content ?? []).map((c) => c.text ?? "").join("")).join("\n");
}

async function createHarness(
  initialNodes: LiveTextNode[],
  selectedNodeIds: string[] = [],
  options?: { dropReadAfterCount?: number },
) {
  const projectRoot = mkdtempSync(path.join(tmpdir(), "nomi-seen-lane-"));
  mkdirSync(path.join(projectRoot, ".nomi"), { recursive: true });
  const nodes = new Map(initialNodes.map((node) => [node.id, structuredClone(node)]));
  let selected = [...selectedNodeIds];
  let readCalls = 0;

  const binding = {
    projectId: "proj-seen",
    immutableProjectUuid: "00000000-0000-4000-8000-000000000099",
    projectGeneration: 1,
  };
  const ownerAuthority = createSurfaceOwnerAuthority();
  const owner = ownerAuthority.capture({
    contents: {},
    frame: {},
    webContentsId: 1,
    processId: 2,
    frameRoutingId: 3,
    origin: "file://",
    isLive: () => true,
  });
  let seq = 0;
  const localRegistry = createCanvasReadSurfaceRegistry({
    ownerAuthority,
    resolveProjectIdentity: async () => ({
      ...binding,
      canonicalRootPath: projectRoot,
      canonicalRootDigest: "root-seen",
    }),
    randomId: () => `id-${++seq}`,
  });
  const suspension = localRegistry.suspend(owner, { surfaceInstanceId: "surface-seen" });
  const committed = await localRegistry.commitCanvasRead(owner, { projectId: binding.projectId, suspension });
  const session = localRegistry.openProjectSession(owner, committed.binding);
  desktopRuntime.registry = localRegistry;

  const receipts = createProjectAgentProposalReceiptService({ projectRoot, binding });
  let capturedApproval: { receiptProposalId: string; approvalId: string; actionHash: string } | undefined;

  const readSnapshot = () => ({
    nodes: Array.from(nodes.values()),
    edges: [],
    groups: [],
    selectedNodeIds: selected,
  });

  const canvasWritePort: CanvasWritePort = {
    capture: async ({ nodeId }) => {
      const target = nodes.get(nodeId ?? "");
      if (!target) throw new Error("capability_target_stale");
      return {
        node: {
          id: target.id,
          kind: target.kind,
          title: target.title,
          prompt: target.prompt,
          categoryId: null,
          groupId: null,
          model: { modelKey: null, vendorKey: null, archetypeId: null, modeId: null, variantId: null },
          currentResult: null,
        },
        groups: [],
      };
    },
    write: async ({ input, receiptProposalId, approvalId, actionHash, seenBaseline }) => {
      const typed = input as { operation: string; nodeId: string; text: string; mode?: "replace" | "append" };
      const target = nodes.get(typed.nodeId);
      if (!target) throw new Error("capability_target_stale");
      const currentBody = nodeBodyText(target);
      const effectiveBaseline: SeenWriteBaseline = seenBaseline ?? { kind: "external-unseen" };
      const verdict = judgeSeenWriteAdmission({
        baseline: effectiveBaseline,
        currentDigests: canvasTextFieldDigests(currentBody),
        targetFields: ["text"],
        mode: typed.mode ?? "replace",
      });
      if (!verdict.ok) {
        throw Object.assign(new Error("capability_target_stale"), { code: "capability_target_stale" });
      }
      const nextBody = typed.mode === "append" && currentBody ? `${currentBody}\n${typed.text}` : typed.text;
      target.contentJson = tiptapDocFromPlainText(nextBody);
      const proposal = {
        proposalId: receiptProposalId,
        hostApprovalId: approvalId,
        hostActionHash: actionHash,
        summary: "write text",
        stepLabels: [target.title],
        compensation: [],
        watchNodes: [],
        reconciliationOk: true,
      };
      receipts.write({
        expectedRevision: receipts.read()?.revision ?? 0,
        proposalId: receiptProposalId,
        operationId: `prep-${receiptProposalId}`,
        lifecycle: "preparing",
        proposal,
      });
      receipts.write({
        expectedRevision: receipts.read()?.revision ?? 0,
        proposalId: receiptProposalId,
        operationId: `commit-${receiptProposalId}`,
        lifecycle: "committed",
        proposal,
      });
      capturedApproval = { receiptProposalId, approvalId, actionHash };
      return {
        applied: true,
        proposalId: receiptProposalId,
        changeId: `canvas:v1:${receiptProposalId}`,
        operation: "set_node_text",
        affectedNodeIds: [target.id],
        reconciliation: { ok: true, deviationCount: 0 },
        ...(verdict.overwrittenFields.length ? { overwrittenFields: [...verdict.overwrittenFields] } : {}),
      };
    },
  };

  const executor = createMainCapabilityExecutorRegistry({
    resolveCanvasReadPort: async () => ({
      read: async () => {
        readCalls += 1;
        if (options?.dropReadAfterCount !== undefined && readCalls > options.dropReadAfterCount) {
          throw new Error("simulated post-write read miss");
        }
        return projectCanvasRead(readSnapshot());
      },
    }),
    resolveCanvasWritePort: async () => canvasWritePort,
  });
  const surface = {
    executor,
    surfacePortRuntime: { createCanvasWritePort: () => canvasWritePort },
  } as unknown as DesktopCanvasReadRuntime;

  const composer: LaneComposerContext = { approvalPolicy: { mode: "direct" } };
  const lane = createDesktopLaneTools({
    session,
    binding,
    surface,
    context: () => composer,
    receipts,
    generationFactory: () => undefined,
    spendCard: { whenCardCloses: () => { throw new Error("unused"); } },
    approvalPolicy: () => ({ mode: "direct" }),
    modelDefaults: () => ({}),
    availableModels: () => [],
  });

  const lookAtCanvas = async (callId = "read-1") => {
    const tool = lane.tools.find((t) => t.name === "look_at_canvas")!;
    return tool.execute({}, {
      toolCallId: callId,
      signal: new AbortController().signal,
      approvalDecision: "direct",
    } as never);
  };

  const writeNodeText = async (
    callId: string,
    args: { nodeId: string; text: string; mode?: "replace" | "append" },
    opts?: { editBeforeExecute?: () => void },
  ) => {
    const tool = lane.tools.find((t) => t.name === "write_node_text")!;
    const call: RuntimeToolCall = { toolCallId: callId, toolName: "write_node_text", args };
    const signal = new AbortController().signal;
    await lane.toolLifecycle.prepare(call, signal);
    await lane.toolLifecycle.approved(call, async () => undefined, { canAskUser: false, signal, waitForUser: () => { throw new Error("unused"); } } as never);
    opts?.editBeforeExecute?.();
    try {
      return await tool.execute(args, {
        toolCallId: callId,
        signal,
        approvalDecision: "direct",
      } as never);
    } finally {
      lane.toolLifecycle.settled(call);
    }
  };

  return {
    lane,
    lookAtCanvas,
    writeNodeText,
    bodyOf: (id: string) => nodeBodyText(nodes.get(id)!),
    handEdit: (id: string, nextBody: string) => {
      nodes.get(id)!.contentJson = tiptapDocFromPlainText(nextBody);
    },
    setSelected: (ids: string[]) => { selected = [...ids]; },
    lastApproval: () => capturedApproval,
    cleanup: () => {
      lane.dispose();
      vi.restoreAllMocks();
      rmSync(projectRoot, { recursive: true, force: true });
    },
  };
}

describe("judgeSeenWriteAdmission (shared pure core)", () => {
  it("refuses truncated baseline for replace, allows append when unchanged, and allows external-unseen with overwrittenFields", () => {
    const digests = canvasTextFieldDigests("完整的八百字内容");
    expect(judgeSeenWriteAdmission({
      baseline: { kind: "seen", digests, truncated: true },
      currentDigests: digests,
      targetFields: ["text"],
      mode: "replace",
    })).toEqual({
      ok: false,
      reason: "truncated_not_seen_in_full",
      changedFields: ["text"],
    });

    expect(judgeSeenWriteAdmission({
      baseline: { kind: "seen", digests, truncated: true },
      currentDigests: digests,
      targetFields: ["text"],
      mode: "append",
    })).toEqual({
      ok: true,
      otherChangedFields: [],
      overwrittenFields: [],
    });

    expect(judgeSeenWriteAdmission({
      baseline: { kind: "external-unseen" },
      currentDigests: digests,
      targetFields: ["text"],
      mode: "replace",
    })).toEqual({
      ok: true,
      otherChangedFields: [],
      overwrittenFields: ["text"],
    });
  });

  it("unseen-in-app refuses non-empty targets (both replace and append), allows empty targets, and is default from SeenBaselineStore", () => {
    const store = createSeenBaselineStore();
    expect(store.getBaseline("missing-key")).toEqual({ kind: "unseen-in-app" });
    expect(isSeenWriteBaseline({ kind: "unseen-in-app" })).toBe(true);

    const nonEmpty = canvasTextFieldDigests("创作者手改：重启后未读");
    for (const mode of ["replace", "append"] as const) {
      expect(judgeSeenWriteAdmission({
        baseline: { kind: "unseen-in-app" },
        currentDigests: nonEmpty,
        targetFields: ["text"],
        mode,
      })).toEqual({
        ok: false,
        reason: "unseen_must_read_first",
        changedFields: ["text"],
      });
    }

    expect(judgeSeenWriteAdmission({
      baseline: { kind: "unseen-in-app" },
      currentDigests: canvasTextFieldDigests(""),
      targetFields: ["text"],
      mode: "replace",
    })).toEqual({
      ok: true,
      otherChangedFields: [],
      overwrittenFields: [],
    });
  });
});

describe("画布 write_node_text 已见基线保护（端到端 lane 路径）", () => {
  it("读 → 手改 → Agent 按旧印象改：被拒、手写仍在、带回最新正文；再按新内容改：写成", async () => {
    const h = await createHarness([makeTextNode("text-1", "清晨街口，侧逆光", "风格说明")]);
    try {
      await h.lookAtCanvas();
      h.handEdit("text-1", "创作者手写：夜里下着大雨");

      await expect(h.writeNodeText("w-1", { nodeId: "text-1", text: "清晨街口再亮一点" }))
        .rejects.toMatchObject({
          failure: {
            code: "capability_target_stale",
            staleReason: "creator_hand_edit",
            message: expect.stringContaining("创作者手写：夜里下着大雨"),
          },
        });
      expect(h.bodyOf("text-1")).toBe("创作者手写：夜里下着大雨");

      const second = await h.writeNodeText("w-2", { nodeId: "text-1", text: "夜里下着大雨，霓虹反光" });
      expect(second.ok).toBe(true);
      expect(h.bodyOf("text-1")).toBe("夜里下着大雨，霓虹反光");
    } finally {
      h.cleanup();
    }
  });

  it("没手改时，同一轮连改同一节点三次：三次都成", async () => {
    const h = await createHarness([makeTextNode("text-chain", "初稿", "连写说明")]);
    try {
      await h.lookAtCanvas();
      for (const [idx, text] of ["第 1 版", "第 2 版", "第 3 版"].entries()) {
        const res = await h.writeNodeText(`c-${idx}`, { nodeId: "text-chain", text });
        expect(res.ok).toBe(true);
        expect(h.bodyOf("text-chain")).toBe(text);
      }
    } finally {
      h.cleanup();
    }
  });

  it("84 个节点的画布，改一个没选中、正文 800 字的节点：第一次拒写并返回全文，第二次写成且不丢字", async () => {
    const long800 = `开头。${"雨夜巷口镜头推进，灯影斑驳。".repeat(56)}TAIL_MARKER_800`;
    expect(long800.length).toBeGreaterThanOrEqual(780);
    const nodes = Array.from({ length: 84 }, (_, idx) =>
      makeTextNode(
        `node-${idx + 1}`,
        idx === 83 ? long800 : `节点 ${idx + 1} 简短说明`,
        `节点 ${idx + 1}`,
        idx,
      ),
    );
    // 先确认紧凑投影确实没把 node-84 的全文给模型
    const projection = projectCanvasForAgent(projectCanvasRead({ nodes, edges: [], groups: [], selectedNodeIds: [] }));
    expect(projection.text).not.toContain("TAIL_MARKER_800");
    expect(projection.textSeen.find((entry) => entry.id === "node-84")?.truncated).toBe(true);

    const h = await createHarness(nodes, []);
    try {
      await h.lookAtCanvas();

      // 第一次 replace：必须被拒，并把完整 800 字正文（含尾部标记）回给模型
      let refused: unknown;
      try {
        await h.writeNodeText("w-trunc-1", { nodeId: "node-84", text: "只有开头摘要", mode: "replace" });
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(LaneDomainFailure);
      expect((refused as LaneDomainFailure).failure.staleReason).toBeUndefined();
      expect((refused as LaneDomainFailure).message).toContain(long800);
      expect(h.bodyOf("node-84")).toBe(long800);

      // 第二次 replace：保留尾部并补充内容，成功落盘且零丢字
      const updated = `${long800}\n补充：保持冷蓝暗调`;
      const second = await h.writeNodeText("w-trunc-2", { nodeId: "node-84", text: updated, mode: "replace" });
      expect(second.ok).toBe(true);
      expect(h.bodyOf("node-84")).toBe(updated);
    } finally {
      h.cleanup();
    }
  });

  it("创作者选中了这个 800 字节点再说话：选中的内容就算看过，未手改直接写成，手改过则被拒", async () => {
    const long800 = `开头。${"天台风声渐紧。".repeat(110)}SELECTED_END`;
    const h = await createHarness([makeTextNode("sel-1", long800, "选中节点")], ["sel-1"]);
    try {
      h.lane.onTurnActivated({
        approvalPolicy: { mode: "direct" },
        contextSnapshot: {
          version: 1,
          handles: [{
            id: "canvas-node:sel-1",
            kind: "canvasNode",
            targetId: "sel-1",
            revision: "1",
            display: { title: "选中节点" },
            intentRole: "subject",
          }],
        },
      });
      // 没手改 → 无需先调 look_at_canvas 就能直接写成
      const okWrite = await h.writeNodeText("s-1", { nodeId: "sel-1", text: "选中后直接改写" });
      expect(okWrite.ok).toBe(true);
      expect(h.bodyOf("sel-1")).toBe("选中后直接改写");

      // 再手改一次 → 被同一份已见基线挡住并返回最新正文
      h.handEdit("sel-1", "创作者新改的正文");
      await expect(h.writeNodeText("s-2", { nodeId: "sel-1", text: "旧印象覆盖" }))
        .rejects.toMatchObject({
          failure: {
            code: "capability_target_stale",
            staleReason: "creator_hand_edit",
            message: expect.stringContaining("创作者新改的正文"),
          },
        });
      expect(h.bodyOf("sel-1")).toBe("创作者新改的正文");
    } finally {
      h.cleanup();
    }
  });

  it("审批窗口内创作者抢先改了正文：同一份 judgeSeenWriteAdmission 拒写并返回最新正文", async () => {
    const h = await createHarness([makeTextNode("win-1", "初稿", "审批窗口节点")]);
    try {
      await h.lookAtCanvas();
      const staleWindow = await h.writeNodeText(
        "win-w1",
        { nodeId: "win-1", text: "Agent 的版本" },
        { editBeforeExecute: () => h.handEdit("win-1", "审批期间用户抢先改了") },
      );
      expect(staleWindow).toMatchObject({
        ok: false,
        failure: {
          code: "capability_target_stale",
          staleReason: "creator_hand_edit",
          message: expect.stringContaining("审批期间用户抢先改了"),
        },
      });
      expect(h.bodyOf("win-1")).toBe("审批期间用户抢先改了");
    } finally {
      h.cleanup();
    }
  });

  it("P1-4a 回归：append 写后 liveAfter 读取失败时，不拿 append 片段顶替完整正文基线", async () => {
    // 第 1 次读 = look_at_canvas，第 2 次读 = prepare live check；第 3 次（写后读回）模拟失败
    const h = await createHarness(
      [makeTextNode("app-1", "第一段正文", "追加节点")],
      [],
      { dropReadAfterCount: 2 },
    );
    try {
      await h.lookAtCanvas();
      const first = await h.writeNodeText("app-w1", { nodeId: "app-1", text: "第二段追加", mode: "append" });
      expect(first.ok).toBe(true);
      expect(h.bodyOf("app-1")).toBe("第一段正文\n第二段追加");

      // 若误把 "第二段追加" 记成全文，这里拿 live="第一段正文\n第二段追加" 与旧基线比对会出错；
      // 模拟一次外部把正文改成只有 "第二段追加"：若基线被错误覆盖为 "第二段追加"，这次 replace 会误放行！
      h.handEdit("app-1", "第二段追加");
      const second = await h.writeNodeText("app-w2", { nodeId: "app-1", text: "不该误放行", mode: "replace" });
      // 在 dropReadAfterCount=2 下 prepare 的 live check 返回 null，但 execute 时仍携带原基线（"第一段正文"），
      // canvasWriteTarget 必须用原基线拒写并保住 "第二段追加"！
      expect(second).toMatchObject({
        ok: false,
        failure: { code: "capability_target_stale" },
      });
      expect(h.bodyOf("app-1")).toBe("第二段追加");
    } finally {
      h.cleanup();
    }
  });

  it("P1-4b + P2 回归：超过 4000 字节点在 append 后仍保持 truncated=true，且拒写文案不谎称 Full current text", async () => {
    const over4000 = `HEAD_${"长".repeat(4200)}_TAIL_4200`;
    const h = await createHarness([makeTextNode("big-1", over4000, "超长节点")], []);
    try {
      await h.lookAtCanvas();
      const appended = await h.writeNodeText("big-a1", { nodeId: "big-1", text: "尾部补充", mode: "append" });
      expect(appended.ok).toBe(true);
      expect(h.bodyOf("big-1")).toBe(`${over4000}\n尾部补充`);

      let refused: unknown;
      try {
        await h.writeNodeText("big-r1", { nodeId: "big-1", text: "盲目覆盖", mode: "replace" });
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(LaneDomainFailure);
      expect((refused as LaneDomainFailure).failure.staleReason).toBeUndefined();
      const message = (refused as LaneDomainFailure).message;
      expect(message).toContain("exceeds the read limit");
      expect(message).not.toContain("Full current text");
      expect(h.bodyOf("big-1")).toBe(`${over4000}\n尾部补充`);
    } finally {
      h.cleanup();
    }
  });

  it("重启后空内存基线（unseen-in-app）：未先读就写非空节点（replace/append）拒写并返回全文，空节点放行，二次写成功", async () => {
    const h = await createHarness([
      makeTextNode("reopen-replace", "创作者重启前手改的正文（replace）", "重启非空-R"),
      makeTextNode("reopen-append", "创作者重启前手改的正文（append）", "重启非空-A"),
      makeTextNode("reopen-empty", "", "重启空节点"),
    ]);
    try {
      // Do NOT call lookAtCanvas — simulates fresh in-app desktop session after restart.
      for (const [nodeId, mode, expected] of [
        ["reopen-replace", "replace", "创作者重启前手改的正文（replace）"],
        ["reopen-append", "append", "创作者重启前手改的正文（append）"],
      ] as const) {
        let refused: unknown;
        try {
          await h.writeNodeText(`reopen-${mode}`, { nodeId, text: "旧印象覆盖", mode });
        } catch (error) {
          refused = error;
        }
        expect(refused).toBeInstanceOf(LaneDomainFailure);
        expect((refused as LaneDomainFailure).failure).toMatchObject({
          code: "capability_target_stale",
          staleReason: "creator_hand_edit",
          message: expect.stringContaining(expected),
        });
        expect((refused as LaneDomainFailure).failure.message).toContain("have not read");
        expect(h.bodyOf(nodeId)).toBe(expected);
      }

      // After live content was returned & recorded as seen, retry succeeds.
      const retry = await h.writeNodeText("reopen-retry", {
        nodeId: "reopen-replace",
        text: "创作者重启前手改的正文（已补光影）",
        mode: "replace",
      });
      expect(retry.ok).toBe(true);
      expect(h.bodyOf("reopen-replace")).toBe("创作者重启前手改的正文（已补光影）");

      // Brand-new empty node doesn't spuriously block.
      const emptyWrite = await h.writeNodeText("reopen-empty-w", {
        nodeId: "reopen-empty",
        text: "新节点首段文字",
        mode: "replace",
      });
      expect(emptyWrite.ok).toBe(true);
      expect(h.bodyOf("reopen-empty")).toBe("新节点首段文字");
    } finally {
      h.cleanup();
    }
  });
});
