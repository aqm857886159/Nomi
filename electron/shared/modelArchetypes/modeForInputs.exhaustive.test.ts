// 设计卡「11-12 改向」第 3 步：每个档案 × 每个存着的方式（外加一个乱写的、和没存）× 0–4 张图和几种别的输入 × 两种偏好来历，
// 现算出的方式都守住这几条：没放输入 = 文生；偏好放得下全部才用；有方式放得下全部就一定放得下全部；都放不下时收得最多。
// 反例：把 modeForInputs 改回「直接用存着的 modeId」→「放得下全部就放得下全部」「偏好放不下不算数」两组红；
// 把自动换方式关掉（偏好放不下也照用）→ 同两组红。
// 任务方式（图层分离 `layerSplit`）另一条规则：按输入挑绝不落到它；选定了它就照它发（多放的不会发、一件没放 = needsInput）。
// 反例：③ 循环不跳过任务方式 → 「绝不自动落到任务方式」红；选定后仍按输入换走 → 「选定的任务方式照它发」红。
import { describe, expect, it } from 'vitest'
import { resolveCanvasMode } from '../canvas/canvasModeInputs'
import { MODEL_ARCHETYPES } from './builtInCatalog'
import { SLOT_ACCEPTS } from './anchorPolicy'
import { modeForInputs, modeIsTaskChoice, modeTakenCount, modeTakesAllInputs, type ModeInput, type ModePreference } from './modeForInputs'

const REFERENCE: ModeInput['slots'] = ['image_ref', 'video_ref', 'source_video', 'first_frame', 'last_frame', 'audio_ref']
const image = (): ModeInput => ({ slots: REFERENCE, asset: 'image' })
const images = (count: number): ModeInput[] => Array.from({ length: count }, image)
const INPUTS: Record<string, ModeInput[]> = {
  none: [],
  oneImage: images(1),
  twoImages: images(2),
  threeImages: images(3),
  fourImages: images(4),
  onlyFirstFrame: [{ slots: ['first_frame', 'image_ref'], asset: 'image' }],
  firstFrameAndTwoRefs: [{ slots: ['first_frame', 'image_ref'], asset: 'image' }, image(), image()],
  referenceVideo: [{ slots: REFERENCE, asset: 'video' }],
  onlyReferenceAudio: [{ slots: REFERENCE, asset: 'audio' }],
  sourceVideo: [{ slots: ['source_video', 'video_ref'], asset: 'video' }],
}

const visual = MODEL_ARCHETYPES.filter((archetype) => archetype.kind !== 'audio')
const cells = visual.flatMap((archetype) =>
  [null, ...archetype.modes.map((mode) => mode.id), 'not-a-mode'].flatMap((modeId) =>
    (['unknown', 'human'] as const).flatMap((chosenBy) =>
      Object.entries(INPUTS).map(([inputName, inputs]) => ({
        archetype, preference: modeId === null ? null : ({ modeId, chosenBy } as ModePreference), inputName, inputs,
      })))))
/** 偏好是一个任务方式（图层分离，或通用图模型上另带的放大档）：这几格走「选定就照它发」那条规则，不进按输入挑的几组。 */
const prefersTaskChoice = (cell: (typeof cells)[number]) => {
  const mode = cell.preference && cell.archetype.modes.find((candidate) => candidate.id === cell.preference!.modeId)
  return Boolean(mode && modeIsTaskChoice(mode, cell.archetype))
}
const label = (cell: (typeof cells)[number]) => `${cell.archetype.id}:${cell.preference?.modeId ?? '-'}/${cell.preference?.chosenBy ?? '-'}/${cell.inputName}`
// 这些格只提供素材，没有填源任务号。编辑和续写可以先选中，但没有源时绝不能说已齐。
function expectedStatus(cell: (typeof cells)[number], mode: (typeof visual)[number]['modes'][number]) {
  const missingSource = cell.preference?.modeId === mode.id && mode.slots.some(slot => slot.min > 0 && slot.sourceTaskIdParam
    && !cell.inputs.some(input => input.slots.includes(slot.kind) && SLOT_ACCEPTS[slot.kind].includes(input.asset)))
  return missingSource ? 'needsInput' : 'ok'
}
const requiredOk = (mode: (typeof visual)[number]['modes'][number], inputs: readonly ModeInput[]) =>
  modeTakenCount(mode, inputs) > 0 && modeForInputs({ ...visual[0]!, modes: [mode], defaultModeId: mode.id }, inputs, null).status === 'ok'

describe('modeForInputs 穷举（档案 × 存着的方式 × 输入）', () => {
  it('覆盖了全部档案和 0–4 张图', () => {
    expect(MODEL_ARCHETYPES.length).toBeGreaterThanOrEqual(130)
    expect(cells.length).toBeGreaterThan(visual.length * 10 * 2)
  })

  it('① 没放输入时按文生；明确选了可填源任务号的方式则等来源，清除选择后仍按文生', () => {
    const wrong = cells.filter((cell) => !cell.inputs.length && !prefersTaskChoice(cell) && cell.archetype.modes.some((mode) => mode.intent === 'text'))
      .filter((cell) => {
        const result = modeForInputs(cell.archetype, cell.inputs, cell.preference)
        const preferred = cell.archetype.modes.find(mode => mode.id === cell.preference?.modeId)
        if (!preferred?.slots.some(slot => slot.sourceTaskIdParam)) return result.mode.slots.length !== 0
        return result.mode.id !== preferred.id || result.status !== 'needsInput' || result.taken !== 0
          || modeForInputs(cell.archetype, cell.inputs, null).mode.slots.length !== 0
      })
    expect(wrong.map(label)).toEqual([])
  })

  it('有方式放得下全部输入 → 现算的那种一定放得下全部（② ③ ④：自动换成放得下的）', () => {
    const wrong = cells.filter((cell) => cell.inputs.length > 0 && !prefersTaskChoice(cell) && cell.archetype.modes.some((mode) => modeTakesAllInputs(mode, cell.inputs)))
      .filter((cell) => {
        const result = modeForInputs(cell.archetype, cell.inputs, cell.preference)
        return !(result.status === expectedStatus(cell, result.mode) && result.taken === cell.inputs.length && modeTakesAllInputs(result.mode, cell.inputs))
      })
    expect(wrong.map(label)).toEqual([])
  })

  /**
   * 偏好只能把参考视频当接力首帧（没有参考视频格、有首帧格），而另有方式原样收下这段视频：不算放得下。
   * 用每格只放一个件的笨办法判，不复用被测函数的内部。
   */
  const relayInsteadOfReference = (cell: (typeof cells)[number]): boolean => {
    if (cell.inputName !== 'referenceVideo') return false
    const preferred = cell.archetype.modes.find((mode) => mode.id === cell.preference!.modeId)!
    const kinds = new Set(preferred.slots.map((slot) => slot.kind))
    if (kinds.has('video_ref') || kinds.has('source_video') || !kinds.has('first_frame')) return false
    return cell.archetype.modes.some((mode) => mode.slots.some((slot) => slot.kind === 'video_ref' || slot.kind === 'source_video') && modeTakesAllInputs(mode, cell.inputs))
  }

  it('③ 偏好放得下全部 → 用偏好；放不下 → 不用它（手选只在放得下全部时生效；首帧偏好不把参考视频悄悄当接力首帧）', () => {
    const wrong = cells.filter((cell) => cell.preference && cell.inputs.length > 0).filter((cell) => {
      const preferred = cell.archetype.modes.find((mode) => mode.id === cell.preference!.modeId)
      if (!preferred) return false
      const result = modeForInputs(cell.archetype, cell.inputs, cell.preference)
      const fits = modeTakesAllInputs(preferred, cell.inputs) && !relayInsteadOfReference(cell)
      const selected = result.mode.id === preferred.id && result.taken === cell.inputs.length
        && result.status === expectedStatus(cell, preferred)
      return fits !== selected
    })
    expect(wrong.map(label)).toEqual([])
  })

  it('keeps the largest partial fit when no non-task mode is ready and there is no text mode', () => {
    const partial = cells.filter(cell => cell.inputs.length && !prefersTaskChoice(cell)
      && !cell.archetype.modes.some(mode => mode.intent === 'text' || (!modeIsTaskChoice(mode, cell.archetype) && requiredOk(mode, cell.inputs))))
    const wrong = partial.filter(({ archetype, inputs, preference }) => {
      const expected = Math.max(0, ...archetype.modes.filter(mode => !modeIsTaskChoice(mode, archetype)).map(mode => modeTakenCount(mode, inputs)))
      const result = modeForInputs(archetype, inputs, preference)
      return result.status !== 'needsInput' || result.taken !== expected || modeTakenCount(result.mode, inputs) !== expected
    })
    expect(partial.some(cell => cell.archetype.modes.some(mode => modeTakenCount(mode, cell.inputs) > 0))).toBe(true)
    expect(wrong.map(label)).toEqual([])
  })

  it('⑧ 没有方式放得下全部 → 留在收得最多的那种（taken 不比任何能发的方式少），多出的不会发', () => {
    const wrong = cells.filter((cell) => cell.inputs.length > 0 && !cell.archetype.modes.some((mode) => modeTakesAllInputs(mode, cell.inputs)))
      .filter((cell) => {
        const result = modeForInputs(cell.archetype, cell.inputs, cell.preference)
        if (result.status !== 'ok') return false
        const best = Math.max(0, ...cell.archetype.modes.filter((mode) => requiredOk(mode, cell.inputs)).map((mode) => modeTakenCount(mode, cell.inputs)))
        return result.taken !== modeTakenCount(result.mode, cell.inputs) || result.taken < best || result.taken >= cell.inputs.length
      })
    expect(wrong.map(label)).toEqual([])
  })

  it('一件都收不下 → 有文生就按文生发（inputsNotAccepted），否则 needsInput；绝不说 ok 却一件没收', () => {
    const wrong = cells.filter((cell) => cell.inputs.length > 0).filter((cell) => {
      const result = modeForInputs(cell.archetype, cell.inputs, cell.preference)
      return result.status === 'ok' && result.taken === 0
    })
    expect(wrong.map(label)).toEqual([])
  })

  it('绝不自动落到任务方式：偏好不是任务方式（或没偏好），现算的就不是任务方式', () => {
    const wrong = cells.filter((cell) => !prefersTaskChoice(cell))
      .filter((cell) => modeIsTaskChoice(modeForInputs(cell.archetype, cell.inputs, cell.preference).mode, cell.archetype))
    expect(wrong.map(label)).toEqual([])
  })

  it('选定的任务方式照它发：放得下的收下、多放的不会发；一件没收 = needsInput（不退成文生）', () => {
    const taskCells = cells.filter(prefersTaskChoice)
    expect(taskCells.length).toBeGreaterThan(0)
    const wrong = taskCells.filter((cell) => {
      const preferred = cell.archetype.modes.find((mode) => mode.id === cell.preference!.modeId)!
      const result = modeForInputs(cell.archetype, cell.inputs, cell.preference)
      const taken = modeTakenCount(preferred, cell.inputs)
      return result.mode.id !== preferred.id || result.taken !== taken || (result.status === 'ok') !== (taken > 0)
    })
    expect(wrong.map(label)).toEqual([])
  })

  it('偏好来历不影响结果（人手选的和老项目存的同一个规则）', () => {
    const wrong = cells.filter((cell) => cell.preference?.chosenBy === 'human').filter((cell) => {
      const human = modeForInputs(cell.archetype, cell.inputs, cell.preference)
      const unknown = modeForInputs(cell.archetype, cell.inputs, { ...cell.preference!, chosenBy: 'unknown' })
      return human.mode.id !== unknown.mode.id || human.taken !== unknown.taken
    })
    expect(wrong.map(label)).toEqual([])
  })

  it.each([
    ['last_frame', 2],
    ['first_frame', 1],
  ] as const)('allows a character to fill only the first position on a Kling 3.0 canvas with an explicit %s', (role, taken) => {
    const kling = MODEL_ARCHETYPES.find((candidate) => candidate.id === 'kling-3.0')!
    const shot = { id: 'shot', kind: 'video' }
    const graph = {
      nodes: [shot, { id: 'portrait', kind: 'character' }, { id: 'frame', kind: 'image' }],
      edges: [
        { source: 'portrait', target: 'shot', mode: 'reference' },
        { source: 'frame', target: 'shot', mode: role },
      ],
    }
    expect(resolveCanvasMode(kling, shot, graph).resolution).toMatchObject({ mode: { id: 'i2v' }, status: 'ok', taken })
  })

  it('PixVerse V6：无偏好旧卡 1 图保 i2v、2 图保 firstlast，3–7 图自动切 reference，显式选 reference 1–2 图也走 reference', () => {
    const pixverse = MODEL_ARCHETYPES.find((candidate) => candidate.id === 'pixverse-v6')!
    const uploaded = (count: number): ModeInput[] => Array.from({ length: count }, () => ({
      slots: ['image_ref', 'first_frame', 'last_frame'], asset: 'image',
    }))
    expect(modeForInputs(pixverse, uploaded(1), null)).toMatchObject({ mode: { id: 'i2v' }, status: 'ok', taken: 1 })
    expect(modeForInputs(pixverse, uploaded(2), null)).toMatchObject({ mode: { id: 'firstlast' }, status: 'ok', taken: 2 })
    expect(modeForInputs(pixverse, uploaded(3), null)).toMatchObject({ mode: { id: 'reference' }, status: 'ok', taken: 3 })
    expect(modeForInputs(pixverse, uploaded(7), null)).toMatchObject({ mode: { id: 'reference' }, status: 'ok', taken: 7 })
    expect(modeForInputs(pixverse, uploaded(1), { modeId: 'reference', chosenBy: 'human' })).toMatchObject({ mode: { id: 'reference' }, status: 'ok', taken: 1 })
    expect(modeForInputs(pixverse, uploaded(2), { modeId: 'reference', chosenBy: 'human' })).toMatchObject({ mode: { id: 'reference' }, status: 'ok', taken: 2 })
    expect(modeForInputs(pixverse, uploaded(1), { modeId: 'i2v', chosenBy: 'human' })).toMatchObject({ mode: { id: 'i2v' }, status: 'ok', taken: 1 })
  })
})
