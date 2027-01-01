import type { ArchetypeMode } from '../modelArchetypes/types'
import type { PlanAnchor, PlanReferenceBinding, PlanShot } from './storyboardPlan'
import { frameImagePlanFromSource, openingGeneratedFramePlan, shotFrameById, type ShotFrame } from './shotFrames'
import { isOrderedKeyframeSlot, type ResolvedShotFrameDisplay } from './shotFrameResolver'
import { placeShotInputs, type ShotInputPlacement } from './shotInputPlacement'
import { visualAnchorKindOfPlan } from '../visualAnchorKind'
import { resultUrl, type ResultSource } from '../canvas/canvasReferenceUrl'
import { encodeMention, hasMentions, parsePromptSegments } from './promptMentions'

/**
 * 分镜方案的**提示词编译层**：把 `StoryboardPlan` 的锚/镜头结构编译成真正下发给模型的文字
 * （定妆卡 prompt、镜头 prompt、首帧 prompt），外加同样由 prompt 派生的视觉参考顺序。
 *
 * 为什么单独一层：这些全是**纯函数**——只读 plan 和已有产物快照，编译提示词和参考图，不写节点/边/落画布参数。
 * 它们和 `storyboardPlan.ts` 里的「结构 → create_canvas_nodes 参数」是两件事，混住会让
 * 「改一句提示词措辞」和「改落画布结构」挤在同一个文件里（R9 分层）。
 *
 * 依赖方向：本文件只**按类型**回引 `storyboardPlan.ts`（`import type`，无运行期环）；
 * `storyboardPlan.ts` 反过来按值 import 这里的编译函数。
 */

/**
 * 「这把锚会生成参考图卡」的唯一谓词（materialize / 连边 / 分镜表卡面与等待判定共用）：
 * carrier=visual 且 kind 在可出图集合（style 恒文本语义，即使 carrier 被手动翻成 visual
 * 也不建节点——materialize 同一判定，卡面「生成」按钮与等待判定不得与它分裂）。
 */
export function isVisualAnchor(anchor: Pick<PlanAnchor, 'carrier' | 'kind'>): boolean {
  return anchor.carrier === 'visual' && visualAnchorKindOfPlan(anchor) !== null
}

/**
 * 「这把锚**自带素材**」的唯一谓词：自己带 URL（@ 引用素材库 / 上传的文件），
 * 或指着画布上一个已经出了图的节点（结果即收：用作… → 设为首帧 / 存为参考）。
 *
 * 自带素材的锚**不需要再生成一张参考卡**，所以 materialize 从不给它建节点
 * （`storyboardPlan.ts` 的建卡两处 + 连边一处），执行时素材要么随 params 走 URL、
 * 要么随边从源节点走。
 *
 * 为什么必须只有一份（2026-09-18 根因）：行状态层曾另写一份判据——「这张锚的 URL 有没有
 * 落进本行模式某个吃图槽的 `referenceBindings`」——去决定要不要等它。@ 引用与结果即收
 * 两条路都不写 `referenceBindings`，没钉模型的行更连槽都没有，于是同一张锚在执行层
 * 「素材已就位」、在状态层「等参考图」：批量把该行排除、页脚照着报数、参考卡带写「N 镜在等它」。
 * 两份判据回答同一个问题就必然漂，这里收成一份。
 */
export function anchorCarriesOwnMaterial(anchor: Pick<PlanAnchor, 'referenceUrl' | 'referenceSourceNodeId'>): boolean {
  return Boolean(anchor.referenceUrl || anchor.referenceSourceNodeId)
}

/**
 * 定妆卡/场景卡提示词构造（R6 调研落地：把图当「版面/网格」描述，先锁身份再列视图，
 * 中性背景+平光+小标签，多视图+多变体集中一张图，整张喂参考视频）。GPT Image 2 尤擅此类多面板版面。
 * 视觉锚（character/scene/prop）→ 卡片大图；变体（成年/童年、白天/夜晚…）拼进「变体行」。
 */
/**
 * 锚的「身份描述段」：**就是描述框里的字**（`anchor.description`，创作区参考卡的描述框、Agent 起草时写的那段），
 * 一个字不丢、不换——风格词（写实 / 动漫…）写在框里就一定发出去。
 *
 * 以前有 static / dynamic 结构化特征就只发这两个字段、整段丢掉 description（用户 10-29 的「定妆卡出了没要的画风」：
 * 风格写在 description 里，被这里丢了，创作区描述框怎么改出站都不变）。static / dynamic 是 description 的结构化细化，
 * 只留在节点 meta 里给身份轴 / 冻结门用，**不再追加进提示词**——框里看不到的字不许发（同镜头行 `compileShotOutbound` 的规则）。
 * 只有 description 为空的旧数据（旧草稿只有结构化字段）才退回发 static / dynamic，保持升级前逐字相同。
 */
function anchorIdentityBody(anchor: PlanAnchor): string {
  const description = anchor.description.trim()
  if (description) return description
  const staticFeatures = (anchor.staticFeatures || '').trim()
  const dynamicFeatures = (anchor.dynamicFeatures || '').trim()
  return [
    staticFeatures ? `身份特征（跨镜保持一致）：${staticFeatures}` : '',
    dynamicFeatures ? `服装与状态：${dynamicFeatures}` : '',
  ].filter(Boolean).join('\n')
}

export function buildAnchorSheetPrompt(anchor: PlanAnchor): string {
  const name = anchor.name.trim()
  const desc = anchorIdentityBody(anchor)
  const variantLine =
    anchor.variants && anchor.variants.length
      ? `\nVariants: ${anchor.variants.map((v) => v.trim()).filter(Boolean).join(', ')} (show each variant in its own labeled panel).`
      : ''
  if (anchor.kind === 'scene') {
    return [
      'Environment reference sheet. Landscape layout, clearly separated panels, small labels below each panel, consistent color palette and lighting.',
      `The same location "${name}": ${desc}`,
      'Views: 1) distant establishing view 2) close-up detail 3) overhead view 4) three-quarter view.' + variantLine,
      'Requirements: keep the same location and visual style consistent across panels; avoid people, style drift, and merged panels.',
    ].join('\n')
  }
  if (anchor.kind === 'prop') {
    return [
      'Prop reference sheet. White neutral background, flat lighting, clearly separated panels, small labels below each panel.',
      `The same object "${name}": ${desc}`,
      'Views: 1) front 2) side 3) close-up detail.' + variantLine,
      'Requirements: keep the same object consistent across panels; avoid scene backgrounds, style drift, and merged panels.',
    ].join('\n')
  }
  // character（默认）
  return [
    'Character reference sheet. White neutral background, flat lighting, landscape layout, clearly separated panels, small labels below each panel.',
    `The same character "${name}" must keep the same face shape, hairstyle, clothing, and identifying features across all panels: ${desc}`,
    'Views: 1) full-body front A-pose 2) side 3) back 4) three-quarter side 5) expression row (neutral / smiling / angry).' + variantLine,
    'Requirements: keep facial features and clothing consistent across panels; avoid merged panels, cross-panel drift, and scene backgrounds.',
  ].join('\n')
}

/**
 * **一镜发出去什么：全仓唯一的一个函数**（2026-09-30，「巨龙」变成人物那次的根因合同 storyboard-outbound-owner）。
 *
 * 规则只有一句：一镜发出去的 = 这一行写的提示词 + 这一行上看得见的参考图。别的什么都不加。
 *   · 提示词 = 行上那个提示词框里的字（首帧图节点 = 首帧提示词框里的字，框空了才退到这一镜的提示词框）；
 *   · 参考图 = 这一行参考列里画着的绑定（referenceBindings），不多不少。
 * 以前这里还会把「引用锚」的身份特征、文本锚的整段描述追加进提示词，并按 anchorIds 把定妆卡连成参考边——
 * 行上既看不到追加的字，也看不到那张图，用户写「巨龙」，供应商收到「巨龙 + 一个黑发女人的描述 + 她的照片」。
 * 追加与自动连图已整段删除；anchorIds 留在旧方案里只是一个不再产生任何作用的字段。
 *
 * 所有入口（行内生成 / 生成剩余 / Agent 确认框 / 放到画布 / production.materialize-storyboard）都从这里取，
 * 不许各自再拼；对等测试 shotOutbound.parity.test.ts 逐字节比它们。
 */
export type ShotOutbound = Readonly<{
  prompt: string
  /** 按槽种类分桶的有序绑定；只留有地址的。投影进节点 meta 由行的参考槽层（shotReferenceMetaPatch）按当前模式做。 */
  referenceBindings: Record<string, PlanReferenceBinding[]>
  /** 仅有序关键帧。生成图存帧 ID，上传图存规范列表中的下标，绝不另存一套地址。 */
  frameOrder?: readonly (string | number)[]
}>

export type CompileShotOutboundPart = 'shot' | 'keyframe' | { kind: 'frame'; frameId: string }

export type CompileShotOutboundOptions = {
  /** 这一行选出来的方式：带哪几张、各进哪格照它算。 */
  mode?: ArchetypeMode | null
  /** 已出图的生成画面地址表（frameId → url），供不经连边的纯出站视图与已生成多帧排序复用。 */
  frameUrls?: Readonly<Record<string, string>>
  /** 本次通过画布连边送进视频节点的画面编号集合，避免在节点 meta 中重复写入。 */
  edgeFrameIds?: ReadonlySet<string>
}

function cleanBindings(source: Record<string, PlanReferenceBinding[]> | undefined): Record<string, PlanReferenceBinding[]> {
  return Object.fromEntries(
    Object.entries(source ?? {}).map(([slot, bindings]) => [
      slot,
      (Array.isArray(bindings) ? bindings : []).filter((binding) => Boolean(binding?.url?.trim())),
    ]),
  )
}

function frameResolvedBinding(
  frame: ShotFrame,
  frameUrls: Readonly<Record<string, string>> | undefined,
): PlanReferenceBinding | null {
  if (frame.source.kind === 'asset' || frame.source.kind === 'previous-tail') {
    const url = frame.source.binding.url?.trim()
    return url ? { ...frame.source.binding, url } : null
  }
  const url = frameUrls?.[frame.id]?.trim()
  return url ? { url } : null
}

function compileTransitionPrompt(
  shot: PlanShot,
  basePrompt: string,
  display: ResolvedShotFrameDisplay,
): string {
  if (!display.supportsTransitions || display.transitionPairs.length === 0) return basePrompt
  const transitions = shot.frameTransitions ?? []
  const authored = display.transitionPairs.map((pair) => {
    const hit = transitions.find((item) => item.fromFrameId === pair.fromFrameId && item.toFrameId === pair.toFrameId)
    return hit?.prompt.trim() ?? ''
  })
  if (!authored.some(Boolean)) return basePrompt
  return authored.map((line) => line || basePrompt).filter(Boolean).join('\n')
}

/** 这次会发的画面 + 参考，按格分。同一格里画面在前；还没出图的、经画布连边送的画面不重复写进来。 */
function outboundBindings(placement: ShotInputPlacement, options: CompileShotOutboundOptions | undefined): Record<string, PlanReferenceBinding[]> {
  const bindings = { ...placement.references }
  const pictures: Record<string, PlanReferenceBinding[]> = {}
  for (const { frame, slot } of placement.pictures) {
    const binding = options?.edgeFrameIds?.has(frame.id) ? null : frameResolvedBinding(frame, options?.frameUrls)
    if (binding) (pictures[slot] ??= []).push(binding)
  }
  for (const [slot, list] of Object.entries(pictures)) bindings[slot] = [...list, ...(bindings[slot] ?? [])]
  return bindings
}

export function compileShotOutbound(
  shot: PlanShot,
  part: CompileShotOutboundPart,
  options?: CompileShotOutboundOptions,
): ShotOutbound {
  if (part === 'keyframe') {
    const target = openingGeneratedFramePlan(shot) ?? undefined
    return { prompt: target?.prompt?.trim() || shot.prompt.trim(), referenceBindings: cleanBindings(target?.referenceBindings) }
  }
  if (typeof part === 'object' && part.kind === 'frame') {
    const frame = shotFrameById(shot, part.frameId)
    const target = frame?.source.kind === 'generate' ? frameImagePlanFromSource(frame.source) : undefined
    return { prompt: target?.prompt?.trim() || shot.prompt.trim(), referenceBindings: cleanBindings(target?.referenceBindings) }
  }

  const placement = placeShotInputs(shot, options?.mode)
  const referenceBindings = outboundBindings(placement, options)
  const outbound = { prompt: compileTransitionPrompt(shot, shot.prompt.trim(), placement.display), referenceBindings }
  // 进同一格的画面有的已经有图、有的还没出，画布会把先后排乱（首尾对调）：记下镜内顺序，发之前按它排。
  const listed = placement.pictures.filter(({ slot }) => slot === 'image_ref')
  const mixed = new Set(listed.map(({ frame }) => frame.source.kind === 'generate')).size > 1
  if (!listed.length || options?.frameUrls || !(mixed || options?.mode?.slots.some(isOrderedKeyframeSlot))) return outbound
  const uploads = [...new Set(referenceBindings.image_ref?.map((binding) => binding.url))]
  const frameOrder = listed.map(({ frame }) => frame.source.kind === 'generate' ? frame.id : uploads.indexOf(frame.source.binding.url.trim()))
  return { ...outbound, frameOrder }
}

const fullUrlMaps = new WeakMap<readonly ResultSource[], ReadonlyMap<string, string>>()
/** 画布上每张图的小图地址 → 原图地址。一份画布只算一次：改一处方案要把每一镜都投影一遍。 */
function thumbnailToFullUrlMap(nodes: readonly ResultSource[]): ReadonlyMap<string, string> {
  const known = fullUrlMaps.get(nodes)
  if (known) return known
  const map = new Map<string, string>()
  fullUrlMaps.set(nodes, map)
  for (const node of nodes) {
    for (const entry of [...(node.history ?? []), node.result]) {
      if (!entry) continue
      const thumb = typeof entry.thumbnailUrl === 'string' ? entry.thumbnailUrl.trim() : ''
      const full = resultUrl(entry)
      if (thumb && full && thumb !== full) map.set(thumb, full)
    }
  }
  return map
}

/** 一段词里的 @ 若还指着小图，换成原图。画布上自己改过的词和方案里的词用同一条。 */
export const upgradePromptReferenceUrls = (prompt: string, nodes: readonly ResultSource[]): string =>
  upgradeMentionUrls(prompt, thumbnailToFullUrlMap(nodes))

/** Existing canvas uploads use the same old-thumbnail identity as saved plan bindings. Parked URLs keep their stored identity. */
export function upgradeCanvasReferenceImages(list: readonly string[], parked: ReadonlySet<string>, nodes: readonly ResultSource[]): string[] {
  const map = thumbnailToFullUrlMap(nodes)
  return list.map(url => parked.has(url) ? url : map.get(url) ?? url)
}

function upgradeMentionUrls(prompt: string, map: ReadonlyMap<string, string>): string {
  if (!prompt || !hasMentions(prompt)) return prompt
  let changed = false
  const next = parsePromptSegments(prompt).map((segment) => {
    if (segment.type !== 'mention') return segment.value
    const upgraded = map.get(segment.url)
    if (upgraded && upgraded !== segment.url) {
      changed = true
      return encodeMention(upgraded)
    }
    return encodeMention(segment.url)
  }).join('')
  return changed ? next : prompt
}

function upgradeReferenceBindings(
  bindings: PlanShot['referenceBindings'],
  map: ReadonlyMap<string, string>,
): PlanShot['referenceBindings'] {
  if (!bindings) return bindings
  let changed = false
  const next: Record<string, PlanReferenceBinding[]> = {}
  for (const [slotKey, bucket] of Object.entries(bindings)) {
    if (!Array.isArray(bucket)) { next[slotKey] = bucket; continue }
    const seen = new Set<string>()
    const upgradedBucket: PlanReferenceBinding[] = []
    for (const binding of bucket) {
      const upgraded = binding?.url ? map.get(binding.url) : undefined
      const url = upgraded ?? binding?.url
      if (upgraded && upgraded !== binding.url) changed = true
      if (url && seen.has(url)) { changed = true; continue }
      if (url) seen.add(url)
      upgradedBucket.push(upgraded && upgraded !== binding.url ? { ...binding, url } : binding)
    }
    next[slotKey] = upgradedBucket
  }
  return changed ? next : bindings
}

/**
 * 老项目兼容（只在生成/草稿阶段运行，不在打开项目时改盘）：
 * 方案里绑定的参考图、提示词里的 @、画面计划里的绑定若仍存着画布节点的小图地址（result.thumbnailUrl），
 * 按画布节点认回对应的原图地址（result.url），两处一起换以保持 @imageN 编号一致；
 * 节点已删、认不回来的照旧用小图发，不报错拦住。
 */
export function upgradeShotReferenceUrls(shot: PlanShot, nodes: readonly ResultSource[]): PlanShot {
  const map = thumbnailToFullUrlMap(nodes)
  if (map.size === 0) return shot
  const prompt = upgradeMentionUrls(shot.prompt, map)
  const referenceBindings = upgradeReferenceBindings(shot.referenceBindings, map)
  let framesChanged = false
  const frames = shot.frames?.map((frame) => {
    if (frame.source.kind === 'generate') {
      const framePrompt = upgradeMentionUrls(frame.source.prompt, map)
      const frameBindings = upgradeReferenceBindings(frame.source.referenceBindings, map)
      if (framePrompt === frame.source.prompt && frameBindings === frame.source.referenceBindings) return frame
      framesChanged = true
      return {
        ...frame,
        source: {
          ...frame.source,
          prompt: framePrompt,
          ...(frameBindings !== undefined ? { referenceBindings: frameBindings } : {}),
        },
      }
    }
    const bindingUrl = frame.source.binding.url
    const upgraded = bindingUrl ? map.get(bindingUrl) : undefined
    if (!upgraded || upgraded === bindingUrl) return frame
    framesChanged = true
    return { ...frame, source: { ...frame.source, binding: { ...frame.source.binding, url: upgraded } } }
  })
  let transitionsChanged = false
  const frameTransitions = shot.frameTransitions?.map((transition) => {
    const nextPrompt = upgradeMentionUrls(transition.prompt, map)
    if (nextPrompt === transition.prompt) return transition
    transitionsChanged = true
    return { ...transition, prompt: nextPrompt }
  })
  if (prompt === shot.prompt && referenceBindings === shot.referenceBindings && !framesChanged && !transitionsChanged) return shot
  return {
    ...shot,
    prompt,
    ...(referenceBindings !== undefined ? { referenceBindings } : {}),
    ...(framesChanged ? { frames } : {}),
    ...(transitionsChanged ? { frameTransitions } : {}),
  }
}
