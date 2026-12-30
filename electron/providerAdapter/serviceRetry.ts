import { certificationModeIdentity } from "../integrationCertification/modeIdentity";
import { capabilityFactDigest, projectDeclaredModel, type DeclaredModelProjection } from "./promotionMeta";
import { assertRetrySource } from "./serviceCatalog";
import type { ModeResultWithModel } from "./serviceRunLifecycle";
import type { ProviderAdapterStore } from "./store";
import type { AdapterModelDraft, AdapterModeResult, ProviderAdapterDraft, ProviderAdapterRun } from "./types";
import { adapterRevisionDigest } from "./validator";

type RetryModes = Map<string, {
  model: AdapterModelDraft;
  vendorKey: string;
  sources: ProviderAdapterDraft["sources"];
  verified: AdapterModeResult[];
  pending: AdapterModeResult["taskKind"][];
}>;

/** Read the original publication, not the most recent run with a similar model name. */
export function readRetryModes(store: ProviderAdapterStore, ref: ProviderAdapterRun["modeRetry"]): RetryModes {
  const plan: RetryModes = new Map();
  if (!ref?.modelKeys.length) return plan;
  const run = store.getRun(ref.runId);
  const revision = run?.activeRevision ? store.getRevision(run.activeRevision) : undefined;
  if (!run || !revision || revision.vendorKey !== run.vendorKey || revision.digest !== adapterRevisionDigest(revision.draft)) {
    throw new Error("The original adapter publication is no longer available");
  }
  assertRetrySource(run, revision, ref.modelKeys);
  const published = new Set(revision.verifiedModes.map(({ modelKey, taskKind }) => certificationModeIdentity(modelKey, taskKind)));
  for (const key of ref.modelKeys) {
    const result = run.models.find((item) => item.modelKey === key);
    const model = revision.draft.models.find((item) => item.modelKey === key);
    const verified = result?.modes.filter((mode) => mode.state === "verified") || [];
    const pending = result?.modes.filter((mode) => mode.state === "failed").map((mode) => mode.taskKind) || [];
    if (!model || model.kind !== result?.kind || !pending.length || !verified.length ||
        verified.some(({ taskKind }) => !published.has(certificationModeIdentity(key, taskKind)) ||
          !model.modes.some((mode) => mode.taskKind === taskKind))) {
      throw new Error("The adapter revision does not match the saved mode results");
    }
    plan.set(key, { model, vendorKey: revision.vendorKey, sources: revision.draft.sources, verified, pending });
  }
  return plan;
}

/** The compiler and built-in fallback can return a full card. Neither may change the retry scope. */
export function restrictRetryDraft(draft: ProviderAdapterDraft, plan: RetryModes): ProviderAdapterDraft {
  if (!plan.size) return draft;
  for (const [key, { pending, model }] of plan) {
    const candidate = draft.models.find((item) => item.modelKey === key);
    if (!candidate || candidate.kind !== model.kind ||
        pending.some((kind) => candidate.modes.filter((mode) => mode.taskKind === kind).length !== 1)) {
      throw new Error("The adapter response did not include the requested retry modes");
    }
    candidate.modes = candidate.modes.filter((mode) => pending.includes(mode.taskKind));
  }
  return draft;
}

/** Merge only for actual publication. If the repair failed, the old active revision stays as it was. */
export function restoreVerifiedModes(
  draft: ProviderAdapterDraft,
  results: ModeResultWithModel[],
  plan: RetryModes,
): Map<string, AdapterModeResult[]> {
  const retained = new Map<string, AdapterModeResult[]>();
  for (const [key, { model, verified, sources, vendorKey }] of plan) {
    const added = results.filter((row) => row.modelKey === key && row.state === "verified").map((row) => row.taskKind);
    if (!added.length) continue;
    const candidate = draft.models.find((item) => item.modelKey === key)!;
    const keep = new Set(verified.map((row) => row.taskKind));
    const previous = projectDeclaredModel(model, vendorKey, [...keep]);
    const incoming = projectDeclaredModel({ ...candidate, labelZh: model.labelZh }, vendorKey, added);
    // 旧失败项的参数不能覆盖刚验证的声明。仅保留已发布用途仍使用的控件。
    const used = new Set(previous.contract?.modes.flatMap((mode) => mode.params.map((param) => param.key)));
    const params = model.parameters?.filter((param) => !previous.contract || used.has(param.key)) || [];
    const existing = new Set(params.map((param) => param.key));
    const merged = {
      ...candidate,
      labelZh: model.labelZh,
      modes: [...model.modes.filter((mode) => keep.has(mode.taskKind)), ...candidate.modes],
      ...(params.length ? {
        parameters: [...params, ...(candidate.parameters || []).filter((param) => !existing.has(param.key))],
      } : {}),
    };
    // 共享参数既可能改旧请求，也可能悄悄改回刚修好的请求。比较实际合并后的两组投影。
    const next = projectDeclaredModel(merged, vendorKey, [...keep, ...added]);
    const matches = (source: DeclaredModelProjection) => {
      const ids = new Set(source.contract?.modes.map((mode) => mode.id));
      const digest = ({ contract, mappings }: DeclaredModelProjection) => capabilityFactDigest({
        modes: contract?.modes.filter((mode) => ids.has(mode.id)),
        mappings: mappings.filter((mapping) => source.taskKinds.includes(mapping.taskKind)),
      });
      return digest(source) === digest(next);
    };
    if (previous.contract?.defaultModeId !== next.contract?.defaultModeId ||
        previous.contract?.transportTaskKind !== next.contract?.transportTaskKind || !matches(previous) || !matches(incoming)) {
      throw new Error("The adapter retry changed an already published request or capability");
    }
    Object.assign(candidate, merged);
    for (const source of sources) {
      if (!draft.sources.some((item) => item.url === source.url && item.evidence === source.evidence)) draft.sources.push(source);
    }
    results.push(...verified.map((mode) => ({ ...mode, modelKey: key })));
    retained.set(key, verified);
  }
  return retained;
}
