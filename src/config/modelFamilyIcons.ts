// 模型品牌图的**唯一对照表**：模型档案的 `family`（家族）→ 一枚单色品牌图。
//
// 图来自现成的 `@lobehub/icons-static-svg`（MIT）。下面只 import 用到的那几枚，打包只带它们
// （其余 600 多枚不进产物）。单色：`fill="currentColor"`，作 <img> 时是黑色，暗色模式由
// `NomiIdentityIcon` 反相成白色（`monochrome: true`）。
//
// 规矩：
//   · 只按档案声明的 `family` 取图（档案由仓库的统一解析函数认：显式 `meta.archetypeId`，或按型号名），
//     不看自定义模型的显示名——叫「Seedream lookalike」的自建模型不会借到别人的牌子（2026-09-14 即梦挂豆包牌子的教训）；
//   · 查不到的返回名字首字母的字块（`fallback`），不留空、不借别家的图；
//   · 组件里一律不写「某某供应商 / 某某模型就画某某图」，加一家 = 在 FAMILY_ICON 里加一行 + 在下面 import 一枚。
import alibaba from '@lobehub/icons-static-svg/icons/alibaba.svg'
import baichuan from '@lobehub/icons-static-svg/icons/baichuan.svg'
import claude from '@lobehub/icons-static-svg/icons/claude.svg'
import cohere from '@lobehub/icons-static-svg/icons/cohere.svg'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek.svg'
import doubao from '@lobehub/icons-static-svg/icons/doubao.svg'
import elevenlabs from '@lobehub/icons-static-svg/icons/elevenlabs.svg'
import flux from '@lobehub/icons-static-svg/icons/flux.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini.svg'
import google from '@lobehub/icons-static-svg/icons/google.svg'
import grok from '@lobehub/icons-static-svg/icons/grok.svg'
import hailuo from '@lobehub/icons-static-svg/icons/hailuo.svg'
import happyhorse from '@lobehub/icons-static-svg/icons/happyhorse.svg'
import hunyuan from '@lobehub/icons-static-svg/icons/hunyuan.svg'
import jimeng from '@lobehub/icons-static-svg/icons/jimeng.svg'
import kimi from '@lobehub/icons-static-svg/icons/kimi.svg'
import kling from '@lobehub/icons-static-svg/icons/kling.svg'
import meshy from '@lobehub/icons-static-svg/icons/meshy.svg'
import meta from '@lobehub/icons-static-svg/icons/meta.svg'
import minimax from '@lobehub/icons-static-svg/icons/minimax.svg'
import mistral from '@lobehub/icons-static-svg/icons/mistral.svg'
import modelscope from '@lobehub/icons-static-svg/icons/modelscope.svg'
import moonshot from '@lobehub/icons-static-svg/icons/moonshot.svg'
import muse from '@lobehub/icons-static-svg/icons/muse.svg'
import nanobanana from '@lobehub/icons-static-svg/icons/nanobanana.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import perplexity from '@lobehub/icons-static-svg/icons/perplexity.svg'
import pixverse from '@lobehub/icons-static-svg/icons/pixverse.svg'
import qwen from '@lobehub/icons-static-svg/icons/qwen.svg'
import runway from '@lobehub/icons-static-svg/icons/runway.svg'
import spark from '@lobehub/icons-static-svg/icons/spark.svg'
import stepfun from '@lobehub/icons-static-svg/icons/stepfun.svg'
import suno from '@lobehub/icons-static-svg/icons/suno.svg'
import vidu from '@lobehub/icons-static-svg/icons/vidu.svg'
import wenxin from '@lobehub/icons-static-svg/icons/wenxin.svg'
import yi from '@lobehub/icons-static-svg/icons/yi.svg'
import zhipu from '@lobehub/icons-static-svg/icons/zhipu.svg'
import { resolveModelArchetype, type ArchetypeVariantPick } from '../../electron/shared/modelArchetypes'
import type { ModelNameSource } from '../../electron/shared/modelArchetypes/modelNameSource'
import type { ModelArchetype } from '../../electron/shared/modelArchetypes/types'
import type { DedupedModel } from './modelIdentity'
import type { NomiIdentityIconSource } from '../design'

/** 档案 `family` → 品牌图。一处登记，别处不许再写「哪个模型画哪张图」。 */
const FAMILY_ICON: Readonly<Record<string, string>> = {
  seedance: doubao,
  seedream: doubao,
  'doubao-tts': doubao,
  'seed-tts': doubao,
  'dreamina-image': jimeng,
  minimax,
  'minimax-music': minimax,
  'minimax-speech': minimax,
  happyhorse,
  vidu,
  kling,
  'grok-imagine': grok,
  veo: google,
  imagen: google,
  lyria: google,
  'seed-audio': doubao,
  'gemini-omni': gemini,
  'gemini-image-3': gemini,
  omni: gemini,
  runway,
  'runway-gen4-image': runway,
  'runway-seed-audio': runway,
  'runway-muse': muse,
  wan: alibaba,
  'wan-image': alibaba,
  'z-image': alibaba,
  'qwen-image': qwen,
  hailuo,
  pixverse,
  flux,
  'gpt-image': openai,
  'codex-imagegen': openai,
  'nano-banana': nanobanana,
  'hunyuan-image': hunyuan,
  hunyuan3d: hunyuan,
  meshy,
  suno,
  'suno-sfx': suno,
  'elevenlabs-speech': elevenlabs,
  'elevenlabs-music': elevenlabs,
  'elevenlabs-sfx': elevenlabs,
  'elevenlabs-scribe': elevenlabs,
  modelscope,
}

/** 名字首字母（字块兜底）：英文取大写首字母，汉字取首字。 */
export function modelNameInitial(name: string): string {
  const first = Array.from(name.trim())[0] ?? ''
  return /[a-z]/i.test(first) ? first.toUpperCase() : first
}

/**
 * 一组模型的档案：用仓库里「这一行是哪个档案」的那一个解析函数（显式 archetypeId 优先，没写就按型号名认），
 * 不在这里再写一份匹配。菜单行的图标、能力描述、变体行都读这一个——底栏其余各格（方式、参数）认档案用的也是它，
 * 所以自己接的中转上只靠型号名认出的模型，菜单和底栏说的是同一件事。认不出档案的行：没有家族、没有描述、没有变体行。
 */
export function modelArchetypeOf(model: Pick<DedupedModel, 'providers'>, variant: ArchetypeVariantPick): ModelArchetype | null {
  for (const provider of model.providers) {
    const option = provider.option
    const archetype = resolveModelArchetype({
      modelKey: provider.modelKey ?? option.modelKey,
      modelAlias: provider.modelAlias ?? option.modelAlias,
      vendorKey: provider.vendor ?? option.vendor,
      meta: option.meta,
      ...(option.modelNameSource ? { modelNameSource: option.modelNameSource } : {}),
    }, { variant })
    if (archetype) return archetype
  }
  return null
}

/** 一组模型的家族（品牌图标按它取）。 */
export function modelFamilyOf(model: Pick<DedupedModel, 'providers'>): string {
  return modelArchetypeOf(model, { variantId: undefined, modelId: undefined })?.family ?? ''
}

/**
 * 对话 / 文本模型（不在媒体 `MODEL_ARCHETYPES` 目录里）的品牌图对照：
 * 严格只按规范 `modelKey` 匹配，绝不读显示名 `label`（守住 2026-09-14 自定义仿名不借牌子的不变量）。
 */
const CHAT_MODEL_KEY_ICON_RULES: readonly { pattern: RegExp; src: string }[] = [
  { pattern: /^claude(?:[-_.\d]|$)/, src: claude },
  { pattern: /^(?:gpt|chatgpt|o[134]|codex|openai)(?:[-_.\d]|$)/, src: openai },
  { pattern: /^gemini(?:[-_.\d]|$)/, src: gemini },
  { pattern: /^deepseek(?:[-_.\d]|$)/, src: deepseek },
  { pattern: /^qwen(?:[-_.\d]|$)/, src: qwen },
  { pattern: /^doubao(?:[-_.\d]|$)/, src: doubao },
  { pattern: /^grok(?:[-_.\d]|$)/, src: grok },
  { pattern: /^minimax(?:[-_.\d]|$)/, src: minimax },
  { pattern: /^kimi(?:[-_.\d]|$)/, src: kimi },
  { pattern: /^moonshot(?:[-_.\d]|$)/, src: moonshot },
  { pattern: /^(?:glm|chatglm|zhipu)(?:[-_.\d]|$)/, src: zhipu },
  { pattern: /^(?:step|stepfun)(?:[-_.\d]|$)/, src: stepfun },
  { pattern: /^(?:mistral|mixtral|codestral|pixtral)(?:[-_.\d]|$)/, src: mistral },
  { pattern: /^hunyuan(?:[-_.\d]|$)/, src: hunyuan },
  { pattern: /^(?:llama|meta-llama)(?:[-_.\d]|$)/, src: meta },
  { pattern: /^(?:command|cohere)(?:[-_.\d]|$)/, src: cohere },
  { pattern: /^(?:sonar|perplexity)(?:[-_.\d]|$)/, src: perplexity },
  { pattern: /^(?:ernie|wenxin)(?:[-_.\d]|$)/, src: wenxin },
  { pattern: /^yi(?:[-_.\d]|$)/, src: yi },
  { pattern: /^baichuan(?:[-_.\d]|$)/, src: baichuan },
  { pattern: /^spark(?:[-_.\d]|$)/, src: spark },
]

function chatBrandIconByModelKey(model: Pick<DedupedModel, 'providers'>): string | undefined {
  for (const provider of model.providers) {
    const rawKey = provider.modelKey ?? provider.option.modelKey
    if (!rawKey) continue
    const bareKey = rawKey.trim().toLowerCase().split('/').pop() ?? ''
    if (!bareKey) continue
    for (const rule of CHAT_MODEL_KEY_ICON_RULES) {
      if (rule.pattern.test(bareKey)) return rule.src
    }
  }
  return undefined
}

/** 模型的身份图：认得家族或规范对话型号键 → 品牌图（单色）；认不得 → 名字首字母字块。永远有东西可画。 */
export function modelBrandIcon(model: Pick<DedupedModel, 'providers' | 'label'>): NomiIdentityIconSource {
  const src = FAMILY_ICON[modelFamilyOf(model)] ?? chatBrandIconByModelKey(model)
  const initial = modelNameInitial(model.label)
  return { kind: 'model', ...(src ? { src, monochrome: true } : {}), ...(initial ? { fallback: initial } : {}) }
}

export type ModelIconCatalogEntry = Readonly<{
  label: string
  modelKey?: string
  modelAlias?: string | null
  vendorKey?: string
  meta?: unknown
  modelNameSource?: ModelNameSource
}>

/**
 * 单条目录行（文本 / 图片 / 视频通用）→ 品牌图。
 * 经同一份 `modelBrandIcon` 派生，保证设置页、画布与 Agent 模型切换器只认这一处真源。
 */
export function catalogModelBrandIcon(entry: ModelIconCatalogEntry): NomiIdentityIconSource {
  return modelBrandIcon({
    label: entry.label,
    providers: entry.modelKey
      ? [{
          vendor: entry.vendorKey,
          modelKey: entry.modelKey,
          modelAlias: entry.modelAlias ?? undefined,
          option: {
            value: entry.modelKey,
            label: entry.label,
            modelKey: entry.modelKey,
            modelAlias: entry.modelAlias,
            vendor: entry.vendorKey,
            meta: entry.meta,
            ...(entry.modelNameSource ? { modelNameSource: entry.modelNameSource } : {}),
          },
        }]
      : [],
  })
}

/** 对话模型目录行 → 品牌图（与 `catalogModelBrandIcon` / `modelBrandIcon` 同源）。 */
export function chatModelBrandIcon(entry: ModelIconCatalogEntry): NomiIdentityIconSource {
  return catalogModelBrandIcon(entry)
}

/** 测试与门岗用：对照表里登记了哪些家族。 @internal 只给测试用 */
export function registeredModelFamilies(): string[] {
  return Object.keys(FAMILY_ICON)
}
