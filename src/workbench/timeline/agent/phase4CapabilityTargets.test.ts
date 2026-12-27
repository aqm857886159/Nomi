import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  applyExport: vi.fn(),
  createCoordinator: vi.fn(),
  receipt: {
    disposition: vi.fn(),
    prepare: vi.fn(),
    commit: vi.fn(),
    abort: vi.fn(),
  },
}));

vi.mock("./exportToolCall", () => ({ applyExportToolCall: deps.applyExport }));
vi.mock("../../generationCanvas/agent/proposalUndo", () => ({
  createProposalReceiptCoordinator: deps.createCoordinator,
}));

import { ASSET_SOUND_TIME_LIMIT_MS } from "../../../../electron/assets/assetSound";
import { modelFacingToolSpecs } from "../../../../electron/shared/agentCapabilities/modelFacingToolRegistry";
import { SurfacePortWireError } from "../../../../electron/shared/surfacePortBinding";
import { useGenerationCanvasStore } from "../../generationCanvas/store/generationCanvasStore";
import { executeAssetReadTarget, executeExportWriteTarget } from "./phase4CapabilityTargets";

const result = {
  operation: "export_timeline" as const,
  accepted: true as const,
  jobId: "job-a",
  backend: "filtergraph" as const,
  timelineRevision: "revision-a",
  durationFrames: 30,
  profile: { aspectRatio: "16:9" as const, resolution: "1080p" as const, quality: "standard" as const },
};

function request(assertCurrent: () => void = () => undefined) {
  return {
    projectId: "project-a",
    input: { operation: "export_timeline", expectedRevision: "revision-a" },
    target: { kind: "export", timelineRevision: "revision-a" },
    receiptProposalId: "receipt-a",
    approvalId: "approval-a",
    actionHash: "a".repeat(64),
    signal: new AbortController().signal,
    assertCurrent,
  } as const;
}

function canvasBytes(): string {
  const state = useGenerationCanvasStore.getState();
  return JSON.stringify({
    nodes: state.nodes,
    edges: state.edges,
    groups: state.groups,
    selectedNodeIds: state.selectedNodeIds,
  });
}

beforeEach(() => {
  deps.applyExport.mockReset().mockResolvedValue(result);
  deps.receipt.disposition.mockReset().mockResolvedValue("missing");
  deps.receipt.prepare.mockReset().mockResolvedValue(true);
  deps.receipt.commit.mockReset().mockResolvedValue(true);
  deps.receipt.abort.mockReset().mockResolvedValue(undefined);
  deps.createCoordinator.mockReset().mockReturnValue(deps.receipt);
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] });
});

describe("Phase 4 Export renderer target", () => {
  it("uses an empty compensation receipt and never treats Export as Canvas Undo", async () => {
    const canvasNode = useGenerationCanvasStore.getState().addNode({
      kind: "image",
      title: "Unrelated Canvas work",
      prompt: "must survive",
    });
    const before = canvasBytes();

    await expect(executeExportWriteTarget(request())).resolves.toEqual(result);

    expect(deps.createCoordinator).toHaveBeenCalledWith(expect.objectContaining({
      hostApprovalId: "approval-a",
      hostActionHash: "a".repeat(64),
      prepareCompensation: "none",
    }));
    expect(deps.receipt.prepare).toHaveBeenCalledWith("receipt-a", { nodes: [], edges: [], groups: [] });
    expect(deps.receipt.commit).toHaveBeenCalledWith(expect.objectContaining({
      proposalId: "receipt-a",
      compensation: [],
      watchNodes: [],
    }));
    expect(canvasBytes()).toBe(before);
    expect(useGenerationCanvasStore.getState().nodes[0]?.id).toBe(canvasNode.id);
  });

  it("aborts a prepared receipt with zero export effects when project rotation wins before effect start", async () => {
    let finishPrepare!: (value: boolean) => void;
    deps.receipt.prepare.mockReturnValueOnce(new Promise((resolve) => { finishPrepare = resolve; }));
    let live = true;
    const pending = executeExportWriteTarget(request(() => {
      if (!live) throw new SurfacePortWireError("surface_port_stale");
    }));
    await vi.waitFor(() => expect(deps.receipt.prepare).toHaveBeenCalledOnce());
    live = false;
    finishPrepare(true);

    await expect(pending).rejects.toMatchObject({ code: "surface_port_stale" });
    expect(deps.applyExport).not.toHaveBeenCalled();
    expect(deps.receipt.commit).not.toHaveBeenCalled();
    expect(deps.receipt.abort).toHaveBeenCalledWith("receipt-a");
  });

  it("keeps a post-effect failure ambiguous and refuses to start the Export a second time", async () => {
    let live = true;
    deps.applyExport.mockImplementationOnce(async () => {
      live = false;
      return result;
    });
    const guarded = request(() => {
      if (!live) throw new SurfacePortWireError("surface_port_stale");
    });

    await expect(executeExportWriteTarget(guarded)).rejects.toMatchObject({ code: "surface_port_stale" });
    expect(deps.applyExport).toHaveBeenCalledOnce();
    expect(deps.receipt.abort).not.toHaveBeenCalled();
    expect(deps.receipt.commit).not.toHaveBeenCalled();

    live = true;
    deps.receipt.disposition.mockResolvedValueOnce("preparing");
    await expect(executeExportWriteTarget(guarded)).rejects.toMatchObject({
      code: "capability_receipt_unresolved",
    });
    expect(deps.applyExport).toHaveBeenCalledOnce();
  });

  it("点了停、任务没留下：收据作废，再叫一次就能导", async () => {
    deps.applyExport.mockRejectedValueOnce(new DOMException("stopped", "AbortError"));
    await expect(executeExportWriteTarget(request())).rejects.toMatchObject({ name: "AbortError" });
    expect(deps.receipt.abort).toHaveBeenCalledWith("receipt-a");
    await expect(executeExportWriteTarget(request())).resolves.toEqual(result);
  });

  it("leaves unrelated Canvas bytes unchanged while an interrupted Export receipt stays preparing", async () => {
    useGenerationCanvasStore.getState().addNode({ kind: "text", title: "Draft", prompt: "keep" });
    const before = canvasBytes();
    deps.receipt.disposition.mockResolvedValueOnce("preparing");

    await expect(executeExportWriteTarget(request())).rejects.toMatchObject({
      code: "capability_receipt_unresolved",
    });
    expect(deps.applyExport).not.toHaveBeenCalled();
    expect(deps.receipt.abort).not.toHaveBeenCalled();
    expect(canvasBytes()).toBe(before);
  });
});

describe("Phase 4 asset sound cancellation", () => {
  const asset = {
    id: "asset-a", projectId: "project-a", name: "clip.mp4",
    data: { mediaType: "video", url: "nomi-local://project-a/clip.mp4" },
  };
  const page = { items: [asset], cursor: null };
  const range = { projectId: "project-a", target: { kind: "asset", assetIds: ["asset-a"] } };
  const inputs = [
    ["whole", { operation: "inspect_media", assetId: "asset-a" }],
    ["range", { operation: "inspect_source_range", assetId: "asset-a", startFrame: 0, endFrame: 30 }],
  ] as const;
  const list = vi.fn();
  const readSound = vi.fn();
  const cancelReadSound = vi.fn();

  beforeEach(() => {
    list.mockReset().mockResolvedValue(page);
    readSound.mockReset();
    cancelReadSound.mockReset().mockResolvedValue(true);
    vi.stubGlobal("window", { nomiDesktop: { assets: { list, readSound, cancelReadSound } } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(inputs)("stop reaches the running measurement of the %s asset and nothing is returned", async (_label, input) => {
    let answer!: (sound: null) => void;
    readSound.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const controller = new AbortController();
    const outcome = executeAssetReadTarget({ ...range, input, signal: controller.signal }).catch((error: unknown) => error);
    await vi.waitFor(() => expect(readSound).toHaveBeenCalledOnce());
    const { requestId } = readSound.mock.calls[0][0] as { requestId: string };
    expect(cancelReadSound).not.toHaveBeenCalled();
    controller.abort(new Error("stopped"));
    expect(cancelReadSound).toHaveBeenCalledExactlyOnceWith({ requestId });
    answer(null);
    await expect(outcome).resolves.toBe(controller.signal.reason);
  });

  it.each(inputs)("a stop before the %s measurement starts sends nothing", async (_label, input) => {
    const controller = new AbortController();
    list.mockImplementation(async () => { controller.abort(new Error("stopped")); return page; });
    await expect(executeAssetReadTarget({ ...range, input, signal: controller.signal })).rejects.toBe(controller.signal.reason);
    expect(readSound).not.toHaveBeenCalled();
  });

  it.each(inputs)("a stop after the %s asset was read cancels nothing", async (_label, input) => {
    readSound.mockResolvedValue({ spans: [{ start: 0, end: 1 }], ignoredPause: 0.3 });
    const controller = new AbortController();
    await expect(executeAssetReadTarget({ ...range, input, signal: controller.signal }))
      .resolves.toMatchObject({ sound: [{ sourceStartFrame: 0, sourceEndFrame: 30 }] });
    controller.abort();
    expect(cancelReadSound).not.toHaveBeenCalled();
  });

  it("measuring gives up before every published internal asset.read budget runs out", () => {
    const catalog = modelFacingToolSpecs("internal").filter((spec) => spec.contractId === "asset.read");
    expect(catalog.length).toBeGreaterThan(0);
    for (const spec of catalog) expect(ASSET_SOUND_TIME_LIMIT_MS).toBeLessThan(spec.execution.timeoutMs);
  });
});
