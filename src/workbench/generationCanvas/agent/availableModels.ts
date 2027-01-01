import type { ModelOption } from "../../../config/models";
import { agentModelEntry } from "../../../../electron/shared/agentCapabilities/modelSpecProjection";
import { hydrateModelCatalog, preloadAgentModels } from "../../../config/modelCatalogCache";
import { pickRecommendedGenerationModel, pickSavedRecommendation } from '../../../config/autoGenerationModel'
import type { GenerationDefaultTaskKind, StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import type { GenerationRecommendationSnapshot } from '../../../../electron/shared/contracts/generationRecommendationContract'
import type { PlanModelChoice } from '../../../../electron/shared/storyboard/storyboardPlan'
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
  const [entries] = await Promise.all([preloadAgentModels(), hydrateModelCatalog()]);
  return entries.map((entry) => ({ ...entry, displayName: translateModelDisplayText(entry.label) }));
}

export type StoryboardDefaultChoice = PlanModelChoice & {
  refModeId?: string
  starterResolution?: StarterVideoResolution
  /** Only a host suggestion, independent from an explicitly saved default. */
  modelAuto?: true
}

const entryAddress = (entry: AgentModelEntry) => ({ vendorKey: entry.vendor, modelKey: entry.modelId })

/** A storyboard row asking for its actual task gets precisely the host's applicable suggestion. */
export function storyboardDefaultForTask(
  entries: readonly AgentModelEntry[],
  taskKind: GenerationDefaultTaskKind,
  parameters: Record<string, unknown> = {},
  recommendations?: GenerationRecommendationSnapshot | null,
): StoryboardDefaultChoice {
  const kind = taskKind === 'text_to_image' || taskKind === 'image_edit' ? 'image' : 'video'
  const candidates = entries.filter(entry => entry.kind === kind && isAgentConfigurableModel(entry))
  const saved = pickSavedRecommendation({ taskKind, options: candidates, identityOf: entryAddress, recommendations })
  const automatic = saved ? null : pickRecommendedGenerationModel({ taskKind, options: candidates, identityOf: entryAddress, parameters, recommendations })
  const entry = saved ?? automatic?.option
  if (!entry) return {}

  const plainMode = entry.modes.find(mode => mode.modeId === entry.defaultModeId) ?? entry.modes[0]
  const refModes = entry.modes.filter(mode => mode.slots.some(slot => slot.kind === 'image_ref' || slot.kind === 'first_frame'))
  const refMode = refModes[0]?.modeId === 'auto' && !entry.archetypeId?.startsWith('custom-capability:')
    ? refModes.find(mode => mode.modeId === 'i2v' && mode.slots.some(slot => slot.kind === 'image_ref')) ?? refModes[0]
    : refModes[0]
  const mode = taskKind === 'image_edit' || taskKind === 'image_to_video' ? refMode ?? plainMode : plainMode
  return {
    modelKey: entry.modelId,
    ...(entry.vendor ? { modelVendor: entry.vendor } : {}),
    ...(mode ? { modeId: mode.modeId } : {}),
    ...(kind === 'image' && refMode ? { refModeId: refMode.modeId } : {}),
    ...(automatic ? { modelAuto: true } : {}),
    ...(automatic?.choice.variantId ? { variantId: automatic.choice.variantId } : {}),
    ...(automatic?.choice.starterResolution ? { starterResolution: automatic.choice.starterResolution } : {}),
  }
}

/**
 * 带着参考图的一镜：先要能收参考图的型号；一个都没有就退到只会文字的那个。
 * 参考图照样摆在那一镜上、行上点名说用不上，不能因此整份方案交不进来。
 */
export function storyboardReferenceDefault(
  entries: readonly AgentModelEntry[], kind: 'image' | 'video', parameters: Record<string, unknown> = {}, recommendations?: GenerationRecommendationSnapshot | null,
): StoryboardDefaultChoice {
  const taking = storyboardDefaultForTask(entries, kind === 'image' ? 'image_edit' : 'image_to_video', parameters, recommendations)
  return taking.modelKey ? taking : storyboardDefaultForTask(entries, kind === 'image' ? 'text_to_image' : 'text_to_video', parameters, recommendations)
}

/** No row task supplied: prefer the media's primary task, then its secondary task. */
async function resolveStoryboardDefault(tasks: readonly GenerationDefaultTaskKind[], parameters: Record<string, unknown>): Promise<StoryboardDefaultChoice> {
  let entries: AgentModelEntry[]
  try {
    entries = await listAvailableModelsForAgent()
  } catch {
    return {}
  }
  for (const task of tasks) {
    const result = storyboardDefaultForTask(entries, task, parameters)
    if (result.modelKey) return result
  }
  return {}
}

export function resolveStoryboardImageDefault(taskKind?: 'text_to_image' | 'image_edit', parameters: Record<string, unknown> = {}): Promise<StoryboardDefaultChoice> {
  return resolveStoryboardDefault(taskKind ? [taskKind] : ['text_to_image', 'image_edit'], parameters)
}

export function resolveStoryboardVideoDefault(taskKind?: 'text_to_video' | 'image_to_video', parameters: Record<string, unknown> = {}): Promise<StoryboardDefaultChoice> {
  return resolveStoryboardDefault(taskKind ? [taskKind] : ['text_to_video', 'image_to_video'], parameters)
}
