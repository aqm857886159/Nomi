import { describe, expect, it } from 'vitest'
import { aggregateIssues } from './strategyText'

describe('aggregateIssues', () => {
  it('combines identical mode corrections and keeps affected shots', () => {
    const issues = Array.from({ length: 8 }, (_, index) => ({
      code: 'mode.fallback' as const,
      shotId: `s${index + 1}`,
      params: { requested: 'first_frame', modelLabel: 'MiniMax H3' },
    }))
    expect(aggregateIssues(issues)).toEqual([{ issue: issues[0], shotIds: issues.map((issue) => issue.shotId!) }])
  })

  it('does not combine different mode corrections', () => {
    const result = aggregateIssues([
      { code: 'mode.fallback', shotId: 's1', params: { requested: 'a', modelLabel: 'A' } },
      { code: 'mode.fallback', shotId: 's2', params: { requested: 'b', modelLabel: 'B' } },
    ])
    expect(result).toHaveLength(2)
  })
})
