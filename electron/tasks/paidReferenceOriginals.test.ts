import { afterAll, beforeAll, expect, it, vi } from "vitest";

const rootDir = await vi.hoisted(async () => {
  const { makeTempDir } = await import("../../scripts/_test-temp.mjs");
  return makeTempDir("nomi-paid-reference-");
});
vi.mock("electron", async () => {
  const { electronStub } = await import("../parity/parityElectronMock");
  return electronStub(rootDir);
});
vi.mock("../assets/providerMediaFetch", async original => ({
  ...(await original<typeof import("../assets/providerMediaFetch")>()),
  probeProviderLink: async () => "alive",
}));

import { buildWorld, type World } from "../../tests/world";
import { writeAsset } from "../assets/projectAssetStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { installFetchCapture } from "../parity/generationParityTestUtils";
import { nomiErrorParams } from "../shared/nomiErrorCodes";
import { storedReferenceAssetId } from "../shared/canvas/canvasReferenceUrl";
import { selectCanvasReferencePositions } from "../shared/canvas/referenceApproval";
import { runTask } from "../runtime";
import { approvedSend } from "./approvedRunTestUtils";

let world: World;
let leave: () => void;
let projectId: string;
let otherProjectId: string;
const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const originalAddress = "https://assets.example.com/shot-source.png";
const ambiguousAddress = "https://assets.example.com/ambiguous.png";

beforeAll(() => {
  const now = new Date().toISOString();
  world = buildWorld({
    rootDir,
    projects: [{ name: "Paid reference fixture" }, { name: "Other project fixture" }],
    encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("sk-fixture-only", "apimart", true, now, now) },
  });
  leave = world.activate();
  [projectId, otherProjectId] = (world.projects as readonly { id: string }[]).map(project => project.id);
});
afterAll(() => {
  leave?.();
  world?.cleanup();
});

async function save(project: string, name: string, originalUrl: string) {
  return await writeAsset(project, bytes, name, "image/png", { originalUrl }) as { id: string; data: { url: string } };
}

it("allows registered originals and refuses unregistered, preview, wrong-id and ambiguous inputs before spend", async () => {
  const source = await save(projectId, "shot-source.png", originalAddress);
  const other = await save(otherProjectId, "other.png", "https://assets.example.com/other.png");
  const aliasA = await save(projectId, "alias-a.png", ambiguousAddress);
  await save(projectId, "alias-b.png", ambiguousAddress);
  const capture = installFetchCapture();
  const admitted = vi.fn();
  const send = (referenceImages: string[], claimedIds?: string[]) => runTask(...approvedSend({
    vendor: "apimart",
    request: {
      kind: "image_edit",
      prompt: "Update the sky",
      ...(claimedIds ? { referenceSelection: selectCanvasReferencePositions(
        { referenceImages: claimedIds.map((_, index) => String(index)) },
        item => storedReferenceAssetId(claimedIds[Number(item)]),
      ) } : {}),
      extras: { projectId, modelKey: "seedream-5-5", referenceImages, activeAssetUrls: referenceImages },
    },
  }, admitted));
  try {
    for (const row of [
      { urls: [source.data.url, "https://example.com/unregistered.png"], position: "2" },
      { urls: [source.data.url, "https://example.com/shot-06.thumb.jpg"], position: "2" },
      { urls: [source.data.url], ids: [aliasA.id], position: "1" },
      { urls: [other.data.url], ids: [other.id], position: "1" },
      { urls: [ambiguousAddress], ids: [aliasA.id], position: "1", ambiguous: "true" },
    ]) {
      const failure = await send(row.urls, row.ids).catch(error => String(error));
      expect(String(failure)).toContain("NOMI_ERR::asset-invalid");
      expect(nomiErrorParams(String(failure))).toEqual({
        position: row.position, ...(row.ambiguous ? { ambiguous: row.ambiguous } : {}),
      });
      expect(admitted).not.toHaveBeenCalled();
      expect(capture.calls).toEqual([]);
    }
    // Use the exact URL retained by the provider bridge, then test a legacy snapshot of that same asset.
    await send([source.data.url], [source.id]);
    await send([originalAddress]);
    expect(admitted).toHaveBeenCalledTimes(2);
    const orders = capture.calls.filter(call => call.method === "POST" && call.url.includes("/images/generations"));
    expect(orders).toHaveLength(2);
    for (const order of orders) expect(order.body).toMatchObject({ image_urls: [originalAddress] });
  } finally {
    capture.restore();
  }
});
