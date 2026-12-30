import { z } from 'zod'
import { LEGACY_OMITTED_SHOT_KIND, type PlanShot, type StoryboardPlan } from './storyboardPlan'
import { SHOT_FIELDS, planModelChoiceShape, referenceBindingsSchema, shotLearnedFromSchema, storedShape } from './shotFields'
import { migrateSavedShotInput } from './shotFrameResolver'
import { checkShotFrameInvariants, migrateLegacyShotKeyframeInput, savedFrameFields } from './shotFrames'
export { shotLearnedFromSchema }
import { jsonTolerantArray } from '../agentCapabilities/jsonArgTolerance'
import { admitNumber } from '../videoCapabilities/paramValue'

// 草稿面只约束编辑器可往返的结构；模型/Agent 的必填内容仅在下方严格扩展中加入。
// 参考卡和方案最外层两面都剥离历史未知键，绝不因新增键否决整个旧项目；镜头在存盘这一面原样留着（`savedShotSchema`）。
export const draftPlanAnchorSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['character', 'scene', 'prop', 'style']),
  name: z.string(),
  description: z.string(),
  staticFeatures: z.string().optional().describe('Identity features that must remain consistent across shots, such as face shape, hair, bone structure and distinguishing marks.'),
  dynamicFeatures: z.string().optional().describe('Clothing, accessories and temporary state; may vary between shots and do not define identity.'),
  // 没写就是会出图的卡。`text` 只在旧项目里还有：照旧能读、能看、能删，字不会发给模型。
  carrier: z.enum(['visual', 'text']).default('visual'),
  scope: z.enum(['all', 'selective']).optional(),
  variants: z.array(z.string()).optional().describe('Variants or states of the same anchor; omit when none are needed.'),
  referenceUrl: z.string().min(1).optional(),
  referenceKind: z.enum(['image', 'video', 'audio']).optional(),
  referenceSourceNodeId: z.string().min(1).optional(),
  ...planModelChoiceShape,
  params: z.record(z.unknown()).optional(), referenceBindings: referenceBindingsSchema.optional(),
})

const storyboardProfileSchema = z.object({
  aspect: z.string().min(1),
  dialogue: z.boolean(),
  promptSkeleton: z.array(z.object({
    key: z.string().min(1),
    label: z.string().min(1),
    kind: z.literal('enum'),
    options: z.array(z.string().min(1)),
  })),
})

/** 一镜。有哪些格、键的先后都照 `SHOT_FIELDS`，这里只加两格身份。要加一格内容，去那张表里加一行。 */
export const planShotSchema = z.object({
  index: z.number().int(),
  shotId: z.string().min(1).optional().describe('Stable shot id; the host assigns one when omitted.'),
  ...storedShape(SHOT_FIELDS),
})

/**
 * 存在盘上的一镜：这一版不认得的格子原样留着，并一次性把旧版 `keyframe` 迁入 `frames` / `inactiveFirstFrameDraft`
 * 同时校验画面不变量（帧 ID 唯一、首尾与过渡引用有效）。只给存盘、读盘和改已有的一行用；助手交来的那一面照旧不留未知键。
 */
export const savedShotSchema = z.preprocess(
  migrateSavedShotInput,
  planShotSchema.extend(savedFrameFields).passthrough().superRefine(checkShotFrameInvariants),
)

/** 助手交来的一镜：不认得的格子不留；镜名还送不到卡上，也不收。 */
export const authoredShotSchema = planShotSchema.omit({ title: true })
const parsedAuthoredShotSchema = z.preprocess(
  migrateLegacyShotKeyframeInput,
  authoredShotSchema.superRefine(checkShotFrameInvariants),
)

export const storyboardDraftPlanSchema = z.object({
  title: z.string(),
  // 容错的 owner 在 `electron/shared/agentCapabilities/jsonArgTolerance.ts`。
  // 这里以前有一份逐字重复的 `parseJsonArrayString`，而且只包了 `shots`——
  // 两份实现意味着两次要记得同时改，一次漏掉就是「主进程收得下、渲染层解不开」。
  anchors: jsonTolerantArray(z.array(draftPlanAnchorSchema)),
  shots: jsonTolerantArray(z.array(savedShotSchema)),
  scenes: z.array(z.object({ id: z.string().min(1), title: z.string() })).optional(),
  // 整片默认画幅。**必须在 schema 里**：zod 默认静默丢未知键，少这一行就等于规划师在方案顶层
  // 写的整片画幅在 parseStoryboardPlan 那一刻消失（2026-09-12 根因合同）。
  aspectRatio: z.string().optional(),
  profileKey: z.string().min(1).optional(),
  storyboardProfile: storyboardProfileSchema.optional(),
  sourceScriptArtifactId: z.string().min(1).optional(),
  sourceScriptVersion: z.number().int().positive().optional(),
  sourceScriptHash: z.string().min(1).optional(),
})

// 规划模型、Agent 作者入参、落画布仍使用严格面。内容规则只在这一侧增加。
export const planAnchorSchema = draftPlanAnchorSchema.extend({ name: z.string().min(1) })
export const storyboardPlanSchema = storyboardDraftPlanSchema.extend({
  anchors: jsonTolerantArray(z.array(planAnchorSchema)),
  shots: jsonTolerantArray(z.array(parsedAuthoredShotSchema)),
  aspectRatio: z.string().min(1).optional(),
})

/**
 * 助手能造的参考卡：只有会出图的三种（角色、场景、道具）。
 *
 * 风格、色调、画质没有卡。一镜发出去的只有这一镜的提示词和图（`compileShotOutbound`），所以这些字直接写进每一镜。
 * 上面的存盘格式照旧认旧项目里的 `style` / `carrier: 'text'` 卡；这里只管还能不能再造一张。
 * 三个模型面（写镜头的动词、制作流程的规划器、对外接口）都从这里取，不各写一份名单。
 */
export const authoredPlanAnchorSchema = planAnchorSchema.omit({ carrier: true, scope: true })
  .extend({ kind: draftPlanAnchorSchema.shape.kind.exclude(['style']) })
export const authoredStoryboardPlanSchema = storyboardPlanSchema.extend({ anchors: jsonTolerantArray(z.array(authoredPlanAnchorSchema)) })

// 编译期漂移守卫钉草稿面：每个可编辑字段必须先能持久化，严格扩展不能独占新字段。
const _schemaToType = (plan: z.infer<typeof storyboardDraftPlanSchema>): StoryboardPlan => plan
const _typeToSchema = (plan: StoryboardPlan): z.infer<typeof storyboardDraftPlanSchema> => plan
void _schemaToType
void _typeToSchema

// 上面两条互相赋值的守卫**看不见缺席的可选字段**（类型里有、schema 里没有的 `x?:` 两个方向都能赋值），
// 而 zod 会在解析时把它静默丢掉——锚的 modelKey/modelVendor 就是这样在重开项目时消失的。
// 这里按键逐个对账：手写类型里的每个键，schema 必须都有。（main #833 带来，搬家后仍钉在同一份 owner 上。）
// 镜头和它的首帧图不用对：类型和校验都从 `SHOT_FIELDS` 来，对不上的写不出来。
type MissingSchemaKeys<TType, TSchema> = Exclude<keyof TType, keyof TSchema>
type AssertNoMissingKeys<T extends never> = T
type _AnchorKeys = AssertNoMissingKeys<MissingSchemaKeys<StoryboardPlan['anchors'][number], z.infer<typeof draftPlanAnchorSchema>>>
type _PlanKeys = AssertNoMissingKeys<MissingSchemaKeys<StoryboardPlan, z.infer<typeof storyboardDraftPlanSchema>>>

export function parseStoryboardPlan(raw: unknown): StoryboardPlan {
  return reconcilePlanShotDurations(storyboardPlanSchema.parse(raw))
}

/**
 * 视频镜头的时长只有一个家：`durationSec`（行上显示、合计、落画布写进节点的都是它）。方案进门时把 `params.duration` 收掉——
 * 外来方案（`parseStoryboardPlan`）与 store 的写入口、载入（`workbenchDocumentSlice`）各调一次：
 *  · `durationSec` 大于 0：以它为准，丢掉 `params.duration`。创作者行上一直看到的、片子按的都是它（用户 2026-11-17 定，不提示）；
 *  · `durationSec` 不大于 0、`params.duration` 过得了值门且大于 0：收进 `durationSec`。助手在字符串时长档案上起草的镜头就是这个形状，
 *    0 是旧适配器没认出 `"12"` 留下的，助手写的就是 12（协调 2026-11-17 定）；
 *  · 读不出秒数：原样留着，不当 0、不当默认。
 * 图片镜头不动。纯函数，没变就返回原对象（渲染层靠引用相等省重算）。
 */
export function reconcileShotDuration<T extends Pick<PlanShot, 'shotKind' | 'durationSec' | 'params'>>(shot: T): T {
  if ((shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND) !== 'video' || !shot.params || !('duration' in shot.params)) return shot
  const { duration, ...params } = shot.params
  if (shot.durationSec > 0) return { ...shot, params }
  const seconds = admitNumber(duration)
  return seconds !== undefined && seconds > 0 ? { ...shot, durationSec: seconds, params } : shot
}

/** 整份方案逐镜过 `reconcileShotDuration`；一镜都没变就返回原方案。 */
export function reconcilePlanShotDurations<T extends { shots: readonly PlanShot[] }>(plan: T): T {
  let changed = false
  const shots = plan.shots.map((shot) => {
    const next = reconcileShotDuration(shot)
    if (next !== shot) changed = true
    return next
  })
  return changed ? { ...plan, shots } : plan
}
