import { z } from 'zod'
import { LEGACY_OMITTED_SHOT_KIND, type PlanModelChoice } from './storyboardPlan'
import {
  frameImagePlanSchema,
  frameTransitionSchema,
  generationParamValueSchema,
  inheritShotFrames,
  planModelChoiceShape as frameModelChoiceShape,
  referenceBindingsSchema,
  shotEndpointChoiceSchema,
  shotFrameSchema,
} from './shotFrames'
import { shotAspectOverride } from './storyboardShotScope'

/**
 * 「一镜有哪些内容」只写在这一张表里：一格一行，一处一列。盘上的校验、`PlanShot` 类型、外部助手写整稿和改镜的入参、
 * 换模型时清哪几格、在它后面加一镜时带哪几格，都从这里生成。
 *
 * 加一格 = 加一行，编译器会催着把每一列填完：要么接上，要么用 `off('为什么')` 写明不接。
 * 在这之前这些名单各抄各的（最多的时候八处），补上一格总有一处忘记抄，那一格就在那一步静默没了（nomi-collab 单 385）。
 * 不要在别处再写一份「一镜的格子名单」；要按格子做一件新的事，就在这里加一列。
 */

/** 这一处不接这一格，必须写为什么。 */
export type Off = Readonly<{ none: string }>
export const off = <const Why extends string>(none: Why extends '' ? never : Why): Off => ({ none })

/** 助手能写进来的值：必须放得进盘上那一格，放不进编不过。给助手看的说明直接写在 `.describe()` 里。 */
type Ask<S extends z.ZodTypeAny> = z.ZodType<z.infer<S>, z.ZodTypeDef, unknown> | Off
/** 新镜跟不跟时看得到的那一点上下文：供应商和档位只有连着模型才有意义，首帧图开关只对视频镜有意义，画幅要认得出写在哪个键上。 */
type InheritFrom = Readonly<PlanModelChoice & { shotKind?: 'image' | 'video'; params?: Record<string, unknown> }>
type Columns<S extends z.ZodTypeAny> = Readonly<{
  ask: Readonly<{
    /** 外部助手一次交一整份分镜（`propose_storyboard_plan`）。自己写可不可以不填。 */
    whole: Ask<S>
    /** 外部助手在已有的分镜里改几镜（`patch_shots`）。写成必填的样子，「不写就是不改」由 `askedShape` 统一加。 */
    patch: Ask<S>
    /** 软件里的助手（`add_shots` / `update_shots`）用哪几个词说这一格。 */
    inApp: readonly [string, ...string[]] | Off
  }>
  /** 跟着哪一格失效：换模型清掉方式和档位，换画面描述清掉分段标注。 */
  goesWith: 'modelKey' | 'prompt' | false
  /** 在这一镜后面加一镜，新镜跟不跟。 */
  inherit: boolean | ((value: NonNullable<z.infer<S>>, from: InheritFrom) => z.infer<S> | undefined)
}>
declare const CHECKED: unique symbol
/** 每一行都从 `cell` 过，跳过它直接写一个对象进不了 `SHOT_FIELDS`。 */
export type Checked = Readonly<{ schema: z.ZodTypeAny; [CHECKED]: true }>
/** `schema` = 盘上长什么样（旧稿也要读得进来，所以比助手的入口松），后面三列都对着它查。 */
export const cell = <S extends z.ZodTypeAny, const C extends Columns<S>>(schema: S, columns: C) =>
  ({ schema, ...columns }) as unknown as Readonly<{ schema: S; [CHECKED]: true }> & C

// ── 几格共用的小说明书 ──

/** 外来文字：全是空白的不收。整稿、改镜、画布节点的提示词共用这一条。 */
export const MAX_PROMPT_CHARS = 262_144
export const nonBlankPromptSchema = z.string().max(MAX_PROMPT_CHARS)
  .refine((value) => value.trim().length > 0, { message: 'Prompt must contain non-whitespace content' })
const name = z.string().trim().min(1)

/** 一条参考绑定：`url` 是发送真相，其余是来源事实（各键的意思见 `PlanReferenceBinding`）。镜头、参考卡、生成画面同一套。 */
export { referenceBindingsSchema }

/** 镜头、参考卡、生成画面选的模型是同一份形状（`PlanModelChoice`）：少登记一个字段，zod 就在存盘时把它静默丢掉。 */
export const planModelChoiceShape = frameModelChoiceShape satisfies Record<keyof PlanModelChoice, z.ZodOptional<z.ZodString>>

/** 这一镜照着参考片的哪几镜写的；只给人对照和让助手回头读，从不发给出片模型。 */
export const shotLearnedFromSchema = z.object({
  tableNodeId: z.string().min(1), rowIds: z.array(z.string().min(1)),
  seconds: z.number().positive().optional(), note: z.string().optional(),
}).strict()
  .describe('Shots of a taken-apart film this one follows: its table node id, row ids in film order (none = newly added), its seconds in the new film (the clip may run longer), and a note on what was cut and what changed.')

const NOT_FOR_AGENTS = '只由产品自己写'
const UNREAD = '出图不读它，画面写在 prompt 里'
const unreadAsk = { whole: off(UNREAD), patch: off(UNREAD), inApp: off(UNREAD) }

/** 行的先后就是盘上键的先后，不要重排。`index` 和 `shotId` 是身份，归 `storyboardSubjectIdentity`，不在表里。 */
export const SHOT_FIELDS = {
  /**
   * 所属场 id。同场镜头在 shots[] 里应连续；缺省（旧稿 / 无场故事）= 单一隐式场，表不显组头。场的标题和顺序在
   * `StoryboardPlan.scenes`；引用了 scenes 里不存在的 id 时表层按出现顺序补隐式组头，不丢镜头。
   */
  sceneId: cell(z.string().min(1).optional().describe('Scene id; omit when the story has no scene grouping.'), {
    ask: { whole: z.string().min(1).optional().describe('Group adjacent shots by scene ID.'), patch: off('分场在分镜表里拖'), inApp: ['sceneId'] },
    goesWith: false, inherit: true,
  }),
  /** 照着参考片写的那一镜才有；拆解表据它把「原片这一镜」和「新的这一镜」摆在一行。 */
  learnedFrom: cell(shotLearnedFromSchema.optional(), {
    ask: {
      whole: off('照着参考片写走起草（add_shots）'),
      patch: off('照着哪几镜在写镜时定，改镜不换对应原片行'),
      inApp: off('只在 add_shots 传 filmTableId / filmRowIds / filmNote，改镜不换来处'),
    },
    goesWith: false, inherit: false,
  }),
  /**
   * 'image' = 图片镜（落 image 节点、绑图片模型）；'video' = 视频镜。盘上缺省（旧草稿）按 'video' 兜底，不加默认值。
   * 助手写整稿时省略就是 image（与说明一致，也不让外部助手无意建出更贵的视频节点），默认值只落在那一列。
   */
  shotKind: cell(z.enum(['image', 'video']).optional().describe(`Shot media kind: image or video; omitted means ${LEGACY_OMITTED_SHOT_KIND} (legacy drafts); state it explicitly.`), {
    ask: { whole: z.enum(['image', 'video']).default('image').describe('image is still. video adds duration and motion.'), patch: z.enum(['image', 'video']), inApp: ['media'] },
    goesWith: false, inherit: true,
  }),
  /**
   * 秒。视频镜 = 生成时长，落画布写进节点的 duration 参数，按所选模型的控件钳值；图片镜 = 停留时长（进时间轴时这张图停几秒）。
   * ≤0（旧 planner 对图片镜吐 0）经 `effectiveShotDurationSec` 回落到默认，别在展示 / 合计处再写字面量。
   */
  durationSec: cell(z.number().finite(), {
    ask: { whole: z.number().describe('Seconds capped by model. Stills use 0.'), patch: z.number().int().min(1).max(60), inApp: ['durationSec'] },
    goesWith: false, inherit: true,
  }),
  /** 这镜用到哪些锚（按 anchor.id 引用）。真正发出去的图看 `referenceBindings`。 */
  anchorIds: cell(z.array(z.string()), {
    ask: { whole: z.array(z.string()).describe('Referenced anchor ids.'), patch: off('改引用走起草'), inApp: ['anchorIds'] },
    goesWith: false, inherit: false,
  }),
  /**
   * 按槽的参考绑定：键 = 槽 kind（`ArchetypeReferenceSlotKind`），值 = 有序素材。`anchorIds` 是「引用了哪几张参考卡」的
   * 无类型关系，表达不了「这张放首帧、那段放参考视频」。切模式**不删**绑定：当前方式没声明的键原样保留（切回来还在）。
   */
  referenceBindings: cell(referenceBindingsSchema.optional(), {
    ask: { whole: off('参考图要先进项目，走起草'), patch: off('参考图要先进项目，走起草'), inApp: ['references'] },
    goesWith: false, inherit: false,
  }),
  /**
   * 自动引用补过的锚 id（`insertAutoMentions` 的账本）。补过一次就记在这里——用户手动删掉那枚 @，
   * 同一张参考卡不会再被补回来。
   */
  autoReferenced: cell(z.array(z.string()).optional(), {
    ask: { whole: off(NOT_FOR_AGENTS), patch: off(NOT_FOR_AGENTS), inApp: off(NOT_FOR_AGENTS) },
    goesWith: false, inherit: false,
  }),
  /** 可直接生成的提示词。视频镜的台词也写在这里（用户 2026-09-06 定，不另开一格）；图片镜里写台词会把字画进图里。 */
  prompt: cell(z.string(), {
    ask: { whole: z.string().describe('Action and camera, plus the shared style in the same words in every shot. Video: add spoken lines. Omit looks shown by a linked card.'),
      patch: nonBlankPromptSchema.describe('Replace prompt.'), inApp: ['prompt'] },
    goesWith: false, inherit: false,
  }),
  /** 片种骨架在 prompt 里的轻量标注；失效或丢失时不影响纯文本。 */
  promptSegments: cell(z.array(z.object({ key: z.string().min(1), start: z.number().int().min(0), end: z.number().int().min(0) })).optional(), {
    ask: { whole: off('标注按字数定位，走起草'), patch: off('标注按字数定位，走起草'), inApp: off('没有对应的说法') },
    goesWith: 'prompt', inherit: false,
  }),
  /** 模型在目录里的 key；没选 → 落画布用默认模型兜底。 */
  modelKey: cell(planModelChoiceShape.modelKey, {
    ask: { whole: z.string().optional().describe("User's model key. Omit for default."), patch: name, inApp: ['model'] },
    goesWith: false, inherit: true,
  }),
  /** 所选模型的供应商。身份唯一键是 `(vendor, modelKey)`：缺它时落画布只能按 key 反查，同名模型可能发去另一家。 */
  modelVendor: cell(planModelChoiceShape.modelVendor, {
    ask: { whole: z.string().optional().describe('Its provider.'), patch: name, inApp: ['model'] },
    goesWith: 'modelKey', inherit: (value, from) => (from.modelKey ? value : undefined),
  }),
  /** 模型的生成方式 id；没选 → 默认方式。 */
  modeId: cell(planModelChoiceShape.modeId, {
    ask: { whole: z.string().optional().describe('Omit for default.'), patch: name, inApp: ['modeId'] },
    goesWith: 'modelKey', inherit: true,
  }),
  /** 同一个模型的档位 id（标准 / Fast / Mini…）；没选 → 模型自己的默认档。 */
  variantId: cell(planModelChoiceShape.variantId, {
    ask: { whole: z.string().optional().describe('Such as fast or mini.'), patch: name, inApp: ['variantId'] },
    goesWith: 'modelKey', inherit: (value, from) => (from.modelKey ? value : undefined),
  }),
  /** 用户为该镜调的模型参数（档案控件键 → 值）；落画布铺进节点 meta。留空 = 用模型默认。画幅住 `aspect_ratio` 这一个键。 */
  params: cell(z.record(z.unknown()).optional(), {
    ask: { whole: z.record(generationParamValueSchema).optional().describe('Declared model keys only. Omit for defaults.'),
      patch: z.record(z.union([...generationParamValueSchema.options, z.null()])).describe('Merged by key. null resets.'), inApp: ['options', 'aspectRatio'] },
    goesWith: 'modelKey', // 只带画幅。它自己写着的画幅由 `shotAspectOverride` 认：老方案还写在模型自己的尺寸键上。
    inherit: (_value, from) => { const aspect = shotAspectOverride(from); return aspect ? { aspect_ratio: aspect } : undefined },
  }),
  /** 镜头内变化幅度（large / medium / small）。 */
  variationType: cell(z.enum(['large', 'medium', 'small']).optional(), { ask: unreadAsk, goesWith: false, inherit: false }),
  /** 机位索引：同机位的镜头共享构图。 */
  camIdx: cell(z.number().int().min(0).optional(), { ask: unreadAsk, goesWith: false, inherit: false }),
  /** 静态首帧描述。 */
  ffDesc: cell(z.string().optional(), { ask: unreadAsk, goesWith: false, inherit: false }),
  /** 静态尾帧描述。 */
  lfDesc: cell(z.string().optional(), { ask: unreadAsk, goesWith: false, inherit: false }),
  /** 运动描述。 */
  motionDesc: cell(z.string().optional(), { ask: unreadAsk, goesWith: false, inherit: false }),
  /** 衔接说明。 */
  continuity: cell(z.union([z.string(), z.number().finite(), z.record(z.unknown())]).optional(), { ask: unreadAsk, goesWith: false, inherit: false }),
  /**
   * 一镜的有序画面列表（首帧、中间帧、尾帧）。旧字段 `keyframe` 已退役，读旧项目与旧助手入参时在 `shotFrames.ts`
   * 统一迁入这里；生成画面的结果挂在画布节点 `storyboardDesignId × shotId × storyboardFrameId` 上。
   */
  frames: cell(z.array(shotFrameSchema).optional(), {
    ask: { whole: off('外部整稿面暂沿用旧首帧入参，落盘即迁入 frames'), patch: off('画面编辑走分镜表'), inApp: ['firstFramePrompt', 'firstFrameModel'] },
    goesWith: false, inherit: (value, from) => inheritShotFrames(value, from),
  }),
  /** 相邻画面对之间的过渡描述（如 Dreamina 多帧 20 张 → 19 段），按稳定帧 ID 对保存。 */
  frameTransitions: cell(z.array(frameTransitionSchema).optional(), {
    ask: { whole: off('多帧过渡在分镜表编辑'), patch: off('多帧过渡在分镜表编辑'), inApp: off('软件助手暂不直接写多帧过渡') },
    goesWith: false, inherit: false,
  }),
  /** 两帧模型下创作者手动改选的首尾帧 ID 对；未写时默认按画面顺序取首尾。 */
  endpointChoice: cell(shotEndpointChoiceSchema.optional(), {
    ask: { whole: off(NOT_FOR_AGENTS), patch: off(NOT_FOR_AGENTS), inApp: off(NOT_FOR_AGENTS) },
    goesWith: false, inherit: false,
  }),
  /** 旧 `keyframe.enabled === false`（或关闭生成首帧后）保留的可恢复草稿；不在 `frames` 中，不出图、不计费。 */
  inactiveFirstFrameDraft: cell(frameImagePlanSchema.optional(), {
    ask: { whole: off(NOT_FOR_AGENTS), patch: off(NOT_FOR_AGENTS), inApp: off(NOT_FOR_AGENTS) },
    goesWith: false, inherit: false,
  }),
  /**
   * 镜名。先留住：以后的版本写进来，这一版读一遍存一遍不会弄丢；还送不到卡上，所以外部助手两个入口都不开。
   * 软件里的助手早就有 title 这个词（画布上单独一镜用得上），写到分镜的一行上会当场回它「没存」（`SHOT_TITLE_NOT_SAVED`）。
   */
  title: cell(z.string().optional(), {
    ask: { whole: off('还送不到卡上'), patch: off('还送不到卡上'), inApp: ['title'] },
    goesWith: false, inherit: false,
  }),
} satisfies Record<string, Checked>

// ── 从表里生成 ──

type FieldRows = Readonly<Record<string, Readonly<{ schema: z.ZodTypeAny; ask: Readonly<{ whole: unknown; patch?: unknown }> }>>>
type AskedKeys<F extends FieldRows, Door extends 'whole' | 'patch'> = { [K in keyof F]: F[K]['ask'][Door] extends z.ZodTypeAny ? K : never }[keyof F]
type AskedShape<F extends FieldRows, Door extends 'whole' | 'patch'> = {
  [K in AskedKeys<F, Door>]: F[K]['ask'][Door] extends infer A extends z.ZodTypeAny ? Door extends 'patch' ? z.ZodOptional<A> : A : never
}

/** 盘上那一份的形状。 */
export function storedShape<const F extends FieldRows>(fields: F) {
  return Object.fromEntries(Object.entries(fields).map(([key, row]) => [key, row.schema])) as { [K in keyof F]: F[K]['schema'] }
}

/** 外部助手某个入口的入参形状：写了「不接」的格子不出现。改镜那一列一律可以不写（不写 = 不改）。 */
export function askedShape<const F extends FieldRows, Door extends 'whole' | 'patch'>(fields: F, door: Door): AskedShape<F, Door> {
  return Object.fromEntries(Object.entries(fields).flatMap(([key, row]) => {
    const asked = row.ask[door]
    if (!(asked instanceof z.ZodType)) return []
    return [[key, door === 'patch' ? asked.optional() : asked]]
  })) as AskedShape<F, Door>
}

export type ShotContent = z.infer<z.ZodObject<{ [K in keyof typeof SHOT_FIELDS]: (typeof SHOT_FIELDS)[K]['schema'] }>>
type ShotField = keyof ShotContent
type FollowersOf<Lead> = { [K in keyof typeof SHOT_FIELDS]: (typeof SHOT_FIELDS)[K]['goesWith'] extends Lead ? K : never }[keyof typeof SHOT_FIELDS]
/** 软件里的助手说得出的词。它的两个工具都得有，翻译成起草那一步逐个对（`draftShotsProjection`）。 */
export type InAppWord = { [K in keyof typeof SHOT_FIELDS]: (typeof SHOT_FIELDS)[K]['ask']['inApp'] extends readonly (infer Word extends string)[] ? Word : never }[keyof typeof SHOT_FIELDS]

/** `lead` 换了，跟着它失效的那几格一起清掉（交一份「这几格 = 没写」的改动）。 */
export function clearedWith<const Lead extends 'modelKey' | 'prompt'>(lead: Lead): { [K in FollowersOf<Lead>]: undefined } {
  return Object.fromEntries(Object.entries(SHOT_FIELDS).flatMap(([key, row]) => (row.goesWith === lead ? [[key, undefined]] : []))) as { [K in FollowersOf<Lead>]: undefined }
}

/** 在这一镜后面加一镜，新镜从它身上带走的那几格。空字符串当没写。 */
export function inheritFrom(shot: ShotContent): Partial<ShotContent> {
  return Object.fromEntries(Object.entries(SHOT_FIELDS).flatMap(([key, row]) => {
    const value = shot[key as ShotField]
    if (row.inherit === false || value === undefined || value === '') return []
    const inherited = typeof row.inherit === 'function' ? (row.inherit as (value: unknown, from: InheritFrom) => unknown)(value, shot) : value
    return inherited === undefined ? [] : [[key, inherited]]
  })) as Partial<ShotContent>
}
