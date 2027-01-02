import { expect, it } from 'vitest'
import type { StoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import { addLibraryCharacter } from './characterLibraryAnchor'

it('keeps four references under one role and distinguishes edited and different sets', () => {
  const empty: StoryboardPlan = { title: 'Sample', anchors: [], shots: [] }
  const character = { id: 'sable', fingerprint: '1'.repeat(24), name: 'Sable', description: 'Baker', tags: [], attribution: 'Original' }
  const images = { headshot: 'head', fullBody: 'body', expressions: 'expressions', turnaround: 'turnaround' }
  const labels = { headshot: 'Head', fullBody: 'Body', expressions: 'Expressions', turnaround: 'Turnaround' }

  const added = addLibraryCharacter(empty, character, images, labels)
  expect(added.status).toBe('added')
  const [anchor] = added.plan.anchors
  expect(anchor?.referenceBindings?.image_ref).toEqual([
    { url: images.headshot, name: labels.headshot },
    { url: images.fullBody, name: labels.fullBody },
    { url: images.expressions, name: labels.expressions },
    { url: images.turnaround, name: labels.turnaround },
  ])
  expect(addLibraryCharacter(added.plan, character, images, labels)).toEqual({ status: 'already-added', plan: added.plan })

  const edited = {
    ...added.plan,
    anchors: [{ ...anchor!, name: 'User name', referenceBindings: { image_ref: [{ url: images.headshot }] } }],
  }
  const unchanged = addLibraryCharacter(edited, character, images, labels)
  expect(unchanged.status).toBe('already-edited')
  expect(unchanged.plan).toBe(edited)

  const variant = addLibraryCharacter(edited, { ...character, fingerprint: '2'.repeat(24) },
    { ...images, headshot: 'another-head' }, labels)
  expect(variant.status).toBe('added-variant')
  expect(variant.plan.anchors).toHaveLength(2)
  expect(variant.plan.anchors[0]).toBe(edited.anchors[0])
})
