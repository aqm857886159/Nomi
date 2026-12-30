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
