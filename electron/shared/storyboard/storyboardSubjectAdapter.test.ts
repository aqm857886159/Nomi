import { describe, expect, it } from 'vitest'
import type { StoryboardPlan } from './storyboardPlan'
import { patchStoryboardSubject, storyboardSubjectFromCandidate } from './storyboardSubjectAdapter'

const candidate = { candidateId: 'c1', revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'video-1', mode: 'text_to_video', prompt: '小周抬头', parameters: {}, references: [] }

describe('分镜表的一行只有提示词看得见、改得了，对白不许存到他看不到的地方', () => {
  it('起草时带来的对白写进提示词', () => {
    const row = storyboardSubjectFromCandidate({ shotId: 'shot-a', candidate }, { dialogue: '周子昂：陈姨，是我。' })
    expect(row).toMatchObject({ prompt: '小周抬头\n对白：周子昂：陈姨，是我。' })
    expect(row).not.toHaveProperty('dialogue')
    expect(storyboardSubjectFromCandidate({ shotId: 'shot-a', candidate }, { dialogue: '' })).toMatchObject({ prompt: '小周抬头' })
  })

  it('单改对白当场拒绝，并说去改提示词', () => {
    const plan: StoryboardPlan = { title: 't', anchors: [], shots: [{ shotId: 'shot-a', index: 1, durationSec: 5, anchorIds: [], prompt: '小周抬头\n对白：陈姨，是我。' }] }
    expect(() => patchStoryboardSubject(plan, 'shot-a', { storyboard: { dialogue: '我走了。' } })).toThrow(/inside prompt/)
  })
})
