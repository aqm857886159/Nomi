import { describe, expect, it } from 'vitest'
import { normalizeShotTableMeta, readShotTable, readShotTableFilm, shotTableDialogueLines } from './shotTable'
import { readCaseShotTable } from './shotTableCase'

function example() {
  const first = {
    rowId: 'fact-1', order: 1, startSeconds: 0, endSeconds: 1.34, durationSeconds: 99, carriedOver: false,
    cells: { visual: '空杯晃了一下', dialogue: '', whyItWorks: '杯子动了，却没有人碰它。' },
  }
  const second = {
    rowId: 'fact-2', order: 2, startSeconds: 1.34, endSeconds: 3.03, durationSeconds: 99, carriedOver: false,
    cells: { visual: '桌下露出猫爪', dialogue: '店主：又是你。', whyItWorks: '换个角度揭开原因。' },
  }
  return {
    schemaVersion: 1, columnSetId: 'facts', revision: 0, updatedAt: '2026-12-27T00:00:00.000Z',
    view: { selectedRowIds: [], density: 'auto' },
    source: { kind: 'deconstruction', sourceNodeId: 'film', title: '空杯', status: 'ready', durationSeconds: 3.03 },
    columns: [
      { columnId: 'visual', kind: 'builtin', labelKey: 'visual', order: 0, visible: true },
      { columnId: 'dialogue', kind: 'builtin', labelKey: 'dialogue', order: 1, visible: true },
      { columnId: 'whyItWorks', kind: 'custom', labelKey: '为什么抓人', order: 2, visible: true },
    ],
    rows: [first, second],
  }
}

describe('portable case shot table', () => {
  it('keeps old packages absent and round trips custom analysis through the canvas cells', () => {
    expect(readCaseShotTable(undefined)).toBeUndefined()
    const original = example()
    const table = readCaseShotTable({ shotTable: original })!.shotTable
    const meta = normalizeShotTableMeta(JSON.parse(JSON.stringify({ shotTable: table })))
    const restored = readShotTable(meta)!
    expect(restored.columns).toEqual(original.columns)
    expect(restored.rows.map(row => row.cells)).toEqual(original.rows.map(row => row.cells))
    expect(restored.rows.map(row => row.durationSeconds)).toEqual([1.3, 1.7])
    table.rows[0]!.cells.whyItWorks = '改过的分析'
    expect(original).toEqual(example())
  })

  it('keeps film and reusable notes distinct, and joins names to dialogue only when they still match', () => {
    const original = example()
    const part = { firstRowId: 'fact-1', lastRowId: 'fact-2', title: '先看空杯，再看猫爪', how: '切到桌下',
      link: '开头', purpose: '先给结果再揭开原因', without: '失去悬念' }
    const film = { cuts: [1.3, 3], hook: '猫为什么藏在桌下？', parts: [part],
      skill: { hook: '先见异常，再揭示原因', needs: ['反常细节'], turnRowIds: ['fact-2'], suitable: [], unsuitable: [], unknowns: [] } }
    const columns = [...original.columns,
      { columnId: 'purpose', kind: 'custom', labelKey: '这一镜的作用', order: 3, visible: true }]
    const [first, second] = original.rows
    const withFields = { ...original, columns, rows: [first,
      { ...second, cells: { ...second.cells, dialogue: '又是你。\n喵。', speakers: '店主\n猫', purpose: '揭晓原因' } }] }
    const { shotTable: facts, shotTableFilm } = readCaseShotTable({ shotTable: withFields, shotTableFilm: film })!
    const meta = normalizeShotTableMeta(JSON.parse(JSON.stringify({ shotTable: facts, shotTableFilm })))
    expect(readShotTableFilm(meta, readShotTable(meta)!)).toEqual(film)
    // 表里一个新键都不许多：已发出去的版本整张表严格校验。
    expect(() => readCaseShotTable({ shotTable: { ...withFields, film } })).toThrow()
    expect(shotTableDialogueLines(facts.rows[1].cells)).toEqual([
      { speaker: '店主', text: '又是你。' }, { speaker: '猫', text: '喵。' },
    ])
    facts.rows[1].cells.dialogue = '只剩一句'
    expect(shotTableDialogueLines(facts.rows[1].cells)).toEqual([{ text: '只剩一句' }])
    expect(shotTableDialogueLines(facts.rows[0].cells)).toEqual([])
    for (const badSkill of [
      { ...film.skill, product: { firstShownRowId: 'missing' } },
      { ...film.skill, product: { firstNamedRowId: 'missing' } },
      { ...film.skill, turnRowIds: ['missing'] },
      { ...film.skill, turnRowIds: ['fact-1', 'fact-1'] },
    ]) {
      expect(() => readCaseShotTable({ shotTable: withFields, shotTableFilm: { ...film, skill: badSkill } })).toThrow()
    }
    for (const badPart of [{ ...part, lastRowId: 'missing' }, { ...part, firstRowId: 'fact-2' }]) {
      expect(() => readCaseShotTable({ shotTable: withFields, shotTableFilm: { ...film, parts: [badPart] } })).toThrow()
    }
  })

  it('never turns a supplied broken, unfinished or project-bound table into an absent one', () => {
    const table = example()
    for (const value of [
      null, { ...table, schemaVersion: 2 },
      { ...table, source: { ...table.source, status: 'running' } },
      { ...table, source: { ...table.source, sourceAssetRef: 'nomi-local://old/film.mp4' } },
      { ...table, rows: [{ ...table.rows[0], keyframeRef: 'nomi-local://old/still.png' }, table.rows[1]] },
    ]) expect(() => readCaseShotTable({ shotTable: value })).toThrow()
  })

  it('does not accept a gap, overlapping shots or a hidden second copy of the analysis', () => {
    const table = example()
    const [first, second] = table.rows
    expect(() => readCaseShotTable({ shotTable: { ...table, rows: [] } })).toThrow()
    // 1.339、1.34、1.341 都会落在 1.3，不能用显示精度掩盖原始错位。
    expect(() => readCaseShotTable({ shotTable: { ...table, source: { ...table.source, durationSeconds: 3.031 } } })).toThrow()
    for (const startSeconds of [1.1, 1.339, 1.341, 1.8]) {
      expect(() => readCaseShotTable({ shotTable: { ...table, rows: [first, { ...second, startSeconds }] } })).toThrow()
    }
    expect(() => readCaseShotTable({ shotTable: { ...table, columns: table.columns.slice(0, 2) } })).toThrow()
  })
})
