// 「这个模型现在能不能用」的**唯一** owner（2026-09-12，P0-10 根因修复）。
//
// 根因（真实验收 docs/research/2026-09-12-real-onboarding-acceptance/README.md §6）：
// 同一时刻、同一台机器、重启之后，三个地方给了两个答案——设置页说「2 个可使用」，
// 首页横幅说「创作助手尚未连接模型」，创作助手的模型下拉说「目录里没有可用的」。
// 不是刷新问题，是**每个读者各写一份判据**：
//   · 设置页 `resolveModelHomeStatus` 只看 `enabled` + 能力投影，从不看发布资格、从不看钥匙；
//   · 首页横幅走主进程 `isExecutableTextModel`，要 `published` 还要 `configuredCredential`；
//   · 助手下拉走渲染层 `filterUsableAssistantTextModels`，要 `published` 还要 `vendor.hasApiKey`；
//   · 画布走 `modelCatalogCache` 的第三份「能跑的家」。
// 判据各写各的，它们**必然**漂——这份文件就是把那条不变量收回一处：
//
//   可用 = 供应商在且启用 → 模型启用 → 目录发布资格成立 → 连接条件已满足 → 所需的钥匙此刻解得开。
//
// 「这个模型是什么角色」（文本/图片/视频、带不带得动工具调用、是不是只给 prompt_refine）
// **不在这里**：那是可用性之上的一层过滤器，不是第二份真相。角色过滤器住在
// `textModelCapabilities.ts` / 各 picker 的 `publishedModes` 判断里，永远只对**已可用**的模型生效。
//
// 放在 `electron/shared/` 而不是 `electron/catalog/`：渲染层要按同一个枚举读同一份结论
// （DTO 带 `availability` 过 IPC），共享层是两侧都 import 得到的那一层。
import { derivePublishedExecution, type PublishedExecutionEvidence, type PublishedExecutionModel } from "./modelPublication";
// 钥匙健康度不在这里另立词表：它的单一 owner 是中立契约 `contracts/apiKeyStatus.ts`（R14.1）。
import { missingDeclaredCapabilityFields, parseCustomCapabilityContract } from "./customCapabilityContract";
import type { ApiKeyDecryptStatus } from "./contracts/apiKeyStatus";
import { tagNomiError } from "./nomiErrorCodes";

/**
 * 不可用的**原因**，一个封闭枚举。
 * 每一条都必须对应一个用户当场做得了的动作——「不可用」而说不出该干什么，等于没说（D4）。
 */
export const MODEL_UNUSABLE_REASONS = [
  /** 目录里没有这一行的供应商（被删了/身份漂了）。 */
  "vendor_missing",
  /** 供应商整家被停用。 */
  "vendor_disabled",
  /** 这一行模型自己被停用。 */
  "model_disabled",
  /** 名单里停住的模型（electron/update/pausedFeatures.ts）：创作者能做的是换一个，修好会自己回来。 */
  "model_paused",
  /**
   * 目录发布资格不成立：适配器没有任何可执行 mapping/脚本。
   * 这是 MCP 接入走到一半停下时**最常见**的一档——模型行在、启用着、钥匙也在，就是没发布。
   */
  "model_unpublished",
  "capability_incomplete",
  /** 服务、账号或渠道专用凭据尚未确认可用。 */
  "connection_required",
  /** 这家还没配钥匙。 */
  "credential_missing",
  /** 钥匙来自旧版明文存储，不能用于认证——要在 Nomi 里重存一次。 */
  "credential_needs_resave",
  /** 钥匙在，但当前宿主身份解不开（MCP/命令行宿主与主程序加密身份不一致）。 */
  "credential_locked",
] as const;

export type ModelUnusableReason = (typeof MODEL_UNUSABLE_REASONS)[number];

/** 逐模型的可用性结论。`usable: true` 时没有 `reason`——「可用还带个原因」只会让读者再猜一次。 */
export type ModelAvailability =
  | { usable: true }
  | { usable: false; reason: ModelUnusableReason; missingFields?: string[] };

const USABLE: ModelAvailability = Object.freeze({ usable: true });

export type ModelAvailabilityVendor = {
  enabled: boolean;
  /** `"none"` = 不使用 HTTP 钥匙。依赖本机登录的渠道还要看 connectionReady。 */
  authType?: string | null;
};

export type ModelAvailabilityInput = {
  model: PublishedExecutionModel | null | undefined;
  /** 该模型所属供应商；`null`/`undefined` = 目录里没有这一家。 */
  vendor: ModelAvailabilityVendor | null | undefined;
  /**
   * 这家钥匙的健康度，**惰性**取：只有在前面几档都过了、答案真的取决于钥匙时才调。
   * 做成 thunk 不是风格问题——探一次钥匙就是一次 safeStorage 往返，而且 `authType === "none"`
   * 的本地家（ComfyUI）根本没有钥匙可解，急切求值会去解一把陈旧密文并吐一行假的解密失败日志。
   */
  credentialStatus: () => ApiKeyDecryptStatus;
  /** 由主进程按渠道确认。无额外要求也要显式给出结论，漏传不能放行。 */
  connectionReady: boolean;
  /** 这一行此刻在不在停用名单上。 */
  paused?: boolean;
  /** 发布资格的证据（mapping 表）。与 `derivePublishedExecution` 同一份输入，不另算一遍。 */
  evidence?: PublishedExecutionEvidence;
};

/**
 * 纯函数：一条模型 + 它的供应商 + 这家钥匙的健康度 → 能不能用（不能就说清是哪一档）。
 *
 * 顺序是**用户该先修哪个**的顺序，不是代码顺手的顺序：供应商没了/停了 → 声明缺字段 →
 * 就算打开也没有请求格式 → 模型停了 → 名单停住了 → 钥匙。反过来（先报「没钥匙」）会把人送去填一把根本不缺的 key。
 *
 * 「缺格式」排在「模型被关」前面（D-1117-delete-verification，协调 2026-11-18 批）：`enabled:false`
 * 有三个写口是系统写的（没格式时强制关、非文本登记时先关、格式没编出来保持关），不是创作者关的。
 * 先判被关，缺格式的模型就被说成「已关闭」。按打开后的样子算发布资格——纯计算，不存新标记。
 * 边角明着接受：创作者手动关了一个本来就缺格式的模型，这里说「没请求格式」，不说「已关闭」。
 */
export function deriveModelAvailability(input: ModelAvailabilityInput): ModelAvailability {
  const { model, vendor, credentialStatus, evidence } = input;
  if (!vendor) return { usable: false, reason: "vendor_missing" };
  if (!vendor.enabled) return { usable: false, reason: "vendor_disabled" };
  const missingFields = missingDeclaredCapabilityFields(model?.meta);
  if (missingFields.length) return { usable: false, reason: "capability_incomplete", missingFields };
  if (!model) return { usable: false, reason: "model_disabled" };
  if (!derivePublishedExecution({ ...model, enabled: true }, evidence).published) {
    return { usable: false, reason: "model_unpublished" };
  }
  if (!model.enabled) return { usable: false, reason: "model_disabled" };
  if (input.paused) return { usable: false, reason: "model_paused" };
  if (input.connectionReady !== true) return { usable: false, reason: "connection_required" };
  if (vendor.authType === "none") return USABLE;
  switch (credentialStatus()) {
    case "ok":
      return USABLE;
    case "locked":
      return { usable: false, reason: "credential_locked" };
    case "needs_resave":
      return { usable: false, reason: "credential_needs_resave" };
    default:
      return { usable: false, reason: "credential_missing" };
  }
}

/** 不可用原因是不是「钥匙那一档」——给「去填 key」这类指路用，免得各处手抄三个枚举值。 */
export function isCredentialReason(reason: ModelUnusableReason): boolean {
  return reason === "credential_missing"
    || reason === "credential_needs_resave"
    || reason === "credential_locked";
}

/**
 * Creation-only guard. Existing accepted-task queries must still resolve their original model/wire.
 *
 * Both refusals carry the `model-config` machine code. The canvas wraps every failure that happens before a request leaves the machine
 * as `submission_not_sent`, and the card classifier reads that code before it reads any wording, so a sentence alone (even one that
 * starts with "Model is not configured") ends on the generic "not sent, retry" card there. The code is what points both paths at model access.
 */
export function assertDeclaredCapabilityForTask(meta: unknown, taskKind: string): void {
  const missingFields = missingDeclaredCapabilityFields(meta);
  if (missingFields.length) throw Object.assign(new Error(tagNomiError("model-config", `Incomplete declaration: read the documentation and resubmit. Missing: ${missingFields.join(", ")}`)), { code: "capability_incomplete", missingFields });
  // Workflow/manual capability admission has its own lifecycle; this guard owns declared projections.
  const projection = meta && typeof meta === "object" ? (meta as Record<string, unknown>).declarationProjection : undefined;
  if (!projection || typeof projection !== "object" || (projection as Record<string, unknown>).hasMediaContract !== true) return;
  const contract = parseCustomCapabilityContract(meta);
  if (contract && (!contract.modes.some((mode) => (mode.transportTaskKind || contract.transportTaskKind) === taskKind))) {
    throw Object.assign(new Error(tagNomiError("model-config", `Declaration does not publish taskKind: ${taskKind}`)), { code: "capability_mode_unavailable" });
  }
}

/**
 * 读图资格声明的单源判定（不含内置种子兜底，主进程与渲染层共用）。
 * Gemini 兼容层会静默丢弃工具结果图片（2026-12-23 APIMart 线级实测），非原生 `google-generative-ai` 协议一律判 `unsupported`。
 */
export function declaredImageInputSupport(
  model: { modelKey: string; modelAlias?: string | null; meta?: unknown },
  effectiveProtocol?: string,
): "supported" | "unsupported" | undefined {
  const meta = model.meta && typeof model.meta === "object" && !Array.isArray(model.meta)
    ? model.meta as Record<string, unknown> : undefined;
  const alias = model.modelAlias?.trim();
  const protocol = effectiveProtocol ?? (typeof meta?.textProtocol === "string" ? meta.textProtocol : undefined);
  if ((/(?:^|\/)gemini/i.test(model.modelKey.trim()) || (alias && /(?:^|\/)gemini/i.test(alias))) && protocol !== "google-generative-ai") {
    return "unsupported";
  }
  return typeof meta?.supportsImageInput === "boolean" ? (meta.supportsImageInput ? "supported" : "unsupported") : undefined;
}
