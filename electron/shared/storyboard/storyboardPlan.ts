/**
 * 「分镜方案」中间表示（IR）—— 剧本→方案文档→确认→落画布 主链路的中枢。
 * 方案：`docs/plan/2026-06-13-storyboard-plan-document-flow.md`（§1.1 字段、决策 B=结构化字段视图）。
 *
 * planner 第一手产出这个**结构化对象**（不是自由文本），创作区把它渲染成可改的字段卡
 * （字段直接绑这个对象，改字段即改对象，无「文字→结构」解析），用户确认后
 * `storyboardPlanToCreateNodesArgs` 把它转成 create_canvas_nodes 参数落画布。
 */

import type { ShotContent } from './shotFields'

/** 锚类型：跨镜头要一致的东西。character/scene/prop 会出图；style 只在旧项目里还有，不再新建。 */
export type PlanAnchorKind = 'character' | 'scene' | 'prop' | 'style'

/** 载体：视觉锚=生成参考图挂参考槽；文本锚只在旧项目里还有，它的字不会发给模型（`compileShotOutbound` 只发这一镜的提示词和图）。 */
export type PlanAnchorCarrier = 'visual' | 'text'

export type StoryboardPromptSkeletonSegment = {
  key: string
  label: string
  kind: 'enum'
  options: string[]
}

export type StoryboardProfile = {
  aspect: string
  dialogue: boolean
  promptSkeleton: StoryboardPromptSkeletonSegment[]
}

/** 可丢失的文本 range 标注；prompt 本身永远是唯一真相。 */
export type PromptSegmentRange = { key: string; start: number; end: number }

/**
 * 一行（镜头 / 参考卡 / 首帧图）选的模型：四个字段一起存、一起抄、一起清。
 * 抄一行到另一处只用 `planModelChoiceOf`——逐字段手抄时少抄一个，就是「选了 Mini、发出去的是 Fast」（2026-12-26）。
 */
export type PlanModelChoice = {
  /** 模型在目录里的 key；没选 → 落画布用默认模型兜底。 */
  modelKey?: string
  /**
   * 所选模型的**供应商** key。身份唯一键是 `(vendor, modelKey)`——同名模型来自不同供应商是两个模型；
   * 缺它时落画布只能按 key 反查、命中目录里第一家（2026-09-03 真实付费走查实测：选 APIMart 却发去 code-newcli-com）。
   */
  modelVendor?: string
  /** 模型的生成方式 id（随 modelKey 一起）；没选 → 默认方式。 */
  modeId?: string
  /** 同一个模型的档位 id（标准 / Fast / Mini…）；没选 → 模型自己的默认档。只在选了 modelKey 时有意义。 */
  variantId?: string
}

/** 只抄选过的字段（缺席的不写成 undefined，旧方案存回去一个字不多）。 */
export function planModelChoiceOf(row: PlanModelChoice): PlanModelChoice {
  const { modelKey, modelVendor, modeId, variantId } = row
  return {
    ...(modelKey ? { modelKey } : {}), ...(modelVendor ? { modelVendor } : {}),
    ...(modeId ? { modeId } : {}), ...(variantId ? { variantId } : {}),
  }
}

export type PlanAnchor = PlanModelChoice & {
  /** 稳定 id；落画布时直接当 create_canvas_nodes 的 clientId。 */
  id: string
  kind: PlanAnchorKind
  /** 「林夏」「天台」「红书包」「全片风格」——镜头按名引用、也是卡片标题。 */
  name: string
  /** 标准描述：视觉锚 → 卡片/定妆 prompt；旧文本锚 → 只给人看。 */
  description: string
  /**
   * 身份 DNA（脸型/发色/骨相/标志物）——跨镜必须一致、是身份轴对照的基准（W2 圣经 static 层）。
   * 由分镜规划师从全资产大师 V3.0 资产卡的「基础面容锚点」填。落画布写进 node.meta.staticFeatures；
   * 与 description 并存时提示词正文只用 description（框里的字），static 不追加进提示词；description 为空的旧草稿才退回用它。
   */
  staticFeatures?: string
  /**
   * 服装/配饰/状态（允许跨镜变，不进身份匹配）——W2 圣经 dynamic 层（ViMax：身份只看 static、服装 dynamic 可换）。
   * 由规划师从 V3.0 资产卡的「服装层次/特殊状态」填。落画布写进 node.meta.dynamicFeatures。
   */
  dynamicFeatures?: string
  carrier: PlanAnchorCarrier
  /** 旧字段：没有任何地方读它，随旧项目原样存回。 */
  scope?: 'all' | 'selective'
  /**
   * 同一锚要在「一张定妆卡/场景卡」里并列呈现的变体/状态（用户拍板：AI 猜 + 手改）。
   * 角色：如「成年」「童年」「战损」；场景：如「白天远景」「夜晚近景」。
   * 落画布时拼进卡片提示词的「变体行」，让多视图+多变体集中在一张图里、整张喂参考。
   */
  variants?: string[]
  /** @ 引用绑定的来源事实；关系本身仍只存在于 PlanShot.anchorIds。 */
  referenceUrl?: string
  referenceKind?: 'image' | 'video' | 'audio'
  /** 某镜结果已是画布节点时直接复用该节点，不复制成新的参考卡。 */
  referenceSourceNodeId?: string
  params?: Record<string, unknown>
  /**
   * 这张锚**自己生成时**要吃的参考（v6 §2.2：锚展开态与镜头行同一套解剖，参考列自然也同一套）。
   * 键与 `PlanShot.referenceBindings` 同为 `ArchetypeReferenceSlotKind`。
   * ⚠️ 本轮（实验室优先）只到形态与编辑；落画布时的 meta 投影是下一刀（见合同 §9.3 的债）。
   */
  referenceBindings?: Record<string, PlanReferenceBinding[]>
}

/** 一条参考绑定：url 是发送真相，其余是来源事实（供 tile 显示与「从哪来的」溯源）。 */
export type PlanReferenceBinding = {
  url: string
  /** 素材名（tile 的 caption / 缩略图加载失败时的兜底）。 */
  name?: string
  /** 引用某镜结果 / 某张参考卡时的来源节点（结果 hash 变了要能查回去）。参考卡本身也是画布节点。 */
  sourceNodeId?: string
  /** 这条绑定来自哪张锚（有则槽 caption 用锚名，浮层里能看到锚的描述）。 */
  anchorId?: string
  /**
   * **这一次引用**要模型忽略的特征（v6 §4.4，如"这镜别跟那件风衣"）。
   * 锚自己的「描述 / 要忽略的特征」住锚上（同一张锚被 5 镜引用只写一次）；这里只存**行内临时**的那份，
   * 不回写锚。参考图永远"多带了东西"——没有显式的忽略通道，用户唯一能做的是去 P 图或重拍一张更干净的参考，
   * 那是把工具的缺口转嫁成用户的活。
   */
  ignore?: string
}

/** 旧草稿里没写 shotKind 的镜头，落画布与算时长时按这个种类处理（既有行为；改它会改按镜头的花钱语义）。发给规划 LLM 的 schema 说明与落画布共用这一个常量。 */
export const LEGACY_OMITTED_SHOT_KIND = 'video' as const

/**
 * 这一镜照着参考片的哪几镜写的（画布上那张拆解表 + 表里的行）。只给人对照和让助手回头读，**从不发给出片模型**
 * （发什么只由 `compileShotOutbound` 从节点的提示词与参考算，它不读这里）。
 * `rowIds` 按参考片次序；几镜并成一镜就写几个；空 = 参考片里没有这一镜、是新片自己加的。
 * `seconds` 是这一镜在新片里占几秒（剧本写的，剪的时候裁回它）；拍几秒是节点自己的时长，型号有最短、只收整秒，常常比它长。
 * `note` 是助手写这一批镜时说的两句：第一行砍掉的多半是什么，第二行改得最大的一处。
 */
export type ShotLearnedFrom = { tableNodeId: string; rowIds: string[]; seconds?: number; note?: string }

/** 照着片子拍的一镜按剧本的秒数拆成两个：片子里占几秒、拍几秒。拍短了补不回来，所以往上取整；型号的最短、最长由准入那一层落。 */
export function filmAndClipSeconds(learned: ShotLearnedFrom, seconds: number | undefined): { learnedFrom: ShotLearnedFrom; clipSeconds?: number } {
  return seconds ? { learnedFrom: { ...learned, seconds }, clipSeconds: Math.ceil(seconds) } : { learnedFrom: learned }
}

/** 一镜：两格身份 + `SHOT_FIELDS` 里的每一格（每格是什么、归谁写，看那张表）。 */
export type PlanShot = ShotContent & {
  index: number
  /** Stable story-order identifier. Legacy plans may omit it; the converter derives `shot-${index}`. */
  shotId?: string
}

export type StoryboardPlan = {
  title: string
  anchors: PlanAnchor[]
  shots: PlanShot[]
  /**
   * 场清单（v5 场分组）：id 被 `PlanShot.sceneId` 引用，title 是组头显示名，数组序=场序。
   * 缺省 = 无分场（表按单一隐式场渲染，不显组头）。
   */
  scenes?: { id: string; title: string }[]
  /**
   * **整片默认画幅**（v6 §2.4.1，2026-09-05 用户拍板）。一部片子 95% 的镜头共享同一个画幅，
   * 所以它住在方案上、不住在每一行；行级只在"这一镜真的不一样"时写 `PlanShot.params.aspect_ratio`
   * 覆盖它。读写一律走 `storyboardShotScope.ts`（单一 owner），缺省时那层从全镜共同值 derive，
   * 旧 plan 因此不需要迁移脚本。
   */
  aspectRatio?: string
  /** 片种模板 key（如 'genre.short-drama'）；缺省 = 自由格式。骨架段/画幅默认按它 derive（C 阶段接管）。 */
  profileKey?: string
  /** 片种 profile 快照（来自 storyboardProfiles.ts 的模板表）；缺省时按 profileKey/自由文本 derive。 */
  storyboardProfile?: StoryboardProfile
  /** The exact approved script this plan was derived from. */
  sourceScriptArtifactId?: string
  sourceScriptVersion?: number
  sourceScriptHash?: string
}
