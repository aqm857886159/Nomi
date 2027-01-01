import { LOCAL_TEXT_VENDOR_KEY } from "../localRuntime/localTextVendorSeed";
import { logWarn } from "../logging/logger";
import type { CatalogConnectionStatus } from "../shared/contracts/modelAccessCapabilities";
import { isExternalConnectionVendor, probeExternalConnection, type ExternalConnectionProbeResult } from "./connectionChecks";
import type { Model, Vendor } from "./types";
import { normalizedConnectionScope } from "./vendorValidationInvalidation";

type Observation = {
  status: ExternalConnectionProbeResult["status"];
  models?: ReadonlySet<string>;
  complete?: boolean;
};

type Connection = {
  scope: string;
  generation: object;
  observation?: Observation;
  pending?: Promise<void>;
};

let connections = new Map<string, Connection>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      logWarn("catalog", "external-connection-listener-failed", undefined, error);
    }
  }
}

function currentConnection(vendor: Vendor): Connection | undefined {
  const entry = connections.get(vendor.key);
  return vendor.enabled && entry?.scope === normalizedConnectionScope(vendor) ? entry : undefined;
}

function connectionStatus(entry?: Connection): CatalogConnectionStatus {
  return entry?.observation?.status ?? (entry?.pending ? "checking" : "unknown");
}

export function readExternalConnection(
  vendor: Vendor,
  model?: Pick<Model, "modelKey" | "modelAlias">,
): CatalogConnectionStatus {
  const entry = currentConnection(vendor);
  const status = connectionStatus(entry);
  if (status !== "ready" || vendor.key !== LOCAL_TEXT_VENDOR_KEY || !model) return status;
  const observation = entry?.observation;
  const id = (model.modelAlias || model.modelKey).trim();
  if (observation?.models?.has(id)) return "ready";
  return observation?.complete ? "unreachable" : "unknown";
}

export function externalConnectionGeneration(vendor: Vendor): object | undefined {
  return currentConnection(vendor)?.generation;
}

export function onExternalConnectionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Install the catalog's current enabled identities without probing any of them. */
export function syncExternalConnections(vendors: readonly Vendor[]): void {
  const next = new Map<string, Connection>();
  for (const vendor of vendors) {
    if (!vendor.enabled || !isExternalConnectionVendor(vendor)) continue;
    const entry = currentConnection(vendor);
    next.set(vendor.key, entry ?? { scope: normalizedConnectionScope(vendor), generation: {} });
  }
  const changed = [...connections].some(([key, entry]) => entry !== next.get(key) && connectionStatus(entry) !== "unknown");
  connections = next;
  if (changed) notify();
}

function applyObservation(entry: Connection, vendorKey: string, result: ExternalConnectionProbeResult): void {
  const priorStatus = connectionStatus(entry);
  const previous = entry.observation;
  const next: Observation = result.status === "ready" && vendorKey === LOCAL_TEXT_VENDOR_KEY
    ? { status: result.status, models: new Set(result.models), complete: result.complete === true }
    : { status: result.status };
  const lostModel = previous?.models && [...previous.models].some(id => !next.models?.has(id));
  const changedModels = lostModel || previous?.models?.size !== next.models?.size || previous?.complete !== next.complete;
  if (previous && ((previous.status === "ready") !== (next.status === "ready") || lostModel)) entry.generation = {};
  entry.observation = next;
  entry.pending = undefined;
  if (priorStatus !== next.status || changedModels) notify();
}

function trackObservation(
  vendorKey: string,
  entry: Connection,
  observation: Promise<ExternalConnectionProbeResult>,
): Promise<void> {
  const wasUnknown = !entry.pending && !entry.observation;
  const pending = observation.catch((): ExternalConnectionProbeResult => ({ status: "unknown" })).then((result) => {
    if (connections.get(vendorKey) === entry && entry.pending === pending) applyObservation(entry, vendorKey, result);
  });
  entry.pending = pending;
  if (wasUnknown) notify();
  return pending;
}

/** Reuse a settings request started for this exact registered configuration. */
export function observeExternalConnectionProbe(vendor: Vendor, observation: Promise<ExternalConnectionProbeResult>): Promise<void> {
  const entry = currentConnection(vendor);
  return entry ? trackObservation(vendor.key, entry, observation) : Promise.resolve();
}

/** Only an explicit request can probe, and only the registered configuration can accept its result. */
export function refreshExternalConnection(vendor: Vendor): Promise<void> {
  const entry = currentConnection(vendor);
  if (!entry) return Promise.resolve();
  if (entry.pending) return entry.pending;
  const snapshot = { ...vendor };
  const observation = Promise.resolve().then((): Promise<ExternalConnectionProbeResult> | ExternalConnectionProbeResult => {
    if (connections.get(snapshot.key) !== entry || entry.pending !== pending) return { status: "unknown" };
    return probeExternalConnection(snapshot);
  });
  const pending = trackObservation(snapshot.key, entry, observation);
  return pending;
}
