import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

import { cardPlan, examFor, modelByName, nextTakeEstimate } from './_adExamPlan.mjs'

const read = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/ad-exam/${name}.exam.json`, import.meta.url), 'utf8'))

describe('广告考题花钱前的判断', () => {
  it('上一条是别的模型、贵得多，不许挡住这一条', () => {
    expect(nextTakeEstimate(modelByName('MAGI-2.5'), 0.32, new Map([['doubao-seedance-2.0', 0.568]]))).toBe(0.32)
  })

  it('只拍一个模型的开关写错名字就停', () => {
    const exam = read('one-face')
    expect(examFor(exam, { only: 'MAGI-2.5' }).models.map((model) => model.name)).toEqual(['MAGI-2.5'])
    expect(() => examFor(exam, { only: 'MAGI' })).toThrow('一分钱没花')
  })

  it('两道题换两家模型：参数名按各自档案走，档案里没有的档花钱前就停', () => {
    const keys = (name, model) => cardPlan(modelByName(model), read(name)).sets.map((set) => set.key)
    for (const name of ['hand-cream', 'one-face']) {
      expect(keys(name, 'MAGI-2.5')).toEqual(['aspect_ratio', 'duration', 'generate_audio'])
    }
    expect(keys('hand-cream', 'Seedance 2.0 Mini')).toEqual(['size', 'duration', 'resolution', 'generate_audio'])
    expect(keys('one-face', 'Seedance 2.0')).toEqual(['size', 'duration', 'resolution', 'generate_audio'])
    expect(() => cardPlan(modelByName('Seedance 2.0 Mini'), { ...read('hand-cream'), ask: { ratio: '9:16', duration: 30, audio: true } })).toThrow('一分钱没花')
  })
})
