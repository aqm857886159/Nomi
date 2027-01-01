import { z } from 'zod'
import {
  shotTableDialogueLines, shotTableDocumentSchema, shotTableFilmFits, shotTableFilmSchema,
  type ShotTableDocument as Table,
} from './shotTable'

// 案例可单独看和复用。不能携带原项目的媒体地址、未完成的任务或原作者的模型选择。
function portableSource({ source }: Table): boolean {
  return source.status === 'ready' && !source.failedShotIndexes?.length &&
    [source.sourceAssetRef, source.errorMessage, source.progressDetail, source.failureKind,
      source.visionModel, source.transcribeModel].every(value => value === undefined)
}

// 全片段落和技能引用的行号由原生表的主人核对。这里只加案例的便携性与完整性约束。
// 在原生表把秒数量化之前核连续性。原始片尾取与最后一个切点相同的时基。
function prepareCaseFacts(value: unknown, ctx: z.RefinementCtx): unknown {
  const input = value as Partial<Table> | null
  if (!Array.isArray(input?.rows)) return value
  const rows = input.rows
  if (rows.at(-1)?.endSeconds !== input.source?.durationSeconds ||
    rows.some((row, index) => row?.startSeconds !== (index === 0 ? 0 : rows[index - 1]?.endSeconds))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rows'], message: 'Case cuts must meet exactly', fatal: true })
    return z.NEVER
  }
  return value
}

function wholeFilm({ rows }: Table): boolean {
  // 量化后消失的超短镜头不能伪装成可点选的段落。
  return rows.length > 0 && rows.every((row, index) => row.order === index + 1 && row.durationSeconds > 0)
}

// 每镜用途跟着可见列走。说话人按台词分行对齐，单独存放，不作为表头或另一个副本。
function namedFacts({ columns, rows }: Table): boolean {
  const kinds = new Map(columns.map(column => [column.columnId, column.kind]))
  return kinds.get('visual') === 'builtin' && kinds.get('dialogue') === 'builtin' &&
    !kinds.has('speakers') &&
    rows.every(row => !row.visionFailed && row.failureReason === undefined && row.keyframeRef === undefined &&
      Boolean(row.cells.visual?.trim()) && typeof row.cells.dialogue === 'string' &&
      (!row.cells.speakers?.trim() || (row.cells.dialogue.trim() && shotTableDialogueLines(row.cells).every(line => line.speaker))) &&
      Object.keys(row.cells).every(id => id === 'speakers' || kinds.has(id)))
}

const caseShotTableSchema = z.preprocess(prepareCaseFacts, shotTableDocumentSchema)
  .refine(portableSource, 'Case requires a completed, portable source')
  .refine(wholeFilm, 'Case shots must cover the film in order')
  .refine(namedFacts, 'Case requires complete facts in declared columns')

// 案例包带的就是表节点要写下的 meta：表，和挨着它的整片判断。
const caseTableMetaSchema = z.strictObject({
  shotTable: caseShotTableSchema,
  shotTableFilm: shotTableFilmSchema.optional(),
}).refine(({ shotTable, shotTableFilm }) => !shotTableFilm || shotTableFilmFits(shotTableFilm, shotTable.rows),
  'Case film notes must match the table')

export type CaseTableMeta = z.infer<typeof caseTableMetaSchema>

/** 老包未带表照旧打开。有表但损坏时交给案例入口报错，不能降成老包。 */
export function readCaseShotTable(value: unknown): CaseTableMeta | undefined {
  return value === undefined ? undefined : caseTableMetaSchema.parse(value)
}
