import { createGenerationProviderBootstrap, type GenerationProviderBootstrap } from "./generationProviderBootstrap";
import { createCatalogModuleRegistry } from "./moduleCatalogBootstrap";
import type { ModuleRegistry } from "./moduleRegistry";
import { generationDefaultModelResolverFor, type GenerationDefaultModelResolver } from "./generationDefaultModelResolver";
import { deriveUsableVideoModelCandidates } from "./usableVideoModelCandidates";
import { agentModelEntriesFromCatalog } from "../catalog/agentModelEntriesFromCatalog";
import { catalogRevisionToken, readCatalog } from "../catalog/catalogStore";
import { PROFILE_KINDS, type CatalogState } from "../catalog/types";
import { normalizedMode } from "./generationCatalogTaskTarget";
import { resolveCatalogShotPrice } from "../ai/onboarding/vendorPricePreview";
import { createCatalogModelPricingResolver } from "../productionRun/catalogPricingResolver";
import type { ModelPricing, ShotPrice, ShotPricingCandidateInput } from "../productionRun/shotPricing";
import type { AgentModelEntry } from "../shared/agentCapabilities/availableModels";


export type LiveGenerationRegistry = Pick<ModuleRegistry, "resolve"> & Partial<Pick<ModuleRegistry, "snapshot">>;

/**
 * 一次生成调用用的那一版目录——生成规划从目录里要读的东西全在这里，而且是同一版：
 * 模型表、供应商就绪、价格、可用视频候选、默认模型。
 *
 * 规划逻辑不再自己问「现在的目录」：每次调用在入口由 `GenerationCatalogSource.openCall()` 取一版，
 * 之后调用里所有的读都从这个值上读，宿主在调用里做的事（准备授权、开拍、核对）也收到同一个值。
 * 以前这一版靠异步上下文隐式传递，上下文一丢就不出声地改读盘上现在的目录；价格、候选、默认模型
 * 更是两个宿主各自直接读盘——同一次调用里，模型表是入口那一版，价格是后来那一版（2026-11-21 复现）。
 */
export type GenerationCallCatalog = Readonly<{
  registry: LiveGenerationRegistry;
  providerReadiness?: (input: { providerId: string; modelId: string; moduleId: string; mode?: string }) => GenerationProviderBootstrap["readinessByProvider"][string];
  resolveModelPricing?: (providerId: string, modelId: string) => ModelPricing | undefined;
  resolveShotPrice: (candidate: ShotPricingCandidateInput) => ShotPrice;
  videoModelCandidates?: ReturnType<typeof deriveUsableVideoModelCandidates>;
  defaultModelForTaskKind?: GenerationDefaultModelResolver;
}>;

/** 真目录某一版：宿主还拿到调用里要用的执行器。 */
export type LiveGenerationCallCatalog = Required<GenerationCallCatalog> & Readonly<{
  registry: Required<LiveGenerationRegistry>;
  bootstrap: GenerationProviderBootstrap;
  /** 这一版目录里的模型和它们的档位、方式、参数表（落节点那份 meta 按它写）。 */
  modelEntries: readonly AgentModelEntry[];
}>;

/** 生成规划拿目录的唯一方式：每次调用开一版。 */
export type GenerationCatalogSource<Call extends GenerationCallCatalog = GenerationCallCatalog> = Readonly<{
  openCall: () => Call;
}>;

/**
 * Runtime view of the generation catalog.
 *
 * Settings writes are allowed while the desktop process is alive.  A provider
 * list captured during app startup therefore becomes stale exactly when a user
 * enters a new APIMart key.  This seam re-reads the catalog at operation
 * boundaries; it does not mutate a running request or churn the tool schema in
 * the middle of a model turn.
 */
export type LiveGenerationRuntime = GenerationCatalogSource<LiveGenerationCallCatalog> & Readonly<{
  /**
   * 调用之外读「现在的目录」：后台活（调度、落地、打开项目恢复）和调用结束之后才问的地方用它。
   * 调用之内不许用——用调用入口收到的那一版。
   *
   * 2026-11-16：两个宿主以前在启动时各拍一份模型表交给门，Agent 交卡登记的新模型建得了草稿，
   * 到预览 / 过门却被说「Unknown model」，重启才认。所以这里每次问都按现在的目录答（按目录版本缓存）。
   */
  current: () => LiveGenerationCallCatalog;
}>;

export type LiveGenerationRuntimeFactories = {
  catalogReader?: () => CatalogState;
  bootstrap?: (state: CatalogState, options: { catalogReader: () => CatalogState }) => GenerationProviderBootstrap;
  registry?: (state: CatalogState, readiness: GenerationProviderBootstrap["readinessByProvider"]) => Pick<ModuleRegistry, "resolve"> & Partial<Pick<ModuleRegistry, "snapshot">>;
  /** 目录这一版的身份（同一版 = 同一个对象）。缺省：用默认目录读口时取 `catalogRevisionToken`，自带读口时不缓存。 */
  catalogRevision?: () => object;
};

const NOT_CONFIGURED = { providerReady: false, missingForSubmit: ["configured_provider"] } as const;

export function createLiveGenerationRuntime(factories: LiveGenerationRuntimeFactories = {}): LiveGenerationRuntime {
  const catalogReader = factories.catalogReader ?? readCatalog;
  const bootstrap = factories.bootstrap ?? ((state, options) => createGenerationProviderBootstrap(state, options));
  const registryFactory = factories.registry ?? ((state, readiness) => createCatalogModuleRegistry(state, { readinessByProvider: readiness }));

  /** 目录某一版算出来的东西（可按目录版本缓存）。默认模型不在这里：它还取决于另一份设置文件。 */
  type CatalogVersion = Omit<LiveGenerationCallCatalog, "defaultModelForTaskKind"> & Readonly<{ state: CatalogState }>;
  const buildVersion = (): CatalogVersion => {
    const state = catalogReader();
    const capturedBootstrap = bootstrap(state, { catalogReader });
    const capturedRegistry = registryFactory(state, capturedBootstrap.readinessByProvider);
    // 候选不是每次调用都用得上，算一次要扫全目录：用到才算，算过就留在这一版上。
    let candidates: ReturnType<typeof deriveUsableVideoModelCandidates> | undefined;
    let entries: readonly AgentModelEntry[] | undefined;
    const resolveModelPricing = createCatalogModelPricingResolver(state.models);
    return {
      state,
      registry: {
        resolve: (input) => capturedRegistry.resolve(input),
        snapshot: () => capturedRegistry.snapshot?.() ?? [],
      },
      bootstrap: capturedBootstrap,
      providerReadiness: ({ providerId }) => capturedBootstrap.readinessByProvider[providerId] ?? NOT_CONFIGURED,
      resolveModelPricing,
      resolveShotPrice: ({ providerId, modelId, mode, modeId, variantId, prompt = "", parameters }) => {
        const kind = PROFILE_KINDS.find(task => task === mode) ?? normalizedMode(mode);
        if (!kind) return { known: false };
        return resolveCatalogShotPrice({
          vendorKey: providerId,
          request: { kind, prompt, extras: { ...parameters, modelKey: modelId, archetype: { modeId, variantId } } },
        }, state);
      },
      get videoModelCandidates() { return candidates ??= deriveUsableVideoModelCandidates(state); },
      get modelEntries() { return entries ??= agentModelEntriesFromCatalog(state).map(({ entry }) => entry); },
    };
  };
  // 一次现算要几十到上百毫秒（全目录的就绪判定 + 模型表），一个 40 镜的 Run 每镜预览、过门都要问好几次：
  // 按目录这一版缓存，目录一变（交卡、存密钥、设置页改动）下一次问就重算。
  const revision = factories.catalogRevision ?? (factories.catalogReader ? undefined : catalogRevisionToken);
  let cached: { token: object; version: CatalogVersion } | null = null;
  const currentVersion = (): CatalogVersion => {
    const token = revision?.();
    if (token && cached?.token === token) return cached.version;
    const next = buildVersion();
    cached = token ? { token, version: next } : null;
    return next;
  };
  // 每问一次给一个新的值：目录那几样来自这一版（可能是缓存的），默认模型的设置在这次调用里第一次用到时读一遍、
  // 这次调用之内不再变。设置页改了默认模型，下一次调用就读到（它存在另一份设置文件里，目录版本不会跟着变）。
  const open = (): LiveGenerationCallCatalog => {
    const version = currentVersion();
    let defaults: ReturnType<typeof generationDefaultModelResolverFor> | undefined;
    const defaultsForCall = () => defaults ??= generationDefaultModelResolverFor(version.state);
    const defaultModelForTaskKind: GenerationDefaultModelResolver = taskKind => defaultsForCall()(taskKind);
    defaultModelForTaskKind.recommendationForTaskKind = (taskKind, parameters) => defaultsForCall().recommendationForTaskKind(taskKind, parameters);
    defaultModelForTaskKind.orderedVendorKeys = () => defaultsForCall().orderedVendorKeys();
    return {
      registry: version.registry,
      bootstrap: version.bootstrap,
      providerReadiness: version.providerReadiness,
      resolveModelPricing: version.resolveModelPricing,
      resolveShotPrice: version.resolveShotPrice,
      get videoModelCandidates() { return version.videoModelCandidates; },
      get modelEntries() { return version.modelEntries; },
      defaultModelForTaskKind,
    };
  };
  return { openCall: open, current: open };
}
