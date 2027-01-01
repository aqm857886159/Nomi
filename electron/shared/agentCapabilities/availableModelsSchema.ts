import { z } from 'zod'
import { ARCHETYPE_REFERENCE_SLOT_KINDS, BILLING_MODEL_KINDS } from '../contracts/modelAccessCapabilities'
import type { ModelParameterControl, ModelParameterControlOption } from '../videoCapabilities/types'
import type { AgentModelEntry } from './availableModels'

const text = z.string().max(8192)
const value = z.union([text, z.number(), z.boolean()])
const parameterMatch = z.strictObject({ key: text, value })
const agentParamOptionShape = {
  value, label: text, priceLabel: text.optional(), outputResolution: text.optional(),
} satisfies Record<keyof ModelParameterControlOption, z.ZodType>

// 参数控件的键表与 `ModelParameterControl` 编译期绑定：类型多一个键或少一个键，这里没跟上，typecheck 就红。
// 两处投影把档案的 params 原样带过来、这道门又是 strict，键表要是手抄（2026-11-27 前就是），类型新加的可选键
// 编译照过、运行时整轮回合被拒（图层分离的 presets / note 让目录里有 Seedream 5.5 时 Agent 一轮都发不出去）。
const agentParamShape = {
  key: text, label: text, type: z.enum(['select', 'number', 'text', 'boolean', 'image-url']),
  mediaKind: z.enum(['image', 'video', 'audio']).optional(),
  options: z.array(z.strictObject(agentParamOptionShape)).max(1024),
  sharedSlotBudget: z.strictObject({ slot: z.enum(ARCHETYPE_REFERENCE_SLOT_KINDS), max: z.int().positive() }).optional(),
  retainUnavailableValue: z.literal(true).optional(),
  optionConstraints: z.array(z.union([
    z.strictObject({
      when: z.union([parameterMatch, z.strictObject({ slotEmpty: z.enum(ARCHETYPE_REFERENCE_SLOT_KINDS) })]),
      values: z.array(value).max(1024),
    }),
    z.strictObject({ when: parameterMatch, min: z.number().optional(), max: z.number() }),
  ])).max(1024).optional(),
  defaultValue: value.optional(), min: z.number().optional(), max: z.number().optional(),
  step: z.number().optional(), placeholder: text.optional(),
  presets: z.array(z.strictObject(agentParamOptionShape)).max(64).optional(), note: text.optional(),
  // 「自动」档的报文值（时长 -1 = 交给模型自选）；在 min–max 之外也合法。
  autoValue: z.union([z.number(), z.literal('auto')]).optional(),
  // 报文写法只由声明门写（paramValue.ts），渲染层投影的控件原样带过来。
  omitToFollowSource: z.literal(true).optional(),
  wireEncoding: z.literal('numeric-string').optional(),
} satisfies Record<keyof ModelParameterControl, z.ZodType>

// Validate the serializable capability facts at the IPC boundary, never executable authority.
export const agentModelEntrySchema = z.strictObject({
  modelId: text.min(1), modelAlias: text.nullable(), vendor: text.nullable(), label: text, displayName: text.optional(),
  kind: z.enum(BILLING_MODEL_KINDS), archetypeId: text.optional(), defaultModeId: text,
  modes: z.array(z.strictObject({
    modeId: text, vendorTerm: text, intent: text, hint: text,
    consumesAnchors: z.array(text).max(64).optional(),
    params: z.array(z.strictObject(agentParamShape)).max(128),
    slots: z.array(z.strictObject({ kind: z.enum(ARCHETYPE_REFERENCE_SLOT_KINDS), label: text,
      max: z.number().optional(), characterIndexed: z.boolean().optional(),
    })).max(64),
  })).max(64),
  variants: z.array(z.strictObject({ id: text.min(1), label: text, modelKey: text.optional() })).max(64).optional(),
  defaultVariantId: text.optional(),
}) satisfies z.ZodType<AgentModelEntry>
