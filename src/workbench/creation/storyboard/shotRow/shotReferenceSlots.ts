import { remainingReferenceCapacity } from '../../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { tagNomiError } from '../../../../../electron/shared/nomiErrorCodes'
import i18n from '../../../../i18n'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import type { AssetKind } from '../../../assets/assetTypes'
import type { ArchetypeMode, ArchetypeReferenceSlot } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanReferenceBinding, PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { referenceSlotAccept, slotAsArray } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { referenceSlotStorage } from '../../../generationCanvas/runner/referencePlacementCore'
import { isImageUploadSlot, referenceListPatch } from '../../../generationCanvas/nodes/controls/referenceList'
import { removeMention } from '../../../assets/promptMentions'
import { dropKindFromFile } from '../../../generationCanvas/model/nodeAssetDrop'
import { referencePictureRef } from '../../../../../electron/shared/referenceFailure'

/**
 * 分镜行的**按槽参考绑定**层（纯函数，可单测）。
 *
 * 为什么存在：行里以前只有 `shot.anchorIds` 这一个无类型关系袋，表达不了「这张放首帧、那段放参考视频」——
 * 于是具名槽（首/尾帧、源视频）永远填不进去、数组槽（30 图 / 10 视频 / 10 音频）被压成一个匿名「@」格。
 * 这一层把**档案声明**（kind / min / max / asArray / characterIndexed）翻译成画布节点那套已验证的
 * `AssetSlot` 描述符（P1：复用 AssetReference / AssetTile / AssetPicker，不另造一套参考槽 UI），
 * 并把绑定值投影进节点 meta（P4：请求体仍由 `buildArchetypeInputParams` 按 `inputKey`/`asArray` 构造，
 * 分镜侧不写任何供应商分支）。
 *
 * 键的选择：用 **slot.kind**（而不是 inputKey）。kind 是跨供应商稳定的语义身份；inputKey 是传输细节，
 * 同一语义槽换供应商就会变，拿它当持久化键 = 换个中转就全部丢绑定。
 */

/**
 * 绑定桶的**记录级**类型。镜头行与（v6 §2.2 展开态的）锚行共用同一套参考列解剖，
 * 所以这一层的纯函数按**绑定记录**写，不按 PlanShot 写——PlanShot 版是它薄薄的一层包装。
 */
export type ReferenceBindingMap = Record<string, PlanReferenceBinding[]>

/** 某槽当前的有序绑定（未知/缺省 → 空）。 */
export function bindingsOf(bindings: ReferenceBindingMap | undefined, slotKey: string): PlanReferenceBinding[] {
  const bucket = bindings?.[slotKey]
  return Array.isArray(bucket) ? bucket.filter((item) => Boolean(item?.url)) : []
}

/** 指着同一张图的全部绑定（认不回原件时「去掉这张」要逐个删）。 */
export function bindingsPointingAt(bindings: ReferenceBindingMap | undefined, pictureRef: string): Array<[slotKey: string, url: string]> {
  return Object.keys(bindings ?? {}).flatMap((slotKey) => bindingsOf(bindings, slotKey)
    .filter(({ url }) => referencePictureRef(url) === pictureRef)
    .map(({ url }): [string, string] => [slotKey, url]))
}

// `shotBindingValues`（v5 给 AssetReference 的 valuesByKey）已随 v6 参考列改版删除：
// 那是画布节点渲染器的输入形状（数组槽合并成一排 tile），与 v6 的「一个槽一个格」不是同一件事。
// 分镜行现在直接读 `shotBindingsOf`（见 shotReferenceCells.ts）。

type BindingAppend =
  | { status: 'added'; next: ReferenceBindingMap }
  | { status: 'wrong-kind'; accept: 'image' | 'video' | 'audio' }
  | { status: 'duplicate' }
  | { status: 'full'; max: number }

type ShotBindingAppend =
  | { status: 'added'; patch: Pick<PlanShot, 'referenceBindings'> }
  | { status: 'wrong-kind'; accept: 'image' | 'video' | 'audio' }
  | { status: 'duplicate' }
  | { status: 'full'; max: number }

/** 写回一个 bucket（保留未知键：只覆盖这一个槽，别的原样带过去）。 */
function withBucket(bindings: ReferenceBindingMap | undefined, slotKey: string, next: PlanReferenceBinding[]): ReferenceBindingMap {
  return { ...(bindings ?? {}), [slotKey]: next }
}

/**
 * 往槽里加一条绑定。三条拒绝各有其人话理由：
 * - `wrong-kind`：视频槽拒图片、图片槽拒视频（判据是 `referenceSlotAccept`，单源）；
 * - `duplicate`：同一 url 已在该槽（重复发送只是白烧钱）；
 * - `full`：到声明上限（`max` 缺省 = 供应商没公布上限 → 不拦）。
 * 单槽（asArray=false）语义是**替换**，不是「满了」——首帧就一张，再选一张就是换掉它。
 */
export function appendBinding(
  bindings: ReferenceBindingMap | undefined,
  slot: ArchetypeReferenceSlot,
  binding: PlanReferenceBinding,
  bindingKind: AssetKind,
): BindingAppend {
  const accept = referenceSlotAccept(slot.kind)
  if (bindingKind !== accept) return { status: 'wrong-kind', accept }
  const url = binding.url.trim()
  if (!url) return { status: 'duplicate' }
  const current = bindingsOf(bindings, slot.kind)
  if (!slotAsArray(slot)) {
    return { status: 'added', next: withBucket(bindings, slot.kind, [{ ...binding, url }]) }
  }
  if (current.some((item) => item.url === url)) return { status: 'duplicate' }
  if (slot.max !== undefined && current.length >= slot.max) return { status: 'full', max: slot.max }
  return { status: 'added', next: withBucket(bindings, slot.kind, [...current, { ...binding, url }]) }
}

/**
 * 一张图放进哪个槽：数组参考槽优先，其次第一个空的单张槽（首帧 → 尾帧），都满了就是第一个单张槽
 * （「+」再放就是换掉它；提示词里多出来的图不换，见 `placeReference`）。
 */
export function slotForReference(mode: ArchetypeMode | null, bindings: ReferenceBindingMap | undefined, kind: AssetKind): ArchetypeReferenceSlot | null {
  const accepting = (mode?.slots ?? []).filter((slot) => referenceSlotAccept(slot.kind) === kind)
  return accepting.find((slot) => slotAsArray(slot))
    ?? accepting.find((slot) => bindingsOf(bindings, slot.kind).length === 0)
    ?? accepting[0]
    ?? null
}

/** @internal 只给测试用 */
export function appendShotBinding(
  shot: PlanShot,
  slot: ArchetypeReferenceSlot,
  binding: PlanReferenceBinding,
  bindingKind: AssetKind,
): ShotBindingAppend {
  const result = appendBinding(shot.referenceBindings, slot, binding, bindingKind)
  return result.status === 'added' ? { status: 'added', patch: { referenceBindings: result.next } } : result
}

/** 删一条：按图认，不按位置（同一槽里一张图只有一条）。这张已经不在 → null，调用方跳过写入。 */
export function removeBinding(bindings: ReferenceBindingMap | undefined, slotKey: string, url: string): ReferenceBindingMap | null {
  const current = bindingsOf(bindings, slotKey)
  const next = current.filter((binding) => binding.url !== url)
  return next.length === current.length ? null : withBucket(bindings, slotKey, next)
}

/** 这一行参考列里摆着的全部图，按槽展开的顺序：缩略图左上角的序号、提示词芯片的编号读的都是它。 */
export function orderedReferenceUrls(bindings: ReferenceBindingMap | undefined): string[] {
  return Object.keys(bindings ?? {}).flatMap((key) => bindingsOf(bindings, key).map((binding) => binding.url))
}

/** 所有槽里还绑着的 url（同一张图可能同时在两个槽里）。 */
export function boundUrls(bindings: ReferenceBindingMap | undefined): Set<string> {
  return new Set(orderedReferenceUrls(bindings))
}

/**
 * 删一张参考 = 绑定删掉 + 提示词里指向它的 @ 一起删（反馈 #7：「删掉参考时提示词里的 @ 一起删」）。
 * 同一张图在别的槽里还绑着 → @ 留着（它仍然会被发出去，芯片仍有所指）。这张已经不在 → null。
 */
export function removeReferenceWithMention(
  prompt: string,
  bindings: ReferenceBindingMap | undefined,
  slotKey: string,
  url: string,
): { prompt: string; bindings: ReferenceBindingMap } | null {
  const next = removeBinding(bindings, slotKey, url)
  return next && { prompt: orderedReferenceUrls(next).includes(url) ? prompt : removeMention(prompt, url), bindings: next }
}

/** 一张图放进参考列要带的几样。不在参考卡、画布和项目文件里的图没有名字，那一格显示槽名。 */
export type ShotReferencePick = PlanReferenceBinding & { kind: AssetKind }

/** 只有地址时按扩展名认种类；认不出当图片。 */
export function referenceFromAddress(url: string): ShotReferencePick {
  return { url, kind: dropKindFromFile({ name: url.split(/[?#]/)[0] }) ?? 'image' }
}

/** 这几张图的绑定在所有槽里都拿走；没有变化 → 原样返回同一个对象。 */
export function dropBindingsForUrls(bindings: ReferenceBindingMap | undefined, urls: readonly string[]): ReferenceBindingMap | undefined {
  if (!bindings || urls.length === 0) return bindings
  const dropped = new Set(urls)
  let changed = false
  const next: ReferenceBindingMap = {}
  for (const [key, bucket] of Object.entries(bindings)) {
    const kept = (Array.isArray(bucket) ? bucket : []).filter((binding) => !dropped.has(binding?.url))
    if (kept.length !== (Array.isArray(bucket) ? bucket.length : 0)) changed = true
    next[key] = kept
  }
  return changed ? next : bindings
}

/** Validate the visible keyframe references before any slot projection can discard them. */
export function assertKeyframeReferenceBindings(mode: ArchetypeMode | null | undefined, bindings: ReferenceBindingMap | undefined): void {
  let count = 0
  for (const key of Object.keys(bindings ?? {})) {
    const values = bindingsOf(bindings, key)
    if (!values.length) continue
    const slot = mode?.slots.find(candidate => candidate.kind === key)
    if (!slot) {
      const subject = values.map(binding => binding.name || binding.url).join(' / ')
      throw new Error(tagNomiError('reference-unsendable', i18n.t('generationCommon.observability.error.referenceUnsendable.reason'), { subject }))
    }
    const max = slotAsArray(slot) ? slot.max : 1
    if (max !== undefined && values.length > max) {
      throw new Error(tagNomiError('reference-limit-exceeded', i18n.t('storyboardEditor.row.slotFull', { label: translateModelDisplayText(slot.label), max }), { max: String(max), count: String(values.length) }))
    }
    count += values.length
  }
  if (!mode) return
  const max = remainingReferenceCapacity(mode, {})
  if (count > max) {
    throw new Error(tagNomiError('reference-limit-exceeded', i18n.t('generationCommon.parameters.referenceTotal', { max }), { max: String(max), count: String(count) }))
  }
}
/**
 * 绑定 → 节点 meta 的投影（落画布/跑之前的唯一写入点）。存储键取自 `referenceSlotStorage`——
 * 与画布节点同一张表，于是 `buildArchetypeInputParams` 原封不动地按 `inputKey`/`asArray` 构造请求体。
 * 只投影**当前 mode 声明的槽**，且**空绑定也写空值**——否则用户刚删掉的首帧还留在 meta 里被发出去。
 */
export function shotReferenceMetaPatch(
  mode: ArchetypeMode | null | undefined,
  /** 只收 `compileShotOutbound(shot).referenceBindings`——「发出去哪些参考图」的唯一来源，不直接读 shot。 */
  bindings: ReferenceBindingMap | undefined,
  requireAll = false,
): Record<string, unknown> {
  if (requireAll) assertKeyframeReferenceBindings(mode, bindings)
  const patch: Record<string, unknown> = {}
  // 图片（首帧 / 尾帧 / 参考图）进节点那一份有序参考列表（referenceList），按槽的声明顺序排——画布上
  // placeUploadedImages 按同一顺序落回各槽；视频 / 音频 / 源视频仍写各自的键。
  // 首尾帧永远排在参考图前面：有的方式先声明参考图格，照声明顺序排会把这一镜的画面挤到参考图后头。
  const frames: string[] = []
  const images: string[] = []
  for (const slot of mode?.slots ?? []) {
    const storage = referenceSlotStorage(slot)
    if (!storage) continue
    const urls = bindingsOf(bindings, slot.kind).map((binding) => binding.url)
    if (isImageUploadSlot(slot.kind)) (storage.isArray ? images : frames).push(...(storage.isArray ? urls : urls.slice(0, 1)))
    else patch[storage.metaKey] = storage.isArray ? urls : urls[0] ?? ''
  }
  // 首帧没绑、只绑了尾帧：列表没有空位，记下「首帧特意空着」，第一张落尾帧（同画布）。
  const firstFrameEmpty = Boolean(mode?.slots.some((slot) => slot.kind === 'first_frame'))
    && bindingsOf(bindings, 'first_frame').length === 0 && bindingsOf(bindings, 'last_frame').length > 0
  return mode ? { ...patch, ...referenceListPatch([...frames, ...images], { firstFrameEmpty }) } : patch
}
