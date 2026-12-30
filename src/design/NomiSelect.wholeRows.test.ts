import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MODEL_ARCHETYPES } from '../../electron/shared/modelArchetypes/builtInCatalog'
import { NOMI_SELECT_WHOLE_ROWS } from './NomiSelect'
import { fittedOptionsHeight } from './anchoredPopoverPlacement'

/**
 * NomiSelect 自己的一条规则（2026-11-14 方向检查：共用组件的能力不靠各调用方各带开关）：
 * 选项不超过 8 行的菜单整个露出；更长的操作按整行滚动，其余长列表仍按固定最高（380 / 240）滚动。
 * 量法是纯 DOM：这里用最小的假元素喂几何，测的是取高度的规则本身；真窗口里的样子由实验室格和走查截图看。
 */
function fakeList({ rows, rowHeight, chrome = 30 }: { rows: number; rowHeight: number; chrome?: number }) {
  const contentHeight = rows * rowHeight
  const list = {
    scrollHeight: contentHeight,
    getBoundingClientRect: () => ({ top: 100, height: contentHeight }),
    parentElement: { getBoundingClientRect: () => ({ height: contentHeight + chrome }) },
  }
  return list as unknown as HTMLElement
}

const source = readFileSync(fileURLToPath(new URL('./NomiSelect.tsx', import.meta.url)), 'utf8')

describe('NomiSelect：不超过 8 行整个露出', () => {
  it('门槛是 8 行', () => {
    expect(NOMI_SELECT_WHOLE_ROWS).toBe(8)
  })

  it('6 行带说明（Seedance 2.5 方式菜单，每行约 52 = 312，超过旧的 240）：可视高度 = 内容高度，不滚', () => {
    const list = fakeList({ rows: 6, rowHeight: 52 })
    const height = fittedOptionsHeight(list, 2000)
    expect(height).toBe(list.scrollHeight)
    expect(height).toBeGreaterThan(240)
  })

  it('最小窗口（700×720）放不下：取窗口剩余高度减去滚动区外的小标题，在菜单里滚、不顶出窗外', () => {
    expect(fittedOptionsHeight(fakeList({ rows: 6, rowHeight: 52, chrome: 30 }), 200)).toBe(170)
  })

  it('整露只看行数，不看调用方：组件不收「最多几行」这类入参', () => {
    expect(source).not.toMatch(/maxVisibleRows|maxRows\??:/)
    expect(source).toContain('const showWhole = visibleOptions.length <= NOMI_SELECT_WHOLE_ROWS')
  })

  it('超过 8 行：最高高度仍封顶（带图带说明 380，其余 240），并随窗口可用高度收紧', () => {
    expect(source).toContain("showWhole ? undefined : hasRichRows ? 'max-h-[380px]' : 'max-h-[240px]'")
    expect(source).toContain('const maxDropdownOptionsHeight = showWhole ? undefined : hasRichRows ? 380 : 240')
    expect(source).toContain('middlewares={{ flip: true, shift: true, size: rowFit }}')
    expect(source).toContain('Math.min(maxDropdownOptionsHeight, fitted)')
    expect(source).toContain("optionsRef.current.style.maxHeight = ''")
    expect(source).toContain('if (!list || !isOpenRef.current || list.scrollHeight === 0) return')
  })

  it('全目录每个方式菜单：短菜单整露，长菜单首屏 8 整行，所有方式都还在滚动区内', () => {
    const rows = MODEL_ARCHETYPES.find(item => item.id === 'muse-video-ext')!.modes
    expect(rows.map(row => row.id)).toEqual([
      't2v', 'auto', 'i2v', 'frame', 'first_last', 'frames', 'reference', 'v2v', 'edit', 'extend',
    ])
    for (const model of MODEL_ARCHETYPES) {
      const list = fakeList({ rows: model.modes.length, rowHeight: 52 })
      const elements = model.modes.map((_, i) => ({
        getBoundingClientRect: () => ({ top: 100 + i * 52, bottom: 100 + (i + 1) * 52 }),
      }))
      Object.assign(list, { querySelectorAll: () => elements })
      const height = fittedOptionsHeight(list, 2000, NOMI_SELECT_WHOLE_ROWS)
      expect(height, model.id).toBe(Math.min(model.modes.length, NOMI_SELECT_WHOLE_ROWS) * 52)
      expect(list.scrollHeight, model.id).toBe(model.modes.length * 52)
    }
  })

  it('说明换行、已经滚动过或剩余空间不足时，量实际的完整行，不沿用平均高度', () => {
    const list = fakeList({ rows: 10, rowHeight: 54 })
    const ends = [44, 108, 152, 216, 260, 324, 368, 432, 476, 540]
    const rows = ends.map((end, i) => ({
      getBoundingClientRect: () => ({ top: (ends[i - 1] ?? 0) - 36, bottom: end - 36 }),
    }))
    Object.assign(list, { querySelectorAll: () => rows })
    expect(fittedOptionsHeight(list, 600, NOMI_SELECT_WHOLE_ROWS)).toBe(432)
    expect(fittedOptionsHeight(list, 228, NOMI_SELECT_WHOLE_ROWS)).toBe(152)
    expect(fittedOptionsHeight(list, 58, NOMI_SELECT_WHOLE_ROWS)).toBe(28)
  })
})
