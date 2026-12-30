/**
 * 目标（创作者视角）：老项目打开再存，分镜一个字不少；更新的版本给一镜加了一格内容，他用这一版打开、改几处再存，那一格还在。
 *
 * 走的是真的读盘、写口和存盘：`normalizePayload`（读盘、存盘共用的唯一入口）和 store 的 `editStoryboardPlan`。
 * 老项目是仓库里真从 0.24.1 / 0.25.1 导出的样本，不手写。
 */
import fs from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listOldProjectFiles } from '../../../../tests/world/oldUserData.mjs'
import { normalizePayload } from '../../project/projectNormalize'
import type { StoryboardDesign } from '../../workbenchTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { applySplitSuggestion } from '../../generationCanvas/agent/storyboardStrategy'
import { editShot, insertShotAt } from '../../generationCanvas/agent/storyboardPlanEdits'
import { parseStoryboardPlan, storyboardPlanSchema } from '../../../../electron/shared/storyboard/storyboardPlanSchema'
import { appendEmptyGeneratedFrame, migrateLegacyShotKeyframeInput, openingGeneratedFramePlan, patchOpeningGeneratedFrame } from '../../../../electron/shared/storyboard/shotFrames'
import { patchAgentStoryboardDesign } from './agentStoryboardDesign'

vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding: { projectId: 'p' }, signal: new AbortController().signal, assertCurrent: () => {},
  }),
}))

type SavedPayload = Record<string, unknown> & { storyboardDesignsByDocumentId?: Record<string, StoryboardDesign[]> }
const oldProjects = listOldProjectFiles()
  .map(({ name, file }) => ({ name, payload: (JSON.parse(fs.readFileSync(file, 'utf8')) as { payload: SavedPayload }).payload }))
  .filter(({ payload }) => Object.values(payload.storyboardDesignsByDocumentId ?? {}).flat().some((design) => design.plan?.shots.length))

describe('老项目打开再存，分镜一个字不少', () => {
  it('样本里真有 0.24.1 和 0.25.1 的分镜', () => {
    expect(oldProjects.map(({ name }) => name.split('-')[0])).toEqual(expect.arrayContaining(['v0.24.1', 'v0.25.1']))
  })

  it.each(oldProjects)('$name', ({ payload }) => {
    const saved = normalizePayload(structuredClone(payload)).storyboardDesignsByDocumentId
    const expected = Object.fromEntries(Object.entries(payload.storyboardDesignsByDocumentId ?? {}).map(([docId, designs]) => [
      docId,
      designs.map((design) => ({
        ...design,
        plan: {
          ...design.plan,
          shots: design.plan.shots.map((shot) => migrateLegacyShotKeyframeInput(shot)),
        },
      })),
    ]))
    expect(saved).toEqual(expected)
  })
})

describe('这一版不认得的格子，改了别处再存还在', () => {
  const source = oldProjects.find(({ name }) => name.startsWith('v0.24.1-storyboard'))!.payload
  const NEWER = { futureNote: { photo: 'p-1' }, title: '推门' }
  const [documentId, [design]] = Object.entries(source.storyboardDesignsByDocumentId!)[0] as [string, StoryboardDesign[]]
  const at = { documentId, designId: design!.id }

  /** 更新的版本存下的同一个项目：每一镜多了一格未知字段。 */
  const newer = (): SavedPayload => {
    const payload = structuredClone(source)
    const target = payload.storyboardDesignsByDocumentId![documentId]![0]!
    target.plan.shots = target.plan.shots.map((shot) => ({ ...shot, ...NEWER }))
    return payload
  }
  const shotsSaved = () => normalizePayload({ ...structuredClone(source), storyboardDesignsByDocumentId: useWorkbenchStore.getState().storyboardDesignsByDocumentId })
    .storyboardDesignsByDocumentId![documentId]![0]!.plan.shots

  beforeEach(() => {
    const opened = normalizePayload(newer())
    const store = useWorkbenchStore.getState()
    store.hydrateWorkbenchDocuments(opened.workbenchDocuments!, documentId)
    store.hydrateStoryboardDesigns(opened.storyboardDesignsByDocumentId!)
  })

  const ids = design!.plan.shots.map((shot) => shot.shotId!)
  const everyShotKeepsIt = () => {
    for (const shot of shotsSaved().filter((row) => ids.includes(row.shotId!))) {
      expect(shot).toMatchObject(NEWER)
    }
  }

  it.each([
    ['他在表里改这一镜的画面', () => useWorkbenchStore.getState().editStoryboardPlan(at, (latest) => editShot(latest, ids[0]!, () => ({ prompt: '改一句' })))],
    ['助手改这一镜的画面', () => patchAgentStoryboardDesign({ projectId: 'p', ...at, shotId: ids[0], patch: { prompt: '改一句' } })],
    ['在它后面插一镜', () => useWorkbenchStore.getState().editStoryboardPlan(at, (latest) => insertShotAt(latest, 1))],
    ['把它拆成两镜', () => useWorkbenchStore.getState().editStoryboardPlan(at, (latest) => applySplitSuggestion(latest, {
      shotId: ids[0], pieces: [{ durationSec: 3 }, { durationSec: 2 }] } as never))],
  ])('%s', (_name, edit) => {
    const before = JSON.stringify(shotsSaved())
    edit()
    expect(JSON.stringify(shotsSaved())).not.toBe(before)
    everyShotKeepsIt()
  })

  it('旧首帧的扩展内容随改稿和未启用草稿往返，不进助手交稿和生成计划', () => {
    const payload = newer()
    const plan = payload.storyboardDesignsByDocumentId![documentId]![0]!.plan
    const extension = { futureCrop: { focus: [0, 1], locked: false } }
    // 原样本第一镜开着，第二镜关着。第二镜只剩这一版认不出的内容。
    const [first, second] = plan.shots
    Object.assign(Reflect.get(first!, 'keyframe'), extension)
    Object.assign(second!, { keyframe: { enabled: false, ...extension } })
    const opened = normalizePayload(payload)
    const store = useWorkbenchStore.getState()
    store.hydrateStoryboardDesigns(opened.storyboardDesignsByDocumentId!)
    store.editStoryboardPlan(at, latest => editShot(latest, ids[0]!, shot =>
      patchOpeningGeneratedFrame(shot, { prompt: '改过的首帧' })))

    const [active, inactive] = shotsSaved()
    expect(active!.frames?.[0]?.source).toEqual({ kind: 'generate', prompt: '改过的首帧', ...extension })
    expect(inactive!.frames).toBeUndefined()
    expect(inactive!.inactiveFirstFrameDraft).toEqual({ prompt: '', ...extension })
    expect(openingGeneratedFramePlan(active!)).toEqual({ prompt: '改过的首帧' })
    const authored = parseStoryboardPlan(plan)
    expect(authored.shots[0]!.frames?.[0]?.source).not.toHaveProperty('futureCrop')
    expect(authored.shots[1]!.inactiveFirstFrameDraft).toBeUndefined()
  })

  it('旧首帧加第二幅后，助手改首帧仍照原片两行，改时长只更新这镜的秒数', () => {
    const payload = newer()
    const learnedFrom = { tableNodeId: 'table', rowIds: ['fact-3', 'fact-4'], seconds: 4.5, note: '两段并成一镜' }
    Object.assign(payload.storyboardDesignsByDocumentId![documentId]![0]!.plan.shots[0]!, { learnedFrom })
    const store = useWorkbenchStore.getState()
    store.hydrateStoryboardDesigns(normalizePayload(payload).storyboardDesignsByDocumentId!)
    store.editStoryboardPlan(at, latest => editShot(latest, ids[0]!, shot => appendEmptyGeneratedFrame(shot).patch))
    const [before, other] = shotsSaved()
    expect(before!.frames).toHaveLength(2)
    const amend = (patch: Record<string, unknown>) => patchAgentStoryboardDesign({ projectId: 'p', ...at, shotId: ids[0], patch })
    expect(amend({ storyboard: { keyframe: { enabled: true, prompt: '雨停后推开门' } } })).toMatchObject({ status: 'saved' })
    const [edited] = shotsSaved()
    expect(edited).toMatchObject({ ...NEWER, learnedFrom, durationSec: 5 })
    expect(edited!.frames).toEqual([
      { ...before!.frames![0]!, source: { ...before!.frames![0]!.source, prompt: '雨停后推开门' } },
      before!.frames![1],
    ])
    expect(amend({ parameters: { duration: 6 } })).toMatchObject({ status: 'saved' })
    const [retimed, untouched] = shotsSaved()
    expect(retimed).toMatchObject({ ...NEWER, durationSec: 6, learnedFrom: { ...learnedFrom, seconds: 6 } })
    expect(retimed!.frames).toEqual(edited!.frames)
    expect(retimed).not.toHaveProperty('keyframe')
    expect(untouched).toEqual(other)
  })

  it('助手交来的整份方案照旧不留不认得的格子，也不收镜名', () => {
    const plan = parseStoryboardPlan(newer().storyboardDesignsByDocumentId![documentId]![0]!.plan)
    for (const shot of plan.shots) {
      expect(shot).not.toHaveProperty('futureNote')
      expect(shot).not.toHaveProperty('title')
    }
    const migratedDesignPlan = {
      ...design!.plan,
      shots: design!.plan.shots.map((shot) => migrateLegacyShotKeyframeInput(shot)),
    }
    expect(storyboardPlanSchema.parse(design!.plan)).toEqual(migratedDesignPlan)
  })
})
