import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planAdapterPromotionFinal } from "./serviceRunLifecycle";
import type { CertificationMediaEvidence } from "./certificationMedia";
import type { ProviderAdapterRun } from "./types";
import {
  ProviderAdapterStore,
  connectionFingerprint,
  recoverableAdapterRuns,
} from "./store";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function createStore(): { store: ProviderAdapterStore; filePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-provider-adapter-"));
  dirs.push(dir);
  const filePath = path.join(dir, "provider-adapters.json");
  return { store: new ProviderAdapterStore(filePath), filePath };
}

function run(overrides: Partial<ProviderAdapterRun> = {}): ProviderAdapterRun {
  return {
    id: "run-1",
    vendorKey: "example-com",
    vendorName: "Example",
    connectionFingerprint: "fingerprint",
    selectedModelKeys: ["paint-v2"],
    stage: "queued",
    repairAttempt: 0,
    models: [],
    sourceUrls: [],
    createdAt: "2026-08-07T00:00:00.000Z",
    updatedAt: "2026-08-07T00:00:00.000Z",
    ...overrides,
  };
}

function publication(vendorKey: string, edit: "verified" | "failed" = "verified") {
  const modelKey = "paint-v2";
  const url = "https://docs.example.com/api";
  return planAdapterPromotionFinal({
    current: run({ vendorKey }),
    completedAt: "2026-08-07T00:00:01.000Z",
    deadlineReached: false,
    draft: {
      provider: { baseUrl: "https://api.example.com/v1", authType: "bearer" },
      sources: [{ url, evidence: "Image generation and editing." }],
      models: [{ modelKey, labelZh: "Paint V2", kind: "image", modes: [
        { taskKind: "text_to_image", create: { method: "POST", path: "/images", body: { prompt: "{{request.prompt}}" } }, sourceUrls: [url] },
        { taskKind: "image_edit", create: { method: "POST", path: "/edits", body: { image: "{{request.params.referenceImages}}" } },
          referenceParam: "referenceImages", referenceShape: "array", sourceUrls: [url] },
      ] }],
    },
    results: [
      { modelKey, taskKind: "text_to_image", state: "verified", attempts: 1 },
      { modelKey, taskKind: "image_edit", state: edit, attempts: 1 },
    ],
  });
}

describe("ProviderAdapterStore", () => {
  it("isolates publications of the same draft across connections and verified modes", () => {
    const { store, filePath } = createStore();
    const first = publication("first");
    const other = publication("second").revision;
    const partial = publication("first", "failed").revision;
    const legacy = { ...first.revision, id: "adapter-revision-" + first.revision.digest.slice(0, 20) };
    store.upsertRevision(legacy);
    expect(other.digest).toBe(first.revision.digest);
    expect(partial.digest).toBe(first.revision.digest);
    expect(new Set([first.revision.id, other.id, partial.id]).size).toBe(3);
    store.upsertRevision(first.revision);
    store.upsertRun(first.completedRun);
    store.upsertRevision(other);
    store.deleteRevision(other.id);
    const reopened = new ProviderAdapterStore(filePath);
    expect(reopened.getRevision(first.revision.id)).toEqual(first.revision);
    expect(reopened.getRevision(other.id)).toBeUndefined();
    expect(reopened.getRevision(legacy.id)).toEqual(legacy);
  });

  it("preserves the original publication when a duplicate attempt is rolled back", () => {
    const { store, filePath } = createStore();
    const retry = new ProviderAdapterStore(filePath);
    const first = publication("first");
    expect(store.upsertRevision(first.revision)).toBe(true);
    store.upsertRun(first.completedRun);
    const duplicate = planAdapterPromotionFinal({
      current: run({ id: "run-2", vendorKey: "first" }),
      draft: first.revision.draft,
      results: [...first.verifiedModes].reverse().map((mode) => ({ ...mode, state: "verified", attempts: 1 })),
      completedAt: "2026-08-08T00:00:00.000Z",
      deadlineReached: false,
    }).revision;
    expect(duplicate.id).toBe(first.revision.id);
    expect(retry.upsertRevision(duplicate)).toBe(false);
    expect(store.getRevision(duplicate.id)).toEqual(first.revision);
    retry.deleteRevision(duplicate.id);
    expect(new ProviderAdapterStore(filePath).getRevision(first.revision.id)).toEqual(first.revision);
    expect(JSON.parse(fs.readFileSync(filePath, "utf8")).revisions).toEqual([first.revision]);
  });

  it("persists an updated run atomically and reloads it", () => {
    const { store, filePath } = createStore();
    store.upsertRun(run());
    store.updateRun("run-1", (current) => ({ ...current, stage: "testing" }));

    const reloaded = new ProviderAdapterStore(filePath);
    expect(reloaded.getRun("run-1")?.stage).toBe("testing");
    expect(fs.readdirSync(path.dirname(filePath)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("never stores a raw API key in the JSON file", () => {
    const { store, filePath } = createStore();
    const rawKey = "sk-super-secret-adapter-key";
    store.upsertRun(
      run({
        connectionFingerprint: connectionFingerprint({
          baseUrl: "https://api.example.com/v1",
          authType: "bearer",
          apiKey: rawKey,
          selectedModelKeys: ["paint-v2"],
        }),
      }),
    );

    expect(fs.readFileSync(filePath, "utf8")).not.toContain(rawKey);
  });

  it("persists only digest and allowlisted media metadata/reason params", () => {
    const { store, filePath } = createStore();
    store.upsertRun(run({
      models: [{
        modelKey: "paint-v2",
        labelZh: "Paint",
        kind: "image",
        modes: [{
          taskKind: "text_to_image",
          state: "verified",
          attempts: 1,
          mediaEvidence: [{
            kind: "image",
            contentType: "image/png",
            byteLength: 93,
            sha256: "a".repeat(64),
            metadata: { width: 2, height: 2, raw: "SECRET_BODY" } as never,
            url: "https://signed.invalid/a?token=SECRET",
            path: "/private/output.png",
          } as unknown as CertificationMediaEvidence],
          reasonCode: "media_mime_mismatch",
          errorParams: {
            declaredType: "image/png",
            detectedType: "image/jpeg",
            signedUrl: "https://signed.invalid/a?token=SECRET",
          } as never,
        }],
      }],
    }));

    const persisted = fs.readFileSync(filePath, "utf8");
    expect(persisted).toContain("a".repeat(64));
    expect(persisted).toMatch(/"width":\s*2/);
    expect(persisted).not.toMatch(/SECRET|signedUrl|\/private|"raw"|"url"|"path"/);
    expect(new ProviderAdapterStore(filePath).getRun("run-1")?.models[0].modes[0].mediaEvidence)
      .toEqual([{ kind: "image", contentType: "image/png", byteLength: 93, sha256: "a".repeat(64), metadata: { width: 2, height: 2 } }]);
  });

  it("returns interrupted work for resume but excludes terminal runs", () => {
    const runs = [
      run({ id: "queued", stage: "queued" }),
      run({ id: "testing", stage: "testing" }),
      run({ id: "done", stage: "completed" }),
      run({ id: "partial", stage: "partial" }),
      run({ id: "failed", stage: "failed" }),
      run({ id: "cancelled", stage: "cancelled" }),
      run({ id: "timed-out", stage: "timed_out" }),
    ];

    expect(recoverableAdapterRuns(runs).map((item) => item.id)).toEqual(["queued", "testing"]);
  });

  it("lists recent runs with vendor and active filters", () => {
    const { store } = createStore();
    store.upsertRun(run({ id: "older", updatedAt: "2026-08-07T00:00:00.000Z" }));
    store.upsertRun(run({ id: "other", vendorKey: "other-com", updatedAt: "2026-08-07T02:00:00.000Z" }));
    store.upsertRun(run({ id: "newer", stage: "completed", updatedAt: "2026-08-07T03:00:00.000Z" }));

    expect(store.listRuns({ limit: 2 }).map((item) => item.id)).toEqual(["newer", "other"]);
    expect(store.listRuns({ vendorKey: "example-com" }).map((item) => item.id)).toEqual(["newer", "older"]);
    expect(store.listRuns({ activeOnly: true }).map((item) => item.id)).toEqual(["other", "older"]);
  });

  it("marks recoverable work stale when the connection fingerprint changed", () => {
    const { store } = createStore();
    store.upsertRun(run({ stage: "compiling" }));

    store.markStaleIfConnectionChanged("run-1", "different-fingerprint");

    expect(store.getRun("run-1")?.stage).toBe("stale");
  });
});

describe("connectionFingerprint", () => {
  it("normalizes model order but changes when credentials change", () => {
    const left = connectionFingerprint({
      baseUrl: "https://api.example.com/v1/",
      authType: "bearer",
      apiKey: "key-a",
      selectedModelKeys: ["video", "image"],
    });
    const same = connectionFingerprint({
      baseUrl: "https://api.example.com/v1",
      authType: "bearer",
      apiKey: "key-a",
      selectedModelKeys: ["image", "video"],
    });
    const changed = connectionFingerprint({
      baseUrl: "https://api.example.com/v1",
      authType: "bearer",
      apiKey: "key-b",
      selectedModelKeys: ["image", "video"],
    });

    expect(left).toBe(same);
    expect(left).not.toBe(changed);
  });
});
