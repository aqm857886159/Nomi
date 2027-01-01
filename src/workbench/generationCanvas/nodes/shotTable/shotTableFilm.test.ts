import { describe, expect, it } from 'vitest'
import {
  normalizeShotTableMeta, readShotTable, shotTableDialogueLines, shotTableDocumentSchema,
} from '../../../../../electron/shared/canvas/shotTable'
import { loadCanvas, saveCanvas } from '../../store/canvasSavedForm'
import { normalizeStoreSnapshot } from '../../store/canvasSnapshotNormalizer'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { editShotTableFacts } from './shotTableActions'
import { createDeconstructionShotTable, deconstructionResultToShotTable } from './shotTableFacts'

const result = {
  durationSeconds: 6, hasAudio: true, failedShotIndexes: [],
  shots: [1, 2, 3].map(index => ({
    index, startSeconds: (index - 1) * 2, endSeconds: index * 2, durationSeconds: 2,
    sourceFrameUrl: 'nomi-local://project/frame.png', shotSize: 'close', mood: 'quiet', visual: '开门',
    onScreenText: '', dialogue: index === 1 ? '谁呀？ 是我。' : '', carriedOver: index === 2,
    imagePrompt: '', motionPrompt: '', custom: {},
  })),
}
const film = {
  hook: '门外的人说了屋里的话',
  parts: [
    { firstRowId: 'fact-1', lastRowId: 'fact-1', title: '敲门', how: '只听见声音', link: '开头', purpose: '提出疑问', without: '缺少悬念' },
    { firstRowId: 'fact-2', lastRowId: 'fact-3', title: '开门', how: '拉远', link: '因为有人追问', purpose: '给出答案', without: '疑问没有答案' },
  ],
  skill: {
    hook: '先给反常信号，再揭晓原因',
    product: { firstShownRowId: 'fact-3', entry: '跟着动作出现', share: 0.25 },
    turnRowIds: ['fact-2'], suitable: ['能直观演示'], unsuitable: [], needs: ['实物图'], unknowns: ['报名字的时间'],
  },
}
const note = { rowId: 'fact-1', purpose: '留下疑问', dialogue: '谁呀？\n是我。', speakers: '甲\n乙' }
const table = () => deconstructionResultToShotTable(createDeconstructionShotTable('source', '片子'), result)
const snapshot = (shotTable: unknown) => ({
  nodes: [{ id: 'table', kind: 'shot_table', title: '片子', position: { x: 0, y: 0 }, meta: { shotTable } }],
  edges: [], groups: [], selectedNodeIds: [],
})

describe('one film on the existing fact table', () => {
  it('round trips old and enriched tables and refuses broken references or unknown keys', () => {
    const old = {
      schemaVersion: 1, revision: 3, updatedAt: '2025-08-01T00:00:00.000Z',
      source: { kind: 'deconstruction', sourceNodeId: 'source', title: '旧表', status: 'ready' },
      view: { selectedRowIds: ['fact-2'], density: 'auto' },
      columnSetId: 'facts', columns: [{ columnId: 'legacy', kind: 'custom', labelKey: '旧列', order: 0, visible: true }],
      rows: [1, 2, 3].map(index => ({
        rowId: 'fact-' + index, order: index, startSeconds: index - 1, endSeconds: index,
        durationSeconds: 1, carriedOver: false, cells: { dialogue: '原句', legacy: '手填' },
      })),
    }
    expect(old).not.toHaveProperty('film')
    expect(old.rows[0].cells).not.toHaveProperty('speakers')
    expect(old.rows[0].cells).not.toHaveProperty('purpose')
    for (const value of [old, { ...old, film }]) {
      const loaded = loadCanvas(snapshot(value))
      const saved = JSON.parse(JSON.stringify(saveCanvas(loaded.snapshot, loaded.unread)))
      const reopened = normalizeStoreSnapshot(saved)
      expect(readShotTable(reopened.nodes[0].meta)).toEqual(value)
    }
    const many = Array.from({ length: 121 }, (_, i) => ({ ...old.rows[0], rowId: 'stable-' + i, order: i + 1,
      startSeconds: i, endSeconds: i + 1 }))
    const full = { ...old, rows: many, film: { hook: '一段', parts: [
      { firstRowId: 'stable-0', lastRowId: 'stable-120', title: '全片', how: '连续动作' },
    ] } }
    expect(readShotTable({ shotTable: full })).toEqual(full)
    const [first, last] = film.parts
    for (const bad of [
      { ...film, extra: true }, { ...film, parts: [] }, { ...film, parts: [first] },
      { ...film, parts: [first, { ...last, firstRowId: 'fact-1' }] },
      { ...film, parts: [first, { ...last, firstRowId: 'fact-3' }] },
      { ...film, parts: [last, first] }, { ...film, parts: [first, { ...last, lastRowId: 'gone' }] },
      { ...film, skill: { ...film.skill, turnRowIds: ['fact-2', 'fact-2'] } },
      { ...film, skill: { ...film.skill, product: { firstShownRowId: 'gone' } } },
    ]) {
      const meta = { shotTable: { ...old, film: bad } }
      expect(readShotTable(meta)).toBeUndefined()
      expect(() => normalizeShotTableMeta(meta)).toThrow()
    }
    expect(shotTableDocumentSchema.safeParse({ ...old, future: true }).success).toBe(false)
  })

  it('drops stale speakers after a same-line-count edit and forgets the old analysis on a full rebuild', () => {
    const base = table()
    const enriched = shotTableDocumentSchema.parse({
      ...base, film,
      columns: [...base.columns, { columnId: 'purpose', kind: 'builtin', labelKey: 'purpose', order: 6, visible: true }],
      rows: base.rows.map(row => row.rowId === note.rowId ? {
        ...row, cells: { ...row.cells, purpose: note.purpose, dialogue: note.dialogue, speakers: note.speakers },
      } : row),
    })
    expect(shotTableDialogueLines(enriched.rows[0].cells)).toEqual([{ text: '谁呀？', speaker: '甲' }, { text: '是我。', speaker: '乙' }])
    const store = useGenerationCanvasStore.getState()
    const previous = store.readDocumentSnapshot()
    try {
      store.restoreSnapshot(snapshot(enriched))
      editShotTableFacts('table', current => ({
        ...current, rows: current.rows.map(row => row.rowId === note.rowId
          ? { ...row, cells: { ...row.cells, dialogue: '谁呀？\n是你。' } } : row),
      }))
      const edited = readShotTable(useGenerationCanvasStore.getState().nodes.find(n => n.id === 'table')?.meta)!
      expect(edited.rows[0].cells).not.toHaveProperty('speakers')
      expect(edited.rows[0].cells.purpose).toBe(note.purpose)
      expect(edited.film).toEqual(film)
      const rebuilt = deconstructionResultToShotTable(edited, result)
      expect(rebuilt).not.toHaveProperty('film')
      expect(rebuilt.columns.some(c => c.columnId === 'purpose')).toBe(false)
      expect(rebuilt.rows[0].cells).not.toHaveProperty('purpose')
      expect(rebuilt.rows[0].cells.dialogue).toBe(result.shots[0].dialogue)
    } finally {
      store.restoreSnapshot(previous)
    }
  })
})
