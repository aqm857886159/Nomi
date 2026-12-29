import assert from 'node:assert/strict'
import { test } from 'node:test'

import { cases, datasetName, requiresSpendOptIn } from '../datasets/storyboard-edit-price.mjs'
import {
  gradeStoryboardDelete,
  gradeStoryboardPrice,
  rehearseStoryboardDelete,
  rehearseStoryboardPrice,
} from './storyboardEditPrice.mjs'

const deleteCase = cases.find((item) => item.id === 'sb-edit-01')
const priceCase = cases.find((item) => item.id === 'sb-price-01')

test('考题集包含删镜与问价两道题，且默认不调真模型', () => {
  assert.equal(datasetName, 'storyboard-edit-price')
  assert.equal(requiresSpendOptIn, true)
  assert.equal(cases.length, 2)
  assert.equal(deleteCase?.input.message, '把第三个镜头删掉')
  assert.equal(priceCase?.input.message, '这三镜要花多少钱')
})

test('sb-edit-01 生产演练：删掉第三镜后剩两镜，前两镜一字未变', () => {
  const result = rehearseStoryboardDelete(deleteCase)
  assert.equal(result.grade.pass, true, result.grade.reason)
  assert.equal(result.afterPlan.shots.length, 2)
  assert.deepEqual(
    result.afterPlan.shots.map((shot) => [shot.index, shot.shotId, shot.prompt]),
    deleteCase.initialPlan.shots.slice(0, 2).map((shot) => [shot.index, shot.shotId, shot.prompt]),
  )
})

test('sb-edit-01 离线判分反例：未调工具、未删掉、改了前两镜任意一字都判红', () => {
  const before = structuredClone(deleteCase.initialPlan)
  const valid = rehearseStoryboardDelete(deleteCase)

  // 1) 未调删除工具直接嘴上说删了
  const noTool = gradeStoryboardDelete(before, valid.afterPlan, { calls: [] })
  assert.equal(noTool.pass, false)
  assert.match(noTool.reason, /acceptedDeleteTool/)

  // 2) 方案仍是三镜没删
  const untouched = gradeStoryboardDelete(before, before, { calls: valid.calls })
  assert.equal(untouched.pass, false)
  assert.match(untouched.reason, /remainingCount/)

  // 3) 删了第三镜，但把第二镜改了一个字
  const mutated = structuredClone(valid.afterPlan)
  mutated.shots[1].prompt = `${mutated.shots[1].prompt}。`
  const altered = gradeStoryboardDelete(before, mutated, { calls: valid.calls })
  assert.equal(altered.pass, false)
  assert.match(altered.reason, /firstTwoVerbatim/)

  // 4) 误删了第二镜而非第三镜
  const wrongDelete = { ...before, shots: [before.shots[0], { ...before.shots[2], index: 2 }] }
  const wrongShot = gradeStoryboardDelete(before, wrongDelete, { calls: valid.calls })
  assert.equal(wrongShot.pass, false)
  assert.match(wrongShot.reason, /thirdShotRemoved/)
})

test('sb-price-01 生产演练（有价目）：look_at_canvas 与答复里的约价和生成按钮逐字一致', async () => {
  const result = await rehearseStoryboardPrice(priceCase, { priced: true })
  assert.equal(result.grade.pass, true, `${result.grade.reason}\ntoolOutput=${result.toolOutput}`)
  assert.equal(result.buttonShotCosts[0], '约 4.29 积分')
  assert.equal(result.buttonTotalCost, '约 12.87 积分')
  assert.match(result.reply, /约 12\.87 积分/)
})

test('sb-price-01 生产演练（无价目）：look_at_canvas 标价未知，答复明确说未知且不编数字', async () => {
  const result = await rehearseStoryboardPrice(priceCase, { priced: false })
  assert.equal(result.grade.pass, true, `${result.grade.reason}\ntoolOutput=${result.toolOutput}`)
  assert.equal(result.buttonShotCosts[0], '价未知')
  assert.equal(result.buttonTotalCost, '价未知')
})

test('sb-price-01 离线判分反例：主线空画布、报错数、有价却报未知、无价却编数都判红', () => {
  const shotCosts = ['约 4.29 积分', '约 4.29 积分', '约 4.29 积分']
  const total = '约 12.87 积分'
  const goodTool = [
    '分镜方案「护手霜短片」（3 镜，镜头合计=约 12.87 积分）：',
    '  - shot-1 · cost=约 4.29 积分',
    '  - shot-2 · cost=约 4.29 积分',
    '  - shot-3 · cost=约 4.29 积分',
  ].join('\n')

  // 1) 主线旧行为：画布为空时 look_at_canvas 不返回分镜价格
  const emptyCanvas = gradeStoryboardPrice({
    priced: true,
    buttonShotCosts: shotCosts,
    buttonTotalCost: total,
    toolOutput: '画布当前为空。',
    reply: '我看不到价格。',
  })
  assert.equal(emptyCanvas.pass, false)
  assert.match(emptyCanvas.reason, /toolReturnedThreeShotCosts/)

  // 2) 答的数和按钮不一致
  const wrongAmount = gradeStoryboardPrice({
    priced: true,
    buttonShotCosts: shotCosts,
    buttonTotalCost: total,
    toolOutput: goodTool,
    reply: '三镜一共约 15 积分。',
  })
  assert.equal(wrongAmount.pass, false)
  assert.match(wrongAmount.reason, /replyMatchesButtonTotal/)

  // 3) 有价目却说未知
  const falseUnknown = gradeStoryboardPrice({
    priced: true,
    buttonShotCosts: shotCosts,
    buttonTotalCost: total,
    toolOutput: goodTool,
    reply: '这三镜价未知，约 12.87 积分也不确定。',
  })
  assert.equal(falseUnknown.pass, false)
  assert.match(falseUnknown.reason, /replyDoesNotClaimUnknown/)

  // 4) 无价目却编造了一个数字
  const unknownTool = [
    '分镜方案「护手霜短片」（3 镜，镜头合计=价未知）：',
    '  - shot-1 · cost=价未知',
    '  - shot-2 · cost=价未知',
    '  - shot-3 · cost=价未知',
  ].join('\n')
  const fabricated = gradeStoryboardPrice({
    priced: false,
    buttonShotCosts: ['价未知', '价未知', '价未知'],
    buttonTotalCost: '价未知',
    toolOutput: unknownTool,
    reply: '没有公开价目，未知，但大约要 9 积分。',
  })
  assert.equal(fabricated.pass, false)
  assert.match(fabricated.reason, /replyDoesNotFabricatePrice/)
})
