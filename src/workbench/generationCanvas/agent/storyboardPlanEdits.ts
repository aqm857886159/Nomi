import { validateAnchorModelFit, type AnchorModelFitIssue } from './storyboardAnchorPolicy'
import { effectiveShotDurationSec, type PlanAnchor, type PlanAnchorCarrier, type PlanAnchorKind, type PlanModelChoice, type PlanShot, type StoryboardPlan } from './storyboardPlan'
import { planModelChoiceOf } from '../../../../electron/shared/storyboard/storyboardPlan'
import { nextStoryboardSubjectIds, renumberStoryboardShots, stableShotId } from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'

/**
 * 分镜方案的**纯编辑 + 校验**层（S3 字段编辑器的领域逻辑，与渲染解耦、可单测）。
 *
 * 决策 B：字段控件直接绑 StoryboardPlan 对象，改字段就是改对象——这里是那些「改对象」的
 * 不可变操作的唯一真相源（组件只调它、不自己 spread）。删锚会断开镜头参考素材的来源关联，保留素材本身。
 */

declare const LATEST: unique symbol
/** 此刻存着的那一份方案。只有 `applyPlanEdit` 交得出来：画面上渲染时拿到的那份不是它，类型上递不进去。 */
export type LatestStoryboardPlan = StoryboardPlan & { readonly [LATEST]: true }
/** 改方案只有这一种说法：最新那份进、改好的出。原样返回同一个对象 = 这次什么都不改。 */
export type StoryboardPlanEdit = (latest: LatestStoryboardPlan) => LatestStoryboardPlan
/**
 * 界面手里的写口：交「怎么改」，拿回改完后的方案；null = 没写进去（方案已经不在，或写下去存不了）。
 *
 * 为什么不收「改好的一整份」（2026-12-27）：一次 @ 连着改两下——先往参考那一排加图、再改提示词。
 * 两下都拿画面上那份旧的整份算、整份盖回去，第二下就把刚加的图冲掉：字里有图、存盘没有、生成时模型收不到。
 * store 里的主人是 `workbenchDocumentSlice.editStoryboardPlan`。
 */
export type EditStoryboardPlan = (edit: StoryboardPlanEdit) => StoryboardPlan | null
/** 把一个改法落到一份方案上。`LatestStoryboardPlan` 只在这里发出来：调用方交的必须是此刻存着的那份。 */
export function applyPlanEdit(plan: StoryboardPlan, edit: StoryboardPlanEdit): StoryboardPlan {
  return edit(plan as LatestStoryboardPlan)
}

/**
 * 「移到场」下拉里那条「未分场」的值——**不是场 id**，是「把这几镜从场里摘出来」这条命令。
 * 三个写口（多选条、行级菜单、表的两条 onMoveToScene）必须是同一个串：
 * 各写一次字面量的代价是改名时只改得动其中几处，剩下那几处静默失效。
 */
export const NO_SCENE_VALUE = '__none__'

export const ANCHOR_KINDS: readonly PlanAnchorKind[] = ['character', 'scene', 'prop', 'style']

/** 时长预设（秒）。落画布时由 S4 钳到所选模型上限——这里只给常用档，不提前解析每模型时长表。 */
export const DURATION_OPTIONS_SEC: readonly number[] = [4, 5, 6, 8, 10, 12, 15]

/** 切到视频档/空方案首镜的兜底时长（秒）。 */
const DEFAULT_VIDEO_DURATION_SEC = 5

// ── 模型身份：(modelKey, modelVendor, 档位) 永远一起写 ──
//
// 身份唯一键是 `(vendor, modelKey)`：两家供应商提供同名模型（自定义中转也叫 gpt-image-2）是**两个模型**。
// 2026-09-21 群反馈：分镜三处模型框各自只写 modelKey——镜头保留着旧 modelVendor，界面选的是 APIMart，
// 请求却发去了自定义那家（花错钱）。修法不是在三个组件里各补一行，而是让「写模型」只有一种形状：
//   · 类型上：`PlanShotPatch` / `PlanAnchorPatch` 写了 modelKey 就必须把供应商和档位一起写明；
//   · 运行时：`updateShotAt` / `updateAnchor` 再兜一次（`any` / 旧 JS 调用者也逃不掉）——
//     补丁里有 modelKey 却没有供应商或档位，就把那一项清掉（「不知道哪家」回到旧数据的解析规则、
//     「没点档位」就是新模型的默认档，绝不留一个为别的模型记下的）。

/** 换模型：三样一起写（值可以是 undefined = 回「默认模型」/ 默认档）；不换模型：只许单独换档位。 */
type PairedModelIdentity =
  | { modelKey?: never; modelVendor?: never; variantId?: string }
  | { modelKey: string | undefined; modelVendor: string | undefined; variantId: string | undefined }

export type PlanShotPatch = Omit<Partial<PlanShot>, 'modelKey' | 'modelVendor' | 'variantId'> & PairedModelIdentity
export type PlanAnchorPatch = Omit<Partial<PlanAnchor>, 'modelKey' | 'modelVendor' | 'variantId'> & PairedModelIdentity

/**
 * 「给这一镜/这张锚换模型」的**唯一**写法：模型、供应商、档位一起落盘，模式与参数随模型清空
 * （它们属于上一个模型）。空 modelKey = 回「默认模型」，供应商和档位一起清；没点档位 = 新模型的默认档。
 * 镜卡底栏与锚行共用这个模型身份写口。
 */
export function planModelSelection(modelKey: string | undefined, modelVendor: string | undefined, variantId?: string): {
  modelKey: string | undefined
  modelVendor: string | undefined
  variantId: string | undefined
  modeId: undefined
  params: undefined
} {
  const { modelKey: key, ...rest } = planModelChoiceOf({ modelKey: modelKey?.trim(), modelVendor: modelVendor?.trim(), variantId })
  return { modelKey: key, modelVendor: key ? rest.modelVendor : undefined, variantId: key ? rest.variantId : undefined, modeId: undefined, params: undefined }
}

/** 运行时兜底：补丁换了模型却没写明供应商或档位 → 那一项置空，绝不沿用上一个模型的。 */
function pairModelIdentity<T extends { modelKey?: unknown; modelVendor?: unknown }>(patch: T): T {
  return Object.prototype.hasOwnProperty.call(patch, 'modelKey') ? { modelVendor: undefined, variantId: undefined, ...patch } : patch
}

/** 继承上一镜的模型：整份选择一起继承（少继承一项，新镜就落到别的供应商或别的档位）。没选模型的行没有供应商和档位可继承。 */
function inheritedModelChoice(source: PlanShot): PlanModelChoice {
  return planModelChoiceOf(source.modelKey ? source : { modeId: source.modeId })
}

/** style 默认文本锚（每镜常驻，拼进 prompt）；character/scene/prop 默认视觉锚（生成参考图）。 */
export function defaultCarrierForKind(kind: PlanAnchorKind): PlanAnchorCarrier {
  return kind === 'style' ? 'text' : 'visual'
}

/** style 默认每镜常驻；其余被点名才用。 */
function defaultScopeForKind(kind: PlanAnchorKind): 'all' | 'selective' {
  return kind === 'style' ? 'all' : 'selective'
}

/** 生成不与现有冲突的锚 id（落画布时直接当 create_canvas_nodes 的 clientId）。号由分镜主体身份的唯一 owner 发。 */
export function makeAnchorId(plan: StoryboardPlan): string {
  return nextStoryboardSubjectIds(plan, [{ role: 'anchor' }])[0]
}

export function updateTitle<P extends StoryboardPlan>(plan: P, title: string): P {
  return { ...plan, title }
}

export function addAnchor<P extends StoryboardPlan>(plan: P, kind: PlanAnchorKind = 'character'): P {
  const anchor: PlanAnchor = {
    id: makeAnchorId(plan),
    kind,
    name: '',
    description: '',
    carrier: defaultCarrierForKind(kind),
    scope: defaultScopeForKind(kind),
  }
  return { ...plan, anchors: [...plan.anchors, anchor] }
}

export function updateAnchor<P extends StoryboardPlan>(plan: P, id: string, patch: PlanAnchorPatch): P {
  const paired = pairModelIdentity(patch)
  return { ...plan, anchors: plan.anchors.map((anchor) => (anchor.id === id ? { ...anchor, ...paired } : anchor)) }
}

/** 记录 @ token 对应的 URL，绑定关系仍由镜头的 anchorIds 唯一持有。 */
export function rememberAnchorReferenceUrl<P extends StoryboardPlan>(plan: P, anchorId: string, url: string): P {
  const normalized = url.trim()
  if (!normalized || !plan.anchors.some((anchor) => anchor.id === anchorId)) return plan
  return updateAnchor(plan, anchorId, { referenceUrl: normalized })
}

/** 将画布结果/素材库/上传提升为现有 PlanAnchor，避免新增第二份镜头绑定结构。 */
export function addExternalReferenceAnchor(
  plan: StoryboardPlan,
  input: { id: string; name: string; url: string; kind: 'image' | 'video' | 'audio'; sourceNodeId?: string },
): { plan: StoryboardPlan; anchorId: string } {
  const existing = plan.anchors.find((anchor) => anchor.referenceUrl === input.url && anchor.referenceSourceNodeId === input.sourceNodeId)
  if (existing) return { plan, anchorId: existing.id }
  const anchorId = makeAnchorId(plan)
  const anchor: PlanAnchor = {
    id: anchorId,
    kind: 'prop',
    name: input.name.trim() || `参考 ${plan.anchors.length + 1}`,
    description: '',
    carrier: 'visual',
    scope: 'selective',
    referenceUrl: input.url,
    referenceKind: input.kind,
    ...(input.sourceNodeId ? { referenceSourceNodeId: input.sourceNodeId } : {}),
  }
  return { plan: { ...plan, anchors: [...plan.anchors, anchor] }, anchorId }
}

/** 改锚类型：carrier/scope 跟随新类型的默认（风格→仅提示词+常驻）；用户随后仍可手动覆盖 carrier。 */
export function changeAnchorKind<P extends StoryboardPlan>(plan: P, id: string, kind: PlanAnchorKind): P {
  return updateAnchor(plan, id, { kind, carrier: defaultCarrierForKind(kind), scope: defaultScopeForKind(kind) })
}

/** 保留镜头里的参考素材，只断开已删除的来源。旧 anchorIds 是无效字段，继续原样保留。 */
export function removeAnchor<P extends StoryboardPlan>(plan: P, id: string): P {
  const anchors = plan.anchors.filter((anchor) => anchor.id !== id)
  if (anchors.length === plan.anchors.length) return plan
  const shots = plan.shots.map((shot) => {
    const slots = Object.entries(shot.referenceBindings ?? {})
    if (!slots.some(([, bindings]) => bindings.some((binding) => binding.anchorId === id))) return shot
    const referenceBindings = Object.fromEntries(slots.map(([slot, bindings]) => [slot, bindings.map((binding) => {
      if (binding.anchorId !== id) return binding
      const { anchorId: _removed, ...asset } = binding
      return asset
    })]))
    return { ...shot, referenceBindings }
  })
  return { ...plan, anchors, shots }
}

/** 镜号重排成连续 1..N（删除/拖动后调用，保证 shot.index 唯一且连续，转换器据此生成 clientId）。 */
const renumber = renumberStoryboardShots<PlanShot>

export function addShot<P extends StoryboardPlan>(plan: P, reservedShotIds?: readonly string[]): P {
  // 新镜头继承上一镜的种类/模型/模式/画幅/时长/所属场（v5：手加的镜头别突然换血统）；空方案默认视频 5s（旧行为）。
  const last = plan.shots[plan.shots.length - 1]
  const lastKind = last?.shotKind
  const lastKeyframeEnabled = last?.keyframe?.enabled === true
  const lastAspect = last?.params?.aspect_ratio
  const [shotId] = nextStoryboardSubjectIds(plan, [{ role: 'shot' }], reservedShotIds)
  const shot: PlanShot = {
    shotId,
    index: plan.shots.length + 1,
    ...(lastKind ? { shotKind: lastKind } : {}),
    ...(last?.sceneId ? { sceneId: last.sceneId } : {}),
    ...(lastKind === 'video' && lastKeyframeEnabled ? { keyframe: { enabled: true, prompt: '' } } : {}),
    ...(last ? inheritedModelChoice(last) : {}),
    // 画幅继承但不拷整份 params——其余参数（负向词/清晰度…）是那一镜的创作选择，新镜从默认起。
    ...(lastAspect !== undefined ? { params: { aspect_ratio: lastAspect } } : {}),
    // 时长继承（图片镜=停留时长语义，经 effectiveShotDurationSec 吃掉旧数据的 0）。
    durationSec: last ? effectiveShotDurationSec(last) || DEFAULT_VIDEO_DURATION_SEC : DEFAULT_VIDEO_DURATION_SEC,
    anchorIds: [],
    prompt: '',
  }
  return { ...plan, shots: [...plan.shots, shot] }
}

/** D3 行间插镜：只继承上一镜的生成血统，内容保持空白，避免复制出用户未要求的 prompt/引用。 */
export function insertShotAt<P extends StoryboardPlan>(plan: P, pos: number, reservedShotIds?: readonly string[]): P {
  const previous = plan.shots[pos - 1] ?? plan.shots[pos]
  const [shotId] = nextStoryboardSubjectIds(plan, [{ role: 'shot' }], reservedShotIds)
  const next: PlanShot = previous
    ? {
        index: pos + 1,
        ...(previous.shotKind ? { shotKind: previous.shotKind } : {}),
        ...(previous.sceneId ? { sceneId: previous.sceneId } : {}),
        ...inheritedModelChoice(previous),
        ...(previous.params?.aspect_ratio !== undefined ? { params: { aspect_ratio: previous.params.aspect_ratio } } : {}),
        durationSec: effectiveShotDurationSec(previous) || DEFAULT_VIDEO_DURATION_SEC,
        anchorIds: [],
        prompt: '',
      }
    : { index: 1, durationSec: DEFAULT_VIDEO_DURATION_SEC, anchorIds: [], prompt: '' }
  const shots = [...plan.shots]
  shots.splice(Math.max(0, Math.min(pos, shots.length)), 0, { ...next, shotId })
  return { ...plan, shots: renumber(shots) }
}

/** D3 复制镜头：复制可见内容但不给新行复用稳定身份。 */
export function duplicateShotAt<P extends StoryboardPlan>(plan: P, pos: number, reservedShotIds?: readonly string[]): P {
  const source = plan.shots[pos]
  if (!source) return plan
  const [shotId] = nextStoryboardSubjectIds(plan, [{ role: 'shot' }], reservedShotIds)
  const copy: PlanShot = { ...source, shotId, index: source.index + 1, anchorIds: [...source.anchorIds], ...(source.params ? { params: { ...source.params } } : {}), ...(source.keyframe ? { keyframe: { ...source.keyframe, ...(source.keyframe.params ? { params: { ...source.keyframe.params } } : {}) } } : {}) }
  const shots = [...plan.shots]
  shots.splice(pos + 1, 0, copy)
  return { ...plan, shots: renumber(shots) }
}

export function updateShotAt<P extends StoryboardPlan>(plan: P, pos: number, patch: PlanShotPatch): P {
  const paired = pairModelIdentity(patch)
  return { ...plan, shots: plan.shots.map((shot, i) => (i === pos ? { ...shot, ...paired } : shot)) }
}

/** 这一镜现在排第几：按稳定编号找，不认渲染时的位置（中间插一镜、移一镜，位置就变了）。-1 = 已经不在了。 */
export function shotPositionOf(plan: StoryboardPlan, shotId: string): number {
  return plan.shots.findIndex((shot) => stableShotId(shot) === shotId)
}

/** 改一镜 / 一张参考卡也只收「怎么改」：最新的这一镜（这张卡）进、补丁出。空补丁 = 这次什么都不改。 */
export type PlanShotEdit = (latest: PlanShot) => PlanShotPatch
export type PlanAnchorEdit = (latest: PlanAnchor) => PlanAnchorPatch

/** 在一份方案里改某一镜；这一镜已经不在了、或补丁是空的，原样返回。 */
export function editShot<P extends StoryboardPlan>(plan: P, shotId: string, edit: PlanShotEdit): P {
  const position = shotPositionOf(plan, shotId)
  const patch = position < 0 ? {} : edit(plan.shots[position]!)
  return Object.keys(patch).length ? updateShotAt(plan, position, patch) : plan
}

/** 在一份方案里改某张参考卡；规则同 `editShot`。 */
export function editAnchor<P extends StoryboardPlan>(plan: P, anchorId: string, edit: PlanAnchorEdit): P {
  const anchor = plan.anchors.find((candidate) => candidate.id === anchorId)
  const patch = anchor ? edit(anchor) : {}
  return Object.keys(patch).length ? updateAnchor(plan, anchorId, patch) : plan
}

export function removeShotAt<P extends StoryboardPlan>(plan: P, pos: number): P {
  return { ...plan, shots: renumber(plan.shots.filter((_, i) => i !== pos)) }
}

/**
 * 场感知移动（v5）：拖到镜 X 的位置 = 加入镜 X 的场——组内移动 sceneId 不变，
 * 跨过场界则移动镜改挂目标位置原镜的 sceneId（目标无 sceneId → 摘掉，回隐式场）。
 * 镜号照旧重排成跨场连续 1..N（单人工具走 Boords 档，不锁号）。
 */
export function moveShot<P extends StoryboardPlan>(plan: P, from: number, to: number): P {
  if (from === to || from < 0 || to < 0 || from >= plan.shots.length || to >= plan.shots.length) return plan
  const targetSceneId = plan.shots[to].sceneId
  const shots = [...plan.shots]
  const [moved] = shots.splice(from, 1)
  const adopted = moved.sceneId === targetSceneId
    ? moved
    : (() => {
        const { sceneId: _dropped, ...rest } = moved
        return targetSceneId === undefined ? (rest as PlanShot) : { ...rest, sceneId: targetSceneId }
      })()
  shots.splice(to, 0, adopted)
  return { ...plan, shots: renumber(shots) }
}

// ── 场（v5 场分组）：增删改名 + 表层分组 derive（组头/小结/折叠都吃这份）──

/** 生成不与现有冲突的场 id（与 makeAnchorId 同法）。 */
export function makeSceneId(plan: StoryboardPlan): string {
  const existing = new Set((plan.scenes ?? []).map((scene) => scene.id))
  let n = (plan.scenes ?? []).length + 1
  while (existing.has(`scene-${n}`)) n += 1
  return `scene-${n}`
}

/** 加一个场（追加到场序末尾）。不动镜头——镜头经 updateShotAt/moveShot 改挂 sceneId。 */
export function addScene<P extends StoryboardPlan>(plan: P, title: string): P {
  return { ...plan, scenes: [...(plan.scenes ?? []), { id: makeSceneId(plan), title }] }
}

export function renameScene<P extends StoryboardPlan>(plan: P, sceneId: string, title: string): P {
  if (!plan.scenes?.some((scene) => scene.id === sceneId)) return plan
  return { ...plan, scenes: plan.scenes.map((scene) => (scene.id === sceneId ? { ...scene, title } : scene)) }
}

/**
 * 删场：**不删镜头**——该场镜头并入前一个场（首场删除并入后一个；没有别的场 → 摘 sceneId 回隐式场）。
 * 与 removeAnchor「删锚不擦镜头」同一条纪律：结构操作不静默吞用户内容。
 */
export function removeScene<P extends StoryboardPlan>(plan: P, sceneId: string): P {
  const scenes = plan.scenes ?? []
  const pos = scenes.findIndex((scene) => scene.id === sceneId)
  if (pos < 0) return plan
  const fallback = scenes[pos - 1]?.id ?? scenes[pos + 1]?.id
  const shots = plan.shots.map((shot) => {
    if (shot.sceneId !== sceneId) return shot
    if (fallback === undefined) {
      const { sceneId: _dropped, ...rest } = shot
      return rest as PlanShot
    }
    return { ...shot, sceneId: fallback }
  })
  return { ...plan, scenes: scenes.filter((scene) => scene.id !== sceneId), shots }
}

/** 表层的一个场组：scene=null 是隐式场（无 sceneId 的镜头 / 整个无分场旧 plan，不显组头）。 */
export type SceneGroup = {
  /** null = 隐式场；title 为空串的登记场由表层显示兜底名（场 N）。 */
  scene: { id: string; title: string } | null
  /** 组内镜头（引用 plan.shots 的原对象）。 */
  shots: PlanShot[]
  /** 组首镜在 plan.shots 里的下标（拖拽/更新按位置寻址用）。 */
  startPos: number
}

/**
 * 把 shots[] 按 sceneId 的**连续段**切成场组（数组序=视觉真相，不重排镜头）。
 * 只有一个组且是隐式场 → 表不渲染组头（行为等同今天）。sceneId 引用不到登记场时
 * 补 `{id, title:''}` 隐式组头，不丢镜头。
 */
export function sceneGroupsOf(plan: StoryboardPlan): SceneGroup[] {
  const titleById = new Map((plan.scenes ?? []).map((scene) => [scene.id, scene.title]))
  const groups: SceneGroup[] = []
  plan.shots.forEach((shot, pos) => {
    const last = groups[groups.length - 1]
    const sceneId = shot.sceneId
    if (last && (last.scene?.id ?? undefined) === (sceneId ?? undefined)) {
      last.shots.push(shot)
      return
    }
    groups.push({
      scene: sceneId === undefined ? null : { id: sceneId, title: titleById.get(sceneId) ?? '' },
      shots: [shot],
      startPos: pos,
    })
  })
  return groups
}

/** 一组镜头的合计时长（秒，图片镜按停留时长计入）——场组头小结与方案卡合计共用口径。 */
export function totalDurationSec(shots: readonly PlanShot[]): number {
  return Math.round(shots.reduce((sum, shot) => sum + effectiveShotDurationSec(shot), 0))
}

// ── 校验：生成前的拦截项（footer 计数 + 行红标的唯一真相源；v5 行内/批量生成共用）──

export type PlanIssue =
  | AnchorModelFitIssue
  | { kind: 'no-shots' }
  | { kind: 'empty-shot-prompt'; shotIndex: number }
  | { kind: 'anchor-no-name'; anchorId: string }

/** 一个方案的全部待处理项；空数组 = 可生成。 */
export function validatePlan(plan: StoryboardPlan): PlanIssue[] {
  const issues: PlanIssue[] = [...validateAnchorModelFit(plan)]

  // 视觉锚没名字 = 落画布后卡片没标题，且镜头按名引用不到 → 拦。
  for (const anchor of plan.anchors) {
    if (anchor.carrier === 'visual' && !anchor.name.trim()) {
      issues.push({ kind: 'anchor-no-name', anchorId: anchor.id })
    }
  }

  if (plan.shots.length === 0) {
    issues.push({ kind: 'no-shots' })
  }

  for (const shot of plan.shots) {
    if (!shot.prompt.trim()) issues.push({ kind: 'empty-shot-prompt', shotIndex: shot.index })
  }

  return issues
}

// ── 镜头类型（逐镜编辑的唯一真相源）──
//
// 底层 shotKind 仍是二值（image/video），UI 上的三档「图片 / 视频 / 图片+视频」由
// shotKind + keyframe.enabled 组合表达（见 PlanShot.keyframe 注释，避免历史方案变形）。
// 这里把「UI 档 ↔ 镜头字段」的换算收成纯函数：镜卡逐镜改，走同一套（P1 无并行版）。

/** UI 上的镜头类型三档。 */
export type ShotTypeValue = 'image' | 'video' | 'image-video'

/** 某镜当前落在哪一档（shotKind 缺省按 video 兜底，与 PlanShot 注释一致）。 */
export function shotTypeOf(shot: PlanShot): ShotTypeValue {
  const kind = shot.shotKind ?? 'video'
  if (kind === 'image') return 'image'
  return shot.keyframe?.enabled === true ? 'image-video' : 'video'
}

/**
 * 跨目录选择模型时的镜头类型补丁。
 *
 * 切类型清掉模型/模式/参数——两种类的模型目录不通用，留着会张冠李戴（落画布按种类取默认兜底）；
 * 切到视频档时时长兜底 5s；image-video 档置 keyframe.enabled 并保留已写的首帧提示词。
 */
export function shotKindPatch(shot: PlanShot, next: ShotTypeValue): PlanShotPatch {
  const cleared = planModelSelection(undefined, undefined)
  if (next === 'image') return { shotKind: 'image', keyframe: undefined, ...cleared }
  const durationSec = shot.durationSec > 0 ? shot.durationSec : DEFAULT_VIDEO_DURATION_SEC
  if (next === 'image-video') {
    return {
      shotKind: 'video',
      durationSec,
      keyframe: { ...(shot.keyframe || {}), enabled: true, prompt: shot.keyframe?.prompt || '' },
      ...cleared,
    }
  }
  return { shotKind: 'video', keyframe: undefined, durationSec, ...cleared }
}
