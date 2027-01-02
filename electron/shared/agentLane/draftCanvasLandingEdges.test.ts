import { beforeAll, describe, expect, it } from "vitest";
import { installModelNameSourceLookup } from "../modelArchetypes/modelNameSource";
import { settingReceipt } from "../../capabilityCore/generationAuthoredSettings";
import { setCatalogRowLookup } from "../../capabilityCore/modelAdmissionSchema";
import { describeDraftCanvasLanding, draftCanvasLandingOf, SAVED_STORYBOARD_ROWS, summarizeDraftedShotsForModel } from "./draftCanvasLanding";

// PR-0 验收 #29：回执读画布上真实的边。每一句「带上了 / N 条连接」都要在 placed 态的 edges 里找得到对应；
// 「宿主没报边」（老 Run / 重启后）和「报了零条边」是两回事，前者按计划意图算，后者算没连。
beforeAll(() => {
  installModelNameSourceLookup(() => undefined);
  setCatalogRowLookup(() => undefined);
});

const candidate = (id: string, mode: string) => ({ candidateId: id, providerId: "apimart", modelId: "doubao-seedance-2.5", mode, prompt: "p", parameters: {} });
const drafted = (landing: unknown) => ({
  operation: { shots: [
    { shotId: "a1", role: "anchor", storyboard: { kind: "character" }, candidate: candidate("a1", "text-to-image") },
    { shotId: "v1", role: "shot", storyboard: { anchorIds: ["a1"] }, candidate: candidate("v1", "image-to-video") },
  ] },
  canvasLanding: landing,
});
const nodes = [{ shotId: "a1", nodeId: "n-a1" }, { shotId: "v1", nodeId: "n-v1" }];
const summaryOf = (landing: unknown) => summarizeDraftedShotsForModel(drafted(landing)) ?? "";
const videoLine = (summary: string) => summary.split("\n").find((line) => line.includes("Shot 2")) ?? "";

it("gives the assistant a ready-to-use card link only for a confirmed landing, keeping the anchor id for later shots", () => {
  const text = summaryOf({ state: "placed", shotCount: 2, nodes: [nodes[0]] });
  expect(text).toContain("[p](nomi:canvas/n-a1) (shotId=a1)");
  expect(text).not.toContain("nodeId=");
  expect(videoLine(text)).toContain("shotId=v1");
  expect(videoLine(text)).not.toContain("nomi:canvas/");
});

it("links a document edit to the confirmed main card and leaves an ambiguous row unlinked", () => {
  const row = { title: "窗边 [晨光]", index: 1, shotId: "s1", references: 0, parameters: {} };
  const text = summarizeDraftedShotsForModel({ [SAVED_STORYBOARD_ROWS]: [
    { ...row, projection: { state: "updated", fields: ["prompt"], nodeId: "card/1" } },
    { ...row, index: 2, shotId: "s2", projection: { state: "ambiguous", fields: [] } },
  ] })!;
  expect(text).toContain("[窗边 \\[晨光\\]](nomi:canvas/card%2F1)");
  expect(text.match(/nomi:canvas\//g)).toHaveLength(1);
  expect(text).toContain("could not confirm a unique current card");
});

describe("回执读画布上真实的边（#29）", () => {
  it("只改视频镜头，保留实际镜号和未改的锚点引用，不重报旁镜与旧扣费状态", () => {
    const result = { ...drafted({ state: "placed", shotCount: 2, nodes,
      edges: [{ anchorNodeId: "n-a1", shotNodeId: "n-v1" }],
      editEffects: [{ ...nodes[0], effect: "withheld" }, { ...nodes[1], effect: "running" }],
    }), ...settingReceipt([{ shotId: "v1" }]) };
    const text = summarizeDraftedShotsForModel(result)!;
    expect(videoLine(text)).toContain("references=1");
    expect(text).toContain("next run");
    expect(text).not.toMatch(/n-a1|not charged|Anchor 1/);
    expect(JSON.stringify(result)).toBe(JSON.stringify(drafted(result.canvasLanding)));
  });

  it("edges 解析：报了边就读边；没报就是 undefined（不是空数组）", () => {
    expect((draftCanvasLandingOf({ canvasLanding: { state: "placed", shotCount: 2, nodes } }) as { edges?: unknown } | undefined)?.edges).toBeUndefined();
    expect((draftCanvasLandingOf({ canvasLanding: { state: "placed", shotCount: 2, nodes, edges: [] } }) as { edges?: unknown } | undefined)?.edges).toEqual([]);
    expect((draftCanvasLandingOf({ canvasLanding: { state: "placed", shotCount: 2, nodes, edges: [{ anchorNodeId: "n-a1", shotNodeId: "n-v1" }, { bogus: 1 }] } }) as { edges?: unknown } | undefined)?.edges)
      .toEqual([{ anchorNodeId: "n-a1", shotNodeId: "n-v1" }]);
  });

  it.each([
    ["gemini-omni-1.2-flash", "edit", "extend_from_task_id"],
    ["gemini-omni-1.2-flash-ext", "extend", "extend_from_task_id"],
    ["muse-video-ext", "v2v", "source_task_id"],
  ])("%s/%s 回执只在源任务号通过校验时免报缺视频", (modelId, modeId, key) => {
    const line = (parameters: Record<string, unknown>) => summarizeDraftedShotsForModel({
      operation: { candidate: { ...candidate("v1", "image-to-video"), modelId, modeId, references: [], parameters } },
    })!;
    const task = { [key]: "task_fixture" };
    const valid = line(task);
    expect(valid).toContain("effectiveMode=" + modeId);
    expect(valid).toContain("references=0 (none attached)");
    expect(valid).toContain(key + ': "task_fixture"');
    expect(valid).not.toContain("NEEDS_INPUT");
    expect(line({})).toContain("NEEDS_INPUT");
    expect(line({ [key]: "  " })).toContain("NEEDS_INPUT");
    const stale = { video_urls: ["https://example.invalid/old.mp4"] };
    expect(line(stale)).toContain("NEEDS_INPUT");
    expect(line({ ...task, ...stale })).toContain("NEEDS_INPUT");
  });

  it("文案只在真有边时说「N 条连接」；零条边不说", () => {
    const placed = (edges?: unknown[]) => ({ state: "placed" as const, shotCount: 2, nodes, ...(edges ? { edges } : {}) });
    const text = (edges?: unknown[]) => describeDraftCanvasLanding(draftCanvasLandingOf({ canvasLanding: placed(edges) }));
    expect(text([{ anchorNodeId: "n-a1", shotNodeId: "n-v1" }])).toContain("1 anchor-to-video connection is on the canvas");
    expect(text([])).not.toContain("anchor-to-video");
    expect(text(undefined)).not.toContain("anchor-to-video");
  });

  it("视频行的参考数：有边按边算；报了零条边 = 画布上没连 = 不算；没报边 = 按计划意图（旧行为不变）", () => {
    const connected = videoLine(summaryOf({ state: "placed", shotCount: 2, nodes, edges: [{ anchorNodeId: "n-a1", shotNodeId: "n-v1" }] }));
    const none = videoLine(summaryOf({ state: "placed", shotCount: 2, nodes, edges: [] }));
    const unknown = videoLine(summaryOf({ state: "placed", shotCount: 2, nodes }));
    expect(connected).not.toBe(none);
    expect(unknown).toBe(connected);
    expect(summaryOf({ state: "not_placed", reason: "document_plan" })).toBeTruthy();
  });

  it("renders allowed options right next to Not used / Changed to fit and omits noise when clean", () => {
    const base = drafted({ state: "placed", shotCount: 2, nodes });
    const withDrop = summarizeDraftedShotsForModel({
      ...base,
      clearedParameters: ["foo"],
      availableOptions: { 'doubao-seedance-2.5@apimart [mode=t2v]': 'generate_audio: boolean, resolution: "720p"|"1080p"' },
    })!;
    expect(withDrop).toContain('Not used: foo (not available for this shot or model)\nAllowed options for doubao-seedance-2.5@apimart [mode=t2v]: generate_audio: boolean, resolution: "720p"|"1080p"');

    const withAdjust = summarizeDraftedShotsForModel({
      ...base,
      adjustments: [{ shotId: "v1", field: "resolution", requested: "8k", applied: "1080p", reason: "nearest offered setting" }],
      availableOptions: { 'doubao-seedance-2.5@apimart [mode=t2v]': 'generate_audio: boolean, resolution: "720p"|"1080p"' },
    })!;
    expect(withAdjust).toContain('Changed to fit: v1 resolution "8k" -> "1080p" (nearest offered setting)\nAllowed options for doubao-seedance-2.5@apimart [mode=t2v]: generate_audio: boolean, resolution: "720p"|"1080p"');

    const clean = summarizeDraftedShotsForModel(base)!;
    expect(clean).not.toContain("Allowed options");
  });
});
