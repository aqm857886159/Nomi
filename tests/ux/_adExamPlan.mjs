// 广告考题（ad-exam-real.paid.mjs）花钱前的全部判断：题怎么读、模型的参数叫什么有哪些档、这一条发出去该长什么样。
// 单独一份是为了能单测（走查脚本一导入就开跑）。模型的事只问它的主人（目录、档案、方式菜单），这里不抄名单。
import { APIMART_IMAGE_MODELS } from '../../electron/catalog/apimartImages.ts'
import { APIMART_VIDEO_MODELS } from '../../electron/catalog/apimartVideos.ts'
import { normalizeApimartCanonicalModelId } from '../../electron/catalog/apimartModelIds.ts'
import { EVERY_VARIANT, resolveModelArchetype, rescopeArchetypeVariant } from '../../electron/shared/modelArchetypes/index.ts'
import { declaredModeParams } from '../../electron/shared/modelArchetypes/modeParams.ts'
import { ASPECT_RATIO_META_KEYS } from '../../electron/shared/aspectRatioValue.ts'
import { modeDisplayKind } from '../../src/workbench/generationCanvas/nodes/controls/modeMenuModel.ts'

const stop = (why) => { throw new Error(`${why}（一分钱没花）`) }

/** 模型菜单上的名字 → 它是目录里哪一个、哪一档。名字和菜单一样：「MAGI-2.5」「Seedance 2.0」「Seedance 2.0 Mini」。 */
function namedModels() {
  return APIMART_VIDEO_MODELS.flatMap((entry) => {
    const base = resolveModelArchetype({ modelKey: entry.modelKey, vendorKey: 'apimart', meta: { archetypeId: entry.archetypeId } }, { variant: EVERY_VARIANT })
    if (!base) return []
    if (!base.variants?.length) return [{ name: entry.labelZh, modelKey: entry.modelKey, base, variantId: null }]
    return base.variants.map((variant) => ({
      name: variant.label.startsWith(base.label) ? variant.label : `${base.label} ${variant.label}`,
      modelKey: entry.modelKey, variantKey: variant.modelKey, base, variantId: variant.id,
    }))
  })
}

export function modelByName(name) {
  const all = namedModels()
  const found = all.find((model) => model.name === name) ?? stop(`没有叫「${name}」的视频模型，可写：${all.map((model) => model.name).join('、')}`)
  return { ...found, wireModel: normalizeApimartCanonicalModelId({ model: found.variantKey ?? found.modelKey }).model }
}

/** 读一份考题；variant 是题里另备的版本（只改写出来的那几项）。only 只留一个模型，写错名字就停。 */
export function examFor(data, { variant, only } = {}) {
  let exam = data
  if (variant !== undefined) exam = { ...data, ...(data.variants?.[variant] ?? stop(`题里没有 ${JSON.stringify(variant)} 这一版，可写：${Object.keys(data.variants ?? {}).join('、') || '没有另备的版本'}`)) }
  if (only === undefined) return exam
  const models = exam.models.filter((model) => model.name === only)
  if (!models.length) stop(`NOMI_AD_EXAM_ONLY=${JSON.stringify(only)} 不在题里，可写 ${exam.models.map((model) => model.name).join('、')}`)
  return { ...exam, models }
}

/** 这道题用这个模型拍：选哪个方式、面板里动哪几个控件、发出去的内容里哪些键该是什么。档案里没有题要的档就停。 */
export function cardPlan(model, { way, ask, pictures }) {
  const slotKind = way === 'firstFrame' ? 'first_frame' : way === 'reference' ? 'image_ref' : stop(`不认识的方式 ${way}`)
  const mode = rescopeArchetypeVariant(model.base, { variantId: model.variantId ?? undefined, modelId: undefined }).modes
    .find((candidate) => candidate.slots.some((slot) => slot.kind === slotKind && (slot.max ?? Infinity) >= pictures.length))
    ?? stop(`${model.name} 没有能放 ${pictures.length} 张${way === 'firstFrame' ? '首帧' : '参考图'}的方式`)
  const { controls, fixedParams } = declaredModeParams({ archetype: model.base, variantId: model.variantId, modeId: mode.id })
  const sets = []
  const notes = []
  const put = (what, control, value) => {
    if (!control) { notes.push(`${what}：${model.name} 没有这个选项，用它固定的`); return }
    if (control.key in fixedParams) { notes.push(`${what}：这个方式固定是 ${fixedParams[control.key]}`); return }
    const offered = control.options?.length ? control.options.find((option) => String(option.value).toLowerCase() === String(value).toLowerCase()) : null
    const inRange = control.type === 'number' ? value >= (control.min ?? value) && value <= (control.max ?? value) : true
    if ((control.options?.length && !offered) || !inRange) stop(`${model.name} 的${control.label}没有 ${value} 这一档`)
    sets.push({ key: control.key, label: control.label, value: offered ? offered.value : value })
  }
  put('画幅', controls.find((control) => ASPECT_RATIO_META_KEYS.includes(control.key)), ask.ratio)
  put('时长', controls.find((control) => control.key === 'duration'), ask.duration)
  if (ask.resolution) put('清晰度', controls.find((control) => control.key === 'resolution'), ask.resolution)
  put('声音', controls.find((control) => control.type === 'boolean' && /audio|sound/.test(control.key)), ask.audio)
  const display = modeDisplayKind(model.base, mode)
  const asked = Object.fromEntries(sets.map(({ key, value }) => [key, value]))
  const defaults = Object.fromEntries(controls.filter((control) => !(control.key in asked)).map((control) => [control.key, control.defaultValue]))
  return { modeId: mode.id, menuKind: display === 'other' ? null : display, menuTerm: mode.vendorTerm, sets, expected: { model: model.wireModel, ...asked, ...fixedParams }, defaults, notes }
}

/** 题里要先出的那张图（`draw`）：带参考图改图，只定画幅，清晰度用档案默认。和视频卡同一种计划形状。 */
export function drawCardPlan({ name, ratio, references }) {
  const entry = APIMART_IMAGE_MODELS.find((model) => model.labelZh === name) ?? stop(`没有叫「${name}」的图片模型`)
  const base = resolveModelArchetype({ modelKey: entry.modelKey, vendorKey: 'apimart', meta: { archetypeId: entry.archetypeId } }, { variant: EVERY_VARIANT })
  const mode = base.modes.find((candidate) => candidate.slots.some((slot) => slot.kind === 'image_ref' && (slot.max ?? Infinity) >= references.length))
    ?? stop(`${name} 没有能放 ${references.length} 张参考图的方式`)
  const { controls } = declaredModeParams({ archetype: base, modeId: mode.id })
  const aspect = controls.find((control) => ASPECT_RATIO_META_KEYS.includes(control.key))
  const offered = aspect?.options?.find((option) => String(option.value) === ratio) ?? stop(`${name} 的画幅没有 ${ratio} 这一档`)
  const resolution = controls.find((control) => control.key === 'resolution')
  const wireModel = normalizeApimartCanonicalModelId({ model: entry.modelKey }).model
  const display = modeDisplayKind(base, mode)
  const plan = {
    modeId: mode.id, menuKind: display === 'other' ? null : display, menuTerm: mode.vendorTerm,
    sets: [{ key: aspect.key, label: aspect.label, value: offered.value }],
    // 发给供应商的画幅键叫 size（目录的 paramMap）。
    expected: { model: wireModel, size: offered.value, ...(resolution ? { resolution: resolution.defaultValue } : {}) },
    defaults: {}, notes: [],
  }
  return { model: { name, modelKey: entry.modelKey, wireModel }, plan }
}

const RATIO_AND_MEDIA = [...ASPECT_RATIO_META_KEYS, 'resolution', 'image_url', 'first_frame_image', 'last_frame_image', 'video_urls', 'audio_urls']

/** 发出去的参数对不对：题要的逐个一致；没动过的控件只能不带或带默认值；不该有的一个不带。返回问题清单。 */
export function wireProblems(body, plan, prompt) {
  const expected = { ...plan.expected, prompt }
  const problems = Object.entries(expected)
    .filter(([key, value]) => (key === 'resolution' ? String(body[key]).toLowerCase() !== String(value).toLowerCase() : body[key] !== value))
    .map(([key, value]) => `${key}=${JSON.stringify(body[key])}，应是 ${JSON.stringify(value)}`)
  for (const [key, value] of Object.entries(plan.defaults)) {
    if (!(key in expected) && body[key] != null && String(body[key]) !== String(value)) problems.push(`${key}=${JSON.stringify(body[key])}，题里没要`)
  }
  const extra = RATIO_AND_MEDIA.filter((key) => !(key in expected) && !(key in plan.defaults) && body[key] != null)
  if (extra.length) problems.push(`多带了 ${extra.join('、')}`)
  return problems
}

/** 一次运行最多花这么多：超过要先问用户，题里和环境变量都抬不高。 */
export const RUN_CAP_USD = 1

/** 这一次要按的几条报价合计超线就一条都不按。 */
export function assertRunWithinCap(quotedTotalUsd) {
  if (!(quotedTotalUsd <= RUN_CAP_USD)) stop(`这一次报价合计 ${quotedTotalUsd} 美元，超过一次 ${RUN_CAP_USD} 美元的线（超过要先问用户），一条都没按；用 NOMI_AD_EXAM_ONLY 一家一家拍`)
}

/** 再拍一条约多少：这张卡的报价，和同一个模型上一条真扣的，取大的。别的模型花多少与它无关。 */
export function nextTakeEstimate(model, quotedUsd, chargedByModel) {
  return Math.max(quotedUsd, chargedByModel.get(model.wireModel) ?? 0)
}
