import {
  extractVendorExtraHeaders,
  mutateCatalog,
  normalizeProviderKind,
  readCatalog,
} from "../catalog/catalogStore";
import { isDeepStrictEqual } from "node:util";
import { deriveCredentialBinding, judgeCredentialDestination, readCredentialBinding } from "../catalog/credentialBinding";
import { metaWithoutExtraHeaders, type ExplicitNetworkCredentialOp } from "../catalog/networkConfigStore";
import { apiKeyDecryptStatus, decryptApiKeyRecord, decryptStoredApiKeyRecord } from "../catalog/secrets";
import type { CatalogState, Model, ProfileKind, Vendor } from "../catalog/types";
import { humanizeModelKey } from "../catalog/modelLabel";
import {
  adapterPublicationModeMask,
  derivePublishedExecution,
  modelHasPublishedExecution,
  withAdapterPublicationModeMask,
} from "../shared/modelPublication";
import {
  candidateLineageMeta,
  candidateModelPredecessors,
  candidatePromotionPredecessorMeta,
  candidateSourceVendorKey,
  newCandidateRevisionId,
  planStagedVendorIdentity,
  type CandidateModelPredecessors,
} from "../catalog/stagedVendorIdentity";
import { resolveConnectionVendorKey, siblingConnectionLineageMeta } from "../catalog/connectionVendorKey";
import { adapterModelMetadataForPromotion, projectDeclaredModel, assertDeclaredReplacementOwnership, type SettledDeclaredReplacement } from "./promotionMeta";
import type {
  ProviderAdapterConnectionInput,
  ProviderAdapterDraft,
  ProviderAdapterRegisterInput,
  ProviderAdapterRevision,
  ProviderAdapterRun,
} from "./types";
import { normalizeProviderProxyUrl } from "../providerNetwork";

export type LoadedConnection = {
  vendor: Vendor;
  models: Model[];
  apiKey: string;
  headers?: Record<string, string>;
};

export type ProviderAdapterPromotionResult =
  | { status: "committed"; committedModes: Array<{ modelKey: string; taskKind: ProfileKind }> }
  | { status: "no-lease" };

export type StagedProviderAdapterCatalog = {
  vendor: Vendor;
  models: Model[];
  lineageRootVendorKey: string;
  supersededVendorKeys: string[];
};

export type ProviderAdapterCatalogPort = {
  register(input: ProviderAdapterRegisterInput & { vendorKey: string; savedAt: string }): { vendor: Vendor; models: Model[] };
  stage(input: ProviderAdapterConnectionInput & { vendorKey: string; runId: string; retrySourceKey?: string }): StagedProviderAdapterCatalog;
  findStagedRun?(runId: string): { vendorKey: string; lineageRootVendorKey: string } | null;
  load(vendorKey: string, selectedModelKeys: readonly string[]): LoadedConnection | null | Promise<LoadedConnection | null>;
  promote(input: {
    run: ProviderAdapterRun;
    draft: ProviderAdapterDraft;
    revision: ProviderAdapterRevision;
    retrySource?: { run: ProviderAdapterRun; revision: ProviderAdapterRevision };
    verifiedModes: Array<{ modelKey: string; taskKind: ProfileKind }>;
  }): ProviderAdapterPromotionResult;
  fail(run: ProviderAdapterRun): void;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * A model's adapter metadata is the catalog-side lease for a verification run.
 * Terminal work can finish after a newer run has staged the same model, so every
 * catalog write must compare this lease before publishing its result.
 */
function modelOwnedByRun(model: Model, runId: string): boolean {
  const adapter = asRecord(asRecord(model.meta).adapter);
  return adapter.runId === runId;
}

/**
 * A failed run has given up its publication lease. The recovery journal replays a promotion that
 * threw before it runs any later one; no-lease is what lets that replay end instead of refusing again.
 */
function modelLeasedToRun(model: Model, runId: string): boolean {
  return modelOwnedByRun(model, runId) && asRecord(asRecord(model.meta).adapter).state !== "failed";
}

/** Compile and judge every model this run publishes before any write, so a refusal names all of it. */
function settleVerifiedReplacements(
  before: ReturnType<typeof readCatalog>,
  input: { run: ProviderAdapterRun; draft: ProviderAdapterDraft },
  leasedModelKeys: ReadonlySet<string>,
  committedModes: ReadonlyArray<{ modelKey: string; taskKind: ProfileKind }>,
): Map<string, SettledDeclaredReplacement> {
  const vendorKey = input.run.vendorKey;
  const replacements = input.draft.models.flatMap((candidate) => {
    const existing = before.models.find((model) => model.vendorKey === vendorKey && model.modelKey === candidate.modelKey);
    const verifiedTaskKinds = committedModes.filter((mode) => mode.modelKey === candidate.modelKey).map((mode) => mode.taskKind);
    if (!existing || !leasedModelKeys.has(candidate.modelKey) || !verifiedTaskKinds.length) return [];
    return [{
      modelKey: candidate.modelKey,
      oldMeta: existing.meta,
      mappings: before.mappings.filter((row) => row.vendorKey === vendorKey && row.modelKey === candidate.modelKey),
      projection: projectDeclaredModel(candidate, vendorKey, verifiedTaskKinds),
      verifiedTaskKinds,
    }];
  });
  return new Map(assertDeclaredReplacementOwnership(vendorKey, replacements).map((settled) => [settled.modelKey, settled]));
}

/** A retry cannot replace an edited route or capability in the source revision through a new sibling. */
export function assertRetrySource(
  run: ProviderAdapterRun,
  revision: ProviderAdapterRevision,
  keys: readonly string[],
  before = readCatalog(),
): void {
  const active = new Set(before.models.filter((model) =>
    model.vendorKey === run.vendorKey && model.enabled && modelOwnedByRun(model, run.id)
      // A generated mapping cannot stand in for a user script, wire alias or custom rate.
      && !model.customCall && (!model.modelAlias || model.modelAlias === model.modelKey)
      && !model.pricing && !model.tokenPricing && !model.free
      && asRecord(asRecord(model.meta).adapter).activeRevision === revision.id).map((model) => model.modelKey));
  if (keys.some((key) => !active.has(key))) throw new Error("The source adapter revision changed");
  settleVerifiedReplacements(before, { run, draft: revision.draft }, new Set(keys), revision.verifiedModes);
}

/** Existing published execution survives registration/repair; staged adapter rows do not become active by enabled alone. */
function hasPublishedExecution(state: ReturnType<typeof readCatalog>, model: Model | undefined): boolean {
  return modelHasPublishedExecution(model, {
    mappings: state.mappings,
    legacyWithoutAdapter: "text-only",
  });
}

function vendorHasPublishedExecution(state: ReturnType<typeof readCatalog>, vendorKey: string): boolean {
  return state.models.some((model) => model.vendorKey === vendorKey && hasPublishedExecution(state, model));
}

function connectionIdentity(input: ProviderAdapterConnectionInput): Record<string, unknown> {
  return {
    baseUrl: input.baseUrl,
    authType: input.authType,
    authHeader: input.authHeader || null,
    authQueryParam: input.authQueryParam || null,
    providerKind: normalizeProviderKind(input.providerKind),
    proxyUrl: normalizeProviderProxyUrl(input.proxyUrl),
    headers: input.headers || {},
  };
}

type CatalogMutationTx = Parameters<Parameters<typeof mutateCatalog>[0]>[0];
type PlannedStagedVendor = ReturnType<typeof planStagedVendorIdentity>;

function upsertStagedVendor(
  tx: CatalogMutationTx,
  persistedState: Readonly<CatalogState> | undefined,
  params: {
    before: ReturnType<typeof readCatalog>;
    input: ProviderAdapterConnectionInput;
    identity: PlannedStagedVendor;
    sourceVendorKey: string;
    retrySourceKey?: string;
  },
): Vendor {
  const { before, input, identity, sourceVendorKey } = params;
  const targetVendorKey = identity.vendorKey;
  const persistedExistingVendor = persistedState?.vendors.find((vendor) => vendor.key === targetVendorKey);
  const existingVendor = persistedExistingVendor ?? before.vendors.find((vendor) => vendor.key === targetVendorKey);
  const sourceVendor = persistedState?.vendors.find((vendor) => vendor.key === identity.sourceVendorKey)
    || persistedState?.vendors.find((vendor) => vendor.key === sourceVendorKey)
    || before.vendors.find((vendor) => vendor.key === identity.sourceVendorKey)
    || before.vendors.find((vendor) => vendor.key === sourceVendorKey);
  // A retry moves existing routes to an isolated vendor. Only that same confirmed
  // connection can supply its auth scheme and upload policy. Never copy a binding:
  // upsertApiKey binds the new vendor after the destination check.
  const retry = params.retrySourceKey;
  if (retry && (!identity.isolated || sourceVendor?.key !== retry || sourceVendorKey !== retry ||
      !judgeCredentialDestination({
        binding: readCredentialBinding(sourceVendor),
        url: input.baseUrl,
        placement: { ...input, authScheme: sourceVendor.authScheme },
        codeDeclaredOrigins: [],
      }).allowed)) {
    throw new Error("The original provider connection has changed");
  }
  const cleanHeaders = Object.fromEntries(
    Object.entries(input.headers || {}).filter(([key, value]) => key.trim() && value.trim()),
  );
  const proxyUrl = typeof input.proxyUrl === "string" && input.proxyUrl.trim() ? input.proxyUrl.trim() : undefined;
  const hasExplicitNetwork = Boolean(proxyUrl) || Object.keys(cleanHeaders).length > 0;
  const networkCredentials: ExplicitNetworkCredentialOp = hasExplicitNetwork
    ? {
        mode: "set",
        ...(proxyUrl ? { proxyUrl } : {}),
        ...(Object.keys(cleanHeaders).length ? { extraHeaders: cleanHeaders } : {}),
      }
    : { mode: "preserve" };
  const vendorEnabled = !identity.isolated
    && (vendorHasPublishedExecution(before, sourceVendorKey) || input.models.some((model) => model.kind === "text"));

  for (const superseded of identity.supersededVendorKeys) tx.deleteVendor(superseded);
  return tx.upsertVendor({
    key: targetVendorKey,
    name: input.vendorName || existingVendor?.name || sourceVendor?.name || targetVendorKey,
    enabled: vendorEnabled,
    baseUrlHint: input.baseUrl,
    authType: input.authType,
    authHeader: input.authHeader || null,
    authQueryParam: input.authQueryParam || null,
    ...(retry ? { authScheme: sourceVendor?.authScheme || "", assetIngestion: sourceVendor?.assetIngestion ?? null } : {}),
    providerKind: normalizeProviderKind(input.providerKind),
    ...(retry && sourceVendor?.network?.proxyEnabled !== undefined
      ? { network: { proxyEnabled: sourceVendor.network.proxyEnabled } } : {}),
    networkCredentials,
    meta: {
      ...asRecord(metaWithoutExtraHeaders(existingVendor?.meta)),
      // 兄弟连接（`apimart--mini`）登记 root，这样「这是不是 apimart」解析得回去（#831）。
      ...siblingConnectionLineageMeta(targetVendorKey),
      ...candidateLineageMeta(identity),
    },
  });
}

export const defaultCatalog: ProviderAdapterCatalogPort = {
  register(input) {
    const before = readCatalog();
    // #831：一条连接的身份 = 域名 + 连接名。`input.vendorKey` 只是这一族的 root（host 段）；
    // 同域名的第二条连接必须落在自己的 key 上，否则这一次保存会把第一条连接的名字和 Key
    // 一起顶掉（用户症状：三个计价分组变成一个，老模型拿着新分组的 Key 去跑）。
    // 判据只有一份，住 catalog/connectionVendorKey.ts —— 这一层是唯一读得到目录的地方。
    const sourceVendorKey = resolveConnectionVendorKey({
      rootVendorKey: input.vendorKey,
      baseUrl: input.baseUrl,
      name: input.vendorName,
      vendors: before.vendors,
      catalogVendorKey: input.catalogVendorKey,
    });
    const identity = planStagedVendorIdentity({
      state: before,
      sourceVendorKey,
      connection: connectionIdentity(input),
      revisionId: newCandidateRevisionId("registration"),
      selectedModelKeys: input.models.map((model) => model.modelKey),
      reuseUnpublishedCandidate: false,
    });
    const targetVendorKey = identity.vendorKey;
    const savedCredential = before.apiKeysByVendor[identity.sourceVendorKey] || before.apiKeysByVendor[sourceVendorKey];
    if (input.authType !== "none" && input.preserveExistingCredential) {
      if (!savedCredential?.apiKey || savedCredential.enabled === false) {
        throw new Error("The saved connection credential is missing; enter the API key again");
      }
      if (savedCredential.enc !== "safeStorage") {
        throw new Error("The saved connection credential needs to be saved again before authentication can continue");
      }
    }
    const isolatedCandidate = identity.isolated;
    return mutateCatalog((tx, persistedState) => {
      const vendor = upsertStagedVendor(tx, persistedState, { before, input, identity, sourceVendorKey });
      if (input.authType === "none") tx.deleteApiKey(targetVendorKey);
      else if (!input.preserveExistingCredential) tx.upsertApiKey(targetVendorKey, { apiKey: input.apiKey, enabled: true });
      else if (isolatedCandidate) {
        tx.upsertApiKey(targetVendorKey, { apiKey: decryptStoredApiKeyRecord(savedCredential), enabled: true });
      }
      const models = input.models.map((selected) => {
        const existing = before.models.find(
          (model) => model.vendorKey === targetVendorKey && model.modelKey === selected.modelKey,
        );
        const canExecute = hasPublishedExecution(before, existing);
        if (existing && canExecute) {
          // Registration is staging, not promotion. Re-saving credentials or
          // selecting a replacement candidate must not mutate the active model
          // contract before a mode verifies.
          return existing;
        }
        return tx.upsertModel({
          ...(existing || {}),
          vendorKey: targetVendorKey,
          modelKey: selected.modelKey,
          modelAlias: existing?.modelAlias || selected.modelKey,
          labelZh: selected.labelZh || existing?.labelZh || humanizeModelKey(selected.modelKey),
          kind: selected.kind,
          enabled: !existing && selected.kind === "text",
          onboarding: existing?.onboarding || { addedVia: "manual", addedAt: input.savedAt, fields: [] },
          meta: {
            ...asRecord(existing?.meta),
            adapter: { state: "unverified", modes: [], updatedAt: input.savedAt },
          },
        });
      });
      return { vendor, models };
    });
  },

  stage(input) {
    const before = readCatalog();
    const sourceVendorKey = input.vendorKey;
    const identity = planStagedVendorIdentity({
      state: before,
      sourceVendorKey,
      connection: connectionIdentity(input),
      revisionId: input.runId,
      selectedModelKeys: input.models.map((model) => model.modelKey),
      reuseUnpublishedCandidate: true,
    });
    const targetVendorKey = identity.vendorKey;
    const savedCredential = before.apiKeysByVendor[sourceVendorKey];
    if (input.authType !== "none" && input.catalogVendorKey && savedCredential?.apiKey && savedCredential.enc !== "safeStorage") {
      throw new Error("The saved connection credential needs to be saved again before authentication can continue");
    }
    return mutateCatalog((tx, persistedState) => {
      const vendor = upsertStagedVendor(tx, persistedState, {
        before, input, identity, sourceVendorKey, retrySourceKey: input.retrySourceKey,
      });
      if (input.authType === "none") tx.deleteApiKey(targetVendorKey);
      else tx.upsertApiKey(targetVendorKey, { apiKey: input.apiKey, enabled: true });
      const models = input.models.map((selected) => {
        const existing = before.models.find(
          (model) => model.vendorKey === targetVendorKey && model.modelKey === selected.modelKey,
        );
        const published = hasPublishedExecution(before, existing);
        const activeContract = published && existing ? existing : undefined;
        return tx.upsertModel({
          vendorKey: targetVendorKey,
          modelKey: selected.modelKey,
          modelAlias: activeContract?.modelAlias || existing?.modelAlias || selected.modelKey,
          labelZh: activeContract?.labelZh || selected.labelZh || existing?.labelZh || humanizeModelKey(selected.modelKey),
          kind: activeContract?.kind || selected.kind,
          enabled: published || (!existing && selected.kind === "text"),
          onboarding: activeContract?.onboarding,
          customCall: activeContract?.customCall,
          meta: {
            ...asRecord(existing?.meta),
            adapter: {
              ...asRecord(asRecord(existing?.meta).adapter),
              state: "testing",
              runId: input.runId,
              activeRevision: asRecord(asRecord(existing?.meta).adapter).activeRevision,
              modes: [],
              updatedAt: new Date().toISOString(),
            },
          },
        });
      });
      return {
        vendor,
        models,
        lineageRootVendorKey: identity.rootVendorKey,
        supersededVendorKeys: identity.supersededVendorKeys,
      };
    });
  },

  findStagedRun(runId) {
    const state = readCatalog();
    const model = state.models.find((item) => asRecord(asRecord(item.meta).adapter).runId === runId);
    if (!model) return null;
    const vendor = state.vendors.find((item) => item.key === model.vendorKey);
    if (!vendor) return null;
    return {
      vendorKey: vendor.key,
      lineageRootVendorKey: candidateSourceVendorKey(vendor.meta) || vendor.key,
    };
  },

  async load(vendorKey, selectedModelKeys) {
    const state = readCatalog();
    const vendor = state.vendors.find((item) => item.key === vendorKey);
    if (!vendor) return null;
    const credential = state.apiKeysByVendor[vendorKey];
    if (vendor.authType !== "none" && apiKeyDecryptStatus(credential) !== "ok") return null;
    const apiKey = decryptApiKeyRecord(credential);
    const selected = new Set(selectedModelKeys);
    const models = state.models.filter((model) => model.vendorKey === vendorKey && selected.has(model.modelKey));
    if (models.length !== selected.size) return null;
    return { vendor, models, apiKey, headers: extractVendorExtraHeaders(vendor) };
  },

  promote(input) {
    const before = readCatalog();
    const ownedModelKeys = new Set(
      before.models
        .filter((model) => model.vendorKey === input.run.vendorKey && modelLeasedToRun(model, input.run.id))
        .map((model) => model.modelKey),
    );
    // A newer run owns every selected model. The old run is stale even if its
    // caller reached promote after the service-level stale check; do not enable
    // the vendor or publish mappings from that obsolete result.
    const committedModes = input.verifiedModes.filter((mode) => ownedModelKeys.has(mode.modelKey));
    if (committedModes.length === 0 || committedModes.length !== input.verifiedModes.length) {
      return { status: "no-lease" };
    }

    const vendorEnabled = before.models.some((model) => {
      if (model.vendorKey !== input.run.vendorKey) return false;
      if (hasPublishedExecution(before, model)) return true;
      return ownedModelKeys.has(model.modelKey) && committedModes.some((mode) => mode.modelKey === model.modelKey);
    });
    const candidateVendor = before.vendors.find((vendor) => vendor.key === input.run.vendorKey);
    if (!candidateVendor) return { status: "no-lease" };
    if (input.run.modeRetry) {
      // Catalog commit is atomic. A crash can leave the journal one step behind.
      // In that case the old models are already off. Do not switch them twice.
      const published = committedModes.every(({ modelKey, taskKind }) => {
        const model = before.models.find((row) => row.vendorKey === input.run.vendorKey && row.modelKey === modelKey);
        return model && asRecord(asRecord(model.meta).adapter).activeRevision === input.revision.id
          && derivePublishedExecution(model, { mappings: before.mappings }).publishedModes.includes(taskKind);
      });
      if (published) return { status: "committed", committedModes };
      const source = input.retrySource;
      const keys = input.run.modeRetry.modelKeys.filter((key) => committedModes.some((mode) => mode.modelKey === key));
      if (keys.length) {
        const vendor = before.vendors.find((item) => item.key === source?.run.vendorKey);
        const predecessors = candidateModelPredecessors(candidateVendor.meta);
        if (!source || source.run.id !== input.run.modeRetry.runId || source.run.activeRevision !== source.revision.id
          || !vendor?.enabled || keys.some((key) => predecessors[key]?.vendorKey !== vendor.key)
          || !isDeepStrictEqual(deriveCredentialBinding(vendor, ""), deriveCredentialBinding(candidateVendor, ""))
          || !isDeepStrictEqual(vendor.assetIngestion, candidateVendor.assetIngestion)
          || !isDeepStrictEqual(vendor.network, candidateVendor.network)
          || !isDeepStrictEqual(extractVendorExtraHeaders(vendor), extractVendorExtraHeaders(candidateVendor))) {
          return { status: "no-lease" };
        }
        try {
          assertRetrySource(source.run, source.revision, keys, before);
        } catch {
          // A later manual registration is not a new certification run. Keep the
          // current publication and let the existing journal retire this one.
          return { status: "no-lease" };
        }
      }
    }
    let replacements: Map<string, SettledDeclaredReplacement>;
    try {
      replacements = settleVerifiedReplacements(before, input, ownedModelKeys, committedModes);
    } catch (error) {
      // Refused for good: the same inputs refuse again. Give the lease up in this same call, or a
      // crash before the terminal write leaves a journal entry that blocks every later promotion.
      defaultCatalog.fail(input.run);
      throw error;
    }
    const predecessors = candidateModelPredecessors(candidateVendor.meta);
    const switchedModelKeys = new Set(
      committedModes
        .filter((mode) => ownedModelKeys.has(mode.modelKey))
        .map((mode) => mode.modelKey),
    );
    const promotionPredecessors: CandidateModelPredecessors = Object.fromEntries(
      [...switchedModelKeys]
        .filter((modelKey) => Boolean(predecessors[modelKey]))
        .map((modelKey) => [modelKey, predecessors[modelKey]]),
    );
    const switchedBySource = new Map<string, Set<string>>();
    for (const [modelKey, predecessor] of Object.entries(promotionPredecessors)) {
      const models = switchedBySource.get(predecessor.vendorKey) || new Set<string>();
      models.add(modelKey);
      switchedBySource.set(predecessor.vendorKey, models);
    }
    mutateCatalog((tx, persistedState) => {
      const existingVendor = (persistedState ?? before).vendors.find((vendor) => vendor.key === input.run.vendorKey);
      if (!existingVendor) throw new Error(`Provider disappeared before adapter promotion: ${input.run.vendorKey}`);
      tx.upsertVendor({
        key: input.run.vendorKey,
        enabled: vendorEnabled,
        networkCredentials: { mode: "preserve" },
        meta: {
          ...asRecord(metaWithoutExtraHeaders(existingVendor.meta)),
          ...candidatePromotionPredecessorMeta(promotionPredecessors),
        },
      });
      for (const [sourceVendorKey, sourceModelKeys] of switchedBySource) {
        for (const sourceModel of before.models) {
          if (sourceModel.vendorKey !== sourceVendorKey || !sourceModelKeys.has(sourceModel.modelKey)) continue;
          tx.upsertModel({
            ...sourceModel,
            enabled: false,
            meta: withAdapterPublicationModeMask(sourceModel.meta, []),
          });
        }
        for (const sourceMapping of before.mappings) {
          if (!sourceMapping.modelKey) continue;
          const predecessor = promotionPredecessors[sourceMapping.modelKey];
          if (
            sourceMapping.vendorKey !== sourceVendorKey ||
            !sourceModelKeys.has(sourceMapping.modelKey) ||
            !predecessor?.publishedModes.includes(sourceMapping.taskKind)
          ) continue;
          tx.upsertMapping({ ...sourceMapping, enabled: false });
        }
        const sourceVendor = (persistedState ?? before).vendors.find((vendor) => vendor.key === sourceVendorKey);
        if (sourceVendor) {
          const sourceStillPublished = before.models.some(
            (model) => model.vendorKey === sourceVendorKey && !sourceModelKeys.has(model.modelKey) && hasPublishedExecution(before, model),
          );
          tx.upsertVendor({ key: sourceVendorKey, enabled: sourceStillPublished, networkCredentials: { mode: "preserve" } });
        }
      }
      for (const candidate of input.draft.models) {
        if (!ownedModelKeys.has(candidate.modelKey)) continue;
        const existing = before.models.find(
          (model) => model.vendorKey === input.run.vendorKey && model.modelKey === candidate.modelKey,
        );
        if (!existing) continue;
        const modeResults = input.run.models.find((model) => model.modelKey === candidate.modelKey)?.modes || [];
        const oldMeta = asRecord(existing.meta);
        const hasVerifiedMode = committedModes.some((mode) => mode.modelKey === candidate.modelKey);
        const publicationModes = committedModes.filter((mode) => mode.modelKey === candidate.modelKey).map((mode) => mode.taskKind);
        const settled = replacements.get(candidate.modelKey);
        const projection = settled?.projection;
        const promotedMeta = adapterModelMetadataForPromotion({
          projection,
          oldMeta,
          candidate,
          modeResults,
          runId: input.run.id,
          revisionId: input.revision.id,
          updatedAt: input.run.updatedAt,
        });
        const oldPublicationMask = adapterPublicationModeMask(oldMeta);

        tx.upsertModel({
          ...existing,
          ...(projection ? { labelZh: candidate.labelZh, kind: projection.kind } : {}),
          enabled: hasVerifiedMode || hasPublishedExecution(before, existing),
          meta: hasVerifiedMode
            ? withAdapterPublicationModeMask(promotedMeta, publicationModes)
            : oldPublicationMask.present
              ? withAdapterPublicationModeMask(promotedMeta, oldPublicationMask.modes)
              : promotedMeta,
        });
        if (settled) {
          tx.deleteModelMappings(input.run.vendorKey, candidate.modelKey);
          for (const row of [...settled.keptRoutes, ...settled.projection.mappings]) tx.upsertMapping(row);
        }
      }
      const compiledModels = new Set(input.draft.models.map((model) => model.modelKey));
      for (const resultModel of input.run.models) {
        if (compiledModels.has(resultModel.modelKey)) continue;
        if (!ownedModelKeys.has(resultModel.modelKey)) continue;
        const existing = before.models.find(
          (model) => model.vendorKey === input.run.vendorKey && model.modelKey === resultModel.modelKey,
        );
        if (!existing) continue;
        const oldMeta = asRecord(existing.meta);
        tx.upsertModel({
          ...existing,
          meta: {
            ...oldMeta,
            adapter: {
              ...asRecord(oldMeta.adapter),
              state: "failed",
              runId: input.run.id,
              activeRevision: asRecord(oldMeta.adapter).activeRevision,
              modes: resultModel.modes,
              updatedAt: input.run.updatedAt,
            },
          },
        });
      }
    });
    return { status: "committed", committedModes };
  },

  fail(run) {
    const before = readCatalog();
    const ownedResults = run.models.filter((resultModel) => {
      const existing = before.models.find(
        (model) => model.vendorKey === run.vendorKey && model.modelKey === resultModel.modelKey,
      );
      return existing ? modelOwnedByRun(existing, run.id) : false;
    });
    if (ownedResults.length === 0) return;
    const failedVendor = before.vendors.find((vendor) => vendor.key === run.vendorKey);
    if (candidateSourceVendorKey(failedVendor?.meta) && !vendorHasPublishedExecution(before, run.vendorKey)) {
      mutateCatalog((tx) => tx.deleteVendor(run.vendorKey));
      return;
    }
    mutateCatalog((tx) => {
      for (const resultModel of ownedResults) {
        const existing = before.models.find(
          (model) => model.vendorKey === run.vendorKey && model.modelKey === resultModel.modelKey,
        );
        if (!existing) continue;
        const oldMeta = asRecord(existing.meta);
        const oldAdapter = asRecord(oldMeta.adapter);
        tx.upsertModel({
          ...existing,
          meta: {
            ...oldMeta,
            adapter: {
              ...oldAdapter,
              state: "failed",
              runId: run.id,
              ...(typeof oldAdapter.activeRevision === "string"
                ? { activeRevision: oldAdapter.activeRevision }
                : {}),
              modes: resultModel.modes,
              updatedAt: run.updatedAt,
            },
          },
        });
      }
    });
  },
};
