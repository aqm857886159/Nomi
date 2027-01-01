import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let userDataRoot = "";
vi.mock("electron", () => ({
  app: { getPath: () => userDataRoot, getAppPath: () => process.cwd() },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
}));

const io = vi.hoisted(() => ({ fetch: vi.fn(), land: vi.fn() }));
vi.mock("../hardenedFetch", async (load) => ({
  ...await load<typeof import("../hardenedFetch")>(),
  hardenedFetch: io.fetch,
}));
vi.mock("../assets/localizeTaskAsset", async (load) => ({
  ...await load<typeof import("../assets/localizeTaskAsset")>(),
  localizeTaskAsset: io.land,
}));

const workflow = (prompt: string) => JSON.stringify({
  "1": { class_type: "LoadImage", inputs: { image: "source.png" } },
  "2": { class_type: "CLIPTextEncode", inputs: { text: prompt } },
  "3": { class_type: "KSampler", inputs: { positive: ["2", 0] } },
  "4": { class_type: "VHS_VideoCombine", inputs: { images: ["3", 0], frame_rate: 24 } },
});

beforeEach(() => {
  userDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-comfy-candidate-"));
  fs.writeFileSync(path.join(userDataRoot, "model-catalog.json"), JSON.stringify({ version: 5, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }));
  vi.resetModules();
});

afterEach(() => fs.rmSync(userDataRoot, { recursive: true, force: true }));

describe("ComfyUI staged certification lifecycle", () => {
  it("hides a new candidate from normal selection and resolves it only by exact revision", async () => {
    const { analyzeComfyWorkflowText, importComfyWorkflowToCatalog } = await import("./comfyuiWorkflowImportStore");
    const { resolveComfyStagedCandidate } = await import("./comfyuiCandidateLifecycle");
    const { listModelCatalogMappings } = await import("./catalogStore");
    const { selectTaskMapping } = await import("./types");
    const text = workflow("candidate");
    const binding = (analyzeComfyWorkflowText(text) as { analysis: { suggested: unknown } }).analysis.suggested;
    const staged = importComfyWorkflowToCatalog({ text, binding, labelZh: "Candidate" }, "new") as {
      ok: true; modelKey: string; vendorKey: string; revisionId: string; taskKind: "image_to_video";
    };

    expect(selectTaskMapping([...listModelCatalogMappings()], staged.vendorKey, staged.taskKind, staged.modelKey)).toBeNull();
    expect(resolveComfyStagedCandidate(staged)).toMatchObject({
      revisionId: staged.revisionId,
      model: { modelKey: staged.modelKey, enabled: false },
      mapping: { enabled: false },
    });
    expect(() => resolveComfyStagedCandidate({ ...staged, revisionId: "wrong" })).toThrow(/not found/);
  });

  it.each(["no output", "download error", "write error"] as const)(
    "keeps the staged candidate retryable after accepted history returns %s",
    async (fault) => {
      const { analyzeComfyWorkflowText, importComfyWorkflowToCatalog } = await import("./comfyuiWorkflowImportStore");
      const { resolveComfyStagedCandidate, activeComfyCandidateRevision } = await import("./comfyuiCandidateLifecycle");
      const { buildProfileTaskResult } = await import("../runtime");
      const text = JSON.stringify({
        "1": { class_type: "LoadImage", inputs: { image: "source.png" } },
        "2": { class_type: "SaveImage", inputs: { images: ["1", 0] } },
      });
      const analyzed = analyzeComfyWorkflowText(text);
      if (!analyzed.ok) throw new Error(analyzed.error);
      const staged = importComfyWorkflowToCatalog({ text, binding: analyzed.analysis.suggested, labelZh: "Recovery" }, "retry");
      if (!staged.ok) throw new Error(staged.error);
      const { taskKind } = staged;
      if (taskKind !== "text_to_image" && taskKind !== "image_edit") throw new Error("Expected an image workflow");
      const identity = { revisionId: staged.revisionId, modelKey: staged.modelKey, taskKind } as const;
      const candidate = resolveComfyStagedCandidate(identity);
      const operation = candidate.mapping.query!;
      const bytes = fs.readFileSync(path.join(__dirname, "../providerAdapter/__fixtures__/certification-media/valid.png"));
      const fixture = { bytes, contentType: "image/png" };
      io.fetch.mockReset().mockResolvedValue(fixture);
      io.land.mockReset().mockResolvedValue({ type: "image", url: "nomi-local://asset/image.png" });
      if (fault === "download error") io.fetch.mockRejectedValueOnce(new Error("fixture download refused"));
      if (fault === "write error") io.land.mockRejectedValueOnce(new Error("fixture write refused"));
      const status = { status_str: "success", completed: true };
      const outputs = { "2": { images: [{ filename: "result.png", subfolder: "", type: "output" }] } };
      const poll = (files: object) => buildProfileTaskResult({
        response: { "accepted-id": { status, outputs: files } },
        mapping: candidate.mapping, operation, taskIdFallback: "accepted-id",
        request: { kind: taskKind, prompt: "", extras: { certifyOutput: true, comfyCertificationRevisionId: staged.revisionId } },
        wantedKind: "image", projectId: "fake-project", vendor: candidate.vendor, model: candidate.model,
      });
      const first = await Promise.allSettled([poll(fault === "no output" ? {} : outputs)]);
      expect(activeComfyCandidateRevision(staged.revisionId)).toBeNull();
      expect(() => resolveComfyStagedCandidate(identity)).not.toThrow();
      if (fault === "no output") {
        expect(first[0]).toMatchObject({ status: "fulfilled", value: { result: { status: "succeeded", assets: [] } } });
      } else {
        expect(first[0].status).toBe("rejected");
      }
      await expect(poll(outputs)).resolves.toMatchObject({ result: { status: "succeeded", assets: [{ type: "image" }] } });
      expect(activeComfyCandidateRevision(staged.revisionId)).toMatchObject({ modelKey: staged.modelKey });
    },
  );

  it("atomically promotes certified evidence and leaves the active revision unchanged when an edit fails", async () => {
    const { analyzeComfyWorkflowText, importComfyWorkflowToCatalog, updateComfyWorkflowInCatalog } = await import("./comfyuiWorkflowImportStore");
    const { materializeCertifiedComfyAssets, resolveComfyStagedCandidate } = await import("./comfyuiCandidateLifecycle");
    const { listModelCatalogMappings, listModelCatalogModels, listModelCatalogVendors } = await import("./catalogStore");
    const text = workflow("active");
    const binding = (analyzeComfyWorkflowText(text) as { analysis: { suggested: unknown } }).analysis.suggested;
    const first = importComfyWorkflowToCatalog({ text, binding, labelZh: "Active" }, "active") as {
      ok: true; modelKey: string; vendorKey: string; revisionId: string; taskKind: "image_to_video";
    };
    const evidence = [{
      kind: "video", contentType: "video/mp4", byteLength: 128, sha256: "a".repeat(64),
      metadata: { width: 16, height: 16, durationSeconds: 1, streamCount: 1 },
    }] as const;
    await materializeCertifiedComfyAssets({
      certification: { candidate: resolveComfyStagedCandidate(first), evidence: [...evidence] },
      status: "succeeded", urls: ["https://output.invalid/video.mp4"],
      materialize: async () => {
        expect(listModelCatalogModels({ vendorKey: first.vendorKey })).toContainEqual(expect.objectContaining({ enabled: false }));
        return "nomi-local://asset/video.mp4";
      },
    });
    expect(listModelCatalogModels({ vendorKey: first.vendorKey })).toContainEqual(expect.objectContaining({ modelKey: first.modelKey, enabled: true }));
    expect(listModelCatalogMappings({ vendorKey: first.vendorKey })).toContainEqual(expect.objectContaining({ modelKey: first.modelKey, enabled: true }));
    expect(JSON.stringify(listModelCatalogModels({ vendorKey: first.vendorKey }))).toContain('"sha256":"aaaaaaaa');

    const activeBefore = JSON.stringify({
      models: listModelCatalogModels({ vendorKey: first.vendorKey }),
      mappings: listModelCatalogMappings({ vendorKey: first.vendorKey }),
    });
    const editText = workflow("broken edit");
    const editBinding = (analyzeComfyWorkflowText(editText) as { analysis: { suggested: unknown } }).analysis.suggested;
    const edit = updateComfyWorkflowInCatalog({ vendorKey: first.vendorKey, modelKey: first.modelKey, text: editText, binding: editBinding, labelZh: "Edit" }) as {
      ok: true; modelKey: string; vendorKey: string; revisionId: string; taskKind: "image_to_video";
    };
    await expect(materializeCertifiedComfyAssets({
      certification: { candidate: resolveComfyStagedCandidate(edit), evidence: [...evidence] },
      status: "succeeded", urls: ["https://output.invalid/changed.mp4"],
      materialize: async () => { throw new Error("evidence_mismatch"); },
    })).rejects.toThrow("evidence_mismatch");

    expect(listModelCatalogVendors().some((vendor: { key: string }) => vendor.key === edit.vendorKey)).toBe(false);
    expect(JSON.stringify({
      models: listModelCatalogModels({ vendorKey: first.vendorKey }),
      mappings: listModelCatalogMappings({ vendorKey: first.vendorKey }),
    })).toBe(activeBefore);
  });
});
