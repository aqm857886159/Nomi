import { getVendorPreference } from "../../api/vendorPreferenceApi";
import {
  loadGenerationModelDefaults,
  type GenerationModelDefaultMap,
} from "../model/generationModelDefaults";
import type { ModelOption } from "../../../config/models";
import { agentModelEntry } from "../../../../electron/shared/agentCapabilities/modelSpecProjection";
import { preloadAgentModels } from "../../../config/modelCatalogCache";
import { pickSavedGenerationModel } from "../../../../electron/shared/contracts/generationModelDefaultsContract";
import { pickImplicitVendorMatch } from "../../../../electron/shared/contracts/vendorPreference";
import { translateModelDisplayText } from "../../../i18n/modelDisplayText";

import { isAgentConfigurableModel, type AgentModelEntry } from "../../../../electron/shared/agentCapabilities/availableModels";
export type { AgentModelEntry } from "../../../../electron/shared/agentCapabilities/availableModels";

/**
 * 把 catalog 的 ModelOption[] join 档案后 flatten 成 agent 可选模型清单。纯函数，可单测。
 * 无档案时只有目录身份，不列参数。
 *
 * **去重键是 `(vendor, modelKey)`，不是 modelKey**——模型身份的唯一键包含供应商。
 * 2026-08-18 曾按 modelKey 去重（「首家胜出」），后果是两家供应商提供同名模型时身份坍缩：
 * 用户选 APIMart 的 Qwen-Image，请求实际发去 code-newcli-com（2026-09-03 真实付费闭环走查
 * 实测 HTTP 400 阻断，见 docs/plan/2026-09-03-storyboard-entry-vendor-identity.md §1 Bug 3）。
 * image/video 两边真正的重复由 `(vendor, modelKey, kind)` 之外的同源条目负责，不靠丢 vendor 实现。
 */
export function buildAgentModelEntries(options: readonly ModelOption[]): AgentModelEntry[] {
  const entries: AgentModelEntry[] = [];
  const seen = new Set<string>();
  for (const option of options) {
    const modelKey = option.modelKey ?? option.value;
    // 身份键含 vendor：同名模型来自不同供应商是**两个模型**，不是重复项。
    const identity = `${option.vendor ?? ""}::${modelKey}`;
    if (!modelKey || seen.has(identity)) continue;
    const entry = agentModelEntry({ ...option, vendor: option.vendor ?? null, modelKey });
    if (!entry) continue;
    seen.add(identity);
    entries.push({ ...entry, displayName: translateModelDisplayText(option.label) });
  }
  return entries;
}

/** 主进程统一决定可用目录与供应商顺序。每次按当前语言翻译显示名，保留原名用于查找。 */
export async function listAvailableModelsForAgent(): Promise<AgentModelEntry[]> {
  const entries = await preloadAgentModels();
  return entries.map((entry) => ({ ...entry, displayName: translateModelDisplayText(entry.label) }));
}

export function pickSavedDefaultModel(
  entries: readonly AgentModelEntry[],
  kind: 'image' | 'video',
  defaults: GenerationModelDefaultMap,
): AgentModelEntry | undefined {
  return pickSavedGenerationModel(entries.filter((entry) => entry.kind === kind), defaults, kind, (entry) => ({
    vendorKey: entry.vendor,
    modelKey: entry.modelId,
  }))
}

/**
 * **兜底**阶梯（只在「用户一个默认都没配」或配的那个此刻不可用时才轮到它）。
 * 分镜锚点规划基线（defaults-before.json）锁定 GPT Image → Nano Banana / Seedance 阶梯，
 * 同名多家时走全仓同一把尺（pickImplicitVendorMatch）。
 */
export function pickStoryboardDefaultModel(entries: readonly AgentModelEntry[], kind: 'image' | 'video', orderedVendorKeys: readonly string[] = []): AgentModelEntry | undefined {
  const candidates = entries.filter(entry => entry.kind === kind && isAgentConfigurableModel(entry))
  const byName = (re: RegExp) => candidates.find(entry => re.test(`${entry.modelId} ${entry.modelAlias ?? ''} ${entry.label}`))
  const model = kind === 'image'
    ? byName(/gpt[\s-]?image/i) ?? byName(/nano[\s-]?banana/i) ?? candidates[0]
    : byName(/seedance/i) ?? candidates[0]
  if (!model) return undefined
  return pickImplicitVendorMatch(candidates.filter(entry => entry.modelId === model.modelId), entry => entry.vendor, orderedVendorKeys) ?? model
}

/**
 * 「给 agent 建的卡挑哪个模型」的**唯一入口**：用户保存的默认优先，缺席才走兜底阶梯。
 * 偏好的 owner 是主进程那份设置（`generationDefaultModelResolver` 读的同一份），这里只做只读投影，
 * 不复制它的解析逻辑、也不另存一份偏好。
 */
async function preferredDefaultModel(
  entries: readonly AgentModelEntry[],
  kind: 'image' | 'video',
): Promise<AgentModelEntry | undefined> {
  let defaults: GenerationModelDefaultMap
  try {
    defaults = await loadGenerationModelDefaults()
  } catch {
    defaults = {}
  }
  return pickSavedDefaultModel(entries, kind, defaults) ?? pickStoryboardDefaultModel(entries, kind, (await getVendorPreference()).orderedVendorKeys)
}

/**
 * 分镜方案落画布时给镜头/定妆卡选的默认图片模型 + 两个模式（用户拍板 2026-06-15：image-first）。
 * 解析顺序（2026-09-10 收敛）：**用户在设置里保存的默认模型优先**（text_to_image → image_edit），
 * 只有他一个都没配、或配的那个此刻不可用时，才走「GPT Image → Nano Banana → 第一个可用图片模型」
 * 这条兜底阶梯（总能给个默认；用户在画布上仍可自己换，不强制不禁用）。返回两个模式供调用方逐节点选：
 * - `modeId`：默认模式（纯文生，无必填输入图）——给定妆卡、以及**没有任何参考入边**的镜头用。
 * - `refModeId`：声明了 image_ref 槽的**图生图**模式——给**有参考入边**的镜头用（定妆卡→镜头、
 *   镜头→镜头的参考才喂得进，T8 能力校验）。GPT Image 2 的 i2i 输入图槽 `min:1`，故只给真有
 *   入边的镜头用，无入边的镜头用 `modeId` 免触发「必须≥1 张输入图」。无图生图模式 → `refModeId`
 *   省略（参考边在生成期按能力降级跳过，不假装喂入）。
 * 无任何可用图片模型 → 全空，节点不带模型、用户自己选。
 */
export async function resolveStoryboardImageDefault(): Promise<{ modelKey?: string; modelVendor?: string; modeId?: string; refModeId?: string }> {
  let entries: AgentModelEntry[]
  try {
    entries = await listAvailableModelsForAgent()
  } catch {
    return {}
  }
  const prefer = await preferredDefaultModel(entries, 'image')
  if (!prefer || (prefer.archetypeId?.startsWith('custom-capability:') && !prefer.defaultModeId)) return {}
  const plainMode = prefer.modes.find((m) => m.modeId === prefer.defaultModeId) ?? prefer.modes[0]
  const refMode = prefer.modes.find((m) => m.slots.some((s) => s.kind === 'image_ref'))
  return {
    modelKey: prefer.modelId,
    // vendor 与 key 一起返回：调用方据此写节点，避免落地时按 key 反查命中别家（身份唯一键）。
    ...(prefer.vendor ? { modelVendor: prefer.vendor } : {}),
    ...(plainMode ? { modeId: plainMode.modeId } : {}),
    ...(refMode ? { refModeId: refMode.modeId } : {}),
  }
}

/**
 * 分镜方案落画布时给镜头选的默认视频模型 + 模式（用户拍板 B-clean：有时长就是视频）。
 * 解析顺序同图片：**用户保存的默认优先**（text_to_video → image_to_video），缺席才走
 * 「Seedance → 第一个可用视频模型」这条兜底阶梯（不硬编码 vendor 目录，P4）。镜头会连定妆卡参考
 * （图→视频），故模式优先挑带 image_ref / first_frame 槽的 i2v（参考才喂得进），否则默认模式。
 * 无任何可用视频模型 → 全空，镜头不带模型、用户在画布上自己选；编辑器为某镜选了模型则覆盖本默认。
 */
export async function resolveStoryboardVideoDefault(): Promise<{ modelKey?: string; modelVendor?: string; modeId?: string }> {
  let entries: AgentModelEntry[]
  try {
    entries = await listAvailableModelsForAgent()
  } catch {
    return {}
  }
  const prefer = await preferredDefaultModel(entries, 'video')
  if (!prefer || (prefer.archetypeId?.startsWith('custom-capability:') && !prefer.defaultModeId)) return {}
  const refModes = prefer.modes.filter((m) => m.slots.some((s) => s.kind === 'image_ref' || s.kind === 'first_frame'))
  // 未记录方式的旧请求可按素材自动选择。分镜已知要接定妆图，保持专用图生方式。
  const refMode = refModes[0]?.modeId === 'auto' && !prefer.archetypeId?.startsWith('custom-capability:')
    ? refModes.find((m) => m.modeId === 'i2v' && m.slots.some((s) => s.kind === 'image_ref')) ?? refModes[0]
    : refModes[0]
  const mode = refMode ?? prefer.modes.find((m) => m.modeId === prefer.defaultModeId) ?? prefer.modes[0]
  return {
    modelKey: prefer.modelId,
    // vendor 与 key 一起返回（身份唯一键）——见 buildAgentModelEntries 去重键的注释。
    ...(prefer.vendor ? { modelVendor: prefer.vendor } : {}),
    ...(mode ? { modeId: mode.modeId } : {}),
  }
}
