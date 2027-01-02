import { redactDeep } from '../shared/redaction/redactKernel';
import type { ExistingConnectionErrorCode, ModelListFailureKind } from "../shared/observability/errorTaxonomy";
import { candidateModelPredecessors, canSwitchRetryModel, retryModelSources } from "../catalog/stagedVendorIdentity";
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
import { extractVendorExtraHeaders } from "../catalog/vendorExtraHeaders";
import { vendorAuthSpec } from "../catalog/vendorAuthSpec";
import { modelListErrorRedactor, publicModelListUrl } from "../ai/onboarding/modelListSafety";
import type { CertificationContractBinding } from "../integrationCertification/types";
import { connectionFingerprint } from "./store";
import type { ProviderAdapterRun } from "./types";
import type { VendorAuthType } from "../shared/catalog/vendorAuth";
import { derivePublishedExecution } from "../shared/modelPublication";
import { isTerminalAdapterRunStage } from "../shared/contracts/providerAdapterContract";
import { sameConnectionBaseUrl } from "../shared/builtinVendorIdentity";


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
  modeRetry?: ProviderAdapterRun["modeRetry"];
  certification: CertificationContractBinding;
};

type PublicProviderAdapterRun = Omit<ProviderAdapterRun, "connectionFingerprint" | "modeRetry">;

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

function publicRun(run: ProviderAdapterRun, credential: string): PublicProviderAdapterRun {
  const projected = structuredClone(run) as Partial<ProviderAdapterRun>;
  delete projected.connectionFingerprint;
  delete projected.modeRetry;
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
    headers: extractVendorExtraHeaders(vendor),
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

type RetryPlan = { keys: readonly string[]; modeRetry?: ProviderAdapterRun["modeRetry"] };

// 单型号和整批共用一份计划。只复用同一连接上仍在发布的通过项。
function planRetry(
  run: ProviderAdapterRun,
  connection: ResolvedConnection,
  state: CatalogState,
  selected: readonly string[],
): RetryPlan | null {
  // 发布过整个型号后，即使后来改连接或停用，也不能借重试重新启用它。
  // 取消发生在发布前时没有 activeRevision，仍要按下面的目录证据判断。
  const passed = new Set(run.activeRevision ? run.models
    .filter((model) => model.modes.length && model.modes.every((mode) => mode.state === "verified"))
    .map((model) => model.modelKey) : []);
  const pendingKeys = () => selected.filter((key) => !passed.has(key));
  const protectedModels = run.activeRevision ? run.models.filter((model) =>
    selected.includes(model.modelKey) && model.modes.some((mode) => mode.state === "verified")
      && model.modes.some((mode) => mode.state !== "verified")) : [];
  const fingerprint = connectionFingerprint({
    baseUrl: connection.baseUrl,
    authType: connection.vendor.authType || "bearer",
    apiKey: connection.apiKey,
    selectedModelKeys: run.selectedModelKeys,
    headers: connection.headers,
    proxyUrl: connection.vendor.network?.proxyUrl,
  });
  if (fingerprint !== run.connectionFingerprint) return protectedModels.length ? null : { keys: pendingKeys() };

  const vendorKey = connection.vendor.key;
  // 只复用 resolveConnection 刚从同一份目录读出的这家凭据，不再解密一次。
  const availability = createCatalogAvailability(state, (record) =>
    record === state.apiKeysByVendor[vendorKey] && connection.apiKey ? "ok" : "missing");
  const active = new Map(state.models.filter((model) => model.vendorKey === vendorKey)
    .map((model) => [model.modelKey, model]));
  const partial: string[] = [];
  for (const result of run.models) {
    if (!selected.includes(result.modelKey) || passed.has(result.modelKey)) continue;
    const current = active.get(result.modelKey);
    if (!current || current.kind !== result.kind || !availability.of(current).usable) continue;
    const { publishedModes } = derivePublishedExecution(current, { mappings: state.mappings });
    const verified = new Set(result.modes.filter((mode) => mode.state === "verified").map((mode) => mode.taskKind));
    if (!verified.size || verified.size !== publishedModes.length || !publishedModes.every((kind) => verified.has(kind))) continue;
    if (verified.size === result.modes.length) {
      passed.add(result.modelKey);
    } else {
      const adapter = (current.meta as { adapter?: { activeRevision?: string; runId?: string } } | undefined)?.adapter;
      if (run.activeRevision && adapter?.activeRevision === run.activeRevision && adapter.runId === run.id) partial.push(result.modelKey);
    }
  }
  if (protectedModels.some((model) => !partial.includes(model.modelKey))) return null;
  return {
    keys: pendingKeys(),
    ...(partial.length ? { modeRetry: { runId: run.id, modelKeys: partial } } : {}),
  };
}

// 整卡失败的型号可能仍在另一行正常使用。拿实际会被替换的行和旧单比，不能借用同批通过项的设置。
function guardRetryModels(
  run: ProviderAdapterRun,
  state: CatalogState,
  connection: ResolvedConnection,
  dependencies: ExistingConnectionActionsDependencies,
  plan: RetryPlan,
): RetryPlan | null {
  const keys = plan.keys.filter((key) => !plan.modeRetry?.modelKeys.includes(key) &&
    !run.models.find((model) => model.modelKey === key)?.modes.some((mode) => mode.state === "verified"));
  if (!keys.length) return plan;
  const previous = candidateModelPredecessors(state.vendors.find((vendor) => vendor.key === run.vendorKey)?.meta);
  const current = retryModelSources(state, connection.vendor.key, keys);
  for (const key of keys) {
    const source = current[key];
    if (previous[key] && source?.vendorKey !== previous[key].vendorKey) return null;
    if (!source) continue;
    if (!canSwitchRetryModel(state, key, previous[key] ?? source, connection.vendor)) return null;
    if (source.vendorKey !== connection.vendor.key) {
      const other = resolveConnection(source.vendorKey, dependencies, state);
      if ("ok" in other || other.apiKey !== connection.apiKey || !sameConnectionBaseUrl(other.baseUrl, connection.baseUrl)) return null;
    }
  }
  // A whole-model retry has no previous passing modes, but still switches a live row.
  return plan.modeRetry || !Object.keys(current).length ? plan :
    { ...plan, modeRetry: { runId: run.id, modelKeys: [] } };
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
  modeRetry?: ProviderAdapterRun["modeRetry"],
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
      ...(modeRetry ? { modeRetry } : {}),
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
      const requested = String(modelKey || "").trim();
      const selected = requested ? [requested] : previous.selectedModelKeys;
      // 子单里的 activeRevision 只说明至少一个型号发布。其余型号继续使用各自上次发布的证据。
      const inherited = previous.modeRetry;
      const groups = new Map<string, string[]>();
      for (const key of selected) {
        const published = previous.activeRevision && previous.models.some((model) =>
          model.modelKey === key && model.modes.some((mode) => mode.state === "verified"));
        const sourceId = inherited?.modelKeys.includes(key) && !published ? inherited.runId : previous.id;
        const group = groups.get(sourceId) ?? [];
        group.push(key);
        groups.set(sourceId, group);
      }
      const conflict: PublicFailure = {
        ok: false, code: "RUN_MODELS_MISSING",
        error: "The published model or its connection changed. Select the current model again.",
      };
      const state = dependencies.readCatalog();
      let retry: (RetryPlan & { connection: ResolvedConnection }) | undefined;
      for (const [sourceId, selectedKeys] of groups) {
        const fromOriginal = sourceId !== previous.id;
        const source = fromOriginal ? dependencies.getAdapterRun(sourceId) : previous;
        if (!source || (fromOriginal && !source.activeRevision)) {
          return { ok: false, code: "RUN_NOT_FOUND", error: "The original adapter publication was not found" };
        }
        const usesPublication = source.activeRevision && source.models.some((model) =>
          selectedKeys.includes(model.modelKey) && model.modes.some((mode) => mode.state === "verified"));
        const saved = candidateModelPredecessors(state.vendors.find((vendor) => vendor.key === source.vendorKey)?.meta);
        const vendorKey = usesPublication ? source.vendorKey : (selectedKeys.length === 1 && saved[selectedKeys[0]]?.vendorKey)
          || source.lineageRootVendorKey
          || dependencies.getCertificationSourceVendorKey?.(source.id)
          || source.vendorKey;
        const connection = resolveConnection(vendorKey, dependencies, state);
        if ("ok" in connection) return connection;
        const initial = selectedKeys.every((key) => previous.selectedModelKeys.includes(key) && source.selectedModelKeys.includes(key))
          ? planRetry(source, connection, state, selectedKeys)
          : null;
        const plan = initial && guardRetryModels(source, state, connection, dependencies, initial);
        // 同一批只有一份连接及修订引用。不能把丢失证据的局部修复扩大成整卡编译。
        if (!plan) return { ...conflict, connection: connection.summary };
        const protectedKeys = fromOriginal ? selectedKeys : plan.keys.filter((key) => inherited?.modelKeys.includes(key));
        if (protectedKeys.some((key) => !plan.modeRetry?.modelKeys.includes(key))) {
          return { ...conflict, connection: connection.summary };
        }
        if (retry?.keys.length && plan.keys.length) return conflict;
        if (!retry || plan.keys.length) retry = { connection, ...plan };
      }
      if (!retry) return conflict;
      const { connection, keys, modeRetry } = retry;
      if (!keys.length) return { ok: true, run: publicRun(previous, connection.apiKey) };
      const models = persistedRetryModels(previous, connection.summary, keys);
      if (!models) {
        return {
          ok: false,
          code: "RUN_MODELS_MISSING",
          error: "The saved verification task has no usable model definitions",
          connection: connection.summary,
        };
      }
      return startResolvedConnection(dependencies, connection, models, certification, modeRetry);
    },
  };
}
