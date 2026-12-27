import { fetchVendorWithBaseFallback } from "../vendor/vendorBaseFallback";
import { authorizeSubmitDestination, type SubmitDestinationInput } from "../vendor/vendorOutboundGuard";
import { z } from "zod";
import { METASO_SOURCE } from "../shared/catalog/metasoH3";
import { METASO_TOP_UP_URL } from "../shared/vendorDomains";
import type { VendorSeed } from "./builtinVendorSeeds";
import { assertTransportDeliveryContract, type TransportAbandonDisposition } from "./transportDelivery";
import type { WireIdempotencyShape } from "../shared/generationIdempotencyKey";
import type { HttpOperation, ProfileKind } from "./types";

const balancePath = "/api/minimax/v2/credits/balance";
export const METASO_VENDOR_SEED = {
  key: "metaso", name: "秘塔 AI", baseUrl: "https://metaso.cn",
  authType: "bearer", authHeader: "Authorization", credentialMode: "direct-key",
  assetIngestion: { strategy: "inline-base64", accepts: ["image"] },
  credentialProbe: {
    cost: "free", request: { method: "GET", path: balancePath }, successPath: "balance", source: METASO_SOURCE,
  },
  accountBalance: { userBalancePath: balancePath, topUpUrl: METASO_TOP_UP_URL },
} satisfies VendorSeed;

export const METASO_IMAGE_STATUS = { queued: ["queued"], running: ["running"], succeeded: ["succeeded"], failed: ["failed"] };
export const METASO_VIDEO_STATUS = { ...METASO_IMAGE_STATUS, running: ["processing", "running"], cancelled: ["cancelled"] };

export function metasoTailFrameUrl(contentUrl: string): string {
  const url = new URL(contentUrl);
  if (!url.pathname.endsWith("/content")) throw new Error("Expected a video content URL");
  url.pathname = url.pathname.replace(/\/content$/, "/last-frame");
  return url.href;
}

export type MetasoReadOptions = {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  vendor?: SubmitDestinationInput["vendor"];
};

export async function metasoGet(options: MetasoReadOptions, path: string, query: Record<string, number> = {}) {
  const key = options.apiKey?.trim();
  if (!key) throw new Error("Missing account credential");
  const vendor: SubmitDestinationInput["vendor"] = options.vendor ?? {
    key: METASO_VENDOR_SEED.key,
    baseUrlHint: METASO_VENDOR_SEED.baseUrl,
    authType: METASO_VENDOR_SEED.authType,
    authHeader: METASO_VENDOR_SEED.authHeader,
  };
  const url = new URL(path, vendor.baseUrlHint?.trim() || METASO_VENDOR_SEED.baseUrl);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value));
  const refusal = await authorizeSubmitDestination({ vendor, url: url.href, carriesCredential: true });
  if (refusal) throw new Error(refusal);
  if (url.origin !== METASO_VENDOR_SEED.baseUrl || !url.pathname.startsWith("/api/minimax/")) {
    throw new Error("Invalid API endpoint");
  }
  const send = options.fetchImpl ?? fetchVendorWithBaseFallback;
  const response = await send(url.href, {
    method: "GET", headers: { Authorization: `Bearer ${key}` }, redirect: "error",
    signal: options.signal ?? AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json() as Promise<unknown>;
}

const modelList = z.object({ data: z.array(z.object({ id: z.string().trim().min(1), owned_by: z.string().optional() })) });
export async function fetchMetasoAvailableModels(options: MetasoReadOptions) {
  if (!options.apiKey?.trim()) return { status: "unconfigured" } as const;
  try {
    const { data } = modelList.parse(await metasoGet(options, "/api/minimax/v1/models"));
    return { status: "ok", models: data } as const;
  } catch {
    return { status: "fetch-failed" } as const;
  }
}

export function metasoMappings(modelKey: string, tasks: readonly ProfileKind[], operation: {
  endpoint: string;
  transform: string;
  body: Record<string, unknown>;
  query: HttpOperation;
  statusMapping: Record<string, string[]>;
  abandon: TransportAbandonDisposition;
  idempotencyShape?: WireIdempotencyShape;
}) {
  const { endpoint, transform, body, idempotencyShape, ...poll } = operation;
  const create: HttpOperation = {
    method: "POST", path: "/api/minimax/v2/" + endpoint, headers: { "Content-Type": "application/json" },
    idempotency: { header: "Idempotency-Key", ...(idempotencyShape ? { shape: idempotencyShape } : {}) }, body, request_transform: transform,
    response_mapping: { task_id: "task_id" }, provider_meta_mapping: { task_id: "task_id" },
  };
  return tasks.map(taskKind => {
    const id = `seed-metaso-${modelKey.toLowerCase()}-${taskKind}`;
    const mapping = { id, taskKind, name: `${modelKey} · ${taskKind}`, delivery: "asynchronous" as const, create, ...poll };
    assertTransportDeliveryContract(id, mapping);
    return mapping;
  });
}
