import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { MODEL_ARCHETYPES } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'
import type { PlanShot } from '../../../../../electron/shared/storyboard/storyboardPlan'
import i18n, { DEFAULT_LOCALE } from '../../../../i18n'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { deriveShotRowExec } from '../exec/storyboardRowStatus'
import StoryboardShotFrame from './StoryboardShotFrame'

const shot: PlanShot = { index: 1, durationSec: 5, prompt: '雨后街角', anchorIds: [] }
const plan = { title: '', anchors: [], shots: [shot] }
const slots = new Map(MODEL_ARCHETYPES.flatMap(({ modes }) =>
  modes.flatMap(mode => mode.slots.map(slot => [slot.label, { mode, slot }] as const))))

afterEach(async () => { await i18n.changeLanguage(DEFAULT_LOCALE) })

it.each(['zh-CN', 'en'])('names each missing storyboard input exactly once (%s)', async locale => {
  await i18n.changeLanguage(locale)
  expect([...slots.values()].map(({ slot }) => slot.kind)).toEqual(
    expect.arrayContaining(['first_frame', 'last_frame', 'image_ref', 'video_ref', 'audio_ref']),
  )
  for (const [label, { mode, slot }] of slots) {
    const required = { ...mode, slots: [{ ...slot, min: 1 }] }
    const exec = deriveShotRowExec({ plan, shot, designId: 'design', nodes: [], mode: required })
    const html = renderToStaticMarkup(<StoryboardShotFrame shot={shot} exec={exec} aspect="16:9" box={{ width: 240, height: 135 }} />)
    const expected = locale === 'en' ? `Missing ${translateModelDisplayText(label)}` : `缺${label}`
    if (locale === 'en') expect(expected).not.toMatch(/\p{Script=Han}/u)
    expect.soft(html, label).toContain(`>${expected}<`)
  }
})
