import type { PlanModelChoice, PlanShot, StoryboardPlan } from './storyboardPlan'
import { storyboardProfileForKey } from './storyboardProfiles'
import { ASPECT_RATIO_SEMANTIC_KEY, aspectRatioControlsOf, aspectRatioParameter, authoredRatioOf, placeAspectRatio, shapeControlKey, type AspectRatioControlLike } from '../aspectRatioValue'
import { resolveModelArchetype, variantRecordedInMeta } from '../modelArchetypes'
import { clampToRange, isParamValueAllowed, numericRangeOf } from '../videoCapabilities/paramConstraints'
import type { ModelParameterControl } from '../videoCapabilities/types'

/**
 * 「整片默认 → 逐镜生成参数」的**单一 owner**（设计合同 v6 §2.4.1，2026-09-05 用户拍板；
 * 2026-09-12 从「画幅作用域」推广成「整片级设置作用域」）。
 *
 * 为什么单独一层：v5 把画幅当逐镜参数——只有 `PlanShot.params.aspect_ratio` 一处在写，
 * 整片画幅选择器当时其实是「把同一个值抄进每一行」。于是"这一镜真的不一样"和
 * "这一镜只是继承了整片默认"在数据上长得一模一样，UI 分不出来，只能每行常驻一枚
 * 永远显示同一个值的胶囊（95% 的行里零信息量）。
 *
 * v6 把它拆成两段：**整片默认住 plan（`StoryboardPlan.aspectRatio`）、行级覆盖住 shot**。
 * 这一层是这两段的唯一读写口——UI 不许自己写 `shot.params.aspect_ratio`，也不许自己判
 * "读哪一个"（那正是 R14.1 说的第二份定义）。
 *
 * 旧 plan 怎么办（读时迁移，不写迁移脚本）：`plan.aspectRatio` 缺省时，整片默认**从全镜共同值
 * derive**——旧 plan 全镜都写着 9:16，于是默认就是 9:16、没有一行算覆盖，行为与今天一致。
 * 第一次改整片默认时（`setPlanDefaultAspect`）才把"当时在继承的那些行"的冗余值清掉。
 *
 * ## 2026-09-12：为什么这一层现在还负责**落画布**
 *
 * v6 只做对了一半：`plan.aspectRatio` 是真相源没错，但**只有分镜表 UI 在读它**。落画布那两条路
 * （`storyboardPlan.buildShotRowNodes` 建节点、`storyboardProjection.projectShotNode` 写回节点）
 * 各自直接铺 `shot.params`，于是"继承整片默认"的行——也就是 95% 的行——落到画布上**不带
 * `aspect_ratio`**，静默回落成模型档案默认（`auto` / `16:9`）。用户在整片画幅上设成 9:16、
 * 表里每一格也画成竖的，出片仍是横的：**界面显示的和请求体携带的是两份真相**。
 *
 * 根因不是"少合并了一个键"，而是**这一层只导出了给 UI 看的 getter，没导出给请求体用的 resolver**。
 * 所以修法不是在落画布那两处各补一句 `aspect_ratio`（那是把第三、第四份定义再造出来），而是
 * 让这一层给出**唯一的** `resolveShotParams` / `resolveKeyframeParams`，两条路都只准调它。
 *
 * ## 加一条整片级设置要动哪里
 *
 * 只动 `FILM_DEFAULTS` 一张表：登记「plan 上住在哪 / 落到哪个参数键 / 行级覆盖写在哪」。
 * 落画布、写回节点、表格显示三条路都从这张表 derive，不需要各自再记得一次。
 * `check:storyboard-owner` 会核验：表里每个键都在 `storyboardPlanSchema` 里有落脚点，
 * 且两条落地路径都没有绕过 resolver 直接铺 `shot.params`。
 */


/**
 * 一条整片级设置的登记。
 *
 * `planValue` 读 plan 那一段（`''` = 还没定，交给模型档案默认——**不编一个值**）；
 * `shotOverride` 读行那一段（`null` = 这一行没写，跟随整片默认）。
 * 两段的"生效值"永远是 `shotOverride ?? planValue`，不许有第三种读法。
 */
type FilmDefaultSpec = {
  /** 落进节点 params 的**语义槽**。画幅的槽叫 `aspect_ratio`，但它不是哪一家的参数名：落地那一层
   *  （`buildPlannedNodeMeta` → `placeAspectRatio`）按这一镜模式的比例控件翻成真实键（Z-Image 叫 `size`），
   *  没有这一档就用同方向最接近的（21:9 → 16:9），这个模式没有画幅可选才诚实缺席。槽里一直记创作者的原话。 */
  readonly paramKey: string
  /** 它在 `StoryboardPlan` 上住的字段名。门岗据此核验方案 schema 与工具 envelope 都有这个键——
   *  少一个 = 规划师写的整片值在解析那一刻被静默丢弃（这一族 bug 的第二个出口）。 */
  readonly planKey: keyof StoryboardPlan & string
  /** 整片默认值（`''` = 未定）。 */
  readonly planValue: (plan: StoryboardPlan) => string
  /** 这一行自己写着的值（`null` = 没写）。 */
  readonly shotOverride: (shot: PlanShot) => string | null
  /** 这一镜发出去的就是这个值吗（显示必须等于请求：用了最接近的、或落不下的，界面要如实说）。 */
  readonly placeable: (value: string, controls: readonly AspectRatioControlLike[]) => boolean
}

/** 自己带画幅的一行：镜头或参考卡。 */
type AspectRow = PlanModelChoice & { params?: Record<string, unknown> }

/**
 * 这一行**自己写着的**画幅（没写 → null）。注意「写着」不等于「覆盖」：和整片默认一样的不算，见 overriddenAspectCount。
 * 家是 `aspect_ratio` 槽；老方案和没有档案的自接模型还写在真实键上（`size: '720x1280'`），一样算它自己的——
 * 不认的话，整片默认会把创作者选的竖图盖成横的，换模型也会丢。
 */
export function shotAspectOverride(row: AspectRow): string | null {
  const { aspect_ratio: slot, ...rest } = row.params ?? {}
  const written = aspectRatioParameter(rest, 'recommendation')
  const raw = !written ? slot : shotModeControls(row) ? foldRatioIntoSlot({ ...row.params }, row).aspect_ratio : slot ?? written
  return typeof raw === 'string' && raw ? raw : null
}

/** 全镜共同的画幅（不一致或空 → ''）——只作为旧 plan 缺省 `plan.aspectRatio` 时的读时回退。 */
function commonShotAspect(plan: StoryboardPlan): string {
  if (plan.shots.length === 0) return ''
  const first = shotAspectOverride(plan.shots[0]) ?? ''
  return plan.shots.every((shot) => (shotAspectOverride(shot) ?? '') === first) ? first : ''
}

/**
 * 片种模板声明的画幅（短剧 9:16 / 自由格式 16:9）。
 *
 * 只在方案**显式选了片种**时才算数：`storyboardProfileForKey(undefined)` 会回落 free-form 的
 * 16:9，拿它当兜底等于替每一份没选片种的方案硬定横屏——那是"编一个值"，正是这一族 bug 的成因。
 */
function profileDefaultAspect(plan: StoryboardPlan): string {
  if (plan.storyboardProfile) return plan.storyboardProfile.aspect || ''
  if (plan.profileKey) return storyboardProfileForKey(plan.profileKey).aspect || ''
  return ''
}

/** 整片默认画幅（整片画幅那枚胶囊显示的值；'' = 还没定，按模型默认走）。 */
export function planDefaultAspect(plan: StoryboardPlan): string {
  // 显式设过 → 就是它（含显式设成 '' = 交回模型默认）。没设过才按「全镜共同值 → 片种声明」derive。
  return plan.aspectRatio ?? (commonShotAspect(plan) || profileDefaultAspect(plan))
}

/**
 * 登记表：加一条整片级设置就在这里加一行。
 *
 * 今天只有画幅一条真的住在 plan 上。类型 / 模型 / 时长没有"整片"入口（逐镜各改各的；早先的批量编辑已删），它们在数据上就是逐镜值、没有第二段作用域，
 * 因此不属于这张表——落画布时本来就随 `shot.*` 一起走。把它们塞进来等于再造一遍 v5 那个
 * "抄进每一行"的老问题。见 `docs/plan/2026-09-12-storyboard-plan-defaults-passthrough.md` 的普查表。
 */
const FILM_DEFAULTS: readonly FilmDefaultSpec[] = [
  { paramKey: 'aspect_ratio', planKey: 'aspectRatio', planValue: planDefaultAspect, shotOverride: shotAspectOverride,
    placeable: (value, controls) => placeAspectRatio({ aspect_ratio: value }, controls).outcome === 'placed' },
]

/** 登记在案的整片级参数键（门岗与 UI 说明共用；不要在别处手抄这份清单）。 @internal 只给测试用 */
export const FILM_DEFAULT_PARAM_KEYS: readonly string[] = FILM_DEFAULTS.map((spec) => spec.paramKey)

/** 登记在案的整片级 plan 字段名（`check:storyboard-owner` 拿它去核验两处 schema）。 @internal 只给测试用 */
export const FILM_DEFAULT_PLAN_KEYS: readonly string[] = FILM_DEFAULTS.map((spec) => spec.planKey)

/** 这一行**生效**的画幅（覆盖优先，否则整片默认）——画面格几何、请求体都读这一个。 */
export function effectiveShotAspect(plan: StoryboardPlan, shot: PlanShot): string {
  return shotAspectOverride(shot) ?? planDefaultAspect(plan)
}

/** 真的覆盖了画幅的行数：写了、且和默认不同（整片画幅旁那句"已覆盖画幅的 N 镜不跟着变"读它）。 */
export function overriddenAspectCount(plan: StoryboardPlan): number {
  const film = planDefaultAspect(plan)
  return plan.shots.filter((shot) => ![null, film].includes(shotAspectOverride(shot))).length
}

/**
 * 这一镜**发出去时真正携带**的生成参数（落画布建节点、写回节点、以及任何要展示"会发什么"的地方
 * 都只准调这一个）。
 *
 * 语义就一条：`行写了的 ?? 整片默认 ?? 什么都不带`。第三段是关键——整片默认为空时**不编一个值**，
 * 参数键干脆缺席，由模型档案自己的默认接管（`buildPlannedNodeMeta` 先铺 mode 默认再盖合法覆盖）。
 * 供应商没有这个控件（如 MiniMax H3 首帧路没有画幅控件）时，这个键同样会在那一层被丢掉——
 * 那是诚实缺席，UI 侧用 `unsupportedFilmDefaultKeys` 如实说明，而不是显示一个发不出去的值。
 */
export function resolveShotParams(plan: StoryboardPlan, shot: PlanShot): Record<string, unknown> {
  return withFilmDefaults(plan, shot, shot.params, shot)
}

/**
 * 图片+视频镜的**首帧图节点**携带的生成参数。首帧图必须和它喂的那条视频同画幅——否则首帧被裁/被拉，
 * 运动落点从第一帧就偏了。所以首帧自己没写时跟这一镜的画幅（这一镜没写再跟整片；首帧模型没有该控件时照样诚实缺席）。
 */
export function resolveKeyframeParams(plan: StoryboardPlan, shot: PlanShot): Record<string, unknown> {
  const keyframe = shot.keyframe?.enabled === true ? shot.keyframe : {}
  return withFilmDefaults(plan, shot, keyframe.params, keyframe)
}

function withFilmDefaults(
  plan: StoryboardPlan,
  shot: PlanShot,
  base: Record<string, unknown> | undefined,
  model: PlanModelChoice,
): Record<string, unknown> {
  const params = foldRatioIntoSlot(base ?? {}, model)
  for (const spec of FILM_DEFAULTS) {
    // 这一份自己写了就用它自己的；没写跟这一行，行也没写才跟整片。
    if (params[spec.paramKey]) continue
    const value = spec.shotOverride(shot) ?? spec.planValue(plan)
    if (value) params[spec.paramKey] = value
  }
  return params
}

/**
 * 这一行**不照原样发**的整片默认键：该 mode 没有这个控件，或没有这一档、发的是最接近的。
 *
 * 存在的理由：显示必须等于请求。整片画幅设成 9:16 而这一镜跑的是没有画幅控件的模式时，
 * 那个 9:16 在 `buildPlannedNodeMeta` 会被丢掉——界面上就不能继续把它画成竖的、当没事发生。
 * 参数只要 `{ key }` 这个结构（不绑具体档案类型），调用方把 `mode.params` 递进来即可。
 */
export function unsupportedFilmDefaultKeys(
  plan: StoryboardPlan,
  shot: PlanShot,
  controls: readonly ModelParameterControl[] | null | undefined,
): string[] {
  if (!controls) return [] // 无模型/无档案 → 无契约可判，不瞎报。
  // 判据与落地那一层同一个（`placeAspectRatio`）：比例控件叫什么键都认，像素档按同档挑，落不下才算不支持。
  const ratioControls = aspectRatioControlsOf(controls)
  return FILM_DEFAULTS
    .filter((spec) => {
      const value = spec.shotOverride(shot) ?? spec.planValue(plan)
      return Boolean(value) && !spec.placeable(value, ratioControls)
    })
    .map((spec) => spec.paramKey)
}

/**
 * 一镜的模型 + 档位 + 生成方式在档案里的参数控件（认不出档案 → null）。分镜这一层只靠档案判比例落在哪个键，
 * 不读目录（主进程与渲染层都能调）。
 */
export function shotModeControls(model: PlanModelChoice & Readonly<{ meta?: unknown }>): ModelParameterControl[] | null {
  if (!model.modelKey) return null
  const archetype = resolveModelArchetype({ modelKey: model.modelKey, vendorKey: model.modelVendor ?? null, meta: model.meta as never },
    { variant: model.variantId ? { variantId: model.variantId, modelId: model.modelKey } : variantRecordedInMeta(model.meta, model.modelKey) })
  const mode = archetype?.modes.find((candidate) => candidate.id === model.modeId)
    ?? archetype?.modes.find((candidate) => candidate.id === archetype.defaultModeId)
  return mode ? [...mode.params] : null
}

/**
 * 写着的秒数在这组控件里真会发出去的那一档：收得下原样，收不下取最近的（一样近取短的），没有时长控件原样。
 * 行上的秒数、合计、报价、落画布都读它——换了模型，旧模型留下的秒数不会一处写着 5、另一处按默认发 8。
 */
export function landedSeconds(controls: readonly ModelParameterControl[] | null | undefined, seconds: number): number {
  const control = controls?.find((candidate) => candidate.key === 'duration')
  const range = numericRangeOf(control)
  return !control || !range || isParamValueAllowed(control, seconds) ? seconds : clampToRange(seconds, range).value
}

/**
 * 一镜参数里的比例收进分镜的比例槽（`aspect_ratio`）——**分镜方案里比例只有这一个家**，表格、整片默认、
 * 行级覆盖读写的都是它；落画布时再按模式翻成真实键（`placeAspectRatio`）。
 *
 * 收两种写法：Agent 的语义键 `aspectRatio`，以及这个模式真实的比例键（Agent 起草时宿主已翻成 `size` 之类）。
 * 不收的话，同一镜的比例会同时住两个键，整片默认一改就分不清谁是这一镜自己的值。
 */
export function foldRatioIntoSlot(
  params: Readonly<Record<string, unknown>>,
  model: PlanModelChoice,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...params }
  const controls = aspectRatioControlsOf(shotModeControls(model) ?? [])
  const realKey = shapeControlKey(controls)
  const semantic = out[ASPECT_RATIO_SEMANTIC_KEY]
  if (semantic !== undefined) {
    delete out[ASPECT_RATIO_SEMANTIC_KEY]
    if (realKey && realKey !== 'aspect_ratio') delete out[realKey]
    out.aspect_ratio = semantic
  } else if (realKey && realKey !== 'aspect_ratio' && out[realKey] !== undefined) {
    const { [realKey]: landed, ...rest } = out
    delete out[realKey]
    out.aspect_ratio = authoredRatioOf(landed, controls, rest)
  }
  return out
}

/** 把画幅写给这一行（null = 拿掉）。老方案写在真实键上的那份先收走：两处并排放着，发出去的会是旧的。 */
export function withOwnAspect<T extends AspectRow>(row: T, aspect: string | null): T {
  const { aspect_ratio: _dropped, ...rest } = foldRatioIntoSlot(row.params ?? {}, row)
  if (aspect) return { ...row, params: { ...rest, aspect_ratio: authoredRatioOf(aspect, aspectRatioControlsOf(shotModeControls(row) ?? []), row.params) } }
  if (Object.keys(rest).length > 0) return { ...row, params: rest }
  const { params: _params, ...bare } = row
  return bare as T
}

/**
 * 改了一行之后，它自己定的画幅还在。画幅是创作者给**这一镜 / 这张卡**定的，不是哪个模型的参数：换类型、换模型、换方式
 * 会收掉旧模型的参数，画幅跟着这一行走（记原话，新模型没有这一档时落地取最接近的）。要收回只有 `setShotAspectOverride` 一个口。
 */
export function keepOwnAspect<T extends AspectRow>(before: T, after: T): T {
  const own = shotAspectOverride(before)
  return own === null || shotAspectOverride(after) !== null ? after : withOwnAspect(after, own)
}

/**
 * 改整片默认画幅：**继承的行跟着变，已覆盖的行原样不动**（合同 §2.4.1 的那句承诺）。
 * 实现上"跟着变"不是把新值抄进每一行，而是把那些行残留的旧默认值**清掉**——继承是
 * 读时算出来的，抄一遍就又造回了第二份真相。
 */
export function setPlanDefaultAspect<P extends StoryboardPlan>(plan: P, aspect: string): P {
  const previousDefault = planDefaultAspect(plan)
  return {
    ...plan,
    aspectRatio: aspect,
    shots: plan.shots.map((shot) => {
      const override = shotAspectOverride(shot)
      if (override === null) return shot
      // 旧值 = 当时的默认 → 它本来就是"继承"，清掉让它跟着新默认走。
      return override === previousDefault ? withOwnAspect(shot, null) : shot
    }),
  }
}

/** 新写成的方案还说不出整片画幅时，补上调用方给的那个（时间轴上人选的）。`''` = 明说交给模型默认，不补；存着的旧方案不许走这里。 */
export function withDefaultStoryboardAspect(plan: StoryboardPlan, defaultAspectRatio: string): StoryboardPlan {
  const aspectRatio = defaultAspectRatio.trim()
  if (!aspectRatio || plan.aspectRatio !== undefined || planDefaultAspect(plan)) return plan
  return { ...plan, aspectRatio }
}

/** 先落参考卡时整片画幅只是补上的默认值；第一批镜头说的是同一个画幅，整片就是它。各说各的就不动。 */
export function adoptSharedShotAspect<P extends StoryboardPlan>(plan: P): P {
  const said = commonShotAspect(plan)
  return said ? setPlanDefaultAspect(plan, said) : plan
}

/** 行级覆盖：传画幅 = 覆盖；传 null = 收回覆盖（跟随整片默认，底栏那枚胶囊随之消失）。 */
export function setShotAspectOverride<P extends StoryboardPlan>(plan: P, position: number, aspect: string | null): P {
  if (position < 0 || position >= plan.shots.length) return plan
  const next = withOwnAspect(plan.shots[position], aspect)
  const own = shotAspectOverride(next) === planDefaultAspect(plan) ? withOwnAspect(next, null) : next
  return { ...plan, shots: plan.shots.map((shot, index) => (index === position ? own : shot)) }
}
