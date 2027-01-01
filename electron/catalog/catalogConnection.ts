import { antigravityConnectionGeneration, antigravityConnectionReady, readAntigravityConnectionEvidence } from "../ai/antigravityConnection";
import { desktopT } from "../desktopStrings";
import { ANTIGRAVITY_VENDOR_KEY } from "../shared/antigravity";
import type { CatalogConnectionStatus } from "../shared/contracts/modelAccessCapabilities";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { builtinVendorSeed } from "./builtinVendorSeeds";
import { isExternalConnectionVendor } from "./connectionChecks";
import { getDreaminaConnectionGeneration, readDreaminaConnection } from "./dreaminaLoginIpc";
import { DREAMINA_VENDOR_SEED } from "./dreaminaVendor";
import { externalConnectionGeneration, readExternalConnection } from "./externalConnectionEvidence";
import { LOCAL_SPEECH_VENDOR_SEED } from "./localSpeech";
import { credentialFormatValid } from "./secrets";
import type { Model, Vendor } from "./types";
import { VOLCENGINE_SPEECH_VENDOR_SEED } from "./volcengineVendor";

type Selection = Pick<Model, "modelKey" | "modelAlias">;

/** The HTTP authentication scheme alone cannot tell whether a saved credential is needed. */
export function usesStoredCredential(vendor: Vendor): boolean {
  return vendor.authType !== "none" || vendor.key === VOLCENGINE_SPEECH_VENDOR_SEED.key;
}

/** Pure read. Undefined means this service has no additional connection prerequisite. */
export function catalogConnectionStatus(
  vendor: Vendor, model?: Selection, credentialReady: () => boolean = () => vendor.hasApiKey === true,
): CatalogConnectionStatus | undefined {
  if (vendor.key === DREAMINA_VENDOR_SEED.key) return readDreaminaConnection();
  if (isExternalConnectionVendor(vendor)) return readExternalConnection(vendor, model);
  if (vendor.key === ANTIGRAVITY_VENDOR_KEY) {
    if (model) {
      const eligible = antigravityConnectionReady(model);
      return eligible === undefined ? "unknown" : eligible ? "ready" : "unreachable";
    }
    const evidence = readAntigravityConnectionEvidence();
    if (!evidence) return "unknown";
    return evidence.state === "reachable" && evidence.checks.some(check => check.state === "passed" && check.version === evidence.version)
      ? "ready" : "unreachable";
  }
  if (vendor.key === VOLCENGINE_SPEECH_VENDOR_SEED.key) return credentialReady() ? "ready" : "unreachable";
  if (vendor.key === LOCAL_SPEECH_VENDOR_SEED.key) return undefined;
  // A newly added no-key builtin must declare its prerequisite before it can become selectable.
  return builtinVendorSeed(vendor.key)?.authType === "none" ? "unknown" : undefined;
}

export const connectionPermitsUse = (status: CatalogConnectionStatus | undefined) => status === undefined || status === "ready";

function generation(vendor: Vendor): number | object | undefined {
  if (vendor.key === ANTIGRAVITY_VENDOR_KEY) return antigravityConnectionGeneration();
  return vendor.key === DREAMINA_VENDOR_SEED.key ? getDreaminaConnectionGeneration() : externalConnectionGeneration(vendor);
}

export function connectionRequired(vendor: Vendor): never {
  throw new PreSendError("model-config", desktopT("catalog.connectionRequired", { vendorName: vendor.name }), { subject: vendor.name });
}

export function assertModelConnection(vendor: Vendor, model?: Selection, apiKey?: string): void {
  const status = catalogConnectionStatus(vendor, model, () => credentialFormatValid(vendor.key, apiKey ?? ""));
  if (!connectionPermitsUse(status)) connectionRequired(vendor);
}

/** Bind before waiting. A newer successful check cannot authorize a submission from an older connection. */
export function bindModelConnection(vendor: Vendor, model: Selection, apiKey?: string): () => void {
  const epoch = generation(vendor);
  return () => {
    if (epoch !== generation(vendor)) connectionRequired(vendor);
    assertModelConnection(vendor, model, apiKey);
  };
}
