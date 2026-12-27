import { describe, expect, it } from 'vitest'
import { shotLineLayout } from './shotLineLayout'

const at = (count: number, sent = false, room = 480, width = 360) => shotLineLayout({ count, width, room, roomAlone: room + 60, sent })

describe('一批镜头全摊开：放得下一列就一列，放不下两列，不折起来', () => {
  it('3 条、12 条一列，30 条、40 条两列', () => {
    expect(at(3)).toEqual({ columns: 1, rowHeight: 40, big: false })
    expect(at(12)).toEqual({ columns: 1, rowHeight: 40, big: false })
    expect(at(30)).toEqual({ columns: 2, rowHeight: 32, big: false })
    expect(at(40)).toEqual({ columns: 2, rowHeight: 24, big: false })
  })

  it('发出去以后地方够就长高，看得清画面；不够就还是矮的', () => {
    expect(at(3, true)).toEqual({ columns: 1, rowHeight: 72, big: true })
    expect(at(8, true)).toEqual({ columns: 1, rowHeight: 60, big: true })
    expect(at(12, true)).toEqual({ columns: 1, rowHeight: 40, big: false })
  })

  it('窄面板先保一列', () => {
    expect(at(21, false, 480, 360).columns).toBe(2)
    expect(at(21, false, 480, 276).columns).toBe(1)
  })
})
