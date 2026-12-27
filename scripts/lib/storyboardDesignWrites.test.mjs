import { describe, expect, it } from 'vitest'
import { findStoryboardDesignMapWrites, findWholePlanWriters } from './storyboardDesignWrites.mjs'

// check:storyboard-owner 第四段：store 之外直接写分镜设计表的四种写法都要被认出来，读不能误报（2026-11-13 独立验收 C6）。
const forms = (source) => findStoryboardDesignMapWrites(source).map((hit) => hit.form)

describe('direct writes to storyboardDesignsByDocumentId', () => {
  it.each([
    ['property', 'useStore.setState({ storyboardDesignsByDocumentId: next })'],
    ['shorthand', 'const storyboardDesignsByDocumentId = {}; useStore.setState({ storyboardDesignsByDocumentId })'],
    ['computed', "useStore.setState({ ['storyboardDesignsByDocumentId']: next })"],
    ['computed', "useStore.setState({ 'storyboardDesignsByDocumentId': next })"],
    ['mutation', "useStore.getState().storyboardDesignsByDocumentId['doc-1'] = designs"],
    ['mutation', 'useStore.getState().storyboardDesignsByDocumentId[id][0].plan.shots[0].durationSec = Number.NaN'],
    ['mutation', "useStore.getState()['storyboardDesignsByDocumentId'][id] = designs"],
    ['mutation', 'delete useStore.getState().storyboardDesignsByDocumentId[id]'],
    ['mutation', 'Object.assign(useStore.getState().storyboardDesignsByDocumentId, patch)'],
    ['mutation', 'useStore.getState().storyboardDesignsByDocumentId[id].push(design)'],
    ['mutation', 'state.storyboardDesignsByDocumentId[id]![0]!.revision++'],
  ])('%s: %s', (form, source) => {
    expect(forms(source)).toEqual([form])
  })

  it.each([
    'const designs = useStore.getState().storyboardDesignsByDocumentId[id]',
    'const { storyboardDesignsByDocumentId } = useStore.getState()',
    'const next = { ...state.storyboardDesignsByDocumentId }',
    'const sorted = state.storyboardDesignsByDocumentId[id].slice().sort(byTitle)',
    'const has = Boolean(state.storyboardDesignsByDocumentId[id]) ? a : b',
    'const pick = (s) => s.storyboardDesignsByDocumentId',
  ])('reading is not a write: %s', (source) => {
    expect(forms(source)).toEqual([])
  })

  it('known blind spot: an alias mutated through a local variable is not seen (needs data flow)', () => {
    expect(forms('const map = useStore.getState().storyboardDesignsByDocumentId; map[id] = designs')).toEqual([])
  })
})

// 第五段：改方案只许「在最新那份上改这一处」（editStoryboardPlan）；整份交进来的门只给作者用（2026-12-27，@ 选的参考图被旧的整份冲掉）。
describe('who hands in a whole storyboard plan', () => {
  it.each([
    'useWorkbenchStore.getState().setStoryboardPlan({ ...plan, shots }, documentId, designId)',
    'const { setStoryboardPlan } = useWorkbenchStore.getState()',
    "const save = useWorkbenchStore((state) => state['setStoryboardPlan'])",
    'const save = useWorkbenchStore((state) => state.setStoryboardPlan)',
  ])('seen: %s', (source) => {
    expect(findWholePlanWriters(source)).toEqual([1])
  })

  it.each([
    'useWorkbenchStore.getState().editStoryboardPlan({ documentId, designId }, (latest) => removeShot(latest, shotId))',
    'useWorkbenchStore.getState().setStoryboardPlannerLauncher(open)',
    '// 旧写法 setStoryboardPlan(plan) 已经没有了\nconst a = 1',
  ])('not a whole-plan write: %s', (source) => {
    expect(findWholePlanWriters(source)).toEqual([])
  })
})
