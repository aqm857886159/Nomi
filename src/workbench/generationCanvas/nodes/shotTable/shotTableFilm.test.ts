import { describe, expect, it } from 'vitest'
import {
  normalizeShotTableMeta, readShotTable, readShotTableFilm, shotTableDialogueLines, shotTableDocumentSchema,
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
  cuts: [2, 4, 6],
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
const snapshot = (shotTable: unknown, shotTableFilm?: unknown) => ({
  nodes: [{ id: 'table', kind: 'shot_table', title: '片子', position: { x: 0, y: 0 },
    meta: { shotTable, ...(shotTableFilm ? { shotTableFilm } : {}) } }],
  edges: [], groups: [], selectedNodeIds: [],
})

describe('one film on the existing fact table', () => {
  it('round trips old tables and side notes, ignores notes that no longer fit, refuses unknown table keys', () => {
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
    const notes = { ...film, cuts: [1, 2, 3] }
    for (const filmNotes of [undefined, notes]) {
      const loaded = loadCanvas(snapshot(old, filmNotes))
      const saved = JSON.parse(JSON.stringify(saveCanvas(loaded.snapshot, loaded.unread)))
      const reopened = normalizeStoreSnapshot(saved)
      const { meta } = reopened.nodes[0]
      expect(readShotTable(meta)).toEqual(old)
      expect(readShotTableFilm(meta, readShotTable(meta)!)).toEqual(filmNotes)
    }
    const many = Array.from({ length: 121 }, (_, i) => ({ ...old.rows[0], rowId: 'stable-' + i, order: i + 1,
      startSeconds: i, endSeconds: i + 1 }))
    const long = { cuts: many.map(row => row.endSeconds), hook: '一段', parts: [
      { firstRowId: 'stable-0', lastRowId: 'stable-120', title: '全片', how: '连续动作' },
    ] }
    const table = shotTableDocumentSchema.parse({ ...old, rows: many })
    expect(readShotTableFilm({ shotTableFilm: long }, table)).toEqual(long)
    const [first, last] = notes.parts
    const short = shotTableDocumentSchema.parse(old)
    for (const bad of [
      { ...notes, extra: true }, { ...notes, parts: [] }, { ...notes, parts: [first] },
      { ...notes, cuts: [1, 2] }, { ...notes, cuts: [1, 2.5, 3] },
      { ...notes, parts: [first, { ...last, firstRowId: 'fact-1' }] },
      { ...notes, parts: [first, { ...last, firstRowId: 'fact-3' }] },
      { ...notes, parts: [last, first] }, { ...notes, parts: [first, { ...last, lastRowId: 'gone' }] },
      { ...notes, skill: { ...notes.skill, turnRowIds: ['fact-2', 'fact-2'] } },
      { ...notes, skill: { ...notes.skill, product: { firstShownRowId: 'gone' } } },
    ]) {
      // 对不上的整片判断只是不认，表和项目照常打开。
      expect(readShotTableFilm({ shotTableFilm: bad }, short)).toBeUndefined()
      expect(() => normalizeShotTableMeta({ shotTable: old, shotTableFilm: bad })).not.toThrow()
    }
    // 已发出去的版本整张表严格校验：表里一个新键都不许多。
    expect(shotTableDocumentSchema.safeParse({ ...old, film: notes }).success).toBe(false)
  })

  it('drops stale speakers after a same-line-count edit and forgets the old analysis once the cuts change', () => {
    const base = table()
    const enriched = shotTableDocumentSchema.parse({
      ...base,
      columns: [...base.columns, { columnId: 'purpose', kind: 'custom', labelKey: '这一镜的作用', order: 6, visible: true }],
      rows: base.rows.map(row => row.rowId === note.rowId ? {
        ...row, cells: { ...row.cells, purpose: note.purpose, dialogue: note.dialogue, speakers: note.speakers },
      } : row),
    })
    expect(shotTableDialogueLines(enriched.rows[0].cells)).toEqual([{ text: '谁呀？', speaker: '甲' }, { text: '是我。', speaker: '乙' }])
    const store = useGenerationCanvasStore.getState()
    const previous = store.readDocumentSnapshot()
    try {
      store.restoreSnapshot(snapshot(enriched, film))
      editShotTableFacts('table', current => ({
        ...current, rows: current.rows.map(row => row.rowId === note.rowId
          ? { ...row, cells: { ...row.cells, dialogue: '谁呀？\n是你。' } } : row),
      }))
      const { meta } = useGenerationCanvasStore.getState().nodes.find(n => n.id === 'table')!
      const edited = readShotTable(meta)!
      expect(edited.rows[0].cells).not.toHaveProperty('speakers')
      expect(edited.rows[0].cells.purpose).toBe(note.purpose)
      expect(readShotTableFilm(meta, edited)).toEqual(film)
      const rebuilt = deconstructionResultToShotTable(edited, result)
      expect(rebuilt.rows[0].cells.purpose).toBe('')
      expect(rebuilt.rows[0].cells.dialogue).toBe(result.shots[0].dialogue)
      const recut = deconstructionResultToShotTable(edited, { ...result, shots: result.shots.map(shot =>
        shot.index === 1 ? { ...shot, endSeconds: 1.5 } : shot.index === 2 ? { ...shot, startSeconds: 1.5 } : shot) })
      expect(readShotTableFilm(meta, recut)).toBeUndefined()
    } finally {
      store.restoreSnapshot(previous)
    }
  })
})
