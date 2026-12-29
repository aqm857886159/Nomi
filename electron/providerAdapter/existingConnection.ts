import { redactDeep } from '../shared/redaction/redactKernel';
import type { ExistingConnectionErrorCode, ModelListFailureKind } from "../shared/observability/errorTaxonomy";
import { createCatalogAvailability } from "../catalog/catalogModelAvailability";
import type { ApiKeyRecord } from "../catalog/secrets";
import type {
  AiSdkProviderKind,
  BillingModelKind,
  CatalogState,
  Model,
  Vendor,
} from "../catalog/types";
import type { ModelListResult } from "../ai/onboarding/modelListProbe";
import type { VendorAuthSpec } from "../ai/requestPipeline";
import { vendorAuthSpec } from "../catalog/vendorAuthSpec";
import { modelListErrorRedactor, publicModelListUrl } from "../ai/onboarding/modelListSafety";
import type { CertificationContractBinding } from "../integrationCertification/types";
import { connectionFingerprint } from "./store";
import type { ProviderAdapterRun } from "./types";
import type { VendorAuthType } from "../shared/catalog/vendorAuth";
import { derivePublishedExecution } from "../shared/modelPublication";
import { isTerminalAdapterRunStage } from "../shared/contracts/providerAdapterContract";


export type ExistingConnectionModel = {
  modelKey: string;
  labelZh?: string;
  kind: BillingModelKind;
};

type ExistingConnectionSummary = {
  vendorKey: string;
  vendorName: string;
  baseUrl: string;
  existingModels: Array<Pick<Model, "modelKey" | "labelZh" | "kind">>;
};

/**
 * Deliberately includes the catalog vendor key. A saved connection may have a
 * user-assigned key that cannot be re-derived from its host; the adapter must
 * append models to that exact identity instead of creating a second provider.
 * This type stays in Electron main and is never exposed through preload.
 */
export type ExistingConnectionAdapterStartInput = {
  vendorKey: string;
  vendorName: string;
  baseUrl: string;
  apiKey: string;
  authType: VendorAuthType;
  providerKind: AiSdkProviderKind;
  authHeader?: string;
  authQueryParam?: string;
  headers?: Record<string, string>;
  proxyUrl?: string;
  models: ExistingConnectionModel[];
  certification: CertificationContractBinding;
};

type PublicProviderAdapterRun = Omit<ProviderAdapterRun, "connectionFingerprint">;

type PublicFailure = {
  ok: false;
  code: ExistingConnectionErrorCode;
  error: string;
  status?: number;
  failureKind?: ModelListFailureKind;
  connection?: ExistingConnectionSummary;
};

type ExistingConnectionListResult =
  | { ok: true; connection: ExistingConnectionSummary; models: string[]; partial?: boolean }
  | PublicFailure;

export type ExistingConnectionStartResult =
  | { ok: true; run: PublicProviderAdapterRun }
  | PublicFailure;

type ResolvedConnection = {
  summary: ExistingConnectionSummary;
  baseUrl: string;
  vendor: Vendor;
  apiKey: string;
  headers?: Record<string, string>;
};

export type ExistingConnectionActionsDependencies = {
  readCatalog: () => CatalogState;
  decryptApiKey: (record: ApiKeyRecord | undefined) => string;
  fetchModels: (input: {
    providerKind: AiSdkProviderKind;
    baseUrl: string;
    apiKey: string;
    /**
     * 这条已保存连接的**整份**鉴权说法（含 `authScheme`）。2026-09-21 之前这里是
     * `authType` / `authHeader` / `authQueryParam` 三个散字段，方案词在契约上根本没有位置：
     * 于是 Higgsfield 那把 key 生成能跑、列模型 401。字段一起走，别再拆开。
     */
    auth: VendorAuthSpec;
    headers: Record<string, string>;
    proxyUrl?: string;
    signal: AbortSignal;
  }) => Promise<ModelListResult>;
  startAdapter: (
    input: ExistingConnectionAdapterStartInput,
  ) => Promise<ProviderAdapterRun>;
  getAdapterRun: (runId: string) => ProviderAdapterRun | undefined;
  getCertificationSourceVendorKey?: (runId: string) => string | undefined;
  listTimeoutMs?: number;
};

export type ExistingConnectionActions = {
  listModels: (input: { vendorKey: string }) => Promise<ExistingConnectionListResult>;
  start: (input: {
    vendorKey: string;
    models: ExistingConnectionModel[];
    certification: CertificationContractBinding;
  }) => Promise<ExistingConnectionStartResult>;
  retry: (input: { runId: string; modelKey?: string; certification: CertificationContractBinding }) => Promise<ExistingConnectionStartResult>;
};


function providerKind(value: Vendor["providerKind"]): AiSdkProviderKind {
  return value === "anthropic" || value === "openai-responses" ? value : "openai-compatible";
}

function extraHeaders(vendor: Vendor): Record<string, string> | undefined {
  const meta = vendor.meta && typeof vendor.meta === "object" && !Array.isArray(vendor.meta)
    ? vendor.meta as Record<string, unknown>
    : {};
  const raw = meta.extraHeaders;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const clean = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .map(([key, value]) => [key.trim(), String(value ?? "").trim()] as const)
      .filter(([key, value]) => key && value),
  );
  return Object.keys(clean).length ? clean : undefined;
}

function publicRun(run: ProviderAdapterRun, credential: string): PublicProviderAdapterRun {
  const projected = structuredClone(run) as Partial<ProviderAdapterRun>;
  delete projected.connectionFingerprint;
  return redactDeep(projected as PublicProviderAdapterRun, [credential], "[REDACTED]");
}

function resolveConnection(
  rawVendorKey: string,
  dependencies: Pick<ExistingConnectionActionsDependencies, "readCatalog" | "decryptApiKey">,
  state = dependencies.readCatalog(),
): ResolvedConnection | PublicFailure {
  const vendorKey = String(rawVendorKey || "").trim();
  const vendor = state.vendors.find((candidate) => candidate.key === vendorKey);
  if (!vendor) {
    return { ok: false, code: "CONNECTION_NOT_FOUND", error: "Saved connection was not found" };
  }
  const baseUrl = String(vendor.baseUrlHint || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(baseUrl)) {
    return { ok: false, code: "BASE_URL_MISSING", error: "Saved connection has no usable API address" };
  }
  const models = state.models
    .filter((candidate) => {
      if (candidate.vendorKey !== vendorKey || candidate.enabled !== true) return false;
      const adapter = candidate.meta && typeof candidate.meta === "object" && !Array.isArray(candidate.meta)
        ? candidate.meta as Record<string, unknown>
        : {};
      const adapterMeta = adapter.adapter;
      const adapterState = adapterMeta && typeof adapterMeta === "object" && !Array.isArray(adapterMeta)
        ? (adapterMeta as Record<string, unknown>).state
        : undefined;
      return adapterState === "verified"
        && derivePublishedExecution(candidate, { mappings: state.mappings }).published;
    })
    .map(({ modelKey, labelZh, kind }) => ({ modelKey, labelZh, kind }));
  const summary: ExistingConnectionSummary = {
    vendorKey,
    vendorName: vendor.name || vendorKey,
    baseUrl: publicModelListUrl(baseUrl),
    existingModels: models,
  };
  const authType = vendor.authType || "bearer";
  const apiKey = authType === "none"
    ? ""
    : dependencies.decryptApiKey(state.apiKeysByVendor[vendorKey]);
  if (authType !== "none" && !apiKey) {
    return {
      ok: false,
      code: "CREDENTIAL_MISSING",
      error: "The saved connection credential is missing; edit the connection and save it again",
      connection: summary,
    };
  }
  return {
    summary,
    baseUrl,
    vendor,
    apiKey,
    headers: extraHeaders(vendor),
  };
}

function selectedCertificationModels(
  rawModels: readonly ExistingConnectionModel[],
  connection: ExistingConnectionSummary,
): ExistingConnectionModel[] {
  const persisted = new Map(connection.existingModels.map((model) => [model.modelKey, model]));
  const seen = new Set<string>();
  const selected: ExistingConnectionModel[] = [];
  for (const raw of rawModels) {
    const modelKey = String(raw?.modelKey || "").trim();
    if (!modelKey || seen.has(modelKey)) continue;
    seen.add(modelKey);
    const existing = persisted.get(modelKey);
    const kind = existing?.kind || raw?.kind;
    if (kind !== "text" && kind !== "image" && kind !== "video" && kind !== "audio" && kind !== "model3d") continue;
    const labelZh = String(existing?.labelZh || raw?.labelZh || "").trim();
    selected.push({ modelKey, ...(labelZh ? { labelZh } : {}), kind });
  }
  return selected;
}

// 重试按型号编译整张说明卡。取消时个别格式检查可能完成了，但候选尚未发布。
// 只有原连接上仍能用、用途相同且整项通过的型号才从批量计划中移除。
function batchRetryKeys(
  run: ProviderAdapterRun,
  connection: ResolvedConnection,
  state: CatalogState,
): string[] {
  const fingerprint = connectionFingerprint({
    baseUrl: connection.baseUrl,
    authType: connection.vendor.authType || "bearer",
    apiKey: connection.apiKey,
    selectedModelKeys: run.selectedModelKeys,
    headers: connection.headers,
    proxyUrl: connection.vendor.network?.proxyUrl,
  });
  if (fingerprint !== run.connectionFingerprint) return run.selectedModelKeys;

  const vendorKey = connection.vendor.key;
  // 只复用 resolveConnection 刚从同一份目录读出的这家凭据，不再解密一次。
  const availability = createCatalogAvailability(state, (record) =>
    record === state.apiKeysByVendor[vendorKey] && connection.apiKey ? "ok" : "missing");
  const active = new Map(state.models.filter((model) => model.vendorKey === vendorKey)
    .map((model) => [model.modelKey, model]));
  const passed = new Set<string>();
  for (const result of run.models) {
    const current = active.get(result.modelKey);
    if (!current || current.kind !== result.kind || !result.modes.length || !availability.of(current).usable) continue;
    const { publishedModes } = derivePublishedExecution(current, { mappings: state.mappings });
    if (result.modes.length === publishedModes.length
      && result.modes.every((mode) => mode.state === "verified" && publishedModes.includes(mode.taskKind))) {
      passed.add(result.modelKey);
    }
  }
  return run.selectedModelKeys.filter((key) => !passed.has(key));
}

function persistedRetryModels(
  run: ProviderAdapterRun,
  connection: ExistingConnectionSummary,
  selectedModelKeys: readonly string[],
): ExistingConnectionModel[] | null {
  const runModels = new Map(run.models.map((model) => [model.modelKey, model]));
  const catalogModels = new Map(connection.existingModels.map((model) => [model.modelKey, model]));
  const seen = new Set<string>();
  const models: ExistingConnectionModel[] = [];
  for (const rawModelKey of selectedModelKeys) {
    const modelKey = String(rawModelKey || "").trim();
    if (!modelKey || seen.has(modelKey) || !run.selectedModelKeys.includes(modelKey)) continue;
    seen.add(modelKey);
    const persisted = runModels.get(modelKey);
    const catalog = catalogModels.get(modelKey);
    const kind = persisted?.kind ?? catalog?.kind;
    if (kind !== "text" && kind !== "image" && kind !== "video" && kind !== "audio" && kind !== "model3d") {
      return null;
    }
    const labelZh = String(persisted?.labelZh || catalog?.labelZh || "").trim();
    models.push({ modelKey, ...(labelZh ? { labelZh } : {}), kind });
  }
  return models.length > 0 ? models : null;
}

async function startResolvedConnection(
  dependencies: ExistingConnectionActionsDependencies,
  connection: ResolvedConnection,
  models: ExistingConnectionModel[],
  certification: CertificationContractBinding,
): Promise<ExistingConnectionStartResult> {
  try {
    const run = await dependencies.startAdapter({
      vendorKey: connection.summary.vendorKey,
      vendorName: connection.summary.vendorName,
      baseUrl: connection.baseUrl,
      apiKey: connection.apiKey,
      authType: connection.vendor.authType || "bearer",
      providerKind: providerKind(connection.vendor.providerKind),
      ...(connection.vendor.authHeader ? { authHeader: connection.vendor.authHeader } : {}),
      ...(connection.vendor.authQueryParam ? { authQueryParam: connection.vendor.authQueryParam } : {}),
      ...(connection.headers ? { headers: connection.headers } : {}),
      ...(connection.vendor.network?.proxyUrl ? { proxyUrl: connection.vendor.network.proxyUrl } : {}),
      models,
      certification,
    });
    return { ok: true, run: publicRun(run, connection.apiKey) };
  } catch (error) {
    return {
      ok: false,
      code: "START_FAILED",
      error: redactDeep(error instanceof Error ? error.message : String(error), [connection.apiKey], "[REDACTED]"),
      connection: connection.summary,
    };
  }
}

export function createExistingConnectionActions(
  dependencies: ExistingConnectionActionsDependencies,
): ExistingConnectionActions {
  return {
    async listModels({ vendorKey }) {
      const connection = resolveConnection(vendorKey, dependencies);
      if ("ok" in connection) return connection;
      const redact = modelListErrorRedactor(connection.baseUrl, { ...connection.headers, "saved-api-key": connection.apiKey });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), dependencies.listTimeoutMs ?? 12_000);
      try {
        const listed = await dependencies.fetchModels({
          providerKind: providerKind(connection.vendor.providerKind),
          baseUrl: connection.baseUrl,
          apiKey: connection.apiKey,
          auth: vendorAuthSpec(connection.vendor),
          headers: connection.headers || {},
          ...(connection.vendor.network?.proxyUrl ? { proxyUrl: connection.vendor.network.proxyUrl } : {}),
          signal: controller.signal,
        });
        if (!listed.ok) {
          return {
            ok: false,
            code: "MODEL_LIST_UNAVAILABLE",
            error: redact(listed.error),
            ...(listed.status !== undefined ? { status: listed.status } : {}),
            ...(listed.failureKind ? { failureKind: listed.failureKind } : {}),
            connection: connection.summary,
          };
        }
        return { ok: true, connection: connection.summary, models: [...new Set(listed.models)], ...(listed.partial ? { partial: true } : {}) };
      } catch (error) {
        return {
          ok: false,
          code: "MODEL_LIST_UNAVAILABLE",
          error: redact(error instanceof Error ? error.message : String(error)),
          failureKind: "network",
          connection: connection.summary,
        };
      } finally {
        clearTimeout(timeout);
      }
    },

    async start({ vendorKey, models, certification }) {
      const connection = resolveConnection(vendorKey, dependencies);
      if ("ok" in connection) return connection;
      const selected = selectedCertificationModels(Array.isArray(models) ? models : [], connection.summary);
      if (selected.length === 0) {
        return {
          ok: false,
          code: "NO_MODELS_SELECTED",
          error: "Select at least one model to certify",
          connection: connection.summary,
        };
      }
      return startResolvedConnection(dependencies, connection, selected, certification);
    },

    async retry({ runId, modelKey, certification }) {
      const previous = dependencies.getAdapterRun(String(runId || "").trim());
      if (!previous) {
        return {
          ok: false,
          code: "RUN_NOT_FOUND",
          error: "The saved verification task was not found",
        };
      }
      if (!isTerminalAdapterRunStage(previous.stage)) {
        return {
          ok: false,
          code: "RUN_ACTIVE",
          error: "This verification task is still running and cannot be retried yet",
        };
      }
      const sourceVendorKey = previous.lineageRootVendorKey
        || dependencies.getCertificationSourceVendorKey?.(previous.id)
        || previous.vendorKey;
      const state = dependencies.readCatalog();
      const connection = resolveConnection(sourceVendorKey, dependencies, state);
      if ("ok" in connection) return connection;
      const requestedModelKey = String(modelKey || "").trim() || undefined;
      const keys = requestedModelKey ? [requestedModelKey] : batchRetryKeys(previous, connection, state);
      const models = persistedRetryModels(previous, connection.summary, keys);
      if (!models) {
        return {
          ok: false,
          code: "RUN_MODELS_MISSING",
          error: "The saved verification task has no usable model definitions",
          connection: connection.summary,
        };
      }
      return startResolvedConnection(dependencies, connection, models, certification);
    },
  };
}
