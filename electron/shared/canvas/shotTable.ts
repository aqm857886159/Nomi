import { z } from 'zod'
import { quantizeShotSeconds } from './shotTime'

const identitySchema = z.string().trim().min(1)
const viewSchema = z.strictObject({
  selectedRowIds: z.array(identitySchema).refine((ids) => new Set(ids).size === ids.length),
  density: z.enum(['auto', 'full', 'compact', 'card']),
  /**
   * 行高三档（拆解表节点浮条的 − / + ，2026-10-18 拆解前选模型）：紧凑 44 · 标准 58 · 大图 92。
   * 缺席 = 标准；只在用户动过时写，老表读回来就是标准。
   */
  rowHeight: z.enum(['compact', 'standard', 'large']).optional(),
})
const commonShape = {
  schemaVersion: z.literal(1),
  view: viewSchema,
  revision: z.int().nonnegative(),
  updatedAt: z.iso.datetime(),
}

/**
 * 「这次切点检测给全了没有」——**唯一 owner 在这里**。
 *
 * 为什么住在 shared 而不是 `electron/video/detectShotCuts.ts`：它有三个跨进程的读侧
 * （切镜面板 / 拆解引擎 / 分镜表快照），而 2026-09-22 之前的那个 `truncated: boolean`
 * 恰恰是因为**没有一个跨侧的 owner**，被拆解那条路整个丢掉了而编译器一声不吭。
 * 放在这里，schema 和类型就是同一份，读侧再想「只取我关心的那几个字段」也绕不开它。
 *
 * 语义：超上限时我们**抬分数阈值**（不是砍时间），所以「表变短」而「整条片子仍在表里」。
 */
export const shotCutCoverageSchema = z.strictObject({
  /** ffmpeg 在检测下限上一共报了多少刀（已去掉「同一刀两帧」）。 */
  detectedCuts: z.int().nonnegative(),
  /** 这次实际采用了多少刀。 */
  keptCuts: z.int().nonnegative(),
  /** 为压到上限而实际生效的分数阈值；没压过就是检测下限。 */
  appliedThreshold: z.number().nonnegative(),
  /** 是否因为上限而没给全。 */
  capped: z.boolean(),
  /** 采用的切点覆盖到第几秒。 */
  coveredSeconds: z.number().nonnegative(),
  /** 全片多长。 */
  durationSeconds: z.number().nonnegative(),
})
export type ShotCutCoverage = z.infer<typeof shotCutCoverageSchema>

export const shotTableColumnSchema = z.strictObject({
  columnId: identitySchema,
  kind: z.enum(['builtin', 'custom']),
  labelKey: identitySchema,
  order: z.number(),
  visible: z.boolean(),
  hint: z.string().optional(),
})

export const shotTableFactRowSchema = z.strictObject({
  rowId: identitySchema,
  order: z.number(),
  startSeconds: z.number().nonnegative(),
  endSeconds: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  carriedOver: z.boolean(),
  visionFailed: z.boolean().optional(),
  /** 这一镜为什么没读出来（供应商原话 / 抽帧失败 / 模型回了非 JSON）。空格子背后总有一句能说的话（2026-10-11）。 */
  failureReason: z.string().optional(),
  keyframeRef: z.string().startsWith('nomi-local://').optional(),
  cells: z.record(z.string(), z.string()),
  imagePrompt: z.string().optional(),
  motionPrompt: z.string().optional(),
}).refine((row) => row.endSeconds >= row.startSeconds, {
  error: 'Fact row end must not precede start',
// Every read and write of a fact row goes through this schema (`readShotTable` /
// `normalizeShotTableMeta` / `shotTableDocumentSchema.parse`), so quantizing here is what
// normalizes the long-decimal rows already sitting in saved projects — no display-side fallback.
// `durationSeconds` is derived from the quantized ends instead of trusted: it was never a second
// truth, only a cached subtraction.
}).transform((row) => {
  const startSeconds = quantizeShotSeconds(row.startSeconds)
  const endSeconds = quantizeShotSeconds(row.endSeconds)
  return { ...row, startSeconds, endSeconds, durationSeconds: quantizeShotSeconds(endSeconds - startSeconds) }
})

export const deconstructionShotTableSchema = z.strictObject({
  ...commonShape,
  source: z.strictObject({
    kind: z.literal('deconstruction'),
    sourceNodeId: identitySchema,
    sourceAssetRef: z.string().startsWith('nomi-local://').optional(),
    title: z.string(),
    durationSeconds: z.number().nonnegative().transform(quantizeShotSeconds).optional(),
    /**
     * 拆解这条参考片的生命周期。**终态保证（T-ED-06）**：`running` 之外每一格都是终态，
     * 而 `running` 只在**这个渲染进程真有一次在飞调用**时才成立——判据是
     * `src/workbench/generationCanvas/nodes/shotTable/deconstructionLifecycle.ts` 的在飞登记，
     * 不是磁盘上这个字段本身。五格为什么不能合并见
     * `docs/fixes/2026-09-22-deconstruction-node-terminal-state.root-cause.json`。
     */
    status: z.enum(['idle', 'running', 'ready', 'failed', 'interrupted', 'cancelled']),
    phase: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    failedShotIndexes: z.array(z.int().nonnegative()).optional(),
    errorMessage: z.string().optional(),
    /**
     * 阶段内部那句更细的进度话（「首次使用本地转写，正在下载引擎与模型 120/575 MB」）。
     * 与 `errorMessage` **分开两个字段**：错误是红的、带 role=alert，进度不是——
     * 共用一个字段就等于把每一条进度都渲染成一次失败。
     */
    progressDetail: z.string().optional(),
    /**
     * 这次失败是**哪一类**的机器可读判据。今天只有一个值：`local-speech`（本地离线转写那一路挂了）。
     * 为什么需要它而不是让 UI 去认错误文案：文案会翻译、会改写，拿它当判据就是把
     * 「给不给『改用云端』这个出口」这件事绑在字符串比对上——那正是最容易静默失效的那种判据。
     */
    failureKind: z.literal('local-speech').optional(),
    /**
     * 用户在拆解栏给**读图腿**选的模型（与转写腿的显式身份同形）。缺席 = 自动挑。
     * 整表重拆与单镜重试都带它——换了模型的人重试不会悄悄退回默认。身份必须是双段 (vendorKey, modelKey)。
     */
    visionModel: z.strictObject({ vendorKey: z.string().min(1), modelKey: z.string().min(1) }).optional(),
    /**
     * 用户在拆解栏给**转写腿**选的模型（与 `visionModel` 同形，2026-10-18 拆解前选模型）。缺席 = 自动挑。
     * 整表重拆带它；「改用云端重试」是另一个显式动作，不改写它。
     */
    transcribeModel: z.strictObject({ vendorKey: z.string().min(1), modelKey: z.string().min(1) }).optional(),
    /**
     * 这张表是不是整条片子（切点超上限时自动抬了阈值）。
     *
     * `.optional()` 只为**已经存在的老项目**：2026-09-22 之前落盘的表里没有这一块，
     * 读不回来不该让整张表 parse 失败。新写入一律带着它——写侧的类型是**必填**的
     * （`DeconstructionResult.cutCoverage`），所以「忘了带」在编译期就过不去，
     * 这里的 optional 不是一条可以走的后路。
     */
    cutCoverage: shotCutCoverageSchema.optional(),
  }),
  columnSetId: z.literal('facts'),
  columns: z.array(shotTableColumnSchema).refine((columns) => new Set(columns.map((column) => column.columnId)).size === columns.length),
  rows: z.array(shotTableFactRowSchema).refine((rows) => new Set(rows.map((row) => row.rowId)).size === rows.length),
})

/** Cross-process persistence owner. 现在只剩拆解（参考片）这一种表：分镜表 / Agent 分镜表在 0.24 退役（镜头只在画布节点里，列表是它的视图）。 */
export const shotTableDocumentSchema = deconstructionShotTableSchema
export type DeconstructionShotTableDocument = z.infer<typeof deconstructionShotTableSchema>
export type ShotTableDocument = DeconstructionShotTableDocument
export type ShotTableColumn = z.infer<typeof shotTableColumnSchema>
export type ShotTableFactRow = z.infer<typeof shotTableFactRowSchema>

/**
 * 整片判断（开头靠什么抓人、分几段）住在节点 meta 里，挨着 `shotTable`，不放进表里：
 * 已发出去的版本整张表是严格校验的，表里多一个键，旧版就整个项目打不开。旧版原样带过 meta 的其它键。
 */
export const SHOT_TABLE_FILM_META_KEY = 'shotTableFilm'

// 只记录这条片子独有的判断。时长、节奏和段的起止秒数仍从实测行读。
export const shotTableFilmSchema = z.strictObject({
  /** 写这份判断时每一镜的结束秒。整拆会把行号重新发一遍，切点对不上就不再认这份判断。 */
  cuts: z.array(z.number().nonnegative().transform(quantizeShotSeconds)),
  hook: identitySchema,
  parts: z.array(z.strictObject({
    firstRowId: identitySchema,
    lastRowId: identitySchema,
    title: identitySchema,
    how: identitySchema,
    link: identitySchema.optional(),
    purpose: identitySchema.optional(),
    without: identitySchema.optional(),
  })).min(1),
  skill: z.strictObject({
    // 换产品也说得通的搭法，与原片的 hook 分开。
    hook: identitySchema,
    product: z.strictObject({
      firstShownRowId: identitySchema.optional(),
      firstNamedRowId: identitySchema.optional(),
      entry: identitySchema.optional(),
      share: z.number().finite().min(0).max(1).optional(),
    }).optional(),
    turnRowIds: z.array(identitySchema),
    suitable: z.array(identitySchema),
    unsuitable: z.array(identitySchema),
    needs: z.array(identitySchema),
    unknowns: z.array(identitySchema),
  }).optional(),
})
export type ShotTableFilm = z.infer<typeof shotTableFilmSchema>

/** 这份整片判断是不是还对得上这张表：切点一致、段首尾相接盖满全片、点名的镜都在。 */
export function shotTableFilmFits(film: ShotTableFilm, rows: readonly ShotTableFactRow[]): boolean {
  if (film.cuts.length !== rows.length || film.cuts.some((cut, index) => cut !== rows[index].endSeconds)) return false
  const positions = new Map(rows.map((row, index) => [row.rowId, index]))
  let next = 0
  for (const part of film.parts) {
    const end = positions.get(part.lastRowId)
    if (positions.get(part.firstRowId) !== next || end === undefined || end < next) return false
    next = end + 1
  }
  if (next !== rows.length) return false
  const product = film.skill?.product
  if ([product?.firstShownRowId, product?.firstNamedRowId].some((id) => id && !positions.has(id))) return false
  const turns = (film.skill?.turnRowIds ?? []).map((id) => positions.get(id))
  return turns.every((position, index) => position !== undefined && (index === 0 || position > (turns[index - 1] as number)))
}

export function readShotTableFilm(meta: unknown, table: ShotTableDocument): ShotTableFilm | undefined {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined
  const parsed = shotTableFilmSchema.safeParse((meta as Record<string, unknown>)[SHOT_TABLE_FILM_META_KEY])
  return parsed.success && shotTableFilmFits(parsed.data, table.rows) ? parsed.data : undefined
}

const splitLines = (value: string) => value.split(/\r\n?|\n/u)

/** 一行也对不上时整镜不认人，台词仍按原样交给读者。 */
export function shotTableDialogueLines(cells: ShotTableFactRow['cells']): { text: string; speaker?: string }[] {
  if (!cells.dialogue?.trim()) return []
  const lines = splitLines(cells.dialogue)
  const names = splitLines(cells.speakers ?? '').map(name => name.trim())
  const paired = lines.length === names.length && names.every(Boolean) && lines.every(line => line.trim())
  return lines.map((text, index) => paired ? { text, speaker: names[index] } : { text })
}

export function readShotTable(meta: unknown): ShotTableDocument | undefined {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined
  const parsed = shotTableDocumentSchema.safeParse((meta as Record<string, unknown>).shotTable)
  return parsed.success ? parsed.data : undefined
}

/** Snapshot readers fail closed instead of dropping a future or corrupt table. */
export function normalizeShotTableMeta(meta: unknown): Record<string, unknown> {
  const value = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta as Record<string, unknown> : {}
  return { ...value, shotTable: shotTableDocumentSchema.parse(value.shotTable) }
}

/**
 * 0.23.1 及更早写过的两种已退役表来源（分镜表 storyboard、Agent 分镜表 production）。
 * 它们只是画布节点的另一种展示，不存任何一行；现行 schema 不再认它们，读取时整节点丢掉
 * （迁移入口：project/storyboardTableRetirement，镜头节点、方案一个不动）。
 */
const RETIRED_SHOT_TABLE_SOURCES: ReadonlySet<string> = new Set(['storyboard', 'production'])
export function isRetiredShotTableNode(node: { kind?: unknown; meta?: unknown }): boolean {
  if (node.kind !== 'shot_table') return false
  const meta = node.meta && typeof node.meta === 'object' ? node.meta as Record<string, unknown> : {}
  const table = meta.shotTable && typeof meta.shotTable === 'object' ? meta.shotTable as Record<string, unknown> : {}
  const source = table.source && typeof table.source === 'object' ? table.source as Record<string, unknown> : {}
  return typeof source.kind === 'string' && RETIRED_SHOT_TABLE_SOURCES.has(source.kind)
}

/**
 * 拆解进度。`phase` 是三大阶段（切点 / 读图 / 对白）；`detail` 是**阶段内部**那句更细的话
 * （「下载引擎与权重 120/575 MB」「转写第 2/6 段」）。
 *
 * 为什么要 detail：云端转写几秒就回来了，一个阶段名够用；本地转写第一次用要先下几百 MB、
 * 之后按段跑几分钟——一条没有进度的几分钟等待在用户那里和「卡死了」长得一模一样。
 * 文案在主进程按用户语言生成（`desktopT`），渲染层原样显示，不在两边各拼一次。
 *
 * `reading` 是另一种：边读边给正在看的人看。只在内存里画，不写进表——整份结果另回，表以那一份为准。
 */
export type DeconstructionNews = { phase: 0 | 1 | 2; detail?: string } | { reading: DeconstructionReading }
export type DeconstructionProgress = { requestId: string; projectId: string } & DeconstructionNews

/** 开读前先报切出来的每一镜（`cut`）；之后每读完一镜报这一镜（`shot`，没读出来也报，带原因）；台词听完报一次（`lines`）。 */
export type DeconstructionReading =
  | { cut: readonly { index: number; startSeconds: number; endSeconds: number }[] }
  | { shot: DeconstructionShot }
  | { lines: readonly { index: number; text: string }[] }

/** 拆出来的一镜：主进程产出，界面按同一个形状读。 */
export type DeconstructionShot = {
  index: number
  startSeconds: number
  endSeconds: number
  durationSeconds: number
  /** 原片帧（该镜中点那张）：**只读对照**，不喂给出片模型。 */
  sourceFrameUrl: string
  shotSize: string
  mood: string
  visual: string
  onScreenText: string
  dialogue: string
  /** 上一镜的话说到了这一镜 → UI 标「承接上镜」，别让用户以为漏词了。 */
  carriedOver: boolean
  imagePrompt: string
  motionPrompt: string
  custom: Record<string, string>
  /** 这一镜的画面分析没成功（其余字段仍可用，比如对白）。诚实标出来，不假装拆成功。 */
  visionFailed?: boolean
  /** 这一镜为什么没读出来（供应商原话/抽帧失败）。空着的格子背后总有一句能说的话。 */
  failureReason?: string
}

/**
 * 拆解「短片不弹报价卡，长片才弹」的分界（2026-10-18 用户拍板）：一共不超过这么多次调用（读图 N 镜 + 转写）时，点「拆解」那一下就是确认。
 * 主进程问不问他（electron/productionRun/appSpendDecision.ts 的 askForAppBatch）与拆解栏的说明文案读同一个数。
 */
export const DECONSTRUCT_ASK_ABOVE_CALLS = 30
