import { describe, expect, it } from "vitest";

import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { placeRunReferences } from "./apimartGenerationProjection";
import { providerReferenceValueValidator } from "./generationProviderReferenceValue";

const archetype = getArchetypeById("seedance-2.5-apimart")!;
const firstlast = archetype.modes.find((mode) => mode.id === "firstlast")!;

describe("首尾帧方式收到首帧加一张普通参考图", () => {
  it("发之前就拒，说清第几个放不下、这个方式收什么、换哪个方式发", () => {
    const references = (["first_frame", "reference"] as const).map((role) => ({ assetId: role, contentHash: "0".repeat(64), version: 1, kind: "image" as const, role }));
    const referenceUrls = Object.fromEntries(references.map((ref) => [spendReferenceKey(ref), `https://cdn.example/${ref.role}.png`]));
    expect(() => placeRunReferences(
      { modelId: "doubao-seedance-2.5", mode: "image_to_video", modeId: "firstlast", prompt: "p", parameters: {}, references, referenceUrls } as never,
      { image_with_roles: "{{request.params.image_with_roles}}" }, firstlast, null, providerReferenceValueValidator(), archetype,
    )).toThrow(/首尾帧.*首帧.*尾帧.*第 2 个放不下.*（omni）.*reference/);
  });
});

it("requires a resolved URL for the approved asset instead of counting an explicit parameter", () => {
  const reference = { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const, role: "reference" as const };
  const omni = archetype.modes.find(mode => mode.id === "omni")!;
  expect(() => placeRunReferences(
    {
      moduleId: "generation.single-shot", providerId: "apimart", modelId: "doubao-seedance-2.5",
      mode: "image_to_video", modeId: "omni", prompt: "p", contractHash: "fixture-contract", idempotencyKey: "fixture-submit",
      parameters: { image_urls: ["https://cdn.example/unbound-preview.png"] }, references: [reference],
    },
    { image_urls: "{{request.params.image_urls}}" }, omni, null, providerReferenceValueValidator(), archetype,
  )).toThrow("Approved reference URL is unavailable");
});

it("asks for a fresh confirmation when a sealed request lists the same reference twice", () => {
  const reference = { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const, role: "reference" as const };
  expect(() => placeRunReferences(
    { modelId: "doubao-seedance-2.5", mode: "image_to_video", modeId: "omni", prompt: "p", parameters: {}, references: [reference, { ...reference }],
      referenceUrls: { [spendReferenceKey(reference)]: "https://cdn.example/one.png" } } as never,
    { image_urls: "{{request.params.image_urls}}" }, archetype.modes.find(mode => mode.id === "omni")!, null, providerReferenceValueValidator(), archetype,
  )).toThrow(/^generation_requote_required$/);
});
