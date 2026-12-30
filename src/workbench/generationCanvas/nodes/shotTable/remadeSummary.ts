// 拆解表头和表头下面那一行说的话：新片几镜、多长，原片留了哪几段、砍了哪几段。全从表里的行现算，划掉一镜跟着变。
import type { ShotTableRowView } from './selectShotTableRows'
import { shotTableTotalSeconds } from './selectShotTableRows'
import type { RemadeShot } from './remadeShots'

/** 原片里挨在一起的几镜。 */
export type ShotRun = Readonly<{ rows: readonly ShotTableRowView[]; from: number; to: number; start?: number; end?: number }>

function runOf(rows: readonly ShotTableRowView[]): ShotRun {
  const first = rows[0]!
  const last = rows[rows.length - 1]!
  return { rows, from: first.index, to: last.index, ...(first.start != null ? { start: first.start } : {}), ...(last.end != null ? { end: last.end } : {}) }
}

/** 按镜号把一串行分成一段段挨着的。 */
export function shotRuns(rows: readonly ShotTableRowView[]): ShotRun[] {
  const runs: ShotTableRowView[][] = []
  for (const row of rows) {
    const current = runs[runs.length - 1]
    if (current && current[current.length - 1]!.index + 1 === row.index) current.push(row)
    else runs.push([row])
  }
  return runs.map(runOf)
}

/** 几镜各自写了什么，去掉重复的连成一句。 */
export function shotWords(rows: readonly ShotTableRowView[]): string {
  return [...new Set(rows.map((row) => row.cells?.visual?.trim()).filter(Boolean))].join('；')
}

export type RemadeSummary = Readonly<{
  /** 还要拍的有几镜、一共多长。 */
  shots: number
  seconds: number
  /** 原片里用上的有几段；没用上的是哪几段、一共多长。 */
  keptRuns: number
  cutRuns: readonly ShotRun[]
  cutSeconds: number
  /** 助手写的两句：砍掉的多半是什么、改得最大的一处。没写就没有。 */
  why?: string
  change?: string
}>

export function summarizeRemake(rows: readonly ShotTableRowView[], remade: readonly RemadeShot[]): RemadeSummary {
  const kept = remade.filter((shot) => !shot.dropped)
  const used = new Set(kept.flatMap((shot) => shot.source.map((row) => row.id)))
  const cutRuns = shotRuns(rows.filter((row) => !used.has(row.id)))
  const [why, change] = (remade.find((shot) => shot.note)?.note ?? '').split('\n').map((line) => line.trim())
  return {
    shots: kept.length,
    seconds: shotTableTotalSeconds(kept) ?? 0,
    keptRuns: shotRuns(rows.filter((row) => used.has(row.id))).length,
    cutRuns,
    cutSeconds: Math.round(shotTableTotalSeconds(cutRuns.flatMap((run) => run.rows)) ?? 0),
    ...(why ? { why } : {}),
    ...(change ? { change } : {}),
  }
}
