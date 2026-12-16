import { describe, expect, it } from "vitest";
import {
  readCanvasNodeScopeFromGraph,
  readCanvasNodeScopeFromRecord,
  readCanvasScopeStampFromRecord,
  semanticCanvasNodeSnapshotFromGraph,
} from "./canvasNodeScopeSnapshot";

describe("canvasNodeScopeSnapshot", () => {
  it("accepts only an epoch and nonnegative integer sequence, including zero", () => {
    const stamp = { epoch: "renderer", seq: 0 };
    expect(readCanvasScopeStampFromRecord({ payload: { generationCanvasScopeStamp: stamp } })).toEqual(stamp);
    expect(readCanvasScopeStampFromRecord(null)).toBeNull();
    for (const invalid of [undefined, null, [], { epoch: "", seq: 1 }, { epoch: 1, seq: 1 },
      ...[-1, 0.5, NaN, Infinity, "1", undefined].map(seq => ({ epoch: "renderer", seq }))]) {
      expect(readCanvasScopeStampFromRecord({ payload: { generationCanvasScopeStamp: invalid } })).toBeNull();
    }
  });

  it("produces byte-identical snapshots between in-memory store objects and JSON-roundtripped project records", () => {
    const graph = {
      nodes: [
        {
          id: "n1",
          kind: "image",
          prompt: "rainy rooftop",
          references: ["hero.png"],
          status: "idle",
          position: { x: 10, y: 20 },
          meta: {
            modelKey: "gpt-image-2",
            referenceImageUrls: ["nomi-local://asset/p/hero.png"],
            unusedUndefined: undefined,
            resultStackOpen: true,
            previewHeight: 320,
            intrinsicWidth: 720,
            intrinsicHeight: 1280,
            refSnapshot: { "n-hero": "r1" },
          },
        },
      ],
      edges: [
        { id: "e2", source: "b", target: "n1", sourceHandle: "out", targetHandle: "ref", mode: "reference", order: 1, targetParamKey: "hero" },
        { id: "e1", source: "a", target: "n1", sourceHandle: "out", targetHandle: "ref" },
        { id: "e3", source: "n1", target: "other", sourceHandle: "out", targetHandle: "ref" },
      ],
    };

    const memorySnapshot = semanticCanvasNodeSnapshotFromGraph(graph, "n1");
    expect(memorySnapshot).toBeTruthy();

    const persistedRecord = JSON.parse(JSON.stringify({
      payload: {
        generationCanvas: {
          nodes: [
            {
              ...graph.nodes[0],
              status: "running",
              position: { x: 999, y: 888 },
              meta: {
                ...graph.nodes[0].meta,
                resultStackOpen: false,
                previewHeight: 500,
                refSnapshot: { "n-hero": "r2" },
              },
            },
          ],
          edges: [graph.edges[1], graph.edges[0], graph.edges[2]],
        },
      },
    }));

    const diskRead = readCanvasNodeScopeFromRecord(persistedRecord, "n1");
    expect(diskRead).toEqual({ status: "present", snapshot: memorySnapshot });
  });

  it("changes snapshot when prompt, reference URL, model, or incoming edge changes", () => {
    const base = {
      nodes: [{ id: "n1", kind: "image", prompt: "base", meta: { modelKey: "m1", referenceImageUrls: ["a.png"] } }],
      edges: [{ source: "anchor-1", target: "n1", sourceHandle: "out", targetHandle: "ref" }],
    };
    const sBase = semanticCanvasNodeSnapshotFromGraph(base, "n1");
    const sRef = semanticCanvasNodeSnapshotFromGraph({
      ...base,
      nodes: [{ ...base.nodes[0], meta: { modelKey: "m1", referenceImageUrls: ["b.png"] } }],
    }, "n1");
    const sEdge = semanticCanvasNodeSnapshotFromGraph({
      ...base,
      edges: [{ source: "anchor-2", target: "n1", sourceHandle: "out", targetHandle: "ref" }],
    }, "n1");
    const sPrompt = semanticCanvasNodeSnapshotFromGraph({
      ...base,
      nodes: [{ ...base.nodes[0], prompt: "edited" }],
    }, "n1");

    expect(sRef).not.toBe(sBase);
    expect(sEdge).not.toBe(sBase);
    expect(sPrompt).not.toBe(sBase);
  });

  it("distinguishes unavailable canvas from missing node", () => {
    expect(readCanvasNodeScopeFromGraph(null, "n1")).toEqual({ status: "unavailable" });
    expect(readCanvasNodeScopeFromRecord({ payload: {} }, "n1")).toEqual({ status: "unavailable" });
    expect(readCanvasNodeScopeFromGraph({ nodes: [], edges: [] }, "n1")).toEqual({ status: "missing" });
    expect(semanticCanvasNodeSnapshotFromGraph({ nodes: [], edges: [] }, "n1")).toBeNull();
  });
});
