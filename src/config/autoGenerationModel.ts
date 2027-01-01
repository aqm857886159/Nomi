// 生成推荐的显示和目录身份转述。排名、健康、显式默认、档位由主进程快照签发。
import {
  TASK_KINDS_BY_MEDIA,
  type GenerationDefaultMediaKind,
  type GenerationDefaultTaskKind,
  type GenerationModelDefault,
  type StarterVideoResolution,
} from '../../electron/shared/contracts/generationModelDefaultsContract'
import type {
  GenerationRecommendationChoice,
  GenerationRecommendationSnapshot,
  GenerationRecommendationTaskKind,
} from '../../electron/shared/contracts/generationRecommendationContract'
import { needsLongClip } from '../../electron/shared/generationAutoPolicy'
import { resolveModelArchetype } from '../../electron/shared/modelArchetypes'
import { rowServesMode } from '../../electron/shared/modelPublication'
import { translateModelDisplayText } from '../i18n/modelDisplayText'
import type { ModelCatalogModelDto } from '../workbench/api/modelCatalogApi'
import { peekGenerationRecommendations } from './modelCatalogCache'
import { dedupeModelOptions } from './modelIdentity'
import { toCatalogModelOptions } from './modelOptionMappers'
import type { ModelOption } from './models'

type Address = { vendorKey: string | null | undefined; modelKey: string | null | undefined }
type RecommendationInput<Option> = {
  taskKind: GenerationRecommendationTaskKind
  options: readonly Option[]
  parameters?: Record<string, unknown>
  recommendations?: GenerationRecommendationSnapshot | null
}
type IdentityInput<Option> = RecommendationInput<Option> & { identityOf: (option: Option) => Address }

export type ResolvedAutoGenerationModel = Readonly<{
  option: ModelOption
  vendorKey: string
  modelKey: string
  displayName: string
  ladderRank: number
  isVendorFallback: boolean
  starter?: Readonly<{ variantId?: string; resolution: StarterVideoResolution }>
}>

function optionAddress(option: ModelOption): Address {
  return { vendorKey: option.vendor, modelKey: option.modelKey || option.value }
}

function matchingOption<Option>(options: readonly Option[], identityOf: (option: Option) => Address, address: GenerationModelDefault): Option | undefined {
  return options.find(option => {
    const identity = identityOf(option)
    return identity.vendorKey === address.vendorKey && identity.modelKey === address.modelKey
  })
}

/** A saved selection is a separate fact from the ordered automatic recommendations. */
export function pickSavedRecommendation<Option>({ taskKind, options, identityOf, recommendations = peekGenerationRecommendations() }: IdentityInput<Option>): Option | undefined {
  const saved = recommendations?.[taskKind]?.saved
  return saved ? matchingOption(options, identityOf, saved) : undefined
}

export function resolveSavedGenerationModel(input: RecommendationInput<ModelOption>): ModelOption | undefined {
  return pickSavedRecommendation({ ...input, identityOf: optionAddress })
}

/** Meet the host's ordered addresses with the options this task can actually display. Empty means no suggestion. */
export function pickRecommendedGenerationModel<Option>({ taskKind, options, identityOf, parameters = {}, recommendations = peekGenerationRecommendations() }: IdentityInput<Option>): { option: Option; choice: GenerationRecommendationChoice } | null {
  const task = recommendations?.[taskKind]
  const choices = needsLongClip(parameters) ? task?.long : task?.short
  for (const choice of choices ?? []) {
    const option = matchingOption(options, identityOf, choice)
    if (option !== undefined) return { option, choice }
  }
  return null
}

export function resolveAutoGenerationModel(input: RecommendationInput<ModelOption>): ResolvedAutoGenerationModel | null {
  const picked = pickRecommendedGenerationModel({ ...input, identityOf: optionAddress })
  if (!picked) return null
  const { option, choice } = picked
  const { vendorKey, modelKey, variantId, starterResolution, ladderRank = 0 } = choice
  const label = dedupeModelOptions([option])[0]?.label || option.label || modelKey
  const variantLabel = variantId && resolveModelArchetype({ modelKey, vendorKey, meta: option.meta }, { variant: { variantId, modelId: modelKey } })
    ?.variants?.find(variant => variant.id === variantId)?.label
  return {
    option, vendorKey, modelKey, ladderRank, isVendorFallback: ladderRank > 0,
    displayName: [translateModelDisplayText(label), variantLabel && translateModelDisplayText(variantLabel)].filter(Boolean).join(' '),
    ...(starterResolution ? { starter: { ...(variantId ? { variantId } : {}), resolution: starterResolution } } : {}),
  }
}

/** 目录行在某任务下是否可执行：直接复用主进程与画布共用的唯一发布真闸 `rowServesMode`（`availability.usable` + `publishedModes` fail-closed）。 */
export function catalogRowServesTask(row: ModelCatalogModelDto, taskKind: GenerationDefaultTaskKind): boolean {
  const mediaKind = taskKind === 'text_to_image' || taskKind === 'image_edit' ? 'image' : 'video'
  if (row.kind !== mediaKind || !row.vendorKey || !row.modelKey) return false
  return rowServesMode(row, taskKind)
}

function catalogRowsToTaskModelOptions(
  models: readonly ModelCatalogModelDto[],
  vendorNameOf: (vendorKey: string) => string,
  taskKind: GenerationDefaultTaskKind,
): ModelOption[] {
  const usable = models.filter((row) => catalogRowServesTask(row, taskKind))
  return toCatalogModelOptions(usable).map((opt) => {
    const name = opt.vendor ? vendorNameOf(opt.vendor) : undefined
    return name ? { ...opt, vendorName: name } : opt
  })
}

/**
 * 从目录行直接算某一媒介行（「图片」或「视频」）此刻的「自动」结果：
 * 优先按主任务（文字出图 / 文字出视频）挑；若本机只有副任务（仅改图 / 仅图生视频）模型可用，则退到副任务候选，不误报「暂无可用模型」。
 */
export function resolveCatalogAutoGenerationModel({
  models,
  vendorNameOf,
  mediaKind,
  recommendations = peekGenerationRecommendations(),
}: {
  models: readonly ModelCatalogModelDto[]
  vendorNameOf: (vendorKey: string) => string
  mediaKind: GenerationDefaultMediaKind
  recommendations?: GenerationRecommendationSnapshot | null
}): ResolvedAutoGenerationModel | null {
  const [primaryTask, secondaryTask] = TASK_KINDS_BY_MEDIA[mediaKind]
  const primaryOptions = catalogRowsToTaskModelOptions(models, vendorNameOf, primaryTask)
  const primary = resolveAutoGenerationModel({ taskKind: primaryTask, options: primaryOptions, recommendations })
  if (primary) return primary
  const secondaryOptions = catalogRowsToTaskModelOptions(models, vendorNameOf, secondaryTask)
  return resolveAutoGenerationModel({ taskKind: secondaryTask, options: secondaryOptions, recommendations })
}

export type SingleCapabilityFallbackInfo = Readonly<{
  supportedTask: GenerationDefaultTaskKind
  missingTask: GenerationDefaultTaskKind
  fallbackModelName: string | null
}>

/**
 * 检查用户在设置页为某一媒介手选的精确 `(vendorKey, modelKey)` 目录行是否**只能做其中一件事**（edge.single-capability-pick）：
 * - 按精确 `(vendorKey, modelKey)` 行调用 `catalogRowServesTask` 判定两项子能力（与运行时 `resolveSavedGenerationModel` 及 `createGenerationDefaultModelResolver` 1:1 同源）。
 * - 若该行只支持一个子任务（如 Z-Image Turbo 只能文字出图，或 Kie 拆分出的单任务行），返回受限子任务、缺失子任务、以及缺失子任务下自动会跑的模型显示名。
 */
export function inspectSingleCapabilityPick({
  models,
  vendorNameOf,
  mediaKind,
  picked,
  recommendations = peekGenerationRecommendations(),
}: {
  models: readonly ModelCatalogModelDto[]
  vendorNameOf: (vendorKey: string) => string
  mediaKind: GenerationDefaultMediaKind
  picked: GenerationModelDefault | undefined
  recommendations?: GenerationRecommendationSnapshot | null
}): SingleCapabilityFallbackInfo | null {
  if (!picked) return null
  const targetRow = models.find(
    (row) =>
      row.kind === mediaKind &&
      row.availability?.usable === true &&
      row.vendorKey === picked.vendorKey &&
      row.modelKey === picked.modelKey,
  )
  if (!targetRow) return null

  const [primaryTask, secondaryTask] = TASK_KINDS_BY_MEDIA[mediaKind]
  const servesPrimary = catalogRowServesTask(targetRow, primaryTask)
  const servesSecondary = catalogRowServesTask(targetRow, secondaryTask)

  if (servesPrimary && servesSecondary) return null
  if (!servesPrimary && !servesSecondary) return null

  const supportedTask = servesPrimary ? primaryTask : secondaryTask
  const missingTask = servesPrimary ? secondaryTask : primaryTask
  const missingOptions = catalogRowsToTaskModelOptions(models, vendorNameOf, missingTask)
  const fallback = resolveAutoGenerationModel({
    taskKind: missingTask,
    options: missingOptions,
    recommendations,
  })
  return {
    supportedTask,
    missingTask,
    fallbackModelName: fallback?.displayName ?? null,
  }
}
