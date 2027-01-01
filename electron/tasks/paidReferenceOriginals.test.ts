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
import { referencePictureRef } from "../shared/referenceFailure";
import { nomiErrorParams } from "../shared/nomiErrorCodes";
import { runTask } from "../runtime";
import { approvedSend } from "./approvedRunTestUtils";

let world: World;
let leave: () => void;
let projectId: string;
const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const originalAddress = "https://assets.example.com/shot-source.png";

beforeAll(() => {
  const now = new Date().toISOString();
  world = buildWorld({
    rootDir,
    projects: [{ name: "Paid reference fixture" }],
    encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("sk-fixture-only", "apimart", true, now, now) },
  });
  leave = world.activate();
  projectId = (world.projects as readonly { id: string }[])[0].id;
});
afterAll(() => {
  leave?.();
  world?.cleanup();
});

async function save(project: string, name: string, originalUrl: string) {
  return await writeAsset(project, bytes, name, "image/png", { originalUrl }) as { id: string; data: { url: string } };
}

it("sends originals, keeps web addresses as given, and refuses only a local preview with no original", async () => {
  const source = await save(projectId, "shot-source.png", originalAddress);
  const beside = source.data.url.replace(/\.png$/, ".preview.jpg");
  const orphan = source.data.url.replace("shot-source.png", "gone.preview.jpg");
  const webPictures = ["https://example.com/unregistered.png", "https://example.com/product.preview.jpg"];
  const capture = installFetchCapture();
  const admitted = vi.fn();
  const send = (referenceImages: string[]) => runTask(...approvedSend({
    vendor: "apimart",
    request: {
      kind: "image_edit",
      prompt: "Update the sky",
      extras: { projectId, modelKey: "seedream-5-5", referenceImages, activeAssetUrls: referenceImages },
    },
  }, admitted));
  try {
    const failure = await send([webPictures[0], orphan]).catch(error => String(error));
    expect(String(failure)).toContain("NOMI_ERR::asset-invalid");
    expect(nomiErrorParams(String(failure))).toEqual({ ref: referencePictureRef(orphan), name: "gone" });
    expect(admitted).not.toHaveBeenCalled();
    expect(capture.calls).toEqual([]);
    // Two different addresses of one picture would become the same original twice: agree again before paying.
    for (const urls of [[source.data.url, originalAddress], [beside, source.data.url]]) {
      expect(String(await send(urls).then(() => "sent", error => error))).toContain("generation_requote_required");
    }
    expect(admitted).not.toHaveBeenCalled();
    expect(capture.calls).toEqual([]);
    // The local preview goes out as the original beside it; addresses from the web are already originals.
    // Older projects kept the derived file in a .preview folder under the original's own name.
    await send([source.data.url.replace(/([^/]+)\.png$/, ".preview/$1.webp"), ...webPictures]);
    const [order] = capture.calls.filter(call => call.method === "POST" && call.url.includes("/images/generations"));
    expect(order.body).toMatchObject({ image_urls: [originalAddress, ...webPictures] });
  } finally {
    capture.restore();
  }
});
