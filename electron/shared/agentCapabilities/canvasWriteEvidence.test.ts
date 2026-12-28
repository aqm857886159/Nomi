import { describe, expect, it } from "vitest";

import {
  assertCanvasWriteAdmissionMatches,
  CanvasCollidingClientIdError,
  CanvasWriteEvidenceError,
  buildCanvasWriteAdmission,
  buildCanvasWriteAdmissionForOperation,
  type CanvasWriteRawEvidence,
} from "./canvasWriteEvidence";
import { CANVAS_WRITE_MAX_PROMPT_CHARS } from "./canvasWrite";

function evidence(patch: Partial<CanvasWriteRawEvidence["node"]> = {}): CanvasWriteRawEvidence {
  return {
    node: {
      id: "node-real",
      kind: "image",
      title: "Opening shot",
      prompt: "old prompt",
      categoryId: "shots",
      groupId: "group-a",
      model: {
        modelKey: "seedance-2",
        vendorKey: "volcengine",
        archetypeId: "seedance",
        modeId: "i2v",
        variantId: "pro",
      },
      currentResult: {
        id: "result-a",
        type: "video",
        taskId: "task-a",
        assetId: "asset-a",
        assetRefId: "asset-ref-a",
      },
      ...patch,
    },
    groups: [{ id: "group-a", categoryId: "shots", nodeIds: ["node-real", "node-other"] }],
  };
}

describe("canvas.write raw evidence admission", () => {
  it("derives exact batch targets and one canvas relation precondition", () => {
    const raw = {
      nodes: [
        { ...evidence().node, id: "node-a", position: { x: 0, y: 0 } },
        { ...evidence().node, id: "node-b", position: { x: 100, y: 0 } },
      ],
      edges: [],
      groups: [],
      resolvedReferences: [
        { requestedId: "alias-a", nodeId: "node-a" },
        { requestedId: "alias-b", nodeId: "node-b" },
      ],
    };
    const admission = buildCanvasWriteAdmissionForOperation(raw, {
      operation: "connect_canvas_edges",
      edges: [{ sourceClientId: "alias-a", targetClientId: "alias-b" }],
    });
    expect(admission.target).toEqual({ kind: "canvas", nodeIds: ["node-a", "node-b"] });
    expect(admission.preconditions).toEqual({
      edges: [{ relationHash: expect.stringMatching(/^sha256-[a-f0-9]{64}$/) }],
    });
  });

  it("derives canonical target and main-owned preconditions from raw evidence", () => {
    const admission = buildCanvasWriteAdmission(evidence());

    expect(admission.target).toEqual({ kind: "canvas", nodeIds: ["node-real"], groupIds: ["group-a"] });
    expect(admission.preconditions).toEqual({
      nodes: [{ nodeId: "node-real", contentHash: expect.stringMatching(/^sha256-[a-f0-9]{64}$/) }],
      groups: [{ groupId: "group-a", membershipHash: expect.stringMatching(/^sha256-[a-f0-9]{64}$/) }],
      results: [
        { nodeId: "node-real", resultId: "result-a", pointerHash: expect.stringMatching(/^sha256-[a-f0-9]{64}$/) },
      ],
    });
  });

  it.each([
    ["title", { title: "Changed title" }],
    ["prompt", { prompt: "changed prompt" }],
    ["model vendor", { model: { ...evidence().node.model, vendorKey: "kie" } }],
    ["model mode", { model: { ...evidence().node.model, modeId: "t2v" } }],
    ["model variant", { model: { ...evidence().node.model, variantId: "standard" } }],
    ["result pointer", { currentResult: { ...evidence().node.currentResult!, id: "result-b" } }],
    ["category", { categoryId: "cast" }],
  ] as const)("changes the node precondition when %s changes", (_label, patch) => {
    const baseline = buildCanvasWriteAdmission(evidence()).preconditions.nodes?.[0]?.contentHash;
    if (_label === "category") {
      expect(() => buildCanvasWriteAdmission(evidence(patch as Partial<CanvasWriteRawEvidence["node"]>))).toThrowError(
        CanvasWriteEvidenceError,
      );
      return;
    }
    const changed = buildCanvasWriteAdmission(evidence(patch as Partial<CanvasWriteRawEvidence["node"]>)).preconditions
      .nodes?.[0]?.contentHash;
    expect(changed).not.toBe(baseline);
  });

  it("fails closed on ambiguous or inconsistent two-sided group membership", () => {
    expect(() =>
      buildCanvasWriteAdmission({
        ...evidence(),
        groups: [{ id: "group-a", categoryId: "shots", nodeIds: ["node-other"] }],
      }),
    ).toThrowError(expect.objectContaining({ code: "capability_target_stale" }));
    expect(() =>
      buildCanvasWriteAdmission({
        ...evidence(),
        groups: [...evidence().groups, { id: "group-b", categoryId: "shots", nodeIds: ["node-real"] }],
      }),
    ).toThrowError(expect.objectContaining({ code: "capability_target_stale" }));
  });

  it("ignores unrelated members in the same group but bounds renderer-controlled evidence", () => {
    const baseline = buildCanvasWriteAdmission(evidence());
    const unrelatedMemberChanged = buildCanvasWriteAdmission({
      ...evidence(),
      groups: [{ id: "group-a", categoryId: "shots", nodeIds: ["node-real", "another-member"] }],
    });
    expect(unrelatedMemberChanged.preconditions).toEqual(baseline.preconditions);

    expect(() =>
      buildCanvasWriteAdmission(
        evidence({
          prompt: "x".repeat(CANVAS_WRITE_MAX_PROMPT_CHARS + 1),
        }),
      ),
    ).toThrowError(expect.objectContaining({ code: "capability_input_invalid" }));
  });

  it("binds patch_shots to the captured canvas revision and rejects a bad revision before apply", () => {
    const raw = { nodes: [], edges: [], groups: [], resolvedReferences: [] };
    const input = {
      operation: "patch_shots",
      select: { kind: "all" },
      patch: { promptAppend: "雨天" },
    } as const;
    const admission = buildCanvasWriteAdmissionForOperation(raw, input);
    expect(admission.target).toEqual({ kind: "canvas", nodeIds: [] });
    expect(admission.preconditions).toEqual({ edges: [{ relationHash: expect.stringMatching(/^sha256-[a-f0-9]{64}$/) }] });
    expect(() => assertCanvasWriteAdmissionMatches(raw, {
      target: admission.target,
      preconditions: { edges: [{ relationHash: "sha256-bad-revision" }] },
    }, input)).toThrowError(expect.objectContaining({ code: "capability_target_stale" }));
  });

  it("rejects create_canvas_nodes when an external edge endpoint resolves to a batch-local clientId on either side while keeping internal edges", () => {
    const raw = {
      nodes: [{ ...evidence().node, id: "anchor-real", position: { x: 0, y: 0 } }],
      edges: [],
      groups: [],
      resolvedReferences: [{ requestedId: "hero-ref", nodeId: "anchor-real" }],
    };
    const nodes = [
      { clientId: "anchor-real", kind: "image" as const, title: "New Anchor", prompt: "a" },
      { clientId: "new-shot", kind: "video" as const, title: "New Shot", prompt: "b" },
    ];
    for (const edge of [
      { sourceClientId: "hero-ref", targetClientId: "new-shot", mode: "reference" as const },
      { sourceClientId: "new-shot", targetClientId: "hero-ref", mode: "reference" as const },
    ]) {
      expect(() =>
        buildCanvasWriteAdmissionForOperation(raw, {
          operation: "create_canvas_nodes",
          summary: "colliding external edge",
          nodes,
          edges: [edge],
        }),
      ).toThrowError(CanvasCollidingClientIdError);
    }

    const internalAdmission = buildCanvasWriteAdmissionForOperation(
      { ...raw, resolvedReferences: [] },
      {
        operation: "create_canvas_nodes",
        summary: "internal edge only",
        nodes,
        edges: [{ sourceClientId: "anchor-real", targetClientId: "new-shot", mode: "reference" }],
      },
    );
    expect(internalAdmission.target).toEqual({ kind: "canvas", nodeIds: [] });
  });
});
