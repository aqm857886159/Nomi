import {
  shotTableDocumentSchema,
  type DeconstructionShotTableDocument,
  type ShotTableColumn,
} from '../../../../../electron/shared/canvas/shotTable'
import type { StoredDeconstructionResult } from '../deconstructionTypes'

function defaultFactColumns(): ShotTableColumn[] {
  return ['shotSize', 'motion', 'visual', 'dialogue', 'onScreenText', 'mood'].map((columnId, order) => ({
    columnId, kind: 'builtin', labelKey: columnId, order, visible: true,
  }))
}

export function createDeconstructionShotTable(sourceNodeId: string, title: string): DeconstructionShotTableDocument {
  return shotTableDocumentSchema.parse({
    schemaVersion: 1, source: { kind: 'deconstruction', sourceNodeId, title, status: 'idle' },
    columnSetId: 'facts', columns: defaultFactColumns(), rows: [],
    view: { selectedRowIds: [], density: 'auto' }, revision: 0, updatedAt: new Date().toISOString(),
  })
}

export const factRowId = (shot: number): string => `fact-${shot}`

/** 引擎结果 → 分镜表。`cutCoverage` 缺失时原样缺着，理由见 `StoredDeconstructionResult`。 */
export function deconstructionResultToShotTable(
  table: DeconstructionShotTableDocument,
  result: StoredDeconstructionResult,
): DeconstructionShotTableDocument {
  // 整拆会再次分配 fact-1 等行号，不能把上一次的判断套到同号的新镜头。
  const { film, ...base } = table
  return shotTableDocumentSchema.parse({
    ...base,
    columns: film ? base.columns.filter(c => c.kind !== 'builtin' || c.columnId !== 'purpose') : base.columns,
    // 拆完了但有话要说（如「对白没取到」）→ 顶上一行留着那句原因。没有话说才清空。
    // `cutCoverage` 跟着结果一起落进表：表存起来、重开项目再读回来时，「这张表是不是整条片子」
    // 仍然答得出来——否则重启一次就又变回一张看不出缺口的表。
    source: { ...table.source, status: 'ready', durationSeconds: result.durationSeconds, cutCoverage: result.cutCoverage, failedShotIndexes: result.failedShotIndexes, errorMessage: result.failureReason || undefined, failureKind: result.failureKind },
    rows: result.shots.map((shot) => ({
      rowId: factRowId(shot.index), order: shot.index,
      startSeconds: shot.startSeconds, endSeconds: shot.endSeconds, durationSeconds: shot.durationSeconds,
      carriedOver: shot.carriedOver, visionFailed: shot.visionFailed,
      ...(shot.failureReason ? { failureReason: shot.failureReason } : {}),
      ...(shot.sourceFrameUrl.startsWith('nomi-local://') ? { keyframeRef: shot.sourceFrameUrl } : {}),
      cells: {
        shotSize: shot.shotSize, motion: shot.motionPrompt, visual: shot.visual,
        dialogue: shot.dialogue, onScreenText: shot.onScreenText, mood: shot.mood,
        ...Object.fromEntries(table.columns.filter((column) => column.kind === 'custom')
          .map((column) => [column.columnId, shot.custom[column.columnId] ?? shot.custom[column.labelKey] ?? ''])),
      },
      imagePrompt: shot.imagePrompt, motionPrompt: shot.motionPrompt,
    })),
    revision: table.revision + 1,
    updatedAt: new Date().toISOString(),
  })
}
