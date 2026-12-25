import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { compatibleNodePresets, computePromptPickerUndoPatch, planPromptPickerAppend } from './nodePromptPresets'
import { filterPrompts, type LibraryPrompt } from '../../api/promptLibraryApi'
import { readReferenceList } from './controls/referenceList'

const prompt = (id: string, promptType: 'image' | 'video', origin: 'public' | 'user' = 'public'): LibraryPrompt => ({
  id, promptType, origin, title: id, prompt: `Create ${id}`, mediaType: promptType,
  mediaUrl: '', source: 'Library', sourceId: 'library', sourceUrl: '', tags: [],
})
const photo = prompt('sunset portrait', 'image')
const motion = prompt('slow camera', 'video')
const mine = prompt('my portrait', 'image', 'user')
const effect = { ...prompt('turntable', 'image'), curation: {
  kind: 'effect', appliesTo: ['image', 'video'], title: { 'zh-CN': '转台', en: 'Turntable' },
  group: { 'zh-CN': '镜头', en: 'Camera' },
} } as LibraryPrompt

describe('node prompt presets', () => {
  it('restores ordinary public prompts alongside my prompts and effects', () => {
    expect(compatibleNodePresets([photo, motion, effect], [mine], 'image').map(p => p.id))
      .toEqual([photo.id, effect.id, mine.id])
  })
  it('video uses declared effect applicability and compatible ordinary/user media', () => {
    const myVideo = prompt('my video', 'video', 'user')
    expect(compatibleNodePresets([photo, motion, effect], [mine, myVideo], 'video').map(p => p.id))
      .toEqual([motion.id, effect.id, myVideo.id])
    expect(compatibleNodePresets([photo, motion, effect], [mine], 'audio')).toEqual([])
  })
  it('keeps library search semantics for names, prompt text, tags and translated effects', () => {
    const rows = compatibleNodePresets([photo, effect], [mine], 'image')
    expect(filterPrompts(rows, 'all', 'sunset').map(p => p.id)).toEqual([photo.id])
    expect(filterPrompts(rows, 'all', '转台').map(p => p.id)).toEqual([effect.id])
    expect(filterPrompts(rows, 'all', 'not found')).toEqual([])
  })

  it('routes a selected preset with reference images through the same shared writer as add-to-canvas', () => {
    const composer = readFileSync(path.join(__dirname, 'NodeGenerationComposer.tsx'), 'utf8')
    expect(composer).toContain("import { applyPromptReferenceImages } from './promptReferenceImages'")
    expect(composer).toContain('applyPromptReferenceImages(node.id, referenceUrls, writeAccess)')
    expect(composer).not.toContain('addAssetUrlToNode(node.id, \'image\'')
    expect(composer).toContain('planPromptPickerAppend(before, item.prompt)')
    expect(composer).toContain('computePromptPickerUndoPatch(live.prompt || \'\', live.meta || {}, applied)')
    const undoBlock = composer.slice(composer.indexOf('showUndoToast('), composer.indexOf('const handleGenerate'))
    expect(undoBlock).not.toContain('setContent')
  })
})

describe('prompt picker undo patch', () => {
  const ORIG_IMG = 'https://example.test/orig.png'
  const NEW_IMG = 'https://example.test/preset.png'
  const PRESET_TEXT = 'Cinematic sunset portrait'

  it('keeps appended text and original images while removing the preset snippet and newly added images', () => {
    const beforePrompt = 'A cat on a roof'
    const beforeMeta = { referenceImageUrls: [ORIG_IMG] }
    const beforeUrls = new Set(readReferenceList(beforeMeta))
    const plan = planPromptPickerAppend(beforePrompt, PRESET_TEXT)
    expect(plan).toEqual({
      next: `${beforePrompt}\n${PRESET_TEXT}`,
      separator: '\n',
      insertedAt: beforePrompt.length,
    })

    const afterApplyMeta = { referenceImageUrls: [ORIG_IMG, NEW_IMG] }
    const addedImageUrls = readReferenceList(afterApplyMeta).filter(url => !beforeUrls.has(url))
    const livePrompt = `${plan.next}\nShot on 35mm.`

    const { nextPrompt, patch } = computePromptPickerUndoPatch(livePrompt, afterApplyMeta, {
      inserted: PRESET_TEXT,
      separator: plan.separator,
      insertedAt: plan.insertedAt,
      addedImageUrls,
    })
    expect(nextPrompt).toBe(`${beforePrompt}\nShot on 35mm.`)
    expect(patch.prompt).toBe(`${beforePrompt}\nShot on 35mm.`)
    expect(readReferenceList(patch.meta)).toEqual([ORIG_IMG])

    // Empty initial prompt followed by a newline-separated append leaves no leading blank line.
    const emptyPlan = planPromptPickerAppend('', PRESET_TEXT)
    const emptyUndo = computePromptPickerUndoPatch(`${emptyPlan.next}\nShot on 35mm.`, afterApplyMeta, {
      inserted: PRESET_TEXT,
      separator: emptyPlan.separator,
      insertedAt: emptyPlan.insertedAt,
      addedImageUrls: [],
    })
    expect(emptyUndo.nextPrompt).toBe('Shot on 35mm.')
    expect(emptyUndo.patch).toEqual({ prompt: 'Shot on 35mm.' })
  })

  it('leaves prompt text untouched when the creator edited inside the preset text, while still removing newly added images', () => {
    const beforePrompt = 'A cat on a roof'
    const plan = planPromptPickerAppend(beforePrompt, PRESET_TEXT)
    const editedLivePrompt = `${beforePrompt}\nCinematic moody sunset portrait`
    const liveMeta = { referenceImageUrls: [ORIG_IMG, NEW_IMG] }

    const { nextPrompt, patch } = computePromptPickerUndoPatch(editedLivePrompt, liveMeta, {
      inserted: PRESET_TEXT,
      separator: plan.separator,
      insertedAt: plan.insertedAt,
      addedImageUrls: [NEW_IMG],
    })
    expect(nextPrompt).toBe(editedLivePrompt)
    expect(patch.prompt).toBeUndefined()
    expect(readReferenceList(patch.meta)).toEqual([ORIG_IMG])
  })

  it('keeps a preset image that was already on the node before applying', () => {
    const beforeMeta = { referenceImageUrls: [ORIG_IMG] }
    const beforeUrls = new Set(readReferenceList(beforeMeta))
    const afterApplyMeta = { referenceImageUrls: [ORIG_IMG] }
    const addedImageUrls = readReferenceList(afterApplyMeta).filter(url => !beforeUrls.has(url))
    expect(addedImageUrls).toEqual([])

    const plan = planPromptPickerAppend('', PRESET_TEXT)
    const { patch } = computePromptPickerUndoPatch(plan.next, afterApplyMeta, {
      inserted: PRESET_TEXT,
      separator: plan.separator,
      insertedAt: plan.insertedAt,
      addedImageUrls,
    })
    expect(patch.prompt).toBe('')
    expect(patch.meta).toBeUndefined()
  })

  it('preserves model and other meta changes made between applying the preset and clicking undo', () => {
    const plan = planPromptPickerAppend('A cat', PRESET_TEXT)
    const liveMeta = {
      modelKey: 'switched-model',
      modelVendor: 'apimart',
      aspectRatio: '9:16',
      referenceImageUrls: [ORIG_IMG, NEW_IMG],
    }

    const { patch } = computePromptPickerUndoPatch(plan.next, liveMeta, {
      inserted: PRESET_TEXT,
      separator: plan.separator,
      insertedAt: plan.insertedAt,
      addedImageUrls: [NEW_IMG],
    })
    expect(patch.prompt).toBe('A cat')
    expect(patch.meta).toEqual({
      modelKey: 'switched-model',
      modelVendor: 'apimart',
      aspectRatio: '9:16',
      referenceImageUrls: [ORIG_IMG],
    })
  })

  it('strips dangling leading or trailing newlines when surrounding text was removed or prepended', () => {
    const beforePlan = planPromptPickerAppend('A cat', 'Sunset')
    const afterDeleteBefore = computePromptPickerUndoPatch('\nSunset\nShot on 35mm.', { referenceImageUrls: [NEW_IMG] }, {
      inserted: 'Sunset',
      separator: beforePlan.separator,
      insertedAt: beforePlan.insertedAt,
      addedImageUrls: [NEW_IMG],
    })
    expect(afterDeleteBefore.nextPrompt).toBe('Shot on 35mm.')
    expect(afterDeleteBefore.patch.prompt).toBe('Shot on 35mm.')

    const emptyPlan = planPromptPickerAppend('', 'Sunset')
    const prependedLine = computePromptPickerUndoPatch('foo\nSunset', {}, {
      inserted: 'Sunset',
      separator: emptyPlan.separator,
      insertedAt: emptyPlan.insertedAt,
      addedImageUrls: [],
    })
    expect(prependedLine.nextPrompt).toBe('foo')
    expect(prependedLine.patch).toEqual({ prompt: 'foo' })

    const prependedSpace = computePromptPickerUndoPatch('foo Sunset', {}, {
      inserted: 'Sunset',
      separator: emptyPlan.separator,
      insertedAt: emptyPlan.insertedAt,
      addedImageUrls: [],
    })
    expect(prependedSpace.nextPrompt).toBe('foo Sunset')
    expect(prependedSpace.patch).toEqual({})
  })

  it('does not remove a duplicate or substring when the original preset segment was edited', () => {
    const withBeforePlan = planPromptPickerAppend('A cat', 'Sunset')
    const editedThenDup = computePromptPickerUndoPatch('A cat\nWarm sunset\nSunset', { referenceImageUrls: [ORIG_IMG, NEW_IMG] }, {
      inserted: 'Sunset',
      separator: withBeforePlan.separator,
      insertedAt: withBeforePlan.insertedAt,
      addedImageUrls: [NEW_IMG],
    })
    expect(editedThenDup.nextPrompt).toBe('A cat\nWarm sunset\nSunset')
    expect(editedThenDup.patch.prompt).toBeUndefined()
    expect(readReferenceList(editedThenDup.patch.meta)).toEqual([ORIG_IMG])

    const emptyPlan = planPromptPickerAppend('', 'Sunset')
    const editedStartThenDup = computePromptPickerUndoPatch('Sunset glow\nSunset', {}, {
      inserted: 'Sunset',
      separator: emptyPlan.separator,
      insertedAt: emptyPlan.insertedAt,
      addedImageUrls: [],
    })
    expect(editedStartThenDup.nextPrompt).toBe('Sunset glow\nSunset')
    expect(editedStartThenDup.patch).toEqual({})

    const shortPlan = planPromptPickerAppend('A', 'Sunset')
    const pluralized = computePromptPickerUndoPatch('A\nSunsets', {}, {
      inserted: 'Sunset',
      separator: shortPlan.separator,
      insertedAt: shortPlan.insertedAt,
      addedImageUrls: [],
    })
    expect(pluralized.nextPrompt).toBe('A\nSunsets')
    expect(pluralized.patch).toEqual({})

    const replaced = computePromptPickerUndoPatch('As', {}, {
      inserted: 'Sunset',
      separator: shortPlan.separator,
      insertedAt: shortPlan.insertedAt,
      addedImageUrls: [],
    })
    expect(replaced.nextPrompt).toBe('As')
    expect(replaced.patch).toEqual({})
  })
})
