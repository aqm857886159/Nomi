import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { RemadeShot } from './remadeShots'
import type { ShotTableRowView } from './selectShotTableRows'
import { shotRuns, summarizeRemake } from './remadeSummary'

const rows: ShotTableRowView[] = Array.from({ length: 9 }, (_, i) => ({ id: `r${i + 1}`, index: i + 1, duration: 2.5, start: i * 2.5, end: (i + 1) * 2.5, prompt: '', cells: { visual: i > 5 ? '讲证书' : `第${i + 1}个画面` } }))
const shot = (number: number, from: number[], extra: Partial<RemadeShot> = {}): RemadeShot => ({
  node: { id: `n${number}` } as GenerationCanvasNode, number, source: rows.filter((row) => from.includes(row.index)), references: [], pictures: [], text: '', cast: [], duration: 3, dropped: false, unshot: true, bare: false, ...extra,
})

describe('留了几段、砍了几段', () => {
  it('挨着的算一段，段数、秒数都从行里算', () => {
    const summary = summarizeRemake(rows, [shot(1, [1, 2], { note: '多半在讲成分和证书\n问话的她换成了一块秒表' }), shot(2, [5]), shot(3, [])])
    expect({ ...summary, cutRuns: summary.cutRuns.map((run) => [run.from, run.to, run.start, run.end]) }).toEqual({
      shots: 3, seconds: 9, keptRuns: 2, cutRuns: [[3, 4, 5, 10], [6, 9, 12.5, 22.5]], cutSeconds: 15, why: '多半在讲成分和证书', change: '问话的她换成了一块秒表',
    })
  })

  it('划掉一镜：镜数、秒数、砍掉的段当场跟着变；两镜照着同一段时，划掉一个那段还在', () => {
    const kept = [shot(1, [1, 2]), shot(2, [5]), shot(3, [5])]
    const dropped = summarizeRemake(rows, [kept[0]!, { ...kept[1]!, dropped: true }, kept[2]!])
    expect([dropped.shots, dropped.seconds, dropped.keptRuns, dropped.cutSeconds]).toEqual([2, 6, 2, 15])
    const both = summarizeRemake(rows, [kept[0]!, ...kept.slice(1).map((item) => ({ ...item, dropped: true }))])
    expect([both.shots, both.seconds, both.keptRuns, both.cutSeconds, both.cutRuns.length]).toEqual([1, 3, 1, 18, 1])
  })

  it('照着不挨着的几镜：一段段分开写', () => {
    expect(shotRuns(rows.filter((row) => [1, 2, 7].includes(row.index))).map((run) => [run.from, run.to])).toEqual([[1, 2], [7, 7]])
  })
})
