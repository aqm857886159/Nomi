// 铁律 ⑪「能选到」：模型档案声明的每个参数，在每个用户入口都能选到。
//
// 这份清单**不手抄**：
//   · 「发布了哪些模型」= 内置目录种子（`applyBuiltinSeeds` 落到一份空目录上）里，按 `derivePublishedExecution`
//     真有已发布执行通道的那些行——和用户装好 App 后模型框里能看到的是同一批；
//   · 「每个模型有哪些模式 / 参数」= 用户在那一行上实际吃到的档案（`resolveArchetypeForModel`，带供应商特化、
//     默认变体特化），模式只取这家真发得出的那几个（档案模式的传输类型在已发布执行里）；
//   · 「每个入口能选到什么」= 入口自己渲染时调的那个函数，原样调：
//       节点底栏   `resolveRenderedControls`（NodeParameterControls → InlineParameterBar，摘要 pill 的面板装全部控件）
//                  + `archetypeModeChoices`（模式栏）+ `archetypeVariantChoices`（变体下拉）；
//       分镜表行底栏 / 参考卡（2026-10-06 起同一条路）`storyboardComposerMeta`（落画布同一个构造器）
//                  + `storyboardComposerControls`（= `resolveRenderedControls`，画布同款面板），生成方式在面板顶上一组；
//                  分镜两入口没有变体选择器。
// Agent 付费卡 2026-10-24 起不再是入口（D2 第③步）：卡上只有指向元素和一行只读摘要，参数到节点底栏去改——见 NOT_PARAMETER_ENTRIES。
//
// 判据只有一条：declared ⊆ reachable。做不到的要么在豁免表（`reachabilityWaivers.json`，写清为什么这个入口
// 本来就不该给），要么在已知缺口表（`reachabilityKnownGaps.json`，第一次跑出来、等协调会话决定修哪些的那批）。
// 两张表之外冒出新缺口 = 红；表里登记的缺口已经不存在 = 也红（棘轮只减不增，修好了就从表里删）。
//
// 公开仓库：这里只写用户看得见的事实与代码位置，不写价格、供应商合作信息或私有待办编号。
import { applyBuiltinSeeds } from '../../electron/catalog/seedBuiltins'
import { derivePublishedExecution } from '../../electron/shared/modelPublication'
import { EVERY_VARIANT, resolveModelArchetype, rescopeArchetypeVariant } from '../../electron/shared/modelArchetypes'
import { modeTransportFor } from '../../electron/shared/videoCapabilities'
import { toCatalogModelOptions } from '../../src/config/modelOptionMappers'
import { resolveRenderedControls } from '../../src/workbench/generationCanvas/nodes/nodeModelArchetype'
import { readModeChannelBody, vendorMappingsReader } from '../../src/workbench/generationCanvas/nodes/controls/useChannelCreateBody'
import { selectTaskMapping } from '../../electron/catalog/types'
import { archetypeModeChoices } from '../../src/workbench/generationCanvas/nodes/controls/channelModeReach'
import { archetypeVariantChoices } from '../../src/workbench/generationCanvas/nodes/controls/archetypeMeta'
import { isParameterReferenceControl } from '../../src/workbench/generationCanvas/model/parameterReferenceSlots'
import { composerEntryIndex, storyboardComposerControls, storyboardComposerMeta } from '../../src/workbench/creation/storyboard/shotRow/storyboardComposerModel'

/** 变体轴与模式轴不是档案参数，但同样是「用户要能选到」的东西；用保留键名进同一张表。 */
export const MODE_AXIS = '(生成方式)'
export const VARIANT_AXIS = '(变体)'

/** 用户配参数的入口。`kinds` = 这个入口本来就接哪几类模型（不接的不算缺口，算「不适用」）。 */
export const REACHABILITY_ENTRIES = Object.freeze([
  Object.freeze({
    id: 'node-bar',
    title: '画布节点底栏',
    kinds: Object.freeze(['image', 'video', 'audio', 'model3d']),
    owner: 'src/workbench/generationCanvas/nodes/nodeModelArchetype.ts#resolveRenderedControls',
  }),
  Object.freeze({
    id: 'storyboard-row',
    title: '分镜表行底栏',
    kinds: Object.freeze(['image', 'video']),
    owner: 'src/workbench/creation/storyboard/shotRow/storyboardComposerModel.ts#storyboardComposerControls',
  }),
  // 2026-10-05 用户原话：「跨镜头一致」里生成参考图的那张卡没有比例选项，也没有其他参数。
  // 卡上只有模型 / 供应商两个下拉（视觉锚只走图片模型），模式与参数一个都不渲染——见 anchorCardReach 的守卫。
  Object.freeze({
    id: 'storyboard-anchor',
    title: '分镜「跨镜头一致」参考卡',
    kinds: Object.freeze(['image']),
    owner: 'src/workbench/creation/storyboard/shotRow/storyboardComposerModel.ts#storyboardComposerControls',
  }),
])

/**
 * 全仓数过一遍「碰到模型」的界面（2026-10-05：搜 useDedupedModelSelect / resolveRenderedControls /
 * NodeGenerationComposer / NodeParameterControls / BulkModelPicker / 快捷动作）。上面四个是「用户在这里配一个模型怎么跑」的入口；
 * 下面这些也碰模型，但**不是**配参数的地方——写明为什么，不许悄悄漏掉。协调会话要把哪一个升格成入口，挪到上面即可。
 */
export const NOT_PARAMETER_ENTRIES = Object.freeze([
  Object.freeze({ owner: 'src/workbench/ai/v4/AgentPanelV4SpendCardBody.tsx', why: 'Agent 付费确认（2026-11-15 拆开起）：输入框上方那一条只有一行只读的共同参数和按钮，镜头在对话里一行一个，都不配参数——点那一行到节点底栏去改（node-bar 已覆盖）；聊天卡不许引节点编辑器由 depcruise chat-card-no-import-node-editor 守' }),
  Object.freeze({ owner: 'src/workbench/creation/storyboard/StoryboardSelectionToolbar.tsx', why: '分镜选中工具条：选中几镜后交给 Agent 或删除，不配参数' }),
  Object.freeze({ owner: 'src/workbench/generationCanvas/quickActions/ImageQuickActionsToolbar.tsx', why: '图片快捷动作（改图 / 扩图 / 抠图 / 多机位）只派生一个新节点、不扣费；新节点的参数在它自己的底栏配（node-bar 已覆盖）' }),
  Object.freeze({ owner: 'src/workbench/settings/ModelBoxOrderSection.tsx', why: '设置里排模型框顺序 / 隐藏模型，不生成、不配参数' }),
  Object.freeze({ owner: 'src/workbench/generationCanvas/runner/runProjectDelivery.ts', why: '运行时读控件解析参数，不是用户可点的界面' }),
])

const SEED_NOW = '2026-10-05T00:00:00.000Z'

function emptyCatalog() {
  return { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }
}

/**
 * 发布模型清单：内置目录种子里每一行（vendor × modelKey），带它已发布的执行模式、
 * 渲染层拿到的 ModelOption（`toCatalogModelOptions`，和模型框同一个映射）与它吃到的档案。
 * 认不出档案的行（通用 flat 解析）不进 ⑪ 第一批：它们没有「档案声明」可对账。
 */
export function publishedModelRows() {
  const state = applyBuiltinSeeds(emptyCatalog(), SEED_NOW).state
  const readMappings = vendorMappingsReader(state.mappings)
  const rows = []
  for (const model of state.models) {
    const execution = derivePublishedExecution(model, { mappings: state.mappings })
    if (!execution.published || execution.publishedModes.length === 0) continue
    const [option] = toCatalogModelOptions([model])
    if (!option) continue
    const archetype = resolveModelArchetype({ modelKey: model.modelKey, modelAlias: model.modelAlias ?? null, vendorKey: model.vendorKey, meta: model.meta }, { variant: EVERY_VARIANT })
    if (!archetype) continue
    rows.push({ readMappings, vendorKey: model.vendorKey, modelKey: model.modelKey, kind: model.kind, option, archetype, publishedModes: execution.publishedModes })
  }
  return rows.sort((a, b) => `${a.vendorKey}/${a.modelKey}`.localeCompare(`${b.vendorKey}/${b.modelKey}`))
}

/** 这家真发得出的模式（档案模式的传输类型在已发布执行里）。 */
function sendableModes(row) {
  const specialized = rescopeArchetypeVariant(row.archetype, { variantId: row.archetype.defaultVariantId, modelId: undefined })
  return specialized.modes.filter((mode) => {
    const task = modeTransportFor(mode, specialized, row.vendorKey)
    return row.publishedModes.includes(task) && selectTaskMapping(row.readMappings(row.vendorKey), row.vendorKey, task, row.modelKey, mode.id)
  })
}

export function channelModeIds(row) {
  const spec = rescopeArchetypeVariant(row.archetype, { variantId: row.archetype.defaultVariantId, modelId: undefined })
  return archetypeModeChoices(spec, (mode) => readModeChannelBody(
    row.vendorKey, row.modelKey, modeTransportFor(mode, spec, row.vendorKey), mode.id, row.readMappings,
  )).map((choice) => choice.id)
}

/**
 * 一个模式**声明**的参数：档案参数里的标量控件。参考类控件（image-url / 带 mediaKind）住参考区，
 * 是另一根轴，不在 ⑪ 第一批的口径里——在这里就按同一个判据（`isParameterReferenceControl`）剔掉，
 * 不在后面再豁免一遍。
 */
function declaredParams(mode) {
  return mode.params.filter((control) => !isParameterReferenceControl(control))
}

function nodeMetaFor(row, mode) {
  return {
    modelKey: row.option.modelKey,
    modelVendor: row.vendorKey,
    archetype: { id: row.archetype.id, modeId: mode.id },
  }
}

function controlsReach(controls) {
  const reach = new Map()
  for (const control of controls) {
    const options = Array.isArray(control.options)
      ? control.options.map((option) => String(typeof option === 'object' && option !== null ? option.value : option))
      : []
    reach.set(control.key, options)
  }
  return reach
}

/**
 * 创作者怎么到这种方式：在底栏方式格里选它，再把这种方式的每个格子各放一件（方式按输入现算，2026-11-12；
 * 没放输入时一律按文字方式，所以只写 modeId、不放输入的节点到不了带图方式的参数）。
 */
const SLOT_INPUT = Object.freeze({
  image_ref: { edgeMode: 'reference', kind: 'image' },
  video_ref: { edgeMode: 'reference', kind: 'video' },
  source_video: { edgeMode: 'reference', kind: 'video' },
  first_frame: { edgeMode: 'first_frame', kind: 'image' },
  last_frame: { edgeMode: 'last_frame', kind: 'image' },
  audio_ref: { edgeMode: 'reference', kind: 'audio' },
})

function nodeOnCanvasFor(row, mode) {
  const meta = { ...nodeMetaFor(row, mode), archetype: { id: row.archetype.id, modeId: mode.id, modeChosenBy: 'human' } }
  const node = { id: 'target', kind: row.kind, meta }
  const sources = []
  const edges = []
  for (const slot of mode.slots ?? []) {
    const input = SLOT_INPUT[slot.kind]
    if (!input) continue
    const id = `in-${sources.length}`
    sources.push({ id, kind: input.kind, meta: {} })
    edges.push({ id: `e-${id}`, source: id, target: node.id, mode: input.edgeMode })
  }
  return { meta, node, graph: { nodes: [node, ...sources], edges } }
}

/** 节点底栏：在这个模式下能选到的参数键（及每键的可选值）、能切到的模式、能切到的变体。 */
function nodeBarReach(row, mode) {
  const { meta, node, graph } = nodeOnCanvasFor(row, mode)
  const controls = resolveRenderedControls(row.option, meta, row.kind === 'image', row.kind === 'video', { node, graph })
  return {
    params: controlsReach(controls),
    variants: archetypeVariantChoices(row.archetype).map((choice) => choice.id),
  }
}

/**
 * 分镜行与参考卡（2026-10-06 起同一条路）：底栏 = 画布同款 `InlineParameterBar`，控件 = `storyboardComposerControls`
 * 喂 `storyboardComposerMeta`（落画布同一个构造器），生成方式在面板顶上一组（档案有两种以上模式就全部可选）。
 * 档位在模型菜单里一档一行，和画布同一个菜单（`variantMenu`），方案里存 `variantId`。
 */
function storyboardComposerReach(row, mode, kind) {
  const meta = storyboardComposerMeta({ modelKey: row.option.modelKey ?? row.option.value, modelVendor: row.vendorKey, modeId: mode.id }, composerEntryIndex(row.option))
  const controls = storyboardComposerControls(row.option, meta, kind)
  return {
    params: controlsReach(controls),
    variants: archetypeVariantChoices(row.archetype).map((choice) => choice.id),
  }
}

function storyboardReach(row, mode) {
  return storyboardComposerReach(row, mode, row.kind === 'image' ? 'image' : 'video')
}

function anchorCardReach(row, mode) {
  return storyboardComposerReach(row, mode, 'image')
}

const REACH_BY_ENTRY = Object.freeze({ 'node-bar': nodeBarReach, 'storyboard-row': storyboardReach, 'storyboard-anchor': anchorCardReach })

/**
 * 全量矩阵：发布模型 × 这家发得出的模式 × 声明的参数 × 入口。
 * 每一格：`reached`（参数键在入口出现）、`missingOptions`（select 声明的可选值里入口给不出的那些）。
 * 模式轴与变体轴各占一行（`MODE_AXIS` / `VARIANT_AXIS`）。
 */
export function buildReachabilityMatrix(rows = publishedModelRows()) {
  const cells = []
  for (const row of rows) {
    const modes = sendableModes(row)
    const modeIds = modes.map((mode) => mode.id)
    const reachableModes = new Set(channelModeIds(row))
    const variants = (row.archetype.variants ?? []).map((variant) => variant.id)
    for (const entry of REACHABILITY_ENTRIES) {
      if (!entry.kinds.includes(row.kind)) continue
      const reachOf = REACH_BY_ENTRY[entry.id]
      const base = { entry: entry.id, vendorKey: row.vendorKey, modelKey: row.modelKey, archetypeId: row.archetype.id, kind: row.kind }
      // 即使渠道只剩一种模式，也要抓住菜单误露的其它模式。
      if (row.archetype.modes.length > 1) {
        const missing = modeIds.filter((id) => !reachableModes.has(id))
        for (const id of reachableModes) if (!modeIds.includes(id)) missing.push(`unsupported:${id}`)
        cells.push({ ...base, modeId: '*', param: MODE_AXIS, type: 'axis', reached: missing.length === 0, missingOptions: missing })
      }
      if (variants.length > 1) {
        const reachable = new Set(reachOf(row, modes[0] ?? row.archetype.modes[0]).variants)
        const missing = variants.filter((id) => !reachable.has(id))
        cells.push({ ...base, modeId: '*', param: VARIANT_AXIS, type: 'axis', reached: missing.length === 0, missingOptions: missing })
      }
      for (const mode of modes) {
        const reach = reachOf(row, mode)
        for (const control of declaredParams(mode)) {
          const offered = reach.params.get(control.key)
          const reached = offered !== undefined
          const declaredOptions = control.type === 'select' ? control.options.map((option) => String(option.value)) : []
          const missingOptions = reached ? declaredOptions.filter((value) => !offered.includes(value)) : []
          cells.push({ ...base, modeId: mode.id, param: control.key, type: control.type, reached, missingOptions })
        }
      }
    }
  }
  return cells
}

/** 一格的缺口：键够不着是 `param`，键够得着但有声明的值选不到是 `options`。 */
export function gapsOf(cells) {
  const gaps = []
  for (const cell of cells) {
    if (!cell.reached && cell.type !== 'axis') gaps.push({ ...cell, gap: 'param' })
    else if (cell.missingOptions.length > 0) gaps.push({ ...cell, gap: cell.type === 'axis' ? 'axis' : 'options' })
  }
  return gaps
}

/**
 * 缺口按「入口 × 参数键 × 缺口形状」归成一类，同一类在多少个模型 / 模式上出现都是同一个结构原因
 * （例如分镜行不给数字输入）。登记表按类登记，不按 (模型, 模式) 一格一格抄——抄格子的表会随每次接新模型变长，
 * 而类只在结构变了的时候变。
 */
export function gapClassKey(gap) {
  return `${gap.entry}|${gap.param}|${gap.gap}${gap.gap === 'param' ? `:${gap.type}` : ''}`
}

export function classifyGaps(gaps) {
  const classes = new Map()
  for (const gap of gaps) {
    const key = gapClassKey(gap)
    const current = classes.get(key) ?? { key, entry: gap.entry, param: gap.param, gap: gap.gap, type: gap.type, models: new Set(), cells: 0, missingOptions: new Set() }
    current.models.add(`${gap.vendorKey}/${gap.modelKey}`)
    current.cells += 1
    for (const value of gap.missingOptions) current.missingOptions.add(value)
    classes.set(key, current)
  }
  return [...classes.values()].sort((a, b) => a.key.localeCompare(b.key))
}

/** 覆盖表（Markdown）：总数、各入口的缺口类、每类影响几个模型。 */
export function renderCoverageTable({ cells, gapClasses, waived, known }) {
  const lines = []
  const entryTitle = new Map(REACHABILITY_ENTRIES.map((entry) => [entry.id, entry.title]))
  const combos = new Set(cells.map((cell) => `${cell.vendorKey}/${cell.modelKey}|${cell.modeId}|${cell.param}`))
  lines.push('# 铁律 ⑪「能选到」覆盖表')
  lines.push('')
  lines.push('由 `tests/experience-laws/parameterReachability.test.mjs` 生成（每次跑测试重写 `artifacts/experience-laws/parameter-reachability.md`）。')
  lines.push('')
  lines.push(`- 发布模型 × 模式 × 参数（含模式轴 / 变体轴）：**${combos.size}** 个组合；乘上适用入口共 **${cells.length}** 格`)
  lines.push(`- 缺口格：**${cells.filter((cell) => !cell.reached || cell.missingOptions.length > 0).length}**；归成 **${gapClasses.length}** 类（豁免 ${waived} 类 · 已知待定 ${known} 类）`)
  lines.push('')
  for (const entry of REACHABILITY_ENTRIES) {
    const entryCells = cells.filter((cell) => cell.entry === entry.id)
    const entryGaps = gapClasses.filter((gap) => gap.entry === entry.id)
    lines.push(`## ${entry.title}（\`${entry.id}\`）`)
    lines.push('')
    lines.push(`覆盖格 ${entryCells.length}，缺口格 ${entryCells.filter((cell) => !cell.reached || cell.missingOptions.length > 0).length}，缺口类 ${entryGaps.length}。渲染真相：\`${entry.owner}\`。`)
    lines.push('')
    if (entryGaps.length === 0) {
      lines.push('无缺口。')
      lines.push('')
      continue
    }
    lines.push('| 参数 | 缺口形状 | 影响模型数 | 影响格数 | 选不到的值 | 归属 |')
    lines.push('|---|---|---|---|---|---|')
    for (const gap of entryGaps) {
      const shape = gap.gap === 'param' ? `整个参数够不着（${gap.type}）` : gap.gap === 'axis' ? '轴上有选项够不着' : '部分取值选不到'
      const values = [...gap.missingOptions].slice(0, 12).join(' / ') + (gap.missingOptions.size > 12 ? ` …共 ${gap.missingOptions.size} 个` : '')
      lines.push(`| \`${gap.param}\` | ${shape} | ${gap.models.size} | ${gap.cells} | ${values || '—'} | ${gap.status} |`)
    }
    lines.push('')
  }
  lines.push(`入口标题：${[...entryTitle.entries()].map(([id, title]) => `\`${id}\` = ${title}`).join('；')}`)
  lines.push('')
  lines.push('## 碰到模型、但不算参数入口的界面')
  lines.push('')
  for (const item of NOT_PARAMETER_ENTRIES) lines.push(`- \`${item.owner}\`：${item.why}`)
  return `${lines.join('\n')}\n`
}
