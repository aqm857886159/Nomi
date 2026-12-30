import { expect, it } from 'vitest'
import { appendedTimelineVerbs, writeVerbs } from './writeVerbs'

it.each([
  'set_aspect_ratio',
  'add_voiceovers',
  'replace_clip_audio',
])('keeps %s exactly once in appended tools', name => {
  expect(appendedTimelineVerbs().filter(v => v.name === name)).toHaveLength(1)
  expect(writeVerbs().map(v => v.name)).not.toContain(name)
})

it('preserves speaker and quoted dialogue in add_shots', () => {
  const shots = writeVerbs().find(v => v.name === 'add_shots')
  expect(shots).toBeDefined()
  expect(JSON.stringify(shots?.examples))
    .toContain('小周推开店门说：「有人吗？」')
})
